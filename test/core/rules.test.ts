import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../../src/core/config.js";
import {
  brandNew,
  deprecated,
  formatAge,
  hasVersion,
  installScript,
  lookalike,
  lowDownloads,
  noRepository,
  notFound,
  type RuleContext,
  runRules,
  versionNotFound,
} from "../../src/core/rules.js";
import { daysAgo, info, NOW, spec } from "../helpers.js";

function ctx(overrides: Partial<RuleContext> = {}): RuleContext {
  return {
    spec: spec("some-package"),
    info: info(),
    config: DEFAULT_CONFIG,
    now: NOW,
    ...overrides,
  };
}

describe("a healthy package", () => {
  it("has no findings", () => {
    expect(runRules(ctx())).toEqual([]);
  });
});

describe("CD001 not-found", () => {
  it("is critical and names the registry", () => {
    const finding = notFound(spec("reqeusts-toolkit", { ecosystem: "pypi" }));
    expect(finding).toMatchObject({ id: "CD001", severity: "critical" });
    expect(finding.title).toMatch(/^Doesn't exist on PyPI\./);
  });

  it("suggests the lookalike when there is one", () => {
    const finding = notFound(spec("expresss"), { target: "express", reason: "typo", distance: 1 });
    expect(finding.detail).toContain('Did you mean "express"?');
  });
});

describe("CD002 lookalike", () => {
  const match = { target: "express", reason: "typo", distance: 1 } as const;

  it("is high for an unproven package", () => {
    const finding = lookalike(ctx({ lookalike: match, info: info({ weeklyDownloads: 40 }) }));
    expect(finding).toMatchObject({ id: "CD002", severity: "high" });
    expect(finding?.title).toBe('Looks like "express", one typo away');
  });

  it("never blocks just because download stats are missing", () => {
    const old = lookalike(ctx({ lookalike: match, info: info({ weeklyDownloads: undefined }) }));
    expect(old?.severity).toBe("medium");
    const young = lookalike(
      ctx({ lookalike: match, info: info({ weeklyDownloads: undefined, createdAt: daysAgo(3) }) }),
    );
    expect(young?.severity).toBe("high");
  });

  it("still warns on an established typo, since typos earn downloads by accident", () => {
    expect(lookalike(ctx({ lookalike: match }))?.severity).toBe("medium");
  });

  it("is only low for an established package under another scope", () => {
    const scoped = { target: "redis", reason: "scope" } as const;
    expect(lookalike(ctx({ lookalike: scoped }))?.severity).toBe("low");
  });

  it("does nothing without a match", () => {
    expect(lookalike(ctx())).toBeUndefined();
  });
});

describe("CD003 brand-new", () => {
  it("is high under blockAgeDays", () => {
    const finding = brandNew(ctx({ info: info({ createdAt: daysAgo(2) }) }));
    expect(finding).toMatchObject({
      id: "CD003",
      severity: "high",
      title: "First published 2 days ago",
    });
  });

  it("is medium under minAgeDays", () => {
    expect(brandNew(ctx({ info: info({ createdAt: daysAgo(20) }) }))?.severity).toBe("medium");
  });

  it("ignores old packages and unknown dates", () => {
    expect(brandNew(ctx({ info: info({ createdAt: daysAgo(31) }) }))).toBeUndefined();
    expect(brandNew(ctx({ info: info({ createdAt: undefined }) }))).toBeUndefined();
  });
});

describe("CD004 low-downloads", () => {
  it("is medium for almost nothing", () => {
    expect(lowDownloads(ctx({ info: info({ weeklyDownloads: 31 }) }))).toMatchObject({
      severity: "medium",
      title: "Only 31 downloads last week",
    });
  });

  it("is low for a small but real audience", () => {
    expect(lowDownloads(ctx({ info: info({ weeklyDownloads: 300 }) }))?.severity).toBe("low");
  });

  it("stays quiet when stats are unknown", () => {
    expect(lowDownloads(ctx({ info: info({ weeklyDownloads: undefined }) }))).toBeUndefined();
  });

  it("uses singular for one download", () => {
    expect(lowDownloads(ctx({ info: info({ weeklyDownloads: 1 }) }))?.title).toBe(
      "Only 1 download last week",
    );
  });
});

describe("CD005 install-script", () => {
  it("is medium on an established package", () => {
    const finding = installScript(ctx({ info: info({ installScripts: ["postinstall"] }) }));
    expect(finding).toMatchObject({ id: "CD005", severity: "medium" });
    expect(finding?.title).toContain("postinstall");
  });

  it("is high on a new package", () => {
    const finding = installScript(
      ctx({ info: info({ installScripts: ["preinstall"], createdAt: daysAgo(10) }) }),
    );
    expect(finding?.severity).toBe("high");
  });

  it("ignores packages without install scripts", () => {
    expect(installScript(ctx({ info: info({ installScripts: [] }) }))).toBeUndefined();
  });
});

describe("CD006, CD007, CD008", () => {
  it("flags a missing repository as low", () => {
    expect(noRepository(ctx({ info: info({ repositoryUrl: undefined }) }))?.severity).toBe("low");
  });

  it("flags deprecation and trims long messages", () => {
    const finding = deprecated(ctx({ info: info({ deprecated: "x".repeat(200) }) }));
    expect(finding?.severity).toBe("medium");
    expect(finding?.title.length).toBeLessThan(100);
  });

  it("flags a pinned version that was never published", () => {
    const finding = versionNotFound(ctx({ spec: spec("some-package", { exactVersion: "9.9.9" }) }));
    expect(finding).toMatchObject({
      id: "CD008",
      severity: "high",
      title: "Version 9.9.9 doesn't exist",
    });
    expect(finding?.detail).toContain("The latest is 2.1.0");
  });

  it("treats PyPI versions the PEP 440 way", () => {
    expect(hasVersion("pypi", ["2.0", "3.1.0"], "2")).toBe(true);
    expect(hasVersion("pypi", ["3.1.0"], "3.1")).toBe(true);
    expect(hasVersion("pypi", ["3.1.0"], "3.2")).toBe(false);
    expect(hasVersion("npm", ["2.0.0"], "2.0")).toBe(false);
  });

  it("accepts a pinned version that exists", () => {
    expect(versionNotFound(ctx({ spec: spec("x", { exactVersion: "2.0.0" }) }))).toBeUndefined();
  });
});

describe("formatAge", () => {
  it("reads naturally", () => {
    expect(formatAge(0.01)).toBe("less than an hour ago");
    expect(formatAge(0.1)).toBe("2 hours ago");
    expect(formatAge(1)).toBe("1 day ago");
    expect(formatAge(6.9)).toBe("6 days ago");
  });
});
