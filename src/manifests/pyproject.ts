import type { PackageSpec } from "../core/types.js";
import { type Pep508Requirement, parsePep508, pep503Name, toPypiSpec } from "./requirements.js";

/*
 * pyproject.toml support without a TOML dependency. The reader below understands the parts of
 * TOML that dependency lists use (tables, dotted keys, strings, arrays, inline tables) and
 * steps over everything else. A line it cannot read is skipped, never fatal.
 */

type TomlNode =
  | { kind: "string"; value: string; line: number }
  | { kind: "array"; items: TomlNode[]; line: number }
  | { kind: "table"; entries: Map<string, TomlNode>; line: number }
  | { kind: "other"; line: number };

type TomlTable = Extract<TomlNode, { kind: "table" }>;

const POETRY_NON_REGISTRY_KEYS = ["path", "git", "url", "file"] as const;
// `[tool.uv.sources]` entries with one of these keys come from the project or a URL, not PyPI.
const UV_NON_REGISTRY_KEYS = ["workspace", "path", "git", "url"] as const;
const PEP508_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const POETRY_EXACT = /^(?:==)?\s*v?(\d[A-Za-z0-9.+!-]*)$/;

/**
 * Reads dependencies from a `pyproject.toml`: PEP 621 `[project]` dependencies and optional
 * dependencies, PEP 735 `[dependency-groups]`, `[build-system] requires`, Poetry dependency
 * tables (including groups), and uv / PDM dev dependency lists. Path, git and URL sources are
 * skipped, including names that `[tool.uv.sources]` points at a workspace member, path, git
 * repo or URL. Results come back in file order.
 */
