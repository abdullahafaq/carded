import { describe, expect, it } from "vitest";
import { parsePep508, parseRequirements, pep503Name } from "../../src/manifests/requirements.js";
import { readFixture } from "./helpers.js";

const FILE = "requirements.txt";

describe("parseRequirements", () => {
  it("reads a messy real-world file with accurate line numbers", () => {
    const specs = parseRequirements(readFixture("python-reqs/requirements.txt"), FILE);

    expect(specs).toStrictEqual([
      { ecosystem: "pypi", name: "requests", range: ">=2.31.0", source: { file: FILE, line: 2 } },
      {
        ecosystem: "pypi",
        name: "Django",
        range: "==5.1.3",
        exactVersion: "5.1.3",
        source: { file: FILE, line: 3 },
      },
      { ecosystem: "pypi", name: "numpy", range: "==1.26.*", source: { file: FILE, line: 4 } },
      { ecosystem: "pypi", name: "flask", range: "~=3.0", source: { file: FILE, line: 5 } },
      {
        ecosystem: "pypi",
        name: "cryptography",
        range: "==43.0.3",
        exactVersion: "43.0.3",
        source: { file: FILE, line: 13 },
      },
      { ecosystem: "pypi", name: "pydantic", range: ">=2.9,<3", source: { file: FILE, line: 16 } },
      {
        ecosystem: "pypi",
        name: "urllib3",
        range: "!=2.0.0,>=1.26",
        source: { file: FILE, line: 19 },
      },
      {
        ecosystem: "pypi",
        name: "SQLAlchemy",
        range: "===2.0.36",
        exactVersion: "2.0.36",
        source: { file: FILE, line: 20 },
      },
      { ecosystem: "pypi", name: "uvicorn", source: { file: FILE, line: 21 } },
      { ecosystem: "pypi", name: "black", source: { file: FILE, line: 22 } },
    ]);
  });

  it("skips options, editables, paths, URLs and VCS refs", () => {
    const text = [
      "-r base.txt",
      "--requirement other.txt",
      "-c constraints.txt",
      "-e .",
      "-e git+https://github.com/a/b.git#egg=b",
      "--extra-index-url https://example.com/simple",
      ".",
      "./pkg",
      "../pkg",
      "/abs/pkg",
      "C:\\pkgs\\thing",
      "git+ssh://git@github.com/a/b.git",
      "https://example.com/a-1.0.tar.gz",
      "file:///tmp/a",
      "pkg @ https://example.com/pkg.zip",
      "pkg@ git+https://github.com/a/pkg.git",
      "thing-1.0.tar.gz",
    ].join("\n");
    expect(parseRequirements(text, FILE)).toStrictEqual([]);
  });

  it("joins continuation lines and keeps the first line number", () => {
    const text = "\n\nflask \\\n  ==3.0.0 \\\n  --hash=sha256:abc\nrich\n";
    expect(parseRequirements(text, FILE)).toStrictEqual([
      {
        ecosystem: "pypi",
        name: "flask",
        range: "==3.0.0",
        exactVersion: "3.0.0",
        source: { file: FILE, line: 3 },
      },
      { ecosystem: "pypi", name: "rich", source: { file: FILE, line: 6 } },
    ]);
  });

  it("handles CRLF line endings and a BOM", () => {
    const text = "\uFEFFrequests==2.32.3\r\n# comment\r\nhttpx\r\n";
    expect(parseRequirements(text, FILE)).toStrictEqual([
      {
        ecosystem: "pypi",
        name: "requests",
        range: "==2.32.3",
        exactVersion: "2.32.3",
        source: { file: FILE, line: 1 },
      },
      { ecosystem: "pypi", name: "httpx", source: { file: FILE, line: 3 } },
    ]);
  });

  it("treats a # inside a word as part of the line, not a comment", () => {
    expect(parseRequirements("pkg#nope==1.0", FILE)).toStrictEqual([]);
  });

  it("never throws on garbage", () => {
    const garbage = ["[[[", "==1.0", "pkg[", "pkg ((", "\\", "pkg >= = 1", "\u0000\u0001", ";;;"];
    expect(parseRequirements(garbage.join("\n"), FILE)).toStrictEqual([]);
  });
});

describe("parsePep508", () => {
  it.each([
    ["requests", { name: "requests", extras: [] }],
    ["requests>=2.31", { name: "requests", extras: [], range: ">=2.31" }],
    [
      "requests[socks,security]>=2.31,<3",
      { name: "requests", extras: ["socks", "security"], range: ">=2.31,<3" },
    ],
    ["flask==3.0.0", { name: "flask", extras: [], range: "==3.0.0", exactVersion: "3.0.0" }],
    ["flask (==3.0.0)", { name: "flask", extras: [], range: "==3.0.0", exactVersion: "3.0.0" }],
    ["flask===3.0.0", { name: "flask", extras: [], range: "===3.0.0", exactVersion: "3.0.0" }],
    ["numpy==1.26.*", { name: "numpy", extras: [], range: "==1.26.*" }],
    ["numpy==1.26,<2", { name: "numpy", extras: [], range: "==1.26,<2" }],
    ["pkg!=1.0", { name: "pkg", extras: [], range: "!=1.0" }],
    [
      "pkg==1!2.0+local.1",
      { name: "pkg", extras: [], range: "==1!2.0+local.1", exactVersion: "1!2.0+local.1" },
    ],
    [
      'tomli>=2; python_version < "3.11"',
      { name: "tomli", extras: [], range: ">=2", marker: 'python_version < "3.11"' },
    ],
    ["zope.interface", { name: "zope.interface", extras: [] }],
    ["Typing_Extensions", { name: "Typing_Extensions", extras: [] }],
  ])("parses %s", (input, expected) => {
    expect(parsePep508(input)).toStrictEqual(expected);
  });

  it.each([
    "",
    "   ",
    "-e .",
    "./pkg",
    "https://example.com/a.whl",
    "git+https://github.com/a/b.git",
    "pkg @ https://example.com/pkg.zip",
    "pkg-1.0-py3-none-any.whl",
    "pkg >= ",
    "pkg[extra",
    "pkg (>=1",
    "pkg ~ 1",
    "pkg-",
  ])("rejects %j", (input) => {
    expect(parsePep508(input)).toBeUndefined();
  });
});

describe("pep503Name", () => {
  it("lowercases and collapses separators", () => {
    expect(pep503Name("Zope.Interface")).toBe("zope-interface");
    expect(pep503Name("typing__extensions")).toBe("typing-extensions");
    expect(pep503Name("a-_.b")).toBe("a-b");
  });
});
