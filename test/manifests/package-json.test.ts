import { describe, expect, it } from "vitest";
import {
  exactSemver,
  parseNpmDependency,
  parseNpmSpecifier,
  parsePackageJson,
} from "../../src/manifests/package-json.js";
import { readFixture } from "./helpers.js";

const FILE = "package.json";

describe("parsePackageJson", () => {
  it("reads every dependency section and points at the right line", () => {
    const specs = parsePackageJson(readFixture("npm-app/package.json"), FILE);

    expect(specs).toStrictEqual([
      {
        ecosystem: "npm",
        name: "@tanstack/react-query",
        range: "^5.59.0",
        source: { file: FILE, line: 10 },
      },
      {
        ecosystem: "npm",
        name: "express",
        range: "4.21.1",
        exactVersion: "4.21.1",
        source: { file: FILE, line: 11 },
      },
      {
        ecosystem: "npm",
        name: "lodash",
        range: "=4.17.21",
        exactVersion: "4.17.21",
        source: { file: FILE, line: 12 },
      },
      { ecosystem: "npm", name: "react", range: "^18.3.1", source: { file: FILE, line: 13 } },
      { ecosystem: "npm", name: "lodash", range: "^4.17.0", source: { file: FILE, line: 14 } },
      { ecosystem: "npm", name: "next", range: "latest", source: { file: FILE, line: 23 } },
      { ecosystem: "npm", name: "typescript", range: "~5.6.3", source: { file: FILE, line: 26 } },
      {
        ecosystem: "npm",
        name: "vitest",
        range: "v2.1.4",
        exactVersion: "2.1.4",
        source: { file: FILE, line: 27 },
      },
      { ecosystem: "npm", name: "@types/node", source: { file: FILE, line: 29 } },
      {
        ecosystem: "npm",
        name: "fsevents",
        range: "2.3.3",
        exactVersion: "2.3.3",
        source: { file: FILE, line: 35 },
      },
      { ecosystem: "npm", name: "react-dom", range: ">=18", source: { file: FILE, line: 32 } },
    ]);
  });

  it("skips workspace, file, link, git, GitHub, URL and JSR specs", () => {
    const names = parsePackageJson(readFixture("npm-app/package.json"), FILE).map((s) => s.name);
    for (const skipped of [
      "@acme/ui",
      "local-utils",
      "linked-lib",
      "forked-lib",
      "gh-lib",
      "short-lib",
      "tarball-lib",
      "jsr-lib",
    ]) {
      expect(names).not.toContain(skipped);
    }
  });

  it("lets the first section win when a package is listed twice", () => {
    const text = JSON.stringify({
      dependencies: { react: "^18.0.0" },
      peerDependencies: { react: ">=17" },
    });
    expect(parsePackageJson(text, FILE)).toStrictEqual([
      { ecosystem: "npm", name: "react", range: "^18.0.0", source: { file: FILE, line: 1 } },
    ]);
  });

  it("does not confuse a nested key named like a section with the real section", () => {
    const text = [
      "{",
      '  "config": {',
      '    "dependencies": { "fake-pkg": "1.0.0" }',
      "  },",
      '  "dependencies": {',
      '    "real-pkg": "^1.0.0"',
      "  }",
      "}",
    ].join("\n");
    expect(parsePackageJson(text, FILE)).toStrictEqual([
      { ecosystem: "npm", name: "real-pkg", range: "^1.0.0", source: { file: FILE, line: 6 } },
    ]);
  });

  it("handles a BOM, CRLF line endings and escaped keys", () => {
    const text = '\uFEFF{\r\n  "dependencies": {\r\n    "a\\u002db": "1.0.0"\r\n  }\r\n}\r\n';
    expect(parsePackageJson(text, FILE)).toStrictEqual([
      {
        ecosystem: "npm",
        name: "a-b",
        range: "1.0.0",
        exactVersion: "1.0.0",
        source: { file: FILE, line: 3 },
      },
    ]);
  });

  it("throws a clear error for invalid JSON", () => {
    expect(() => parsePackageJson("{ nope", "apps/web/package.json")).toThrow(
      /^Could not parse apps\/web\/package\.json: /,
    );
  });

  it("returns nothing for valid JSON with the wrong shape", () => {
    expect(parsePackageJson("[]", FILE)).toStrictEqual([]);
    expect(parsePackageJson("null", FILE)).toStrictEqual([]);
    expect(parsePackageJson('"text"', FILE)).toStrictEqual([]);
    expect(parsePackageJson('{ "dependencies": ["react"] }', FILE)).toStrictEqual([]);
    expect(parsePackageJson('{ "dependencies": { "react": 18, "vue": null } }', FILE)).toEqual([]);
  });

  it("skips keys that are not valid package names", () => {
    const text = JSON.stringify({ dependencies: { "has space": "1.0.0", "": "1.0.0" } });
    expect(parsePackageJson(text, FILE)).toStrictEqual([]);
  });
});

