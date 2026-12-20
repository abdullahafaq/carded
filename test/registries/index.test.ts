import { describe, expect, it } from "vitest";
import { createClients, normalizeName } from "../../src/registries/index.js";
import { fakeFetch } from "./fake-fetch.js";

describe("normalizeName", () => {
  it("lowercases npm names and nothing else", () => {
    expect(normalizeName("npm", "JSONStream")).toBe("jsonstream");
    expect(normalizeName("npm", "@Scope/Some_Pkg.js")).toBe("@scope/some_pkg.js");
  });

  it("applies PEP 503 to PyPI names", () => {
    expect(normalizeName("pypi", "Zope_Interface")).toBe("zope-interface");
    expect(normalizeName("pypi", "python--dateutil")).toBe("python-dateutil");
  });
});

describe("createClients", () => {
  it("returns one client per ecosystem", () => {
    const clients = createClients();
    expect(clients.npm.ecosystem).toBe("npm");
    expect(clients.pypi.ecosystem).toBe("pypi");
  });

  it("shares the injected fetch with both clients", async () => {
    const fake = fakeFetch({});
    const clients = createClients({ fetch: fake.fetch });

    expect(await clients.npm.lookup("nope")).toEqual({ status: "not-found" });
    expect(await clients.pypi.lookup("nope")).toEqual({ status: "not-found" });
    expect(fake.calls.map((call) => new URL(call.url).hostname)).toEqual([
      "registry.npmjs.org",
      "api.npmjs.org",
      "pypi.org",
      "pypistats.org",
    ]);
  });

  it("sends npm endpoint overrides to the npm client only", async () => {
    const fake = fakeFetch({});
    const clients = createClients({ fetch: fake.fetch, registryUrl: "https://npm.internal" });

    await clients.npm.lookup("a");
    await clients.pypi.lookup("b");
    expect(fake.calls.map((call) => call.url)).toContain("https://npm.internal/a");
    expect(fake.calls.map((call) => call.url)).toContain("https://pypi.org/pypi/b/json");
  });
});
