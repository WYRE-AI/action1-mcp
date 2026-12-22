import type { DomainHandler } from "../utils/types.js";
import { getClient } from "../utils/client.js";
import {
  boolean,
  flag,
  ids,
  integer,
  list,
  numberArg,
  optional,
  options,
  org,
  page,
  records,
  required,
  string,
  strings,
  tool,
} from "./common.js";

function normalizeCve(value: string) {
  if (!/^CVE-\d{4}-\d{4,}$/i.test(value)) throw new Error("cve_id must use CVE-YYYY-NNNN format");
  return value.toUpperCase();
}

const cve = { ...page, cve_id: string };
/** Tools and dispatcher for the vulnerabilities domain (CVE lists, impact and remediation records). Every tool is read-only. */
export const vulnerabilitiesHandler: DomainHandler = {
  tools: [
    tool(
      "action1_list_vulnerabilities",
      "List vulnerabilities by endpoint, CVEs, severity, known exploitation and remediation evidence.",
      {
        ...page,
        endpoint_id: string,
        cve_ids: strings(20),
        severity: string,
        cisa_kev: { ...string, enum: ["Yes", "No"] },
        remediable: boolean,
        remediation_status: string,
        remediation_days_min: { ...integer, minimum: 0 },
        remediation_days_max: { ...integer, minimum: 0 },
      },
    ),
    tool("action1_get_vulnerability_impact", "Read a CVE and its affected endpoints.", cve, ["cve_id"]),
    tool("action1_list_vulnerability_remediations", "List past remediation records for a CVE.", cve, ["cve_id"]),
  ],
  async handle(name, args) {
    const client = getClient();
    switch (name) {
      case "action1_list_vulnerabilities": {
        const min = numberArg(args, "remediation_days_min", 0),
          max = numberArg(args, "remediation_days_max", 0);
        if (min !== undefined && max !== undefined && min > max)
          throw new Error("remediation_days_min exceeds remediation_days_max");
        const kev = optional(args, "cisa_kev"),
          remediable = flag(args, "remediable");
        const rows = await client.listVulnerabilities(
          options(args, {
            endpoint_id: optional(args, "endpoint_id"),
            CVEIDs:
              args.cve_ids === undefined
                ? undefined
                : ids(args, "cve_ids", 20).map(normalizeCve).join(","),
            score: optional(args, "severity"),
            filter: kev,
            remediation_status: optional(args, "remediation_status"),
            remediation_required_start_day: min,
            remediation_required_end_day: max,
          }),
        );
        return list(
          "vulnerabilities",
          rows.filter((row) => {
            if (kev && row.cisa_kev !== kev) return false;
            if (remediable === undefined) return true;
            if (!Array.isArray(row.software)) return false;
            const updates = records(row.software).map((item) => item.available_updates);
            return remediable
              ? updates.some((items) => Array.isArray(items) && items.length > 0)
              : updates.every((items) => Array.isArray(items) && items.length === 0);
          }),
          { scanned: rows.length },
        );
      }
      case "action1_get_vulnerability_impact": {
        const id = normalizeCve(required(args, "cve_id"));
        const params = options(args);
        const summaries = await client.listVulnerabilities({
          ...org(args),
          limit: 2,
          filters: { CVEIDs: id },
        });
        const matches = summaries.filter((row) => row.cve_id === id);
        if (matches.length !== 1) throw new Error("Expected one matching vulnerability for " + id);
        const detail = await client.getVulnerability(id, org(args));
        if (detail.cve_id !== id) throw new Error("Unexpected vulnerability ID");
        return list("endpoints", await client.listVulnerabilityEndpoints(id, params), {
          vulnerability: matches[0],
          detail,
        });
      }
      case "action1_list_vulnerability_remediations":
        return list(
          "remediations",
          await client.listVulnerabilityRemediations(
            normalizeCve(required(args, "cve_id")),
            options(args),
          ),
        );
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  },
};
