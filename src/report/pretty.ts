import type { PackageReport, ScanReport, Severity, Verdict } from "../core/types.js";
import { VERDICT_ORDER } from "../core/verdict.js";
import type { Colors } from "./colors.js";

export interface PrettyOptions {
  colors: Colors;
  /** Labels for what was checked, e.g. manifest file names. Shown in the header. */
  sources?: string[];
  /** Also list packages that passed or were skipped. */
  showPassing?: boolean;
  /** Print each finding's full explanation under its title. */
  details?: boolean;
  /** Leave out the header and the closing advice. */
  quiet?: boolean;
  /** Terminal width used to wrap explanations. */
  width?: number;
}

const TAG_WIDTH = 7;
const INDENT = "  ";
const FINDING_INDENT = " ".repeat(INDENT.length + TAG_WIDTH + 2);
const MAX_NAME_WIDTH = 30;

/** Human-friendly report for a terminal. */
export function formatPretty(report: ScanReport, options: PrettyOptions): string {
  const { colors: c } = options;
  const lines: string[] = [];
  const { summary } = report;

  if (!options.quiet) {
    const what = `${summary.total} package${summary.total === 1 ? "" : "s"}`;
    const from = options.sources?.length ? ` from ${options.sources.join(", ")}` : "";
    lines.push(
      "",
      `${c.bold("carded")} ${c.dim(report.version)} ${c.dim("·")} checking ${what}${from}`,
    );
  }

  const visible = [...report.packages]
    .filter((p) => options.showPassing || (p.verdict !== "pass" && p.verdict !== "skipped"))
    .sort((a, b) => VERDICT_ORDER.indexOf(a.verdict) - VERDICT_ORDER.indexOf(b.verdict));

  const nameWidth = Math.min(
    MAX_NAME_WIDTH,
    Math.max(12, ...visible.map((p) => p.spec.name.length)),
  );

  for (const pkg of visible) {
    lines.push("", ...formatPackage(pkg, nameWidth, options));
  }

  if (summary.total === 0) {
    lines.push("", `${INDENT}${c.dim("Nothing to check.")}`);
  } else {
    lines.push("", `${INDENT}${formatSummary(report, c)}`);
  }

  if (!options.quiet) {
    const advice = closingAdvice(report, c, options.details === true);
    if (advice.length > 0) lines.push("", ...advice.map((line) => `${INDENT}${line}`));
  }
  lines.push("");
  return lines.join("\n");
}

function formatPackage(pkg: PackageReport, nameWidth: number, options: PrettyOptions): string[] {
  const { colors: c } = options;
  const name = pkg.spec.name.length > nameWidth ? pkg.spec.name : pkg.spec.name.padEnd(nameWidth);
  const where = pkg.spec.source?.file.startsWith("<")
    ? ""
    : pkg.spec.source
      ? `${pkg.spec.source.file}${pkg.spec.source.line ? `:${pkg.spec.source.line}` : ""}`
      : "";
  const lines = [
    `${INDENT}${verdictTag(pkg.verdict, c)}  ${c.bold(name)}  ${c.dim(pkg.spec.ecosystem.padEnd(4))}  ${c.dim(where)}`.trimEnd(),
  ];

  if (pkg.verdict === "unknown") {
    lines.push(`${FINDING_INDENT}${c.gray(`Couldn't check: ${pkg.reason ?? "registry error"}`)}`);
  }
  if (pkg.verdict === "skipped" && pkg.reason) {
    lines.push(`${FINDING_INDENT}${c.gray(capitalize(pkg.reason))}`);
  }

  for (const finding of pkg.findings) {
    lines.push(
      `${FINDING_INDENT}${severityColor(finding.severity, c)(finding.id)}  ${finding.title}`,
    );
    if (options.details) {
      const width = Math.max(40, (options.width ?? 100) - FINDING_INDENT.length - 7);
      for (const line of wrap(finding.detail, width)) {
        lines.push(`${FINDING_INDENT}       ${c.dim(line)}`);
      }
    }
  }
  return lines;
}

function verdictTag(verdict: Verdict, c: Colors): string {
  const label = verdict.toUpperCase().padEnd(TAG_WIDTH);
  switch (verdict) {
    case "block":
      return c.bold(c.red(label));
    case "warn":
      return c.bold(c.yellow(label));
    case "pass":
      return c.green(label);
    case "unknown":
      return c.cyan(label);
    case "skipped":
      return c.gray(label);
  }
}

function severityColor(severity: Severity, c: Colors): (text: string) => string {
  if (severity === "critical" || severity === "high") return c.red;
  if (severity === "medium") return c.yellow;
  return c.gray;
}

function formatSummary(report: ScanReport, c: Colors): string {
  const { summary } = report;
  const parts = [c.green(`${summary.pass} passed`)];
  if (summary.block) parts.push(c.red(`${summary.block} blocked`));
  if (summary.warn) parts.push(c.yellow(`${summary.warn} warning${summary.warn === 1 ? "" : "s"}`));
  if (summary.unknown) parts.push(c.cyan(`${summary.unknown} couldn't be checked`));
  if (summary.skipped) parts.push(c.gray(`${summary.skipped} skipped`));
  parts.push(c.dim(formatDuration(report.durationMs)));
  return parts.join(c.dim(" · "));
}

function closingAdvice(report: ScanReport, c: Colors, details: boolean): string[] {
  const { summary } = report;
  const advice: string[] = [];
  if (summary.block > 0) {
    advice.push(c.red("Don't install the blocked ones. Fix the name or find the real package."));
  }
  if (summary.warn > 0) {
    advice.push(c.yellow("Have a look at the warnings before you install."));
  }
  if (summary.unknown > 0) {
    advice.push(
      c.cyan("Some packages couldn't be checked. Check your connection and run it again."),
    );
  }
  if (summary.block + summary.warn > 0 && !details) {
    advice.push(c.dim("Want the full story? Run: carded check <name>"));
  }
  if (advice.length === 0 && summary.total > 0 && summary.unknown === 0) {
    advice.push(c.green("All clear."));
  }
  return advice;
}

export function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}
