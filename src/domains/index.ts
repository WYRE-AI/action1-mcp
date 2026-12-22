/**
 * Domain handlers index — lazy-loaded.
 *
 * Each domain module exports a `<name>Handler: DomainHandler`.
 * Lazy import keeps cold-start fast for clients that don't need all surfaces.
 */

import { domains, type DomainHandler, type DomainName } from "../utils/types.js";

const domainCache = new Map<DomainName, DomainHandler>();

export async function getDomainHandler(domain: DomainName): Promise<DomainHandler> {
  const cached = domainCache.get(domain);
  if (cached) return cached;

  let handler: DomainHandler;
  switch (domain) {
    case "endpoints": {
      const { endpointsHandler } = await import("./endpoints.js");
      handler = endpointsHandler;
      break;
    }
    case "organizations": {
      const { organizationsHandler } = await import("./organizations.js");
      handler = organizationsHandler;
      break;
    }
    case "policies": {
      const { policiesHandler } = await import("./policies.js");
      handler = policiesHandler;
      break;
    }
    case "updates": {
      const { updatesHandler } = await import("./updates.js");
      handler = updatesHandler;
      break;
    }
    case "connection":
      handler = (await import("./connection.js")).connectionHandler;
      break;
    case "vulnerabilities":
      handler = (await import("./vulnerabilities.js")).vulnerabilitiesHandler;
      break;
    case "reports":
      handler = (await import("./reports.js")).reportsHandler;
      break;
    case "automations":
      handler = (await import("./automations.js")).automationsHandler;
      break;
    case "audit":
      handler = (await import("./audit.js")).auditHandler;
      break;
    default:
      throw new Error(`Unknown domain: ${domain satisfies never}`);
  }

  domainCache.set(domain, handler);
  return handler;
}

export function getAvailableDomains(): DomainName[] {
  return [...domains];
}

export function clearDomainCache(): void {
  domainCache.clear();
}
