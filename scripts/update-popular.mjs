#!/usr/bin/env node
/**
 * Rebuilds the popular package lists in src/data/.
 *
 *   npm run update-data
 *
 * carded uses these lists for two things: names on them skip the registry lookup, and every
 * other name gets compared against them to catch lookalikes. Run this every few months so new
 * popular packages don't get flagged as lookalikes of older ones.
 *
 * Sources:
 *   npm:  npm-high-impact by Titus Wormer (MIT), https://github.com/wooorm/npm-high-impact
 *   PyPI: top-pypi-packages by Hugo van Kemenade, https://github.com/hugovk/top-pypi-packages
 *
 * No dependencies on purpose. The npm source ships as JavaScript, but we never run it: we read the
 * file as text and pull the quoted names out, so a compromised upstream can't execute code here.
 */

import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LIMIT = 5000;

/**
 * How many of the npm slots go to the download ranking. The rest go to the most depended-on
 * packages, which catches well-known names (gulp, grunt, karma, vuex) that people still type
 * but that fell out of the top downloads.
 */
const NPM_DOWNLOAD_SLOTS = 4000;

const NPM_HIGH_IMPACT = "https://unpkg.com/npm-high-impact@latest";
const NPM_TOP_DOWNLOAD = `${NPM_HIGH_IMPACT}/lib/top-download.js`;
const NPM_TOP_DEPENDENT = `${NPM_HIGH_IMPACT}/lib/top-dependent.js`;
const PYPI_TOP = "https://hugovk.github.io/top-pypi-packages/top-pypi-packages.min.json";

/** npm's rules for new package names: lowercase, URL-safe, optional scope. */
const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;

/** PEP 508 project names, checked after PEP 503 normalization. */
const PYPI_NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

const USER_AGENT = "carded-update-data (+https://github.com/abdullahafaq/carded)";

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    throw new Error(`GET ${url} failed: ${response.status} ${response.statusText}`);
  }
  return response.text();
}

/**
 * Pulls the names out of a file shaped like `export const x = ['a', 'b', ...]`.
 * Text parsing only. Never import or eval downloaded code.
 */
function parseStringArray(source, url) {
  const start = source.indexOf("[");
  const end = source.lastIndexOf("]");
  if (start === -1 || end <= start) {
    throw new Error(`${url}: expected an array literal`);
  }
  const names = [];
  for (const match of source.slice(start + 1, end).matchAll(/'([^'\\\n]*)'|"([^"\\\n]*)"/g)) {
    names.push(match[1] ?? match[2]);
  }
  if (names.length === 0) {
    throw new Error(`${url}: found no package names`);
  }
  return names;
}

function normalizePypi(name) {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

/** Keeps the first occurrence of each valid name, in order, until `limit` names are collected. */
function collect(target, names, isValid, limit) {
  for (const name of names) {
    if (target.size >= limit) break;
    if (isValid(name)) target.add(name);
  }
}

async function buildNpm() {
  const [downloads, dependents] = await Promise.all([
    fetchText(NPM_TOP_DOWNLOAD).then((text) => parseStringArray(text, NPM_TOP_DOWNLOAD)),
    fetchText(NPM_TOP_DEPENDENT).then((text) => parseStringArray(text, NPM_TOP_DEPENDENT)),
  ]);
  // npm names are case-sensitive: `JSONStream` and `jsonstream` are different packages owned by
  // different people. Names are kept exactly as published, and legacy names with capitals are
  // dropped (NPM_NAME is lowercase only), so nothing gets trusted on a case-folded match.
  const isValid = (name) => NPM_NAME.test(name);

  const names = new Set();
  collect(names, downloads, isValid, NPM_DOWNLOAD_SLOTS);
  collect(names, dependents, isValid, LIMIT);
  // If the dependents list ever runs short, top up from further down the download ranking.
  collect(names, downloads, isValid, LIMIT);
  return [...names];
}

async function buildPypi() {
  const text = await fetchText(PYPI_TOP);
  const data = JSON.parse(text);
  if (!Array.isArray(data?.rows)) {
    throw new Error(`${PYPI_TOP}: expected a "rows" array`);
  }
  const rows = data.rows
    .filter((row) => typeof row?.project === "string" && typeof row?.download_count === "number")
    .sort((a, b) => b.download_count - a.download_count);

  const names = new Set();
  collect(
    names,
    rows.map((row) => normalizePypi(row.project)),
    (name) => PYPI_NAME.test(name),
    LIMIT,
  );
  return {
    names: [...names],
    updated: typeof data.last_update === "string" ? data.last_update : undefined,
  };
}

function render({ exportName, names, sources, date }) {
  const lines = [
    "/**",
    " * Generated file. Do not edit by hand.",
    " *",
    " * Popular packages, most popular first. Written by scripts/update-popular.mjs.",
    " * Run `npm run update-data` to refresh it.",
    ` * Updated: ${date}`,
    " *",
    " * Source:",
    ...sources.map((source) => ` *   ${source}`),
    " */",
    "",
    `export const ${exportName}: readonly string[] = [`,
    ...names.map((name) => `  ${JSON.stringify(name)},`),
    "];",
    "",
  ];
  return lines.join("\n");
}

async function main() {
  const date = new Date().toISOString().slice(0, 10);
  const [npm, pypi] = await Promise.all([buildNpm(), buildPypi()]);

  await writeFile(
    join(ROOT, "src/data/popular-npm.ts"),
    render({
      exportName: "POPULAR_NPM",
      names: npm,
      date,
      sources: [
        "npm-high-impact by Titus Wormer, MIT License",
        "https://github.com/wooorm/npm-high-impact",
        `Top ${NPM_DOWNLOAD_SLOTS} by downloads, then the most depended-on, up to ${LIMIT}.`,
      ],
    }),
  );

  await writeFile(
    join(ROOT, "src/data/popular-pypi.ts"),
    render({
      exportName: "POPULAR_PYPI",
      names: pypi.names,
      date,
      sources: [
        "top-pypi-packages by Hugo van Kemenade",
        "https://github.com/hugovk/top-pypi-packages",
        `Top ${LIMIT} by downloads over the last 30 days.`,
        ...(pypi.updated ? [`Download counts as of ${pypi.updated} UTC.`] : []),
        "Names are PEP 503 normalized.",
      ],
    }),
  );

  console.log(`npm:  ${npm.length} names -> src/data/popular-npm.ts`);
  console.log(`pypi: ${pypi.names.length} names -> src/data/popular-pypi.ts`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
