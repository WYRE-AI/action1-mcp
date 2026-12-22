import type { Tool } from "@modelcontextprotocol/sdk/types.js";

/** Domain names accepted by `action1_navigate`, in catalog order. */
export const domains = [
  "organizations",
  "endpoints",
  "policies",
  "updates",
  "connection",
  "vulnerabilities",
  "reports",
  "automations",
  "audit",
] as const;
/** One of the {@link domains} names. */
export type DomainName = (typeof domains)[number];

/** MCP tool annotations applied to every Action1 tool: all tools only read vendor data. */
export const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

/** A domain's tool definitions and its dispatcher. `handle` rejects unknown tool names. */
export interface DomainHandler {
  tools: Tool[];
  handle(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{
    content: Array<{ type: "text"; text: string }>;
    structuredContent?: Record<string, unknown>;
  }>;
}

/** Type guard for {@link DomainName}. */
export function isDomainName(s: string): s is DomainName {
  return domains.some((domain) => domain === s);
}
