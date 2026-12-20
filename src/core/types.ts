/**
 * Shared types for carded. Every module talks to the others through these.
 */

/** Package registries carded knows how to check. */
export type Ecosystem = "npm" | "pypi";

/** Where a package reference came from, so reports can point at the line. */
export interface SourceRef {
  /** Path relative to the scan root, or a label like `<command>` or `<argv>`. */
  file: string;
  /** 1-based line number, when known. */
  line?: number;
}

/** One package someone wants to install. */
export interface PackageSpec {
  ecosystem: Ecosystem;
  /** Name as written by the user (not normalized). */
  name: string;
  /** Raw version constraint as written, e.g. `^1.2.0`, `>=2,<3`, `1.0.0`. */
  range?: string;
  /** Set only when the constraint pins one exact version, e.g. `1.2.3` or `==1.2.3`. */
  exactVersion?: string;
  source?: SourceRef;
}

/** What a registry told us about a package that exists. */
export interface RegistryInfo {
  ecosystem: Ecosystem;
  /** Canonical name as the registry stores it. */
  name: string;
  description?: string;
  /** When the package was first published. */
  createdAt?: Date;
  latestVersion?: string;
  /** Every published version string. */
  versions: string[];
  /** Downloads over the last 7 days. `undefined` means the stats service could not be reached. */
  weeklyDownloads?: number;
  /** Link to the source code, if the package declares one. */
  repositoryUrl?: string;
  /** npm only: lifecycle scripts on the latest version that run on install (preinstall, install, postinstall). */
  installScripts?: string[];
  /** Deprecation or yank message for the latest version, if any. */
  deprecated?: string;
}

/** Result of asking a registry about one name. Only a real 404 counts as not-found. */
export type LookupResult =
  | { status: "found"; info: RegistryInfo }
  /** `unpublished`: the name was used once but nothing is installable now. */
  | { status: "not-found"; unpublished?: boolean }
  | { status: "error"; error: string };

export interface LookupOptions {
  signal?: AbortSignal;
}

/** A registry client. One per ecosystem. */
export interface RegistryClient {
  readonly ecosystem: Ecosystem;
  lookup(name: string, options?: LookupOptions): Promise<LookupResult>;
}

/** How a name resembles a popular package. */
export type LookalikeReason =
  /** Same letters once case and `-`, `_`, `.` are ignored, e.g. `reactdom` vs `react-dom`. */
  | "separator"
  /** One or two typos away, e.g. `expres` vs `express`, `requets` vs `requests`. */
  | "typo"
  /** Popular name with a common prefix or suffix bolted on, e.g. `python-requests`, `lodash-js`. */
  | "affix"
  /** Popular unscoped name hidden under a scope, e.g. `@fake/lodash`. */
  | "scope";

export interface Lookalike {
  /** The popular package this name resembles. */
  target: string;
  reason: LookalikeReason;
  /** Edit distance for `typo` matches. */
  distance?: number;
}

export type Severity = "critical" | "high" | "medium" | "low";

/** Stable rule identifiers. Never reuse or renumber these. */
export type RuleId =
  | "CD001" // not-found
  | "CD002" // lookalike
  | "CD003" // brand-new
  | "CD004" // low-downloads
  | "CD005" // install-script
  | "CD006" // no-repository
  | "CD007" // deprecated
  | "CD008"; // version-not-found

export interface Finding {
  id: RuleId;
  /** Short kebab-case name for the rule, e.g. `not-found`. */
  rule: string;
  severity: Severity;
  /** One line, plain English. */
  title: string;
  /** What it means and what to do about it. */
  detail: string;
}

/**
 * - `block`: do not install (any critical or high finding)
 * - `warn`: look before you install (any medium finding)
 * - `pass`: nothing worrying (low findings or none)
 * - `unknown`: the registry could not be reached, so nothing was decided
 * - `skipped`: not a registry package (git URL, local path, workspace) or ignored by config
 */
export type Verdict = "block" | "warn" | "pass" | "unknown" | "skipped";

export interface PackageReport {
  spec: PackageSpec;
  verdict: Verdict;
  findings: Finding[];
  info?: RegistryInfo;
  lookalike?: Lookalike;
  /** Set when the verdict is `unknown` or `skipped`. */
  reason?: string;
}

export interface ScanSummary {
  total: number;
  block: number;
  warn: number;
  pass: number;
  unknown: number;
  skipped: number;
}

export interface ScanReport {
  /** carded version that produced the report. */
  version: string;
  packages: PackageReport[];
  summary: ScanSummary;
  durationMs: number;
}

/** Tunable thresholds. Defaults live in `core/config.ts`. */
export interface Thresholds {
  /** Packages first published fewer than this many days ago are flagged. Default 30. */
  minAgeDays: number;
  /** Packages first published fewer than this many days ago are blocked. Default 7. */
  blockAgeDays: number;
  /** Packages with fewer weekly downloads are flagged. Default 500. */
  minWeeklyDownloads: number;
}

export type FailOn = "block" | "warn" | "never";

export interface CardedConfig extends Thresholds {
  /** Names or prefix globs (`@acme/*`, `internal-*`) that are never checked. */
  ignore: string[];
  failOn: FailOn;
  /** Max registry requests in flight. Default 8. */
  concurrency: number;
  /** Per-request timeout in ms. Default 10000. */
  timeoutMs: number;
}
