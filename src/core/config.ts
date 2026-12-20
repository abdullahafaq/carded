import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { damerauLevenshtein } from "../similarity/distance.js";
import type { CardedConfig, FailOn } from "./types.js";

export const CONFIG_FILE = ".carded.json";

export const DEFAULT_CONFIG: CardedConfig = Object.freeze({
  minAgeDays: 30,
  blockAgeDays: 7,
  minWeeklyDownloads: 500,
  ignore: [],
  failOn: "block",
  concurrency: 8,
  timeoutMs: 10_000,
});

const FAIL_ON_VALUES: readonly FailOn[] = ["block", "warn", "never"];

export function isFailOn(value: unknown): value is FailOn {
  return typeof value === "string" && (FAIL_ON_VALUES as readonly string[]).includes(value);
}

/**
 * Finds the nearest `.carded.json`, walking up from `cwd` and stopping at the repository root
 * (the first folder with a `.git`) so a config outside the project never applies.
 * A missing file is fine; a broken one is an error, because silently ignoring someone's
 * ignore list would be worse than stopping.
 */
export async function loadConfig(cwd: string): Promise<{ config: CardedConfig; path?: string }> {
  const found = await findConfigFile(cwd);
  if (!found) return { config: { ...DEFAULT_CONFIG } };
  const { path, text } = found;

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`Could not parse ${CONFIG_FILE}: ${(error as Error).message}`);
  }
  return { config: mergeConfig(DEFAULT_CONFIG, validateConfig(raw)), path };
}

async function findConfigFile(cwd: string): Promise<{ path: string; text: string } | undefined> {
  let dir = cwd;
  for (;;) {
    const path = join(dir, CONFIG_FILE);
    try {
      return { path, text: await readFile(path, "utf8") };
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    const parent = dirname(dir);
    if (parent === dir || (await exists(join(dir, ".git")))) return undefined;
    dir = parent;
  }
}

const KNOWN_KEYS = [
  "$schema",
  "ignore",
  "failOn",
  "minAgeDays",
  "blockAgeDays",
  "minWeeklyDownloads",
  "concurrency",
  "timeoutMs",
] as const;

/** Checks a parsed config file and returns only the fields that are set and valid. */
export function validateConfig(raw: unknown): Partial<CardedConfig> {
  if (!isRecord(raw)) throw new Error(`${CONFIG_FILE} must contain a JSON object`);
  // A typo like "ignores" would otherwise drop the whole ignore list without a word.
  for (const key of Object.keys(raw)) {
    if ((KNOWN_KEYS as readonly string[]).includes(key)) continue;
    const guess = KNOWN_KEYS.find(
      (known) => damerauLevenshtein(key.toLowerCase(), known.toLowerCase(), 3) <= 3,
    );
    const hint = guess
      ? ` Did you mean "${guess}"?`
      : ` Known keys: ${KNOWN_KEYS.slice(1).join(", ")}.`;
    throw new Error(`Unknown key "${key}" in ${CONFIG_FILE}.${hint}`);
  }
  const out: Partial<CardedConfig> = {};

  if (raw.ignore !== undefined) {
    if (!Array.isArray(raw.ignore) || !raw.ignore.every((item) => typeof item === "string")) {
      throw new Error(`"ignore" in ${CONFIG_FILE} must be a list of package names`);
    }
    out.ignore = raw.ignore;
  }
  if (raw.failOn !== undefined) {
    if (!isFailOn(raw.failOn)) {
      throw new Error(`"failOn" in ${CONFIG_FILE} must be one of: ${FAIL_ON_VALUES.join(", ")}`);
    }
    out.failOn = raw.failOn;
  }
  for (const key of [
    "minAgeDays",
    "blockAgeDays",
    "minWeeklyDownloads",
    "concurrency",
    "timeoutMs",
  ] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    const min = key === "timeoutMs" || key === "concurrency" ? 1 : 0;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min) {
      throw new Error(`"${key}" in ${CONFIG_FILE} must be a number of ${min} or more`);
    }
    out[key] = value;
  }
  return out;
}

/** Layers overrides on top of a base config. `ignore` lists are combined, not replaced. */
export function mergeConfig(
  base: CardedConfig,
  ...overrides: Partial<CardedConfig>[]
): CardedConfig {
  let result: CardedConfig = { ...base, ignore: [...base.ignore] };
  for (const override of overrides) {
    const { ignore, ...rest } = override;
    const defined = Object.fromEntries(
      Object.entries(rest).filter(([, value]) => value !== undefined),
    ) as Partial<CardedConfig>;
    result = { ...result, ...defined, ignore: [...result.ignore, ...(ignore ?? [])] };
  }
  return result;
}

/**
 * True when `name` matches one of the patterns. A pattern is an exact name or a prefix ending
 * in `*`, which covers the usual case of private scopes (`@acme/*`) and internal prefixes.
 */
export function isIgnored(name: string, patterns: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return patterns.some((pattern) => {
    const p = pattern.trim().toLowerCase();
    if (p.endsWith("*")) return lower.startsWith(p.slice(0, -1));
    return lower === p;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function isNotFound(error: unknown): boolean {
  return isRecord(error) && (error.code === "ENOENT" || error.code === "ENOTDIR");
}
