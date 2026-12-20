import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LookupResult, RegistryInfo } from "../../src/core/types.js";
import { createNpmClient, encodePackageName } from "../../src/registries/npm.js";
import { fakeFetch, fixture, type Reply } from "./fake-fetch.js";

const REGISTRY = "https://registry.npmjs.org";
const DOWNLOADS = "https://api.npmjs.org/downloads/point/last-week";

function docUrl(path: string): string {
  return `${REGISTRY}/${path}`;
}

function statsUrl(path: string): string {
  return `${DOWNLOADS}/${path}`;
}

/** Smallest packument the client accepts, with overrides for the latest version's manifest. */
function packument(name: string, latest: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name,
    "dist-tags": { latest: "1.0.0" },
    versions: {
      "0.9.0": { name, version: "0.9.0" },
      "1.0.0": { name, version: "1.0.0", ...latest },
    },
    time: { created: "2024-01-02T03:04:05.000Z", "1.0.0": "2024-02-01T00:00:00.000Z" },
  };
}

async function lookup(
  name: string,
  routes: Record<string, Reply | Reply[]>,
): Promise<{ result: LookupResult; calls: string[] }> {
  const fake = fakeFetch(routes);
  const client = createNpmClient({ fetch: fake.fetch });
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

describe("createNpmClient", () => {
  it("reads a real package document", async () => {
    const { result } = await lookup("left-pad", {
      [docUrl("left-pad")]: { json: fixture("npm-left-pad.json") },
      [statsUrl("left-pad")]: { json: { downloads: 2097780, package: "left-pad" } },
    });

    expect(expectFound(result)).toEqual({
      ecosystem: "npm",
      name: "left-pad",
      description: "String left pad",
      createdAt: new Date("2014-03-14T09:09:20.762Z"),
      latestVersion: "1.3.0",
      versions: ["1.2.0", "1.3.0"],
      weeklyDownloads: 2097780,
      repositoryUrl: "https://github.com/stevemao/left-pad",
      installScripts: [],
      deprecated: "use String.prototype.padStart()",
    });
  });

  it("asks for the document and the download count at the same time", async () => {
    const fake = fakeFetch({ [docUrl("x")]: "hang", [statsUrl("x")]: "hang" });
    const client = createNpmClient({ fetch: fake.fetch, timeoutMs: 1000 });
    const pending = client.lookup("x");

    await vi.advanceTimersByTimeAsync(0);
    expect(fake.calls.map((call) => call.url)).toEqual([docUrl("x"), statsUrl("x")]);
    await vi.runAllTimersAsync();
    await pending;
  });

  it("returns not-found for a 404", async () => {
    const { result } = await lookup("this-package-does-not-exist", {
      [docUrl("this-package-does-not-exist")]: { status: 404, json: { error: "Not found" } },
    });
    expect(result).toEqual({ status: "not-found" });
  });

  it("does not retry a 404", async () => {
    const { calls } = await lookup("missing", { [docUrl("missing")]: { status: 404 } });
    expect(calls.filter((url) => url === docUrl("missing"))).toHaveLength(1);
  });

  it("treats an unpublished package as not-found", async () => {
    const { result } = await lookup("gone", {
      [docUrl("gone")]: {
        json: {
          _id: "gone",
          name: "gone",
          time: {
            created: "2020-01-01T00:00:00.000Z",
            modified: "2020-01-02T00:00:00.000Z",
            unpublished: { time: "2020-01-02T00:00:00.000Z", versions: ["1.0.0"] },
          },
        },
      },
    });
    expect(result).toEqual({ status: "not-found", unpublished: true });
  });

  it("treats a document with an empty versions map as not-found", async () => {
    const { result } = await lookup("empty", {
      [docUrl("empty")]: { json: { name: "empty", versions: {} } },
    });
    expect(result).toEqual({ status: "not-found", unpublished: true });
  });

  it("retries a 503 and then succeeds", async () => {
    const { result, calls } = await lookup("flaky", {
      [docUrl("flaky")]: [{ status: 503 }, { json: packument("flaky") }],
    });
    expect(result.status).toBe("found");
    expect(calls.filter((url) => url === docUrl("flaky"))).toHaveLength(2);
  });

  it("returns an error when the registry keeps failing", async () => {
    const { result } = await lookup("down", { [docUrl("down")]: { status: 500 } });
    expect(result).toEqual({ status: "error", error: "npm registry returned HTTP 500" });
  });

  it("returns an error when the registry times out", async () => {
    const fake = fakeFetch({ [docUrl("slow")]: "hang" });
    const client = createNpmClient({ fetch: fake.fetch, timeoutMs: 10000 });
    const pending = client.lookup("slow");
    await vi.runAllTimersAsync();

    expect(await pending).toEqual({
      status: "error",
      error: "npm registry timed out after 10000ms",
    });
  });

  it("returns an error for a response that is not an object", async () => {
    const { result } = await lookup("weird", { [docUrl("weird")]: { json: ["not", "a", "doc"] } });
    expect(result).toEqual({
      status: "error",
      error: "npm registry sent a response carded could not read",
    });
  });

  it("encodes the slash in scoped names", async () => {
    const { result, calls } = await lookup("@types/node", {
      [docUrl("@types%2fnode")]: { json: packument("@types/node") },
      [statsUrl("@types%2fnode")]: { json: { downloads: 740093282 } },
    });

    expect(calls).toContain(docUrl("@types%2fnode"));
    expect(expectFound(result)).toMatchObject({ name: "@types/node", weeklyDownloads: 740093282 });
  });

  it("keeps the case of the name, because the npm registry is case-sensitive", async () => {
    const { calls } = await lookup("JSONStream", {
      [docUrl("JSONStream")]: { json: packument("JSONStream") },
    });
    expect(calls).toContain(docUrl("JSONStream"));
  });

  it("leaves weeklyDownloads undefined when the stats call fails", async () => {
    const { result, calls } = await lookup("quiet", {
      [docUrl("quiet")]: { json: packument("quiet") },
      [statsUrl("quiet")]: { status: 503 },
    });

    const info = expectFound(result);
    expect(info.weeklyDownloads).toBeUndefined();
    expect(info.latestVersion).toBe("1.0.0");
    // Stats get one retry, not the full budget.
    expect(calls.filter((url) => url === statsUrl("quiet"))).toHaveLength(2);
  });

  it("ignores a download count that is not a number", async () => {
    const { result } = await lookup("odd", {
      [docUrl("odd")]: { json: packument("odd") },
      [statsUrl("odd")]: { json: { downloads: "lots" } },
    });
    expect(expectFound(result).weeklyDownloads).toBeUndefined();
  });

  it("lists only the install-time scripts of the latest version", async () => {
    const { result } = await lookup("native", {
      [docUrl("native")]: {
        json: packument("native", {
          scripts: {
            preinstall: "node check.js",
            postinstall: "node install.js",
            test: "vitest",
            prepare: "tsc",
            install: "",
          },
        }),
      },
    });
    expect(expectFound(result).installScripts).toEqual(["preinstall", "postinstall"]);
  });

  it("reads deprecation from the latest version only", async () => {
    const doc = packument("old", { deprecated: "use new-thing instead" });
    const { result } = await lookup("old", { [docUrl("old")]: { json: doc } });
    expect(expectFound(result).deprecated).toBe("use new-thing instead");
  });

  it("does not crash on hostile shapes", async () => {
    const { result } = await lookup("evil", {
      [docUrl("evil")]: {
        json: {
          name: 42,
          "dist-tags": { latest: "constructor" },
          versions: { "1.0.0": "not an object" },
          time: { created: "not a date" },
          repository: { url: 7 },
        },
      },
    });

    expect(expectFound(result)).toMatchObject({
      name: "evil",
      latestVersion: "constructor",
      versions: ["1.0.0"],
      createdAt: undefined,
      repositoryUrl: undefined,
      installScripts: [],
      deprecated: undefined,
    });
  });

  it("refuses names that could never exist without making a request", async () => {
    const { result, calls } = await lookup("..", {});
    expect(result).toEqual({ status: "error", error: '".." is not a valid npm name' });
    expect(calls).toEqual([]);
  });

  it("uses custom registry and downloads URLs", async () => {
    const fake = fakeFetch({
      "https://npm.internal/pkg": { json: packument("pkg") },
      "https://stats.internal/pkg": { json: { downloads: 5 } },
    });
    const client = createNpmClient({
      fetch: fake.fetch,
      registryUrl: "https://npm.internal/",
      downloadsUrl: "https://stats.internal",
    });
    const pending = client.lookup("pkg");
    await vi.runAllTimersAsync();

    expect(expectFound(await pending).weeklyDownloads).toBe(5);
  });
});

describe("repository URLs", () => {
  async function repositoryOf(repository: unknown): Promise<string | undefined> {
    const { result } = await lookup("repo", {
      [docUrl("repo")]: { json: packument("repo", { repository }) },
    });
    return expectFound(result).repositoryUrl;
  }

  it.each([
    ["git+https://github.com/user/repo.git", "https://github.com/user/repo"],
    ["git+ssh://git@github.com/user/repo.git", "https://github.com/user/repo"],
    ["git://github.com/user/repo.git", "https://github.com/user/repo"],
    ["git@github.com:user/repo.git", "https://github.com/user/repo"],
    ["https://github.com/user/repo/tree/main/packages/core", "https://github.com/user/repo"],
    ["github:user/repo", "https://github.com/user/repo"],
    ["gitlab:group/repo", "https://gitlab.com/group/repo"],
    ["user/repo", "https://github.com/user/repo"],
    ["https://gitlab.com/group/sub/repo/-/tree/main", "https://gitlab.com/group/sub/repo"],
    ["https://git.example.com/team/repo.git", "https://git.example.com/team/repo"],
  ])("normalizes %s", async (raw, expected) => {
    expect(await repositoryOf(raw)).toBe(expected);
    expect(await repositoryOf({ type: "git", url: raw })).toBe(expected);
  });

  it("falls back to the top-level repository field", async () => {
    const doc = { ...packument("repo"), repository: { url: "git+https://github.com/a/b.git" } };
    const { result } = await lookup("repo", { [docUrl("repo")]: { json: doc } });
    expect(expectFound(result).repositoryUrl).toBe("https://github.com/a/b");
  });

  it("drops values that are not repository links", async () => {
    expect(await repositoryOf("https://github.com")).toBeUndefined();
    expect(await repositoryOf("not a url at all")).toBeUndefined();
    expect(await repositoryOf("ftp://example.com/repo")).toBeUndefined();
  });
});

describe("encodePackageName", () => {
  it.each([
    ["left-pad", "left-pad"],
    ["@types/node", "@types%2fnode"],
    ["@scope/name.js", "@scope%2fname.js"],
  ])("encodes %s", (name, expected) => {
    expect(encodePackageName(name)).toBe(expected);
  });

  it.each(["", ".", "..", "@scope", "@scope/", "@/name", "a/b", "has space", "x".repeat(215)])(
    "rejects %j",
    (name) => {
      expect(encodePackageName(name)).toBeUndefined();
    },
  );
});
