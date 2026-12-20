/**
 * Defensive readers for registry JSON. Anyone can publish a package, so every field we read
 * could be missing, the wrong type, or built to trip us up. Nothing here trusts a shape.
 */

export type JsonRecord = Record<string, unknown>;

/** A plain JSON object (not null, not an array). */
export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Read a key only if the object owns it. Plain `obj[key]` would happily hand back
 * `Object.prototype.constructor` for a version string like "constructor".
 */
export function readOwn(record: JsonRecord, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Same as `readOwn`, narrowed to an object. */
export function readRecord(record: JsonRecord, key: string): JsonRecord | undefined {
  const value = readOwn(record, key);
  return isRecord(value) ? value : undefined;
}

/** A non-empty string, trimmed. */
export function readString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  // Registry text ends up in terminals, job summaries and an agent's context. Control
  // characters (ANSI and OSC escapes included) could rewrite or hide what people see.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them on purpose
  const trimmed = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "").trim();
  return trimmed === "" ? undefined : trimmed;
}

/** A finite, non-negative number, e.g. a download count. */
export function readCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** A timestamp string that parses to a real date. */
export function readDate(value: unknown): Date | undefined {
  const text = readString(value);
  if (text === undefined) return undefined;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Hosts where a URL's first path segments name a repository. */
const FORGES: ReadonlySet<string> = new Set([
  "github.com",
  "gitlab.com",
  "bitbucket.org",
  "codeberg.org",
]);

const SHORTHAND_HOSTS: Readonly<Record<string, string>> = {
  github: "github.com",
  gitlab: "gitlab.com",
  bitbucket: "bitbucket.org",
};

// `user/repo`, `github:user/repo`, `gitlab:group/repo`, `bitbucket:team/repo` (npm shorthands).
const SHORTHAND = /^(?:(github|gitlab|bitbucket):)?([\w.-]+)\/([\w.-]+)$/;
// `git@github.com:user/repo.git` (scp-style ssh, no scheme).
const SCP_STYLE = /^[\w.-]+@([\w.-]+):(?!\/\/)(.+)$/;
const HAS_SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;

/**
 * Turn the many ways people write a repository link into one browsable https URL.
 *
 * Handles `git+https://`, `git+ssh://git@host/...`, `git://`, `git@host:path`, npm shorthands
 * (`github:user/repo`, `user/repo`), a trailing `.git`, and deep links into a forge
 * (`github.com/user/repo/tree/main/pkg` becomes `github.com/user/repo`).
 * Returns undefined when the value does not point at anything that looks like a repository.
 */
export function normalizeRepositoryUrl(raw: string): string | undefined {
  const value = raw.trim();
  if (value.startsWith("gist:")) return `https://gist.github.com/${value.slice("gist:".length)}`;

  const shorthand = SHORTHAND.exec(value);
  if (shorthand) {
    const host = SHORTHAND_HOSTS[shorthand[1] ?? "github"] ?? "github.com";
    return `https://${host}/${shorthand[2]}/${stripGitSuffix(shorthand[3] ?? "")}`;
  }

  const scp = SCP_STYLE.exec(value);
  const stripped = scp ? `https://${scp[1]}/${scp[2]}` : value.replace(/^git\+/, "");
  // People also write `github.com/user/repo` with no scheme at all.
  const candidate = HAS_SCHEME.test(stripped) ? stripped : `https://${stripped}`;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return undefined;
  }
  if (!["https:", "http:", "git:", "ssh:"].includes(url.protocol)) return undefined;

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const segments = url.pathname.split("/").filter((segment) => segment !== "");
  const repoPath = FORGES.has(host) ? forgeRepoPath(host, segments) : segments;
  if (repoPath === undefined || repoPath.length === 0) return undefined;

  // Ports only make sense for the original protocol (an ssh port is not an https port).
  const keepOrigin = url.protocol === "https:" || url.protocol === "http:";
  const scheme = url.protocol === "http:" ? "http" : "https";
  const authority = keepOrigin && url.port !== "" ? `${host}:${url.port}` : host;
  const last = repoPath.length - 1;
  const path = repoPath.map((segment, index) =>
    index === last ? stripGitSuffix(segment) : segment,
  );
  return `${scheme}://${authority}/${path.join("/")}`;
}

/**
 * Like `normalizeRepositoryUrl`, but only for known code hosts. Use it when the link might be a
 * docs site or homepage rather than source code (PyPI's `project_urls`).
 */
export function forgeRepositoryUrl(raw: string): string | undefined {
  const normalized = normalizeRepositoryUrl(raw);
  if (normalized === undefined) return undefined;
  const host = new URL(normalized).hostname;
  return FORGES.has(host) ? normalized : undefined;
}

function forgeRepoPath(host: string, segments: string[]): string[] | undefined {
  // GitLab allows nested groups, and marks the end of the repo path with a `-` segment.
  const end = host === "gitlab.com" ? segments.indexOf("-") : 2;
  const path = end === -1 ? segments : segments.slice(0, end);
  return path.length >= 2 ? path : undefined;
}

function stripGitSuffix(segment: string): string {
  return segment.endsWith(".git") ? segment.slice(0, -".git".length) : segment;
}
