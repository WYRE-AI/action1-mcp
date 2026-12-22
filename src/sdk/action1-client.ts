/**
 * Action1 REST API client — embedded in action1-mcp for v1.
 *
 * Lives in src/sdk/ (not src/utils/) so the eventual factor-out to
 * @wyre-ai/node-action1 is a `git mv src/sdk/ → new-repo/src/` rather
 * than code archaeology. See playbook §"embed vs separate-SDK is a size-class
 * decision" for the rule.
 *
 * API surface mapped from Action1Corp/PSAction1 (MIT, vendor-owned) Get-Action1
 * Query enum and Action1 MCP (Apache-2.0, see NOTICE).
 *
 * Auth: OAuth 2.0 client credentials grant
 *   POST https://app.action1.com/api/3.0/oauth2/token (NorthAmerica)
 *   form: grant_type=client_credentials, client_id, client_secret
 *   returns: { access_token (JWT, 1h), refresh_token, expires_in, token_type: 'bearer' }
 *
 * Region routing: Action1 hosts per-region. Base URL is derived from region
 * because the token endpoint and resource endpoints share the same host — never
 * hardcode app.action1.com for the token exchange.
 *
 * Original resource paths. Action1's gateway answers an unknown route with
 * 403, not 404, so a wrong path here presents as a permissions problem and is
 * easy to misdiagnose — see src/__tests__/sdk/action1-client.test.ts, which pins
 * every one of these:
 *   GET /api/3.0/organizations
 *   GET /api/3.0/endpoints/managed/<org>          — list endpoints
 *   GET /api/3.0/endpoints/managed/<org>/<eid>    — endpoint detail
 *   GET /api/3.0/updates/<org>                    — missing updates
 *   GET /api/3.0/policies/instances/<org>         — automations / policies
 *
 * NOTE on the last one: Action1 renamed this resource. The current OpenAPI
 * reference documents it as /api/3.0/automations/instances/<org>, though its
 * operationId is still literally `policies_instances_orgId_get`. The vendor's
 * own PSAction1 module still calls /policies/instances/<org>, which remains a
 * live alias and is what we have verified end to end. Migrating to the
 * /automations/ spelling needs live-tenant verification first.
 */

/**
 * Action1's regional API hosts, as listed in the official OpenAPI `servers`
 * array and in PSAction1's Action1.Hosts.ps1.
 *
 * There is deliberately no "AsiaPacific" entry: `app.ap.action1.com` does not
 * exist (NXDOMAIN) and never did. It was carried here as a plausible-looking
 * guess, so selecting that region failed with an opaque DNS error. Australia is
 * Action1's only Asia-Pacific-area data centre. AsiaPacific is NOT silently
 * remapped to Australia — that would move customer data across a residency
 * boundary without consent, so an explicit error is the correct behaviour.
 */
const REGION_HOSTS = {
  NorthAmerica: "app.action1.com",
  "NorthAmerica-2": "app.na-2.action1.com",
  Europe: "app.eu.action1.com",
  Australia: "app.au.action1.com",
} as const;

export type Action1Region = keyof typeof REGION_HOSTS;

/** Shorthand accepted by the vendor's own Set-Action1Region ValidateSet. */
const REGION_ALIASES: Record<string, Action1Region> = {
  "NA-2": "NorthAmerica-2",
};

export interface Action1ClientOptions {
  apiKey: string;
  secret: string;
  region: Action1Region;
  defaultOrgId?: string;
}

interface TokenState {
  accessToken: string;
  expiresAt: number; // epoch ms
  refreshToken: string;
}

export class Action1Client {
  private readonly baseUrl: string;
  private token: TokenState | null = null;

  constructor(private readonly opts: Action1ClientOptions) {
    const region = REGION_ALIASES[opts.region] ?? opts.region;
    const host = REGION_HOSTS[region];
    if (!host) {
      throw new Error(
        `Unknown Action1 region: ${opts.region}. Valid regions are ` +
          `${Object.keys(REGION_HOSTS).join(", ")}. ` +
          `(AsiaPacific was removed — app.ap.action1.com does not exist. ` +
          `Australia is Action1's Asia-Pacific-area data centre, but switching ` +
          `to it changes where your data resides, so set it deliberately.)`,
      );
    }
    this.baseUrl = `https://${host}`;
  }

