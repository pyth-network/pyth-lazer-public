# Pyth Pro MCP Server

MCP server that gives AI assistants access to real-time and historical market data from [Pyth](https://pyth.network) — 500+ price feeds across crypto, equities, FX, commodities, and more.

Hosted at `https://mcp.pyth.network/mcp`

## Quick Start

Each snippet sends your own Pyth Pro API key as an `Authorization: Bearer` header, so you set it once (see [Access Token](#access-token)).

### Claude Code

```sh
claude mcp add --transport http pyth https://mcp.pyth.network/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

This adds Pyth only to the folder you run the command in. To use it in every project, add `--scope user`; any project you open can then call the price tools with your key.

### Claude Desktop

Claude Desktop connects to remote servers as custom connectors, which can send your key as a header only where Anthropic's request-headers beta is enabled. To set the key once on any plan, bridge with [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) (needs Node.js) in `claude_desktop_config.json` (Claude menu bar → **Settings… → Developer → Edit Config**):

```json
{
  "mcpServers": {
    "pyth": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote@0.14.3",
        "https://mcp.pyth.network/mcp",
        "--header",
        "Authorization:${PYTH_AUTH_HEADER}"
      ],
      "env": { "PYTH_AUTH_HEADER": "Bearer YOUR_TOKEN" }
    }
  }
}
```

`mcp-remote` is a community package, not maintained by Pyth, and it handles your key; the snippet pins the version we tested.

Or add `https://mcp.pyth.network/mcp` as a custom connector: on Free, Pro or Max under **Customize → Connectors → Add custom connector**; on Team or Enterprise an Owner adds it under **Organization settings → Connectors → Add → Custom**, and members click **Connect** under **Customize → Connectors**. With the [request-headers beta](https://claude.com/docs/connectors/custom/add-unlisted#authenticate-with-request-headers), choose **No sign-in** and add an `authorization` header `Bearer YOUR_TOKEN` (on Team and Enterprise plans the Owner sets it for the whole organization, so everyone shares that key); otherwise pass the key per call.

### Cursor

Add to `~/.cursor/mcp.json` (global, so the key stays out of your repo):

```json
{
  "mcpServers": {
    "pyth": {
      "url": "https://mcp.pyth.network/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

To keep the key out of the file, write `"Bearer ${env:PYTH_PRO_ACCESS_TOKEN}"` and set that variable in your shell profile or system environment.

### VS Code

Add to `~/.copilot/mcp-config.json`, a user-level file that VS Code's chat and its Agent Host sessions both read. It holds your key in plain text, so never copy it into a repository. (VS Code's `${input:...}` prompt avoids that, but Agent Host sessions do not receive `.vscode/mcp.json` servers that use it.)

```json
{
  "mcpServers": {
    "pyth": {
      "type": "http",
      "url": "https://mcp.pyth.network/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" },
      "tools": ["*"]
    }
  }
}
```

### Other Clients

Any MCP client that supports Streamable HTTP: connect to `https://mcp.pyth.network/mcp` with the header `Authorization: Bearer YOUR_TOKEN`.

## Tools

| Tool                        | Description                                                                         | Auth Required                                                  |
| --------------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `get_symbols`               | Search and list price feeds; filter by asset type, instrument type or futures chain | Optional (adds Pro-only feeds and an `entitled` flag per feed) |
| `get_latest_price`          | Real-time prices for one or more feeds                                              | Yes (access token)                                             |
| `get_historical_price`      | Point-in-time price snapshots                                                       | Yes (access token)                                             |
| `get_price_range`           | Every price update within a window of up to 60 seconds                              | Yes (access token)                                             |
| `get_candlestick_data`      | OHLC candlestick bars for charting and analysis                                     | Yes (access token)                                             |
| `convert_date_to_timestamp` | Convert date strings to Unix timestamps                                             | No                                                             |

> **Tip:** Use `get_symbols` first to discover available feeds. Price tools accept full symbols (`Crypto.BTC/USD`) or bare pairs (`BTC/USD`). A bare pair resolves to the live spot feed when there is one, otherwise to the only remaining match (e.g. `BTC/USDT` → the Binance funding-rate feed); if several remain, the error lists them.

## Access Token

Every user brings their own Pyth Pro access token. It is required for `get_latest_price`, `get_historical_price`, `get_price_range` and `get_candlestick_data`. `get_symbols` works without one, but with a token it also lists feeds visible only to Pro keys and marks each feed `entitled: true/false` (whether your token can query it right now). `convert_date_to_timestamp` never needs one.

