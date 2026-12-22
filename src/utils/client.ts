/**
 * Credential resolution + client cache for action1-mcp.
 *
 * Separation of concerns (per playbook §"embed vs separate-SDK is a size-class decision"):
 *   src/sdk/action1-client.ts — the embedded Action1 REST client (factor-out candidate)
 *   src/utils/client.ts       — credential resolution (env vs gateway headers) + client cache
 *
 * In gateway (HTTP) mode each inbound request stores its credentials in
 * AsyncLocalStorage so concurrent requests never share credentials via env.
 * In stdio mode the resolver falls back to environment variables.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { Action1Client, type Action1Region } from "../sdk/action1-client.js";

export interface Action1Credentials {
  apiKey: string;
  secret: string;
  region: Action1Region;
  defaultOrgId?: string;
}

export type { Action1Region };

export const credentialStore = new AsyncLocalStorage<Action1Credentials>();

export function runWithCredentials<T>(creds: Action1Credentials, fn: () => T): T {
  return credentialStore.run(creds, fn);
}

// MCPB/DXT desktop bundles map env vars to `${user_config.X}` in manifest.json.
// When an OPTIONAL user_config field is left blank, the desktop host injects the
// literal template string (e.g. `${user_config.action1_default_org_id}`) into the
// env var rather than omitting it, so `??` never fires and the placeholder is used
// as a real value — a blank org id becomes a 404 and defeats the "org id required"
// guard. Strip those here so a blank field reads as absent. (issue #73 pattern)
const CONFIG_PLACEHOLDER = /^\$\{.*\}$/;

/** Strip empty/whitespace and unresolved MCPB "${user_config.X}" placeholders (issue #73 pattern). */
export function cleanCredential(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || CONFIG_PLACEHOLDER.test(trimmed)) return undefined;
  return trimmed;
}

export function getCredentials(): Action1Credentials | null {
  const perRequest = credentialStore.getStore();
  if (perRequest) return perRequest;

  const apiKey = process.env.ACTION1_API_KEY;
  const secret = process.env.ACTION1_SECRET;
  const region = (cleanCredential(process.env.ACTION1_REGION) ?? "NorthAmerica") as Action1Region;
  const defaultOrgId = cleanCredential(process.env.ACTION1_DEFAULT_ORG_ID);

  if (!apiKey || !secret) return null;
  return { apiKey, secret, region, defaultOrgId };
}

// Cached OAuth state is keyed by API key and region only. The default organization is request
// scope, not credential identity: gateway requests can share an API key and region but carry
// different X-Action1-Default-Org-Id values, so each call gets a view bound to its own default.
const clientCache = new Map<string, CachedClient>();

interface CachedClient {
  client: Action1Client;
  secret: string;
}

function credentialKey(creds: Action1Credentials): string {
  return `${creds.apiKey}:${creds.region}`;
}

/**
 * Return an Action1 client for the current request's credentials (gateway headers via
 * AsyncLocalStorage, else environment variables). The underlying client, and its OAuth token, is
 * cached per API key and region. The returned client resolves a missing organization from the
 * current request's default organization, never from an earlier request that shared the cache
 * entry. A changed secret replaces the cached client.
 * @throws If no credentials are configured.
 */
export function getClient(): Action1Client {
  const creds = getCredentials();
  if (!creds) {
    throw new Error(
      "Action1 credentials not configured. Set ACTION1_API_KEY + ACTION1_SECRET in env, " +
        "or provide X-Action1-API-Key + X-Action1-Secret headers in gateway mode.",
    );
  }
  const key = credentialKey(creds);
  let cached = clientCache.get(key);
  if (!cached || cached.secret !== creds.secret) {
    cached = {
      client: new Action1Client({ apiKey: creds.apiKey, secret: creds.secret, region: creds.region }),
      secret: creds.secret,
    };
    clientCache.set(key, cached);
  }
  const client = cached.client;
  const defaultOrgId = creds.defaultOrgId;
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === "organizationId") {
        return (orgId?: string) => {
          const id = orgId ?? defaultOrgId;
          if (!id?.trim()) throw new Error("organization_id is required (no defaultOrgId configured)");
          return id;
        };
      }
      if (prop === "getConnectionInfo") {
        return async () => ({ ...(await target.getConnectionInfo()), default_org_id: defaultOrgId ?? null });
      }
      // Read with the proxy as receiver so public methods run with `this` = proxy and reach the
      // request-scoped organizationId above. Private fields are only touched inside those methods.
      return Reflect.get(target, prop, receiver);
    },
  });
}
