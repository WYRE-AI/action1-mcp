FROM node:26-alpine AS builder
WORKDIR /app
COPY package*.json .npmrc ./
ARG GITHUB_TOKEN
RUN echo "//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}" >> .npmrc && \
    npm ci && \
    rm -f .npmrc
COPY . .
RUN npm run build

FROM node:26-alpine AS runner

# Pull patched busybox (1.38.0-r13+) for CVE-2026-124747, CVE-2026-38753,
# CVE-2026-38755 and CVE-2025-60876; the node:26-alpine base still ships 1.38.0-r9
RUN apk upgrade --no-cache busybox busybox-binsh
LABEL io.modelcontextprotocol.server.name="io.github.WYRE-AI/action1-mcp"
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 mcp
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./

# Prune devDependencies out of the shipped image — the builder stage needs
# them (tsc/vite/vitest etc. for `npm run build`), but the runtime only
# executes `node dist/index.js` and never needs a test/build toolchain.
# Also closes off a false-alarm class: a devDependency-only CVE (e.g.
# GHSA-5xrq-8626-4rwp on vitest, triaged 2026-08-03) would otherwise show up
# as present in the production image even though nothing here ever invokes
# it.
# The runtime only executes node; drop the bundled npm CLI (and its CVE-prone deps)
RUN npm prune --omit=dev && npm cache clean --force && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

USER mcp
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:8080/health || exit 1
# Bind every interface inside the container. Host publish is loopback in
# docker-compose. Startup still refuses to run without a real CONDUIT_S2S_SECRET.
# MCP_ALLOW_INSECURE_DEV=1 refuses to start while this host is 0.0.0.0; that
# bypass only binds 127.0.0.1. Gateway mode reads vendor credentials from
# request headers and never falls back to image env credentials.
ENV MCP_TRANSPORT=http
ENV MCP_HTTP_PORT=8080
ENV MCP_HTTP_HOST=0.0.0.0
ENV AUTH_MODE=gateway
CMD ["node", "dist/index.js"]
