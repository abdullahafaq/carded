import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { Ecosystem, PackageSpec } from "../core/types.js";
import { parsePackageJson } from "./package-json.js";
import { parsePyproject, readPyprojectIdentity } from "./pyproject.js";
import { parseRequirements } from "./requirements.js";

export { parseNpmSpecifier, parsePackageJson } from "./package-json.js";
export { parsePyproject, readPyprojectIdentity } from "./pyproject.js";
export { parsePep508, parseRequirements } from "./requirements.js";

/** The kinds of manifest carded can read. */
export type ManifestKind = "package-json" | "requirements" | "pyproject";

export interface FindManifestsOptions {
  /** Look in subfolders too. Dependency, build and virtualenv folders are always skipped. */
  recursive?: boolean;
}

// Folders that hold installed or generated code, not the project's own manifests.
const SKIPPED_DIRS = new Set([
  "node_modules",
  "bower_components",
  "venv",
  "dist",
  "build",
  "__pycache__",
  "site-packages",
]);

const REQUIREMENTS_FILE = /^requirements.*\.txt$/i;

/**
 * Finds manifests in `dir`: `package.json`, `requirements*.txt` and `pyproject.toml`, plus
 * `.txt` files inside a `requirements/` folder. If `dir` is itself a manifest file, returns
 * just that file. Returns absolute paths, sorted.
 */
export async function findManifests(
  dir: string,
  options: FindManifestsOptions = {},
): Promise<string[]> {
  const root = resolve(dir);
  const info = await stat(root);
  if (info.isFile()) return isManifestFile(root) ? [root] : [];

  const found: string[] = [];
  await walk(root, options.recursive ?? false, found, true);
  return found.sort();
}

/**
 * Reads and parses one manifest. `source.file` in each spec is relative to `root`, with
 * forward slashes so reports look the same on every OS.
 */
export async function parseManifest(path: string, root: string): Promise<PackageSpec[]> {
  const absolute = resolve(path);
  const text = await readFile(absolute, "utf8");
  const file = relative(resolve(root), absolute).split(sep).join("/") || basename(absolute);

  switch (detectManifestKind(absolute)) {
    case "package-json":
      return parsePackageJson(text, file);
    case "pyproject":
      return parsePyproject(text, file);
    case "requirements":
      return parseRequirements(text, file);
  }
}

/**
 * Picks a parser from the file name. Anything that is not JSON or TOML is read as a
 * requirements file, so `carded scan deps.txt` still works.
 */
export function detectManifestKind(path: string): ManifestKind {
  const name = basename(path).toLowerCase();
  if (name.endsWith(".json")) return "package-json";
  if (name.endsWith(".toml")) return "pyproject";
  return "requirements";
}

/** True for file names `findManifests` picks up. */
export function isManifestFile(path: string): boolean {
  const name = basename(path);
  if (name === "package.json" || name === "pyproject.toml") return true;
  if (REQUIREMENTS_FILE.test(name)) return true;
  return basename(dirname(path)) === "requirements" && name.toLowerCase().endsWith(".txt");
}

function isSkippedDir(name: string): boolean {
  return name.startsWith(".") || SKIPPED_DIRS.has(name);
}

