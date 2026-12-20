# GitHub Action

Check every pull request that changes your dependencies. If someone (or some agent) adds a fake or suspicious package, the check fails before it gets merged.

## Basic setup

Create `.github/workflows/carded.yml`:

```yaml
name: carded

on:
  pull_request:
    paths:
      - "**/package.json"
      - "**/requirements*.txt"
      - "**/pyproject.toml"

permissions:
  contents: read

jobs:
  carded:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: abdullahafaq/carded@v0
```

The `paths` filter means it only runs when a manifest changes, so it doesn't slow down every PR.

You get two things from a single carded run:

- **The log** shows the normal colored report.
- **The job summary** (the run's summary page) gets a Markdown table of every finding.

The step fails if anything is blocked.

## Inputs

| Input       | Default  | What it does                                                                                                                                                    |
| ----------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`      | `.`      | File or folder to scan. A folder is searched for `package.json`, `requirements*.txt` and `pyproject.toml`.                                                      |
| `recursive` | `false`  | Set to `true` to look in subfolders too. `node_modules`, `.venv`, `.git` and friends are always skipped.                                                        |
| `fail-on`   | (empty)  | When to fail the step: `block`, `warn` (stricter), or `never` (report only). Empty means use `failOn` from `.carded.json`, or `block` if that isn't set either. |
| `version`   | `latest` | Which carded version to install from npm, like `0.1.0`.                                                                                                         |

## Outputs

| Output      | What it is                                                             |
| ----------- | ---------------------------------------------------------------------- |
| `exit-code` | `0` nothing hit `fail-on`, `1` something did, `2` carded couldn't run. |

`exit-code` is always set, even when the step stops early (a bad input, or npm couldn't install carded).

The action needs Node 22 or newer. If the runner has an older Node, the action sets up Node 22 for you.

## How it runs

The action installs carded into the runner's temp folder, from the public npm registry, with install scripts turned off. It runs that install from the temp folder, not from your repo, because npm reads the `.npmrc` of the project it runs in. A pull request could add an `.npmrc` that points npm at someone else's registry, and then the check itself would run their code. This way that file is never read.

Then it runs `carded scan` once in your workspace. The colored report goes to the log, and `--markdown-file "$GITHUB_STEP_SUMMARY"` appends the Markdown copy to the job summary. Text from the registry (like deprecation messages) is escaped in that summary, so a package can't inject links or HTML into it.

## Examples

### Be stricter: fail on warnings too

```yaml
- uses: abdullahafaq/carded@v0
  with:
    fail-on: warn
```

Good for projects where new dependencies should be rare and looked at closely.

### Monorepo

```yaml
- uses: abdullahafaq/carded@v0
  with:
    recursive: "true"
```

Finds every `package.json`, `requirements*.txt` and `pyproject.toml` in the repo. Your own workspace packages (npm, yarn, pnpm and uv workspaces) are skipped as "part of this project", so they don't show up as missing from the registry.

### One folder only

```yaml
- uses: abdullahafaq/carded@v0
  with:
    path: services/api
```

### Report, but never fail

Useful while you're trying it out, or if you'd rather review findings by hand. With `never`, carded exits `0` even if it couldn't reach the registry at all. `exit-code` is still `2` if an input is wrong or carded couldn't be installed:

```yaml
- uses: abdullahafaq/carded@v0
  id: carded
  with:
    fail-on: never

- if: steps.carded.outputs.exit-code != '0'
  run: echo "carded found something, check the job summary"
```

### Pin the version

`@v0` always runs the action from the latest `0.x` release, and by default it runs the latest carded from npm. To lock both:

```yaml
- uses: abdullahafaq/carded@v0.1.0
  with:
    version: "0.1.0"
```

## Private packages and config

If your project uses packages from a private registry, carded can't see them and will block them as not-found. Add a `.carded.json` to the repo root:

```json
{
  "ignore": ["@your-org/*"]
}
```

See [configuration.md](configuration.md#ignoring-private-packages). The action reads the same file, so `failOn` in it works in CI too, as long as you leave the `fail-on` input empty.

## Without the action

The action is a thin wrapper. Any CI that has Node 22 can run carded directly:

```bash
tools="$(mktemp -d)"
(cd "$tools" && npm install --prefix "$tools" --no-save --ignore-scripts --registry=https://registry.npmjs.org/ carded@0.1.0)
node "$tools/node_modules/carded/dist/cli.js" scan --recursive
```

That's what the action does. A plain `npx -y carded scan --recursive` works too, but npx reads the repo's `.npmrc`, which a pull request can change. If your CI runs on pull requests from people you don't know, use the version above.

It exits `1` when something hits `--fail-on`, which fails the job.
