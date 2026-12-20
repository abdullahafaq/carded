import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseArg } from "../../src/cli/commands/check.js";
import { parseEvent } from "../../src/cli/commands/hook.js";
import { commandIndex, run } from "../../src/cli/run.js";
import { VERSION } from "../../src/version.js";
import { daysAgo, fakeClient, fakeIO, info } from "../helpers.js";

const clients = {
  npm: fakeClient("npm", {
    "some-lib": info(),
    "tiny-date-helper": info({ weeklyDownloads: 31 }),
  }),
  pypi: fakeClient("pypi", { "new-thing": info({ createdAt: daysAgo(3), weeklyDownloads: 5 }) }),
};

const event = (command: string, tool = "Bash") =>
  JSON.stringify({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: { command } });

async function project(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "carded-cli-"));
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return dir;
}

describe("basics", () => {
  it("prints the version", async () => {
    const io = fakeIO();
    expect(await run(["--version"], io)).toBe(0);
    expect(io.out()).toBe(`${VERSION}\n`);
  });

  it("prints help", async () => {
    const io = fakeIO();
    expect(await run(["--help"], io)).toBe(0);
    expect(io.out()).toContain("Usage");
  });

  it("rejects unknown flags with exit 2", async () => {
    const io = fakeIO();
    expect(await run(["--nope"], io)).toBe(2);
    expect(io.err()).toContain("carded --help");
  });

  it("rejects a bad --fail-on", async () => {
    const io = fakeIO();
    expect(await run(["check", "x", "--fail-on", "maybe"], io)).toBe(2);
  });
});

describe("check", () => {
  it("exits 1 when something is blocked and explains why", async () => {
    const io = fakeIO({ clients });
    expect(await run(["check", "expresss", "some-lib"], io)).toBe(1);
    expect(io.out()).toContain("BLOCK");
    expect(io.out()).toContain("Doesn't exist on npm");
    expect(io.out()).toContain('Did you mean "express"?');
    expect(io.out()).toContain("PASS");
  });

  it("exits 0 for warnings by default, 1 with --fail-on warn", async () => {
    expect(await run(["check", "tiny-date-helper"], fakeIO({ clients }))).toBe(0);
    expect(await run(["check", "tiny-date-helper", "--fail-on", "warn"], fakeIO({ clients }))).toBe(
      1,
    );
  });

  it("checks PyPI with --pypi or a prefix", async () => {
    const io = fakeIO({ clients });
    await run(["check", "--pypi", "new-thing"], io);
    expect(io.out()).toContain("pypi");
    expect(clients.pypi.calls).toContain("new-thing");
  });

  it("writes JSON with --json", async () => {
    const io = fakeIO({ clients });
    await run(["check", "some-lib", "--json"], io);
    const report = JSON.parse(io.out());
    expect(report.summary).toMatchObject({ total: 1, pass: 1 });
    expect(report.version).toBe(VERSION);
  });

  it("needs at least one name", async () => {
    expect(await run(["check"], fakeIO())).toBe(2);
  });
});

describe("parseArg", () => {
  it.each([
    ["express", { ecosystem: "npm", name: "express" }],
    ["lodash@4.17.21", { name: "lodash", range: "4.17.21", exactVersion: "4.17.21" }],
    ["@types/node@^22", { name: "@types/node", range: "^22" }],
    ["pypi:requests==2.31.0", { ecosystem: "pypi", name: "requests", exactVersion: "2.31.0" }],
    ["pip:flask[async]>=3", { ecosystem: "pypi", name: "flask", range: ">=3" }],
  ])("%s", (arg, expected) => {
    expect(parseArg(arg, "npm")).toMatchObject(expected);
  });
});

describe("scan", () => {
  it("checks a project's manifests", async () => {
    const dir = await project({
      "package.json": JSON.stringify({
        dependencies: { "some-lib": "^2.0.0", expresss: "^4.0.0" },
      }),
    });
    const io = fakeIO({ cwd: dir, clients });
    expect(await run([], io)).toBe(1);
    expect(io.out()).toContain("expresss");
    expect(io.out()).toContain("package.json");
  });

  it("tells you what to do when there is nothing to scan", async () => {
    const dir = await project({});
    const io = fakeIO({ cwd: dir });
    expect(await run(["scan"], io)).toBe(2);
    expect(io.err()).toContain("No package.json");
  });

  it("honours .carded.json ignore", async () => {
    const dir = await project({
      "package.json": JSON.stringify({ dependencies: { "@acme/internal": "1.0.0" } }),
      ".carded.json": JSON.stringify({ ignore: ["@acme/*"] }),
    });
    const io = fakeIO({ cwd: dir, clients });
    expect(await run(["scan"], io)).toBe(0);
  });
});

