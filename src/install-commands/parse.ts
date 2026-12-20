import type { PackageSpec } from "../core/types.js";
import { type NpmSpecifier, parseNpmSpecifier, toNpmSpec } from "../manifests/package-json.js";
import { poetryExactVersion } from "../manifests/pyproject.js";
import { parsePep508, toPypiSpec } from "../manifests/requirements.js";

/*
 * Pulls the packages out of a shell command like `cd app && npm i -D zod`. Only words that
 * actually run a package manager count, so `echo "npm install foo"` finds nothing. Anything
 * that installs from a manifest, lockfile, path, URL or git repo is left alone.
 */

const SOURCE_FILE = "<command>";

// Each `sh -c`, `eval` or `env -S` re-reads a string as a command. Real commands nest a
// level or two; the cap only stops a crafted input from recursing forever.
const MAX_DEPTH = 8;

/**
 * Returns every registry package a shell command would install or download and run.
 * Handles npm, npx, pnpm, yarn, bun, corepack, pip, `python -m pip`, uv, uvx, pipx and
 * poetry, including when they run inside `sh -c "..."`, `$(...)` or backticks.
 */
export function parseInstallCommand(command: string): PackageSpec[] {
  const specs: PackageSpec[] = [];
  const seen = new Set<string>();
  for (const spec of specsForLine(command, 0)) {
    const key = `${spec.ecosystem}:${spec.name.toLowerCase()}@${spec.range ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    specs.push(spec);
  }
  return specs;
}

function specsForLine(command: string, depth: number): PackageSpec[] {
  if (depth > MAX_DEPTH) return [];
  return splitShellCommands(command).flatMap((words) => specsForCommand(words, depth));
}

/**
 * Splits a shell command line into simple commands (on `&&`, `||`, `;`, `|`, `&` and
 * newlines) and each command into words, the way a POSIX shell would: quotes are removed,
 * backslash escapes apply, comments and redirections are dropped. Command substitutions,
 * `$(...)` or backticks, come back as commands of their own, even inside double quotes,
 * because the shell runs them before the outer command.
 */
export function splitShellCommands(input: string): string[][] {
  const commands: string[][] = [];
  const substitutions: string[] = [];
  let words: string[] = [];
  let word = "";
  let inWord = false;
  let redirectPending = false;

  const endWord = (): void => {
    if (inWord) {
      if (redirectPending) redirectPending = false;
      else words.push(word);
    }
    word = "";
    inWord = false;
  };
  const endCommand = (): void => {
    endWord();
    redirectPending = false;
    if (words.length > 0) commands.push(words);
    words = [];
  };

  for (let index = 0; index < input.length; index++) {
    const char = input[index] ?? "";
    const next = input[index + 1];

    if (char === "\\") {
      if (next === undefined) break;
      index++;
      if (next === "\n") continue;
      word += next;
      inWord = true;
    } else if (char === "'") {
      const end = input.indexOf("'", index + 1);
      word += input.slice(index + 1, end === -1 ? undefined : end);
      inWord = true;
      index = end === -1 ? input.length : end;
    } else if (char === '"') {
      const { value, end, nested } = readDoubleQuoted(input, index);
      word += value;
      inWord = true;
      index = end;
      substitutions.push(...nested);
    } else if (char === " " || char === "\t" || char === "\r") {
      endWord();
    } else if (char === "\n" || char === ";" || char === "(" || char === ")" || char === "`") {
      // `$(cmd)` and `` `cmd` `` both end up here, so the inner command is read on its own.
      endCommand();
    } else if (char === "&" && next === ">") {
      endWord();
      index += input[index + 2] === ">" ? 2 : 1;
      redirectPending = true;
    } else if (char === "&" || char === "|") {
      if (next === char || (char === "|" && next === "&")) index++;
      endCommand();
    } else if (char === ">" || char === "<") {
      // `2>` names a file descriptor, not an argument.
      if (inWord && /^\d+$/.test(word)) {
        word = "";
        inWord = false;
      } else {
        endWord();
      }
      while (/[<>&|]/.test(input[index + 1] ?? "")) index++;
      redirectPending = true;
    } else if (char === "#" && !inWord) {
      const newline = input.indexOf("\n", index);
      index = newline === -1 ? input.length : newline - 1;
    } else {
      word += char;
      inWord = true;
    }
  }
  endCommand();
  for (const inner of substitutions) commands.push(...splitShellCommands(inner));
  return commands;
}

