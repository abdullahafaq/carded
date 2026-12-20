import type { FailOn, ScanSummary } from "../core/types.js";
import { shouldFail } from "../core/verdict.js";

export const EXIT_OK = 0;
/** Something hit the `--fail-on` level. */
export const EXIT_FAIL = 1;
/** Bad arguments, unreadable files, or nothing could be checked at all. */
export const EXIT_ERROR = 2;

/** A user-facing error: printed without a stack trace. */
export class UsageError extends Error {
  override name = "UsageError";
}

export function exitCodeFor(summary: ScanSummary, failOn: FailOn): number {
  // "never" is a promise: report only, whatever happens. A registry outage included.
  if (failOn === "never") return EXIT_OK;
  if (shouldFail(summary, failOn)) return EXIT_FAIL;
  const checkable = summary.total - summary.skipped;
  if (summary.unknown > 0 && summary.unknown === checkable) return EXIT_ERROR;
  return EXIT_OK;
}