async function walk(
  dir: string,
  recursive: boolean,
  found: string[],
  isRoot: boolean,
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: unknown) => {
    // The folder you asked for must be readable; a locked subfolder is not worth failing over.
    if (isRoot) throw error;
    return [];
  });

  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isFile() && isManifestFile(path)) {
      found.push(path);
    } else if (recursive && entry.isDirectory() && !isSkippedDir(entry.name)) {
      await walk(path, recursive, found, false);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The project's own packages

/** A package that belongs to the project being scanned, so it is never on the registry. */
export interface LocalPackage {
  ecosystem: Ecosystem;
  name: string;
}

const PNPM_WORKSPACE = "pnpm-workspace.yaml";
// Bounds for workspace globs, so a stray `**` cannot walk a whole disk.
const MAX_GLOB_DEPTH = 6;
const MAX_GLOB_DIRS = 5000;
const MAX_PARENT_LEVELS = 30;

/**
 * Collects the names a project publishes itself: each `package.json` `name`, npm / yarn / pnpm
 * workspace members, `[project].name` and `[tool.poetry].name` in a `pyproject.toml`, and uv
 * workspace members. Accepts manifest paths and `pnpm-workspace.yaml` paths. Files that are
 * missing or unreadable are skipped.
 */
export async function findLocalPackages(manifests: string[]): Promise<LocalPackage[]> {
  const found = new Map<string, LocalPackage>();
  const add = (ecosystem: Ecosystem, name: string): void => {
    found.set(`${ecosystem}:${name}`, { ecosystem, name });
  };
  const seenFiles = new Set<string>();

  for (const manifest of manifests) {
    const path = resolve(manifest);
    if (seenFiles.has(path)) continue;
    seenFiles.add(path);
    const dir = dirname(path);
    const name = basename(path);

    if (name === "package.json" || name === PNPM_WORKSPACE) {
      const root = name === "package.json" ? await readPackageJson(path) : undefined;
      if (root?.name) add("npm", root.name);
      const patterns = [...(root?.workspaces ?? []), ...(await readPnpmWorkspace(dir))];
      for (const member of await expandWorkspaceGlobs(dir, patterns)) {
        const memberName = (await readPackageJson(join(member, "package.json")))?.name;
        if (memberName) add("npm", memberName);
      }
    } else if (name === "pyproject.toml") {
      const identity = await readPyproject(path);
      if (!identity) continue;
      for (const projectName of identity.names) add("pypi", projectName);
      const excluded = identity.workspaceExclude.map((pattern) => `!${pattern}`);
      const patterns = [...identity.workspaceMembers, ...excluded];
      for (const member of await expandWorkspaceGlobs(dir, patterns)) {
        for (const memberName of (await readPyproject(join(member, "pyproject.toml")))?.names ??
          []) {
          add("pypi", memberName);
        }
      }
    }
  }
  return [...found.values()];
}

/**
 * Walks up from `start` to the nearest folder holding `.git` (or the filesystem root) and
 * returns the workspace manifests on the way: a `package.json` with `workspaces`, a
 * `pnpm-workspace.yaml`, or a `pyproject.toml` with `[tool.uv.workspace]`. Scanning one app
 * inside a monorepo then still knows about its sibling packages.
 */
export async function findWorkspaceRoots(start: string): Promise<string[]> {
  const roots: string[] = [];
  let dir = resolve(start);
  if (await isFile(dir)) dir = dirname(dir);

  for (let level = 0; level < MAX_PARENT_LEVELS; level++) {
    const packageJson = join(dir, "package.json");
    if ((await readPackageJson(packageJson))?.workspaces) roots.push(packageJson);
    const pnpm = join(dir, PNPM_WORKSPACE);
    if (await isFile(pnpm)) roots.push(pnpm);
    const pyproject = join(dir, "pyproject.toml");
    if (((await readPyproject(pyproject))?.workspaceMembers.length ?? 0) > 0) {
      roots.push(pyproject);
    }

    const parent = dirname(dir);
    if (parent === dir || (await exists(join(dir, ".git")))) break;
    dir = parent;
  }
  return roots;
}

async function readPackageJson(
  path: string,
): Promise<{ name?: string; workspaces?: string[] } | undefined> {
  let document: unknown;
  try {
    document = JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
  } catch {
    return undefined;
  }
  if (!isRecord(document)) return undefined;
  const result: { name?: string; workspaces?: string[] } = {};
  if (typeof document.name === "string" && document.name.trim() !== "") {
    result.name = document.name.trim();
  }
  // `workspaces` is either a list of globs or, in yarn's older form, `{ packages: [...] }`.
  const raw = isRecord(document.workspaces) ? document.workspaces.packages : document.workspaces;
  if (Array.isArray(raw)) {
    result.workspaces = raw.filter((item): item is string => typeof item === "string");
  }
  return result;
}

async function readPyproject(
  path: string,
): Promise<ReturnType<typeof readPyprojectIdentity> | undefined> {
  try {
    return readPyprojectIdentity(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * Reads the `packages:` list from `pnpm-workspace.yaml`. A full YAML parser would be a
 * dependency; the list is always a flat sequence of strings, so a line reader is enough.
 */
async function readPnpmWorkspace(dir: string): Promise<string[]> {
  let text: string;
  try {
    text = await readFile(join(dir, PNPM_WORKSPACE), "utf8");
  } catch {
    return [];
  }
  return parsePnpmWorkspace(text);
}

/** Pulls the `packages:` globs out of a `pnpm-workspace.yaml` file. */
export function parsePnpmWorkspace(text: string): string[] {
  const patterns: string[] = [];
  let inPackages = false;
  for (const rawLine of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = stripYamlComment(rawLine);
    if (line.trim() === "") continue;
    // A key at column 0 starts a new section; list items may sit at column 0 under their key.
    if (!/^[\s-]/.test(line)) {
      const match = /^packages\s*:\s*(.*)$/.exec(line);
      inPackages = match !== null;
      const inline = match?.[1]?.trim() ?? "";
      if (inline.startsWith("[")) {
        // Flow style: `packages: ["apps/*", "packages/*"]`.
        for (const item of inline.replace(/^\[|\]$/g, "").split(",")) {
          const value = unquoteYaml(item);
          if (value !== "") patterns.push(value);
        }
      }
      continue;
    }
    if (!inPackages) continue;
    const value = unquoteYaml(/^\s*-\s*(.*)$/.exec(line)?.[1] ?? "");
    if (value !== "") patterns.push(value);
  }
  return patterns;
}

function stripYamlComment(line: string): string {
  // A `#` only starts a comment at the line start or after whitespace, and never in quotes.
  let quote: string | undefined;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (quote) {
      if (char === quote) quote = undefined;
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (char === "#" && (index === 0 || /\s/.test(line[index - 1] ?? ""))) {
      return line.slice(0, index);
    }
  }
  return line;
}

function unquoteYaml(raw: string): string {
  const value = raw.trim();
  if (value.length >= 2 && (value[0] === "'" || value[0] === '"') && value.at(-1) === value[0]) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Resolves workspace globs to member folders under `base`. Understands what workspace files
 * use in practice: exact folders, `*` within one path segment, `**` for any depth, and `!` to
 * exclude. Dependency and hidden folders are never entered.
 */
export async function expandWorkspaceGlobs(base: string, patterns: string[]): Promise<string[]> {
  const included = new Set<string>();
  const excluded = new Set<string>();
  const budget = { dirs: MAX_GLOB_DIRS };
  for (const raw of patterns) {
    const negated = raw.startsWith("!");
    const pattern = (negated ? raw.slice(1) : raw)
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/\/(?:package\.json|pyproject\.toml)?$/, "");
    if (pattern === "" || pattern.startsWith("/") || pattern.split("/").includes("..")) continue;
    const segments = pattern.split("/").filter((segment) => segment !== "" && segment !== ".");
    const target = negated ? excluded : included;
    for (const dir of await matchSegments(resolve(base), segments, budget, 0)) target.add(dir);
  }
  return [...included].filter((dir) => !excluded.has(dir)).sort();
}

async function matchSegments(
  dir: string,
  segments: readonly string[],
  budget: { dirs: number },
  depth: number,
): Promise<string[]> {
  const [segment, ...rest] = segments;
  if (segment === undefined) return [dir];
  if (budget.dirs <= 0) return [];

  if (segment === "**") {
    // `**` matches zero or more folders.
    const matches = await matchSegments(dir, rest, budget, depth);
    if (depth >= MAX_GLOB_DEPTH) return matches;
    for (const child of await childDirs(dir, budget)) {
      matches.push(...(await matchSegments(child, segments, budget, depth + 1)));
    }
    return matches;
  }
  if (!segment.includes("*")) {
    if (segment === "node_modules") return [];
    const next = join(dir, segment);
    return (await isDirectory(next)) ? matchSegments(next, rest, budget, depth) : [];
  }
  const pattern = new RegExp(
    `^${segment.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
  );
  const matches: string[] = [];
  for (const child of await childDirs(dir, budget)) {
    if (pattern.test(basename(child))) {
      matches.push(...(await matchSegments(child, rest, budget, depth)));
    }
  }
  return matches;
}

async function childDirs(dir: string, budget: { dirs: number }): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const dirs: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || isSkippedDir(entry.name)) continue;
    if (--budget.dirs < 0) break;
    dirs.push(join(dir, entry.name));
  }
  return dirs;
}

async function isFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isFile() ?? false;
}

async function isDirectory(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isDirectory() ?? false;
}

async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined)) !== undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
