import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../../src/cli/run.js";
import type { ScanReport } from "../../src/core/types.js";
import { fakeClient, fakeIO, info } from "../helpers.js";

/*
 * Packages that live inside the project are never on the registry. Reporting them as
 * "doesn't exist" would send people chasing a problem that is not there.
 */

async function tree(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "carded-scan-ws-"));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

function clients() {
  return {
    npm: fakeClient("npm", { "some-lib": info() }),
    pypi: fakeClient("pypi", { "some-lib": info() }),
  };
}

async function scanJson(cwd: string, args: string[] = []) {
  const fakes = clients();
  const io = fakeIO({ cwd, clients: fakes });
  const code = await run(["scan", "--json", ...args], io);
  const report = JSON.parse(io.out()) as ScanReport;
  const verdicts = Object.fromEntries(report.packages.map((p) => [p.spec.name, p.verdict]));
  return { code, verdicts, report, fakes };
}

const NPM_WORKSPACE = {
  ".git/HEAD": "",
  "package.json": JSON.stringify({
    name: "monorepo-root",
    private: true,
    workspaces: ["packages/*"],
    dependencies: { "my-internal-lib-xyz123": "*" },
  }),
  "packages/my-internal-lib-xyz123/package.json": JSON.stringify({
    name: "my-internal-lib-xyz123",
    dependencies: { "some-lib": "^2.0.0" },
  }),
  "packages/web/package.json": JSON.stringify({
    name: "web",
    dependencies: { "my-internal-lib-xyz123": "^1.0.0", "some-lib": "^2.0.0" },
  }),
};

describe("scan: npm workspaces", () => {
  it("skips workspace members instead of calling them missing", async () => {
    const root = await tree(NPM_WORKSPACE);
    const { code, verdicts, report, fakes } = await scanJson(root);

    expect(code).toBe(0);
    expect(verdicts["my-internal-lib-xyz123"]).toBe("skipped");
    const internal = report.packages.find((p) => p.spec.name === "my-internal-lib-xyz123");
    expect(internal?.reason).toBe("part of this project");
    expect(fakes.npm.calls).not.toContain("my-internal-lib-xyz123");
  });

  it("still knows the sibling packages when scanning one member folder", async () => {
    const root = await tree(NPM_WORKSPACE);
    const { code, verdicts, fakes } = await scanJson(root, ["packages/web"]);

    expect(code).toBe(0);
    expect(verdicts).toStrictEqual({ "my-internal-lib-xyz123": "skipped", "some-lib": "pass" });
    expect(fakes.npm.calls).toStrictEqual(["some-lib"]);
  });

  it("works from inside the member folder too", async () => {
    const root = await tree(NPM_WORKSPACE);
    const { verdicts } = await scanJson(join(root, "packages/web"));
    expect(verdicts["my-internal-lib-xyz123"]).toBe("skipped");
  });

  it("knows pnpm workspace members", async () => {
    const root = await tree({
      ".git/HEAD": "",
      "package.json": JSON.stringify({ name: "root" }),
      "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n  - 'libs/*'\n",
      "libs/shared-thing-xyz/package.json": JSON.stringify({ name: "@acme/shared-thing-xyz" }),
      "apps/site/package.json": JSON.stringify({
        name: "site",
        dependencies: { "@acme/shared-thing-xyz": "1.0.0" },
      }),
    });
    const { verdicts } = await scanJson(root, ["apps/site"]);
    expect(verdicts["@acme/shared-thing-xyz"]).toBe("skipped");
  });

  it("still blocks a missing package that is not part of the project", async () => {
    const root = await tree({
      ".git/HEAD": "",
      "package.json": JSON.stringify({
        workspaces: ["packages/*"],
        dependencies: { "made-up-pkg-xyz123": "*" },
      }),
      "packages/a/package.json": JSON.stringify({ name: "a" }),
    });
    const { code, verdicts } = await scanJson(root);
    expect(code).toBe(1);
    expect(verdicts["made-up-pkg-xyz123"]).toBe("block");
  });
});

describe("scan: uv workspaces", () => {
  const UV_WORKSPACE = {
    ".git/HEAD": "",
    "pyproject.toml": [
      "[project]",
      'name = "uv-root-app"',
      'dependencies = ["my-py-core-xyz123", "some-lib"]',
      "",
      "[tool.uv.workspace]",
      'members = ["packages/*"]',
    ].join("\n"),
    "packages/core/pyproject.toml": '[project]\nname = "my_py_core_xyz123"\ndependencies = []\n',
    "packages/cli/pyproject.toml": [
      "[project]",
      'name = "my-py-cli-xyz123"',
      'dependencies = ["My-Py-Core-XYZ123>=0.1", "some-lib"]',
    ].join("\n"),
  };

  it("skips workspace members, matching names the PyPI way", async () => {
    const root = await tree(UV_WORKSPACE);
    const { code, verdicts, fakes } = await scanJson(root);

    expect(code).toBe(0);
    expect(verdicts).toStrictEqual({ "my-py-core-xyz123": "skipped", "some-lib": "pass" });
    expect(fakes.pypi.calls).toStrictEqual(["some-lib"]);
  });

  it("still knows the sibling packages when scanning one member folder", async () => {
    const root = await tree(UV_WORKSPACE);
    const { verdicts } = await scanJson(root, ["packages/cli"]);
    expect(verdicts["My-Py-Core-XYZ123"]).toBe("skipped");
  });
});
