import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchJson, settleLookup, USER_AGENT } from "../../src/registries/http.js";
import { VERSION } from "../../src/version.js";
import { fakeFetch } from "./fake-fetch.js";

const ENDPOINT = "https://registry.example/pkg";

/** Let backoff sleeps and timeouts run instantly. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return promise;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("fetchJson", () => {
  it("returns parsed JSON on success", async () => {
    const fake = fakeFetch({ [ENDPOINT]: { json: { hello: "world" } } });
    const result = await settle(fetchJson<unknown>(ENDPOINT, { fetch: fake.fetch }));
    expect(result).toEqual({ ok: true, status: 200, data: { hello: "world" } });
  });

  it("identifies itself with a carded User-Agent and asks for JSON", async () => {
    const fake = fakeFetch({ [ENDPOINT]: { json: {} } });
    await settle(fetchJson(ENDPOINT, { fetch: fake.fetch }));

    const headers = new Headers(fake.calls[0]?.init?.headers);
    expect(headers.get("user-agent")).toBe(USER_AGENT);
    expect(USER_AGENT).toBe(`carded/${VERSION} (+https://github.com/abdullahafaq/carded)`);
    expect(headers.get("accept")).toBe("application/json");
  });

  it("returns a 404 straight away without retrying", async () => {
    const fake = fakeFetch({ [ENDPOINT]: { status: 404 } });
    const result = await settle(fetchJson(ENDPOINT, { fetch: fake.fetch }));

    expect(result).toEqual({ ok: false, status: 404, error: "returned HTTP 404" });
    expect(fake.count(ENDPOINT)).toBe(1);
  });

  it("does not retry other 4xx answers", async () => {
    const fake = fakeFetch({ [ENDPOINT]: { status: 403 } });
    const result = await settle(fetchJson(ENDPOINT, { fetch: fake.fetch }));

    expect(result).toMatchObject({ ok: false, status: 403 });
    expect(fake.count(ENDPOINT)).toBe(1);
  });

  it("retries a 503 and returns the later success", async () => {
    const fake = fakeFetch({ [ENDPOINT]: [{ status: 503 }, { json: { ok: 1 } }] });
    const result = await settle(fetchJson(ENDPOINT, { fetch: fake.fetch }));

    expect(result).toEqual({ ok: true, status: 200, data: { ok: 1 } });
    expect(fake.count(ENDPOINT)).toBe(2);
  });

  it("retries a 429", async () => {
    const fake = fakeFetch({ [ENDPOINT]: [{ status: 429 }, { json: [] }] });
    const result = await settle(fetchJson(ENDPOINT, { fetch: fake.fetch }));

    expect(result.ok).toBe(true);
    expect(fake.count(ENDPOINT)).toBe(2);
  });

  it("gives up after the retry budget and reports the last status", async () => {
    const fake = fakeFetch({ [ENDPOINT]: { status: 502 } });
    const result = await settle(fetchJson(ENDPOINT, { fetch: fake.fetch, retries: 2 }));

    expect(result).toEqual({ ok: false, status: 502, error: "returned HTTP 502" });
    expect(fake.count(ENDPOINT)).toBe(3);
  });

  it("waits longer before each retry", async () => {
    const fake = fakeFetch({ [ENDPOINT]: { status: 500 } });
    const pending = fetchJson(ENDPOINT, { fetch: fake.fetch, retries: 2 });

    await vi.advanceTimersByTimeAsync(0);
    expect(fake.count(ENDPOINT)).toBe(1);
    await vi.advanceTimersByTimeAsync(249);
    expect(fake.count(ENDPOINT)).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.count(ENDPOINT)).toBe(2);
    await vi.advanceTimersByTimeAsync(499);
    expect(fake.count(ENDPOINT)).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.count(ENDPOINT)).toBe(3);
    await pending;
  });

  it("retries network errors and names the cause", async () => {
    const fake = fakeFetch({ [ENDPOINT]: { networkError: "ENOTFOUND" } });
    const result = await settle(fetchJson(ENDPOINT, { fetch: fake.fetch, retries: 1 }));

    expect(result).toEqual({ ok: false, status: 0, error: "could not be reached (ENOTFOUND)" });
    expect(fake.count(ENDPOINT)).toBe(2);
  });

  it("times out a request that never answers, without retrying it", async () => {
    const fake = fakeFetch({ [ENDPOINT]: "hang" });
    const result = await settle(fetchJson(ENDPOINT, { fetch: fake.fetch, timeoutMs: 1500 }));

    expect(result).toEqual({ ok: false, status: 0, error: "timed out after 1500ms" });
    expect(fake.count(ENDPOINT)).toBe(1);
  });

  it("uses a 10 second timeout by default", async () => {
    const fake = fakeFetch({ [ENDPOINT]: "hang" });
    const result = await settle(fetchJson(ENDPOINT, { fetch: fake.fetch }));
    expect(result).toMatchObject({ error: "timed out after 10000ms" });
  });

  it("reports invalid JSON without retrying", async () => {
    const fake = fakeFetch({ [ENDPOINT]: { text: "<html>oops</html>" } });
    const result = await settle(fetchJson(ENDPOINT, { fetch: fake.fetch }));

    expect(result).toEqual({ ok: false, status: 200, error: "returned invalid JSON" });
    expect(fake.count(ENDPOINT)).toBe(1);
  });

  it("stops when the caller cancels", async () => {
    const fake = fakeFetch({ [ENDPOINT]: "hang" });
    const controller = new AbortController();
    const pending = fetchJson(ENDPOINT, { fetch: fake.fetch, signal: controller.signal });

    controller.abort();
    const result = await settle(pending);
    expect(result).toEqual({ ok: false, status: 0, error: "request was cancelled" });
    expect(fake.count(ENDPOINT)).toBe(1);
  });

  it("does not start a request when the signal is already aborted", async () => {
    const fake = fakeFetch({ [ENDPOINT]: { json: {} } });
    const result = await settle(
      fetchJson(ENDPOINT, { fetch: fake.fetch, signal: AbortSignal.abort() }),
    );

    expect(result).toMatchObject({ ok: false, error: "request was cancelled" });
    expect(fake.count(ENDPOINT)).toBe(0);
  });

  it("catches a fetch that throws synchronously", async () => {
    const throwing = () => {
      throw new Error("boom");
    };
    const result = await settle(fetchJson(ENDPOINT, { fetch: throwing, retries: 0 }));
    expect(result).toEqual({ ok: false, status: 0, error: "could not be reached (boom)" });
  });
});

describe("settleLookup", () => {
  it("turns a thrown error into an error result", async () => {
    const result = await settleLookup("npm registry", async () => {
      throw new Error("kaboom");
    });
    expect(result).toEqual({
      status: "error",
      error: "npm registry lookup failed unexpectedly: kaboom",
    });
  });
});
