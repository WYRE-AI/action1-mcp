import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { PageOptions, Row } from "../sdk/action1-client.js";
import { readOnly } from "../utils/types.js";

/** JSON Schema for a non-empty string argument. */
export const string = { type: "string", minLength: 1 };
/** JSON Schema for a boolean argument. */
export const boolean = { type: "boolean" };
/** JSON Schema for an integer argument of at least 1. */
export const integer = { type: "integer", minimum: 1 };
/** JSON Schema for 1 to `maxItems` unique non-empty strings. */
export const strings = (maxItems: number) => ({
  type: "array",
  items: string,
  minItems: 1,
  maxItems,
  uniqueItems: true,
});
/** Optional `organization_id` property; omitted means the request's default organization. */
export const scope = {
  organization_id: { ...string, description: "Organization ID. Defaults to ACTION1_DEFAULT_ORG_ID." },
};
/** Optional `from` (zero-based offset) and `limit` (default 100, max 500) properties. */
export const paging = {
  from: { type: "integer", minimum: 0, description: "Zero-based source offset." },
  limit: { ...integer, default: 100, maximum: 500 },
};
/** Organization scope plus paging properties, shared by list tools. */
export const page = { ...scope, ...paging };

/** Build a read-only MCP tool definition (`readOnly` annotations) with an object input schema. */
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

/** Return the trimmed string argument, or undefined when absent. @throws If present but not a non-blank string. */
export function optional(args: Row, key: string) {
  const value = args[key];
  if (value === undefined) return;
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${key} is required to be a non-blank string`);
  return value.trim();
}

/** Return the trimmed string argument. @throws If it is missing or blank. */
export function required(args: Row, key: string) {
  const value = optional(args, key);
  if (!value) throw new Error(`${key} is required`);
  return value;
}

/** Return 1 to `max` unique, non-blank string values from an array argument. @throws Otherwise. */
export function ids(args: Row, key: string, max: number) {
  const values = args[key];
  if (!Array.isArray(values) || !values.length || values.length > max)
    throw new Error(`${key} is required (1–${max} values)`);
  const result = values.map((value) => required({ [key]: value }, key));
  if (new Set(result).size !== result.length) throw new Error(`${key} must contain unique values`);
  return result;
}

/** Return the boolean argument, or undefined when absent. @throws If present but not a boolean. */
export function flag(args: Row, key: string) {
  const value = args[key];
  if (value !== undefined && typeof value !== "boolean") throw new Error(`${key} must be a boolean`);
  return value;
}

/** Return the integer argument (>= `min`, default 1), or undefined when absent. @throws If invalid. */
export function numberArg(args: Row, key: string, min = 1) {
  const value = args[key];
  if (value === undefined) return;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min)
    throw new Error(`${key} must be an integer >= ${min}`);
  return value;
}

/** Read the organization from `organization_id`, else `org_id`; undefined lets the client use the request's default organization. */
export function org(args: Row) {
  return { orgId: optional(args, "organization_id") ?? optional(args, "org_id") };
}

/** Build client page options from `organization_id`/`org_id`, `from` and `limit` (default 100, capped at 500), plus defined `filters`. */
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

/** Map a boolean argument to Action1's `"yes"`/`"no"` strings, or undefined when absent. */
export function yesNo(args: Row, key: string) {
  const value = flag(args, key);
  return value === undefined ? undefined : value ? "yes" : "no";
}

/** Wrap a value as a pretty-printed JSON text tool result. */
export function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

/** Tool result `count: items.length, [key]: items` plus any `extra` fields. */
export function list(key: string, items: Row[], extra: Row = {}) {
  return json({ count: items.length, [key]: items, ...extra });
}

/** Keep only plain objects from an array; non-arrays become an empty list. */
export function records(value: unknown): Row[] {
  return Array.isArray(value)
    ? value.filter((v) => v && typeof v === "object" && !Array.isArray(v))
    : [];
}

// Only expose identity and evidence fields when upstream rows may include scripts or parameters.
/** Copy only the listed keys that the row has, dropping scripts, parameters and other free-form fields. */
export function pick(row: Row, ...keys: string[]): Row {
  return Object.fromEntries(keys.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]));
}
