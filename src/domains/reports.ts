import type { DomainHandler } from "../utils/types.js";
import { getClient } from "../utils/client.js";
import {
  boolean,
  json,
  list,
  optional,
  options,
  org,
  page,
  paging,
  pick,
  required,
  string,
  tool,
  yesNo,
} from "./common.js";

function reportState(sent: unknown, live: unknown, errors: unknown) {
  if (![sent, live, errors].every((v) => /^\d+$/.test(String(v)))) return { state: "unknown" };
  const unresolved_endpoints = Number(sent) - Number(live) - Number(errors);
  if (unresolved_endpoints < 0) return { state: "unknown" };
  const state = unresolved_endpoints
    ? "pending"
    : !Number(errors)
      ? "complete"
      : Number(live)
        ? "partial"
        : "failed";
  return { state, unresolved_endpoints };
}

const report = { ...page, report_id: string };
const data = { ...report, query: string, live_only: boolean };
/** Tools and dispatcher for the reports domain (report catalog, snapshots, errors and drilldowns). Every tool is read-only. */
export const reportsHandler: DomainHandler = {
  tools: [
    tool("action1_list_reports", "Find available reports by text or category.", {
      ...paging,
      query: string,
      category_id: string,
    }),
    tool(
      "action1_get_report_snapshot",
      "Read saved report rows and response counters.",
      { ...data, endpoint_id: string, include_details: boolean },
      ["report_id"],
    ),
    tool("action1_get_report_status", "Read report freshness, response counters and errors.", report, [
      "report_id",
    ]),
    tool(
      "action1_get_report_drilldown",
      "Read child rows for a parent report row.",
      { ...data, parent_row_id: string },
      ["report_id", "parent_row_id"],
    ),
  ],
  async handle(name, args) {
    const client = getClient();
    const filter = optional(args, "query");
    switch (name) {
      case "action1_list_reports": {
        const { from = 0, limit } = options(args);
        const category = optional(args, "category_id");
        const catalog = await client.listReports();
        const matches = catalog.filter(
          (row) =>
            (!row.type || row.type === "Report") &&
            (!category ||
              String(row.parent_category).replace(/\/+$/, "").split("/").pop() === category) &&
            (!filter ||
              [row.name, row.description].some((value) =>
                String(value ?? "")
                  .toLowerCase()
                  .includes(filter.toLowerCase()),
              )),
        );
        return list(
          "reports",
          matches
            .slice(from, from + limit)
            .map((row) =>
              pick(row, "id", "name", "description", "parent_category", "builtin", "simple"),
            ),
          { total: matches.length },
        );
      }
      case "action1_get_report_snapshot":
        return json(
          await client.getReportSnapshot(
            required(args, "report_id"),
            options(args, {
              filter,
              live_only: yesNo(args, "live_only"),
              endpoint_id: optional(args, "endpoint_id"),
              details: yesNo(args, "include_details"),
            }),
          ),
        );
      case "action1_get_report_status": {
        const id = required(args, "report_id");
        const params = options(args);
        const { rows: _rows, ...status } = await client.getReportSnapshot(id, {
          ...org(args),
          limit: 1,
        });
        const errors = await client.listReportErrors(id, params);
        return list("errors", errors, {
          ...status,
          ...reportState(status.total_sent_requests, status.total_live_responses, status.total_errors),
        });
      }
      case "action1_get_report_drilldown":
        return list(
          "rows",
          await client.getReportDrilldown(
            required(args, "report_id"),
            required(args, "parent_row_id"),
            options(args, { filter, live_only: yesNo(args, "live_only") }),
          ),
        );
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  },
};
