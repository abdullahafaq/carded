<p align="center">
  <img src="assets/banner.svg" alt="carded: Every package gets carded at the door." width="100%">
</p>

<p align="center">
  <b>Check npm and PyPI packages before you install them.</b><br>
  Catches made-up, lookalike and brand-new packages. Works in your terminal, in Claude Code, and in CI.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/carded"><img src="https://img.shields.io/npm/v/carded?color=FFC53D&label=npm" alt="npm version"></a>
  <a href="https://github.com/abdullahafaq/carded/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/abdullahafaq/carded/ci.yml?branch=main&label=CI" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/node-%3E%3D22-339933" alt="Node 22 or newer"></a>
</p>

---

## Why

AI coding tools sometimes suggest packages that don't exist. Attackers know this. They register those made-up names, put malware in them, and wait for someone to run `npm install` or `pip install`. This is called **slopsquatting**.

It's not rare. A USENIX Security 2025 study tested 16 code-generating models across about 576,000 code samples. Roughly **1 in 5 suggested packages (about 19.7%) did not exist**. The made-up names also repeat: when the researchers reran the same prompts 10 times, about 43% of the made-up names came back in every run. A name that comes back every time is a name worth registering.

It has already happened: AI models kept recommending `pip install huggingface-cli`, a package that didn't exist, so a security researcher registered it as a harmless proof of concept. It's gone again now, and carded flags it as not found on PyPI.

carded checks the ID of every package before it gets in. Does it exist? Does it look like a typo of something popular? Was it published two days ago? Does anyone actually use it? Takes a second, needs no account, sends nothing but package names.

<p align="center">
  <img src="assets/demo.svg" alt="carded scanning a project: two packages blocked, one warning, eleven passed" width="760">
</p>

## Quick start

You need Node 22 or newer. No install needed, just run it in your project folder:

```bash
npx carded
```

That reads `package.json`, `requirements*.txt` and `pyproject.toml` and checks every dependency.

Check a name before you add it:

```bash
npx carded check express-jwt-guardian
npx carded check --pypi reqeusts
```

```
carded 0.1.0 · checking 1 package

  BLOCK    express-jwt-guardian  npm
           CD001  Doesn't exist on npm. If an AI suggested it, it made it up.
                  Nobody has published a package called "express-jwt-guardian". Don't create or
                  install a package with this name: attackers register made-up names like this one
                  and wait.

  0 passed · 1 blocked · 412ms

  Don't install the blocked ones. Fix the name or find the real package.
```

Wrap an install command. It only runs if nothing gets blocked:

```bash
npx carded guard npm install zod
npx carded guard pip install httpx
```

Stop your AI agent from installing fake packages. In Claude Code:

```
/plugin install carded --marketplace abdullahafaq/carded
```

Check every pull request:

```yaml
- uses: abdullahafaq/carded@v0
```

## What it checks

