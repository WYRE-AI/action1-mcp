import { afterEach, describe, expect, it, vi } from "vitest";
import { listAllTools } from "../../index.js";
import { getDomainHandler, getAvailableDomains } from "../../domains/index.js";
import type { DomainName } from "../../utils/types.js";
import type { Action1Client, Row } from "../../sdk/action1-client.js";
import * as clients from "../../utils/client.js";

afterEach(() => vi.restoreAllMocks());

const scope = { orgId: "org" };
const page = { ...scope, limit: 100 };
const row = { id: "e" };
const rows = [row];
const audit = { time_from: "2026-01-01_00-00-00", time_to: "2026-01-02_00-00-00" };
const event = { org_id: "org", timestamp: audit.time_from };
const snapshot = { rows, total_errors: "1" };
const cases: Array<[DomainName, string, Row, keyof Action1Client, unknown[], unknown, Row]> = [
  [
    "connection",
    "get_connection_info",
    {},
    "getConnectionInfo",
    [],
    { connected: true },
    { connected: true },
  ],
  ["connection", "search", { query: "pc" }, "search", ["pc", page], rows, { count: 1, results: rows }],
  [
    "endpoints",
    "list_installed_software",
    { endpoint_id: "e" },
    "listInstalledSoftware",
    [page, "e"],
    rows,
    { count: 1, software: rows },
  ],
  [
    "endpoints",
    "list_endpoint_groups",
    { query: "pc", from: 5, limit: 1000 },
    "listEndpointGroups",
    [{ ...scope, from: 5, limit: 500, filters: { filter: "pc" } }],
    rows,
    { groups: rows },
  ],
  [
    "endpoints",
    "list_group_members",
    { group_id: "g" },
    "listGroupMembers",
    ["g", page],
    rows,
    { members: rows, group: { id: "g" } },
  ],
  [
    "updates",
    "get_update_impact",
    { package_id: "p", version_id: "v" },
    "listUpdateEndpoints",
    ["p", "v", page],
    rows,
    { endpoints: rows, package_id: "p", version_id: "v" },
  ],
  [
    "updates",
    "get_fleet_brief",
    { org_ids: ["org"] },
    "listEndpoints",
    [page],
    [{ id: "e", status: "Disconnected" }],
    { organizations: [{ endpoints: { disconnected: { count: 1, ids: ["e"] } } }], partial: false },
  ],
  [
    "updates",
    "get_patch_readiness",
    { group_ids: ["g"], deadline: "2030-01-01T00:00:00Z" },
    "listUpdateEndpoints",
    ["p", "v", page],
    rows,
    {
      target_count: 1,
      candidates: [
        { package_id: "p", effective_approval: "Approved", targets: { affected_ids: ["e"] } },
      ],
    },
  ],
  [
    "vulnerabilities",
    "list_vulnerabilities",
    { cve_ids: ["CVE-2025-1234"], severity: "High" },
    "listVulnerabilities",
    [{ ...page, filters: { CVEIDs: "CVE-2025-1234", score: "High" } }],
    rows,
    { vulnerabilities: rows },
  ],
  [
    "vulnerabilities",
    "get_vulnerability_impact",
    { cve_id: "CVE-2025-1234" },
    "listVulnerabilityEndpoints",
    ["CVE-2025-1234", page],
    rows,
    { vulnerability: { cvss_score: "9" }, endpoints: rows },
  ],
  [
    "vulnerabilities",
    "list_vulnerability_remediations",
    { cve_id: "CVE-2025-1234" },
    "listVulnerabilityRemediations",
    ["CVE-2025-1234", page],
    rows,
    { remediations: rows },
  ],
  [
    "reports",
    "list_reports",
    { category_id: "cat", query: "OS" },
    "listReports",
    [],
    [
      { type: "ReportCategory" },
      { id: "r", name: "OS", type: "Report", parent_category: "/categories/cat" },
    ],
    { count: 1, reports: [{ id: "r" }] },
  ],
  [
    "reports",
    "get_report_snapshot",
    { report_id: "r", live_only: true, include_details: true },
    "getReportSnapshot",
    ["r", { ...page, filters: { live_only: "yes", details: "yes" } }],
    snapshot,
    snapshot,
  ],
  [
    "reports",
    "get_report_status",
    { report_id: "r" },
    "listReportErrors",
    ["r", page],
    rows,
    { errors: rows, total_errors: "1" },
  ],
  [
    "reports",
    "get_report_drilldown",
    { report_id: "r", parent_row_id: "a" },
    "getReportDrilldown",
    ["r", "a", page],
    rows,
    { rows },
  ],
  [
    "automations",
    "list_automation_schedules",
    {},
    "listAutomationSchedules",
    [page],
    rows,
    { schedules: rows },
  ],
  [
    "automations",
    "list_automation_instances",
    { endpoint_id: "e" },
    "listAutomationInstances",
    [{ ...page, filters: { endpoint_id: "e" } }],
    rows,
    { instances: rows },
  ],
  [
    "automations",
    "get_automation_definition",
    { automation_id: "a" },
    "getAutomationDefinition",
    ["a", scope],
    row,
    row,
  ],
  [
    "automations",
    "get_automation_deployment_statuses",
    { automation_id: "a" },
    "getAutomationDeploymentStatuses",
    ["a", page],
    rows,
    { statuses: rows },
  ],
  [
    "automations",
    "get_automation_instance_results",
    { instance_id: "i", status: "Error" },
    "getAutomationInstanceResults",
    ["i", { ...page, filters: { last_status: "Error" } }],
    rows,
    { results: rows },
  ],
  [
    "automations",
    "get_automation_instance_status",
    { instance_id: "i" },
    "getAutomationInstanceStatus",
    ["i", scope],
    row,
    row,
  ],
  [
    "automations",
    "get_automation_endpoint_details",
    { instance_id: "i", endpoint_id: "e" },
    "getAutomationEndpointDetails",
    ["i", "e", page],
    rows,
    { steps: rows },
  ],
  [
    "audit",
    "list_audit_events",
    audit,
    "listAuditEvents",
    [{ ...page, filters: { timefrom: audit.time_from, timeto: audit.time_to } }],
    [event, { ...event, org_id: "other" }, { ...event, timestamp: "2025-12-01_00-00-00" }],
    { events: [event], scanned: 3, count: 1 },
  ],
];

