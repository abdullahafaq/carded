import { createClients, normalizeName } from "../registries/index.js";
import { findLookalike, isPopular } from "../similarity/lookalike.js";
import { VERSION } from "../version.js";
import { DEFAULT_CONFIG, isIgnored, mergeConfig } from "./config.js";
import { mapLimit } from "./pool.js";
import { deprecated, notFound, runRules, versionNotFound } from "./rules.js";
import type {
  CardedConfig,
  Ecosystem,
  Finding,
  LookupResult,
  PackageReport,
  PackageSpec,
  RegistryClient,
  ScanReport,
} from "./types.js";
import { sortFindings, summarize, verdictFor } from "./verdict.js";

export interface InspectOptions {
  config?: Partial<CardedConfig>;
  /** Swap in custom registry clients, e.g. for tests or a mirror. */
  clients?: Partial<Record<Ecosystem, RegistryClient>>;
  /** Clock used for age checks. Defaults to now. */
  now?: Date;
  /** Called after each unique package is looked up. */
  onProgress?: (done: number, total: number) => void;
  /**
   * Packages that belong to the project itself (workspace members, local libraries). They are
   * not on the public registry by design, so they are skipped instead of reported as missing.
   */
  local?: ReadonlyArray<{ ecosystem: Ecosystem; name: string }>;
}

/**
 * Checks every spec and returns one report per spec, in input order.
 * Each unique package is looked up once, however many times it appears.
 */
export async function inspect(
  specs: readonly PackageSpec[],
  options: InspectOptions = {},
): Promise<ScanReport> {
  const started = performance.now();
  const config = mergeConfig(DEFAULT_CONFIG, options.config ?? {});
  const now = options.now ?? new Date();
  const clients = {
    ...createClients({ timeoutMs: config.timeoutMs }),
    ...options.clients,
  } as Record<Ecosystem, RegistryClient>;

  const local = new Set((options.local ?? []).map(keyOf));
  const lookups = new Map<string, PackageSpec>();
  for (const spec of specs) {
    if (!local.has(keyOf(spec)) && needsLookup(spec, config)) lookups.set(keyOf(spec), spec);
  }

  const unique = [...lookups.entries()];
  const results = new Map<string, LookupResult>();
  let done = 0;
  await mapLimit(unique, config.concurrency, async ([key, spec]) => {
    results.set(key, await clients[spec.ecosystem].lookup(spec.name));
    options.onProgress?.(++done, unique.length);
  });

  const packages = specs.map((spec) =>
    local.has(keyOf(spec))
      ? { spec, verdict: "skipped" as const, findings: [], reason: "part of this project" }
      : judge(spec, results.get(keyOf(spec)), config, now),
  );
  return {
    version: VERSION,
    packages,
    summary: summarize(packages),
    durationMs: Math.round(performance.now() - started),
  };
}

function judge(
  spec: PackageSpec,
  result: LookupResult | undefined,
  config: CardedConfig,
  now: Date,
): PackageReport {
  if (isIgnored(spec.name, config.ignore)) {
    return { spec, verdict: "skipped", findings: [], reason: "ignored by config" };
  }

  const popular = isPopular(spec.ecosystem, spec.name);
  if (!result) {
    // No lookup happened, which only occurs for popular packages without a pinned version.
    return { spec, verdict: "pass", findings: [], reason: "popular package" };
  }

  const match = popular ? undefined : findLookalike(spec.ecosystem, spec.name);
  const withMatch = match ? { lookalike: match } : {};

  if (result.status === "error") {
    return { spec, verdict: "unknown", findings: [], reason: result.error, ...withMatch };
  }
  if (result.status === "not-found") {
    const findings = [notFound(spec, match, result.unpublished === true)];
    return { spec, verdict: verdictFor(findings), findings, ...withMatch };
  }

  const context = { spec, info: result.info, config, now, ...withMatch };
  // Popular packages have earned some trust, so only facts about the request itself apply.
  const findings: Finding[] = popular
    ? [versionNotFound(context), deprecated(context)].filter((f): f is Finding => f !== undefined)
    : runRules(context);
  const sorted = sortFindings(findings);
  return { spec, verdict: verdictFor(sorted), findings: sorted, info: result.info, ...withMatch };
}

function needsLookup(spec: PackageSpec, config: CardedConfig): boolean {
  if (isIgnored(spec.name, config.ignore)) return false;
  if (isPopular(spec.ecosystem, spec.name) && !spec.exactVersion) return false;
  return true;
}

/**
 * npm names are case-sensitive on the registry (`JSONStream` and `jsonstream` are different
 * packages), so only PyPI names are normalized before deduping.
 */
function keyOf(spec: { ecosystem: Ecosystem; name: string }): string {
  const name = spec.ecosystem === "pypi" ? normalizeName("pypi", spec.name) : spec.name;
  return `${spec.ecosystem}:${name}`;
}
