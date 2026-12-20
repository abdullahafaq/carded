import type { PackageSpec } from "../core/types.js";

/** Dependency sections carded reads, in priority order: the first section to name a package wins. */
const SECTIONS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

const NPM_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9_~-][a-z0-9._~-]*$/i;
const MAX_NPM_NAME_LENGTH = 214;
// Any `something:` prefix means a protocol (workspace:, file:, git+ssh:, github:, https:, jsr:...).
const PROTOCOL = /^[a-z][a-z0-9+.-]*:/i;
const TARBALL = /\.(?:tgz|tar|tar\.gz)$/i;
const EXACT_SEMVER = /^=?\s*v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\+[0-9A-Za-z.-]+)?$/;

/** A registry package named in an npm specifier, e.g. `react@^18` or `@scope/name`. */
export interface NpmSpecifier {
  name: string;
  range?: string;
  exactVersion?: string;
}

/**
 * Reads the dependency sections of a `package.json`. Only registry packages come back:
 * workspace, file, link, git, GitHub shorthand and URL specs are dropped. `npm:` aliases
 * resolve to the real package name. Throws only when the file is not valid JSON.
 */
export function parsePackageJson(text: string, file: string): PackageSpec[] {
  const source = text.replace(/^\uFEFF/, "");
  let document: unknown;
  try {
    document = JSON.parse(source);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not parse ${file}: ${reason}`);
  }
  if (!isRecord(document)) return [];

  const lines = locateDependencyKeys(source);
  const specs: PackageSpec[] = [];
  const seen = new Set<string>();

  for (const section of SECTIONS) {
    const dependencies = document[section];
    if (!isRecord(dependencies)) continue;
    for (const [key, value] of Object.entries(dependencies)) {
      if (typeof value !== "string" || seen.has(key)) continue;
      const dependency = parseNpmDependency(key, value);
      if (!dependency) continue;
      seen.add(key);

      const line = lines.get(section)?.get(key);
      specs.push(toNpmSpec(dependency, line === undefined ? { file } : { file, line }));
    }
  }
  return specs;
}

/**
 * Turns one `package.json` dependency entry into the registry package it installs, or
 * `undefined` when it does not come from the npm registry at all.
 */
export function parseNpmDependency(key: string, value: string): NpmSpecifier | undefined {
  if (!isValidNpmName(key)) return undefined;
  const raw = value.trim();
  if (raw.startsWith("npm:")) return parseNpmSpecifier(raw.slice("npm:".length));
  // pnpm catalogs keep the version elsewhere, but the package still comes from the registry.
  if (raw.startsWith("catalog:")) return { name: key };
  if (!isRegistryRange(raw)) return undefined;
  return withRange(key, raw);
}

/**
 * Parses what you would type after `npm install`: `name`, `name@range`, `@scope/name@range`
 * or `alias@npm:real@range`. Returns `undefined` for paths, URLs, git refs and tarballs.
 */
export function parseNpmSpecifier(specifier: string): NpmSpecifier | undefined {
  const raw = specifier.trim();
  const at = raw.indexOf("@", raw.startsWith("@") ? 1 : 0);
  const name = at === -1 ? raw : raw.slice(0, at);
  const range = at === -1 ? "" : raw.slice(at + 1).trim();
  if (!isValidNpmName(name)) return undefined;
  if (range.startsWith("npm:")) return parseNpmSpecifier(range.slice("npm:".length));
  if (!isRegistryRange(range)) return undefined;
  return withRange(name, range);
}

/** Returns the pinned version for a plain semver spec like `1.2.3`, `=1.2.3` or `v1.2.3`. */
export function exactSemver(range: string): string | undefined {
  return EXACT_SEMVER.exec(range.trim())?.[1];
}

/** True for names npm could have published, including old mixed-case ones. */
export function isValidNpmName(name: string): boolean {
  return name.length <= MAX_NPM_NAME_LENGTH && NPM_NAME.test(name) && !TARBALL.test(name);
}

/** Builds an npm `PackageSpec`, leaving out unset fields. */
export function toNpmSpec(specifier: NpmSpecifier, source: PackageSpec["source"]): PackageSpec {
  const spec: PackageSpec = { ecosystem: "npm", name: specifier.name };
  if (specifier.range !== undefined) spec.range = specifier.range;
  if (specifier.exactVersion !== undefined) spec.exactVersion = specifier.exactVersion;
  if (source !== undefined) spec.source = source;
  return spec;
}

function withRange(name: string, range: string): NpmSpecifier {
  if (range === "") return { name };
  const exactVersion = exactSemver(range);
  return exactVersion === undefined ? { name, range } : { name, range, exactVersion };
}

// Version ranges and dist-tags never contain a protocol or a slash; paths and git refs always do.
function isRegistryRange(range: string): boolean {
  return !PROTOCOL.test(range) && !/[\\/]/.test(range) && !TARBALL.test(range);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface Frame {
  kind: "object" | "array";
  expectKey: boolean;
  key?: string;
}

/**
 * Finds the 1-based line of every key inside the top-level dependency sections. Runs on text
 * that already passed `JSON.parse`, so it only has to track strings and nesting.
 */
function locateDependencyKeys(text: string): Map<string, Map<string, number>> {
  const sections = new Set<string>(SECTIONS);
  const found = new Map<string, Map<string, number>>();
  const stack: Frame[] = [];
  let line = 1;

  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "\n") {
      line++;
    } else if (char === '"') {
      const end = endOfString(text, index);
      const top = stack.at(-1);
      if (top?.kind === "object" && top.expectKey) {
        const key = decodeJsonString(text.slice(index, end + 1));
        top.key = key;
        top.expectKey = false;
        const section = stack.length === 2 ? stack[0]?.key : undefined;
        if (section !== undefined && sections.has(section)) {
          const keys = found.get(section) ?? new Map<string, number>();
          keys.set(key, line);
          found.set(section, keys);
        }
      }
      index = end;
    } else if (char === "{" || char === "[") {
      stack.push({ kind: char === "{" ? "object" : "array", expectKey: char === "{" });
    } else if (char === "}" || char === "]") {
      stack.pop();
    } else if (char === ",") {
      const top = stack.at(-1);
      if (top?.kind === "object") top.expectKey = true;
    }
  }
  return found;
}

function endOfString(text: string, start: number): number {
  let index = start + 1;
  while (index < text.length && text[index] !== '"') {
    index += text[index] === "\\" ? 2 : 1;
  }
  return index;
}

function decodeJsonString(literal: string): string {
  try {
    const value: unknown = JSON.parse(literal);
    return typeof value === "string" ? value : literal.slice(1, -1);
  } catch {
    return literal.slice(1, -1);
  }
}