function readDoubleQuoted(
  input: string,
  start: number,
): { value: string; end: number; nested: string[] } {
  let value = "";
  const nested: string[] = [];
  let index = start + 1;
  while (index < input.length && input[index] !== '"') {
    const char = input[index] ?? "";
    const next = input[index + 1] ?? "";
    if (char === "\\" && '"\\$`\n'.includes(next) && next !== "") {
      if (next !== "\n") value += next;
      index += 2;
    } else if ((char === "$" && next === "(") || char === "`") {
      const backtick = char === "`";
      const end = backtick ? closingBacktick(input, index) : closingParen(input, index + 1);
      nested.push(input.slice(index + (backtick ? 1 : 2), end));
      value += input.slice(index, end + 1);
      index = end + 1;
    } else {
      value += char;
      index++;
    }
  }
  return { value, end: index, nested };
}

/** Index of the `)` that closes the `(` at `open`, or the end of the input. */
function closingParen(input: string, open: number): number {
  let depth = 0;
  for (let index = open; index < input.length; index++) {
    const char = input[index];
    if (char === "\\") index++;
    else if (char === "(") depth++;
    else if (char === ")" && --depth === 0) return index;
  }
  return input.length;
}

/** Index of the backtick that closes the one at `open`, or the end of the input. */
function closingBacktick(input: string, open: number): number {
  for (let index = open + 1; index < input.length; index++) {
    const char = input[index];
    if (char === "\\") index++;
    else if (char === "`") return index;
  }
  return input.length;
}

// ---------------------------------------------------------------------------------------------
// Command dispatch

type Handler = (args: readonly string[]) => PackageSpec[];

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

interface Prefix {
  /** Flags that take the next word as their value, so the value is not taken for the program. */
  valueFlags?: ReadonlySet<string>;
  /** Positionals to skip before the program, like the duration in `timeout 60 npm i x`. */
  skip?: number;
}

const NO_FLAGS: Prefix = {};
const SUDO: Prefix = {
  valueFlags: new Set(["-u", "-g", "-C", "-D", "-h", "-p", "-R", "-T", "-U", "-r", "-t"]),
};
// Words that run the rest of the line as a command: `sudo npm i x`, `xargs pip install`.
const PREFIX_COMMANDS: ReadonlyMap<string, Prefix> = new Map([
  ["sudo", SUDO],
  ["doas", SUDO],
  ["env", { valueFlags: new Set(["-u", "--unset", "-C", "--chdir"]) }],
  [
    "xargs",
    {
      valueFlags: new Set([
        ...["-I", "-n", "-P", "-L", "-s", "-d", "-E", "-a"],
        ...["--max-args", "--max-procs", "--max-lines", "--max-chars", "--delimiter"],
        ...["--arg-file", "--eof", "--process-slot-var"],
      ]),
    },
  ],
  ["nice", { valueFlags: new Set(["-n", "--adjustment"]) }],
  ["timeout", { valueFlags: new Set(["-s", "--signal", "-k", "--kill-after"]), skip: 1 }],
  ["time", { valueFlags: new Set(["-f", "--format", "-o", "--output"]) }],
  ["exec", { valueFlags: new Set(["-a"]) }],
  ["command", NO_FLAGS],
  ["nohup", NO_FLAGS],
  ["!", NO_FLAGS],
  ["{", NO_FLAGS],
  ["then", NO_FLAGS],
  ["do", NO_FLAGS],
]);
// Shells that run a string with `-c`: `sh -c "npm i x"`, `bash -lc '...'`.
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash"]);
const SHELL_VALUE_FLAGS = new Set(["-o", "+o", "-O", "+O", "--rcfile", "--init-file"]);
// Package managers corepack can run: `corepack pnpm add x`, `corepack yarn@4 add y`.
const COREPACK_TOOLS = new Set(["npm", "npx", "pnpm", "pnpx", "yarn", "yarnpkg"]);

const runNpmPackage: Handler = (args) => packageRunner(args, NPM_RUNNER_FLAGS);

