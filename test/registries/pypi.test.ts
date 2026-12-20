import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LookupResult, RegistryInfo } from "../../src/core/types.js";
import { createPypiClient, normalizePypiName } from "../../src/registries/pypi.js";
import { fakeFetch, fixture, type Reply } from "./fake-fetch.js";

function projectUrl(name: string): string {
  return `https://pypi.org/pypi/${name}/json`;
}

function statsUrl(name: string): string {
  return `https://pypistats.org/api/packages/${name}/recent`;
}

function file(uploaded: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { upload_time_iso_8601: uploaded, yanked: false, yanked_reason: null, ...extra };
}

/** Smallest project document the client accepts. */
function project(
  info: Record<string, unknown>,
  releases: Record<string, unknown> = { "1.0.0": [file("2024-01-01T00:00:00Z")] },
): Record<string, unknown> {
  return { info: { name: "demo", version: "1.0.0", ...info }, releases };
}

async function lookup(
  name: string,
  routes: Record<string, Reply | Reply[]>,
): Promise<{ result: LookupResult; calls: string[] }> {
  const fake = fakeFetch(routes);
  const client = createPypiClient({ fetch: fake.fetch });
  const pending = client.lookup(name);
  await vi.runAllTimersAsync();
  return { result: await pending, calls: fake.calls.map((call) => call.url) };
}

function expectFound(result: LookupResult): RegistryInfo {
  if (result.status !== "found") throw new Error(`expected found, got ${JSON.stringify(result)}`);
  return result.info;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createPypiClient", () => {
  it("reads a real project document", async () => {
    const { result } = await lookup("requests", {
      [projectUrl("requests")]: { json: fixture("pypi-requests.json") },
      [statsUrl("requests")]: {
        json: { data: { last_day: 1, last_week: 350384793, last_month: 2 }, package: "requests" },
      },
    });

    expect(expectFound(result)).toEqual({
      ecosystem: "pypi",
      name: "requests",
      description: "Python HTTP for Humans.",
      createdAt: new Date("2011-02-14T08:49:42.641660Z"),
      latestVersion: "2.34.2",
      versions: ["0.0.1", "0.2.0", "2.32.0", "2.34.2"],
      weeklyDownloads: 350384793,
      repositoryUrl: "https://github.com/psf/requests",
      installScripts: undefined,
      deprecated: undefined,
    });
  });

  it("normalizes the name for both requests (PEP 503)", async () => {
    const { result, calls } = await lookup("Zope_Interface", {
      [projectUrl("zope-interface")]: { json: project({ name: "zope.interface" }) },
      [statsUrl("zope-interface")]: { json: { data: { last_week: 11513555 } } },
    });

    expect(calls).toEqual([projectUrl("zope-interface"), statsUrl("zope-interface")]);
    expect(expectFound(result)).toMatchObject({
      name: "zope.interface",
      weeklyDownloads: 11513555,
    });
  });

  it("returns not-found for a 404 without retrying", async () => {
    const { result, calls } = await lookup("nope", {
      [projectUrl("nope")]: { status: 404, json: { message: "Not Found" } },
    });

    expect(result).toEqual({ status: "not-found" });
    expect(calls.filter((url) => url === projectUrl("nope"))).toHaveLength(1);
  });

  it("treats a project with no releases as not-found", async () => {
    const { result } = await lookup("empty", {
      [projectUrl("empty")]: { json: { info: { name: "empty", version: "" }, releases: {} } },
    });
    expect(result).toEqual({ status: "not-found", unpublished: true });
  });

  it("retries a 503 and then succeeds", async () => {
    const { result, calls } = await lookup("flaky", {
      [projectUrl("flaky")]: [{ status: 503 }, { status: 503 }, { json: project({}) }],
    });
    expect(result.status).toBe("found");
    expect(calls.filter((url) => url === projectUrl("flaky"))).toHaveLength(3);
  });

  it("returns an error when PyPI cannot be reached", async () => {
    const { result } = await lookup("offline", {
      [projectUrl("offline")]: { networkError: "ECONNRESET" },
    });
    expect(result).toEqual({ status: "error", error: "PyPI could not be reached (ECONNRESET)" });
  });

  it("returns an error when PyPI times out", async () => {
    const fake = fakeFetch({ [projectUrl("slow")]: "hang" });
    const client = createPypiClient({ fetch: fake.fetch, timeoutMs: 2500 });
    const pending = client.lookup("slow");
    await vi.runAllTimersAsync();

    expect(await pending).toEqual({ status: "error", error: "PyPI timed out after 2500ms" });
  });

  it("returns an error when the document has no info block", async () => {
    const { result } = await lookup("broken", {
      [projectUrl("broken")]: { json: { releases: {} } },
    });
    expect(result).toEqual({
      status: "error",
      error: "PyPI sent a response carded could not read",
    });
  });

  it("uses the earliest upload across every release as the creation date", async () => {
    const { result } = await lookup("demo", {
      [projectUrl("demo")]: {
        json: project(
          { version: "2.0.0" },
          {
            "1.0.0": [file("2021-06-01T00:00:00Z"), file("2021-05-01T12:00:00Z")],
            "0.1.0": [],
            "2.0.0": [file("2023-01-01T00:00:00Z")],
            "0.0.1": [{ upload_time: "2020-03-04T05:06:07", yanked: false }],
          },
        ),
      },
    });
    // The last file only has the zone-less `upload_time`, which PyPI stores in UTC.
    expect(expectFound(result).createdAt).toEqual(new Date("2020-03-04T05:06:07Z"));
  });

  it("marks the package deprecated when every file of the latest release is yanked", async () => {
    const { result } = await lookup("demo", {
      [projectUrl("demo")]: {
        json: project(
          {},
          {
            "1.0.0": [
              file("2024-01-01T00:00:00Z", { yanked: true, yanked_reason: null }),
              file("2024-01-01T00:00:00Z", { yanked: true, yanked_reason: "broken build" }),
            ],
          },
        ),
      },
    });
    expect(expectFound(result).deprecated).toBe("broken build");
  });

  it('says "yanked" when no reason was given', async () => {
    const yanked = file("2024-01-01T00:00:00Z", { yanked: true });
    const { result } = await lookup("demo", {
      [projectUrl("demo")]: { json: project({}, { "1.0.0": [yanked] }) },
    });
    expect(expectFound(result).deprecated).toBe("yanked");
  });

  it("does not mark a release with some files still available", async () => {
    const { result } = await lookup("demo", {
      [projectUrl("demo")]: {
        json: project(
          {},
          {
            "1.0.0": [file("2024-01-01T00:00:00Z", { yanked: true }), file("2024-01-01T00:00:00Z")],
          },
        ),
      },
    });
    expect(expectFound(result).deprecated).toBeUndefined();
  });

  it("ignores yanked older releases", async () => {
    const { result } = await lookup("requests", {
      [projectUrl("requests")]: { json: fixture("pypi-requests.json") },
    });
    expect(expectFound(result).deprecated).toBeUndefined();
  });

  it("falls back to `urls` when `releases` is missing", async () => {
    const { result } = await lookup("demo", {
      [projectUrl("demo")]: {
        json: {
          info: { name: "demo", version: "3.0.0" },
          urls: [file("2025-01-01T00:00:00Z", { yanked: true, yanked_reason: "oops" })],
        },
      },
    });
    expect(expectFound(result)).toMatchObject({
      versions: ["3.0.0"],
      createdAt: new Date("2025-01-01T00:00:00Z"),
      deprecated: "oops",
    });
  });

  it("leaves weeklyDownloads undefined when pypistats fails", async () => {
    const { result, calls } = await lookup("demo", {
      [projectUrl("demo")]: { json: project({}) },
      [statsUrl("demo")]: { status: 429 },
    });

    expect(expectFound(result).weeklyDownloads).toBeUndefined();
    expect(calls.filter((url) => url === statsUrl("demo"))).toHaveLength(2);
  });

  it("leaves weeklyDownloads undefined when pypistats has no data for the name", async () => {
    const { result } = await lookup("demo", {
      [projectUrl("demo")]: { json: project({}) },
      [statsUrl("demo")]: { status: 404 },
    });
    expect(expectFound(result).weeklyDownloads).toBeUndefined();
  });

  it("refuses names that are not valid project names without making a request", async () => {
    const { result, calls } = await lookup("../etc", {});
    expect(result).toEqual({ status: "error", error: '"../etc" is not a valid PyPI name' });
    expect(calls).toEqual([]);
  });

  it("uses custom registry and stats URLs", async () => {
    const fake = fakeFetch({
      "https://mirror.internal/pypi/demo/json": { json: project({}) },
      "https://stats.internal/demo/recent": { json: { data: { last_week: 9 } } },
    });
    const client = createPypiClient({
      fetch: fake.fetch,
      registryUrl: "https://mirror.internal/",
      statsUrl: "https://stats.internal",
    });
    const pending = client.lookup("demo");
    await vi.runAllTimersAsync();

    expect(expectFound(await pending).weeklyDownloads).toBe(9);
  });
});

