/**
 * Spots names that look like a popular package but are not it.
 *
 * Attackers register names one typo, one separator or one bolted-on word away from packages
 * everyone uses, and AI assistants make up names in exactly the same shapes. Each check below
 * matches one of those shapes against a list of the ~5000 most popular packages per registry.
 *
 * Every check leans towards silence. A warning on a perfectly fine package teaches people to
 * ignore the tool, which is worse than missing an edge case.
 */

import type { Ecosystem, Lookalike } from "../core/types.js";
import { POPULAR_NPM } from "../data/popular-npm.js";
import { POPULAR_PYPI } from "../data/popular-pypi.js";
import { damerauLevenshtein } from "./distance.js";

/**
 * Single words that monorepos and companies use as package names all the time
 * (`@acme/config`, `node-utils`). They happen to be popular on their own too, but a match
 * against them says nothing.
 */
const GENERIC_NAMES: ReadonlySet<string> = new Set([
  "api",
  "app",
  "build",
  "cache",
  "cli",
  "client",
  "common",
  "config",
  "core",
  "data",
  "docs",
  "entities",
  "env",
  "events",
  "format",
  "helpers",
  "http",
  "icons",
  "lib",
  "logger",
  "parser",
  "plugin",
  "queue",
  "router",
  "runtime",
  "schema",
  "server",
  "shared",
  "table",
  "test",
  "testing",
  "tests",
  "tools",
  "tsconfig",
  "types",
  "ui",
  "util",
  "utils",
]);

/**
 * Names that a scope uses for its own integration with a framework or runtime, like
 * `@sentry/react` or `@clerk/express`. Scoped packages named after a framework are the norm,
 * so the scope check skips them.
 */
const FRAMEWORK_NAMES: ReadonlySet<string> = new Set([
  "angular",
  "browser",
  "deno",
  "electron",
  "expo",
  "express",
  "fastify",
  "hono",
  "koa",
  "next",
  "node",
  "nuxt",
  "preact",
  "react",
  "react-native",
  "svelte",
  "vue",
]);

interface Prefix {
  text: string;
  /** Shortest popular name this prefix can point at. */
  minRest?: number;
}

/**
 * Prefixes and suffixes that get bolted onto a real name. Kept short on purpose: `-cli`,
 * `-utils` and friends are real conventions with thousands of legit packages behind them.
 */
const AFFIXES: Readonly<
  Record<Ecosystem, { prefixes: readonly Prefix[]; suffixes: readonly string[] }>
> = {
  npm: {
    prefixes: [{ text: "node-" }, { text: "js-" }],
    suffixes: ["-js", ".js", "-node", "-npm", "-lib"],
  },
  pypi: {
    // Bare `py` is how lots of real projects start (pytest, pyyaml), so it only counts when
    // what is left is long enough to be a deliberate name.
    prefixes: [{ text: "python-" }, { text: "py-" }, { text: "py", minRest: 5 }],
    suffixes: ["-python", "-py", "-lib"],
  },
};

/** Shortest popular name an affix can point at. `node-ms` is not trying to be `ms`. */
const MIN_AFFIX_TARGET = 4;

/** The scope npm uses for DefinitelyTyped. It mirrors every popular name, so it proves nothing. */
const TYPES_SCOPE = "@types";

/** Lookup tables built once per registry, the first time they are needed. */
interface PopularIndex {
  /** Popularity rank, 0 = most popular. Doubles as the membership test. */
  rank: ReadonlyMap<string, number>;
  /** Name with `-`, `_` and `.` removed -> most popular name with that shape. */
  bySkeleton: ReadonlyMap<string, string>;
  /** Name length -> names of that length, most popular first. */
  byLength: ReadonlyMap<number, readonly string[]>;
  /** npm scopes that own at least one popular package, e.g. `@babel`. */
  scopes: ReadonlySet<string>;
  /** Bare names the scope check ignores: generic words, framework names, shared conventions. */
  subpackageNames: ReadonlySet<string>;
}

const indexes = new Map<Ecosystem, PopularIndex>();

/**
 * Whether `name` is on the popular list for `ecosystem`. Case never matters, and on PyPI
 * neither do `-`, `_` and `.` (PEP 503).
 */
