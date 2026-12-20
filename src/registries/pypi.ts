/**
 * PyPI client. Metadata comes from PyPI's JSON API, download stats from pypistats.org,
 * both requested together.
 */

import type { LookupOptions, LookupResult, RegistryClient, RegistryInfo } from "../core/types.js";
import {
  fetchJson,
  type HttpOptions,
  type JsonResponse,
  settleLookup,
  withoutTrailingSlash,
} from "./http.js";
import type { ClientOptions } from "./npm.js";
import {
  forgeRepositoryUrl,
  isRecord,
  type JsonRecord,
  readCount,
  readDate,
  readOwn,
  readRecord,
  readString,
} from "./parse.js";

export interface PypiClientOptions extends ClientOptions {
  /** Download stats API. Default `https://pypistats.org/api/packages`. */
  statsUrl?: string;
}

/** Root of a PyPI-compatible server. The client requests `{registryUrl}/pypi/{name}/json`. */
export const PYPI_REGISTRY_URL = "https://pypi.org";
export const PYPI_STATS_URL = "https://pypistats.org/api/packages";

// PEP 508 project names: letters, digits, and . _ - but not at either end.
const VALID_NAME = /^[a-z\d](?:[a-z\d._-]*[a-z\d])?$/i;
// project_urls keys that usually point at source code, best first. Keys are compared
// lowercased with everything but letters removed, so "Source Code" matches "sourcecode".
const SOURCE_KEYS = ["source", "sourcecode", "repository", "code", "github", "gitlab", "homepage"];
// Stats are nice to have. One retry keeps a rate-limited stats API from slowing the whole scan.
const STATS_RETRIES = 1;
const LABEL = "PyPI";

interface ReleaseFile {
  uploadedAt?: Date;
  yanked: boolean;
  yankedReason?: string;
}

/**
 * PEP 503 name normalization: lowercase, and any run of `-`, `_`, `.` becomes one `-`.
 * `Zope_Interface` and `zope.interface` are the same project.
 */
export function normalizePypiName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

/** Create a client for PyPI (or any server that serves PyPI's JSON API). */
export function createPypiClient(options: PypiClientOptions = {}): RegistryClient {
  const registryUrl = withoutTrailingSlash(options.registryUrl ?? PYPI_REGISTRY_URL);
  const statsUrl = withoutTrailingSlash(options.statsUrl ?? PYPI_STATS_URL);

  async function lookup(name: string, lookupOptions: LookupOptions = {}): Promise<LookupResult> {
    const trimmed = name.trim();
    if (!VALID_NAME.test(trimmed)) {
      return { status: "error", error: `"${name}" is not a valid PyPI name` };
    }

    // pypistats only answers to the normalized name, so normalize for both requests.
    const path = encodeURIComponent(normalizePypiName(trimmed));
    const http: HttpOptions = {
      fetch: options.fetch,
      timeoutMs: options.timeoutMs,
      signal: lookupOptions.signal,
    };
    const [project, stats] = await Promise.all([
      fetchJson<unknown>(`${registryUrl}/pypi/${path}/json`, http),
      fetchJson<unknown>(`${statsUrl}/${path}/recent`, { ...http, retries: STATS_RETRIES }),
    ]);
    return toLookupResult(trimmed, project, readWeeklyDownloads(stats));
  }

  return {
    ecosystem: "pypi",
    lookup: (name, lookupOptions) => settleLookup(LABEL, () => lookup(name, lookupOptions)),
  };
}

function toLookupResult(
  name: string,
  project: JsonResponse<unknown>,
  weeklyDownloads: number | undefined,
): LookupResult {
  if (!project.ok) {
    if (project.status === 404) return { status: "not-found" };
    return { status: "error", error: `${LABEL} ${project.error}` };
  }

  const doc = project.data;
  const info = isRecord(doc) ? readRecord(doc, "info") : undefined;
  if (!isRecord(doc) || info === undefined) {
    return { status: "error", error: `${LABEL} sent a response carded could not read` };
  }

  const parsed = parseProject(name, doc, info);
  // A project with no releases has nothing pip could install.
  if (parsed === undefined) return { status: "not-found", unpublished: true };
  return { status: "found", info: { ...parsed, weeklyDownloads } };
}