describe("command detection", () => {
  it("does not mistake a flag value for the guard command", () => {
    expect(commandIndex(["--ignore", "guard", "check", "x"], "guard")).toBe(-1);
    expect(commandIndex(["-q", "guard", "npm", "i", "x"], "guard")).toBe(1);
    expect(commandIndex(["check", "a", "guard"], "guard")).toBe(-1);
  });
});

describe("fail-on never", () => {
  const failing = () => ({
    npm: fakeClient("npm", { "some-lib": { status: "error", error: "timed out" } }),
  });

  it("exits 0 even when nothing could be checked", async () => {
    expect(
      await run(["check", "some-lib", "--fail-on", "never"], fakeIO({ clients: failing() })),
    ).toBe(0);
    expect(await run(["check", "some-lib"], fakeIO({ clients: failing() }))).toBe(2);
  });
});

describe("--markdown-file", () => {
  it("appends the Markdown report to the file", async () => {
    const dir = await project({});
    const io = fakeIO({ cwd: dir, clients });
    await run(["check", "some-lib", "--markdown-file", "summary.md"], io);
    expect(await readFile(join(dir, "summary.md"), "utf8")).toContain("## carded");
    expect(io.out()).toContain("PASS");
  });
});

describe("guard", () => {
  it("runs the command when everything checks out", async () => {
    const io = fakeIO({ clients });
    expect(await run(["guard", "npm", "install", "some-lib"], io)).toBe(0);
    expect(io.ran).toEqual([["npm", "install", "some-lib"]]);
  });

  it("refuses to run when something is blocked", async () => {
    const io = fakeIO({ clients });
    expect(await run(["guard", "npm", "install", "-D", "expresss"], io)).toBe(1);
    expect(io.ran).toEqual([]);
    expect(io.err()).toContain("Didn't run");
  });

  it("passes flags after guard to the package manager untouched", async () => {
    const io = fakeIO({ clients });
    await run(["--quiet", "guard", "npm", "i", "--save-exact", "some-lib"], io);
    expect(io.ran).toEqual([["npm", "i", "--save-exact", "some-lib"]]);
  });
});

describe("hook claude", () => {
  it("denies a made-up package with a reason the agent can act on", async () => {
    const io = fakeIO({ stdin: event("npm install expresss"), clients });
    expect(await run(["hook", "claude"], io)).toBe(0);
    const output = JSON.parse(io.out());
    expect(output.hookSpecificOutput).toMatchObject({
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
    });
    expect(output.hookSpecificOutput.permissionDecisionReason).toContain('did you mean "express"');
  });

  it("asks when there is only a warning", async () => {
    const io = fakeIO({ stdin: event("npm i tiny-date-helper"), clients });
    await run(["hook", "claude"], io);
    expect(JSON.parse(io.out()).hookSpecificOutput.permissionDecision).toBe("ask");
  });

  it("stays silent for clean installs and unrelated commands", async () => {
    for (const command of ["npm install some-lib", "ls -la", "npm test"]) {
      const io = fakeIO({ stdin: event(command), clients });
      expect(await run(["hook", "claude"], io)).toBe(0);
      expect(io.out()).toBe("");
    }
  });

  it("fails open on garbage input", async () => {
    const io = fakeIO({ stdin: "{not json" });
    expect(await run(["hook", "claude"], io)).toBe(0);
    expect(io.out()).toBe("");
    expect(io.err()).toContain("skipped the check");
  });

  it("fails open on unknown targets, since exit 2 would block the agent", async () => {
    const io = fakeIO();
    expect(await run(["hook", "cursor"], io)).toBe(0);
    expect(io.err()).toContain("Unknown hook target");
  });

  it("fails open when the config file is broken", async () => {
    const dir = await project({ ".carded.json": "{bad" });
    const io = fakeIO({ cwd: dir, stdin: event("ls") });
    expect(await run(["hook", "claude"], io)).toBe(0);
  });

  it("only reads shell commands", () => {
    expect(parseEvent(event("npm i x", "Write"))).toBeUndefined();
    expect(parseEvent(event("npm i x"))).toEqual({ command: "npm i x" });
    expect(parseEvent("")).toBeUndefined();
  });
});
