import { describe, expect, it } from "vitest";
import { parsePyproject, poetryExactVersion } from "../../src/manifests/pyproject.js";
import { readFixture } from "./helpers.js";

const FILE = "pyproject.toml";

describe("parsePyproject: PEP 621", () => {
  it("reads build requirements, dependencies, extras, groups and uv dev dependencies", () => {
    const specs = parsePyproject(readFixture("pep621/pyproject.toml"), FILE);

    expect(specs).toStrictEqual([
      { ecosystem: "pypi", name: "hatchling", range: ">=1.25", source: { file: FILE, line: 3 } },
      { ecosystem: "pypi", name: "hatch-vcs", source: { file: FILE, line: 3 } },
      { ecosystem: "pypi", name: "httpx", range: ">=0.27,<1", source: { file: FILE, line: 14 } },
      {
        ecosystem: "pypi",
        name: "pydantic",
        range: "==2.9.2",
        exactVersion: "2.9.2",
        source: { file: FILE, line: 15 },
      },
      { ecosystem: "pypi", name: "rich", source: { file: FILE, line: 16 } },
      { ecosystem: "pypi", name: "tomli", range: ">=2", source: { file: FILE, line: 17 } },
      { ecosystem: "pypi", name: "typer", range: "~=0.12", source: { file: FILE, line: 20 } },
      { ecosystem: "pypi", name: "pytest", range: ">=8", source: { file: FILE, line: 24 } },
      {
        ecosystem: "pypi",
        name: "ruff",
        range: "==0.7.2",
        exactVersion: "0.7.2",
        source: { file: FILE, line: 24 },
      },
      { ecosystem: "pypi", name: "mkdocs-material", source: { file: FILE, line: 26 } },
      { ecosystem: "pypi", name: "mypy", range: ">=1.13", source: { file: FILE, line: 34 } },
      { ecosystem: "pypi", name: "types-requests", source: { file: FILE, line: 35 } },
      { ecosystem: "pypi", name: "pre-commit", range: ">=4", source: { file: FILE, line: 48 } },
    ]);
  });

  it("ignores lookalike TOML inside multi-line strings", () => {
    const names = parsePyproject(readFixture("pep621/pyproject.toml"), FILE).map((s) => s.name);
    expect(names).not.toContain("evil-package");
    expect(names).not.toContain("also-not-real");
    expect(names).not.toContain("nope");
    expect(names).not.toContain("local-thing");
  });
});

describe("parsePyproject: Poetry", () => {
  it("reads main, group and legacy dev dependencies, skipping python and non-registry sources", () => {
    const specs = parsePyproject(readFixture("poetry/pyproject.toml"), FILE);

    expect(specs).toStrictEqual([
      { ecosystem: "pypi", name: "requests", range: "^2.32.3", source: { file: FILE, line: 9 } },
      {
        ecosystem: "pypi",
        name: "pendulum",
        range: "2.1.2",
        exactVersion: "2.1.2",
        source: { file: FILE, line: 10 },
      },
      {
        ecosystem: "pypi",
        name: "zope.interface",
        range: "6.4",
        exactVersion: "6.4",
        source: { file: FILE, line: 11 },
      },
      { ecosystem: "pypi", name: "numpy", source: { file: FILE, line: 15 } },
      { ecosystem: "pypi", name: "pytest", range: "^8.3", source: { file: FILE, line: 21 } },
      {
        ecosystem: "pypi",
        name: "ruff",
        range: "0.7.2",
        exactVersion: "0.7.2",
        source: { file: FILE, line: 22 },
      },
      { ecosystem: "pypi", name: "mypy", range: "*", source: { file: FILE, line: 25 } },
      { ecosystem: "pypi", name: "httpx", range: ">=0.27", source: { file: FILE, line: 27 } },
      {
        ecosystem: "pypi",
        name: "poetry-core",
        range: ">=1.0.0",
        source: { file: FILE, line: 36 },
      },
    ]);
  });
});

