import type { ScanReport } from "../core/types.js";

/** Stable, machine-readable report. Dates are ISO 8601 strings. */
export function formatJson(report: ScanReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
