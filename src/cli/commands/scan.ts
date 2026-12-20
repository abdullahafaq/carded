import { stat } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { inspect } from "../../core/inspect.js";
import type { PackageSpec } from "../../core/types.js";
import {
  findLocalPackages,
  findManifests,
  findWorkspaceRoots,
  parseManifest,
} from "../../manifests/index.js";
import { type CommandContext, printReport } from "../context.js";
import { exitCodeFor, UsageError } from "../exit.js";

/** `carded scan [paths...]`: checks every dependency in the manifests it finds. */
export async function scan(ctx: CommandContext, paths: string[]): Promise<number> {
  const { cwd } = ctx.io;
  const targets = paths.length > 0 ? paths : ["."];

  const manifests: string[] = [];
  const workspaceRoots: string[] = [];
  for (const target of targets) {
    const path = resolve(cwd, target);
    manifests.push(...(await manifestsFor(path, ctx.recursive)));
    workspaceRoots.push(...(await findWorkspaceRoots(path)));
  }
  const unique = [...new Set(manifests)];

  if (unique.length === 0) {
    const where = targets.length === 1 && targets[0] === "." ? "this folder" : targets.join(", ");
    throw new UsageError(
      `No package.json, requirements.txt or pyproject.toml found in ${where}.\n` +
        "Run it from your project folder, use --recursive for subfolders, or check a name directly: carded check <name>",
    );
  }

  const specs: PackageSpec[] = [];
  for (const file of unique) specs.push(...(await parseManifest(file, cwd)));

  // Workspace members and the project's own name are not on the registry by design. Roots above
  // the scanned folder count too, so one app in a monorepo still knows its sibling packages.
  const local = await findLocalPackages([...unique, ...workspaceRoots]);
  const report = await inspect(specs, { ...ctx.io.inspectOptions, config: ctx.config, local });
  await printReport(ctx, report, { sources: unique.map((file) => displayPath(cwd, file)) });
  return exitCodeFor(report.summary, ctx.config.failOn);
}

async function manifestsFor(path: string, recursive: boolean): Promise<string[]> {
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(path);
  } catch {
    throw new UsageError(`Can't find ${path}`);
  }
  if (info.isDirectory()) return findManifests(path, { recursive });
  return [path];
}

function displayPath(cwd: string, file: string): string {
  const rel = relative(cwd, file);
  return rel === "" || rel.startsWith("..") ? file : rel;
}
