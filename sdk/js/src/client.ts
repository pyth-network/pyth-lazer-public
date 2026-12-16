import type WebSocket from "isomorphic-ws";
import type { Logger } from "ts-log";
import { dummyLogger } from "ts-log";

import {
  DEFAULT_METADATA_SERVICE_URL,
  DEFAULT_PRICE_SERVICE_URL,
  DEFAULT_REQUEST_TIMEOUT_MS,
} from "./constants.js";
import type {
  LatestPriceRequest,
  ParsedPayload,
  PriceRequest,
  PriceUpdateResponse,
  Request,
  Response,
  SymbolResponse,
  SymbolsQueryParams,
} from "./protocol.js";
import {
  BINARY_UPDATE_FORMAT_MAGIC_LE,
  FORMAT_MAGICS_LE,
  PACKED_EVM_PAYLOAD_FORMAT_MAGIC_BE,
  PAYLOAD_FORMAT_MAGIC_BE,
} from "./protocol.js";
import type { WebSocketPoolConfig } from "./socket/websocket-pool.js";
import { WebSocketPool } from "./socket/websocket-pool.js";
import { bufferFromWebsocketData } from "./util/buffer-util.js";

export type BinaryResponse = {
  subscriptionId: number;
  evm?: Buffer | undefined;
  solana?: Buffer | undefined;
  parsed?: ParsedPayload | undefined;
  leEcdsa?: Buffer | undefined;
  leUnsigned?: Buffer | undefined;
  packedEvmEcdsa?: Buffer | undefined;
};
export type JsonOrBinaryResponse =
  | {
      type: "json";
      value: Response;
    }
  | { type: "binary"; value: BinaryResponse };

const UINT16_NUM_BYTES = 2;
const UINT32_NUM_BYTES = 4;
const UINT64_NUM_BYTES = 8;

export type LazerClientConfig = {
  /**
   * If provided, allows aborting the client creation process.
   * Once the client is successfully created, this signal has no effect on the client's lifecycle.
   * When aborted, the promise will reject with a DOMException with name 'AbortError'.
   */
  abortSignal?: AbortSignal;
  token: string;
  metadataServiceUrl?: string;
  priceServiceUrl?: string;
  logger?: Logger;
  /**
   * Timeout in milliseconds for each HTTP request (`getSymbols`,
   * `getLatestPrice`, `getPrice`). Defaults to `DEFAULT_REQUEST_TIMEOUT_MS`
   * (15 s) when the field is left out. Set it to `undefined` explicitly to
   * turn the timeout off.
   */
  requestTimeoutMs?: number | undefined;
  webSocketPoolConfig: WebSocketPoolConfig;
};

/**
 * Per-call options for the HTTP methods (`getSymbols`, `getLatestPrice`, `getPrice`).
 */
export type RequestOptions = {
  /**
   * Aborts the request when signalled. If the client has a
   * `requestTimeoutMs`, the request aborts on whichever comes first: this
   * signal or the timeout.
   */
  signal?: AbortSignal;
};

type PythLazerClientConstructorOpts = {
  logger: Logger;
  metadataServiceUrl: string;
  priceServiceUrl: string;
  requestTimeoutMs: number | undefined;
  token: string;
  wsp: WebSocketPool;
};

export class PythLazerClient {
  private logger: PythLazerClientConstructorOpts["logger"];
  private metadataServiceUrl: PythLazerClientConstructorOpts["metadataServiceUrl"];
  private priceServiceUrl: PythLazerClientConstructorOpts["priceServiceUrl"];
  private requestTimeoutMs: PythLazerClientConstructorOpts["requestTimeoutMs"];
  private token: PythLazerClientConstructorOpts["token"];
  private wsp: PythLazerClientConstructorOpts["wsp"];

  private constructor({
    logger,
    metadataServiceUrl,
    priceServiceUrl,
    requestTimeoutMs,
    token,
    wsp,
  }: PythLazerClientConstructorOpts) {
    this.logger = logger;
    this.metadataServiceUrl = metadataServiceUrl;
    this.priceServiceUrl = priceServiceUrl;
    this.requestTimeoutMs = requestTimeoutMs;
    this.token = token;
    this.wsp = wsp;
  }

