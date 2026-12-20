import { describe, expect, it } from "vitest";
import { damerauLevenshtein } from "../../src/similarity/distance.js";

/** Plain full-table optimal string alignment distance, used as the reference answer. */
function reference(a: string, b: string): number {
  const table = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  const cell = (i: number, j: number): number => table[i]?.[j] ?? Number.POSITIVE_INFINITY;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(cell(i - 1, j) + 1, cell(i, j - 1) + 1, cell(i - 1, j - 1) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, cell(i - 2, j - 2) + 1);
      }
      const row = table[i];
      if (row) row[j] = value;
    }
  }
  return cell(a.length, b.length);
}

/** Small seeded generator so the random cases are the same on every run. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

function randomWord(next: () => number, alphabet: string, maxLength: number): string {
  const length = Math.floor(next() * (maxLength + 1));
  let word = "";
  for (let i = 0; i < length; i++) word += alphabet[Math.floor(next() * alphabet.length)];
  return word;
}

describe("damerauLevenshtein", () => {
  it.each([
    ["", "", 0],
    ["abc", "abc", 0],
    ["", "abc", 3],
    ["abc", "", 3],
    ["expres", "express", 1],
    ["expresss", "express", 1],
    ["requets", "requests", 1],
    ["numpyy", "numpy", 1],
    ["kitten", "sitting", 3],
    ["react", "preact", 1],
  ])("%j -> %j is %i", (a, b, expected) => {
    expect(damerauLevenshtein(a, b)).toBe(expected);
    expect(damerauLevenshtein(b, a)).toBe(expected);
  });

  it("counts swapping two neighbouring letters as one edit", () => {
    expect(damerauLevenshtein("lodahs", "lodash")).toBe(1);
    expect(damerauLevenshtein("reqeusts", "requests")).toBe(1);
    expect(damerauLevenshtein("ab", "ba")).toBe(1);
  });

  it("does not edit the same letters twice (optimal string alignment)", () => {
    // True Damerau-Levenshtein says 2 (swap, then insert between). OSA says 3.
    expect(damerauLevenshtein("ca", "abc")).toBe(3);
  });

  it("returns max + 1 once the distance is over max", () => {
    expect(damerauLevenshtein("kitten", "sitting", 2)).toBe(3);
    expect(damerauLevenshtein("kitten", "sitting", 1)).toBe(2);
    expect(damerauLevenshtein("lodash", "underscore", 2)).toBe(3);
    expect(damerauLevenshtein("a", "abcdef", 2)).toBe(3);
    expect(damerauLevenshtein("react", "preact", 0)).toBe(1);
  });

  it("returns the exact distance when it is within max", () => {
    expect(damerauLevenshtein("kitten", "sitting", 3)).toBe(3);
    expect(damerauLevenshtein("lodahs", "lodash", 1)).toBe(1);
    expect(damerauLevenshtein("same", "same", 0)).toBe(0);
  });

  it("matches a plain full-table implementation on random input", () => {
    const next = random(42);
    for (let round = 0; round < 3000; round++) {
      const a = randomWord(next, "abcd-", 9);
      const b = randomWord(next, "abcd-", 9);
      const expected = reference(a, b);
      expect(damerauLevenshtein(a, b), `${a} vs ${b}`).toBe(expected);
      for (const max of [0, 1, 2, 3]) {
        expect(damerauLevenshtein(a, b, max), `${a} vs ${b}, max ${max}`).toBe(
          Math.min(expected, max + 1),
        );
      }
    }
  });
});
