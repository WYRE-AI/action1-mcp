import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { PageOptions, Row } from "../sdk/action1-client.js";
import { readOnly } from "../utils/types.js";

export const string = { type: "string", minLength: 1 };
export const boolean = { type: "boolean" };
export const integer = { type: "integer", minimum: 1 };
export const strings = (maxItems: number) => ({
  type: "array",
  items: string,
  minItems: 1,
  maxItems,
  uniqueItems: true,
});
export const scope = {
  organization_id: { ...string, description: "Organization ID. Defaults to ACTION1_DEFAULT_ORG_ID." },
};
export const paging = {
  from: { type: "integer", minimum: 0, description: "Zero-based source offset." },
  limit: { ...integer, default: 100, maximum: 500 },
};
export const page = { ...scope, ...paging };

export function tool(
  name: string,
  description: string,
  properties: Record<string, object>,
  required?: string[],
): Tool {
  return {
    name,
    description,
    annotations: readOnly,
    inputSchema: { type: "object", properties, ...(required && { required }) },
  };
}

export function optional(args: Row, key: string) {
  const value = args[key];
  if (value === undefined) return;
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${key} is required to be a non-blank string`);
  return value.trim();
}

export function required(args: Row, key: string) {
  const value = optional(args, key);
  if (!value) throw new Error(`${key} is required`);
  return value;
}

export function ids(args: Row, key: string, max: number) {
  const values = args[key];
  if (!Array.isArray(values) || !values.length || values.length > max)
    throw new Error(`${key} is required (1–${max} values)`);
  const result = values.map((value) => required({ [key]: value }, key));
  if (new Set(result).size !== result.length) throw new Error(`${key} must contain unique values`);
  return result;
}

export function flag(args: Row, key: string) {
  const value = args[key];
  if (value !== undefined && typeof value !== "boolean") throw new Error(`${key} must be a boolean`);
  return value;
}

export function numberArg(args: Row, key: string, min = 1) {
  const value = args[key];
  if (value === undefined) return;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min)
    throw new Error(`${key} must be an integer >= ${min}`);
  return value;
}

export function org(args: Row) {
  return { orgId: optional(args, "organization_id") ?? optional(args, "org_id") };
}

export function options(args: Row, filters: PageOptions["filters"] = {}) {
  const from = numberArg(args, "from", 0);
  const limit = Math.min(numberArg(args, "limit") ?? 100, 500);
  const defined = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined));
  return {
    ...org(args),
    limit,
    ...(from !== undefined && { from }),
    ...(Object.keys(defined).length && { filters: defined }),
  };
}

export function yesNo(args: Row, key: string) {
  const value = flag(args, key);
  return value === undefined ? undefined : value ? "yes" : "no";
}

export function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

export function list(key: string, items: Row[], extra: Row = {}) {
  return json({ count: items.length, [key]: items, ...extra });
}

export function records(value: unknown): Row[] {
  return Array.isArray(value)
    ? value.filter((v) => v && typeof v === "object" && !Array.isArray(v))
    : [];
}

// Only expose identity and evidence fields when upstream rows may include scripts or parameters.
export function pick(row: Row, ...keys: string[]): Row {
  return Object.fromEntries(keys.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]));
}