describe("repository URLs", () => {
  async function repositoryOf(info: Record<string, unknown>): Promise<string | undefined> {
    const { result } = await lookup("demo", { [projectUrl("demo")]: { json: project(info) } });
    return expectFound(result).repositoryUrl;
  }

  it("prefers a labelled source link over the homepage", async () => {
    const url = await repositoryOf({
      project_urls: {
        Homepage: "https://github.com/org/website",
        Documentation: "https://demo.readthedocs.io",
        "Source Code": "https://github.com/org/demo",
      },
    });
    expect(url).toBe("https://github.com/org/demo");
  });

  it("matches labels regardless of case", async () => {
    const url = await repositoryOf({
      project_urls: { homepage: "https://numpy.org", source: "https://github.com/numpy/numpy" },
    });
    expect(url).toBe("https://github.com/numpy/numpy");
  });

  it("skips labelled links that are not on a code host", async () => {
    const url = await repositoryOf({
      project_urls: {
        Source: "https://example.com/download",
        Repository: "https://gitlab.com/g/r",
      },
    });
    expect(url).toBe("https://gitlab.com/g/r");
  });

  it("falls back to home_page", async () => {
    const url = await repositoryOf({ home_page: "https://codeberg.org/me/demo.git" });
    expect(url).toBe("https://codeberg.org/me/demo");
  });

  it("falls back to any project URL on a code host, trimmed to the repo", async () => {
    const url = await repositoryOf({
      project_urls: { Issues: "https://github.com/org/demo/issues" },
    });
    expect(url).toBe("https://github.com/org/demo");
  });

  it("returns undefined when nothing points at source code", async () => {
    const url = await repositoryOf({
      home_page: "https://demo.example",
      project_urls: { Docs: "https://demo.readthedocs.io", Bad: 42 },
    });
    expect(url).toBeUndefined();
  });
});

describe("normalizePypiName", () => {
  it.each([
    ["requests", "requests"],
    ["Django", "django"],
    ["zope.interface", "zope-interface"],
    ["Zope_Interface", "zope-interface"],
    ["some__weird.-_name", "some-weird-name"],
  ])("normalizes %s to %s", (name, expected) => {
    expect(normalizePypiName(name)).toBe(expected);
  });
});