const HANDLERS: ReadonlyMap<string, Handler> = new Map([
  ["npm", npmCommand],
  ["npx", runNpmPackage],
  ["pnpm", pnpmCommand],
  ["pnpx", runNpmPackage],
  ["yarn", yarnCommand],
  ["yarnpkg", yarnCommand],
  ["bun", bunCommand],
  ["bunx", runNpmPackage],
  ["uv", uvCommand],
  ["uvx", uvxCommand],
  ["pipx", pipxCommand],
  ["poetry", poetryCommand],
]);

function specsForCommand(words: readonly string[], depth: number): PackageSpec[] {
  const argv = stripPrefixes(words);
  const head = argv[0];
  if (head === undefined) return [];
  const program = programName(head);
  const args = argv.slice(1);

  if (/^pip(?:\d+(?:\.\d+)*)?$/.test(program)) return pipCommand(args);
  if (/^python(?:\d+(?:\.\d+)*)?$/.test(program) || program === "py") return pythonModule(args);
  if (SHELLS.has(program)) return shellCommand(args, depth);
  // `eval` glues its arguments back together and runs them as a new command line.
  if (program === "eval") return specsForLine(args.join(" "), depth + 1);
  if (program === "corepack") {
    const tool = (args[0] ?? "").replace(/@.*$/, "");
    return COREPACK_TOOLS.has(tool) ? specsForCommand([tool, ...args.slice(1)], depth) : [];
  }
  const handler = HANDLERS.get(program);
  return handler ? handler(args) : [];
}

/**
 * `sh -c "npm i x"` runs its string as a new command line. Without `-c` the first word is a
 * script file, which carded cannot see into.
 */
function shellCommand(args: readonly string[], depth: number): PackageSpec[] {
  let runsString = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (SHELL_VALUE_FLAGS.has(arg)) {
      index++;
    } else if (arg === "--") {
      const script = args[index + 1];
      return runsString && script !== undefined ? specsForLine(script, depth + 1) : [];
    } else if (/^[-+][A-Za-z]+$/.test(arg)) {
      if (arg.startsWith("-") && arg.includes("c")) runsString = true;
    } else if (!arg.startsWith("--")) {
      return runsString ? specsForLine(arg, depth + 1) : [];
    }
  }
  return [];
}

/** Drops what runs before the real program: `FOO=1`, `sudo -E`, `env`, `time`, and so on. */
function stripPrefixes(words: readonly string[]): readonly string[] {
  let rest = words;
  let index = 0;
  scan: while (index < rest.length) {
    const word = rest[index] ?? "";
    if (ENV_ASSIGNMENT.test(word)) {
      index++;
      continue;
    }
    const name = programName(word);
    const prefix = PREFIX_COMMANDS.get(name);
    if (!prefix) break;
    index++;
    while (rest[index]?.startsWith("-")) {
      const flag = rest[index] ?? "";
      const split = name === "env" ? splitString(flag, rest[index + 1]) : undefined;
      if (split) {
        // `env -S "npm i x"` splits its string into words, the same way a shebang line does.
        rest = [...splitShellCommands(split.value).flat(), ...rest.slice(index + split.used)];
        index = 0;
        continue scan;
      }
      index += prefix.valueFlags?.has(flag) ? 2 : 1;
    }
    index += prefix.skip ?? 0;
  }
  return rest.slice(index);
}

/** Reads `env -S str`, `env -Sstr` and `env --split-string=str`. */
function splitString(
  flag: string,
  next: string | undefined,
): { value: string; used: number } | undefined {
  if (flag === "-S" || flag === "--split-string") {
    return next === undefined ? undefined : { value: next, used: 2 };
  }
  if (flag.startsWith("--split-string=")) {
    return { value: flag.slice("--split-string=".length), used: 1 };
  }
  if (flag.startsWith("-S")) return { value: flag.slice(2), used: 1 };
  return undefined;
}

/** `/usr/local/bin/npm.cmd` -> `npm`. */
function programName(word: string): string {
  const base = word.slice(Math.max(word.lastIndexOf("/"), word.lastIndexOf("\\")) + 1);
  return base.replace(/\.(?:exe|cmd|bat|ps1)$/i, "").toLowerCase();
}

// ---------------------------------------------------------------------------------------------
// Argument parsing

type Arg =
  | { kind: "option"; name: string; value?: string }
  | { kind: "positional"; value: string; index: number };

interface ArgOptions {
  /** Stop at the first positional: everything after it belongs to the program being run. */
  stopAtPositional?: boolean;
}

