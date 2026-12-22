import type { Tool } from "@modelcontextprotocol/sdk/types.js";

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
export type DomainName = (typeof domains)[number];

export const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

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

export function isDomainName(s: string): s is DomainName {
  return domains.some((domain) => domain === s);
}
