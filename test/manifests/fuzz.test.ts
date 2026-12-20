import { describe, expect, it } from "vitest";
import { parseInstallCommand } from "../../src/install-commands/parse.js";
import { parsePackageJson } from "../../src/manifests/package-json.js";
import { parsePyproject } from "../../src/manifests/pyproject.js";
import { parseRequirements } from "../../src/manifests/requirements.js";

// Characters that mean something to at least one of the parsers, plus some plain text.
const ALPHABET = [..."abcXYZ019 \t\n\r\\\"'#[]{}=,.;:@/<>!~*-_|&()$`", "\u00e9", "\uFEFF"];
const ITERATIONS = 3000;

/** Small seeded generator so failures are reproducible. */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInputs(seed: number): string[] {
  const random = mulberry32(seed);
  return Array.from({ length: ITERATIONS }, () => {
    const length = Math.floor(random() * 80);
    return Array.from(
      { length },
      () => ALPHABET[Math.floor(random() * ALPHABET.length)] ?? "",
    ).join("");
  });
}

describe("parsers survive random input", () => {
  it("parseRequirements never throws", () => {
    for (const input of randomInputs(1)) {
      expect(() => parseRequirements(input, "requirements.txt"), input).not.toThrow();
    }
  });

  it("parsePyproject never throws", () => {
    for (const input of randomInputs(2)) {
      expect(() => parsePyproject(input, "pyproject.toml"), input).not.toThrow();
    }
  });

  it("parseInstallCommand never throws", () => {
    for (const input of randomInputs(3)) {
      expect(() => parseInstallCommand(`npm i ${input}`), input).not.toThrow();
      expect(() => parseInstallCommand(`pip install ${input}`), input).not.toThrow();
    }
  });

  it("parsePackageJson only ever throws its own parse error", () => {
    for (const input of randomInputs(4)) {
      try {
        parsePackageJson(input, "package.json");
      } catch (error) {
        expect(String(error)).toContain("Could not parse package.json: ");
      }
    }
  });

  it("parsePackageJson never throws on valid JSON of any shape", () => {
    const documents = [
      '{ "dependencies": { "a": { "nested": true } } }',
      '{ "dependencies": "react" }',
      '{ "dependencies": { "@": "1", "@/x": "1", "@a/": "1", "a": "" } }',
      '{ "devDependencies": { "a": ["1"] }, "peerDependencies": null }',
      '{ "dependencies": { "__proto__": "1", "constructor": "1", "toString": "1" } }',
      '{ "dependencies": { "a": "1" }, "dependencies": { "b": "2" } }',
    ];
    for (const document of documents) {
      expect(() => parsePackageJson(document, "package.json")).not.toThrow();
    }
  });
});
