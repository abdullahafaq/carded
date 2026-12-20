# Contributing to carded

Thanks for wanting to help. carded is small and meant to stay easy to read, so most contributions are small too, and that's great.

## Ways to help

- **Report a false positive.** carded blocked or warned about a package that's fine. [Open an issue](https://github.com/abdullahafaq/carded/issues) with the package name, the registry, and the output.
- **Report a false negative.** carded let through something it should have caught. Same thing, open an issue. If it's live malware, also report it to the registry so it gets taken down.
- **Fix a bug or improve the docs.** If something confused you, it'll confuse the next person too.
- **Add a rule or an ecosystem.** Open an issue first so we can agree on the approach before you put in the work. The steps are in [docs/development.md](docs/development.md).

Found a security issue in carded itself? Don't open an issue, see [SECURITY.md](SECURITY.md).

## Getting set up

You need Node 22 or newer.

```bash
git clone https://github.com/abdullahafaq/carded.git
cd carded
npm install
npm test
```

[docs/development.md](docs/development.md) explains the layout and the scripts.

## Making a change

1. Fork the repo and create a branch from `main`.
2. Make your change. Add or update tests. Tests must not hit the network: use the fake `fetch` in `test/registries/`.
3. Run the checks:

   ```bash
   npm run typecheck && npm run lint && npm test
   ```

   `npm run format` fixes most lint problems for you.
4. If users would notice the change, add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md).
5. Open a pull request. Say what changed and why. For rule changes, include an example package it now catches or stops flagging.

## What gets merged

- **No new runtime dependencies.** carded protects people's supply chain, so it keeps its own empty. Dev dependencies are fine if they earn their place.
- **Fewer false positives beats more detections.** A check that cries wolf gets the whole tool uninstalled. New rules should be conservative.
- **Plain language in user-facing text.** Messages and docs are written for someone who might be installing their first package. Short sentences, no jargon where a normal word works.
- **Small PRs.** One thing per PR is easier to review and quicker to merge.

## Code of conduct

Be kind. This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).