describe("parseNpmDependency", () => {
  it.each([
    ["workspace:^"],
    ["file:./x"],
    ["link:../x"],
    ["portal:../x"],
    ["patch:lodash@npm%3A4.17.21#./fix.patch"],
    ["git+ssh://git@github.com/user/repo.git"],
    ["git://github.com/user/repo.git"],
    ["github:user/repo"],
    ["gitlab:user/repo"],
    ["https://example.com/x.tgz"],
    ["user/repo"],
    ["user/repo#main"],
    ["../relative/path"],
    ["~/home/path"],
    ["./x.tgz"],
  ])("skips %s", (value) => {
    expect(parseNpmDependency("some-pkg", value)).toBeUndefined();
  });

  it("resolves npm: aliases to the real package, scoped or not", () => {
    expect(parseNpmDependency("alias", "npm:@scope/real@^2.0.0")).toStrictEqual({
      name: "@scope/real",
      range: "^2.0.0",
    });
    expect(parseNpmDependency("alias", "npm:real")).toStrictEqual({ name: "real" });
  });

  it("keeps pnpm catalog entries as plain names", () => {
    expect(parseNpmDependency("react", "catalog:")).toStrictEqual({ name: "react" });
  });
});

describe("parseNpmSpecifier", () => {
  it.each([
    ["react", { name: "react" }],
    ["react@^18", { name: "react", range: "^18" }],
    ["@types/node", { name: "@types/node" }],
    ["@types/node@22.10.1", { name: "@types/node", range: "22.10.1", exactVersion: "22.10.1" }],
    [
      "lodash@npm:lodash-es@4.17.21",
      { name: "lodash-es", range: "4.17.21", exactVersion: "4.17.21" },
    ],
    ["react@", { name: "react" }],
  ])("parses %s", (input, expected) => {
    expect(parseNpmSpecifier(input)).toStrictEqual(expected);
  });

  it.each([
    "https://x.tgz",
    "user/repo",
    "file:../x",
    "./local",
    "foo.tgz",
    "foo@github:user/repo",
    "foo@file:../x",
    "@scope",
    "$PKG",
    "",
  ])("rejects %s", (input) => {
    expect(parseNpmSpecifier(input)).toBeUndefined();
  });
});

describe("exactSemver", () => {
  it.each([
    ["1.2.3", "1.2.3"],
    ["=1.2.3", "1.2.3"],
    ["v1.2.3", "1.2.3"],
    ["= v1.2.3", "1.2.3"],
    ["1.2.3-beta.1", "1.2.3-beta.1"],
    ["1.2.3+build.5", "1.2.3"],
  ])("pins %s to %s", (range, expected) => {
    expect(exactSemver(range)).toBe(expected);
  });

  it.each(["^1.2.3", "~1.2.3", "1.2", "1.x", ">=1.2.3", "1.2.3 - 2.0.0", "latest", "*"])(
    "does not pin %s",
    (range) => {
      expect(exactSemver(range)).toBeUndefined();
    },
  );
});