  /**
   * Creates a new PythLazerClient instance.
   * @param config - Configuration including token, metadata service URL, and price service URL, and WebSocket pool configuration
   */
  static async create(config: LazerClientConfig): Promise<PythLazerClient> {
    let wsp: Awaited<ReturnType<typeof WebSocketPool.create>> | undefined =
      undefined;
    let client: PythLazerClient | undefined = undefined;

    const { abortSignal } = config;

    const handleAbort = () => {
      // we need to EXPLICITLY shutdown both items,
      // because there is a possibility the client was undefined
      // when the abort signal was called
      client?.shutdown();
      wsp?.shutdown();
      abortSignal?.removeEventListener("abort", handleAbort);
    };

    const throwIfAborted = () => {
      if (abortSignal?.aborted) {
        throw new DOMException(
          "PythLazerClient.create() was aborted",
          "AbortError",
        );
      }
    };

    abortSignal?.addEventListener("abort", handleAbort);

    const token = config.token;

    // Collect and remove trailing slash from URLs
    const metadataServiceUrl = (
      config.metadataServiceUrl ?? DEFAULT_METADATA_SERVICE_URL
    ).replace(/\/+$/, "");
    const priceServiceUrl = (
      config.priceServiceUrl ?? DEFAULT_PRICE_SERVICE_URL
    ).replace(/\/+$/, "");
    const logger = config.logger ?? dummyLogger;
    // A missing field gets the default; an explicit `undefined` disables the timeout.
    const requestTimeoutMs =
      "requestTimeoutMs" in config
        ? config.requestTimeoutMs
        : DEFAULT_REQUEST_TIMEOUT_MS;

    try {
      throwIfAborted();

      // the prior API was mismatched, in that it marked a websocket pool as optional,
      // yet all internal code on the Pyth Pro client used it and threw if it didn't exist.
      // now, the typings indicate it's no longer optional and we don't sanity check
      // if it's set
      wsp = await WebSocketPool.create(
        config.webSocketPoolConfig,
        token,
        abortSignal,
        logger,
      );

      throwIfAborted();

      client = new PythLazerClient({
        logger,
        metadataServiceUrl,
        priceServiceUrl,
        requestTimeoutMs,
        token,
        wsp,
      });

      throwIfAborted();

      // detach the abortSignal handler here, because we've made it!
      abortSignal?.removeEventListener("abort", handleAbort);

      return client;
    } catch (error) {
      client?.shutdown();
      wsp?.shutdown();
      abortSignal?.removeEventListener("abort", handleAbort);
      throw error;
    }
  }

