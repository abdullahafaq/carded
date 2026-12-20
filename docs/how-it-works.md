# How it works

carded is small on purpose. It reads your manifest or command, asks the public registries a few questions about each package, and applies [eight rules](rules.md) to the answers. No accounts, no servers of its own, no runtime dependencies.

## The flow

1. **Find the packages.** From `package.json`, `requirements*.txt` and `pyproject.toml` (`scan`), from names you type (`check`), or from an install command (`guard` and the Claude Code hook). Git URLs and local paths are skipped: they don't come from a registry.
2. **Drop what doesn't need checking.** Names on your `ignore` list are skipped. So is anything that's part of your own project, with the reason "part of this project" (details [below](#monorepos)). Popular packages (roughly the top 5,000 on each registry) pass straight away, unless you pinned an exact version.
3. **Look up the rest.** Each unique name is looked up once, a few at a time, with a timeout and a couple of retries. What the registry says decides what happens next:
   - **A 404** means the name was never published. That's [CD001](rules.md#cd001-not-found): "Doesn't exist".
   - **A package page with no versions or releases left** means it existed once and was unpublished. That's CD001 too: "Was unpublished".
   - **A timeout, a network error or a 5xx** means carded doesn't know. The package is marked `UNKNOWN`, never "not found". An outage won't block your work.
4. **Compare against popular names.** Every name is checked against the popular list for typos, separator tricks, prefixes and suffixes, and scope tricks.
5. **Apply the rules and pick a verdict.** The worst finding wins: `BLOCK`, `WARN` or `PASS`.

## Data sources

| What                                                                                        | Where it comes from                                                                                          |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| npm package info (exists, created date, versions, install scripts, repository, deprecation) | [registry.npmjs.org](https://registry.npmjs.org)                                                             |
| npm weekly downloads                                                                        | [api.npmjs.org](https://github.com/npm/registry/blob/main/docs/download-counts.md)                           |
| PyPI package info (exists, upload dates, versions, project URLs, yanked releases)           | [PyPI JSON API](https://docs.pypi.org/api/json/) (`pypi.org/pypi/<name>/json`)                               |
| PyPI weekly downloads                                                                       | [pypistats.org](https://pypistats.org/api/)                                                                  |
| Popular npm names                                                                           | [npm-high-impact](https://github.com/wooorm/npm-high-impact) by Titus Wormer, bundled at build time          |
| Popular PyPI names                                                                          | [top-pypi-packages](https://github.com/hugovk/top-pypi-packages) by Hugo van Kemenade, bundled at build time |

The popular lists ship inside the package, so lookalike matching happens on your machine with no network calls. They're refreshed with each release.

If a download stats service is down, carded carries on without download numbers. It never blocks a package because stats were missing: [CD004](rules.md#cd004-low-downloads) is skipped, and [CD002](rules.md#cd002-lookalike) decides by age alone.

Text that comes from a registry (npm deprecation messages, PyPI yank reasons) is written by whoever publishes the package, so carded treats it as untrusted. Control characters are stripped before it reaches your terminal, and Markdown and HTML are escaped in the Markdown report, so a package can't fake output or inject links into a job summary.

## Monorepos

carded knows which packages belong to your own project and doesn't look them up. Otherwise every internal package in a monorepo would show up as "doesn't exist". These are skipped as "part of this project":

- **npm, yarn and pnpm workspaces**: every package matched by `workspaces` in `package.json` or by `pnpm-workspace.yaml`, under its own name
- **The project's own name**: `name` in a `package.json`, `[project] name` or `[tool.poetry] name` in a `pyproject.toml`
- **uv workspaces**: members listed under `[tool.uv.workspace]`
- **`[tool.uv.sources]` entries** that point at a workspace member, a local path, a git repo or a URL, since none of those come from PyPI

They show up as `SKIPPED` and are never sent anywhere.

carded also looks for the workspace files in parent folders, up to the repo root (the folder with `.git`). So scanning one app inside a monorepo still knows about its sibling packages.

## What leaves your machine

Only **package names**, sent to the public APIs in the table above. Those are the same requests `npm install` and `pip install` make anyway.

carded never sends:

- your code, file contents, or file paths
- your manifests as a whole
- names on your `ignore` list, or packages that are part of your own project
- any account, token or telemetry

Requests identify themselves with a `carded/<version>` user agent, so registry operators can see where traffic comes from.

## Limitations

carded is a **signal tool, not a malware scanner**. It's very good at one thing: spotting packages that shouldn't be in your project at all. Know what it doesn't do:

- **It can't catch a hijacked popular package.** If an attacker takes over a well-known package and publishes a bad version, it's still old and popular, so it passes. That's what tools like Socket, `npm audit` and `pip-audit` are for. Use them too.
- **It doesn't read package code.** An old, moderately used package with malware in it looks fine. carded looks at metadata, not behavior.
- **Private registries aren't supported.** carded only talks to the public npm registry and PyPI. Private packages look not-found, so [ignore them](configuration.md#ignoring-private-packages).
- **Lockfiles aren't read.** carded checks what you asked for (`package.json`, requirements), not the full dependency tree in `package-lock.json` or `poetry.lock`. Your direct dependencies are where made-up names show up.
- **Other ecosystems aren't covered yet.** Only npm and PyPI today. Cargo, RubyGems, Go and others are welcome contributions, see [development.md](development.md#adding-an-ecosystem).
- **Popular lists go stale.** A package that got popular after the last release might be flagged as a lookalike of an older one. Update carded, or ignore it.
- **Lookalike matching can be wrong both ways.** A legit package with an unlucky name gets a warning (or a block, if it's also new or barely used). A clever squat that isn't close to any popular name won't match. The other rules usually still catch those: a squat is almost always new and unused.

If carded gets something wrong, please [open an issue](https://github.com/abdullahafaq/carded/issues). False positives and false negatives both help tune the rules.