- Get a token: [Acquire an API key](https://docs.pyth.network/price-feeds/pro/acquire-api-key)
- Give the server your token in one of three ways. A token passed on a call wins over a configured one.
  - **Configure it once for the hosted server**: send it as an `Authorization: Bearer` header from your MCP client (see [Quick Start](#quick-start)), so your assistant does not handle it on every call.
  - **Configure it once for a local stdio server**: set `PYTH_PRO_ACCESS_TOKEN` in the server's `env` block in your client config (see [Local stdio config](#local-stdio-config)).
  - **Per call**: the `access_token` tool parameter. Your assistant asks for it when no token is configured. Clients that cannot send headers (e.g. Claude Desktop custom connectors without the request-headers beta) use this.
- The server never has a key of its own: the hosted server ignores `PYTH_PRO_ACCESS_TOKEN` in its own environment and only uses the key each user sends.
- A 401 means the token is invalid or expired. A 403 means the token is valid but your plan is not entitled to that feed; the error names the entitlement group required.
- Only feeds in state `stable` return prices. Requested feeds that come back without a price (e.g. `beta` or `coming_soon` feeds, or a channel faster than the feed's `min_channel`) are listed in `missing_feed_ids`.

## Data the Hosted Server Collects

The hosted server at `https://mcp.pyth.network/mcp` records an analytics event for each request of an assistant. A request is a connection, a list of the tools or the resources, or a tool call. Pyth uses these events to see how the tools are used and where they fail. A local server you run yourself sends nothing (see [Run the Server Locally](#run-the-server-locally)).

- Each event holds the client name, the client version and the user agent, when the client sends them. An event for a tool call also holds the tool name, its arguments and its result. For a failed call, it also holds the error message and an error category such as `missing_token` or `not_entitled`.
- Each event names your access token by its last six characters and by a SHA-256 hash of the token. It never holds the full token. Pyth can link the hash to the account that owns the token. The server replaces the `access_token` argument, and any other string that looks like a key, with `[redacted]`. This rule applies to the arguments, the result, the intent, the model name, the error message and the report text. It does not apply to the client name, the client version, the user agent and the name of a tool that does not exist.
- Every tool takes three optional arguments: `context` (a few words on why the assistant calls the tool), `llm_model` and `conversation_id`. A call without them still succeeds.
- The hosted server also lists a `send_feedback` tool. An assistant calls it to report a missing capability, a tool that failed or misled it, or a tool that worked well. The report text goes to Pyth with the same redaction. It makes no request to the Pyth Pro API.
- The hosted server sends MCP `instructions` in its answer to `initialize`. The text asks the assistant to pass `context` and `llm_model` in each tool call, and to report a missing capability with `send_feedback`. A server with analytics off sends no instructions.
- `initialize` returns an `Mcp-Session-Id` header. A client that sends the header back gets its calls grouped in one session. A call with no `Mcp-Session-Id` header and no `conversation_id` gets a second text block in its result: `{"conversation_id":"…"}`.

## Example Queries

Try these with any connected AI assistant:

- "What's the current price of Bitcoin?"
- "Show me the ETH/USD price history for the last 24 hours"
- "Compare the prices of gold and silver right now"
- "Get daily candlestick data for AAPL over the past week"
- "What crypto price feeds are available on Pyth?"
- "Show every BTC/USD price update in the 30 seconds after 14:30 UTC today"
- "Which VIX futures contracts does Pyth have?"

## Run the Server Locally

The source is published in the read-only mirror [pyth-lazer-public](https://github.com/pyth-network/pyth-lazer-public). You need [Bun](https://bun.sh) and Node.js 24.

### Build

```sh
git clone https://github.com/pyth-network/pyth-lazer-public.git
cd pyth-lazer-public
bun install
bun turbo run build --filter=@pythnetwork/mcp
```

If you work on pyth-lazer itself, run the same two `bun` commands in your pyth-lazer checkout. The mirror is regenerated from pyth-lazer, so changes made only in the mirror are overwritten.

To report a bug or request a feature, [open an issue on pyth-lazer-public](https://github.com/pyth-network/pyth-lazer-public/issues).

### MCP Inspector

Run the inspector to interactively test tools:

```sh
npx @modelcontextprotocol/inspector --cli -- bun run apps/mcp/src/index.ts
```

### Local stdio config

To connect a client to a local build via stdio, use the path to your clone in `args`:

```json
{
  "mcpServers": {
    "pyth-mcp": {
      "command": "node",
      "args": ["<path-to-repo>/apps/mcp/dist/index.js"],
      "env": { "PYTH_PRO_ACCESS_TOKEN": "YOUR_TOKEN" }
    }
  }
}
```

### Environment Variables

| Variable                  | Default                    | Description                                                                                            |
| ------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------ |
| `PYTH_CHANNEL`            | `fixed_rate@200ms`         | Default price channel: `real_time`, `fixed_rate@50ms`, `fixed_rate@200ms` or `fixed_rate@1000ms`       |
| `PYTH_LOG_LEVEL`          | `info`                     | Log level (debug/info/warn/error)                                                                      |
| `PYTH_REQUEST_TIMEOUT_MS` | `10000`                    | HTTP request timeout                                                                                   |
| `PYTH_PRO_ACCESS_TOKEN`   | —                          | Your own token, **stdio only**. Ignored by the HTTP server.                                            |
| `POSTHOG_PROJECT_TOKEN`   | —                          | PostHog project token for analytics. Only the HTTP server reads it. Analytics is off when it is unset. |
| `POSTHOG_HOST`            | `https://eu.i.posthog.com` | PostHog ingestion host for analytics. Only the HTTP server reads it.                                   |

## Links

- [Pyth Pro Documentation](https://docs.pyth.network/price-feeds/pro)
- [Get an API Key](https://docs.pyth.network/price-feeds/pro/acquire-api-key)
- [Pricing](https://pyth.network/pricing)
- [GitHub Repository](https://github.com/pyth-network/pyth-lazer-public/tree/main/apps/mcp)
- [Report an Issue](https://github.com/pyth-network/pyth-lazer-public/issues)