export function parsePyproject(text: string, file: string): PackageSpec[] {
  const root = readToml(text);
  const found: PackageSpec[] = [];

  const addRequirements = (node: TomlNode | undefined): void => {
    for (const item of stringItems(node)) {
      const requirement = parsePep508(item.value);
      if (requirement) found.push(toPypiSpec(requirement, { file, line: item.line }));
    }
  };
  const addPoetryTable = (node: TomlNode | undefined): void => {
    for (const [name, value] of tableEntries(node)) {
      const requirement = poetryDependency(name, value);
      if (requirement) found.push(toPypiSpec(requirement, { file, line: value.line }));
    }
  };

  addRequirements(lookup(root, "build-system", "requires"));
  addRequirements(lookup(root, "project", "dependencies"));
  for (const [, group] of tableEntries(lookup(root, "project", "optional-dependencies"))) {
    addRequirements(group);
  }
  for (const [, group] of tableEntries(lookup(root, "dependency-groups"))) {
    addRequirements(group);
  }
  addRequirements(lookup(root, "tool", "uv", "dev-dependencies"));
  for (const [, group] of tableEntries(lookup(root, "tool", "pdm", "dev-dependencies"))) {
    addRequirements(group);
  }
  addPoetryTable(lookup(root, "tool", "poetry", "dependencies"));
  addPoetryTable(lookup(root, "tool", "poetry", "dev-dependencies"));
  for (const [, group] of tableEntries(lookup(root, "tool", "poetry", "group"))) {
    addPoetryTable(lookup(group, "dependencies"));
  }

  const uvLocal = new Set(
    tableEntries(lookup(root, "tool", "uv", "sources"))
      .filter(([, source]) => isUvNonRegistrySource(source))
      .map(([name]) => pep503Name(name)),
  );
  const ordered = found
    .filter((spec) => !uvLocal.has(pep503Name(spec.name)))
    .map((spec, index) => ({ spec, index }))
    .sort((a, b) => (a.spec.source?.line ?? 0) - (b.spec.source?.line ?? 0) || a.index - b.index);
  const seen = new Set<string>();
  const specs: PackageSpec[] = [];
  for (const { spec } of ordered) {
    const key = `${pep503Name(spec.name)}|${spec.range ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    specs.push(spec);
  }
  return specs;
}

/** What a `pyproject.toml` says about the project itself, as opposed to its dependencies. */
export interface PyprojectIdentity {
  /** `[project].name` and `[tool.poetry].name`, when set. */
  names: string[];
  /** `[tool.uv.workspace].members` globs, relative to the file's folder. */
  workspaceMembers: string[];
  /** `[tool.uv.workspace].exclude` globs. */
  workspaceExclude: string[];
}

/** Reads the project's own name and its uv workspace layout from a `pyproject.toml`. */
export function readPyprojectIdentity(text: string): PyprojectIdentity {
  const root = readToml(text);
  const names: string[] = [];
  for (const node of [lookup(root, "project", "name"), lookup(root, "tool", "poetry", "name")]) {
    if (node?.kind === "string" && node.value.trim() !== "") names.push(node.value.trim());
  }
  const workspace = lookup(root, "tool", "uv", "workspace");
  return {
    names,
    workspaceMembers: stringItems(lookup(workspace, "members")).map((item) => item.value),
    workspaceExclude: stringItems(lookup(workspace, "exclude")).map((item) => item.value),
  };
}

/**
 * Poetry treats a bare version (`"2.0.1"` or `"==2.0.1"`) as an exact pin. Returns that
 * version, or `undefined` for ranges, wildcards and carets.
 */
export function poetryExactVersion(constraint: string): string | undefined {
  const version = POETRY_EXACT.exec(constraint.trim())?.[1];
  return version !== undefined && !version.includes("*") ? version : undefined;
}

function poetryDependency(name: string, value: TomlNode): Pep508Requirement | undefined {
  if (!PEP508_NAME.test(name) || pep503Name(name) === "python") return undefined;

  if (value.kind === "string") return poetryRequirement(name, value.value);
  if (value.kind === "table") {
    if (isNonRegistrySource(value)) return undefined;
    const version = lookup(value, "version");
    return poetryRequirement(name, version?.kind === "string" ? version.value : undefined);
  }
  if (value.kind === "array") {
    // Multiple constraints, one per Python version or platform. Too many ranges to report one.
    const tables = value.items.filter((item): item is TomlTable => item.kind === "table");
    if (tables.length > 0 && tables.every(isNonRegistrySource)) return undefined;
    return { name, extras: [] };
  }
  return undefined;
}

function poetryRequirement(name: string, constraint: string | undefined): Pep508Requirement {
  const requirement: Pep508Requirement = { name, extras: [] };
  const range = constraint?.trim();
  if (range === undefined || range === "") return requirement;
  requirement.range = range;
  const exactVersion = poetryExactVersion(range);
  if (exactVersion !== undefined) requirement.exactVersion = exactVersion;
  return requirement;
}

function isNonRegistrySource(table: TomlTable): boolean {
  return POETRY_NON_REGISTRY_KEYS.some((key) => table.entries.has(key));
}

function isUvNonRegistrySource(node: TomlNode): boolean {
  const tables =
    node.kind === "table"
      ? [node]
      : node.kind === "array"
        ? node.items.filter((item): item is TomlTable => item.kind === "table")
        : [];
  // A list of sources (one per platform) only counts if none of them is the registry.
  return (
    tables.length > 0 &&
    tables.every((table) => UV_NON_REGISTRY_KEYS.some((key) => table.entries.has(key)))
  );
}

function lookup(node: TomlNode | undefined, ...path: string[]): TomlNode | undefined {
  let current = node;
  for (const segment of path) {
    if (current?.kind !== "table") return undefined;
    current = current.entries.get(segment);
  }
  return current;
}

function tableEntries(node: TomlNode | undefined): Array<[string, TomlNode]> {
  return node?.kind === "table" ? [...node.entries] : [];
}

function stringItems(node: TomlNode | undefined): Array<{ value: string; line: number }> {
  if (node?.kind !== "array") return [];
  return node.items.flatMap((item) =>
    item.kind === "string" ? [{ value: item.value, line: item.line }] : [],
  );
}

class TomlSyntaxError extends Error {}

/** Reads TOML into a tree of tables. Statements it cannot parse are dropped. */
function readToml(text: string): TomlTable {
  const root: TomlTable = { kind: "table", entries: new Map(), line: 1 };
  const reader = new Reader(text.replace(/^\uFEFF/, ""));
  let current = root;

  while (true) {
    reader.skipBlank();
    if (reader.done) break;
    const line = reader.line;
    const isHeader = reader.peek() === "[";
    try {
      if (reader.startsWith("[[")) {
        reader.advance(2);
        readKey(reader);
        reader.skipSpaces();
        reader.expect("]]");
        // Arrays of tables ([[tool.poetry.source]]) never hold dependencies; park their keys.
        current = { kind: "table", entries: new Map(), line };
      } else if (reader.peek() === "[") {
        reader.advance();
        const path = readKey(reader);
        reader.skipSpaces();
        reader.expect("]");
        current = ensureTable(root, path, line);
      } else {
        const path = readKey(reader);
        reader.skipSpaces();
        reader.expect("=");
        reader.skipSpaces();
        assign(current, path, readValue(reader));
      }
    } catch (error) {
      if (!(error instanceof TomlSyntaxError)) throw error;
      // Keys under a header we could not read must not land in the previous table.
      if (isHeader) current = { kind: "table", entries: new Map(), line };
    }
    reader.skipLine();
  }
  return root;
}

function ensureTable(root: TomlTable, path: readonly string[], line: number): TomlTable {
  let table = root;
  for (const segment of path) {
    const existing = table.entries.get(segment);
    if (existing === undefined) {
      const created: TomlTable = { kind: "table", entries: new Map(), line };
      table.entries.set(segment, created);
      table = created;
    } else if (existing.kind === "table") {
      table = existing;
    } else {
      throw new TomlSyntaxError(`${segment} is not a table`);
    }
  }
  return table;
}

function assign(table: TomlTable, path: readonly string[], value: TomlNode): void {
  const last = path.at(-1);
  if (last === undefined) throw new TomlSyntaxError("empty key");
  ensureTable(table, path.slice(0, -1), value.line).entries.set(last, value);
}

function readKey(reader: Reader): string[] {
  const segments: string[] = [];
  while (true) {
    reader.skipSpaces();
    const char = reader.peek();
    if (char === '"') segments.push(readBasicString(reader));
    else if (char === "'") segments.push(readLiteralString(reader));
    else segments.push(reader.takeWhile(/[A-Za-z0-9_-]/));
    if (segments.at(-1) === "" && char !== '"' && char !== "'") {
      throw new TomlSyntaxError("expected a key");
    }
    reader.skipSpaces();
    if (reader.peek() !== ".") return segments;
    reader.advance();
  }
}

function readValue(reader: Reader): TomlNode {
  const line = reader.line;
  if (reader.startsWith('"""')) return { kind: "string", value: readMultilineBasic(reader), line };
  if (reader.startsWith("'''")) {
    return { kind: "string", value: readMultilineLiteral(reader), line };
  }
  const char = reader.peek();
  if (char === '"') return { kind: "string", value: readBasicString(reader), line };
  if (char === "'") return { kind: "string", value: readLiteralString(reader), line };
  if (char === "[") return readArray(reader);
  if (char === "{") return readInlineTable(reader);
  // Numbers, booleans and dates: nothing carded needs, so step over them.
  const scalar = reader.takeWhile(/[^,\]}#\r\n]/).trim();
  if (scalar === "") throw new TomlSyntaxError("expected a value");
  return { kind: "other", line };
}

function readArray(reader: Reader): TomlNode {
  const line = reader.line;
  const items: TomlNode[] = [];
  reader.expect("[");
  while (true) {
    reader.skipBlank();
    if (reader.peek() === "]") break;
    if (reader.done) throw new TomlSyntaxError("unclosed array");
    items.push(readValue(reader));
    reader.skipBlank();
    if (reader.peek() === ",") reader.advance();
    else if (reader.peek() !== "]") throw new TomlSyntaxError("expected , or ]");
  }
  reader.advance();
  return { kind: "array", items, line };
}

function readInlineTable(reader: Reader): TomlNode {
  const table: TomlTable = { kind: "table", entries: new Map(), line: reader.line };
  reader.expect("{");
  while (true) {
    reader.skipBlank();
    if (reader.peek() === "}") break;
    if (reader.done) throw new TomlSyntaxError("unclosed inline table");
    const path = readKey(reader);
    reader.skipSpaces();
    reader.expect("=");
    reader.skipSpaces();
    assign(table, path, readValue(reader));
    reader.skipBlank();
    if (reader.peek() === ",") reader.advance();
    else if (reader.peek() !== "}") throw new TomlSyntaxError("expected , or }");
  }
  reader.advance();
  return table;
}

function readBasicString(reader: Reader): string {
  reader.expect('"');
  let value = "";
  while (true) {
    const char = reader.peek();
    if (char === "" || char === "\n") throw new TomlSyntaxError("unclosed string");
    if (char === '"') break;
    if (char === "\\") value += readEscape(reader);
    else {
      value += char;
      reader.advance();
    }
  }
  reader.advance();
  return value;
}

function readLiteralString(reader: Reader): string {
  reader.expect("'");
  const value = reader.takeWhile(/[^'\n]/);
  reader.expect("'");
  return value;
}

function readMultilineBasic(reader: Reader): string {
  reader.expect('"""');
  reader.skipNewline();
  let value = "";
  while (true) {
    if (reader.done) throw new TomlSyntaxError("unclosed string");
    if (reader.startsWith('"""')) return value + reader.closeMultiline('"');
    if (reader.peek() === "\\") {
      if (reader.atLineEndingBackslash()) {
        reader.advance();
        reader.skipBlank();
      } else {
        value += readEscape(reader);
      }
      continue;
    }
    value += reader.peek();
    reader.advance();
  }
}

function readMultilineLiteral(reader: Reader): string {
  reader.expect("'''");
  reader.skipNewline();
  let value = "";
  while (true) {
    if (reader.done) throw new TomlSyntaxError("unclosed string");
    if (reader.startsWith("'''")) return value + reader.closeMultiline("'");
    value += reader.peek();
    reader.advance();
  }
}

const ESCAPES: Readonly<Record<string, string>> = {
  b: "\b",
  t: "\t",
  n: "\n",
  f: "\f",
  r: "\r",
  e: "\u001b",
  '"': '"',
  "\\": "\\",
};

function readEscape(reader: Reader): string {
  reader.expect("\\");
  const code = reader.peek();
  reader.advance();
  const simple = ESCAPES[code];
  if (simple !== undefined) return simple;
  const digits = code === "u" ? 4 : code === "U" ? 8 : code === "x" ? 2 : 0;
  if (digits === 0) return code;
  const hex = reader.takeWhile(/[0-9A-Fa-f]/, digits);
  const point = Number.parseInt(hex, 16);
  return hex.length === digits && point <= 0x10ffff ? String.fromCodePoint(point) : "";
}

const LINE_ENDING_BACKSLASH = /[ \t]*\r?\n/y;

/** A cursor over the source text that keeps the line number in step. */
class Reader {
  private position = 0;
  line = 1;

  constructor(private readonly text: string) {}

  get done(): boolean {
    return this.position >= this.text.length;
  }

  peek(): string {
    return this.text[this.position] ?? "";
  }

  startsWith(token: string): boolean {
    return this.text.startsWith(token, this.position);
  }

  advance(count = 1): void {
    for (let step = 0; step < count && !this.done; step++) {
      if (this.text[this.position] === "\n") this.line++;
      this.position++;
    }
  }

  expect(token: string): void {
    if (!this.startsWith(token)) throw new TomlSyntaxError(`expected ${token}`);
    this.advance(token.length);
  }

  takeWhile(pattern: RegExp, limit = Number.POSITIVE_INFINITY): string {
    let taken = "";
    while (taken.length < limit && !this.done && pattern.test(this.peek())) {
      taken += this.peek();
      this.advance();
    }
    return taken;
  }

  skipSpaces(): void {
    this.takeWhile(/[ \t]/);
  }

  /** Skips spaces, newlines and comments. */
  skipBlank(): void {
    while (!this.done) {
      const char = this.peek();
      if (char === " " || char === "\t" || char === "\r" || char === "\n") this.advance();
      else if (char === "#") this.takeWhile(/[^\n]/);
      else return;
    }
  }

  skipLine(): void {
    this.takeWhile(/[^\n]/);
    this.advance();
  }

  skipNewline(): void {
    if (this.startsWith("\r\n")) this.advance(2);
    else if (this.peek() === "\n") this.advance();
  }

  /** A `\` followed only by spaces up to the end of the line trims the line break in `"""`. */
  atLineEndingBackslash(): boolean {
    LINE_ENDING_BACKSLASH.lastIndex = this.position + 1;
    return LINE_ENDING_BACKSLASH.test(this.text);
  }

  /** Consumes a closing delimiter; TOML lets up to two extra quotes sit right before it. */
  closeMultiline(quote: string): string {
    let run = 0;
    while (this.text[this.position + run] === quote) run++;
    const extra = Math.min(run - 3, 2);
    this.advance(3 + extra);
    return quote.repeat(extra);
  }
}
