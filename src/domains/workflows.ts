// Sampling limits and finding categories follow Action1 MCP (Apache-2.0, see NOTICE).
import { vendorStatus, type Action1Client, type Row } from "../sdk/action1-client.js";
import { flag, ids, numberArg, optional, org, records, required } from "./common.js";

const day = 86400000;
function time(value: unknown) {
  return Date.parse(String(value).replace(/_(\d\d)-(\d\d)-(\d\d)$/, "T$1:$2:$3Z"));
}

function unknownDevice(row: Row) {
  return !row.status || !row.reboot_required || !row.online_status || row.online_status === "UNDEFINED";
}

function finding(rows: Row[], test: (row: Row) => boolean, key = "id") {
  const matches = rows.filter(test);
  return { count: matches.length, ids: matches.slice(0, 20).map((row) => row[key]) };
}

/** A failed source: its name, plus the vendor HTTP status when Action1 answered with one. */
type SourceFailure = { source: string; status?: number };
type Failures = { sources: string[]; details: SourceFailure[] };

function failed(failures: Failures, source: string) {
  return failures.sources.includes(source);
}

function failureFields(failures: Failures) {
  return { source_failures: failures.sources, source_failure_details: failures.details };
}

// Keep failed sources distinguishable from successful, empty samples. Only the vendor status is
// kept; the upstream response body in the error message is never relayed.
async function sample(source: string, failures: Failures, read: () => Promise<Row[]>, limit: number) {
  try {
    const rows = await read();
    return { rows: rows.slice(0, limit), partial: rows.length >= limit };
  } catch (error) {
    const status = vendorStatus(error);
    failures.sources.push(source);
    failures.details.push({ source, ...(status !== undefined && { status }) });
    return { rows: [], partial: true };
  }
}

/**
 * Summarize fleet health for 1–5 organizations (`org_ids`).
 *
 * Arguments: `window_days` (default 7, at most 31) bounds which automation runs count as recent;
 * `severity` (default "Critical") filters vulnerabilities; `include_unknown` (default true) adds
 * counts of rows whose status fields are missing or undefined.
 * Sampling limits per organization: 100 endpoints, 50 vulnerabilities, 50 automation runs.
 *
 * Returns `{ window_days, organizations, partial }`. Each organization has `org_id`, `endpoints`,
 * `vulnerabilities` and `runs` summaries (counts plus up to 20 ids per finding), `partial`,
 * `source_failures` (names of sources whose read failed) and `source_failure_details` (the same
 * sources with the vendor HTTP `status` when one was received). A failed source is reported as
 * `null`, never as an empty result; a sample that hit its limit marks `partial`.
 * @throws If arguments are invalid (for example more than 5 `org_ids` or `window_days` over 31).
 * Vendor read failures do not throw; they are reported as described above.
 */
