import { spawn } from "node:child_process";
import { inspect } from "../../core/inspect.js";
import { shouldFail } from "../../core/verdict.js";
import { parseInstallCommand } from "../../install-commands/parse.js";
import { type CommandContext, printReport } from "../context.js";
import { EXIT_FAIL, UsageError } from "../exit.js";

/**
 * `carded guard <command...>`: checks the packages an install command would add, then runs the
 * command only if nothing hits the fail-on level.
 */
export async function guard(ctx: CommandContext, argv: string[]): Promise<number> {
  if (argv.length === 0) {
    throw new UsageError(
      "Give me an install command to guard, e.g. carded guard npm install express",
    );
  }
  // A single argument is a whole shell command in quotes, e.g. "npm i a && pip install b".
  const command = argv.length === 1 ? (argv[0] ?? "") : argv.map(shellQuote).join(" ");
  const specs = parseInstallCommand(command);
  if (specs.length === 0) {
    ctx.io.stderr.write("carded: no packages found to check, running it as is\n");
  }

  if (specs.length > 0) {
    const report = await inspect(specs, { ...ctx.io.inspectOptions, config: ctx.config });
    await printReport(ctx, report, { showPassing: true });
    if (shouldFail(report.summary, ctx.config.failOn)) {
      ctx.io.stderr.write(`${ctx.colors.red("Stopped.")} Didn't run: ${command}\n`);
      return EXIT_FAIL;
    }
  }

  const exec = ctx.io.exec ?? runCommand;
  return exec(argv);
}

/**
 * Runs the user's own command. One argument means a quoted shell command, so it goes through
 * the shell as typed. Otherwise no shell, except on Windows where npm, pnpm and friends are
 * .cmd shims that only start through one.
 */
function runCommand(argv: string[]): Promise<number> {
  const [file, ...args] = argv;
  if (!file) return Promise.resolve(0);
  const windows = process.platform === "win32";
  const shell = argv.length === 1 || windows;
  // With a shell, Node joins arguments unquoted, so cmd.exe would read `requests>=2,<3` as
  // redirections. Quote each argument so what runs is exactly what was checked.
  const command = argv.length === 1 ? file : windows ? argv.map(quoteForCmd).join(" ") : file;
  const commandArgs = argv.length === 1 || windows ? [] : args;
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { stdio: "inherit", shell });
    child.on("error", (error) => {
      process.stderr.write(`Couldn't run ${file}: ${error.message}\n`);
      resolve(127);
    });
    child.on("close", (code, signal) => resolve(code ?? (signal ? 128 : 1)));
  });
}

/** Quotes one argument for cmd.exe. Inside double quotes, & | < > ^ lose their meaning. */
export function quoteForCmd(arg: string): string {
  if (/^[\w@%+=:,./\\-]+$/.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
}

function shellQuote(arg: string): string {
  return /^[\w@%+=:,./^~<>-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}
