import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { InspectOptions } from "../core/inspect.js";
import type { CardedConfig, ScanReport } from "../core/types.js";
import { type Colors, createColors, shouldUseColor } from "../report/colors.js";
import { formatJson } from "../report/json.js";
import { formatMarkdown } from "../report/markdown.js";
import { formatPretty, type PrettyOptions } from "../report/pretty.js";

export interface OutputStream {
  write(chunk: string): unknown;
  isTTY?: boolean;
  columns?: number;
}

/** Everything the CLI touches in the outside world, so tests can swap it out. */
export interface CliIO {
  stdout: OutputStream;
  stderr: OutputStream;
  stdin: AsyncIterable<string | Uint8Array>;
  env: NodeJS.ProcessEnv;
  cwd: string;
  /** Runs a command for `carded guard` and resolves with its exit code. */
  exec?: (argv: string[]) => Promise<number>;
  /** Overrides for registry clients and the clock. Used by tests. */
  inspectOptions?: Omit<InspectOptions, "config">;
}

export type Format = "pretty" | "json" | "markdown";

export const FORMATS: readonly Format[] = ["pretty", "json", "markdown"];

export interface CommandContext {
  io: CliIO;
  config: CardedConfig;
  format: Format;
  colors: Colors;
  quiet: boolean;
  recursive: boolean;
  showPassing: boolean;
  /** Also append the Markdown report to this file, e.g. $GITHUB_STEP_SUMMARY. */
  markdownFile?: string;
}

export function createContext(
  io: CliIO,
  config: CardedConfig,
  flags: {
    format: Format;
    noColor: boolean;
    quiet: boolean;
    recursive: boolean;
    all: boolean;
    markdownFile?: string | undefined;
  },
): CommandContext {
  const color = !flags.noColor && shouldUseColor(io.stdout, io.env);
  return {
    io,
    config,
    format: flags.format,
    colors: createColors(color),
    quiet: flags.quiet,
    recursive: flags.recursive,
    showPassing: flags.all,
    ...(flags.markdownFile ? { markdownFile: flags.markdownFile } : {}),
  };
}

/** Writes a report in the chosen format, plus the Markdown file if one was asked for. */
export async function printReport(
  ctx: CommandContext,
  report: ScanReport,
  pretty: Omit<PrettyOptions, "colors" | "quiet" | "width"> = {},
): Promise<void> {
  if (ctx.markdownFile) {
    await appendFile(resolve(ctx.io.cwd, ctx.markdownFile), formatMarkdown(report), "utf8");
  }
  const { stdout } = ctx.io;
  if (ctx.format === "json") {
    stdout.write(formatJson(report));
  } else if (ctx.format === "markdown") {
    stdout.write(formatMarkdown(report));
  } else {
    stdout.write(
      formatPretty(report, {
        ...pretty,
        showPassing: pretty.showPassing || ctx.showPassing,
        colors: ctx.colors,
        quiet: ctx.quiet,
        width: stdout.columns ?? 100,
      }),
    );
  }
}
