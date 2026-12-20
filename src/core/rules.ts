import type {
  CardedConfig,
  Ecosystem,
  Finding,
  Lookalike,
  PackageSpec,
  RegistryInfo,
  Severity,
} from "./types.js";

/** Everything a rule may look at for one package that exists on the registry. */
export interface RuleContext {
  spec: PackageSpec;
  info: RegistryInfo;
  lookalike?: Lookalike;
  config: CardedConfig;
  now: Date;
}

export type Rule = (context: RuleContext) => Finding | undefined;

const DAY_MS = 86_400_000;

const REGISTRY_NAME: Record<Ecosystem, string> = { npm: "npm", pypi: "PyPI" };

/** CD001. Runs on its own because there is no registry info for a package that doesn't exist. */
export function notFound(spec: PackageSpec, lookalike?: Lookalike, unpublished = false): Finding {
  const registry = REGISTRY_NAME[spec.ecosystem];
  const hint = lookalike ? ` Did you mean "${lookalike.target}"?` : "";
  if (unpublished) {
    return {
      id: "CD001",
      rule: "not-found",
      severity: "high",
      title: `Was unpublished from ${registry}`,
      detail:
        `"${spec.name}" existed once, but there's nothing to install now.${hint} ` +
        "Old names can be taken over by someone else, so don't install it if it comes back without a good reason.",
    };
  }
  return {
    id: "CD001",
    rule: "not-found",
    severity: "critical",
    title: `Doesn't exist on ${registry}. If an AI suggested it, it made it up.`,
    detail:
      `Nobody has published a package called "${spec.name}".${hint} ` +
      "Don't create or install a package with this name: attackers register made-up names like this one and wait.",
  };
}

/** CD002: the name is a near miss of a popular package. */
export const lookalike: Rule = ({ info, lookalike: match, config, now }) => {
  if (!match) return undefined;
  const ageDays = ageInDays(info, now);
  // Missing download stats (a rate-limited stats API) must never be the reason something blocks,
  // so without them the decision rests on age alone.
  const young = ageDays !== undefined && ageDays < config.minAgeDays;
  const unproven =
    info.weeklyDownloads === undefined
      ? young
      : info.weeklyDownloads < config.minWeeklyDownloads || young;

  if (unproven) {
    return {
      id: "CD002",
      rule: "lookalike",
      severity: "high",
      title: describeLookalike(match),
      detail: `Lookalike names are the most common way to sneak malware into an install. Make sure you meant this and not "${match.target}".`,
    };
  }

  // Downloads don't prove much for a typo: typo packages get them from people mistyping the real
  // name (that's the whole trick). A different scope is usually a real integration package.
  const scoped = match.reason === "scope";
  return {
    id: "CD002",
    rule: "lookalike",
    severity: scoped ? "low" : "medium",
    title: describeLookalike(match),
    detail: scoped
      ? `Probably a real package that works with "${match.target}". Just make sure it's the one you wanted.`
      : `Typo packages get downloads from people mistyping "${match.target}", so the numbers don't prove it's safe. Make sure you didn't mean "${match.target}".`,
  };
};

/** CD003: first published very recently. */
export const brandNew: Rule = ({ info, config, now }) => {
  const ageDays = ageInDays(info, now);
  if (ageDays === undefined || ageDays >= config.minAgeDays) return undefined;
  return {
    id: "CD003",
    rule: "brand-new",
    severity: ageDays < config.blockAgeDays ? "high" : "medium",
    title: `First published ${formatAge(ageDays)}`,
    detail:
      "Brand-new packages haven't been looked at by anyone yet. Most malicious packages are " +
      "caught within days, so the newest ones carry the most risk.",
  };
};

/** CD004: almost nobody downloads it. */
export const lowDownloads: Rule = ({ info, config }) => {
  const downloads = info.weeklyDownloads;
  if (downloads === undefined || downloads >= config.minWeeklyDownloads) return undefined;
  const severity: Severity = downloads < config.minWeeklyDownloads / 10 ? "medium" : "low";
  return {
    id: "CD004",
    rule: "low-downloads",
    severity,
    title: `Only ${formatCount(downloads)} download${downloads === 1 ? "" : "s"} last week`,
    detail:
      "Almost nobody uses this. That's normal for niche tools, but it also means nobody has " +
      "read the code. Check who publishes it before you trust it.",
  };
};

