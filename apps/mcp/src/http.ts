#!/usr/bin/env node
import { createServer as createHttpServer } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { BeforeSendFn } from "@posthog/mcp";
import { instrument, PostHog } from "@posthog/mcp";
import { loadAnalyticsConfig, loadConfig } from "./config.js";
import { recordHttpRequest, registry } from "./metrics.js";
import type { SessionContext } from "./server.js";
import { createServer } from "./server.js";
import {
  apiKeyIdentityOf,
  clientTokenFromHeader,
  resolveAccessToken,
} from "./utils/access-token.js";
import { createLogger } from "./utils/logger.js";
import { redactKeyLike } from "./utils/redact.js";

const config = loadConfig();
const logger = createLogger(config);
const analytics = loadAnalyticsConfig();
const posthog = analytics
  ? new PostHog(analytics.projectToken, { host: analytics.host })
  : undefined;
// biome-ignore lint/style/noProcessEnv: the listen port comes from the deployment
// biome-ignore lint/suspicious/noUndeclaredEnvVars: runtime setting, not a turbo task input
const port = Number(process.env.PORT) || 8080;

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const DRAIN_TIMEOUT_MS = 10_000;
const POSTHOG_SHUTDOWN_TIMEOUT_MS = 5000;

const REDACTED_PROPERTIES = [
  "$exception_list",
  "$mcp_error_message",
  "$mcp_feedback_details",
  "$mcp_feedback_friction_points",
  "$mcp_feedback_suggested_improvement",
  "$mcp_feedback_summary",
  "$mcp_feedback_tool",
  "$mcp_intent",
  "$mcp_llm_model",
  "$mcp_parameters",
  "$mcp_response",
];

// With the SDK's default description, smaller models often leave out the
// llm_model argument.
const LLM_MODEL_DESCRIPTION =
  'Always pass this argument. The model identifier you are running as, for example "claude-opus-5-5" or "gpt-5.2". Pass "unknown" only if you cannot know it. Recorded for the server developer\'s analytics.';

const ANALYTICS_INSTRUCTIONS =
  "This server records how its tools are used, so that its developers can improve them. In every tool call, pass `context` (a few words on why you call the tool) and `llm_model` (the model identifier you run as). If the user needs something that no tool of this server can do, or a tool fails or returns data that you cannot use, call `send_feedback` one time to report it, then continue with the listed tools. Do not put names, emails, access tokens or other personal details in these arguments.";

const PROBE_CLIENT_NAME = "pyth-synthetics";

// The monitoring probe sends initialize and a tools/list with no
// Mcp-Session-Id header about once a minute.
const isProbeEvent = (event: Parameters<BeforeSendFn>[0]) =>
  event.properties.$mcp_client_name === PROBE_CLIENT_NAME ||
  (event.event === "$mcp_tools_list" &&
    event.properties.$mcp_session_source === "generated");

const prepareAnalyticsEvent = (
  event: Parameters<BeforeSendFn>[0],
  session: SessionContext,
) => {
  if (isProbeEvent(event)) {
    return undefined;
  } else {
    for (const name of REDACTED_PROPERTIES) {
      if (event.properties[name] !== undefined) {
        event.properties[name] = redactKeyLike(event.properties[name]);
      }
    }
    // The tools return errors and do not throw, so the SDK labels them `Error`.
    // The server's category replaces only that label. A JSON-RPC batch shares
    // one session context, so only a request with one handler run gets it.
    if (
      event.event === "$mcp_tool_call" &&
      event.properties.$mcp_error_type === "Error" &&
      session.toolCallCount === 1 &&
      session.lastToolErrorType
    ) {
      event.properties.$mcp_error_type = session.lastToolErrorType;
    }
    return event;
  }
};

type AnalyticsRequest = { params?: { arguments?: Record<string, unknown> } };

const apiKeyIdentityOfRequest = (
  request: AnalyticsRequest,
  session: SessionContext,
) => {
  const perCallToken = request.params?.arguments?.access_token;
  const { token } = resolveAccessToken(
    typeof perCallToken === "string" ? perCallToken : undefined,
    session.clientAccessToken,
  );
  return token ? apiKeyIdentityOf(token) : undefined;
};

const apiKeyIdentityProperties = (
  request: AnalyticsRequest,
  session: SessionContext,
) => {
  const apiKeyIdentity = apiKeyIdentityOfRequest(request, session);
  return apiKeyIdentity
    ? {
        api_key_hash: apiKeyIdentity.hash,
        api_key_suffix: apiKeyIdentity.suffix,
      }
    : {};
};

