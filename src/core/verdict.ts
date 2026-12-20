import type { FailOn, Finding, PackageReport, ScanSummary, Severity, Verdict } from "./types.js";

const SEVERITY_RANK: Record<Severity, number> = { critical: 3, high: 2, medium: 1, low: 0 };

/** Any critical or high finding blocks, any medium warns, everything else passes. */
export function verdictFor(findings: readonly Finding[]): Verdict {
  let worst = -1;
  for (const finding of findings) worst = Math.max(worst, SEVERITY_RANK[finding.severity]);
  if (worst >= SEVERITY_RANK.high) return "block";
  if (worst === SEVERITY_RANK.medium) return "warn";
  return "pass";
}

/** Sorts findings worst first, keeping rule order for ties. */
export function sortFindings(findings: readonly Finding[]): Finding[] {
  return [...findings].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
}

export function summarize(reports: readonly PackageReport[]): ScanSummary {
  const summary: ScanSummary = { total: 0, block: 0, warn: 0, pass: 0, unknown: 0, skipped: 0 };
  for (const report of reports) {
    summary.total += 1;
    summary[report.verdict] += 1;
  }
  return summary;
}

/** True when the summary should make the process exit non-zero. */
export function shouldFail(summary: ScanSummary, failOn: FailOn): boolean {
  if (failOn === "never") return false;
  if (failOn === "warn") return summary.block + summary.warn > 0;
  return summary.block > 0;
}

/** Order used in reports: worst verdict first. */
export const VERDICT_ORDER: readonly Verdict[] = ["block", "warn", "unknown", "pass", "skipped"];