function parseProject(name: string, doc: JsonRecord, info: JsonRecord): RegistryInfo | undefined {
  const latestVersion = readString(info.version);
  // PyPI has talked about dropping `releases` from this API. If it goes, fall back to `urls`,
  // which lists the files of the latest release only.
  const releases = readRecord(doc, "releases");
  const versions = releases ? Object.keys(releases) : latestVersion ? [latestVersion] : [];
  if (versions.length === 0) return undefined;

  const allFiles = releases ? Object.values(releases).flatMap(readFiles) : readFiles(doc.urls);
  const latestFiles =
    releases && latestVersion ? readFiles(readOwn(releases, latestVersion)) : readFiles(doc.urls);

  return {
    ecosystem: "pypi",
    name: readString(info.name) ?? name,
    description: readString(info.summary),
    createdAt: earliestUpload(allFiles),
    latestVersion,
    versions,
    repositoryUrl: findRepositoryUrl(info),
    installScripts: undefined,
    deprecated: readYanked(latestFiles, info),
  };
}

function readFiles(value: unknown): ReleaseFile[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((file) => ({
    uploadedAt: readUploadTime(file),
    yanked: file.yanked === true,
    yankedReason: readString(file.yanked_reason),
  }));
}

/** `upload_time` has no zone marker, but PyPI stores it in UTC. Prefer the ISO field. */
function readUploadTime(file: JsonRecord): Date | undefined {
  const iso = readDate(file.upload_time_iso_8601);
  if (iso !== undefined) return iso;
  const plain = readString(file.upload_time);
  if (plain === undefined) return undefined;
  return readDate(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(plain) ? plain : `${plain}Z`);
}

/** PyPI has no "created" field. The first file ever uploaded is the closest thing. */
function earliestUpload(files: ReleaseFile[]): Date | undefined {
  let earliest: Date | undefined;
  for (const { uploadedAt } of files) {
    if (uploadedAt !== undefined && (earliest === undefined || uploadedAt < earliest)) {
      earliest = uploadedAt;
    }
  }
  return earliest;
}

/** A release only counts as yanked when every one of its files is. */
function readYanked(files: ReleaseFile[], info: JsonRecord): string | undefined {
  if (files.length === 0) {
    return info.yanked === true ? (readString(info.yanked_reason) ?? "yanked") : undefined;
  }
  if (!files.every((file) => file.yanked)) return undefined;
  return files.find((file) => file.yankedReason !== undefined)?.yankedReason ?? "yanked";
}

/**
 * Find a source code link. Tries labelled `project_urls` first (Source, Repository...), then
 * `home_page`, then any other project URL that lives on a code host (an Issues link on GitHub
 * still tells you where the repo is).
 */
function findRepositoryUrl(info: JsonRecord): string | undefined {
  const projectUrls = readRecord(info, "project_urls") ?? {};
  const links = Object.entries(projectUrls).flatMap(([label, value]) => {
    const url = readString(value);
    return url === undefined ? [] : [{ key: label.toLowerCase().replace(/[^a-z]/g, ""), url }];
  });

  const labelled = SOURCE_KEYS.flatMap((key) =>
    links.filter((link) => link.key === key).map((link) => link.url),
  );
  const homePage = readString(info.home_page);
  const candidates = [...labelled, ...(homePage ? [homePage] : []), ...links.map((l) => l.url)];

  for (const candidate of candidates) {
    const url = forgeRepositoryUrl(candidate);
    if (url !== undefined) return url;
  }
  return undefined;
}

function readWeeklyDownloads(stats: JsonResponse<unknown>): number | undefined {
  if (!stats.ok || !isRecord(stats.data)) return undefined;
  const data = readRecord(stats.data, "data");
  return data === undefined ? undefined : readCount(data.last_week);
}
