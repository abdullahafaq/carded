# Claude Code hook

carded can check every package Claude Code tries to install, before the command runs. If the package is fake or suspicious, the command never happens.

## Why agents are the main risk

When you install a package by hand, you at least see the name. An agent:

- **picks package names from memory**, which is exactly where made-up names come from
- **runs commands quickly**, often several in a row, sometimes while you're not looking
- **doesn't double-check**. If `pip install` works, it moves on. If the made-up name was registered by an attacker, it works.

A hook closes that gap. It runs on every Bash command, checks any package being installed, and answers before anything touches your machine.

## Setup

There are two ways. The plugin is the easiest. The manual setup gives you more control.

### Option 1: the plugin

In Claude Code 2.1.275 or later:

```
/plugin install carded --marketplace abdullahafaq/carded
```

On older versions, add the marketplace first:

```
/plugin marketplace add abdullahafaq/carded
/plugin install carded@carded
```

That's it. The plugin adds a `PreToolUse` hook on Bash with a 30 second timeout, for every project. Nothing to install with npm. The command it runs is:

```bash
cd "$HOME" && npx -y --registry=https://registry.npmjs.org/ carded@0.1.0 hook claude
```

Each part is there for a reason:

- **A pinned version** (`carded@0.1.0`, not `@latest`). A bad publish can't reach everyone at once. Updating the plugin moves you to the next version.
- **`cd "$HOME"` and an explicit `--registry`.** npm reads the `.npmrc` of the project it runs in. A repo you cloned could ship an `.npmrc` that points npm at someone else's registry, and then `npx carded` would run their code. Starting from your home folder with the public registry spelled out avoids that. The hook still checks the right project: it reads the project folder from the hook event, not from where it was started.

The tradeoff: `npx` resolves the package on every Bash call, which adds a little delay. If that bothers you, use option 2 with a global install.

### Option 2: settings.json

Use this if you want the hook in one project only (and committed for your team), or want the faster global binary.

**1. Install carded globally**

```bash
npm i -g carded
```

This makes the hook fast. It runs before _every_ Bash command Claude wants to run, so startup time matters.

No-install alternative: use the same command the plugin uses, `cd "$HOME" && npx -y --registry=https://registry.npmjs.org/ carded@0.1.0 hook claude`. It works, but it's slower, because npx resolves the package on every Bash call. Keep the `cd` and the `--registry` part, for the reasons [above](#option-1-the-plugin).

**2. Add the hook**

For one project, put this in `.claude/settings.json` in the project root. Commit it and everyone on the team gets it:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [{ "type": "command", "command": "carded hook claude", "timeout": 30 }]
      }
    ]
  }
}
```

For every project on your machine, put the same thing in `~/.claude/settings.json`.

Want it in a project but just for you? Use `.claude/settings.local.json` (not committed).

If the file already has a `hooks` section, add the `PreToolUse` entry to it rather than replacing it. Don't use both the plugin and a manual hook, or every command gets checked twice.

`timeout` is in seconds. 30 is plenty: a normal check takes a second or two.

### Try it

Ask Claude Code to run `npm install express-jwt-guardian`. That package doesn't exist, so the command gets denied and Claude sees carded's reason.

Then try `npm install expresss`. That one is a real, old typo package, so it's a warning, not a block: you get a permission prompt that says it looks like `express`, and you decide.

## What happens on each verdict

The hook only cares about commands that install or download-and-run packages: `npm install`, `pnpm add`, `yarn add`, `bun add`, `npx <pkg>`, `pnpm dlx`, `bunx`, `pip install`, `python -m pip install`, `uv add`, `uv pip install`, `uvx`, `uv run --with`, `poetry add`, `pipx install`, `pipx inject` and `npm install-test`. It also finds them inside `sh -c` and `bash -c` strings, backticks, and behind `env`, `xargs`, `sudo` and `corepack`, so wrapping an install doesn't hide it. Everything else passes through untouched.

| Verdict | What the hook does  | Who sees it                                                                                                                                                      |
| ------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| block   | Denies the command  | **Claude** reads the reason (which package, which rules fired, and why) and is told not to retry with a guessed spelling. It usually fixes the name or asks you. |
| warn    | Asks for permission | **You** see the reason in the permission prompt and choose whether to run it.                                                                                    |
| pass    | Prints nothing      | Nobody. The command runs as normal.                                                                                                                              |

Under the hood, the hook reads the hook event JSON on stdin and, for block or warn, prints a `PreToolUse` decision with `permissionDecision` set to `deny` or `ask`. It always exits `0`.

## Config

The hook finds `.carded.json` the same way the CLI does, starting from the folder the agent is working in (the `cwd` field of the hook event): it looks there, then in each parent folder, and uses the first one it finds. It doesn't look past the folder that has `.git` (your repo root). So your ignore list and thresholds apply here too, even when Claude is working in a subfolder. If you have private packages, [ignore them](configuration.md#ignoring-private-packages) or the hook will block them as not-found.

## Fail open

If carded can't do its job (you're offline, the registry is down, a request times out, something crashes), it gets out of the way: it prints nothing to stdout, so the command runs, and writes a short note to stderr.

That's a deliberate choice. A security hook that randomly blocks your work gets uninstalled. A missed check is the lesser problem, and you still have the [GitHub Action](github-action.md) as a second line.

## Limits

- **A bare `npm install` or `pip install -r requirements.txt` isn't checked by the hook.** Those install from a file, not from names in the command. Run `carded` on the project, or use the [GitHub Action](github-action.md), to cover what's in your manifests.
- **The hook only sees Bash commands.** If an agent edits `package.json` directly and you install later, the scan or the Action catches it, not the hook.
- **It's a check, not a sandbox.** A command that passes still runs with your permissions.
