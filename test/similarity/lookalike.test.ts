import { describe, expect, it } from "vitest";
import type { Ecosystem, Lookalike } from "../../src/core/types.js";
import { POPULAR_NPM } from "../../src/data/popular-npm.js";
import { POPULAR_PYPI } from "../../src/data/popular-pypi.js";
import { findLookalike, isPopular } from "../../src/similarity/lookalike.js";

const npm = (name: string): Lookalike | undefined => findLookalike("npm", name);
const pypi = (name: string): Lookalike | undefined => findLookalike("pypi", name);

describe("popular lists", () => {
  it.each([
    ["npm", POPULAR_NPM],
    ["pypi", POPULAR_PYPI],
  ] as const)("%s has thousands of unique, normalized names", (_, list) => {
    expect(list.length).toBeGreaterThan(1000);
    expect(new Set(list).size).toBe(list.length);
    for (const name of list) expect(name).toBe(name.toLowerCase());
  });

  it("stores PyPI names in PEP 503 form", () => {
    for (const name of POPULAR_PYPI) expect(name).not.toMatch(/[_.]|--/);
  });
});

describe("isPopular", () => {
  it.each([
    ["npm", "react"],
    ["npm", "express"],
    ["npm", "lodash"],
    ["pypi", "requests"],
    ["pypi", "numpy"],
    ["pypi", "python_dateutil"],
    ["pypi", "Python.Dateutil"],
  ] as const)("%s %s is popular", (ecosystem, name) => {
    expect(isPopular(ecosystem, name)).toBe(true);
  });

  it("matches npm names exactly, because npm is case-sensitive", () => {
    // `JSONStream` and `jsonstream` are different packages with different owners.
    expect(isPopular("npm", "React")).toBe(false);
  });

  it("knows which registry a name belongs to", () => {
    expect(isPopular("npm", "my-company-billing-helpers")).toBe(false);
    expect(isPopular("pypi", "express")).toBe(false);
  });
});

describe("findLookalike", () => {
  describe("leaves popular names alone", () => {
    it.each([
      ["npm", "react"],
      ["npm", "express"],
      ["npm", "lodash"],
      ["npm", "react-dom"],
      ["npm", "preact"],
      ["npm", "chalk"],
      ["npm", "chai"],
      ["pypi", "requests"],
      ["pypi", "numpy"],
      ["pypi", "python-dateutil"],
      ["pypi", "python_dateutil"],
    ] as const)("%s %s", (ecosystem, name) => {
      expect(findLookalike(ecosystem, name)).toBeUndefined();
    });

    it("includes scoped type packages", () => {
      expect(isPopular("npm", "@types/node")).toBe(true);
      expect(npm("@types/node")).toBeUndefined();
    });
  });

  describe("separator", () => {
    it.each([
      ["reactdom", "react-dom"],
      ["react_dom", "react-dom"],
      ["React.Dom", "react-dom"],
      ["crossenv", "cross-env"],
      ["nodefetch", "node-fetch"],
    ])("npm %s looks like %s", (name, target) => {
      expect(npm(name)).toEqual({ target, reason: "separator" });
    });

    it("works on PyPI, where - _ and . already mean the same thing", () => {
      expect(pypi("scikitlearn")).toEqual({ target: "scikit-learn", reason: "separator" });
    });
  });

  describe("scope", () => {
    it("catches a popular name under someone else's scope", () => {
      expect(npm("@evil/lodash")).toEqual({ target: "lodash", reason: "scope" });
    });

    it.each([
      "@types/lodash",
      "@types/react",
      "@babel/core",
      "@babel/anything-at-all",
      "@angular/core",
    ])("trusts %s because only the scope owner can publish there", (name) => {
      expect(npm(name)).toBeUndefined();
    });

    it.each([
      "@acme/react",
      "@acme/vue",
      "@acme/config",
      "@acme/utils",
      "@acme/logger",
      "@acme/billing-ui",
    ])("skips %s: framework names and generic words are normal in company scopes", (name) => {
      expect(npm(name)).toBeUndefined();
    });
  });

  describe("affix", () => {
    it.each([
      ["npm", "lodash-js", "lodash"],
      ["npm", "jquery.js", "jquery"],
      ["npm", "node-lodash", "lodash"],
      ["pypi", "python-requests", "requests"],
      ["pypi", "py-numpy", "numpy"],
      ["pypi", "pyrequests", "requests"],
      ["pypi", "requests-python", "requests"],
    ] as const)("%s %s looks like %s", (ecosystem, name, target) => {
      expect(findLookalike(ecosystem, name)).toEqual({ target, reason: "affix" });
    });

    it("ignores affixes around very short names", () => {
      expect(npm("node-ms")).toBeUndefined();
      expect(npm("qs-js")).toBeUndefined();
    });
  });

  describe("typo", () => {
    it.each([
      ["npm", "expresss", "express"],
      ["npm", "expres", "express"],
      ["npm", "lodahs", "lodash"],
      ["npm", "axois", "axios"],
      ["npm", "@bable/core", "@babel/core"],
      ["pypi", "reqeusts", "requests"],
      ["pypi", "requets", "requests"],
      ["pypi", "numpyy", "numpy"],
      ["pypi", "djangoo", "django"],
    ] as const)("%s %s is a typo of %s", (ecosystem, name, target) => {
      expect(findLookalike(ecosystem, name)).toEqual({ target, reason: "typo", distance: 1 });
    });

    it("allows two edits for long names", () => {
      expect(npm("webpak-dev-servr")).toEqual({
        target: "webpack-dev-server",
        reason: "typo",
        distance: 2,
      });
    });

    it.each(["ms", "qs", "cors", "yup", "mss", "cosr", "yupp"])(
      "never flags short names like %s",
      (name) => {
        expect(npm(name)).toBeUndefined();
      },
    );

    it("judges the part that differs, not the whole name", () => {
      // Long shared prefix, short differing word: siblings, not typos.
      expect(pypi("mypy-boto3-emr")).toBeUndefined();
      expect(npm("eslint-plugin-xyz")).toBeUndefined();
    });

    it("ignores names that differ only in a version number", () => {
      expect(npm("vue3-router")).toBeUndefined();
    });
  });

  it("leaves ordinary unpopular names alone", () => {
    for (const name of ["my-company-billing-helpers", "left-pad", "carded", "some-internal-tool"]) {
      expect(npm(name), name).toBeUndefined();
    }
    for (const name of ["my-company-billing-helpers", "carded", "acme-data-pipeline"]) {
      expect(pypi(name), name).toBeUndefined();
    }
  });

  it("prefers separator over the other checks", () => {
    // `react.dom` is also one edit from `react-dom`. The more specific reason wins.
    expect(npm("react.dom")?.reason).toBe("separator");
  });

  it("returns undefined for empty input", () => {
    expect(npm("")).toBeUndefined();
    expect(pypi("   ")).toBeUndefined();
  });

  it("is fast enough to run on every package", () => {
    const names = Array.from(
      { length: 1000 },
      (_, i) => `package-number-${i}-${"x".repeat(i % 12)}`,
    );
    const ecosystems: Ecosystem[] = ["npm", "pypi"];
    for (const ecosystem of ecosystems) findLookalike(ecosystem, "warm-up-the-index");

    const started = performance.now();
    for (const [i, name] of names.entries()) findLookalike(ecosystems[i % 2] ?? "npm", name);
    // Generous bound: under 1ms a call even on a loaded CI runner.
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
