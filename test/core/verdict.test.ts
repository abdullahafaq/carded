import { describe, expect, it } from "vitest";
import type { Finding, Severity } from "../../src/core/types.js";
import { shouldFail, sortFindings, summarize, verdictFor } from "../../src/core/verdict.js";
import { spec } from "../helpers.js";

const f = (severity: Severity): Finding => ({
  id: "CD006",
  rule: "x",
  severity,
  title: severity,
  detail: "",
});

describe("verdictFor", () => {
  it.each([
    [[], "pass"],
    [[f("low")], "pass"],
    [[f("low"), f("medium")], "warn"],
    [[f("medium"), f("high")], "block"],
    [[f("critical")], "block"],
  ] as const)("%j -> %s", (findings, verdict) => {
    expect(verdictFor(findings)).toBe(verdict);
  });
});

describe("sortFindings", () => {
  it("puts the worst first", () => {
    expect(sortFindings([f("low"), f("critical"), f("medium")]).map((x) => x.severity)).toEqual([
      "critical",
      "medium",
      "low",
    ]);
  });
});

describe("summarize and shouldFail", () => {
  const summary = summarize([
    { spec: spec("a"), verdict: "block", findings: [] },
    { spec: spec("b"), verdict: "warn", findings: [] },
    { spec: spec("c"), verdict: "pass", findings: [] },
  ]);

  it("counts verdicts", () => {
    expect(summary).toEqual({ total: 3, block: 1, warn: 1, pass: 1, unknown: 0, skipped: 0 });
  });

  it("respects fail-on", () => {
    expect(shouldFail(summary, "block")).toBe(true);
    expect(shouldFail({ ...summary, block: 0 }, "block")).toBe(false);
    expect(shouldFail({ ...summary, block: 0 }, "warn")).toBe(true);
    expect(shouldFail(summary, "never")).toBe(false);
  });
});
