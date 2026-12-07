# Build context is the repo root: docker build -f apps/mcp/Dockerfile .
# Keep in sync with mise.toml at the repo root
ARG BUN_VERSION=1.4.4

# Stage 1: install the app's production dependencies and bundle its source
FROM oven/bun:${BUN_VERSION}-alpine AS builder

WORKDIR /srv

ENV CI=true

# Copy the full monorepo so Bun can resolve the workspace and the catalog.
COPY . .

# --filter limits the install to this app. bun build needs no dev
# dependencies, so the install skips them and stays the runtime set.
RUN bun install --frozen-lockfile --production --filter @pythnetwork/mcp

# Dependencies stay external: pino starts its file transport in a worker
# thread that loads `pino/file` from node_modules at runtime.
RUN cd apps/mcp && bun run build

# Stage 2: production runner on Node
FROM node:24.22.1-alpine3.23@sha256:0468540aa58203ff9e40c2aab3907c52644ab818af6176b1c70a026137dc92a2 AS runner

ENV NODE_ENV=production

RUN addgroup --system --gid 1001 pyth && adduser --system --uid 1001 pyth -G pyth

# Keep the repo layout: apps/mcp/node_modules holds relative symlinks into
# the isolated store at /srv/node_modules/.bun.
COPY --from=builder /srv/node_modules /srv/node_modules
COPY --from=builder /srv/apps/mcp/node_modules /srv/apps/mcp/node_modules
COPY --from=builder /srv/apps/mcp/package.json /srv/apps/mcp/package.json
COPY --from=builder /srv/apps/mcp/dist /srv/apps/mcp/dist

WORKDIR /srv/apps/mcp

USER pyth

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:8080/health || exit 1

CMD ["node", "dist/http.js"]
