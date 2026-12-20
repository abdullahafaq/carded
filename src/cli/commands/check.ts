import { inspect } from "../../core/inspect.js";
import type { Ecosystem, PackageSpec } from "../../core/types.js";
import { parseNpmSpecifier, toNpmSpec } from "../../manifests/package-json.js";
import { parsePep508, toPypiSpec } from "../../manifests/requirements.js";
import { type CommandContext, printReport } from "../context.js";
import { exitCodeFor, UsageError } from "../exit.js";

const SOURCE = { file: "<argv>" };

/** `carded check <pkg...>`: checks names typed on the command line. */
export async function check(
  ctx: CommandContext,
  names: string[],
  defaultEcosystem: Ecosystem,
): Promise<number> {
  if (names.length === 0) {
    throw new UsageError(
      "Tell me what to check, e.g. carded check express  or  carded check --pypi requests",
    );
  }
  const specs = names.map((arg) => parseArg(arg, defaultEcosystem));
  const report = await inspect(specs, { ...ctx.io.inspectOptions, config: ctx.config });
  await printReport(ctx, report, { showPassing: true, details: true });
  return exitCodeFor(report.summary, ctx.config.failOn);
}

/**
 * Accepts `name`, `name@1.2.3`, `@scope/name@^2`, `npm:name`, `pypi:name`, `pypi:name==1.0`.
 */
export function parseArg(arg: string, defaultEcosystem: Ecosystem): PackageSpec {
  let ecosystem = defaultEcosystem;
  let rest = arg.trim();
  const prefix = /^(npm|pypi|pip):/i.exec(rest);
  if (prefix?.[1]) {
    ecosystem = prefix[1].toLowerCase() === "npm" ? "npm" : "pypi";
    rest = rest.slice(prefix[0].length);
  }
  if (rest === "") throw new UsageError(`"${arg}" isn't a package name`);
  return ecosystem === "npm" ? parseNpm(rest) : parsePypi(rest);
}

function parseNpm(text: string): PackageSpec {
  const parsed = parseNpmSpecifier(text);
  if (!parsed) throw new UsageError(`"${text}" isn't a valid npm package name`);
  return toNpmSpec(parsed, SOURCE);
}

function parsePypi(text: string): PackageSpec {
  const parsed = parsePep508(text);
  if (!parsed) throw new UsageError(`"${text}" isn't a valid Python package name`);
  return toPypiSpec(parsed, SOURCE);
}