describe("read-only Action1 surface", () => {
  it("lists exactly the 27 parity tools and both legacy extras", async () => {
    const tools = await listAllTools();
    const expected = [
      "navigate",
      "list_organizations",
      "list_endpoints",
      "get_endpoint",
      "list_missing_updates",
      "list_policies",
      ...cases.map((c) => c[1]),
    ];
    expect(tools).toHaveLength(29);
    expect(tools.map((t) => t.name).sort()).toEqual(expected.map((n) => "action1_" + n).sort());
    for (const t of tools)
      expect(t.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      });
    expect(
      tools.find((t) => t.name === "action1_navigate")?.inputSchema.properties?.domain,
    ).toMatchObject({
      enum: getAvailableDomains(),
    });
  });
  it.each(cases)(
    "%s registers and handles action1_%s",
    async (domain, suffix, args, method, params, response, expected) => {
      const handler = await getDomainHandler(domain);
      const name = "action1_" + suffix;
      const tool = handler.tools.find((t) => t.name === name);
      expect(tool).toBeDefined();
      const read = vi.fn().mockResolvedValue(response);
      vi.spyOn(clients, "getClient").mockReturnValue({
        organizationId: () => "org",
        getEndpointGroup: async () => ({ id: "g" }),
        getPackageVersion: async () => ({ id: "v" }),
        getVulnerability: async () => ({ cve_id: "CVE-2025-1234", cvss_score: "9" }),
        getReportSnapshot: async () => snapshot,
        listVulnerabilities: async () => [{ cve_id: "CVE-2025-1234", cvss_score: "9" }],
        listAutomationInstances: async () => [],
        listGroupMembers: async () => rows,
        listMissingUpdates: async () => [
          { id: "p", versions: [{ id: "v", approval_status: "Approved" }] },
        ],
        [method]: read,
      } as never);
      const result = await handler.handle(name, { organization_id: "org", ...args });
      expect(read).toHaveBeenCalledWith(...params);
      expect(JSON.parse(result.content[0].text)).toMatchObject(expected);
      for (const key of tool!.inputSchema.required ?? []) {
        await expect(handler.handle(name, { ...args, [key]: undefined })).rejects.toThrow(key);
      }
    },
  );
  it("keeps unavailable fleet sources separate from empty results and bounds samples", async () => {
    vi.spyOn(clients, "getClient").mockReturnValue({
      listEndpoints: async () => Array(120).fill({ id: "e", status: "Disconnected" }),
      listVulnerabilities: async () => {
        throw new Error("unavailable");
      },
      listAutomationInstances: async () => [],
    } as never);
    const handler = await getDomainHandler("updates");
    const result = await handler.handle("action1_get_fleet_brief", { org_ids: ["o"] });
    const body = JSON.parse(result.content[0].text);
    expect(body.partial).toBe(true);
    expect(body.organizations[0]).toMatchObject({
      endpoints: { sampled: 100 },
      vulnerabilities: null,
      source_failures: ["vulnerabilities"],
      runs: { sampled: 0 },
    });
    expect(body.organizations[0].endpoints.disconnected.ids).toHaveLength(20);
  });
  it("rejects invalid windows and oversized scopes before making resource calls", async () => {
    vi.spyOn(clients, "getClient").mockReturnValue({} as never);
    const updates = await getDomainHandler("updates");
    await expect(
      updates.handle("action1_get_fleet_brief", { org_ids: ["1", "2", "3", "4", "5", "6"] }),
    ).rejects.toThrow("org_ids");
    await expect(
      updates.handle("action1_get_patch_readiness", { group_ids: ["g"], deadline: "tomorrow" }),
    ).rejects.toThrow("deadline");
    const auditHandler = await getDomainHandler("audit");
    await expect(
      auditHandler.handle("action1_list_audit_events", { ...audit, time_to: "2026-04-01_00-00-00" }),
    ).rejects.toThrow("31 days");
  });
});

