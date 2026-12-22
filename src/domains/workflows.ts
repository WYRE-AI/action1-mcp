// Sampling limits and finding categories follow Action1 MCP (Apache-2.0, see NOTICE).
import type { Action1Client, Row } from "../sdk/action1-client.js";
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

// Keep failed sources distinguishable from successful, empty samples.
async function sample(source: string, failures: string[], read: () => Promise<Row[]>, limit: number) {
  try {
    const rows = await read();
    return { rows: rows.slice(0, limit), partial: rows.length >= limit };
  } catch {
    failures.push(source);
    return { rows: [], partial: true };
  }
}

export async function fleetBrief(client: Action1Client, args: Row) {
  const organizations = [];
  const orgIds = ids(args, "org_ids", 5);
  const window_days = numberArg(args, "window_days") ?? 7;
  if (window_days > 31) throw new Error("window_days must be at most 31");
  const cutoff = Date.now() - window_days * day;
  const severity = optional(args, "severity") ?? "Critical";
  const unknown = flag(args, "include_unknown") ?? true;
  for (const orgId of orgIds) {
    const failures: string[] = [];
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
      endpoints: failures.includes("endpoints")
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
      vulnerabilities: failures.includes("vulnerabilities")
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
      runs: failures.includes("runs")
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
      source_failures: failures,
    });
  }
  return { window_days, organizations, partial: organizations.some((o) => o.partial) };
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

export async function patchReadiness(client: Action1Client, args: Row) {
  const groups = ids(args, "group_ids", 5);
  const deadline = required(args, "deadline");
  if (
    !/^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/.test(deadline) ||
    !Number.isFinite(Date.parse(deadline))
  )
    throw new Error("deadline must be an ISO timestamp with timezone");
  const severity = optional(args, "severity") ?? "Critical";
  const unknown = flag(args, "include_unknown") ?? true;
  const orgId = client.organizationId(org(args).orgId);
  const targets = new Map<string, Row>();
  const failures: string[] = [];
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
      decision_state: affected.length ? decisionState(approval, version.security_severity) : "unknown",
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
    source_failures: failures,
    scan: { scanned: updates.rows.length, limit: 100, candidate_limit: 10 },
  };
}