/**
 * Splits arguments into options and positionals. `valueFlags` lists the flags that take the
 * next word as their value, so `-r requirements.txt` is never mistaken for a package.
 */
function parseArgs(
  args: readonly string[],
  valueFlags: ReadonlySet<string>,
  options: ArgOptions = {},
): Arg[] {
  const parsed: Arg[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "--") {
      for (let rest = index + 1; rest < args.length; rest++) {
        parsed.push({ kind: "positional", value: args[rest] ?? "", index: rest });
        if (options.stopAtPositional) break;
      }
      break;
    }
    if (arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      if (equals !== -1) {
        parsed.push({ kind: "option", name: arg.slice(0, equals), value: arg.slice(equals + 1) });
      } else if (valueFlags.has(arg)) {
        parsed.push(option(arg, args[index + 1]));
        index++;
      } else {
        parsed.push({ kind: "option", name: arg });
      }
      continue;
    }
    if (arg.startsWith("-") && arg.length > 1) {
      // Short flags can be bundled (`-gD`); the first one that takes a value ends the bundle.
      for (let letter = 1; letter < arg.length; letter++) {
        const flag = `-${arg[letter]}`;
        if (!valueFlags.has(flag)) {
          parsed.push({ kind: "option", name: flag });
          continue;
        }
        const attached = arg.slice(letter + 1);
        if (attached !== "") {
          parsed.push(option(flag, attached));
        } else {
          parsed.push(option(flag, args[index + 1]));
          index++;
        }
        break;
      }
      continue;
    }
    parsed.push({ kind: "positional", value: arg, index });
    if (options.stopAtPositional) break;
  }
  return parsed;
}

function option(name: string, value: string | undefined): Arg {
  return value === undefined ? { kind: "option", name } : { kind: "option", name, value };
}

function positionals(parsed: readonly Arg[]): Array<Extract<Arg, { kind: "positional" }>> {
  return parsed.filter((arg): arg is Extract<Arg, { kind: "positional" }> => {
    return arg.kind === "positional";
  });
}

function optionValues(parsed: readonly Arg[], names: ReadonlySet<string>): string[] {
  return parsed.flatMap((arg) =>
    arg.kind === "option" && names.has(arg.name) && arg.value !== undefined ? [arg.value] : [],
  );
}

/** Finds the subcommand and returns it with the raw words that follow it. */
function subcommand(
  args: readonly string[],
  valueFlags: ReadonlySet<string>,
): { name: string; rest: readonly string[] } | undefined {
  const first = positionals(parseArgs(args, valueFlags, { stopAtPositional: true }))[0];
  return first && { name: first.value, rest: args.slice(first.index + 1) };
}

// ---------------------------------------------------------------------------------------------
// npm, pnpm, yarn, bun and their runners

const NPM_INSTALL = new Set([
  "install",
  "i",
  "in",
  "ins",
  "inst",
  "insta",
  "instal",
  "isnt",
  "isnta",
  "isntal",
  "isntall",
  "add",
]);
// `npm install-test x` installs x first, then runs the tests.
const NPM_INSTALL_TEST = new Set(["install-test", "it"]);
const NPM_VALUE_FLAGS = new Set([
  "--registry",
  "--prefix",
  "-C",
  "--tag",
  "--cache",
  "--userconfig",
  "--globalconfig",
  "--workspace",
  "-w",
  "--omit",
  "--include",
  "--install-strategy",
  "--loglevel",
  "--before",
  "--otp",
  "--scope",
  "--location",
]);
const NPM_RUNNER_FLAGS = new Set(["--package", "-p", "--call", "-c", "--registry", "--cache"]);
const PACKAGE_FLAGS = new Set(["--package", "-p"]);
const CALL_FLAGS = new Set(["--call", "-c"]);
const PNPM_VALUE_FLAGS = new Set([
  "--filter",
  "-F",
  "--dir",
  "-C",
  "--registry",
  "--store-dir",
  "--virtual-store-dir",
  "--modules-dir",
  "--reporter",
  "--loglevel",
  "--package",
]);
const YARN_VALUE_FLAGS = new Set([
  "--cwd",
  "--registry",
  "--network-timeout",
  "--modules-folder",
  "--cache-folder",
  "--mutex",
  "--package",
  "-p",
]);
const BUN_VALUE_FLAGS = new Set([
  "--cwd",
  "--registry",
  "--backend",
  "--cache-dir",
  "--config",
  "-c",
  "--cpu",
  "--os",
  "--filter",
]);