describe("evidence and scope boundaries", () => {
  it("omits arbitrary scripts, result text and audit values", async () => {
    const sensitive = {
      id: "e",
      name: "schedule",
      params: "secret",
      details: { field: "secret" },
      description: "secret",
    };
    vi.spyOn(clients, "getClient").mockReturnValue({
      organizationId: () => "org",
      listAuditEvents: async () => [{ ...event, ...sensitive }],
      search: async () => [sensitive],
      getAutomationDefinition: async () => ({ ...sensitive, actions: [sensitive] }),
      getAutomationInstanceResults: async () => [sensitive],
    } as never);
    const requests: Array<[DomainName, string, Row]> = [
      ["audit", "list_audit_events", audit],
      ["connection", "search", { query: "schedule" }],
      ["automations", "get_automation_definition", { automation_id: "e" }],
      ["automations", "get_automation_instance_results", { instance_id: "e" }],
    ];
    for (const [domain, name, args] of requests) {
      const result = await (await getDomainHandler(domain)).handle("action1_" + name, args);
      expect(result.content[0].text).not.toContain("secret");
      expect(result.content[0].text).toContain('"e"');
    }
  });
  it("limits impact reads, intersects groups and applies organization approval first", async () => {
    const impact = vi.fn().mockResolvedValue([{ id: "outside" }, { id: "e" }]);
    vi.spyOn(clients, "getClient").mockReturnValue({
      organizationId: () => "org",
      listGroupMembers: async () => [{ id: "e", status: "Disconnected", OS: "Windows Server" }],
      listMissingUpdates: async () =>
        Array.from({ length: 12 }, (_, i) => ({
          id: "p" + i,
          versions: [
            {
              id: "v",
              security_severity: "Critical",
              update_sla_deadline: i === 11 ? "2030-01-01" : null,
              scoped_approvals: [
                { type: "Enterprise", status: "Approved" },
                { type: "Organization", organization_id: "org", status: "Declined" },
              ],
            },
          ],
        })),
      listUpdateEndpoints: impact,
    } as never);
    const result = await (
      await getDomainHandler("updates")
    ).handle("action1_get_patch_readiness", { group_ids: ["a", "b"], deadline: "2030-03-01T00:00:00Z" });
    const body = JSON.parse(result.content[0].text);
    expect(impact).toHaveBeenCalledTimes(10);
    expect(body).toMatchObject({ partial: true, target_count: 1 });
    expect(body.candidates[0]).toMatchObject({
      package_id: "p11",
      decision_state: "blocked",
      targets: { affected_ids: ["e"], offline_ids: ["e"], server_ids: ["e"] },
    });
  });
  it("routes endpoint-scoped patches and inventory filters without changing list shapes", async () => {
    const listMissingUpdates = vi.fn().mockResolvedValue(rows),
      listGroupMembers = vi.fn().mockResolvedValue(rows);
    vi.spyOn(clients, "getClient").mockReturnValue({ listMissingUpdates, listGroupMembers } as never);
    const updates = await (
      await getDomainHandler("updates")
    ).handle("action1_list_missing_updates", {
      organization_id: "org",
      endpoint_id: "e",
      severity: "Critical",
    });
    expect(listMissingUpdates).toHaveBeenCalledWith(
      { ...page, filters: { security_severity: "Critical" } },
      "e",
    );
    expect(JSON.parse(updates.content[0].text)).toEqual({ count: 1, missing_updates: rows });
    const devices = await (
      await getDomainHandler("endpoints")
    ).handle("action1_list_endpoints", {
      organization_id: "org",
      group_id: "g",
      platform: "Windows",
      query: "pc",
    });
    expect(listGroupMembers).toHaveBeenCalledWith("g", {
      ...page,
      filters: { OS: "Windows", filter: "pc" },
    });
    expect(JSON.parse(devices.content[0].text)).toEqual({ count: 1, endpoints: rows });
  });
});