/** CD005: npm lifecycle scripts that run the moment you install. */
export const installScript: Rule = ({ info, config, now }) => {
  const scripts = info.installScripts;
  if (!scripts || scripts.length === 0) return undefined;
  const ageDays = ageInDays(info, now);
  const risky =
    (ageDays !== undefined && ageDays < config.minAgeDays) ||
    (info.weeklyDownloads !== undefined && info.weeklyDownloads < config.minWeeklyDownloads);
  return {
    id: "CD005",
    rule: "install-script",
    severity: risky ? "high" : "medium",
    title: `Runs code when you install it (${scripts.join(", ")})`,
    detail:
      "This package runs a script on your machine as soon as it's installed. That's how most npm " +
      "malware does its damage. Read the script first, or install with --ignore-scripts.",
  };
};

/** CD006: no link to the source, so you can't read what you're installing. */
export const noRepository: Rule = ({ info }) => {
  if (info.repositoryUrl) return undefined;
  return {
    id: "CD006",
    rule: "no-repository",
    severity: "low",
    title: "No link to the source code",
    detail: "You can't read what you're installing before you install it.",
  };
};

/** CD007: the author says don't use it, or the release was yanked. */
export const deprecated: Rule = ({ info }) => {
  if (!info.deprecated) return undefined;
  return {
    id: "CD007",
    rule: "deprecated",
    severity: "medium",
    title: `Deprecated: ${truncate(info.deprecated, 80)}`,
    detail: "The author says not to use this anymore. Look for the replacement they recommend.",
  };
};

/** CD008: the exact version asked for was never published. */
export const versionNotFound: Rule = ({ spec, info }) => {
  const wanted = spec.exactVersion;
  if (!wanted || hasVersion(spec.ecosystem, info.versions, wanted)) return undefined;
  const latest = info.latestVersion ? ` The latest is ${info.latestVersion}.` : "";
  return {
    id: "CD008",
    rule: "version-not-found",
    severity: "high",
    title: `Version ${wanted} doesn't exist`,
    detail: `That version was never published. AI tools make up version numbers too.${latest}`,
  };
};

/** Rules that run on a package that exists, in the order they appear in reports. */
export const RULES: readonly Rule[] = [
  versionNotFound,
  lookalike,
  brandNew,
  installScript,
  lowDownloads,
  deprecated,
  noRepository,
];

export function runRules(context: RuleContext): Finding[] {
  const findings: Finding[] = [];
  for (const rule of RULES) {
    const finding = rule(context);
    if (finding) findings.push(finding);
  }
  return findings;
}

/**
 * npm versions must match exactly. PyPI follows PEP 440, where `2`, `2.0` and `2.0.0` are the
 * same release, so trailing zeros and a leading `v` are ignored there.
 */
export function hasVersion(
  ecosystem: Ecosystem,
  versions: readonly string[],
  wanted: string,
): boolean {
  if (ecosystem === "npm") return versions.includes(wanted);
  const key = pep440Key(wanted);
  return versions.some((version) => pep440Key(version) === key);
}

function pep440Key(version: string): string {
  const v = version.trim().toLowerCase().replace(/^v/, "");
  const match = /^(\d+(?:\.\d+)*)(.*)$/.exec(v);
  if (!match?.[1]) return v;
  const release = match[1].split(".").map(Number);
  while (release.length > 1 && release[release.length - 1] === 0) release.pop();
  return `${release.join(".")}${match[2] ?? ""}`;
}

function describeLookalike(match: Lookalike): string {
  switch (match.reason) {
    case "separator":
      return `Looks like "${match.target}" with the dashes moved around`;
    case "scope":
      return `Borrows the name "${match.target}" under a different scope`;
    case "affix":
      return `Looks like "${match.target}" with extra bits added to the name`;
    case "typo": {
      const distance = match.distance ?? 1;
      return `Looks like "${match.target}", ${distance === 1 ? "one typo" : `${distance} typos`} away`;
    }
  }
}

export function ageInDays(info: RegistryInfo, now: Date): number | undefined {
  if (!info.createdAt) return undefined;
  return Math.max(0, (now.getTime() - info.createdAt.getTime()) / DAY_MS);
}

export function formatAge(days: number): string {
  if (days < 1) {
    const hours = Math.floor(days * 24);
    if (hours < 1) return "less than an hour ago";
    return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  }
  const whole = Math.floor(days);
  return `${whole} day${whole === 1 ? "" : "s"} ago`;
}

function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}

function truncate(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}
