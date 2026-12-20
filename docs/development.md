# Development

How carded is put together, and how to change it.

## Setup

You need Node 22 or newer.

```bash
git clone https://github.com/abdullahafaq/carded.git
cd carded
npm install
npm test
```

Run your local build against a real project:

```bash
npm run build
node dist/cli.js scan ../some-project
```

## Scripts

| Script                | What it does                      |
| --------------------- | --------------------------------- |
| `npm test`            | Run the tests once (vitest)       |
| `npm run test:watch`  | Run tests on every save           |
| `npm run typecheck`   | TypeScript, no output             |
| `npm run lint`        | Biome lint and format check       |
| `npm run format`      | Biome, fixing what it can         |
| `npm run build`       | Compile to `dist/`                |
| `npm run update-data` | Refresh the popular package lists |

Before you open a PR, `npm run typecheck && npm run lint && npm test` should all pass. CI runs the same on Linux, macOS and Windows.

## Layout

```
src/
  cli.ts                     bin entry
  index.ts                   public library API
  cli/                       argument parsing, help, exit codes
    commands/                scan, check, guard, hook
  core/
    types.ts                 shared types: every module talks through these
    config.ts                defaults, .carded.json, ignore matching
    rules.ts                 one function per rule, CD001 to CD008
    verdict.ts               findings to verdict, summary
    inspect.ts               the orchestrator: specs in, report out
  registries/                npm and PyPI clients, fetch with timeout and retry
  manifests/                 package.json, requirements.txt, pyproject.toml parsers
  install-commands/          turns "npm i foo && pip install bar" into package specs
  similarity/                edit distance and lookalike matching
  data/                      generated popular package lists (don't edit by hand)
  report/                    pretty, json and markdown output
scripts/
  update-popular.mjs         regenerates src/data/
  clean.mjs                  removes dist before a build
test/                        mirrors src/
action.yml                   the GitHub Action
hooks/hooks.json             the Claude Code plugin hook
```

A few ground rules that keep the project easy to trust:

- **Zero runtime dependencies.** carded is a security tool. Every dependency is more supply chain. Node's built-ins (`fetch`, `parseArgs`, `fs`) cover everything.
- **Tests never hit the network.** Registry clients take an injectable `fetch`. Use the fake in `test/registries/fake-fetch.ts` and fixtures in `test/fixtures/`.
- **Strict TypeScript.** No `any`, no `!` unless it's provably safe. ESM with `.js` endings on relative imports.
- **Comments say why, not what.**

## Adding a rule

1. **Pick the next ID.** Add it to the `RuleId` union in `src/core/types.ts` with a short comment. IDs are permanent: never reuse or renumber one, even if a rule is removed.
2. **Write the rule** in `src/core/rules.ts`. A rule is a function that takes the context (spec, registry info, lookalike match, config, current time) and returns a `Finding` or `undefined`. Keep `title` to one plain line. Put the "what to do" in `detail`.
3. **Add it to `RULES`** in the same file.
4. **Pick the severity carefully.** `critical` and `high` block installs, `medium` warns, `low` is a note. A rule that blocks real packages often will get carded uninstalled. When in doubt, start at `medium`.
5. **Test it** in `test/core/rules.test.ts`: the case it catches, the case it shouldn't, and the threshold edges.
6. **Document it** in [rules.md](rules.md) (same shape as the others) and add it to the table in the main README.
7. **Add a line to the changelog** under Unreleased.

## Adding an ecosystem

Bigger job, very welcome. Using Cargo as an example:

1. Add `"cargo"` to `Ecosystem` in `src/core/types.ts`.
2. **Registry client:** `src/registries/cargo.ts`, returning a `RegistryClient`. Only a real 404 is `not-found`. Everything else that fails is `error`. Download stats failing must never fail the lookup.
3. **Name normalization:** handle it in `normalizeName` in `src/registries/index.ts` (how does the registry treat case, `-` and `_`?).
4. **Manifest parser:** `src/manifests/cargo-toml.ts`, and teach `findManifests` the file name.
5. **Install commands:** teach `src/install-commands/parse.ts` about `cargo add` and `cargo install`.
6. **Popular list:** add a source to `scripts/update-popular.mjs` that writes `src/data/popular-cargo.ts`, and wire it into `src/similarity/lookalike.ts`. Pick conservative affixes for that ecosystem.
7. **Rules:** check each rule still makes sense. Some won't apply (CD005 is npm only).
8. Tests with fixtures for all of the above, then update [how-it-works.md](how-it-works.md) and the README.

## Updating the popular lists

```bash
npm run update-data
```

This pulls the latest [npm-high-impact](https://github.com/wooorm/npm-high-impact) and [top-pypi-packages](https://github.com/hugovk/top-pypi-packages) lists and rewrites `src/data/popular-*.ts`. The script reads the upstream files as text and never executes them.

Do this before each release, look over the diff for anything odd, and commit it on its own so it's easy to review.

## Releasing

1. Update the popular lists (above) if it's been a while.
2. Move the Unreleased notes in `CHANGELOG.md` under a new version heading with today's date.
3. Bump the version in four places, all to the same number: `version` in `package.json`, `VERSION` in `src/version.ts`, `version` in `.claude-plugin/plugin.json`, and the `carded@<version>` in the command in `hooks/hooks.json` (the Claude Code plugin pins an exact version). A test fails if they drift, and so does the release workflow.
4. Commit, then tag and push:

   ```bash
   git tag v0.2.0
   git push origin main v0.2.0
   ```

The release workflow takes it from there: it checks the tag matches `package.json` and that `hooks/hooks.json` pins the same version, runs lint, typecheck, tests and build, publishes to npm with provenance, creates the GitHub release from the changelog section, and moves the major tag (`v0`) so `uses: abdullahafaq/carded@v0` picks up the new version. Versions with a `-` (like `0.2.0-beta.1`) go to the `next` dist-tag and don't move the major tag.
