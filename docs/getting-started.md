# Getting started

This page gets you from zero to your first scan, and explains what you're looking at.

## What you need

- **Node.js 22 or newer.** Check with `node --version`. If you don't have it, get it from [nodejs.org](https://nodejs.org).
- An internet connection. carded asks the public npm and PyPI registries about each package.

That's it. No account, no API key. Python projects work too: carded reads Python files, it just runs on Node.

## Your first scan

Open a terminal in your project folder and run:

```bash
npx carded
```

carded looks for these files in the current folder:

- `package.json` (npm)
- `requirements.txt`, `requirements-dev.txt`, any `requirements*.txt` (PyPI)
- `pyproject.toml` (PyPI: `[project]` dependencies and Poetry dependencies)

It checks every dependency it finds and prints a report.

Got a monorepo, or files in subfolders? Add `-r`:

```bash
npx carded scan -r
```

That walks subfolders and skips the usual junk (`node_modules`, `.venv`, `.git`, `dist`, `build` and other hidden folders).

Your own packages aren't looked up. Workspace members (npm, yarn and pnpm workspaces, uv workspaces) and the project's own package names show up as `SKIPPED` with the reason "part of this project", instead of being flagged as missing from the registry.

You can also point it at specific files or folders:

```bash
npx carded scan backend/requirements.txt frontend
```

## Reading the output

```
carded 0.1.0 · checking 14 packages from package.json, requirements.txt

  BLOCK    express-jwt-guardian  npm   package.json:8
           CD001  Doesn't exist on npm. If an AI suggested it, it made it up.

  BLOCK    reqeusts              pypi  requirements.txt:2
           CD001  Doesn't exist on PyPI. If an AI suggested it, it made it up.

  WARN     expresss              npm   package.json:7
           CD002  Looks like "express", one typo away
           CD006  No link to the source code

  11 passed · 2 blocked · 1 warning · 1.5s

  Don't install the blocked ones. Fix the name or find the real package.
  Have a look at the warnings before you install.
  Want the full story? Run: carded check <name>
```

`express-jwt-guardian` and `reqeusts` were never published, so they're blocked. `expresss` is real: it's an old typo package that mostly gets downloads from people mistyping `express`. It gets a warning rather than a block because it's old and people do download it, but you still almost certainly meant `express`.

Each problem package gets one entry:

- **The verdict**: `BLOCK` or `WARN`. Packages that pass are counted in the summary but not listed, so the problems stand out. Add `-a` (`--all`) to list every package.
- **The name**, the **registry** (`npm` or `pypi`) and **where it came from** (file and line), so you can jump straight to it.
- **One line per finding**, with its rule ID. Look up any rule ID in [rules.md](rules.md). A finding that doesn't change the verdict (like `CD006` above) is a note: context, not a problem on its own.

What the verdicts mean:

| Verdict   | Meaning                                                                                      | What to do                                                           |
| --------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `BLOCK`   | Something is seriously wrong: it doesn't exist, or it's a new lookalike of a popular package | Don't install it. Check the name. Usually you meant the popular one. |
| `WARN`    | Something is unusual: brand-new, barely used, deprecated, runs install scripts               | Look at it before installing. Open its page, check who publishes it. |
| `PASS`    | Nothing worrying                                                                             | Nothing.                                                             |
| `UNKNOWN` | carded couldn't reach the registry for this one                                              | Try again. If it keeps happening, check your network.                |
| `SKIPPED` | Not from a registry (git URL, local path), part of this project, or on your ignore list      | Nothing.                                                             |

Want to see everything, including what passed? Use `-a`. Want less noise? Use `-q`. It drops the header and the advice at the end, so you get the problem packages and the summary line:

```bash
npx carded -a   # list every package
npx carded -q   # no header, no advice
```

`check` and `guard` list every package you named, even with `-q`, because you asked about them.

## Check a package before you add it

Someone (or something) told you to install a package. Check it first:

```bash
npx carded check left-pad
npx carded check --pypi requests
```

Mixing ecosystems? Use prefixes:

```bash
npx carded check npm:express pypi:flask
```

`check` defaults to npm if you don't say otherwise. Unlike `scan`, it prints the full explanation for each finding: what it means and what to do. So if a scan flags something and you want the long version, run `carded check <name>`.

## Guard an install command

`guard` checks the packages in an install command, then runs the command only if nothing is blocked:

```bash
npx carded guard npm install zod
npx carded guard pip install httpx
npx carded guard uv add rich
```

If something is blocked, the command doesn't run and you see why. Add `--fail-on warn` to also stop on warnings.

If the command has no package names in it (a bare `npm install`), `guard` says so on stderr and runs it:

```
carded: no packages found to check, running it as is
```

It understands `npm`, `pnpm`, `yarn`, `bun`, `npx`, `pip`, `pip3`, `python -m pip`, `uv`, `uvx`, `poetry` and `pipx`. It also looks inside `sh -c` and `bash -c` strings, backticks, `env`, `xargs` and `corepack`, and knows `uv run --with`, `pipx inject` and `npm install-test`.

A tip: if you're following a tutorial or an AI chat and copying install commands, put `npx carded guard` in front. It costs a second.

## Output for scripts and CI

```bash
npx carded --json              # machine-readable, see configuration.md
npx carded --format markdown   # for PR comments or GitHub job summaries
npx carded --markdown-file "$GITHUB_STEP_SUMMARY"   # normal output, plus a Markdown copy appended to a file
```

carded exits with `1` when something hits the `--fail-on` level (default: `block`), so it works in any CI as-is. See [configuration.md](configuration.md#exit-codes).

## Next steps

- Using Claude Code? [Set up the hook](claude-code.md). This is where carded helps the most.
- Want every pull request checked? [Add the GitHub Action](github-action.md).
- Have private packages? [Ignore them](configuration.md#ignoring-private-packages).
