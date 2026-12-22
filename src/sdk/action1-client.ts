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
      throw new Error(`Action1 OAuth token failed: ${res.status} ${text}`);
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
      throw new Error(`Action1 ${init.method ?? "GET"} ${path} failed: ${res.status} ${text}`);
    }
    return (await res.json()) as T;
  }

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

  async getConnectionInfo() {
    // Never relay the profile, upstream error body or OAuth failure details.
    const connected = await this.read("me").then(
      () => true,
      () => false,
    );
    return {
      connected,
      host: new URL(this.baseUrl).host,
      region: this.opts.region,
      credentials_configured: Boolean(this.opts.apiKey && this.opts.secret),
      default_org_id: this.opts.defaultOrgId ?? null,
    };
  }

  listOrganizations(args?: PageOptions) {
    return this.list("organizations", args);
  }

  search(query: string, args: PageOptions) {
    return this.list(`search/${this.org(args)}`, { limit: args.limit, filters: { query } });
  }

  async listEndpoints(args: PageOptions) {
    return this.list(`endpoints/managed/${this.org(args)}`, args);
  }

  async getEndpoint(endpointId: string, args: Scope) {
    return this.read(`endpoints/managed/${this.org(args)}/${segment(endpointId)}`);
  }

  listInstalledSoftware(args: PageOptions, endpointId?: string) {
    return this.list(
      `installed-software/${this.org(args)}/data${endpointId ? "/" + segment(endpointId) : ""}`,
      args,
    );
  }

  listEndpointGroups(args: PageOptions) {
    return this.list(`endpoints/groups/${this.org(args)}`, args);
  }

  getEndpointGroup(id: string, args: Scope) {
    return this.read(`endpoints/groups/${this.org(args)}/${segment(id)}`);
  }

  listGroupMembers(id: string, args: PageOptions) {
    return this.list(`endpoints/groups/${this.org(args)}/${segment(id)}/contents`, args);
  }

  async listMissingUpdates(args: PageOptions, endpointId?: string) {
    const org = this.org(args);
    return this.list(
      endpointId ? `endpoints/managed/${org}/${segment(endpointId)}/missing-updates` : `updates/${org}`,
      args,
    );
  }

  getPackage(pkg: string, args: Scope) {
    return this.read(`software-repository/${this.org(args)}/${segment(pkg)}`, {
      filters: { fields: "versions" },
    });
  }

  getPackageVersion(pkg: string, version: string, args: Scope) {
    return this.read(
      `software-repository/${this.org(args)}/${segment(pkg)}/versions/${segment(version)}`,
    );
  }

  listUpdateEndpoints(pkg: string, version: string, args: PageOptions) {
    return this.list(
      `updates/${this.org(args)}/${segment(pkg)}/versions/${segment(version)}/endpoints`,
      args,
    );
  }

  listVulnerabilities(args: PageOptions) {
    return this.list(`vulnerabilities/${this.org(args)}`, args);
  }

  getVulnerability(cve: string, args: Scope) {
    return this.read(`vulnerabilities/${this.org(args)}/${segment(cve)}`);
  }

  listVulnerabilityEndpoints(cve: string, args: PageOptions) {
    return this.list(`vulnerabilities/${this.org(args)}/${segment(cve)}/endpoints`, args);
  }

  listVulnerabilityRemediations(cve: string, args: PageOptions) {
    return this.list(`vulnerabilities/${this.org(args)}/${segment(cve)}/remediations`, args);
  }

  listReports() {
    return this.list("reports/all", { filters: { subtree: "Yes" } });
  }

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

  listReportErrors(id: string, args: PageOptions) {
    return this.list(`reportdata/${this.org(args)}/${segment(id)}/errors`, args);
  }

  getReportDrilldown(id: string, row: string, args: PageOptions) {
    return this.list(`reportdata/${this.org(args)}/${segment(id)}/data/${segment(row)}/drilldown`, args);
  }

  listAutomationSchedules(args: PageOptions) {
    return this.list(`automations/schedules/${this.org(args)}`, args);
  }

  listAutomationInstances(args: PageOptions) {
    return this.list(`automations/instances/${this.org(args)}`, args);
  }

  getAutomationDefinition(id: string, args: Scope) {
    return this.read(`automations/schedules/${this.org(args)}/${segment(id)}`);
  }

  getAutomationDeploymentStatuses(id: string, args: PageOptions) {
    return this.list(`automations/schedules/${this.org(args)}/${segment(id)}/deployment-statuses`, args);
  }

  getAutomationInstanceStatus(id: string, args: Scope) {
    return this.read(`automations/instances/${this.org(args)}/${segment(id)}`);
  }

  getAutomationInstanceResults(id: string, args: PageOptions) {
    return this.list(`automations/instances/${this.org(args)}/${segment(id)}/endpoint-results`, args);
  }

  getAutomationEndpointDetails(id: string, endpoint: string, args: PageOptions) {
    return this.list(
      `automations/instances/${this.org(args)}/${segment(id)}/endpoint-results/${segment(endpoint)}/details`,
      args,
    );
  }

  listAuditEvents(args: PageOptions) {
    return this.list("audit/events", args);
  }

  async listPolicies(args: Scope) {
    return this.list(`policies/instances/${this.org(args)}`);
  }
}

export type Row = Record<string, unknown>;
interface Scope {
  orgId?: string;
}
export interface PageOptions extends Scope {
  limit?: number;
  from?: number;
  filters?: Record<string, string | number | undefined>;
}

function segment(value: string) {
  if (!value.trim() || value === "." || value === "..")
    throw new Error("Invalid Action1 path parameter");
  return encodeURIComponent(value);
}

// Some resources return a bare array, others a ResultPage. Object reads
// (including report counters) must retain their original fields.
function rows(data: Row | Row[]): Row[] {
  if (Array.isArray(data)) return data;
  if (!Array.isArray(data.items)) throw new Error("Expected an Action1 list or items page");
  return data.items;
}
