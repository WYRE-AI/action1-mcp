import {
  boolean,
  list,
  optional,
  options,
  org,
  page,
  required,
  scope,
  string,
  tool,
  yesNo,
} from "./common.js";
import type { DomainHandler } from "../utils/types.js";
import { getClient } from "../utils/client.js";
import { buildDeviceCard, DEVICE_CARD_META } from "../card.builder.js";

const inventory = {
  ...page,
  query: string,
  status: string,
  platform: string,
  online_status: string,
  update_status: string,
  vulnerability_status: string,
  reboot_required: string,
};
const tools = [
  tool("action1_list_endpoints", "List managed devices by name, group, OS and health status.", {
    ...inventory,
    group_id: string,
  }),
  {
    ...tool(
      "action1_get_endpoint",
      "Get one device with hardware, agent, contact and group details.",
      { ...scope, endpoint_id: string },
      ["endpoint_id"],
    ),
    _meta: DEVICE_CARD_META,
  },
  tool(
    "action1_list_installed_software",
    "List software across the organization or on one endpoint. live_only applies to organization inventory.",
    { ...page, query: string, endpoint_id: string, live_only: boolean },
  ),
  tool("action1_list_endpoint_groups", "List endpoint groups by name.", { ...page, query: string }),
  tool(
    "action1_list_group_members",
    "Get an endpoint group and a page of its managed devices.",
    { ...inventory, group_id: string },
    ["group_id"],
  ),
];

export const endpointsHandler: DomainHandler = {
  tools,
  async handle(name, args) {
    const client = getClient();
    const filter = optional(args, "query");
    if (name === "action1_list_endpoint_groups")
      return list("groups", await client.listEndpointGroups(options(args, { filter })));
    if (name === "action1_list_installed_software") {
      const endpoint = optional(args, "endpoint_id");
      if (endpoint && args.live_only !== undefined)
        throw new Error("live_only requires organization inventory");
      return list(
        "software",
        await client.listInstalledSoftware(
          options(args, { filter, live_only: yesNo(args, "live_only") }),
          endpoint,
        ),
      );
    }
    if (name === "action1_list_endpoints" || name === "action1_list_group_members") {
      const params = options(args, {
        filter,
        OS: optional(args, "platform"),
        status: optional(args, "status"),
        online_status: optional(args, "online_status"),
        update_status: optional(args, "update_status"),
        vulnerability_status: optional(args, "vulnerability_status"),
        reboot_required: optional(args, "reboot_required"),
      });
      const groupId =
        name === "action1_list_group_members" ? required(args, "group_id") : optional(args, "group_id");
      if (!groupId) return list("endpoints", await client.listEndpoints(params));
      const members = await client.listGroupMembers(groupId, params);
      if (name === "action1_list_endpoints") return list("endpoints", members);
      return list("members", members, { group: await client.getEndpointGroup(groupId, org(args)) });
    }
    if (name === "action1_get_endpoint") {
      const endpointId = required(args, "endpoint_id");
      const endpoint = await client.getEndpoint(endpointId, org(args));
      // MCP Apps: attach the normalized card payload the ui:// device card
      // renders from. Best-effort — any failure just means no UI surface,
      // never a failed tool result.
      let payload: Record<string, unknown> | unknown = endpoint;
      let card: ReturnType<typeof buildDeviceCard> = null;
      try {
        if (endpoint && typeof endpoint === "object" && !Array.isArray(endpoint)) {
          const record = endpoint as Record<string, unknown>;
          card = buildDeviceCard(record);
          if (card) payload = { ...record, _card: card };
        }
      } catch {
        payload = endpoint;
      }

      // SEP-1865: content/structuredContent separation — a short text
      // summary goes in `content`, the full record (including _card)
      // moves to `structuredContent`. No fields are dropped, only relocated.
      const displayName = card?.name ?? endpointId;
      return {
        content: [{ type: "text", text: `Retrieved endpoint "${displayName}".` }],
        structuredContent: payload as Record<string, unknown>,
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  },
};