describe("review follow-ups", () => {
  it("reports the vendor status of failed workflow sources without the response body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).includes("/oauth2/token")
          ? Response.json({ access_token: "t", refresh_token: "r", expires_in: 3600, token_type: "bearer" })
          : String(url).includes("/vulnerabilities/")
            ? new Response("secret-body", { status: 429 })
            : Response.json({ items: [] }),
      ),
    );
    const { Action1Client } = await import("../../sdk/action1-client.js");
    const client = new Action1Client({ apiKey: "k", secret: "s", region: "NorthAmerica", defaultOrgId: "o" });
    const { fleetBrief } = await import("../../domains/workflows.js");
    const brief = await fleetBrief(client, { org_ids: ["o"] });
    expect(brief.organizations[0]).toMatchObject({
      vulnerabilities: null,
      source_failures: ["vulnerabilities"],
      source_failure_details: [{ source: "vulnerabilities", status: 429 }],
    });
    expect(JSON.stringify(brief)).not.toContain("secret-body");
    vi.unstubAllGlobals();
  });
  it.each([
    ["2027-02-30T12:00:00Z", false],
    ["2027-02-28T12:00:00+05:30", true],
    ["2028-02-29T12:00:00-04:00", true],
    ["2027-02-29T12:00:00Z", false],
    ["2027-13-01T00:00:00Z", false],
    ["2027-01-01T24:00:00Z", false],
  ])("validates deadline %s as a real calendar timestamp", async (deadline, ok) => {
    vi.spyOn(clients, "getClient").mockReturnValue({
      organizationId: () => "org",
      listGroupMembers: async () => [],
      listMissingUpdates: async () => [],
    } as never);
    const call = (await getDomainHandler("updates")).handle("action1_get_patch_readiness", {
      group_ids: ["g"],
      deadline,
    });
    if (ok) await expect(call).resolves.toBeDefined();
    else await expect(call).rejects.toThrow("deadline");
  });
  it("does not call an approved package ready when a requested group could not be read", async () => {
    vi.spyOn(clients, "getClient").mockReturnValue({
      organizationId: () => "org",
      listGroupMembers: async (group: string) => {
        if (group === "b") throw new Error("Action1 GET failed: 403 denied");
        return [{ id: "e" }];
      },
      listMissingUpdates: async () => [
        { id: "p", versions: [{ id: "v", security_severity: "Critical", approval_status: "Approved" }] },
      ],
      listUpdateEndpoints: async () => [{ id: "e" }],
    } as never);
    const result = await (
      await getDomainHandler("updates")
    ).handle("action1_get_patch_readiness", { group_ids: ["a", "b"], deadline: "2030-03-01T00:00:00Z" });
    const body = JSON.parse(result.content[0].text);
    expect(body.partial).toBe(true);
    expect(body.candidates[0]).toMatchObject({
      effective_approval: "Approved",
      decision_state: "unknown",
      targets: { match: "confirmed", partial: true },
    });
  });
});
