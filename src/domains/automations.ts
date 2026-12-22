import type { DomainHandler } from "../utils/types.js";
import { getClient } from "../utils/client.js";
import {
  json,
  list,
  pick,
  records,
  optional,
  options,
  org,
  page,
  required,
  scope,
  string,
  tool,
} from "./common.js";

import type { Row } from "../sdk/action1-client.js";

function schedule(row: Row) {
  return pick(row, "id", "name", "last_instance", "last_run", "next_run");
}

function run(row: Row) {
  return pick(row, "id", "name", "schedule", "start_time", "end_time", "status", "percent_completed");
}

function outcome(row: Row) {
  const status = row.status;
  const offline = /offline|disconnected/i.test(String(row.description));
  let state = "unknown";
  if (status === "Success") state = "success";
  else if (offline) state = "offline_deferred";
  else if (status === "Error" || status === "Stopped") state = "failure";
  else if (status === "Running" || status === "Pending") state = "pending";
  return {
    ...pick(
      row,
      "id",
      "endpoint_name",
      "action_id",
      "action_name",
      "time",
      "status",
      "percent_completed",
    ),
    state,
  };
}

/** Tools and dispatcher for the automations domain (schedules, instances, results and deployment statuses). Every tool is read-only. */
export const automationsHandler: DomainHandler = {
  tools: [
    tool("action1_list_automation_schedules", "List automation schedules by name.", {
      ...page,
      query: string,
    }),
    tool("action1_list_automation_instances", "List automation runs by name or endpoint.", {
      ...page,
      query: string,
      endpoint_id: string,
    }),
    tool(
      "action1_get_automation_definition",
      "Read a scheduled automation's actions, targets and timing.",
      { ...scope, automation_id: string },
      ["automation_id"],
    ),
    tool(
      "action1_get_automation_deployment_statuses",
      "Read deployment statuses for a schedule.",
      { ...page, automation_id: string },
      ["automation_id"],
    ),
    tool(
      "action1_get_automation_instance_results",
      "Read per-device results for a run, optionally by last status.",
      { ...page, instance_id: string, status: string },
      ["instance_id"],
    ),
    tool(
      "action1_get_automation_instance_status",
      "Read progress and status of one run.",
      { ...scope, instance_id: string },
      ["instance_id"],
    ),
    tool(
      "action1_get_automation_endpoint_details",
      "Read step details for one device in a run.",
      { ...page, instance_id: string, endpoint_id: string },
      ["instance_id", "endpoint_id"],
    ),
  ],
  async handle(name, args) {
    const client = getClient();
    const filter = optional(args, "query");
    switch (name) {
      case "action1_list_automation_schedules":
        return list(
          "schedules",
          (await client.listAutomationSchedules(options(args, { filter }))).map(schedule),
        );
      case "action1_list_automation_instances":
        return list(
          "instances",
          (
            await client.listAutomationInstances(
              options(args, { filter, endpoint_id: optional(args, "endpoint_id") }),
            )
          ).map(run),
        );
      case "action1_get_automation_definition": {
        const definition = await client.getAutomationDefinition(
          required(args, "automation_id"),
          org(args),
        );
        const actions = records(definition.actions);
        const targets = records(definition.endpoints);
        return json({
          ...schedule(definition),
          ...pick(definition, "settings", "settings_timezone", "retry_minutes"),
          actions: actions.slice(0, 50).map((row) => pick(row, "id", "name", "template_id")),
          targets: targets.slice(0, 50).map((row) => pick(row, "id", "type")),
          actions_partial: actions.length > 50,
          targets_partial: targets.length > 50,
        });
      }
      case "action1_get_automation_deployment_statuses":
        return list(
          "statuses",
          await client.getAutomationDeploymentStatuses(required(args, "automation_id"), options(args)),
        );
      case "action1_get_automation_instance_results":
        return list(
          "results",
          (
            await client.getAutomationInstanceResults(
              required(args, "instance_id"),
              options(args, { last_status: optional(args, "status") }),
            )
          ).map(outcome),
        );
      case "action1_get_automation_instance_status": {
        const instance = await client.getAutomationInstanceStatus(
          required(args, "instance_id"),
          org(args),
        );
        return json({ ...run(instance), state: outcome(instance).state });
      }
      case "action1_get_automation_endpoint_details":
        return list(
          "steps",
          (
            await client.getAutomationEndpointDetails(
              required(args, "instance_id"),
              required(args, "endpoint_id"),
              options(args),
            )
          ).map(outcome),
        );
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  },
};
