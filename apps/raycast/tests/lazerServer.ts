import { once } from "node:events";
import { createServer } from "node:http";
import type { LazerClientConfig } from "@pythnetwork/pyth-lazer-sdk";
import { PythLazerClient } from "@pythnetwork/pyth-lazer-sdk";
import { serve } from "bun";
import { z } from "zod";

const requestSchema = z.object({
  channel: z.string(),
  ignoreInvalidFeeds: z.literal(true),
  priceFeedIds: z.array(z.int()),
  properties: z.array(z.string()),
  subscriptionId: z.int(),
  type: z.literal("subscribe"),
});
type Subscribe = z.infer<typeof requestSchema>;

// Tests that spy on `PythLazerClient.create` still need the real one.
const create = PythLazerClient.create.bind(PythLazerClient);

/** Creates real clients that open one socket to each of `urls` instead of to the production routers. */
export function clientFor(...urls: string[]) {
  return (config: LazerClientConfig) =>
    create({
      ...config,
      webSocketPoolConfig: {
        ...config.webSocketPoolConfig,
        numConnections: urls.length,
        urls,
      },
    });
}

/** A loopback router. `answer` returns the messages sent back for each subscribe request. */
export function lazerServer(answer: (request: Subscribe) => unknown[]) {
  const requests: Subscribe[] = [];
  let socketCount = 0;
  let send: (message: unknown) => void = () => {
    throw new Error("No socket");
  };
  const server = serve({
    fetch(request, server) {
      return server.upgrade(request, {
        headers: { "Sec-WebSocket-Protocol": "pyth-lazer-auth" },
      })
        ? undefined
        : new Response("Expected WebSocket", { status: 400 });
    },
    hostname: "127.0.0.1",
    port: 0,
    websocket: {
      close() {
        socketCount--;
      },
      message(socket, data) {
        const request = requestSchema.safeParse(JSON.parse(String(data)));
        if (request.success) {
          requests.push(request.data);
          for (const message of answer(request.data)) {
            socket.send(JSON.stringify(message));
          }
        }
      },
      open(socket) {
        socketCount++;
        send = (message) => {
          socket.send(JSON.stringify(message));
        };
      },
    },
  });
  const url = `ws://127.0.0.1:${server.port}`;
  return {
    connections: () => socketCount,
    createClient: clientFor(url),
    requests,
    send: (message: unknown) => send(message),
    stop: () => server.stop(true),
    url,
  };
}

/** A router that answers every WebSocket upgrade with `status`. */
export async function refusingRouter(status: number) {
  const server = createServer((_request, response) => {
    response.writeHead(status).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = z.object({ port: z.int() }).parse(server.address());
  return {
    url: `ws://127.0.0.1:${port}`,
    async [Symbol.asyncDispose]() {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

/** One update carrying `prices` by feed ID, each with exponent 0. */
export function tick(subscriptionId: number, prices: Record<number, string>) {
  return {
    parsed: {
      priceFeeds: Object.entries(prices).map(([id, price]) => ({
        exponent: 0,
        price,
        priceFeedId: Number(id),
      })),
      timestampUs: String(Date.now() * 1000),
    },
    subscriptionId,
    type: "streamUpdated",
  };
}
