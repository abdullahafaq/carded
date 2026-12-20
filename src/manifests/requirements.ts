import type { PackageSpec } from "../core/types.js";

/** A PEP 508 requirement, cut down to the parts carded needs. */
export interface Pep508Requirement {
  name: string;
  extras: string[];
  /** Version specifier with whitespace removed, e.g. `>=2.31,<3`. */
  range?: string;
  /** Set only for a single `==` or `===` pin without wildcards. */
  exactVersion?: string;
  /** Environment marker after `;`, e.g. `python_version < "3.9"`. */
  marker?: string;
}

const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?/;
const CLAUSE = /^(===|==|~=|!=|<=|>=|<|>)\s*([A-Za-z0-9.*+!_-]+)$/;
const ARCHIVE = /\.(?:whl|zip|egg|tgz|tar|tar\.gz|tar\.bz2|tar\.xz)$/i;
const COMMENT = /(?:^|\s)#.*$/;
// pip allows per-requirement options such as `--hash=sha256:...` after the requirement itself.
const TRAILING_OPTIONS = /\s+--?[A-Za-z].*$/;

/**
 * Parses one PEP 508 requirement string such as `requests[socks]>=2.31; python_version>"3.8"`.
 * Returns `undefined` for anything that is not a plain registry requirement: URLs, paths,
 * archives, `name @ url` direct references, or text that does not parse.
 */
export function parsePep508(input: string): Pep508Requirement | undefined {
  const text = input.trim();
  const match = NAME.exec(text);
  if (!match) return undefined;
  const name = match[0];
  if (ARCHIVE.test(name)) return undefined;

  let rest = text.slice(name.length).trimStart();
  let extras: string[] = [];
  if (rest.startsWith("[")) {
    const close = rest.indexOf("]");
    if (close === -1) return undefined;
    extras = rest
      .slice(1, close)
      .split(",")
      .map((extra) => extra.trim())
      .filter((extra) => extra !== "");
    rest = rest.slice(close + 1).trimStart();
  }

  let marker: string | undefined;
  const semicolon = rest.indexOf(";");
  if (semicolon !== -1) {
    marker = rest.slice(semicolon + 1).trim() || undefined;
    rest = rest.slice(0, semicolon).trim();
  }

  if (rest.startsWith("@")) return undefined;
  if (rest.startsWith("(")) {
    if (!rest.endsWith(")")) return undefined;
    rest = rest.slice(1, -1).trim();
  }

  const requirement: Pep508Requirement = { name, extras };
  if (marker !== undefined) requirement.marker = marker;
  if (rest === "") return requirement;

  const clauses: Array<{ operator: string; version: string }> = [];
  for (const part of rest.split(",")) {
    const clause = part.trim();
    if (clause === "") continue;
    const parsed = CLAUSE.exec(clause);
    if (!parsed) return undefined;
    clauses.push({ operator: parsed[1] ?? "", version: parsed[2] ?? "" });
  }
  if (clauses.length === 0) return requirement;

  requirement.range = clauses.map((clause) => `${clause.operator}${clause.version}`).join(",");
  const only = clauses.length === 1 ? clauses[0] : undefined;
  if (
    only !== undefined &&
    (only.operator === "==" || only.operator === "===") &&
    !only.version.includes("*")
  ) {
    requirement.exactVersion = only.version;
  }
  return requirement;
}

/** PEP 503 name normalization: lowercase, runs of `-`, `_`, `.` become one `-`. */
export function pep503Name(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

/**
 * Reads a pip requirements file. Skips options (`-r`, `-e`, `--index-url`), URLs, paths and
 * VCS references, since those do not come from the registry. Line numbers point at the first
 * physical line of each requirement, even when it is continued with `\`.
 */
export function parseRequirements(text: string, file: string): PackageSpec[] {
  const specs: PackageSpec[] = [];
  const seen = new Set<string>();

  for (const { content, line } of logicalLines(text)) {
    const requirementText = content.replace(COMMENT, "").replace(TRAILING_OPTIONS, "").trim();
    if (requirementText === "" || requirementText.startsWith("-")) continue;
    if (/[\\/]/.test(requirementText.split(";")[0] ?? "")) continue;

    const requirement = parsePep508(requirementText);
    if (!requirement) continue;

    const key = `${pep503Name(requirement.name)}|${requirement.range ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    specs.push(toPypiSpec(requirement, { file, line }));
  }
  return specs;
}

/** Builds a PyPI `PackageSpec` from a parsed requirement, leaving out unset fields. */
export function toPypiSpec(
  requirement: Pep508Requirement,
  source: PackageSpec["source"],
): PackageSpec {
  const spec: PackageSpec = { ecosystem: "pypi", name: requirement.name };
  if (requirement.range !== undefined) spec.range = requirement.range;
  if (requirement.exactVersion !== undefined) spec.exactVersion = requirement.exactVersion;
  if (source !== undefined) spec.source = source;
  return spec;
}

/** Joins `\` continuations into one logical line, remembering where each one started. */
function* logicalLines(text: string): Generator<{ content: string; line: number }> {
  const physical = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  let buffer = "";
  let start = 0;
  for (const [index, raw] of physical.entries()) {
    if (buffer === "") start = index + 1;
    const trimmed = raw.trimEnd();
    if (trimmed.endsWith("\\") && !COMMENT.test(trimmed)) {
      buffer += `${trimmed.slice(0, -1)} `;
      continue;
    }
    yield { content: buffer + raw, line: start };
    buffer = "";
  }
  if (buffer !== "") yield { content: buffer, line: start };
}