function npmCommand(args: readonly string[]): PackageSpec[] {
  const sub = subcommand(args, NPM_VALUE_FLAGS);
  if (!sub) return [];
  if (NPM_INSTALL.has(sub.name) || NPM_INSTALL_TEST.has(sub.name)) {
    return npmPackages(sub.rest, NPM_VALUE_FLAGS);
  }
  if (sub.name === "exec" || sub.name === "x") return packageRunner(sub.rest, NPM_RUNNER_FLAGS);
  if (sub.name === "init" || sub.name === "create" || sub.name === "innit") {
    return initializer(sub.rest, NPM_VALUE_FLAGS);
  }
  return [];
}

function pnpmCommand(args: readonly string[]): PackageSpec[] {
  const sub = subcommand(args, PNPM_VALUE_FLAGS);
  if (!sub) return [];
  if (sub.name === "add" || sub.name === "install" || sub.name === "i") {
    return npmPackages(sub.rest, PNPM_VALUE_FLAGS);
  }
  if (sub.name === "dlx") return packageRunner(sub.rest, NPM_RUNNER_FLAGS);
  if (sub.name === "create") return initializer(sub.rest, PNPM_VALUE_FLAGS);
  return [];
}

function yarnCommand(args: readonly string[]): PackageSpec[] {
  const sub = subcommand(args, YARN_VALUE_FLAGS);
  if (!sub) return [];
  if (sub.name === "add") return npmPackages(sub.rest, YARN_VALUE_FLAGS);
  if (sub.name === "global") {
    const inner = subcommand(sub.rest, YARN_VALUE_FLAGS);
    return inner?.name === "add" ? npmPackages(inner.rest, YARN_VALUE_FLAGS) : [];
  }
  if (sub.name === "dlx") return packageRunner(sub.rest, NPM_RUNNER_FLAGS);
  if (sub.name === "create") return initializer(sub.rest, YARN_VALUE_FLAGS);
  return [];
}

function bunCommand(args: readonly string[]): PackageSpec[] {
  const sub = subcommand(args, BUN_VALUE_FLAGS);
  if (!sub) return [];
  if (["add", "a", "install", "i"].includes(sub.name)) {
    return npmPackages(sub.rest, BUN_VALUE_FLAGS);
  }
  if (sub.name === "x") return packageRunner(sub.rest, NPM_RUNNER_FLAGS);
  if (sub.name === "create" || sub.name === "c") return initializer(sub.rest, BUN_VALUE_FLAGS);
  return [];
}

function npmPackages(args: readonly string[], valueFlags: ReadonlySet<string>): PackageSpec[] {
  return positionals(parseArgs(args, valueFlags)).flatMap((arg) => npmSpec(arg.value));
}

/**
 * `npx`, `pnpm dlx`, `yarn dlx`, `bunx` and `npm exec` download a package and run it. The
 * package is the first positional, unless `--package` names it explicitly.
 */
function packageRunner(args: readonly string[], valueFlags: ReadonlySet<string>): PackageSpec[] {
  const parsed = parseArgs(args, valueFlags, { stopAtPositional: true });
  const named = optionValues(parsed, PACKAGE_FLAGS);
  if (named.length > 0) return named.flatMap(npmSpec);
  if (optionValues(parsed, CALL_FLAGS).length > 0) return [];
  const first = positionals(parsed)[0];
  return first ? npmSpec(first.value) : [];
}

/**
 * `npm init vite` runs `create-vite`, and `npm init @scope/app` runs `@scope/create-app`.
 * Same rule for `npm create`, `pnpm create`, `yarn create` and `bun create`.
 */
function initializer(args: readonly string[], valueFlags: ReadonlySet<string>): PackageSpec[] {
  const parsed = parseArgs(args, valueFlags, { stopAtPositional: true });
  const first = positionals(parsed)[0];
  if (!first) return [];
  const raw = first.value;
  if (!raw.startsWith("@")) return npmSpec(`create-${raw}`);
  const slash = raw.indexOf("/");
  if (slash !== -1) return npmSpec(`${raw.slice(0, slash)}/create-${raw.slice(slash + 1)}`);
  const at = raw.indexOf("@", 1);
  const scope = at === -1 ? raw : raw.slice(0, at);
  const version = at === -1 ? "" : raw.slice(at);
  return npmSpec(`${scope}/create${version}`);
}

