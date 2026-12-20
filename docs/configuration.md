# Configuration

carded works with no config. When you need to change something, you have two places: a `.carded.json` file in your project, or command-line flags. Flags win over the file.

## `.carded.json`

Put it in your project root. carded looks for it in the folder you run it from, then in each parent folder, and uses the first one it finds. It stops at the folder that has `.git` (your repo root), or at the filesystem root if there's no repo. So running carded from a subfolder still picks up the file at the top of the repo.

Every field is optional:

```json
{
  "ignore": ["@acme/*", "internal-*", "my-local-tool"],
  "failOn": "block",
  "minAgeDays": 30,
  "blockAgeDays": 7,
  "minWeeklyDownloads": 500,
  "concurrency": 8,
  "timeoutMs": 10000
}
```

| Key                  | Default   | What it does                                                                                                                                                             |
| -------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ignore`             | `[]`      | Package names carded never checks. See [below](#ignoring-private-packages).                                                                                              |
| `failOn`             | `"block"` | When to exit with code `1`: `"block"`, `"warn"`, or `"never"`.                                                                                                           |
| `minAgeDays`         | `30`      | Packages younger than this get a warning ([CD003](rules.md#cd003-brand-new)). Also used by [CD002](rules.md#cd002-lookalike) and [CD005](rules.md#cd005-install-script). |
| `blockAgeDays`       | `7`       | Packages younger than this get blocked ([CD003](rules.md#cd003-brand-new)).                                                                                              |
| `minWeeklyDownloads` | `500`     | Fewer weekly downloads than this gets a note, fewer than a tenth of it gets a warning ([CD004](rules.md#cd004-low-downloads)). Also used by CD002 and CD005.             |
| `concurrency`        | `8`       | How many registry requests run at once.                                                                                                                                  |
| `timeoutMs`          | `10000`   | How long to wait for each request, in milliseconds. Must be 1 or more.                                                                                                   |

If the file has a typo or a wrong type, carded stops with an error instead of ignoring it. That includes keys it doesn't know: write `"ignores"` instead of `"ignore"` and you get an error that suggests `ignore`, instead of a run that quietly skips your ignore list.

The Claude Code hook does the same search, starting from the folder the agent is working in, so the same file covers the hook too.

## Ignoring private packages

carded checks the public npm registry and PyPI. If you use packages from a private registry (your company's, GitHub Packages, a local Verdaccio), carded can't see them and will block them as not-found. Ignore them:

```json
{
  "ignore": ["@acme/*", "acme-*"]
}
```

A pattern is either:

- an **exact name**: `"my-package"`
- a **prefix** ending in `*`: `"@acme/*"` matches everything in the `@acme` scope, `"acme-*"` matches `acme-utils`, `acme-auth` and so on

Matching ignores case. There's no other glob syntax: `*` only works at the end.

Ignored packages show up as `SKIPPED` and are never sent anywhere.

You don't need to ignore your own monorepo packages. Workspace members and the project's own package names are skipped automatically, with the reason "part of this project". See [how it works](how-it-works.md#the-flow).

You can also ignore from the command line (repeat the flag for more):

```bash
carded --ignore "@acme/*" --ignore my-local-tool
```

Flag ignores are added to the ones in the file, not swapped for them.

## Thresholds

The defaults are tuned to catch fake packages without nagging you about normal ones. If you work with a lot of new or niche packages, loosen them. If you want to be careful, tighten them.

```bash
carded --min-age 14 --min-downloads 100
```

`blockAgeDays` has no flag, set it in `.carded.json`.

## Flags

| Flag                                | What it does                                                                            |
| ----------------------------------- | --------------------------------------------------------------------------------------- |
| `-r`, `--recursive`                 | `scan`: look in subfolders too                                                          |
| `--npm`, `--pypi`                   | `check`: which registry (default npm). Or use prefixes: `npm:left-pad`, `pypi:requests` |
| `--format <pretty\|json\|markdown>` | Output format (default `pretty`)                                                        |
| `--json`                            | Same as `--format json`                                                                 |
| `--fail-on <block\|warn\|never>`    | When to exit with code `1` (default `block`)                                            |
| `--min-age <days>`                  | Sets `minAgeDays`                                                                       |
| `--min-downloads <n>`               | Sets `minWeeklyDownloads`                                                               |
| `--ignore <name>`                   | Adds to `ignore`. Repeatable. End with `*` for a prefix                                 |
| `--concurrency <n>`                 | Sets `concurrency`                                                                      |
| `--timeout <ms>`                    | Sets `timeoutMs`. Must be 1 or more                                                     |
| `--markdown-file <path>`            | After the normal output, also append the Markdown report to this file                   |
| `-a`, `--all`                       | Also list packages that passed                                                          |
| `-q`, `--quiet`                     | Leave out the header and the closing advice                                             |
| `--no-color`                        | Plain output. carded also respects `NO_COLOR` and `FORCE_COLOR`                         |
| `-h`, `--help`                      | Show help                                                                               |
| `-v`, `--version`                   | Print the version                                                                       |

## Exit codes

| Code | Meaning                                                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`  | Nothing hit the `--fail-on` level                                                                                                           |
| `1`  | Something did                                                                                                                               |
| `2`  | Bad arguments, a file that couldn't be read, or nothing could be checked at all (for example, you're offline) and `--fail-on` isn't `never` |

