# Changelog

All notable changes to carded are written down here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html). While carded is on `0.x`, a minor version can change rule severities or defaults. Rule IDs never change.

## [Unreleased]

## [0.1.0] - 2026-12-20

First release.

### Added

- `carded scan` checks `package.json`, `requirements*.txt` and `pyproject.toml` (PEP 621, Poetry, uv and PDM), with `-r` for subfolders.
- Monorepo support: npm, yarn and pnpm workspace members, uv workspace members, `[tool.uv.sources]` path, git, URL and workspace entries, and the project's own package names are skipped as "part of this project" instead of being flagged as missing.
- `carded check` checks package names directly, with `--npm`, `--pypi` or `npm:` / `pypi:` prefixes, and prints the full explanation for each finding.
- `carded guard` checks an install command and only runs it if nothing is blocked. Understands npm, pnpm, yarn, bun, npx, corepack, pip, uv, uvx, poetry and pipx, and looks inside `sh -c`, `bash -c`, backticks, `env` and `xargs`.
- `carded hook claude`, a Claude Code `PreToolUse` hook that denies blocked installs, asks on warnings, and fails open.
- Claude Code plugin: `/plugin install carded --marketplace abdullahafaq/carded`. It runs a pinned carded version from the public npm registry.
- GitHub Action (`abdullahafaq/carded@v0`). Installs carded outside the workspace so a pull request's `.npmrc` can't redirect it, runs one scan with the report in the log and a Markdown job summary, and sets an `exit-code` output.
- Eight rules: CD001 not-found (including unpublished packages), CD002 lookalike, CD003 brand-new, CD004 low-downloads, CD005 install-script, CD006 no-repository, CD007 deprecated, CD008 version-not-found.
- Lookalike matching for typos, separators, prefixes and suffixes, and scopes, against bundled lists of about 5,000 popular packages per registry.
- `.carded.json` config, found by walking up to the repo root: ignore list with prefix globs, thresholds, `failOn`, concurrency and timeout. Unknown keys are an error with a suggested fix.
- Output as `pretty`, `json` or `markdown`. `--markdown-file` appends a Markdown copy of the report to a file, like `$GITHUB_STEP_SUMMARY`. `-a` lists passing packages, `-q` drops the header and closing advice.
- Text from the registry is stripped of control characters, and escaped in Markdown output.
- Library API: `inspect`, `parseInstallCommand`, `parseManifest` and friends.

[Unreleased]: https://github.com/abdullahafaq/carded/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/abdullahafaq/carded/releases/tag/v0.1.0
