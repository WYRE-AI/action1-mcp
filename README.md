# Action1 MCP Server

[![MCP Compatible](https://img.shields.io/badge/MCP-compatible-blue)](https://modelcontextprotocol.io)
[![License](https://img.shields.io/badge/license-Apache--2.0-green)](LICENSE)

MCP server for [Action1](https://www.action1.com/) — endpoint inventory, patch visibility, and policy automation via the [Model Context Protocol](https://modelcontextprotocol.io).

All 29 tools are read-only. Action1 resource requests use GET. Only the OAuth token exchange uses POST.

## Tools

For organization-scoped calls, pass `organization_id` or configure `ACTION1_DEFAULT_ORG_ID`. Fleet briefs take an explicit list of organizations. Paged reads use a zero-based `from` offset and a `limit` of 100 by default, capped at 500. Calling `action1_list_organizations` without paging keeps the API's default page. Some filters run locally on the returned page. Where the response includes `scanned`, advance by that number even if no rows matched.

| Tool | Description and key arguments |
|---|---|
| `action1_navigate` | Discover tools by `domain` — connection, organizations, endpoints, policies, updates, vulnerabilities, reports, automations or audit. |
| `action1_get_connection_info` | Check connectivity and show the region, host, credential configuration flag and default organization. |
| `action1_list_organizations` | List accessible tenants and optionally match `query` against names on the page. |
| `action1_search` | Find endpoints, software packages and reports by `query`. |
| `action1_list_endpoints` | List devices by `query`, `group_id`, `platform`, `status`, `online_status`, `update_status`, `vulnerability_status` or `reboot_required`. |
| `action1_get_endpoint` | Get full device details and an interactive card by `endpoint_id`. |
| `action1_list_installed_software` | Search inventory by `query`, optionally for one `endpoint_id`. Organization inventory supports `live_only`. |
| `action1_list_endpoint_groups` | Find device groups by optional `query`. |
| `action1_list_group_members` | Get group details and devices for `group_id`. |
| `action1_list_missing_updates` | List missing patches by `endpoint_id`, `severity`, `approval_status` or `released_since` (YYYY-MM-DD). Organization reads also support `only_latest`, `sla_start_day` and `sla_end_day`. |
| `action1_get_update_impact` | Read version evidence and affected devices for `package_id` and `version_id`. |
| `action1_get_fleet_brief` | Summarize devices, CVEs and recent automation runs for 1–5 `org_ids`. Optional `window_days` (1–31), `severity` and `include_unknown`. |
| `action1_get_patch_readiness` | Compare updates with 1–5 `group_ids` and an ISO 8601 `deadline` with time zone. Optional `severity` and `include_unknown`. |
| `action1_list_vulnerabilities` | Filter by `endpoint_id`, `cve_ids`, `severity`, `cisa_kev`, `remediable`, `remediation_status`, `remediation_days_min` or `remediation_days_max`. |
| `action1_get_vulnerability_impact` | Get vulnerability evidence and affected devices for `cve_id`. |
| `action1_list_vulnerability_remediations` | List past remediation records for `cve_id`. |
| `action1_list_reports` | Search report definitions by `query` and `category_id`. |
| `action1_get_report_snapshot` | Read saved rows for `report_id` with optional `query`, `endpoint_id`, `live_only` and `include_details`. |
| `action1_get_report_status` | Inspect collection progress, freshness and errors for `report_id`. |
| `action1_get_report_drilldown` | Read child rows for `report_id` and `parent_row_id`, optionally filtered by `query` and `live_only`. |
| `action1_list_automation_schedules` | Find schedules by optional `query`. |
| `action1_list_automation_instances` | Find runs by optional `query` or `endpoint_id`. |
| `action1_get_automation_definition` | Read timing, actions and targets for a schedule's `automation_id`. |
| `action1_get_automation_deployment_statuses` | Inspect scheduled deployments by `automation_id`. |
| `action1_get_automation_instance_results` | List per-device outcomes by `instance_id` and optional `status`. |
| `action1_get_automation_instance_status` | Check progress and timing for `instance_id`. |
| `action1_get_automation_endpoint_details` | Read individual step outcomes for `instance_id` and `endpoint_id`. |
| `action1_list_audit_events` | Read events for one organization between `time_from` and `time_to` (UTC YYYY-MM-DD_HH-MM-SS, up to 31 days). Optional `actor` and `events`. |
| `action1_list_policies` | List policies through the verified legacy `/policies/instances/{org}` alias. |

Fleet briefs sample up to 100 devices, 50 vulnerabilities and 50 runs per organization. Patch readiness samples up to 100 devices per group, scans 100 updates and checks up to 10 versions in SLA deadline order against 100 affected devices each. Both tools default to Critical severity. Check `partial` and `source_failures` before drawing conclusions from a sample. Failed sources are also listed in `source_failure_details` with the vendor HTTP `status` when Action1 returned one (the response body is never included). `action1_get_patch_readiness` requires a real calendar `deadline`; impossible dates such as `2027-02-30T12:00:00Z` are rejected. A candidate's `decision_state` is `unknown` instead of `ready` when its target evidence is partial, for example when one requested group could not be read; `effective_approval` still shows the approval. `action1_get_connection_info` reports the vendor HTTP `status` when the connectivity check fails. In gateway mode, a call that omits `organization_id` uses the default organization from that request's own headers.

The 27 Action1 tools follow the official Action1 MCP server (Apache-2.0, see [NOTICE](NOTICE)). This implementation uses the TypeScript server's credentials, offset pagination and JSON responses. The legacy policy route follows [PSAction1](https://github.com/Action1Corp/PSAction1).

### Interactive Device Card (MCP Apps)

`action1_get_endpoint` renders as an interactive device-summary card in MCP
Apps hosts (Claude Desktop/web) — status, OS, user, IP, agent version,
reboot-required, and missing-update counts at a glance; plain-JSON behavior is
unchanged in other hosts. The card is read-only (matching the v1 tool surface),
neutral by default, and brandable via `window.__BRAND__` injection or
`MCP_BRAND_*` env vars (`MCP_BRAND_NAME`, `MCP_BRAND_LOGO_URL`,
`MCP_BRAND_PRIMARY_COLOR`, `MCP_BRAND_ACCENT_COLOR`, `MCP_BRAND_BG`,
`MCP_BRAND_TEXT`) — no rebuild needed.

## Usage

### Claude Desktop (MCPB)

Install via the MCPB bundle from the [latest release](https://github.com/WYRE-AI/action1-mcp/releases).

Required credentials (created in Action1 → Settings → API Credentials, **non-recoverable on creation — copy immediately**):
- API Key (Client ID)
- Secret
- Region (`NorthAmerica` default; also `NorthAmerica-2`, `Europe`, `Australia`)
- Optional default organization id (for single-tenant use)

### Stdio (direct)

```bash
ACTION1_API_KEY=... \
ACTION1_SECRET=... \
ACTION1_REGION=NorthAmerica \
ACTION1_DEFAULT_ORG_ID=org-... \
npx -y github:WYRE-AI/action1-mcp
```

### HTTP

`CONDUIT_S2S_SECRET` is required. If it is empty or a known placeholder (`changeme`, `replace-with-a-real-secret`, and similar), the HTTP server logs an error and exits non-zero. It never prints the secret. Generate one with `openssl rand -hex 32`.

`MCP_HTTP_HOST` defaults to `127.0.0.1` when unset. Set `0.0.0.0` only when `CONDUIT_S2S_SECRET` is set. The container image does that and sets `AUTH_MODE=gateway`. `MCP_HTTP_PORT` (or `PORT`) selects the port and defaults to `8080`.

`MCP_ALLOW_INSECURE_DEV=1` starts HTTP without `CONDUIT_S2S_SECRET`, logs a warning, skips `X-Gateway-S2S`, and binds `127.0.0.1` only. A non-loopback `MCP_HTTP_HOST` (including `0.0.0.0`) refuses to start. A placeholder secret is still rejected. Local development only.

`/health` stays unauthenticated and does not read credentials. The stdio transport does not use `CONDUIT_S2S_SECRET`.

#### X-Gateway-S2S

Every HTTP request except `/health` must include `X-Gateway-S2S` when a secret is configured. The value is `t=<unix seconds>,v1=<hex>`, where the hex is HMAC-SHA256 of the literal string `t=<unix seconds>` keyed with `CONDUIT_S2S_SECRET` (64 lowercase hex characters). The timestamp must be within 300 seconds of the server clock. A missing or invalid header is HTTP 401, before vendor credentials are read.

```bash
TS=$(date +%s)
SIG=$(printf 't=%s' "$TS" | openssl dgst -sha256 -hmac "$CONDUIT_S2S_SECRET" -hex | awk '{print $NF}')
curl -sS http://127.0.0.1:8080/ \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H "X-Gateway-S2S: t=${TS},v1=${SIG}" \
  -H "X-Action1-API-Key: $ACTION1_API_KEY" \
  -H "X-Action1-Secret: $ACTION1_SECRET" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

#### Gateway mode (`AUTH_MODE=gateway`)

The Docker image and Compose file default to gateway mode. Every request must include:

- `X-Action1-API-Key`
- `X-Action1-Secret`
- `X-Action1-Region` (optional)
- `X-Action1-Default-Org-Id` (optional)

A request missing the API key or secret gets `401` and does not fall back to `ACTION1_API_KEY` / `ACTION1_SECRET` in the process environment. Those headers are the only credential source for that request.

```bash
docker run \
  -e CONDUIT_S2S_SECRET="$CONDUIT_S2S_SECRET" \
  -p 127.0.0.1:8080:8080 \
  ghcr.io/wyre-ai/action1-mcp:latest
```

Compose refuses to start when `CONDUIT_S2S_SECRET` is unset, publishes `127.0.0.1:8080:8080`, and does not pass static Action1 credentials into the container:

```bash
CONDUIT_S2S_SECRET="$CONDUIT_S2S_SECRET" docker compose up
```

#### Single-tenant HTTP (`AUTH_MODE=env`)

Requests still require a valid `X-Gateway-S2S` header. Vendor credentials come from `ACTION1_API_KEY` and `ACTION1_SECRET` when the request does not carry those headers.

```bash
docker run \
  -e CONDUIT_S2S_SECRET="$CONDUIT_S2S_SECRET" \
  -e AUTH_MODE=env \
  -e ACTION1_API_KEY="$ACTION1_API_KEY" \
  -e ACTION1_SECRET="$ACTION1_SECRET" \
  -e ACTION1_REGION=NorthAmerica \
  -p 127.0.0.1:8080:8080 \
  ghcr.io/wyre-ai/action1-mcp:latest
```

Local HTTP without a secret is development-only. It binds `127.0.0.1` and logs a warning:

```bash
MCP_TRANSPORT=http MCP_ALLOW_INSECURE_DEV=1 npm start
```

## Architecture

```
src/
├── index.ts                  # stdio + HTTP transports, tool dispatch, S2S startup
├── s2s-verify.ts             # X-Gateway-S2S HMAC-SHA256 check
├── card.builder.ts           # MCP Apps device-card normalization + brand injection
├── resources.ts              # resources/list + resources/read (ui:// device card)
├── generated/
│   └── device-card-html.ts   # committed vite single-file bundle (npm run build:ui)
├── sdk/
│   └── action1-client.ts     # embedded REST + OAuth client
├── utils/
│   ├── client.ts             # credential resolution (env vs gateway headers)
│   └── types.ts              # DomainHandler interface
├── domains/                  # one file per resource type
│   ├── index.ts              # lazy domain registry
│   ├── common.ts             # schemas, validation and response helpers
│   ├── connection.ts
│   ├── organizations.ts
│   ├── audit.ts
│   ├── automations.ts
│   ├── reports.ts
│   ├── vulnerabilities.ts
│   ├── workflows.ts          # fleet brief and patch readiness
│   ├── endpoints.ts
│   ├── policies.ts
│   └── updates.ts
└── __tests__/                # domain tests + MCP Apps contract tests
ui/                           # device-card source (index.html + device-card.ts)
```

Per-request credential isolation via `AsyncLocalStorage` — concurrent requests in HTTP mode never share credentials through `process.env`.

## Development

```bash
npm install
npm run build
npm test
npm run dev      # tsc --watch
npm run lint     # eslint
npm run typecheck
```

## Verifying the image

Release images on `ghcr.io/wyre-ai/action1-mcp` are signed with
[cosign](https://docs.sigstore.dev/cosign/overview/) keyless signing (Sigstore,
GitHub OIDC) by the shared
[release workflow](https://github.com/WYRE-AI/reusable-workflows#verifying-the-image).
Releases published before signing was turned on are not signed.

**cosign v3 or later is required.** Images are signed with cosign v3, which uses
the new Sigstore bundle format; cosign v2 does not find the signature.

Resolve the tag to a digest, then verify the digest:

```bash
IMAGE=ghcr.io/wyre-ai/action1-mcp
DIGEST=$(docker buildx imagetools inspect "$IMAGE:latest" --format '{{json .Manifest.Digest}}' | tr -d '"')

cosign verify "$IMAGE@$DIGEST" \
  --certificate-identity-regexp '^https://github\.com/WYRE-AI/reusable-workflows/\.github/workflows/mcp-server-release\.yml@.+$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-github-workflow-repository WYRE-AI/action1-mcp \
  --certificate-github-workflow-ref refs/heads/main \
  --certificate-github-workflow-trigger push
```

Deploy by the `@sha256:...` digest, not a tag. Each release's workflow summary
prints the digest and this command with the values filled in.

## License

Apache-2.0. See [LICENSE](LICENSE).
