import { VERSION } from "../version.js";

export const HELP = `carded ${VERSION}
Every package gets carded at the door. Checks npm and PyPI packages for made-up names,
lookalikes and brand-new uploads before you install them.

Usage
  carded                         check the project in this folder
  carded scan [paths...]         check package.json, requirements*.txt and pyproject.toml
  carded check <pkg...>          check package names directly (npm unless you say otherwise)
  carded guard <command...>      check an install command, then run it if nothing is blocked
  carded hook claude             run as a Claude Code PreToolUse hook (reads stdin)

Examples
  npx carded
  npx carded check expresss lodash@4.17.21
  npx carded check --pypi reqeusts        or   npx carded check pypi:reqeusts
  npx carded guard npm install left-pad
  npx carded guard pip install "flask==3.0.0"

Options
  -r, --recursive                look in subfolders too (skips node_modules, .venv, .git)
      --npm, --pypi              registry for "check" (default npm)
      --format <pretty|json|markdown>
      --json                     same as --format json
      --fail-on <block|warn|never>
                                 when to exit with code 1 (default block)
      --min-age <days>           flag packages younger than this (default 30)
      --min-downloads <n>        flag packages with fewer weekly downloads (default 500)
      --ignore <name>            never check this name; ends in * for a prefix (repeatable)
      --concurrency <n>          registry requests at once (default 8)
      --timeout <ms>             per request (default 10000)
  -a, --all                      also list packages that passed
  -q, --quiet                    only print the problems
      --no-color                 plain output
  -h, --help                     show this
  -v, --version                  print the version

Exit codes
  0  nothing hit --fail-on
  1  something did
  2  bad arguments, unreadable files, or nothing could be checked

Config
  Put a .carded.json next to your project:
  { "ignore": ["@acme/*"], "failOn": "warn", "minAgeDays": 30, "minWeeklyDownloads": 500 }

Docs: https://github.com/abdullahafaq/carded
`;
