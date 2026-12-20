import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/version.js";

describe("VERSION", () => {
  it("matches package.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(VERSION).toBe(pkg.version);
  });
});

describe("plugin hook", () => {
  it("pins the same carded version as package.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const hooks = readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8");
    expect(hooks).toContain(`carded@${pkg.version} hook claude`);
  });

  it("has the same version in the plugin manifest", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const plugin = JSON.parse(
      readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8"),
    );
    expect(plugin.version).toBe(pkg.version);
  });
});