  /**
   * Adds a message listener that receives either JSON or binary responses from the WebSocket connections.
   * The listener will be called for each message received, with deduplication across redundant connections.
   * @param handler - Callback function that receives the parsed message. The message can be either a JSON response
   * or a binary response containing EVM, Solana, or parsed payload data.
   */
  addMessageListener(handler: (event: JsonOrBinaryResponse) => void) {
    this.wsp.addMessageListener(async (data: WebSocket.Data) => {
      if (typeof data === "string") {
        handler({
          type: "json",
          value: JSON.parse(data) as Response,
        });
        return;
      }
      const buffData = await bufferFromWebsocketData(data);
      let pos = 0;
      const magic = buffData
        .subarray(pos, pos + UINT32_NUM_BYTES)
        .readUint32LE();
      pos += UINT32_NUM_BYTES;
      if (magic !== BINARY_UPDATE_FORMAT_MAGIC_LE) {
        throw new Error("binary update format magic mismatch");
      }
      // TODO: some uint64 values may not be representable as Number.
      const subscriptionId = Number(
        buffData.subarray(pos, pos + UINT64_NUM_BYTES).readBigInt64BE(),
      );
      pos += UINT64_NUM_BYTES;

      const value: BinaryResponse = { subscriptionId };
      while (pos < buffData.length) {
        const len = buffData
          .subarray(pos, pos + UINT16_NUM_BYTES)
          .readUint16BE();
        pos += UINT16_NUM_BYTES;
        const magic = buffData
          .subarray(pos, pos + UINT32_NUM_BYTES)
          .readUint32LE();
        if (magic === FORMAT_MAGICS_LE.EVM) {
          // `evm` and `packedEvmEcdsa` messages share the EVM envelope and its
          // magic. Only the magic at the start of the payload tells them apart.
          const message = buffData.subarray(pos, pos + len);
          const payloadMagic = readPayloadMagicBE(
            message.subarray(71), // EVM envelope: magic (4), signature (64), recovery id (1), payload length (2).
          );
          if (payloadMagic === PACKED_EVM_PAYLOAD_FORMAT_MAGIC_BE) {
            value.packedEvmEcdsa = message;
          } else if (payloadMagic === PAYLOAD_FORMAT_MAGIC_BE) {
            value.evm = message;
          } else {
            throw new Error(
              `unknown payload magic: ${payloadMagic.toString()}`,
            );
          }
        } else if (magic === FORMAT_MAGICS_LE.SOLANA) {
          value.solana = buffData.subarray(pos, pos + len);
        } else if (magic === FORMAT_MAGICS_LE.LE_ECDSA) {
          value.leEcdsa = buffData.subarray(pos, pos + len);
        } else if (magic === FORMAT_MAGICS_LE.LE_UNSIGNED) {
          value.leUnsigned = buffData.subarray(pos, pos + len);
        } else if (magic === FORMAT_MAGICS_LE.JSON) {
          value.parsed = JSON.parse(
            buffData.subarray(pos + UINT32_NUM_BYTES, pos + len).toString(),
          ) as ParsedPayload;
        } else {
          throw new Error(`unknown magic:  ${magic.toString()}`);
        }
        pos += len;
      }
      handler({ type: "binary", value });
    });
  }

  subscribe(request: Request) {
    if (request.type !== "subscribe") {
      throw new Error("Request must be a subscribe request");
    }
    this.wsp.addSubscription(request);
  }

  unsubscribe(subscriptionId: number) {
    this.wsp.removeSubscription(subscriptionId);
  }

  send(request: Request) {
    this.wsp.sendRequest(request);
  }

  /**
   * Registers a handler function that will be called whenever all WebSocket connections are down or attempting to reconnect.
   * The connections may still try to reconnect in the background. To shut down the pool, call `shutdown()`.
   * @param handler - Function to be called when all connections are down
   */
  addAllConnectionsDownListener(handler: () => void): void {
    this.wsp.addAllConnectionsDownListener(handler);
  }

  /**
   * Registers a handler function that will be called when at least one connection is restored after all were down.
   * @param handler - Function to be called when connection is restored
   */
  addConnectionRestoredListener(handler: () => void): void {
    this.wsp.addConnectionRestoredListener(handler);
  }

  /**
   * Registers a handler function that will be called when an individual connection times out (heartbeat timeout).
   * @param handler - Function to be called with connection index and endpoint URL
   */
  addConnectionTimeoutListener(
    handler: (connectionIndex: number, endpoint: string) => void,
  ): void {
    this.wsp.addConnectionTimeoutListener(handler);
  }

  /**
   * Registers a handler function that will be called when an individual connection reconnects.
   * @param handler - Function to be called with connection index and endpoint URL
   */
  addConnectionReconnectListener(
    handler: (connectionIndex: number, endpoint: string) => void,
  ): void {
    this.wsp.addConnectionReconnectListener(handler);
  }

  shutdown(): void {
    this.wsp.shutdown();
  }