function npmSpec(raw: string): PackageSpec[] {
  const specifier: NpmSpecifier | undefined = parseNpmSpecifier(raw);
  return specifier ? [toNpmSpec(specifier, { file: SOURCE_FILE })] : [];
}

// ---------------------------------------------------------------------------------------------
// pip, python -m pip, uv, uvx, pipx, poetry

const PIP_VALUE_FLAGS = new Set([
  "-r",
  "--requirement",
  "-c",
  "--constraint",
  "-e",
  "--editable",
  "-i",
  "--index-url",
  "--extra-index-url",
  "-f",
  "--find-links",
  "-t",
  "--target",
  "--prefix",
  "--root",
  "--src",
  "--upgrade-strategy",
  "--platform",
  "--python-version",
  "--implementation",
  "--abi",
  "--only-binary",
  "--no-binary",
  "--trusted-host",
  "--proxy",
  "--timeout",
  "--retries",
  "--cache-dir",
  "--log",
  "--progress-bar",
  "-C",
  "--config-settings",
  "--global-option",
  "--report",
  "--exists-action",
  "--root-user-action",
  "--keyring-provider",
  "--cert",
  "--client-cert",
  // uv pip extras
  "--python",
  "-p",
  "--index",
  "--default-index",
  "--overrides",
  "--index-strategy",
  "--resolution",
  "--prerelease",
  "--exclude-newer",
  "--link-mode",
  "--extra",
  "--group",
]);
const UV_VALUE_FLAGS = new Set([
  ...PIP_VALUE_FLAGS,
  "--optional",
  "--package",
  "--requirements",
  "--directory",
  "--project",
  "--tag",
  "--branch",
  "--rev",
  "--marker",
  "-m",
  "--bounds",
  "--from",
  "--with",
  "-w",
  "--with-requirements",
  "--with-editable",
  "--config-file",
]);
const UVX_PACKAGE_FLAGS = new Set(["--from"]);
const UVX_EXTRA_FLAGS = new Set(["--with", "-w"]);
const PIPX_VALUE_FLAGS = new Set([
  "-r",
  "--requirement",
  "--python",
  "--pip-args",
  "--index-url",
  "--suffix",
  "--spec",
  "--editable",
  "-e",
]);
const POETRY_VALUE_FLAGS = new Set([
  "--group",
  "-G",
  "--extras",
  "-E",
  "--source",
  "--python",
  "--platform",
  "--markers",
  "--directory",
  "-C",
  "--project",
  "-P",
]);
const PYTHON_VALUE_FLAGS = new Set(["-W", "-X", "-c"]);

function pipCommand(args: readonly string[]): PackageSpec[] {
  const sub = subcommand(args, PIP_VALUE_FLAGS);
  if (sub?.name !== "install") return [];
  return positionals(parseArgs(sub.rest, PIP_VALUE_FLAGS)).flatMap((arg) => pypiSpec(arg.value));
}

/** `python -m pip install x`, also `python3.12 -I -m pip ...` and `python -mpip ...`. */
function pythonModule(args: readonly string[]): PackageSpec[] {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    let module: string | undefined;
    let rest: readonly string[] = [];
    if (arg === "-m") {
      module = args[index + 1];
      rest = args.slice(index + 2);
    } else if (arg.startsWith("-m")) {
      module = arg.slice(2);
      rest = args.slice(index + 1);
    } else if (PYTHON_VALUE_FLAGS.has(arg)) {
      // `-c` runs inline code, never a module.
      if (arg === "-c") return [];
      index++;
      continue;
    } else if (arg.startsWith("-")) {
      continue;
    } else {
      return [];
    }
    if (module === "pip") return pipCommand(rest);
    if (module === "uv") return uvCommand(rest);
    if (module === "pipx") return pipxCommand(rest);
    if (module === "poetry") return poetryCommand(rest);
    return [];
  }
  return [];
}

