/**
 * Registry clients, one per ecosystem, plus name normalization so the rest of carded can
 * compare names the way each registry does.
 */

import type { Ecosystem, RegistryClient } from "../core/types.js";
import { type ClientOptions, createNpmClient } from "./npm.js";
import { createPypiClient, normalizePypiName } from "./pypi.js";

export {
  DEFAULT_RETRIES,
  DEFAULT_TIMEOUT_MS,
  type FetchLike,
  fetchJson,
  type HttpOptions,
  type JsonResponse,
  USER_AGENT,
} from "./http.js";
export {
  type ClientOptions,
  createNpmClient,
  encodePackageName,
  NPM_DOWNLOADS_URL,
  NPM_REGISTRY_URL,
} from "./npm.js";
export { normalizeRepositoryUrl } from "./parse.js";
export {
  createPypiClient,
  normalizePypiName,
  PYPI_REGISTRY_URL,
  PYPI_STATS_URL,
  type PypiClientOptions,
} from "./pypi.js";

/**
 * The form of a name used to compare and dedupe packages.
 *
 * npm: lowercase. Only for comparing. Lookups use the name as written, because the npm registry
 * is case-sensitive and a few old packages (`JSONStream`) have capitals.
 * PyPI: PEP 503, so `Zope_Interface` and `zope.interface` collapse to `zope-interface`.
 */
export function normalizeName(ecosystem: Ecosystem, name: string): string {
  return ecosystem === "pypi" ? normalizePypiName(name) : name.toLowerCase();
}

/**
 * One client per ecosystem. `fetch` and `timeoutMs` apply to both. `registryUrl` and
 * `downloadsUrl` are npm endpoints, so they only go to the npm client.
 */
export function createClients(options: ClientOptions = {}): Record<Ecosystem, RegistryClient> {
  return {
    npm: createNpmClient(options),
    pypi: createPypiClient({ fetch: options.fetch, timeoutMs: options.timeoutMs }),
  };
}