export function isPopular(ecosystem: Ecosystem, name: string): boolean {
  // npm is case-sensitive, so popularity is an exact match there. Lookalike matching below
  // still folds case, which is what catches `Lodash` posing as `lodash`.
  const key = ecosystem === "npm" ? name.trim() : normalize(ecosystem, name);
  return getIndex(ecosystem).rank.has(key);
}

/**
 * Checks whether `name` looks like a popular package without being one.
 *
 * Checks run from most to least certain and the first hit wins:
 * 1. `separator`: same letters as a popular name, different `-` `_` `.` (`reactdom`).
 * 2. `scope`: a popular name tucked under someone else's npm scope (`@evil/lodash`).
 * 3. `affix`: a popular name with a common prefix or suffix (`python-requests`, `lodash-js`).
 * 4. `typo`: one or two edits away from a popular name (`expresss`, `reqeusts`).
 *
 * Returns `undefined` for popular names and for anything that does not clearly resemble one.
 */
export function findLookalike(ecosystem: Ecosystem, name: string): Lookalike | undefined {
  const index = getIndex(ecosystem);
  const normalized = normalize(ecosystem, name);
  if (normalized === "" || index.rank.has(normalized)) return undefined;

  const scope = scopeOf(normalized);
  // Only the owner can publish under an npm scope, so `@babel/anything` cannot be a squat.
  if (scope !== undefined && index.scopes.has(scope)) return undefined;

  return (
    bySeparator(index, normalized) ??
    byScope(index, normalized, scope) ??
    byAffix(ecosystem, index, normalized) ??
    byTypo(index, normalized)
  );
}

function bySeparator(index: PopularIndex, name: string): Lookalike | undefined {
  const target = index.bySkeleton.get(skeleton(name));
  return target === undefined ? undefined : { target, reason: "separator" };
}

function byScope(
  index: PopularIndex,
  name: string,
  scope: string | undefined,
): Lookalike | undefined {
  if (scope === undefined) return undefined;
  const bare = name.slice(scope.length + 1);
  if (!index.rank.has(bare) || index.subpackageNames.has(bare)) return undefined;
  return { target: bare, reason: "scope" };
}

function byAffix(ecosystem: Ecosystem, index: PopularIndex, name: string): Lookalike | undefined {
  const { prefixes, suffixes } = AFFIXES[ecosystem];
  const candidates: string[] = [];
  for (const { text, minRest = MIN_AFFIX_TARGET } of prefixes) {
    const rest = name.slice(text.length);
    if (name.startsWith(text) && rest.length >= minRest) candidates.push(rest);
  }
  for (const text of suffixes) {
    const rest = name.slice(0, -text.length);
    if (name.endsWith(text) && rest.length >= MIN_AFFIX_TARGET) candidates.push(rest);
  }

  const target = mostPopular(
    index,
    candidates.filter((rest) => index.rank.has(rest) && !GENERIC_NAMES.has(rest)),
  );
  return target === undefined ? undefined : { target, reason: "affix" };
}

function byTypo(index: PopularIndex, name: string): Lookalike | undefined {
  const reach = typoBudget(name.length);
  if (reach === 0) return undefined;

  let best: { target: string; distance: number; rank: number } | undefined;
  for (let length = name.length - reach; length <= name.length + reach; length++) {
    for (const candidate of index.byLength.get(length) ?? []) {
      const distance = damerauLevenshtein(name, candidate, reach);
      if (distance > reach || !isTypoOf(name, candidate, distance)) continue;
      const rank = index.rank.get(candidate) ?? Number.POSITIVE_INFINITY;
      if (!best || distance < best.distance || (distance === best.distance && rank < best.rank)) {
        best = { target: candidate, distance, rank };
      }
    }
  }
  return best && { target: best.target, reason: "typo", distance: best.distance };
}

/**
 * Second look at a pair that is already within `reach` edits. Runs only on near misses, so it
 * can afford to be thorough.
 */
function isTypoOf(name: string, target: string, distance: number): boolean {
  if (GENERIC_NAMES.has(target) || differsOnlyInDigits(name, target)) return false;
  // Judge the part that actually differs, not the whole name. `mypy-boto3-emr` and
  // `mypy-boto3-ecr` are long names, but they are siblings that differ in a three-letter word.
  return distance <= typoBudget(differingSegmentLength(name, target));
}

