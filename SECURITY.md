# Security policy

carded is a security tool, so bugs in it matter more than usual. Thanks for looking.

## Reporting a vulnerability

**Please don't open a public issue.** Report it privately instead:

1. Go to the [Security tab](https://github.com/abdullahafaq/carded/security) of this repo.
2. Click **Report a vulnerability**.
3. Tell me what you found, how to reproduce it, and what an attacker could do with it.

You'll get a reply within a few days. Once it's confirmed, I'll work on a fix, agree a disclosure date with you, and credit you in the advisory unless you'd rather stay anonymous.

## Supported versions

Only the latest `0.x` release gets security fixes. Update first and check the issue still happens.

## In scope

Things that are a vulnerability in carded:

- carded **executing code** it shouldn't: from a manifest, a registry response, a hook event, or the popular package data
- **`guard` running a command it should have blocked**, or running something other than what you typed
- **The Claude Code hook allowing an install it should deny** because of a parsing trick (a crafted command that hides a package from carded)
- carded **sending data it says it doesn't** (anything other than package names to the public registries)
- **Crashes or hangs triggered by crafted input** that an attacker controls, like a registry response or a manifest in a pull request
- Problems in the **GitHub Action** or the **Claude Code plugin** that could leak secrets, let a pull request run code it shouldn't, or swap the carded that runs for something else (for example through a project's `.npmrc`)

## Not a vulnerability

- **A false negative.** carded missed a fake or malicious package. That's a detection gap, not a hole in carded. Please [open a normal issue](https://github.com/abdullahafaq/carded/issues) with the package name: it helps tune the rules. (If the package is live malware, also report it to [npm](https://docs.npmjs.com/reporting-malware-in-an-npm-package) or [PyPI](https://pypi.org/security/) so it gets taken down.)
- **A false positive.** carded blocked a real package. Open a normal issue.
- **The hook failing open.** When carded can't reach the registry or times out, it lets the command through. That's documented, deliberate behavior. See [docs/claude-code.md](docs/claude-code.md#fail-open).
- **Things carded says it doesn't do,** like reading package code or catching a hijacked popular package. See [limitations](docs/how-it-works.md#limitations).
