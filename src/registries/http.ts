/**
 * The one place carded talks HTTP. Every registry call goes through `fetchJson`, which adds a
 * timeout, a small retry budget and an honest User-Agent, and never throws.
 */

import type { LookupResult } from "../core/types.js";
import { VERSION } from "../version.js";

/** The subset of `fetch` carded uses. Tests pass a fake one. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpOptions {
  /** Defaults to the global `fetch`. */
  fetch?: FetchLike;
  /** Per-attempt timeout, covering both headers and body. Default 10000. */
  timeoutMs?: number;
  /** Extra attempts after the first one, for network errors, 429 and 5xx. Default 2. */
  retries?: number;
  userAgent?: string;
  /** Cancels the request and any pending retry. */
  signal?: AbortSignal;
}

/**
 * `status` is the HTTP status, or 0 when no response arrived (network error, timeout, cancel).
 * `error` is a short predicate meant to follow a subject, e.g. "timed out after 10000ms",
 * so callers can write `npm registry ${error}`.
 */
export type JsonResponse<T> =
  { ok: true; status: number; data: T } | { ok: false; status: number; error: string };

export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_RETRIES = 2;
export const USER_AGENT = `carded/${VERSION} (+https://github.com/abdullahafaq/carded)`;

const RETRY_DELAY_MS = 250;

interface Attempt<T> {
  response: JsonResponse<T>;
  retryable: boolean;
}

/**
 * GET a URL and parse the body as JSON.
 *
 * The parsed body is cast to `T`, not checked. Registry JSON is untrusted, so pass `unknown`
 * and validate the shape yourself.
 */
export async function fetchJson<T>(
  url: string,
  options: HttpOptions = {},
): Promise<JsonResponse<T>> {
  const retries = Math.max(0, options.retries ?? DEFAULT_RETRIES);
  let attempt = await attemptOnce<T>(url, options);

  for (let retry = 1; retry <= retries && attempt.retryable; retry++) {
    await sleep(RETRY_DELAY_MS * retry, options.signal);
    if (options.signal?.aborted) break;
    attempt = await attemptOnce<T>(url, options);
  }

  return attempt.response;
}

async function attemptOnce<T>(url: string, options: HttpOptions): Promise<Attempt<T>> {
  if (options.signal?.aborted) return failure(0, "request was cancelled", false);

  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  let status = 0;

  // A hand-rolled timer (not AbortSignal.timeout) so it is cleared on success and fakeable in tests.
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const cancel = () => controller.abort();
  options.signal?.addEventListener("abort", cancel, { once: true });

  try {
    const response = await fetchImpl(url, {
      headers: { accept: "application/json", "user-agent": options.userAgent ?? USER_AGENT },
      signal: controller.signal,
    });
    status = response.status;

    if (!response.ok) {
      // Release the connection without reading an error page we do not need.
      await response.body?.cancel().catch(() => undefined);
      return failure(status, `returned HTTP ${status}`, isRetryableStatus(status));
    }

    const data = (await response.json()) as T;
    return { response: { ok: true, status, data }, retryable: false };
  } catch (error) {
    if (timedOut) return failure(0, `timed out after ${timeoutMs}ms`, false);
    if (options.signal?.aborted) return failure(0, "request was cancelled", false);
    if (error instanceof SyntaxError) return failure(status, "returned invalid JSON", false);
    return failure(0, `could not be reached (${describeNetworkError(error)})`, true);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}

function failure<T>(status: number, error: string, retryable: boolean): Attempt<T> {
  return { response: { ok: false, status, error }, retryable };
}

/** 404 and other 4xx answers are final. Rate limits and server errors are worth another go. */
function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Node's fetch hides the useful part (ENOTFOUND, ECONNRESET...) in `error.cause.code`. */
function describeNetworkError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause: unknown = error.cause;
  if (typeof cause === "object" && cause !== null && "code" in cause) {
    const code: unknown = cause.code;
    if (typeof code === "string") return code;
  }
  return error.message;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * Run a registry lookup and turn any unexpected throw into an error result. Clients promise
 * that `lookup` always resolves; this is the last line of defence for that promise.
 */
export async function settleLookup(
  label: string,
  run: () => Promise<LookupResult>,
): Promise<LookupResult> {
  try {
    return await run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: "error", error: `${label} lookup failed unexpectedly: ${message}` };
  }
}

/** So base URLs from config can be written with or without a trailing slash. */
export function withoutTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}