function uvCommand(args: readonly string[]): PackageSpec[] {
  const sub = subcommand(args, UV_VALUE_FLAGS);
  if (!sub) return [];
  if (sub.name === "pip") return pipCommand(sub.rest);
  if (sub.name === "add") {
    return positionals(parseArgs(sub.rest, UV_VALUE_FLAGS)).flatMap((arg) => pypiSpec(arg.value));
  }
  if (sub.name === "tool") {
    const inner = subcommand(sub.rest, UV_VALUE_FLAGS);
    if (inner?.name === "install" || inner?.name === "run") return uvxCommand(inner.rest);
  }
  if (sub.name === "run") {
    // The project itself comes from its own manifest; only `--with` adds packages.
    const parsed = parseArgs(sub.rest, UV_VALUE_FLAGS, { stopAtPositional: true });
    return withPackages(parsed).flatMap(atVersionSpec);
  }
  return [];
}

/**
 * Values of `--with` / `-w`. uv takes comma-separated lists, but a comma also sits inside a
 * version range (`foo>=1,<2`), so a piece that starts with an operator stays with the last one.
 */
function withPackages(parsed: readonly Arg[]): string[] {
  const packages: string[] = [];
  for (const value of optionValues(parsed, UVX_EXTRA_FLAGS)) {
    for (const piece of value.split(",")) {
      const last = packages.length - 1;
      if (last >= 0 && /^\s*[<>=!~]/.test(piece)) packages[last] += `,${piece.trim()}`;
      else if (piece.trim() !== "") packages.push(piece.trim());
    }
  }
  return packages;
}

/** `uvx ruff`, `uvx ruff@0.7.2`, `uvx --from httpie http`, `uvx --with rich ...`. */
function uvxCommand(args: readonly string[]): PackageSpec[] {
  const parsed = parseArgs(args, UV_VALUE_FLAGS, { stopAtPositional: true });
  const extras = withPackages(parsed);
  const named = optionValues(parsed, UVX_PACKAGE_FLAGS);
  const main = named.length > 0 ? named : positionals(parsed).map((arg) => arg.value);
  return [...main, ...extras].flatMap(atVersionSpec);
}

function pipxCommand(args: readonly string[]): PackageSpec[] {
  const sub = subcommand(args, PIPX_VALUE_FLAGS);
  if (sub?.name === "install") {
    return positionals(parseArgs(sub.rest, PIPX_VALUE_FLAGS)).flatMap((arg) => pypiSpec(arg.value));
  }
  if (sub?.name === "inject") {
    // `pipx inject <venv> pkg...`: the first positional names an existing venv, not a package.
    return positionals(parseArgs(sub.rest, PIPX_VALUE_FLAGS))
      .slice(1)
      .flatMap((arg) => pypiSpec(arg.value));
  }
  if (sub?.name === "run") {
    const parsed = parseArgs(sub.rest, PIPX_VALUE_FLAGS, { stopAtPositional: true });
    const spec = optionValues(parsed, new Set(["--spec"]));
    const main = spec.length > 0 ? spec : positionals(parsed).map((arg) => arg.value);
    return main.flatMap(pypiSpec);
  }
  return [];
}

function poetryCommand(args: readonly string[]): PackageSpec[] {
  const sub = subcommand(args, POETRY_VALUE_FLAGS);
  if (sub?.name !== "add") return [];
  return positionals(parseArgs(sub.rest, POETRY_VALUE_FLAGS)).flatMap((arg) =>
    atVersionSpec(arg.value),
  );
}

function pypiSpec(raw: string): PackageSpec[] {
  if (isPathOrUrl(raw)) return [];
  const requirement = parsePep508(raw);
  return requirement ? [toPypiSpec(requirement, { file: SOURCE_FILE })] : [];
}

/**
 * Poetry and uv tools also accept a constraint after `@`: `pendulum@^2.0.5`, `ruff@0.7.2`,
 * `django@latest`. A bare version after `@` is an exact pin.
 */
function atVersionSpec(raw: string): PackageSpec[] {
  const at = raw.indexOf("@");
  if (at <= 0 || isPathOrUrl(raw)) return pypiSpec(raw);
  const requirement = parsePep508(raw.slice(0, at));
  const constraint = raw.slice(at + 1).trim();
  if (!requirement || requirement.range !== undefined || constraint === "") return [];
  const spec = toPypiSpec(requirement, { file: SOURCE_FILE });
  spec.range = constraint;
  const exactVersion = poetryExactVersion(constraint);
  if (exactVersion !== undefined) spec.exactVersion = exactVersion;
  return [spec];
}

function isPathOrUrl(raw: string): boolean {
  return /[\\/]/.test(raw) || raw.startsWith(".") || raw.startsWith("~") || raw.includes(":");
}