describe("parsePyproject: uv sources", () => {
  it("skips names that [tool.uv.sources] points at a workspace, path, git repo or URL", () => {
    const text = [
      "[project]",
      'name = "app"',
      "dependencies = [",
      '  "shared-lib",',
      '  "local-tool",',
      '  "forked",',
      '  "wheel-dep",',
      '  "torch",',
      '  "per-platform",',
      '  "requests>=2",',
      "]",
      "",
      "[tool.uv.sources]",
      "shared-lib = { workspace = true }",
      'local-tool = { path = "../tool", editable = true }',
      'forked = { git = "https://github.com/me/forked" }',
      'wheel-dep = { url = "https://example.com/wheel-dep-1.0.whl" }',
      'torch = { index = "pytorch" }',
      "per-platform = [",
      '  { path = "./a", marker = "sys_platform == \'linux\'" },',
      '  { index = "pypi", marker = "sys_platform != \'linux\'" },',
      "]",
    ].join("\n");

    expect(parsePyproject(text, FILE).map((spec) => spec.name)).toStrictEqual([
      "torch",
      "per-platform",
      "requests",
    ]);
  });

  it("matches source names after PEP 503 normalization", () => {
    const text = [
      "[project]",
      'dependencies = ["Shared_Lib>=1"]',
      "[tool.uv.sources]",
      "shared-lib = { workspace = true }",
    ].join("\n");
    expect(parsePyproject(text, FILE)).toStrictEqual([]);
  });
});

describe("parsePyproject: TOML edge cases", () => {
  it("handles dotted keys, quoted keys and CRLF line endings", () => {
    const text = [
      'project.dependencies = ["attrs"]',
      "[tool]",
      'poetry.dependencies."ruamel.yaml" = "^0.18"',
    ].join("\r\n");
    expect(parsePyproject(text, FILE)).toStrictEqual([
      { ecosystem: "pypi", name: "attrs", source: { file: FILE, line: 1 } },
      { ecosystem: "pypi", name: "ruamel.yaml", range: "^0.18", source: { file: FILE, line: 3 } },
    ]);
  });

  it("handles escapes, comments between items and nested arrays", () => {
    const text = [
      "[project]",
      'name = "x\\"y"',
      'classifiers = [["nested", "array"], "x"]',
      "dependencies = [ # leading comment",
      "  # a comment line",
      '  "click\\u003E=8",',
      "  'anyio' , ]",
    ].join("\n");
    expect(parsePyproject(text, FILE)).toStrictEqual([
      { ecosystem: "pypi", name: "click", range: ">=8", source: { file: FILE, line: 6 } },
      { ecosystem: "pypi", name: "anyio", source: { file: FILE, line: 7 } },
    ]);
  });

  it("keeps going after a line it cannot read", () => {
    const text = [
      "[project",
      'dependencies = ["lost"]',
      "[project]",
      "this is not toml",
      'dependencies = ["kept"]',
    ].join("\n");
    expect(parsePyproject(text, FILE)).toStrictEqual([
      { ecosystem: "pypi", name: "kept", source: { file: FILE, line: 5 } },
    ]);
  });

  it("ignores arrays of tables", () => {
    const text = '[[tool.poetry.source]]\nname = "x"\ndependencies = ["nope"]\n';
    expect(parsePyproject(text, FILE)).toStrictEqual([]);
  });

  it("returns nothing for an empty or unrelated file", () => {
    expect(parsePyproject("", FILE)).toStrictEqual([]);
    expect(parsePyproject("[tool.black]\nline-length = 100\n", FILE)).toStrictEqual([]);
  });

  it("never throws on garbage", () => {
    const inputs = [
      "[",
      "[[",
      "a = ",
      'a = "unterminated',
      "a = '''never closed",
      'a = """never closed',
      "a = [1, 2",
      "a = { b = ",
      "= 1",
      '[project]\ndependencies = ["a", ',
      '[project]\ndependencies = "not an array"',
      "[project]\ndependencies = [1, true, { a = 1 }]",
      "\u0000\u0001\u0002",
      "]]]]",
      "[project]\n[project.dependencies]\n",
    ];
    for (const input of inputs) {
      expect(() => parsePyproject(input, FILE)).not.toThrow();
    }
  });
});

describe("poetryExactVersion", () => {
  it.each([
    ["2.0.1", "2.0.1"],
    ["==2.0.1", "2.0.1"],
    ["  1.0  ", "1.0"],
    ["1.0rc1", "1.0rc1"],
  ])("pins %j", (constraint, expected) => {
    expect(poetryExactVersion(constraint)).toBe(expected);
  });

  it.each(["^2.0", "~2.0", ">=1", "2.*", "*", "latest", "", ">=1,<2"])("does not pin %j", (c) => {
    expect(poetryExactVersion(c)).toBeUndefined();
  });
});