export async function fleetBrief(client: Action1Client, args: Row) {
  const organizations = [];
  const orgIds = ids(args, "org_ids", 5);
  const window_days = numberArg(args, "window_days") ?? 7;
  if (window_days > 31) throw new Error("window_days must be at most 31");
  const cutoff = Date.now() - window_days * day;
  const severity = optional(args, "severity") ?? "Critical";
  const unknown = flag(args, "include_unknown") ?? true;
  for (const orgId of orgIds) {
    const failures: Failures = { sources: [], details: [] };
    const devices = await sample(
      "endpoints",
      failures,
      () => client.listEndpoints({ orgId, limit: 100 }),
      100,
    );
    const cves = await sample(
      "vulnerabilities",
      failures,
      () => client.listVulnerabilities({ orgId, limit: 50, filters: { score: severity } }),
      50,
    );
    const runs = await sample(
      "runs",
      failures,
      () => client.listAutomationInstances({ orgId, limit: 50 }),
      50,
    );
    const recent = runs.rows.filter((row) => time(row.start_time) >= cutoff);
    organizations.push({
      org_id: orgId,
      endpoints: failed(failures, "endpoints")
        ? null
        : {
            sampled: devices.rows.length,
            disconnected: finding(devices.rows, (r) => r.status === "Disconnected"),
            stale: finding(
              devices.rows,
              (r) => r.online_status === "WARNING" || r.online_status === "ERROR",
            ),
            reboot: finding(devices.rows, (r) => r.reboot_required === "Yes"),
            ...(unknown && { unknown: finding(devices.rows, unknownDevice) }),
          },
      vulnerabilities: failed(failures, "vulnerabilities")
        ? null
        : {
            sampled: cves.rows.length,
            severity,
            known_exploited: finding(cves.rows, (r) => r.cisa_kev === "Yes", "cve_id"),
            sla_risk: finding(
              cves.rows,
              (r) => r.remediation_status === "Overdue" || r.remediation_status === "Due soon",
              "cve_id",
            ),
            ...(unknown && {
              unknown: cves.rows.filter((r) => !r.cisa_kev || !r.remediation_status).length,
            }),
          },
      runs: failed(failures, "runs")
        ? null
        : {
            sampled: runs.rows.length,
            since_cutoff: recent.length,
            failed: finding(recent, (r) => r.status === "Error" || r.status === "Stopped"),
            pending: finding(recent, (r) => r.status === "Pending" || r.status === "Running"),
            ...(unknown && {
              unknown: finding(
                runs.rows,
                (r) =>
                  !Number.isFinite(time(r.start_time)) ||
                  (time(r.start_time) >= cutoff &&
                    !["Success", "Error", "Stopped", "Pending", "Running"].includes(String(r.status))),
              ),
            }),
          },
      partial: devices.partial || cves.partial || runs.partial,
      ...failureFields(failures),
    });
  }
  return { window_days, organizations, partial: organizations.some((o) => o.partial) };
}

// Date.parse normalizes impossible dates (2027-02-30 becomes March 2), so check the calendar
// components of an ISO timestamp before trusting it. Offsets other than Z stay supported.
function isCalendarTimestamp(value: string) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?(Z|[+-](\d\d):(\d\d))$/.exec(value);
  if (!m) return false;
  const [year, month, day, hour, minute] = m.slice(1, 6).map(Number);
  const second = Number(m[6] ?? 0);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (m[7] !== "Z" && (Number(m[8]) > 23 || Number(m[9]) > 59)) return false;
  return Number.isFinite(Date.parse(value));
}

function decisionState(approval: unknown, severity: unknown) {
  if (!severity || !approval) return "unknown";
  if (approval === "Approved") return "ready";
  return approval === "Declined" ? "blocked" : "review";
}

function deadlineRisk(due: number, deadline: number) {
  if (!Number.isFinite(due)) return "unknown";
  if (due < Date.now()) return "overdue";
  return due <= deadline ? "due_by_deadline" : "after_deadline";
}

function candidateDecision(matched: boolean, incomplete: boolean, approval: unknown, severity: unknown) {
  if (!matched) return "unknown";
  const state = decisionState(approval, severity);
  return incomplete && state === "ready" ? "unknown" : state;
}

/**
 * Rank missing updates for an organization against 1–5 endpoint groups (`group_ids`).
 *
 * Arguments: `deadline` is required and must be a real ISO 8601 timestamp with a time zone
 * (impossible calendar dates such as 2027-02-30 are rejected); `severity` (default "Critical");
 * `include_unknown` (default true) keeps candidates whose approval or severity is unknown.
 * The organization is `organization_id`/`org_id`, else the request's default organization.
 * Sampling limits: 100 members per group, 100 missing updates scanned, the 10 earliest-SLA
 * versions checked against up to 100 affected endpoints each, and up to 50 target ids per list.
 *
 * Returns the organization, groups, deadline, severity, `target_count`, `target_lower_bound`,
 * `candidates`, `partial`, `source_failures`, `source_failure_details` and `scan` counters. Each
 * candidate reports `effective_approval` and a `decision_state` of ready, review, blocked or
 * unknown. `decision_state` is "unknown" when no target matched or when it would be "ready" but
 * the target evidence is partial (a group or impact read failed or was truncated).
 * @throws If arguments are invalid or no organization can be resolved. Vendor read failures do
 * not throw; they mark the result partial and are listed with their vendor HTTP status when known.
 */
