import type { DomainHandler } from "../utils/types.js";
import { getClient } from "../utils/client.js";
import {
  boolean,
  integer,
  json,
  list,
  numberArg,
  optional,
  options,
  org,
  page,
  records,
  required,
  scope,
  string,
  strings,
  tool,
} from "./common.js";
import { fleetBrief, patchReadiness } from "./workflows.js";

const workflow = {
  severity: { ...string, default: "Critical" },
  include_unknown: { ...boolean, default: true },
};
export const updatesHandler: DomainHandler = {
  tools: [
    tool(
      "action1_list_missing_updates",
      "List missing patches for an organization or one endpoint. released_since is YYYY-MM-DD. SLA and latest filters require organization scope.",
      {
        ...page,
        endpoint_id: string,
        severity: string,
        approval_status: string,
        released_since: string,
        sla_start_day: integer,
        sla_end_day: integer,
        only_latest: { ...string, enum: ["Yes", "No"] },
      },
    ),
    tool(
      "action1_get_update_impact",
      "Read package version evidence and a page of affected endpoints.",
      { ...page, package_id: string, version_id: string },
      ["package_id", "version_id"],
    ),
    tool(
      "action1_get_fleet_brief",
      "Summarize a sample of devices, vulnerabilities and recent runs per organization.",
      { ...workflow, org_ids: strings(5), window_days: { ...integer, maximum: 31, default: 7 } },
      ["org_ids"],
    ),
    tool(
      "action1_get_patch_readiness",
      "Check up to ten updates against sampled group membership and an ISO deadline with timezone.",
      { ...scope, ...workflow, group_ids: strings(5), deadline: { ...string, format: "date-time" } },
      ["group_ids", "deadline"],
    ),
  ],
  async handle(name, args) {
    const client = getClient();
    switch (name) {
      case "action1_list_missing_updates": {
        const endpoint = optional(args, "endpoint_id"),
          since = optional(args, "released_since");
        if (
          since &&
          (!/^\d{4}-\d\d-\d\d$/.test(since) ||
            !Number.isFinite(Date.parse(since)) ||
            new Date(since).toISOString().slice(0, 10) !== since)
        )
          throw new Error("released_since must use YYYY-MM-DD");
        const start = numberArg(args, "sla_start_day"),
          end = numberArg(args, "sla_end_day"),
          latest = optional(args, "only_latest")?.toLowerCase();
        if (start && end && start > end) throw new Error("sla_start_day exceeds sla_end_day");
        if (endpoint && (start || end || latest))
          throw new Error("SLA and only_latest filters require organization scope");
        const params = options(args, {
          security_severity: optional(args, "severity"),
          approval_status: optional(args, "approval_status"),
          update_sla_start_day: start,
          update_sla_end_day: end,
          only_latest: latest,
        });
        const rows = endpoint
          ? await client.listMissingUpdates(params, endpoint)
          : await client.listMissingUpdates(params);
        return list(
          "missing_updates",
          since
            ? rows.filter((row) => {
                const date = records(row.versions)[0]?.release_date;
                return !date || String(date) >= since;
              })
            : rows,
        );
      }
      case "action1_get_update_impact": {
        const pkg = required(args, "package_id"),
          id = required(args, "version_id");
        const params = options(args);
        const version = await client.getPackageVersion(pkg, id, org(args));
        if (Array.isArray(version) || version.id !== id)
          throw new Error("Unexpected repository version");
        const endpoints = await client.listUpdateEndpoints(pkg, id, params);
        const {
          version: label,
          release_date,
          security_severity,
          scoped_approvals,
          security_cves,
          minimum_agent_version,
        } = version;
        return list("endpoints", endpoints, {
          package_id: pkg,
          version_id: id,
          version: label,
          release_date,
          security_severity,
          scoped_approvals,
          security_cves,
          minimum_agent_version,
        });
      }
      case "action1_get_fleet_brief":
        return json(await fleetBrief(client, args));
      case "action1_get_patch_readiness":
        return json(await patchReadiness(client, args));
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  },
};
