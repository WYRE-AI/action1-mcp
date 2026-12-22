import type { DomainHandler } from "../utils/types.js";
import { getClient } from "../utils/client.js";
import { ids, list, pick, optional, options, page, required, string, strings, tool } from "./common.js";

function timestamp(value: string) {
  const iso = value.replace(/^(\d{4}-\d{2}-\d{2})_(\d\d)-(\d\d)-(\d\d)$/, "$1T$2:$3:$4.000Z");
  const time = Date.parse(iso);
  if (iso === value || !Number.isFinite(time) || new Date(time).toISOString() !== iso)
    throw new Error("Expected UTC timestamp YYYY-MM-DD_HH-MM-SS");
  return time;
}

/** Tools and dispatcher for the audit domain (`action1_list_audit_events`). Every tool is read-only. */
export const auditHandler: DomainHandler = {
  tools: [
    tool(
      "action1_list_audit_events",
      "List organization audit events within 31 days. Both UTC timestamps use YYYY-MM-DD_HH-MM-SS. Advance from by scanned, including filtered events.",
      { ...page, time_from: string, time_to: string, actor: string, events: strings(20) },
      ["time_from", "time_to"],
    ),
  ],
  async handle(name, args) {
    if (name !== "action1_list_audit_events") throw new Error(`Unknown tool: ${name}`);
    const timefrom = required(args, "time_from"),
      timeto = required(args, "time_to");
    const duration = timestamp(timeto) - timestamp(timefrom);
    if (duration < 0 || duration > 31 * 86400000)
      throw new Error("Audit window must be ordered and at most 31 days");
    const actor = optional(args, "actor");
    const events = args.events === undefined ? undefined : ids(args, "events", 20);
    const params = options(args, { timefrom, timeto, filter: actor, event: events?.join(",") });
    const client = getClient();
    // The audit resource is enterprise-wide. Never return another tenant's rows.
    const orgId = client.organizationId(params.orgId);
    const rows = await client.listAuditEvents(params);
    return list(
      "events",
      rows
        .filter(
          (row) =>
            row.org_id === orgId &&
            typeof row.timestamp === "string" &&
            row.timestamp >= timefrom &&
            row.timestamp <= timeto &&
            (!events || events.includes(String(row.event))) &&
            (!actor ||
              [row.user_id, row.user_name].some((value) =>
                String(value ?? "")
                  .toLowerCase()
                  .includes(actor.toLowerCase()),
              )),
        )
        .map((row) => ({
          ...pick(
            row,
            "id",
            "event",
            "timestamp",
            "org_id",
            "org_name",
            "user_id",
            "user_name",
            "object_name",
            "status_message",
          ),
          detail_keys:
            row.details && typeof row.details === "object" ? Object.keys(row.details).slice(0, 20) : [],
        })),
      { scanned: rows.length },
    );
  },
};
