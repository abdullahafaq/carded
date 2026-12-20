import { describe, expect, it } from "vitest";
import { inspect } from "../../src/core/inspect.js";
import { daysAgo, fakeClient, info, NOW, spec } from "../helpers.js";

function clients(npmTable: Parameters<typeof fakeClient>[1], pypiTable = {}) {
  return { npm: fakeClient("npm", npmTable), pypi: fakeClient("pypi", pypiTable) };
}

describe("inspect", () => {
  it("blocks a made-up package and suggests the real one", async () => {
    const report = await inspect([spec("expresss")], { clients: clients({}), now: NOW });
    const [pkg] = report.packages;
    expect(pkg?.verdict).toBe("block");
    expect(pkg?.findings.map((f) => f.id)).toEqual(["CD001"]);
    expect(pkg?.lookalike?.target).toBe("express");
  });

  it("blocks a brand-new lookalike", async () => {
    const report = await inspect([spec("expresss")], {
      clients: clients({ expresss: info({ createdAt: daysAgo(2), weeklyDownloads: 12 }) }),
      now: NOW,
    });
    const ids = report.packages[0]?.findings.map((f) => f.id);
    expect(report.packages[0]?.verdict).toBe("block");
    expect(ids).toContain("CD002");
    expect(ids).toContain("CD003");
  });

  it("passes popular packages without a network call", async () => {
    const c = clients({});
    const report = await inspect([spec("react"), spec("requests", { ecosystem: "pypi" })], {
      clients: c,
      now: NOW,
    });
    expect(report.packages.map((p) => p.verdict)).toEqual(["pass", "pass"]);
    expect(c.npm.calls).toEqual([]);
    expect(c.pypi.calls).toEqual([]);
  });

  it("still checks a pinned version of a popular package", async () => {
    const report = await inspect([spec("react", { exactVersion: "99.0.0" })], {
      clients: clients({ react: info({ versions: ["18.3.1"], latestVersion: "18.3.1" }) }),
      now: NOW,
    });
    expect(report.packages[0]?.verdict).toBe("block");
    expect(report.packages[0]?.findings[0]?.id).toBe("CD008");
  });

  it("does not hold popular packages to the low-signal rules", async () => {
    const report = await inspect([spec("react", { exactVersion: "18.3.1" })], {
      clients: clients({
        react: info({
          versions: ["18.3.1"],
          installScripts: ["postinstall"],
          repositoryUrl: undefined,
        }),
      }),
      now: NOW,
    });
    expect(report.packages[0]?.verdict).toBe("pass");
  });

  it("looks each package up once, however often it appears", async () => {
    const c = clients({ "some-lib": info() }, { "some-py-lib": info() });
    const report = await inspect(
      [
        spec("some-lib"),
        spec("some-lib", { exactVersion: "2.0.0" }),
        spec("Some_Py.Lib", { ecosystem: "pypi" }),
        spec("some-py-lib", { ecosystem: "pypi" }),
      ],
      { clients: c, now: NOW },
    );
    expect(c.npm.calls).toHaveLength(1);
    expect(c.pypi.calls).toHaveLength(1);
    expect(report.packages).toHaveLength(4);
  });

  it("treats npm names as case-sensitive", async () => {
    const c = clients({ "some-lib": info(), "Some-Lib": info() });
    await inspect([spec("some-lib"), spec("Some-Lib")], { clients: c, now: NOW });
    expect(c.npm.calls).toEqual(["some-lib", "Some-Lib"]);
  });

  it("skips ignored packages", async () => {
    const c = clients({});
    const report = await inspect([spec("@acme/billing")], {
      clients: c,
      now: NOW,
      config: { ignore: ["@acme/*"] },
    });
    expect(report.packages[0]?.verdict).toBe("skipped");
    expect(c.npm.calls).toEqual([]);
  });

  it("reports registry errors as unknown, never as not-found", async () => {
    const report = await inspect([spec("some-lib")], {
      clients: clients({ "some-lib": { status: "error", error: "npm registry timed out" } }),
      now: NOW,
    });
    expect(report.packages[0]).toMatchObject({
      verdict: "unknown",
      reason: "npm registry timed out",
    });
    expect(report.summary.unknown).toBe(1);
  });

  it("keeps input order and fills the summary", async () => {
    const report = await inspect([spec("some-lib"), spec("nope-not-real-xyz")], {
      clients: clients({ "some-lib": info() }),
      now: NOW,
    });
    expect(report.packages.map((p) => p.spec.name)).toEqual(["some-lib", "nope-not-real-xyz"]);
    expect(report.summary).toMatchObject({ total: 2, pass: 1, block: 1 });
  });
});