  private async ensureToken(): Promise<string> {
    const now = Date.now();
    if (this.token && this.token.expiresAt > now + 60_000) {
      return this.token.accessToken;
    }
    // Refresh path skipped for v1 — re-mint via client_credentials. Refresh
    // token plumbing is a follow-up once we have rate-limit pressure.
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: this.opts.apiKey,
      client_secret: this.opts.secret,
    });
    const res = await fetch(`${this.baseUrl}/api/3.0/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Action1HttpError(`Action1 OAuth token failed: ${res.status} ${text}`, res.status);
    }
    const json = (await res.json()) as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
      token_type: string;
    };
    this.token = {
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      expiresAt: now + json.expires_in * 1000,
    };
    return this.token.accessToken;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await this.ensureToken();
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Action1HttpError(
        `Action1 ${init.method ?? "GET"} ${path} failed: ${res.status} ${text}`,
        res.status,
      );
    }
    return (await res.json()) as T;
  }

  /**
   * Resolve the organization for a call: the explicit `orgId`, else this client's configured
   * `defaultOrgId`. Clients from `getClient()` carry the current request's default organization.
   * @throws If neither is a non-blank string.
   */
  organizationId(orgId?: string) {
    const id = orgId ?? this.opts.defaultOrgId;
    if (!id?.trim()) throw new Error("organization_id is required (no defaultOrgId configured)");
    return id;
  }

  private org(args: Scope) {
    return segment(this.organizationId(args.orgId));
  }

  private read<T extends Row | Row[] = Row>(path: string, { limit, from, filters }: PageOptions = {}) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...filters, from, limit })) {
      if (value !== undefined) params.set(key, String(value));
    }
    return this.request<T>(`/api/3.0/${path}${params.size ? "?" + params : ""}`);
  }

  private async list(path: string, args?: PageOptions) {
    return rows(await this.read<Row | Row[]>(path, args));
  }

  /**
   * Check connectivity with `GET /me` and report the regional host, region and default organization.
   * Never relays the profile, upstream error body or OAuth failure details. When the check fails,
   * `connected` is false and `status` carries the vendor HTTP status (including an OAuth failure)
   * when one was received; it is omitted for network or non-HTTP failures.
   */
  async getConnectionInfo() {
    // Never relay the profile, upstream error body or OAuth failure details.
    let status: number | undefined;
    const connected = await this.read("me").then(
      () => true,
      (error: unknown) => {
        status = vendorStatus(error);
        return false;
      },
    );
    return {
      connected,
      ...(status !== undefined && { status }),
      host: new URL(this.baseUrl).host,
      region: this.opts.region,
      credentials_configured: Boolean(this.opts.apiKey && this.opts.secret),
      default_org_id: this.opts.defaultOrgId ?? null,
    };
  }

  /** List organizations visible to the credentials, with optional paging. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listOrganizations(args?: PageOptions) {
    return this.list("organizations", args);
  }

  /** Search endpoints, software packages and reports by name within one organization. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  search(query: string, args: PageOptions) {
    return this.list(`search/${this.org(args)}`, { limit: args.limit, filters: { query } });
  }

  /** List managed endpoints in one organization. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  async listEndpoints(args: PageOptions) {
    return this.list(`endpoints/managed/${this.org(args)}`, args);
  }

  /** Read one managed endpoint. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  async getEndpoint(endpointId: string, args: Scope) {
    return this.read(`endpoints/managed/${this.org(args)}/${segment(endpointId)}`);
  }

  /** List installed software for an organization, or for one endpoint when `endpointId` is given. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listInstalledSoftware(args: PageOptions, endpointId?: string) {
    return this.list(
      `installed-software/${this.org(args)}/data${endpointId ? "/" + segment(endpointId) : ""}`,
      args,
    );
  }

  /** List endpoint groups in one organization. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listEndpointGroups(args: PageOptions) {
    return this.list(`endpoints/groups/${this.org(args)}`, args);
  }

  /** Read one endpoint group. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  getEndpointGroup(id: string, args: Scope) {
    return this.read(`endpoints/groups/${this.org(args)}/${segment(id)}`);
  }

  /** List the endpoints in one endpoint group. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listGroupMembers(id: string, args: PageOptions) {
    return this.list(`endpoints/groups/${this.org(args)}/${segment(id)}/contents`, args);
  }

  /** List missing updates for an organization, or for one endpoint when `endpointId` is given. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  async listMissingUpdates(args: PageOptions, endpointId?: string) {
    const org = this.org(args);
    return this.list(
      endpointId ? `endpoints/managed/${org}/${segment(endpointId)}/missing-updates` : `updates/${org}`,
      args,
    );
  }

  /** Read a software repository package, including its versions. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  getPackage(pkg: string, args: Scope) {
    return this.read(`software-repository/${this.org(args)}/${segment(pkg)}`, {
      filters: { fields: "versions" },
    });
  }

  /** Read one version of a software repository package. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  getPackageVersion(pkg: string, version: string, args: Scope) {
    return this.read(
      `software-repository/${this.org(args)}/${segment(pkg)}/versions/${segment(version)}`,
    );
  }

  /** List endpoints missing a specific package version. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listUpdateEndpoints(pkg: string, version: string, args: PageOptions) {
    return this.list(
      `updates/${this.org(args)}/${segment(pkg)}/versions/${segment(version)}/endpoints`,
      args,
    );
  }

  /** List vulnerabilities in one organization. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listVulnerabilities(args: PageOptions) {
    return this.list(`vulnerabilities/${this.org(args)}`, args);
  }

  /** Read one vulnerability by CVE ID. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  getVulnerability(cve: string, args: Scope) {
    return this.read(`vulnerabilities/${this.org(args)}/${segment(cve)}`);
  }

  /** List endpoints affected by one CVE. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listVulnerabilityEndpoints(cve: string, args: PageOptions) {
    return this.list(`vulnerabilities/${this.org(args)}/${segment(cve)}/endpoints`, args);
  }

  /** List past remediation records for one CVE. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listVulnerabilityRemediations(cve: string, args: PageOptions) {
    return this.list(`vulnerabilities/${this.org(args)}/${segment(cve)}/remediations`, args);
  }

  /** List all reports, including subtrees. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listReports() {
    return this.list("reports/all", { filters: { subtree: "Yes" } });
  }

  /** Read report data rows plus the report's counters (`rows` and totals). Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  async getReportSnapshot(id: string, args: PageOptions) {
    const data = await this.read<Row | Row[]>(`reportdata/${this.org(args)}/${segment(id)}/data`, args);
    const { last_requery, total_items, total_errors, total_live_responses, total_sent_requests } =
      Array.isArray(data) ? {} : data;
    return {
      rows: rows(data),
      last_requery,
      total_items,
      total_errors,
      total_live_responses,
      total_sent_requests,
    };
  }

  /** List errors recorded for a report. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listReportErrors(id: string, args: PageOptions) {
    return this.list(`reportdata/${this.org(args)}/${segment(id)}/errors`, args);
  }

  /** Read the drilldown rows for one report row. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  getReportDrilldown(id: string, row: string, args: PageOptions) {
    return this.list(`reportdata/${this.org(args)}/${segment(id)}/data/${segment(row)}/drilldown`, args);
  }

  /** List automation schedules. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listAutomationSchedules(args: PageOptions) {
    return this.list(`automations/schedules/${this.org(args)}`, args);
  }

  /** List automation run instances. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  listAutomationInstances(args: PageOptions) {
    return this.list(`automations/instances/${this.org(args)}`, args);
  }

  /** Read one automation schedule definition. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  getAutomationDefinition(id: string, args: Scope) {
    return this.read(`automations/schedules/${this.org(args)}/${segment(id)}`);
  }

  /** List deployment statuses for one automation schedule. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  getAutomationDeploymentStatuses(id: string, args: PageOptions) {
    return this.list(`automations/schedules/${this.org(args)}/${segment(id)}/deployment-statuses`, args);
  }

  /** Read one automation run instance. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  getAutomationInstanceStatus(id: string, args: Scope) {
    return this.read(`automations/instances/${this.org(args)}/${segment(id)}`);
  }

  /** List per-endpoint results for one automation run. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  getAutomationInstanceResults(id: string, args: PageOptions) {
    return this.list(`automations/instances/${this.org(args)}/${segment(id)}/endpoint-results`, args);
  }

  /** List details for one endpoint in one automation run. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  getAutomationEndpointDetails(id: string, endpoint: string, args: PageOptions) {
    return this.list(
      `automations/instances/${this.org(args)}/${segment(id)}/endpoint-results/${segment(endpoint)}/details`,
      args,
    );
  }

  /** List enterprise-wide audit events (not organization-scoped in the path), with optional paging and filters. Callers must filter the rows to the requested organization. List reads normalize bare arrays and `{ items }` pages. */
  listAuditEvents(args: PageOptions) {
    return this.list("audit/events", args);
  }

  /** List policy instances (automation instances alias) for one organization. Organization-scoped reads use `orgId`, else the client's default organization, and reject when neither is set. List reads normalize bare arrays and `{ items }` pages. */
  async listPolicies(args: Scope) {
    return this.list(`policies/instances/${this.org(args)}`);
  }
}

/** A JSON object returned by Action1. Fields vary by resource and are passed through as received. */
export type Row = Record<string, unknown>;
interface Scope {
  orgId?: string;
}
/**
 * Scope and paging for list reads. `orgId` falls back to the client's default organization;
 * `limit` and `from` are sent as query parameters only when set, and `filters` become query
 * parameters.
 */
export interface PageOptions extends Scope {
  limit?: number;
  from?: number;
  filters?: Record<string, string | number | undefined>;
}

/**
 * An HTTP failure from Action1. The message keeps the upstream response body for existing
 * callers; use {@link vendorStatus} to expose only the status code to tool results.
 */
export class Action1HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "Action1HttpError";
  }
}

/** The vendor HTTP status of a failed Action1 call, or undefined when the failure was not an HTTP response. */
export function vendorStatus(error: unknown): number | undefined {
  return error instanceof Action1HttpError ? error.status : undefined;
}

function segment(value: string) {
  if (!value.trim() || value === "." || value === "..")
    throw new Error("Invalid Action1 path parameter");
  return encodeURIComponent(value);
}

// Some resources return a bare array, others a ResultPage (`{ items: [...] }`); both become rows.
// Anything else is rejected rather than reported as an empty list. Object reads
// (including report counters) must retain their original fields.
function rows(data: Row | Row[]): Row[] {
  if (Array.isArray(data)) return data;
  if (!Array.isArray(data.items)) throw new Error("Expected an Action1 list or items page");
  return data.items;
}
