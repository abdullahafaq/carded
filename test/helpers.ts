import type { CliIO } from "../src/cli/context.js";
import type {
  Ecosystem,
  LookupResult,
  PackageSpec,
  RegistryClient,
  RegistryInfo,
} from "../src/core/types.js";

export const NOW = new Date("2026-12-20T12:00:00Z");

export function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 86_400_000);
}

/** A healthy, boring package. Override what a test cares about. */
export function info(overrides: Partial<RegistryInfo> = {}): RegistryInfo {
  return {
    ecosystem: "npm",
    name: "some-package",
    createdAt: daysAgo(900),
    latestVersion: "2.1.0",
    versions: ["1.0.0", "2.0.0", "2.1.0"],
    weeklyDownloads: 25_000,
    repositoryUrl: "https://github.com/example/some-package",
    ...overrides,
  };
}

export function spec(name: string, overrides: Partial<PackageSpec> = {}): PackageSpec {
  return { ecosystem: "npm", name, ...overrides };
}

/** Registry client backed by a fixed table. Unknown names are not-found. */
export function fakeClient(
  ecosystem: Ecosystem,
  table: Record<string, LookupResult | RegistryInfo>,
): RegistryClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    ecosystem,
    calls,
    async lookup(name) {
      calls.push(name);
      const entry = table[name];
      if (!entry) return { status: "not-found" };
      if ("status" in entry) return entry;
      return { status: "found", info: { ...entry, ecosystem, name } };
    },
  };
}

export interface FakeIO extends CliIO {
  out: () => string;
  err: () => string;
  ran: string[][];
}

export function fakeIO(
  options: {
    stdin?: string;
    cwd?: string;
    clients?: Partial<Record<Ecosystem, RegistryClient>>;
  } = {},
): FakeIO {
  let out = "";
  let err = "";
  const ran: string[][] = [];
  return {
    stdout: { write: (s: string) => (out += s) },
    stderr: { write: (s: string) => (err += s) },
    stdin: (async function* () {
      if (options.stdin !== undefined) yield options.stdin;
    })(),
    env: { NO_COLOR: "1" },
    cwd: options.cwd ?? process.cwd(),
    exec: async (argv) => {
      ran.push(argv);
      return 0;
    },
    inspectOptions: { now: NOW, ...(options.clients ? { clients: options.clients } : {}) },
    out: () => out,
    err: () => err,
    ran,
  };
}
