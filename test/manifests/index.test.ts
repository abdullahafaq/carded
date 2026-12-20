import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  detectManifestKind,
  findManifests,
  isManifestFile,
  parseManifest,
} from "../../src/manifests/index.js";
import { fixturePath } from "./helpers.js";

let root: string;

const TREE: Record<string, string> = {
  "package.json": '{ "dependencies": { "express": "^4.21.0" } }',
  "requirements.txt": "flask==3.0.0\n",
  "requirements-dev.txt": "pytest\n",
  "pyproject.toml": '[project]\ndependencies = ["httpx"]\n',
  "README.md": "not a manifest",
  "constraints.txt": "flask<4",
  "packages/web/package.json": '{ "dependencies": { "react": "^18" } }',
  "services/api/requirements/base.txt": "fastapi\n",
  "services/api/requirements/notes.md": "not a manifest",
  "services/api/notes.txt": "not a manifest",
  "node_modules/left-pad/package.json": '{ "name": "left-pad" }',
  ".venv/lib/requirements.txt": "requests\n",
  "venv/requirements.txt": "requests\n",
  "dist/package.json": "{}",
  "build/package.json": "{}",
  ".git/package.json": "{}",
  ".tox/py312/requirements.txt": "requests\n",
  "__pycache__/requirements.txt": "requests\n",
  "lib/site-packages/thing/requirements.txt": "requests\n",
};

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "carded-manifests-"));
  for (const [path, content] of Object.entries(TREE)) {
    const absolute = join(root, path);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, content);
  }
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("findManifests", () => {
  it("only looks at the top folder by default", async () => {
    expect(await findManifests(root)).toStrictEqual(
      ["package.json", "pyproject.toml", "requirements-dev.txt", "requirements.txt"].map((p) =>
        join(root, p),
      ),
    );
  });

  it("walks subfolders when recursive, skipping installed and generated code", async () => {
    expect(await findManifests(root, { recursive: true })).toStrictEqual(
      [
        "package.json",
        "packages/web/package.json",
        "pyproject.toml",
        "requirements-dev.txt",
        "requirements.txt",
        "services/api/requirements/base.txt",
      ]
        .map((p) => join(root, p))
        .sort(),
    );
  });

  it("returns a manifest file passed directly", async () => {
    const file = join(root, "requirements.txt");
    expect(await findManifests(file)).toStrictEqual([file]);
    expect(await findManifests(join(root, "README.md"))).toStrictEqual([]);
  });

  it("throws when the folder does not exist", async () => {
    await expect(findManifests(join(root, "missing"))).rejects.toThrow();
  });
});

describe("parseManifest", () => {
  it("picks the parser from the file name and reports paths relative to the root", async () => {
    expect(await parseManifest(join(root, "packages/web/package.json"), root)).toStrictEqual([
      {
        ecosystem: "npm",
        name: "react",
        range: "^18",
        source: { file: "packages/web/package.json", line: 1 },
      },
    ]);
    expect(await parseManifest(join(root, "requirements.txt"), root)).toStrictEqual([
      {
        ecosystem: "pypi",
        name: "flask",
        range: "==3.0.0",
        exactVersion: "3.0.0",
        source: { file: "requirements.txt", line: 1 },
      },
    ]);
    expect(await parseManifest(join(root, "pyproject.toml"), root)).toStrictEqual([
      { ecosystem: "pypi", name: "httpx", source: { file: "pyproject.toml", line: 2 } },
    ]);
  });

  it("reads the checked-in fixtures end to end", async () => {
    const fixtures = fixturePath("");
    const files = await findManifests(fixtures, { recursive: true });
    const specs = (await Promise.all(files.map((file) => parseManifest(file, fixtures)))).flat();
    const sources = new Set(specs.map((spec) => spec.source?.file));
    expect([...sources].sort()).toStrictEqual([
      "npm-app/package.json",
      "pep621/pyproject.toml",
      "poetry/pyproject.toml",
      "python-reqs/requirements-dev.txt",
      "python-reqs/requirements.txt",
    ]);
  });

  it("surfaces the file name when package.json is broken", async () => {
    const broken = join(root, "broken", "package.json");
    await mkdir(dirname(broken), { recursive: true });
    await writeFile(broken, "{ oops");
    await expect(parseManifest(broken, root)).rejects.toThrow(
      /^Could not parse broken\/package\.json: /,
    );
  });
});

describe("detectManifestKind", () => {
  it.each([
    ["package.json", "package-json"],
    ["/a/b/pyproject.toml", "pyproject"],
    ["requirements.txt", "requirements"],
    ["deps.txt", "requirements"],
    ["requirements.in", "requirements"],
  ])("%s -> %s", (path, kind) => {
    expect(detectManifestKind(path)).toBe(kind);
  });
});

describe("isManifestFile", () => {
  it.each([
    ["/x/package.json", true],
    ["/x/pyproject.toml", true],
    ["/x/requirements.txt", true],
    ["/x/requirements_dev.txt", true],
    ["/x/requirements-test.txt", true],
    ["/x/requirements/base.txt", true],
    ["/x/constraints.txt", false],
    ["/x/package-lock.json", false],
    ["/x/notes.txt", false],
    ["/x/requirements.md", false],
  ])("%s -> %s", (path, expected) => {
    expect(isManifestFile(path)).toBe(expected);
  });
});