| Rule                                           | Name              | What it catches                                                   | Default result                    |
| ---------------------------------------------- | ----------------- | ----------------------------------------------------------------- | --------------------------------- |
| [CD001](docs/rules.md#cd001-not-found)         | not-found         | The package doesn't exist, or was unpublished                     | block                             |
| [CD002](docs/rules.md#cd002-lookalike)         | lookalike         | Name is one typo, separator or prefix away from a popular package | block if new or unused, else warn |
| [CD003](docs/rules.md#cd003-brand-new)         | brand-new         | First published in the last 30 days                               | block under 7 days, warn under 30 |
| [CD004](docs/rules.md#cd004-low-downloads)     | low-downloads     | Fewer than 500 downloads last week                                | warn under 50, note under 500     |
| [CD005](docs/rules.md#cd005-install-script)    | install-script    | Runs a script when you install it (npm)                           | warn, block if also new or unused |
| [CD006](docs/rules.md#cd006-no-repository)     | no-repository     | No link to source code                                            | note                              |
| [CD007](docs/rules.md#cd007-deprecated)        | deprecated        | Latest version is deprecated or yanked                            | warn                              |
| [CD008](docs/rules.md#cd008-version-not-found) | version-not-found | The exact version you pinned doesn't exist                        | block                             |

**block** means don't install it. **warn** means take a look first. A **note** shows up in the report but doesn't change the result. Full details, examples and how to tune each one: [docs/rules.md](docs/rules.md).

## Claude Code

Agents are the biggest risk here. They install packages fast, they don't double-check names, and you might not be watching. The carded hook runs before every Bash command Claude Code wants to run. If the command installs a package:

- **block**: the command is denied. Claude reads the reason and is told not to retry with a guessed spelling.
- **warn**: you see the reason in the permission prompt and decide.
- **pass**: nothing happens. You won't notice it's there.

Install it as a plugin (Claude Code 2.1.275 or later):

```
/plugin install carded --marketplace abdullahafaq/carded
```

On older versions:

```
/plugin marketplace add abdullahafaq/carded
/plugin install carded@carded
```

Prefer to wire it up yourself, per project, or with a faster global binary? There's a manual `settings.json` setup in [docs/claude-code.md](docs/claude-code.md#option-2-settingsjson).

It uses the `.carded.json` from the project Claude is working in, so your ignore list applies. The plugin runs a pinned carded version from the public npm registry, so a project's `.npmrc` can't swap it for something else. If carded itself fails or times out (offline, registry down), it gets out of the way: the command runs and a note goes to stderr.

## GitHub Action

```yaml
name: carded
on:
  pull_request:
    paths: ["**/package.json", "**/requirements*.txt", "**/pyproject.toml"]

jobs:
  carded:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: abdullahafaq/carded@v0
        with:
          fail-on: warn # optional, the default is "block"
```

The report goes to the log and the job summary. More examples, including monorepos: [docs/github-action.md](docs/github-action.md).

## Install

| How         | Command           | When                                                        |
| ----------- | ----------------- | ----------------------------------------------------------- |
| Run once    | `npx carded`      | Trying it out, or in scripts                                |
| Global      | `npm i -g carded` | You want `carded` everywhere, and a faster Claude Code hook |
| Per project | `npm i -D carded` | You want everyone on the team to use the same version       |

With a per-project install, add a script so it's easy to remember:

```json
{
  "scripts": {
    "check:deps": "carded"
  }
}
```

Python projects don't need Node in the project itself, just on your machine: `npx carded` reads `requirements.txt` and `pyproject.toml` fine.

## What carded is not

- **Not a malware scanner.** It doesn't read package code. It looks at signals (does it exist, how old is it, who uses it) that catch most fake and squatted packages.
- **Not a vulnerability scanner.** It won't tell you about known CVEs in real packages. Keep using `npm audit`, `pip-audit` or Socket for that. carded covers a different gap: the package that shouldn't be there at all.
- **Not perfect.** A popular package that gets hijacked looks fine to carded, because it is old and widely used. See [limitations](docs/how-it-works.md#limitations).

## Docs

- [Getting started](docs/getting-started.md): install, first scan, reading the output
- [Rules](docs/rules.md): every check, why it matters, what to do
- [Claude Code hook](docs/claude-code.md): stop agents installing fake packages
- [GitHub Action](docs/github-action.md): check pull requests
- [Configuration](docs/configuration.md): `.carded.json`, flags, exit codes
- [How it works](docs/how-it-works.md): data sources, privacy, limitations
- [Development](docs/development.md): project layout, adding rules and ecosystems

## Contributing

Bug reports, false positives and new rule ideas are all welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get set up. Found a security issue in carded itself? Please report it privately: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Abdullah Afaq

<sub>Research cited above: Spracklen et al., "We Have a Package for You! A Comprehensive Analysis of Package Hallucinations by Code Generating LLMs", USENIX Security 2025. [arXiv:2406.10279](https://arxiv.org/abs/2406.10279)</sub>