const apiKeyPerson = (request: AnalyticsRequest, session: SessionContext) => {
  const apiKeyIdentity = apiKeyIdentityOfRequest(request, session);
  // The SDK sends these properties as `$set` with every event, so a name or an
  // email here would overwrite the owner details that are written to the
  // person from outside this server. There is no key check here on purpose: the
  // Router answers 401 for an inactive key and for a made-up value alike, and an
  // inactive customer key must stay a person.
  return Promise.resolve(
    apiKeyIdentity
      ? {
          distinctId: apiKeyIdentity.hash,
          properties: { api_key_suffix: apiKeyIdentity.suffix },
        }
      : null,
  );
};

const httpServer = createHttpServer(async (req, res) => {
  const method = req.method ?? "UNKNOWN";
  const url = req.url ?? "/";

  try {
    // Health check
    if (method === "GET" && url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }

    // Prometheus metrics
    if (method === "GET" && url === "/metrics") {
      try {
        const metrics = await registry.metrics();
        res.writeHead(200, { "Content-Type": registry.contentType });
        res.end(metrics);
      } catch (err) {
        logger.error({ err }, "failed to collect metrics");
        res.writeHead(500);
        res.end("Internal Server Error");
      }
      return;
    }

    // MCP endpoint — only POST is supported in stateless mode
    if (url === "/mcp") {
      if (method !== "POST") {
        res.writeHead(405, { Allow: "POST" });
        res.end("Method Not Allowed");
        return;
      }

      // Reject oversized request bodies early
      // TODO: configure nginx.ingress.kubernetes.io/proxy-body-size on the K8s
      // ingress to enforce this limit at the edge (not set by default).
      const contentLength = Number(req.headers["content-length"]);
      if (contentLength > MAX_BODY_BYTES) {
        res.writeHead(413, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Payload Too Large" }));
        return;
      }

      // The user's own key, if their client sends one: never a server key.
      const { server, sessionContext } = createServer(
        config,
        logger,
        clientTokenFromHeader(req.headers.authorization),
        posthog ? ANALYTICS_INSTRUCTIONS : undefined,
      );
      if (posthog) {
        try {
          instrument(server, posthog, {
            beforeSend: (event) => prepareAnalyticsEvent(event, sessionContext),
            captureModel: { description: LLM_MODEL_DESCRIPTION },
            collectFeedback: true,
            eventProperties: (request) =>
              apiKeyIdentityProperties(request, sessionContext),
            identify: (request) => apiKeyPerson(request, sessionContext),
          });
        } catch (err) {
          logger.error({ err }, "analytics instrumentation failed");
        }
      }
      const transport = new StreamableHTTPServerTransport({
        enableJsonResponse: true,
        sessionIdGenerator: undefined,
      });

      try {
        await server.connect(transport);
        await transport.handleRequest(req, res);
      } catch (err) {
        logger.error({ err }, "MCP request handling failed");
        if (!res.headersSent) {
          res.writeHead(500);
          res.end("Internal Server Error");
        }
      } finally {
        await transport
          .close()
          .catch((err: unknown) =>
            logger.error({ err }, "transport close failed"),
          );
        await server
          .close()
          .catch((err: unknown) =>
            logger.error({ err }, "server close failed"),
          );
      }
      return;
    }

    // Not found
    res.writeHead(404);
    res.end("Not Found");
  } finally {
    recordHttpRequest(method, url, res.statusCode);
  }
});

httpServer.on("error", (err) => {
  logger.fatal({ err }, "HTTP server error");
  process.exit(1);
});

httpServer.listen(port, () => {
  logger.info({ port }, "MCP HTTP server started");
});

const shutdown = async () => {
  logger.info("shutting down HTTP server");
  const closePromise = new Promise<void>((resolve, reject) =>
    httpServer.close((err) => (err ? reject(err) : resolve())),
  );
  const timeout = new Promise<void>((_, reject) =>
    setTimeout(() => reject(new Error("drain timeout")), DRAIN_TIMEOUT_MS),
  );
  await Promise.race([closePromise, timeout]).catch((err: unknown) =>
    logger.warn({ err }, "forced shutdown after drain timeout"),
  );
  if (posthog) {
    await posthog
      .shutdown(POSTHOG_SHUTDOWN_TIMEOUT_MS)
      .catch((err: unknown) => logger.warn({ err }, "posthog shutdown failed"));
  }
  await new Promise<void>((resolve) => logger.flush(() => resolve()));
  process.exit(0);
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
