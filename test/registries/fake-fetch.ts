import { readFileSync } from "node:fs";
import type { FetchLike } from "../../src/registries/http.js";

/**
 * What a fake endpoint does: answer with JSON or raw text, throw like a dead network,
 * or never answer (until the request is aborted).
 */
export type Reply =
  { status?: number; json?: unknown; text?: string } | { networkError: string } | "hang";

export interface FakeFetch {
  fetch: FetchLike;
  /** Every request, in order. */
  calls: Array<{ url: string; init: RequestInit | undefined }>;
  /** How many times a URL was requested. */
  count(url: string): number;
}

/**
 * A `fetch` that serves canned replies by exact URL. A list of replies is served in order, the
 * last one repeating. Unknown URLs get a 404, the same as a registry would.
 */
export function fakeFetch(routes: Record<string, Reply | Reply[]>): FakeFetch {
  const calls: FakeFetch["calls"] = [];
  const counts = new Map<string, number>();

  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const served = counts.get(url) ?? 0;
    counts.set(url, served + 1);

    const route = routes[url];
    const reply = Array.isArray(route) ? route[Math.min(served, route.length - 1)] : route;
    return respond(reply ?? { status: 404, json: { error: "Not found" } }, init);
  };

  return { fetch, calls, count: (url) => counts.get(url) ?? 0 };
}

function respond(reply: Reply, init: RequestInit | undefined): Promise<Response> {
  if (reply === "hang") {
    return new Promise((_, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("This operation was aborted", "AbortError")),
      );
    });
  }
  if ("networkError" in reply) {
    return Promise.reject(new TypeError("fetch failed", { cause: { code: reply.networkError } }));
  }
  const body = reply.text ?? JSON.stringify(reply.json ?? {});
  return Promise.resolve(
    new Response(body, {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json" },
    }),
  );
}

/** Load a trimmed real registry response from `test/fixtures/registries`. */
export function fixture(name: string): unknown {
  const url = new URL(`../fixtures/registries/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}
