import { loadConfig, mergeConfig } from "../../core/config.js";
import { inspect } from "../../core/inspect.js";
import type { PackageReport, ScanReport } from "../../core/types.js";
import { parseInstallCommand } from "../../install-commands/parse.js";
import type { CommandContext } from "../context.js";
import { EXIT_OK, UsageError } from "../exit.js";

const SUPPORTED = ["claude"] as const;

type Decision = "deny" | "ask";

/**
 * `carded hook claude`: a Claude Code PreToolUse hook. Reads the hook event on stdin and, when the
 * agent is about to install or run a package, denies made-up and risky ones or asks the user first.
 *
 * It fails open: if anything goes wrong it lets the command through and says why on stderr.
 * A security hook that randomly breaks the agent gets uninstalled, which protects nobody.
 */
export async function hook(ctx: CommandContext, target: string | undefined): Promise<number> {
  if (!target || !(SUPPORTED as readonly string[]).includes(target)) {
    throw new UsageError(
      `Unknown hook target "${target ?? ""}". Supported: ${SUPPORTED.join(", ")}`,
    );
  }

  try {
    const event = parseEvent(await readAll(ctx.io.stdin));
    if (!event) return EXIT_OK;

    const specs = parseInstallCommand(event.command);
    if (specs.length === 0) return EXIT_OK;

    // The project's .carded.json lives where the agent is working, not where the hook runs.
    const { config: fileConfig } = await loadConfig(event.cwd ?? ctx.io.cwd);
    const config = mergeConfig(fileConfig, { concurrency: ctx.config.concurrency });
    const report = await inspect(specs, { ...ctx.io.inspectOptions, config });

    const decision = decide(report);
    if (decision) {
      ctx.io.stdout.write(
        `${JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: decision,
            permissionDecisionReason: explain(report, decision),
          },
        })}\n`,
      );
    }
  } catch (error) {
    ctx.io.stderr.write(`carded: skipped the check (${(error as Error).message})\n`);
  }
  return EXIT_OK;
}

interface HookEvent {
  command: string;
  cwd?: string;
}

/** Pulls the shell command out of a PreToolUse event. Anything else is not ours to judge. */
export function parseEvent(text: string): HookEvent | undefined {
  if (text.trim() === "") return undefined;
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== "object" || raw === null) return undefined;
  const event = raw as Record<string, unknown>;
  // Monitor runs shell commands too, and a Bash matcher fires for it.
  if (event.tool_name !== "Bash" && event.tool_name !== "Monitor") return undefined;
  const input = event.tool_input;
  if (typeof input !== "object" || input === null) return undefined;
  const command = (input as Record<string, unknown>).command;
  if (typeof command !== "string") return undefined;
  return typeof event.cwd === "string" ? { command, cwd: event.cwd } : { command };
}

function decide(report: ScanReport): Decision | undefined {
  if (report.summary.block > 0) return "deny";
  if (report.summary.warn > 0) return "ask";
  return undefined;
}

/** The reason is read by the agent, so it says what's wrong and what to do instead. */
function explain(report: ScanReport, decision: Decision): string {
  const flagged = report.packages.filter((p) => p.verdict === "block" || p.verdict === "warn");
  const lines = [
    decision === "deny"
      ? "carded blocked this install. These packages look made up or risky:"
      : "carded wants a human to look at these packages first:",
    ...flagged.map(describe),
  ];
  if (decision === "deny") {
    lines.push(
      "Don't retry with a different spelling unless you know the real package name. " +
        'If the user is sure a package is fine, they can add it to "ignore" in .carded.json.',
    );
  }
  return lines.join("\n");
}

function describe(pkg: PackageReport): string {
  const reasons = pkg.findings
    .filter((f) => f.severity !== "low")
    // Deprecation messages are written by the package author. Keep them out of the agent's
    // context, since they are an easy place to plant instructions.
    .map((f) => `${f.id} ${f.rule === "deprecated" ? "Deprecated by its author" : f.title}`)
    .join("; ");
  const hint = pkg.lookalike ? ` (did you mean "${pkg.lookalike.target}"?)` : "";
  return `- ${pkg.spec.name} (${pkg.spec.ecosystem}): ${reasons}${hint}`;
}

async function readAll(stream: AsyncIterable<string | Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream) {
    text += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}