  /**
   * Private helper method to make authenticated HTTP requests with Bearer token.
   * Aborts on `options.signal` or after `requestTimeoutMs`, whichever comes first.
   * @param url - The URL to fetch
   * @param options - Additional fetch options
   * @returns Promise resolving to the fetch Response
   */
  private authenticatedFetch(
    url: string,
    options: RequestInit = {},
  ): Promise<globalThis.Response> {
    const signals: AbortSignal[] = [];
    if (options.signal) {
      signals.push(options.signal);
    }
    if (this.requestTimeoutMs !== undefined) {
      signals.push(AbortSignal.timeout(this.requestTimeoutMs));
    }

    // Handle all possible types of headers (Headers object, array, or plain object)
    const headers = new Headers(options.headers);
    headers.set(
      "Authorization",
      headers.get("authorization") ?? `Bearer ${this.token}`,
    );

    return fetch(url, {
      ...options,
      headers,
      signal: signals.length > 0 ? AbortSignal.any(signals) : null,
    });
  }

  /**
   * Queries the symbols endpoint to get available price feed symbols.
   * @param params - Optional query parameters to filter symbols
   * @param options - Optional per-call options, such as an abort signal
   * @returns Promise resolving to array of symbol information
   */
  async getSymbols(
    params?: SymbolsQueryParams,
    options?: RequestOptions,
  ): Promise<SymbolResponse[]> {
    const url = new URL(`${this.metadataServiceUrl}/v1/symbols`);

    if (params?.query) {
      url.searchParams.set("query", params.query);
    }
    if (params?.asset_type) {
      url.searchParams.set("asset_type", params.asset_type);
    }

    try {
      const response = await this.authenticatedFetch(url.toString(), {
        signal: options?.signal ?? null,
      });
      if (!response.ok) {
        throw new Error(
          `HTTP error! status: ${String(response.status)} - ${await response.text()}`,
        );
      }
      return (await response.json()) as SymbolResponse[];
    } catch (error) {
      throw new Error(
        `Failed to fetch symbols: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Queries the latest price endpoint to get current price data.
   * @param params - Parameters for the latest price request
   * @param options - Optional per-call options, such as an abort signal
   * @returns Promise resolving to the current price data
   */
  async getLatestPrice(
    params: LatestPriceRequest,
    options?: RequestOptions,
  ): Promise<PriceUpdateResponse> {
    const url = `${this.priceServiceUrl}/v1/latest_price`;

    try {
      const body = JSON.stringify(params);
      this.logger.debug("getLatestPrice", { body, url });
      const response = await this.authenticatedFetch(url, {
        body: body,
        headers: {
          "Content-Type": "application/json",
        },
        method: "POST",
        signal: options?.signal ?? null,
      });
      if (!response.ok) {
        throw new Error(
          `HTTP error! status: ${String(response.status)} - ${await response.text()}`,
        );
      }
      return (await response.json()) as PriceUpdateResponse;
    } catch (error) {
      throw new Error(
        `Failed to fetch latest price: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Queries the price endpoint to get historical price data at a specific timestamp.
   * @param params - Parameters for the price request including timestamp
   * @param options - Optional per-call options, such as an abort signal
   * @returns Promise resolving to the price data at the specified time
   */
  async getPrice(
    params: PriceRequest,
    options?: RequestOptions,
  ): Promise<PriceUpdateResponse> {
    const url = `${this.priceServiceUrl}/v1/price`;

    try {
      const body = JSON.stringify(params);
      this.logger.debug("getPrice", { body, url });
      const response = await this.authenticatedFetch(url, {
        body: body,
        headers: {
          "Content-Type": "application/json",
        },
        method: "POST",
        signal: options?.signal ?? null,
      });
      if (!response.ok) {
        throw new Error(
          `HTTP error! status: ${String(response.status)} - ${await response.text()}`,
        );
      }
      return (await response.json()) as PriceUpdateResponse;
    } catch (error) {
      throw new Error(
        `Failed to fetch price: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

function readPayloadMagicBE(payload: Buffer): number {
  if (payload.length < UINT32_NUM_BYTES) {
    throw new Error(
      `payload too short to hold a magic: ${payload.length.toString()} bytes`,
    );
  }
  return payload.readUint32BE(0);
}