export async function patchReadiness(client: Action1Client, args: Row) {
  const groups = ids(args, "group_ids", 5);
  const deadline = required(args, "deadline");
  if (!isCalendarTimestamp(deadline)) throw new Error("deadline must be an ISO timestamp with timezone");
  const severity = optional(args, "severity") ?? "Critical";
  const unknown = flag(args, "include_unknown") ?? true;
  const orgId = client.organizationId(org(args).orgId);
  const targets = new Map<string, Row>();
  const failures: Failures = { sources: [], details: [] };
  let groupPartial = false;
  const params = { orgId, limit: 100 };
  for (const group of groups) {
    const members = await sample(
      "group:" + group,
      failures,
      () => client.listGroupMembers(group, params),
      100,
    );
    groupPartial ||= members.partial;
    for (const member of members.rows) if (typeof member.id === "string") targets.set(member.id, member);
  }
  const updates = await sample(
    "updates",
    failures,
    () =>
      client.listMissingUpdates({
        ...params,
        filters: { security_severity: severity, only_latest: "yes" },
      }),
    100,
  );
  const ranked = updates.rows
    .map((pkg) => {
      const version = records(pkg.versions)[0] ?? {};
      const due = time(version.update_sla_deadline);
      return { pkg, version, due: Number.isFinite(due) ? due : Infinity };
    })
    .sort((a, b) => a.due - b.due);
  let partial = groupPartial || updates.partial || ranked.length > 10;
  const candidates = [];
  for (const { pkg, version, due } of ranked.slice(0, 10)) {
    const packageId = pkg.id,
      versionId = version.id;
    if (typeof packageId !== "string" || typeof versionId !== "string") {
      partial = true;
      continue;
    }
    const approvals = records(version.scoped_approvals);
    const approval =
      approvals.find((a) => a.type === "Organization" && a.organization_id === orgId)?.status ??
      approvals.find((a) => a.type === "Enterprise")?.status ??
      version.approval_status;
    if (!unknown && (!approval || !version.security_severity)) {
      partial = true;
      continue;
    }
    const impact = await sample(
      "impact:" + packageId,
      failures,
      () => client.listUpdateEndpoints(packageId, versionId, params),
      100,
    );
    const affected = impact.rows.flatMap<Row>((row) =>
      typeof row.id === "string" ? (targets.get(row.id) ?? []) : [],
    );
    const incomplete = groupPartial || impact.partial || affected.length > 50;
    partial ||= incomplete;
    if (
      !affected.length &&
      (!unknown ||
        !incomplete ||
        (!impact.rows.length && !impact.partial) ||
        (!targets.size && !groupPartial))
    )
      continue;
    const selected = (test: (row: Row) => boolean) =>
      affected
        .filter(test)
        .slice(0, 50)
        .map((row) => row.id);
    candidates.push({
      package_id: packageId,
      version_id: versionId,
      name: pkg.name,
      version: version.version,
      security_severity: version.security_severity,
      effective_approval: approval ?? null,
      // A positive readiness decision needs evidence for every requested target, so incomplete
      // target evidence downgrades "ready" to "unknown". Approval itself is reported separately.
      decision_state: candidateDecision(affected.length > 0, incomplete, approval, version.security_severity),
      cves:
        typeof version.security_cves === "string"
          ? version.security_cves
              .split(",")
              .slice(0, 20)
              .map((value) => value.trim())
          : [],
      reboot_needed: pkg.reboot_needed,
      sla_deadline: version.update_sla_deadline,
      deadline_risk: deadlineRisk(due, Date.parse(deadline)),
      targets: {
        match: affected.length ? "confirmed" : "unknown",
        partial: incomplete,
        affected_ids: selected(() => true),
        offline_ids: selected((r) => r.status === "Disconnected"),
        server_ids: selected((r) => /server/i.test(String(r.OS))),
        reboot_ids: selected((r) => r.reboot_required === "Yes"),
        ...(unknown && { unknown_ids: selected(unknownDevice) }),
      },
    });
  }
  return {
    org_id: orgId,
    group_ids: groups,
    deadline,
    severity,
    target_count: targets.size,
    target_lower_bound: groupPartial,
    candidates,
    partial,
    ...failureFields(failures),
    scan: { scanned: updates.rows.length, limit: 100, candidate_limit: 10 },
  };
}
