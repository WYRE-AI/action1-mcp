import type { DomainHandler } from "../utils/types.js";
import { getClient } from "../utils/client.js";
import { list, optional, options, paging, string, tool } from "./common.js";

export const organizationsHandler: DomainHandler = {
  tools: [
    tool(
      "action1_list_organizations",
      "List accessible organizations. Optionally match names on the requested page.",
      { ...paging, query: string },
    ),
  ],
  async handle(name, args) {
    if (name !== "action1_list_organizations") throw new Error(`Unknown tool: ${name}`);
    const client = getClient();
    const query = optional(args, "query")?.toLowerCase();
    const rows =
      args.limit === undefined && args.from === undefined
        ? await client.listOrganizations()
        : await client.listOrganizations(options(args));
    return list(
      "organizations",
      query ? rows.filter((row) => String(row.name).toLowerCase().includes(query)) : rows,
    );
  },
};