/**
 * How many edits still count as a typo for a word of this length. Four characters or fewer
 * get none: `ms`, `qs`, `cors` and `yup` are each one edit from dozens of unrelated packages.
 */
function typoBudget(length: number): number {
  if (length <= 4) return 0;
  if (length <= 8) return 1;
  return 2;
}

/**
 * Length of what is left once the segments both names share at the start and end are
 * trimmed off. Segments are split on `-`, `_`, `.`, `/` and `@`, so for `pytest-md` and
 * `pytest-bdd` this is 2, and for `@tyeps/node` and `@types/node` it is 5.
 */
function differingSegmentLength(a: string, b: string): number {
  const shorter = Math.min(a.length, b.length);

  let prefix = 0;
  while (prefix < shorter && a[prefix] === b[prefix]) prefix++;
  while (prefix > 0 && !isSeparator(a[prefix - 1])) prefix--;

  let suffix = 0;
  while (suffix < shorter - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) {
    suffix++;
  }
  while (suffix > 0 && !isSeparator(a[a.length - suffix])) suffix--;

  return shorter - prefix - suffix;
}

function isSeparator(char: string | undefined): boolean {
  return char === "-" || char === "_" || char === "." || char === "/" || char === "@";
}

/** Version-numbered siblings (`vue2-x` / `vue3-x`, `pyqt5` / `pyqt6`) are usually both real. */
function differsOnlyInDigits(a: string, b: string): boolean {
  return a.replace(/\d/g, "") === b.replace(/\d/g, "");
}

function mostPopular(index: PopularIndex, names: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const name of names) {
    const rank = index.rank.get(name) ?? Number.POSITIVE_INFINITY;
    if (rank < bestRank) {
      best = name;
      bestRank = rank;
    }
  }
  return best;
}

function getIndex(ecosystem: Ecosystem): PopularIndex {
  let index = indexes.get(ecosystem);
  if (index === undefined) {
    index = buildIndex(ecosystem, ecosystem === "npm" ? POPULAR_NPM : POPULAR_PYPI);
    indexes.set(ecosystem, index);
  }
  return index;
}

function buildIndex(ecosystem: Ecosystem, popular: readonly string[]): PopularIndex {
  const rank = new Map<string, number>();
  const bySkeleton = new Map<string, string>();
  const byLength = new Map<number, string[]>();
  const scopes = new Set<string>();
  const scopedBareNames = new Set<string>();

  for (const raw of popular) {
    const name = normalize(ecosystem, raw);
    if (rank.has(name)) continue;
    rank.set(name, rank.size);

    const shape = skeleton(name);
    if (!bySkeleton.has(shape)) bySkeleton.set(shape, name);

    const bucket = byLength.get(name.length);
    if (bucket) bucket.push(name);
    else byLength.set(name.length, [name]);

    const scope = scopeOf(name);
    if (scope === undefined) continue;
    scopes.add(scope);
    if (scope === TYPES_SCOPE) continue;
    scopedBareNames.add(name.slice(scope.length + 1));
  }

  // If a popular scope already publishes `@scope/openai`, then `@other/openai` is following a
  // naming convention (an integration or a fork), not hiding behind one.
  const subpackageNames = new Set<string>([...GENERIC_NAMES, ...FRAMEWORK_NAMES]);
  for (const bare of scopedBareNames) subpackageNames.add(bare);

  return { rank, bySkeleton, byLength, scopes, subpackageNames };
}

/**
 * The form each registry compares names in. npm names are case-insensitive. PyPI also treats
 * runs of `-`, `_` and `.` as the same character (PEP 503).
 */
function normalize(ecosystem: Ecosystem, name: string): string {
  const lower = name.trim().toLowerCase();
  return ecosystem === "pypi" ? lower.replace(/[-_.]+/g, "-") : lower;
}

/** The name with every `-`, `_` and `.` removed, so `react-dom` and `reactdom` collide. */
function skeleton(name: string): string {
  return name.replace(/[-_.]/g, "");
}

/** `@scope` for `@scope/name`, otherwise `undefined`. */
function scopeOf(name: string): string | undefined {
  if (!name.startsWith("@")) return undefined;
  const slash = name.indexOf("/");
  return slash > 1 ? name.slice(0, slash) : undefined;
}
