/**
 * npm registry client. One request for the package document, one for download stats,
 * sent together.
 */

import type { LookupOptions, LookupResult, RegistryClient, RegistryInfo } from "../core/types.js";
import {
  type FetchLike,
  fetchJson,
  type HttpOptions,
  type JsonResponse,
  settleLookup,
  withoutTrailingSlash,
} from "./http.js";
import {
  isRecord,
  type JsonRecord,
  normalizeRepositoryUrl,
  readCount,
  readDate,
  readOwn,
  readRecord,
  readString,
} from "./parse.js";

export interface ClientOptions {
  fetch?: FetchLike;
  /** Per-request timeout in ms. */
  timeoutMs?: number;
  /** Package metadata host. Default `https://registry.npmjs.org`. */
  registryUrl?: string;
  /** Download stats endpoint. Default `https://api.npmjs.org/downloads/point/last-week`. */
  downloadsUrl?: string;
}

export const NPM_REGISTRY_URL = "https://registry.npmjs.org";
export const NPM_DOWNLOADS_URL = "https://api.npmjs.org/downloads/point/last-week";

/** Lifecycle scripts npm runs on `npm install`. */
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall"] as const;
const MAX_NAME_LENGTH = 214;
// Stats are nice to have. One retry keeps a flaky stats API from slowing the whole scan.
const STATS_RETRIES = 1;
const LABEL = "npm registry";

/** Create a client for the npm registry (or any registry that speaks the same API). */
export function createNpmClient(options: ClientOptions = {}): RegistryClient {
  const registryUrl = withoutTrailingSlash(options.registryUrl ?? NPM_REGISTRY_URL);
  const downloadsUrl = withoutTrailingSlash(options.downloadsUrl ?? NPM_DOWNLOADS_URL);

  async function lookup(name: string, lookupOptions: LookupOptions = {}): Promise<LookupResult> {
    const path = encodePackageName(name);
    if (path === undefined) return { status: "error", error: `"${name}" is not a valid npm name` };

    const http: HttpOptions = {
      fetch: options.fetch,
      timeoutMs: options.timeoutMs,
      signal: lookupOptions.signal,
    };
    const [doc, stats] = await Promise.all([
      fetchJson<unknown>(`${registryUrl}/${path}`, http),
      fetchJson<unknown>(`${downloadsUrl}/${path}`, { ...http, retries: STATS_RETRIES }),
    ]);
    return toLookupResult(name.trim(), doc, readWeeklyDownloads(stats));
  }

  return {
    ecosystem: "npm",
    lookup: (name, lookupOptions) => settleLookup(LABEL, () => lookup(name, lookupOptions)),
  };
}

/**
 * Encode a package name for a registry URL path. Scoped names keep the `@` and encode the slash
 * (`@types/node` becomes `@types%2fnode`). Returns undefined for names that can never exist,
 * including `.` and `..`, which a URL parser would treat as path navigation.
 */
export function encodePackageName(name: string): string | undefined {
  const trimmed = name.trim();
  if (trimmed === "" || trimmed.length > MAX_NAME_LENGTH || /\s/.test(trimmed)) return undefined;

  if (!trimmed.startsWith("@")) {
    return isSafeSegment(trimmed) ? encodeURIComponent(trimmed) : undefined;
  }

  const slash = trimmed.indexOf("/");
  if (slash === -1) return undefined;
  const scope = trimmed.slice(1, slash);
  const pkg = trimmed.slice(slash + 1);
  if (!isSafeSegment(scope) || !isSafeSegment(pkg)) return undefined;
  return `@${encodeURIComponent(scope)}%2f${encodeURIComponent(pkg)}`;
}

function isSafeSegment(segment: string): boolean {
  return segment !== "" && !segment.startsWith(".") && !segment.includes("/");
}

function toLookupResult(
  name: string,
  doc: JsonResponse<unknown>,
  weeklyDownloads: number | undefined,
): LookupResult {
  if (!doc.ok) {
    if (doc.status === 404) return { status: "not-found" };
    return { status: "error", error: `${LABEL} ${doc.error}` };
  }
  if (!isRecord(doc.data)) {
    return { status: "error", error: `${LABEL} sent a response carded could not read` };
  }

  const info = parsePackument(name, doc.data);
  // A document with no versions is a package that was unpublished. Nothing can be installed.
  if (info === undefined) return { status: "not-found", unpublished: true };
  return { status: "found", info: { ...info, weeklyDownloads } };
}

/** Read the parts of a full npm package document ("packument") that carded cares about. */
function parsePackument(name: string, doc: JsonRecord): RegistryInfo | undefined {
  const versionMap = readRecord(doc, "versions");
  const versions = versionMap ? Object.keys(versionMap) : [];
  if (versionMap === undefined || versions.length === 0) return undefined;

  const latestVersion = readString(readRecord(doc, "dist-tags")?.latest);
  const latest: JsonRecord =
    (latestVersion === undefined ? undefined : readRecord(versionMap, latestVersion)) ?? {};

  return {
    ecosystem: "npm",
    name: readString(doc.name) ?? name,
    description: readString(latest.description) ?? readString(doc.description),
    createdAt: readDate(readRecord(doc, "time")?.created),
    latestVersion,
    versions,
    repositoryUrl: readRepository(latest.repository) ?? readRepository(doc.repository),
    installScripts: readInstallScripts(latest.scripts),
    deprecated: readString(latest.deprecated),
  };
}

/** `repository` is either a string or `{ type, url, directory }`. */
function readRepository(value: unknown): string | undefined {
  const raw = isRecord(value) ? readString(value.url) : readString(value);
  return raw === undefined ? undefined : normalizeRepositoryUrl(raw);
}

function readInstallScripts(value: unknown): string[] {
  if (!isRecord(value)) return [];
  return INSTALL_SCRIPTS.filter((script) => readString(readOwn(value, script)) !== undefined);
}

function readWeeklyDownloads(stats: JsonResponse<unknown>): number | undefined {
  return stats.ok && isRecord(stats.data) ? readCount(stats.data.downloads) : undefined;
}
