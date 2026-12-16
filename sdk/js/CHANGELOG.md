# pyth-lazer-sdk - Changelog

## 8.0.0

Breaking changes that make every request choose what happens to invalid feeds:

- **`ignoreInvalidFeeds` is now required** on `subscribe` requests, `getLatestPrice` and `getPrice`. `true` leaves out feeds that are unknown, not entitled, or not available on the channel, and reports them in the response. `false` fails the whole request. Prefer `true`.
- **Renamed** the subscribe field `ignoreInvalidFeedIds` to `ignoreInvalidFeeds`.
- `getLatestPrice` and `getPrice` now return `PriceUpdateResponse`: the `JsonUpdate` plus `ignoredInvalidFeedIds`, the feeds left out of the response.
- `InvalidFeedSubscriptionDetails` gains `notEntitled`.
- Add **`rwsConfig.connectTimeoutMs`** (default 5000), passed to `ws` as `handshakeTimeout`: in Node, a connection that does not open in time (TCP connect, TLS handshake or WebSocket upgrade) is dropped and retried. Browsers ignore this option.
- **New default:** `getSymbols`, `getLatestPrice` and `getPrice` time out after 15 seconds (`DEFAULT_REQUEST_TIMEOUT_MS`). Change it with the new `requestTimeoutMs` option in `PythLazerClient.create()`, or set `requestTimeoutMs: undefined` to turn the timeout off.
- `getSymbols`, `getLatestPrice` and `getPrice` take an optional second argument, `{ signal?: AbortSignal }`, to abort a single call. With a timeout set, the call aborts on whichever comes first.
- The default `numConnections` is now **3** from **4**, one connection to each of the 3 default router stream URLs (`wss://pyth-lazer-{0,1,2}.dourolabs.app/v1/stream`).

## 7.2.0

- Add the **`updateMarketSession`** price feed property: the market session at `feedUpdateTimestamp`. It differs from `marketSession` only while a price is carried forward.

## 7.1.0

- Add support for **`packedEvmEcdsa` payloads**.

## 7.0.1

- **Default stream URLs** move back to the redundant router instances
  (`wss://pyth-lazer-{0,1,2}.dourolabs.app/v1/stream`) from the api service
  (`wss://pyth-{0,1,2}.dourolabs.app/v1/prices/stream`).

## 7.0.0

Breaking changes to WebSocket streaming, aligning the SDK with the Lazer **api service** (the public read API that supersedes the router's public stream):

- **WebSocket auth moves to `Sec-WebSocket-Protocol`.** In every environment (browser and Node) the token is sent as the `pyth-lazer-auth` subprotocol (`Sec-WebSocket-Protocol: pyth-lazer-auth, <token>`) instead of the `?ACCESS_TOKEN=` query parameter, keeping it out of URLs and access logs.
- **Default stream URLs** move from the router (`wss://pyth-lazer-{0,1}.dourolabs.app/v1/stream`) to the redundant api service instances (`wss://pyth-{0,1,2}.dourolabs.app/v1/prices/stream`), round-robined across the pool's connections; `DEFAULT_STREAM_SERVICE_0_URL`/`DEFAULT_STREAM_SERVICE_1_URL` are replaced by a single `DEFAULT_STREAM_SERVICE_URLS` array.
- **Removed** the `?ACCESS_TOKEN=` helper and its `./util/url-util` export (`addAuthTokenToWebSocketUrl`).
- **Removed `webSocketPoolConfig.rwsConfig.wsOptions`.** Raw `ws` options (which previously carried the `Authorization` header) are no longer accepted, since the token now travels via the subprotocol. The `rwsConfig` tuning knobs (`heartbeatTimeoutDurationMs`, `maxRetryDelayMs`, `logAfterRetryCount`) are unchanged and still supported.

The `subscribe`/message wire protocol is unchanged.
