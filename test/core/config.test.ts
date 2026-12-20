import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONFIG,
  isIgnored,
  loadConfig,
  mergeConfig,
  validateConfig,
} from "../../src/core/config.js";

describe("isIgnored", () => {
  it("matches exact names case-insensitively", () => {
    expect(isIgnored("Internal-Tool", ["internal-tool"])).toBe(true);
    expect(isIgnored("internal-tools", ["internal-tool"])).toBe(false);
  });

  it("matches prefix globs", () => {
    expect(isIgnored("@acme/billing", ["@acme/*"])).toBe(true);
    expect(isIgnored("@acmex/billing", ["@acme/*"])).toBe(false);
  });
});

describe("validateConfig", () => {
  it("keeps valid fields", () => {
    expect(validateConfig({ ignore: ["a"], failOn: "warn", minAgeDays: 14 })).toEqual({
      ignore: ["a"],
      failOn: "warn",
      minAgeDays: 14,
    });
  });

  it.each([
    [[], "must contain a JSON object"],
    [{ ignore: "a" }, '"ignore"'],
    [{ failOn: "sometimes" }, '"failOn"'],
    [{ minAgeDays: -1 }, '"minAgeDays"'],
  ])("rejects %j", (raw, message) => {
    expect(() => validateConfig(raw)).toThrow(message);
  });
});

describe("mergeConfig", () => {
  it("combines ignore lists and skips undefined values", () => {
    const merged = mergeConfig(
      { ...DEFAULT_CONFIG, ignore: ["a"] },
      { ignore: ["b"], minAgeDays: undefined },
    );
    expect(merged.ignore).toEqual(["a", "b"]);
    expect(merged.minAgeDays).toBe(DEFAULT_CONFIG.minAgeDays);
  });
});

describe("loadConfig", () => {
  it("returns defaults when there is no file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "carded-"));
    const { config, path } = await loadConfig(dir);
    expect(config).toEqual(DEFAULT_CONFIG);
    expect(path).toBeUndefined();
  });

  it("reads .carded.json", async () => {
    const dir = await mkdtemp(join(tmpdir(), "carded-"));
    await writeFile(join(dir, ".carded.json"), JSON.stringify({ ignore: ["@acme/*"] }));
    const { config } = await loadConfig(dir);
    expect(config.ignore).toEqual(["@acme/*"]);
  });

  it("fails loudly on broken JSON", async () => {
    const dir = await mkdtemp(join(tmpdir(), "carded-"));
    await writeFile(join(dir, ".carded.json"), "{ nope");
    await expect(loadConfig(dir)).rejects.toThrow("Could not parse .carded.json");
  });
});

describe("config file rules", () => {
  it("rejects unknown keys and suggests the right one", () => {
    expect(() => validateConfig({ ignores: ["a"] })).toThrow('Did you mean "ignore"?');
  });

  it("allows a $schema key", () => {
    expect(validateConfig({ $schema: "x" })).toEqual({});
  });

  it("needs a timeout of at least 1", () => {
    expect(() => validateConfig({ timeoutMs: 0 })).toThrow('"timeoutMs"');
  });

  it("finds .carded.json in a parent folder, but not above the repo root", async () => {
    const root = await mkdtemp(join(tmpdir(), "carded-"));
    const { mkdir } = await import("node:fs/promises");
    await mkdir(join(root, "repo", ".git"), { recursive: true });
    await mkdir(join(root, "repo", "app", "src"), { recursive: true });
    await writeFile(join(root, "repo", ".carded.json"), JSON.stringify({ ignore: ["mine"] }));
    await writeFile(join(root, ".carded.json"), JSON.stringify({ ignore: ["outside"] }));

    const inside = await loadConfig(join(root, "repo", "app", "src"));
    expect(inside.config.ignore).toEqual(["mine"]);
  });
});
