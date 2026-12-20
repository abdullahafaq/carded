import { describe, expect, it } from "vitest";
import type { ScanReport } from "../../src/core/types.js";
import { createColors, shouldUseColor } from "../../src/report/colors.js";
import { formatMarkdown } from "../../src/report/markdown.js";
import { formatDuration, formatPretty } from "../../src/report/pretty.js";
import { spec } from "../helpers.js";

const report: ScanReport = {
  version: "0.1.0",
  durationMs: 1400,
  summary: { total: 3, block: 1, warn: 1, pass: 1, unknown: 0, skipped: 0 },
  packages: [
    { spec: spec("left-pad"), verdict: "pass", findings: [] },
    {
      spec: spec("tiny|helper", { source: { file: "package.json", line: 20 } }),
      verdict: "warn",
      findings: [
        {
          id: "CD004",
          rule: "low-downloads",
          severity: "medium",
          title: "Only 31 downloads last week",
          detail: "Almost nobody uses this.",
        },
      ],
    },
    {
      spec: spec("expresss", { source: { file: "package.json", line: 12 } }),
      verdict: "block",
      findings: [
        {
          id: "CD001",
          rule: "not-found",
          severity: "critical",
          title: "Doesn't exist on npm",
          detail: "Nobody has published it.",
        },
      ],
    },
  ],
};

describe("formatPretty", () => {
  const plain = createColors(false);

  it("lists problems worst first, with locations", () => {
    const text = formatPretty(report, { colors: plain, sources: ["package.json"] });
    expect(text).toContain("checking 3 packages from package.json");
    expect(text.indexOf("expresss")).toBeLessThan(text.indexOf("tiny|helper"));
    expect(text).toContain("package.json:12");
    expect(text).not.toContain("left-pad");
    expect(text).toContain("1 passed · 1 blocked · 1 warning · 1.4s");
  });

  it("shows passing packages and details when asked", () => {
    const text = formatPretty(report, { colors: plain, showPassing: true, details: true });
    expect(text).toContain("left-pad");
    expect(text).toContain("Nobody has published it.");
  });

  it("says all clear when there is nothing to worry about", () => {
    const clean: ScanReport = {
      ...report,
      summary: { total: 1, block: 0, warn: 0, pass: 1, unknown: 0, skipped: 0 },
      packages: [{ spec: spec("left-pad"), verdict: "pass", findings: [] }],
    };
    expect(formatPretty(clean, { colors: plain })).toContain("All clear.");
  });

  it("drops the header and advice when quiet", () => {
    const text = formatPretty(report, { colors: plain, quiet: true });
    expect(text).not.toContain("checking");
    expect(text).not.toContain("Don't install");
  });
});

describe("formatMarkdown", () => {
  it("renders a table of problems and escapes pipes", () => {
    const md = formatMarkdown(report);
    expect(md).toContain("**1 package blocked.**");
    expect(md).toContain("| Block | `expresss` (npm) | package.json:12 |");
    expect(md).toContain("tiny\\|helper");
    expect(md).not.toContain("left-pad");
  });
});

describe("colors", () => {
  it("follows NO_COLOR and FORCE_COLOR", () => {
    expect(shouldUseColor({ isTTY: true }, { NO_COLOR: "1" })).toBe(false);
    expect(shouldUseColor({ isTTY: false }, { FORCE_COLOR: "1" })).toBe(true);
    expect(shouldUseColor({ isTTY: true }, {})).toBe(true);
    expect(shouldUseColor({ isTTY: false }, {})).toBe(false);
  });

  it("formats durations", () => {
    expect(formatDuration(250)).toBe("250ms");
    expect(formatDuration(1400)).toBe("1.4s");
  });
});
