import { parseArgs } from "node:util";
import { DEFAULT_CONFIG, isFailOn, loadConfig, mergeConfig } from "../core/config.js";
import type { CardedConfig, Ecosystem } from "../core/types.js";
import { VERSION } from "../version.js";
import { check } from "./commands/check.js";
import { guard } from "./commands/guard.js";
import { hook } from "./commands/hook.js";
import { scan } from "./commands/scan.js";
import { type CliIO, createContext, FORMATS, type Format } from "./context.js";
import { EXIT_ERROR, EXIT_OK, UsageError } from "./exit.js";
import { HELP } from "./help.js";

const COMMANDS = new Set(["scan", "check", "guard", "hook", "help"]);

const OPTIONS = {
  format: { type: "string" },
  json: { type: "boolean" },
  "fail-on": { type: "string" },
  "min-age": { type: "string" },
  "min-downloads": { type: "string" },
  ignore: { type: "string", multiple: true },
  concurrency: { type: "string" },
  timeout: { type: "string" },
  "markdown-file": { type: "string" },
  recursive: { type: "boolean", short: "r" },
  npm: { type: "boolean" },
  pypi: { type: "boolean" },
  all: { type: "boolean", short: "a" },
  quiet: { type: "boolean", short: "q" },
  "no-color": { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

/** Runs the CLI and resolves with the exit code. Never calls process.exit itself. */
export async function run(argv: string[], io: CliIO): Promise<number> {
  try {
    return await dispatch(argv, io);
  } catch (error) {
    io.stderr.write(`carded: ${error instanceof Error ? error.message : String(error)}\n`);
    // A hook must never block the agent because carded itself broke: exit 2 means "deny"
    // to Claude Code, so even a bad flag or a broken config file fails open.
    return commandIndex(argv, "hook") !== -1 ? EXIT_OK : EXIT_ERROR;
  }
}

async function dispatch(argv: string[], io: CliIO): Promise<number> {
  // `guard` passes everything after it to the package manager untouched, flags included,
  // so only what comes before it is ours to parse.
  const guardAt = commandIndex(argv, "guard");
  const ownArgs = guardAt === -1 ? argv : argv.slice(0, guardAt + 1);
  const guarded = guardAt === -1 ? [] : argv.slice(guardAt + 1);

  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({ args: ownArgs, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(`${(error as Error).message}\nRun carded --help to see what's available.`);
  }
  const { values, positionals } = parsed;

  if (values.version) {
    io.stdout.write(`${VERSION}\n`);
    return EXIT_OK;
  }

  const first = positionals[0];
  const command = first && COMMANDS.has(first) ? first : "scan";
  const args = first && COMMANDS.has(first) ? positionals.slice(1) : positionals;

  if (values.help || command === "help") {
    io.stdout.write(HELP);
    return EXIT_OK;
  }

  const format = resolveFormat(values.format, values.json);
  // The hook loads config from the folder Claude is working in, which it reads from the event.
  const { config: fileConfig } =
    command === "hook" ? { config: DEFAULT_CONFIG } : await loadConfig(io.cwd);
  const config = mergeConfig(fileConfig, flagConfig(values));
  const ctx = createContext(io, config, {
    format,
    noColor: values["no-color"] === true,
    quiet: values.quiet === true,
    recursive: values.recursive === true,
    all: values.all === true,
    markdownFile: values["markdown-file"],
  });

  switch (command) {
    case "check":
      return check(ctx, args, ecosystemFrom(values));
    case "guard":
      return guard(ctx, guarded);
    case "hook":
      return hook(ctx, args[0]);
    default:
      return scan(ctx, args);
  }
}

const VALUE_FLAGS = new Set(
  Object.entries(OPTIONS).flatMap(([name, option]) =>
    option.type === "string"
      ? [`--${name}`, ...("short" in option ? [`-${option.short}`] : [])]
      : [],
  ),
);

/**
 * Index of `command` when it is the command word, not a flag's value or a later argument.
 * `carded --ignore guard check guard` has no guard command; `carded -q guard npm i x` does.
 */
export function commandIndex(argv: readonly string[], command: string): number {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--") return -1;
    if (arg.startsWith("-")) {
      if (VALUE_FLAGS.has(arg)) i++;
      continue;
    }
    return arg === command ? i : -1;
  }
  return -1;
}

function resolveFormat(format: string | undefined, json: boolean | undefined): Format {
  if (json) return "json";
  if (format === undefined) return "pretty";
  if ((FORMATS as readonly string[]).includes(format)) return format as Format;
  throw new UsageError(`--format must be one of: ${FORMATS.join(", ")}`);
}

function ecosystemFrom(values: { npm?: boolean; pypi?: boolean }): Ecosystem {
  if (values.npm && values.pypi) throw new UsageError("Pick one of --npm or --pypi, not both");
  return values.pypi ? "pypi" : "npm";
}

function flagConfig(values: {
  "fail-on"?: string;
  "min-age"?: string;
  "min-downloads"?: string;
  ignore?: string[];
  concurrency?: string;
  timeout?: string;
}): Partial<CardedConfig> {
  const out: Partial<CardedConfig> = {};
  const failOn = values["fail-on"];
  if (failOn !== undefined) {
    if (!isFailOn(failOn)) throw new UsageError("--fail-on must be one of: block, warn, never");
    out.failOn = failOn;
  }
  if (values["min-age"] !== undefined) out.minAgeDays = toNumber("--min-age", values["min-age"]);
  if (values["min-downloads"] !== undefined) {
    out.minWeeklyDownloads = toNumber("--min-downloads", values["min-downloads"]);
  }
  if (values.concurrency !== undefined) {
    out.concurrency = Math.max(1, toNumber("--concurrency", values.concurrency));
  }
  if (values.timeout !== undefined) {
    out.timeoutMs = toNumber("--timeout", values.timeout);
    if (out.timeoutMs < 1) throw new UsageError("--timeout needs at least 1 (milliseconds)");
  }
  if (values.ignore) out.ignore = values.ignore;
  return out;
}

function toNumber(flag: string, value: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new UsageError(`${flag} needs a number, got "${value}"`);
  return n;
}
