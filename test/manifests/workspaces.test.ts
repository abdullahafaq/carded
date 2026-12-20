import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  expandWorkspaceGlobs,
  findLocalPackages,
  findWorkspaceRoots,
  parsePnpmWorkspace,
} from "../../src/manifests/index.js";

async function tree(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "carded-ws-"));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

const pkg = (name: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ name, ...extra });

const sorted = (list: Array<{ ecosystem: string; name: string }>): string[] =>
  list.map((entry) => `${entry.ecosystem}:${entry.name}`).sort();

describe("findLocalPackages: npm, yarn and pnpm", () => {
  it("collects the root name and workspace members from an array", async () => {
    const root = await tree({
      "package.json": pkg("my-monorepo", { workspaces: ["packages/*", "apps/web"] }),
      "packages/ui/package.json": pkg("@acme/ui"),
      "packages/utils/package.json": pkg("acme-utils"),
      "packages/no-manifest/README.md": "",
      "apps/web/package.json": pkg("web"),
      "apps/docs/package.json": pkg("docs"),
      "packages/ui/node_modules/react/package.json": pkg("react"),
    });

    expect(sorted(await findLocalPackages([join(root, "package.json")]))).toStrictEqual([
      "npm:@acme/ui",
      "npm:acme-utils",
      "npm:my-monorepo",
      "npm:web",
    ]);
  });

  it("reads yarn's { packages: [...] } form and ** globs", async () => {
    const root = await tree({
      "package.json": JSON.stringify({ workspaces: { packages: ["libs/**"] } }),
      "libs/a/package.json": pkg("lib-a"),
      "libs/group/b/package.json": pkg("lib-b"),
      "libs/node_modules/c/package.json": pkg("not-mine"),
    });

    expect(sorted(await findLocalPackages([join(root, "package.json")]))).toStrictEqual([
      "npm:lib-a",
      "npm:lib-b",
    ]);
  });

  it("reads pnpm-workspace.yaml next to package.json, with exclusions", async () => {
    const root = await tree({
      "package.json": pkg("root"),
      "pnpm-workspace.yaml": [
        "# workspace layout",
        "packages:",
        "  - 'packages/*'",
        '  - "tools/cli" # the CLI',
        "  - '!packages/legacy'",
        "catalog:",
        "  react: ^18",
      ].join("\n"),
      "packages/core/package.json": pkg("@me/core"),
      "packages/legacy/package.json": pkg("@me/legacy"),
      "tools/cli/package.json": pkg("me-cli"),
    });

    expect(sorted(await findLocalPackages([join(root, "package.json")]))).toStrictEqual([
      "npm:@me/core",
      "npm:me-cli",
      "npm:root",
    ]);
  });

  it("skips files that are missing or broken", async () => {
    const root = await tree({
      "package.json": pkg("ok", { workspaces: ["packages/*"] }),
      "packages/bad/package.json": "{ not json",
    });
    expect(
      sorted(await findLocalPackages([join(root, "package.json"), join(root, "nope.json")])),
    ).toStrictEqual(["npm:ok"]);
  });
});

describe("findLocalPackages: Python", () => {
  it("collects project, Poetry and uv workspace member names", async () => {
    const root = await tree({
      "pyproject.toml": [
        "[project]",
        'name = "my-app"',
        "",
        "[tool.uv.workspace]",
        'members = ["packages/*"]',
        'exclude = ["packages/scratch"]',
      ].join("\n"),
      "packages/core/pyproject.toml": '[project]\nname = "my-core"\n',
      "packages/old/pyproject.toml": '[tool.poetry]\nname = "old-lib"\n',
      "packages/scratch/pyproject.toml": '[project]\nname = "scratch"\n',
    });

    expect(sorted(await findLocalPackages([join(root, "pyproject.toml")]))).toStrictEqual([
      "pypi:my-app",
      "pypi:my-core",
      "pypi:old-lib",
    ]);
  });

  it("ignores requirements files", async () => {
    const root = await tree({ "requirements.txt": "flask\n" });
    expect(await findLocalPackages([join(root, "requirements.txt")])).toStrictEqual([]);
  });
});

describe("findWorkspaceRoots", () => {
  it("finds workspace manifests above a member, stopping at the .git folder", async () => {
    const outer = await tree({
      "package.json": pkg("outside", { workspaces: ["*"] }),
      "repo/.git/HEAD": "ref: refs/heads/main\n",
      "repo/package.json": pkg("repo", { workspaces: ["apps/*"] }),
      "repo/pnpm-workspace.yaml": "packages:\n  - apps/*\n",
      "repo/pyproject.toml": '[tool.uv.workspace]\nmembers = ["py/*"]\n',
      "repo/apps/web/package.json": pkg("web"),
    });

    expect(await findWorkspaceRoots(join(outer, "repo/apps/web"))).toStrictEqual([
      join(outer, "repo/package.json"),
      join(outer, "repo/pnpm-workspace.yaml"),
      join(outer, "repo/pyproject.toml"),
    ]);
  });

  it("starts from the folder of a manifest file and ignores plain package.json files", async () => {
    const root = await tree({
      ".git/HEAD": "",
      "package.json": pkg("plain"),
      "app/package.json": pkg("app"),
    });
    expect(await findWorkspaceRoots(join(root, "app/package.json"))).toStrictEqual([]);
  });
});

describe("parsePnpmWorkspace", () => {
  it.each<[string, string[]]>([
    ["packages:\n  - packages/*\n  - apps/*\n", ["packages/*", "apps/*"]],
    ["packages:\n- 'a/*'\n- \"b\"\n", ["a/*", "b"]],
    ["packages: [\"a/*\", 'b']\n", ["a/*", "b"]],
    ["catalog:\n  - nope\npackages:\n  - yes/*\nonlyBuilt:\n  - esbuild\n", ["yes/*"]],
    ["packages:\n  - 'has # hash'\n  - x # comment\n", ["has # hash", "x"]],
    ["", []],
  ])("%j", (text, expected) => {
    expect(parsePnpmWorkspace(text)).toStrictEqual(expected);
  });
});

describe("expandWorkspaceGlobs", () => {
  it("matches partial wildcards and refuses to leave the base folder", async () => {
    const root = await tree({
      "pkg-a/x": "",
      "pkg-b/x": "",
      "other/x": "",
    });
    expect(await expandWorkspaceGlobs(root, ["pkg-*", "../*", "/etc", "./other/"])).toStrictEqual([
      join(root, "other"),
      join(root, "pkg-a"),
      join(root, "pkg-b"),
    ]);
  });
});