If only _some_ lookups fail, those packages are marked `UNKNOWN` and the run carries on. `UNKNOWN` doesn't fail the run on its own.

`--fail-on never` always exits `0`, even if every lookup failed. Exit code `2` then only means bad arguments or a file that couldn't be read.

`guard` is different: if nothing is blocked it runs your command and exits with that command's exit code.

## Output formats

- **`pretty`** (default): the colored terminal report.
- **`markdown`**: a table you can drop into a PR comment or `$GITHUB_STEP_SUMMARY`. Text that comes from the registry (deprecation messages, yank reasons) is escaped, so a package can't inject Markdown or HTML into your summary.

Want both at once? `--markdown-file <path>` prints the normal output and also appends the Markdown report to a file. That's how the [GitHub Action](github-action.md) fills the job summary with a single run:

```bash
carded --markdown-file "$GITHUB_STEP_SUMMARY"
```

- **`json`**: the full report for scripts. The shape:

```json
{
  "version": "0.1.0",
  "packages": [
    {
      "spec": {
        "ecosystem": "npm",
        "name": "expresss",
        "range": "^0.0.0",
        "source": { "file": "package.json", "line": 7 }
      },
      "verdict": "warn",
      "findings": [
        {
          "id": "CD002",
          "rule": "lookalike",
          "severity": "medium",
          "title": "Looks like \"express\", one typo away",
          "detail": "..."
        },
        {
          "id": "CD006",
          "rule": "no-repository",
          "severity": "low",
          "title": "No link to the source code",
          "detail": "..."
        }
      ],
      "info": {
        "ecosystem": "npm",
        "name": "expresss",
        "createdAt": "2016-08-15T18:34:04.884Z",
        "latestVersion": "0.0.0",
        "weeklyDownloads": 788,
        "...": "..."
      },
      "lookalike": { "target": "express", "reason": "typo", "distance": 1 }
    }
  ],
  "summary": { "total": 14, "block": 2, "warn": 1, "pass": 11, "unknown": 0, "skipped": 0 },
  "durationMs": 1512
}
```

Rule IDs (`CD001` to `CD008`) are stable, so it's safe to filter on them. The full types are in [`src/core/types.ts`](../src/core/types.ts).

For example, with `jq`, list every blocked name:

```bash
carded --json | jq -r '.packages[] | select(.verdict == "block") | .spec.name'
```

## Using carded as a library

Everything the CLI does is available from JavaScript:

```js
import { inspect, parseInstallCommand } from "carded";

const report = await inspect(parseInstallCommand("npm install express-jwt-guardian"));
if (report.summary.block > 0) {
  console.log("not installing that");
}
```

`inspect(specs, { config })` takes the same options as `.carded.json`. The exports are listed in [`src/index.ts`](../src/index.ts).
