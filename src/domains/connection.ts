import type { DomainHandler } from "../utils/types.js";
import { getClient } from "../utils/client.js";
import { json, list, pick, options, required, scope, paging, string, tool } from "./common.js";

/** Tools and dispatcher for the connection domain: connectivity info and cross-resource search. */
export const connectionHandler: DomainHandler = {
  tools: [
    tool(
      "action1_get_connection_info",
      "Check API connectivity and show the regional host and default organization without credentials.",
      {},
    ),
    tool(
      "action1_search",
      "Search for endpoints, software packages and reports by name.",
      { ...scope, query: string, limit: paging.limit },
      ["query"],
    ),
  ],
  async handle(name, args) {
    const client = getClient();
    switch (name) {
      case "action1_get_connection_info":
        return json(await client.getConnectionInfo());
      case "action1_search":
        return list(
          "results",
          (await client.search(required(args, "query"), options(args))).map((row) =>
            pick(row, "id", "type", "name", "org_id"),
          ),
        );
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  },
};
