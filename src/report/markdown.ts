import type { PackageReport, ScanReport, Verdict } from "../core/types.js";
import { VERDICT_ORDER } from "../core/verdict.js";
import { formatDuration } from "./pretty.js";

const LABEL: Record<Verdict, string> = {
  block: "Block",
  warn: "Warn",
  pass: "Pass",
  unknown: "Unknown",
  skipped: "Skipped",
};

/** Markdown report, made for GitHub step summaries and PR comments. */
export function formatMarkdown(report: ScanReport): string {
  const { summary } = report;
  const problems = report.packages
    .filter((p) => p.verdict === "block" || p.verdict === "warn" || p.verdict === "unknown")
    .sort((a, b) => VERDICT_ORDER.indexOf(a.verdict) - VERDICT_ORDER.indexOf(b.verdict));

  const headline =
    summary.block > 0
      ? `**${summary.block} package${summary.block === 1 ? "" : "s"} blocked.** Don't install ${summary.block === 1 ? "it" : "them"} until you've checked.`
      : summary.warn > 0
        ? `**${summary.warn} warning${summary.warn === 1 ? "" : "s"}.** Worth a look before you merge.`
        : summary.unknown > 0
          ? `**${summary.unknown} package${summary.unknown === 1 ? "" : "s"} couldn't be checked.**`
          : "**All clear.** Every package checked out.";

  const lines = [
    "## carded",
    "",
    headline,
    "",
    [
      `${summary.pass} passed`,
      `${summary.block} blocked`,
      `${summary.warn} warning${summary.warn === 1 ? "" : "s"}`,
      `${summary.unknown} unknown`,
      `${summary.skipped} skipped`,
      formatDuration(report.durationMs),
    ].join(" · "),
  ];

  if (problems.length > 0) {
    lines.push("", "| | Package | Where | Why |", "|---|---|---|---|");
    for (const pkg of problems) lines.push(row(pkg));
  }

  lines.push(
    "",
    `<sub>Checked by <a href="https://github.com/abdullahafaq/carded">carded</a> ${report.version}. Rule docs: <a href="https://github.com/abdullahafaq/carded/blob/main/docs/rules.md">docs/rules.md</a></sub>`,
    "",
  );
  return lines.join("\n");
}

function row(pkg: PackageReport): string {
  const where = pkg.spec.source
    ? `${pkg.spec.source.file}${pkg.spec.source.line ? `:${pkg.spec.source.line}` : ""}`
    : "";
  const why =
    pkg.findings.length > 0
      ? pkg.findings.map((f) => `\`${f.id}\` ${escapeCell(f.title)}`).join("<br>")
      : escapeCell(pkg.reason ?? "");
  return `| ${LABEL[pkg.verdict]} | ${code(pkg.spec.name)} (${pkg.spec.ecosystem}) | ${escapeCell(where)} | ${why} |`;
}

/** Code span for a name. Markdown inside a code span is inert; only backticks and pipes matter. */
function code(text: string): string {
  return `\`${text.replace(/`/g, "'").replace(/\|/g, "\\|")}\``;
}

/** Package names and registry text are untrusted: no links, images or HTML in the summary. */
function escapeCell(text: string): string {
  return text.replace(/[\\`*_[\]<>|!]/g, (ch) => `\\${ch}`).replace(/\s+/g, " ");
}
