# Rules

Every check carded runs has a stable ID, `CD001` to `CD008`. IDs never get reused or renumbered, so it's safe to search for them, link to them, or build on them.

## How findings become a verdict

Each rule that fires produces a **finding** with a severity. The worst finding decides the package's verdict:

| Severity | Verdict | Shown as              |
| -------- | ------- | --------------------- |
| critical | block   | `BLOCK`               |
| high     | block   | `BLOCK`               |
| medium   | warn    | `WARN`                |
| low      | pass    | a note under a `PASS` |

Popular packages (roughly the top 5,000 on each registry) skip the registry lookup and pass straight away. They've been around and are used by millions, so checking their age and downloads tells you nothing. The one exception: if you pin an exact version, carded still looks it up so it can run [CD008](#cd008-version-not-found).

All the numbers below are defaults. You can change them in [configuration](configuration.md#thresholds).

The examples are real `carded scan` output. Where a real package can't make a lasting example (anything brand-new stops being brand-new within a month), the name is a stand-in and the example says so.

## Quick reference

| Rule                              | Name              | Severity                                                           | Ecosystems |
| --------------------------------- | ----------------- | ------------------------------------------------------------------ | ---------- |
| [CD001](#cd001-not-found)         | not-found         | critical; high if unpublished                                      | npm, PyPI  |
| [CD002](#cd002-lookalike)         | lookalike         | high if new or unused, else medium; low for an old scope lookalike | npm, PyPI  |
| [CD003](#cd003-brand-new)         | brand-new         | high under 7 days, medium under 30                                 | npm, PyPI  |
| [CD004](#cd004-low-downloads)     | low-downloads     | medium under 50 a week, low under 500                              | npm, PyPI  |
| [CD005](#cd005-install-script)    | install-script    | medium, high if also new or barely used                            | npm        |
| [CD006](#cd006-no-repository)     | no-repository     | low                                                                | npm, PyPI  |
| [CD007](#cd007-deprecated)        | deprecated        | medium                                                             | npm, PyPI  |
| [CD008](#cd008-version-not-found) | version-not-found | high                                                               | npm, PyPI  |

## Silencing a rule

There's no switch to turn a single rule off. That's on purpose: a rule that's noisy for one package is usually still useful for the next one. You have three options instead:

1. **Ignore the package.** If you know it's fine (your own package, an internal one), add it to `ignore`. carded won't look it up at all.

   ```json
   { "ignore": ["my-tiny-lib", "@acme/*"] }
   ```
2. **Tune the threshold.** Too many age or download warnings? Change `minAgeDays`, `blockAgeDays` or `minWeeklyDownloads`.
3. **Change what fails the run.** `failOn: "never"` reports everything but always exits `0`.

All three are covered in [configuration.md](configuration.md).

---

## CD001: not-found

**Severity:** critical (block) if the name was never published. High (block) if the package existed but was unpublished.

**What it checks:** whether the package is on the registry at all. There are two cases:

- **The registry says 404.** Nobody ever published this name. The finding reads "Doesn't exist on npm. If an AI suggested it, it made it up." (or PyPI).
- **The package page exists but has no versions or releases left.** It was published once and then unpublished or deleted. The finding reads "Was unpublished from npm" (or PyPI). There's nothing to install today, but the name can be claimed again, and whoever claims it gets every install that still points at it.

**Why it matters:** this is the main slopsquatting risk. A package that doesn't exist today can be registered by anyone tomorrow. If an AI tool invented the name, other people are probably getting the same made-up name, which makes it worth an attacker's time to register it. Right now it's harmless (the install just fails). The moment someone claims it, it isn't.

Only a real answer from the registry counts. If the registry times out, returns a 5xx error or your network drops, the package is marked `UNKNOWN`, never "not found", and it doesn't block anything.

**What to do:**

- Check the spelling. Search the registry ([npmjs.com](https://www.npmjs.com), [pypi.org](https://pypi.org)) for what you meant.
- If an AI suggested it, ask it for the real package, or search for the feature you need.
- If it was unpublished, find out why before you look for a copy of it somewhere else. The package page or the project's repository usually says.
- If it's a private package from your own registry, [ignore it](configuration.md#ignoring-private-packages).

**Example:**

```
  BLOCK    reqeusts      pypi  requirements.txt:4
           CD001  Doesn't exist on PyPI. If an AI suggested it, it made it up.
```

---

## CD002: lookalike

**Severity:**

- **High (block)** when the package is new or barely used: less than 30 days old, or fewer than 500 downloads last week.
- **Medium (warn)** when it's established (older and used). Typo, separator and affix lookalikes stay a warning even then, because typo packages get their downloads from people mistyping the real name, so download numbers don't prove much.
- **Low (a note)** for an established scope lookalike (like `@upstash/redis`). Those are usually real integration packages.

If the download stats couldn't be fetched, carded decides by age alone. Missing stats are never a reason to block.

**What it checks:** the name looks like a popular package but isn't it. carded catches four kinds:

| Kind                                 | Example                        | Looks like            |
| ------------------------------------ | ------------------------------ | --------------------- |
| typo                                 | `expresss`, `requets`          | `express`, `requests` |
| separator                            | `reactdom`, `react_dom`        | `react-dom`           |
| affix (a prefix or suffix bolted on) | `lodash-js`, `python-requests` | `lodash`, `requests`  |
| scope                                | `@fake/lodash`                 | `lodash`              |

On PyPI, `-`, `_` and `.` are treated as the same character by the registry itself (`python_dateutil` and `python-dateutil` are one package), so separator lookalikes mostly matter on npm.

Typo matching scales with name length so short names don't match everything: names of 4 characters or fewer are never typo-matched, 5 to 8 characters allow 1 edit, 9 or more allow 2. Swapped letters (`reqeusts`) count as one edit.

**Why it matters:** typosquatting is the oldest trick on package registries. You type fast, you miss a letter, you install malware. AI tools make it worse because they mangle names in very human ways.

A lookalike that's new or unused is blocked. One that's old and used still gets a warning, because those downloads may well be typos. Only an established scope lookalike drops to a note.

**What to do:**

- You almost certainly meant the popular one. Fix the name.
- If you really do want this package, check its repository and publisher, then [ignore it](configuration.md#ignoring-private-packages).

**Examples:**

`expresss` has been on npm since 2016 and gets several hundred downloads a week, almost all from people mistyping `express`. Established, so it's a warning:

```
  WARN     expresss      npm   package.json:7
           CD002  Looks like "express", one typo away
           CD006  No link to the source code
```

`reactdom` has under 500 weekly downloads, so it's blocked. npm itself now holds the name, and deprecated it so nobody can misuse it.

```
  BLOCK    reactdom      npm   package.json:5
           CD002  Looks like "react-dom" with the dashes moved around
           CD007  Deprecated: Package no longer supported. Contact support@npmjs.com for more info.
           CD004  Only 435 downloads last week
```

---

## CD003: brand-new

**Severity:** high (block) if first published less than 7 days ago. Medium (warn) if less than 30 days ago.

**What it checks:** when the package was first published. Not the latest version, the very first one.

**Why it matters:** malicious packages usually get reported and removed within days. A package that's a week old hasn't had time to be looked at by anyone. Most real dependencies you'd want in a project have been around for months.

**What to do:**

- Open the package page. Who publishes it? Is there a real repository with real history?
- If it's a legit new release you were expecting (a new package from a team you know), install it and move on. Consider ignoring it until it ages past the threshold.
- Tune with `minAgeDays` (warn) and `blockAgeDays` (block).

**Example** (the name is a stand-in):

```
  WARN     shiny-new-thing  npm   package.json:8
           CD003  First published 12 days ago
```

---

## CD004: low-downloads

**Severity:** medium (warn) under 50 downloads last week. Low (a note) under 500.

**What it checks:** weekly downloads from [api.npmjs.org](https://github.com/npm/registry/blob/main/docs/download-counts.md) or [pypistats.org](https://pypistats.org). If the stats service can't be reached, this rule is skipped. Unknown download stats are never a reason to block, here or in any other rule.

**Why it matters:** a package nobody uses is a package nobody has checked. On its own it's not a red flag: plenty of good small packages exist. Combined with other signals (brand-new, a lookalike name, install scripts) it matters a lot.

**What to do:**

- Look at the repository. Is it maintained? Does it do what you need?
- For tiny utilities, consider writing the 10 lines yourself.
- Tune with `minWeeklyDownloads`. The warn level is one tenth of it.

**Example** (the name is a stand-in):

```
  WARN     tiny-date-helper  npm   package.json:20
           CD004  Only 31 downloads last week
```

---

## CD005: install-script

**Severity:** medium (warn). High (block) if the package is also less than 30 days old or has fewer than 500 weekly downloads.

**What it checks:** npm only. Whether the latest version has a `preinstall`, `install` or `postinstall` script. These run automatically, on your machine, the moment you install.

**Why it matters:** install scripts are how most npm malware actually does its damage: stealing tokens, SSH keys, crypto wallets, environment variables. You don't even need to import the package. Plenty of legit packages use them (to download a binary, compile native code), but those are usually popular and pass the fast path anyway. A new or unknown package with an install script is the classic malware pattern.

**What to do:**

- Look at what the script does. It's in the package's `package.json` under `scripts`.
- If you're not sure, install with scripts off: `npm install --ignore-scripts <name>`.

**Example:**

`geckodriver` downloads the Firefox driver binary in a `postinstall` script. It's established, so this is only a warning:

```
  WARN     geckodriver   npm   package.json:6
           CD005  Runs code when you install it (postinstall)
```

The same script on a package that's a few days old, or that almost nobody downloads, would be a block.

---

## CD006: no-repository

**Severity:** low (a note)

**What it checks:** the package doesn't link to its source code. For npm that's the `repository` field. For PyPI, carded looks through the project URLs for GitHub, GitLab, Bitbucket or Codeberg.

**Why it matters:** with no source link, you can't see what you're installing or who's behind it. Lots of fine packages skip this field, so it's only a note. It's useful context next to other findings.

**What to do:** nothing urgent. If other rules fired too, treat this as one more reason to be careful.

---

## CD007: deprecated

**Severity:** medium (warn)

**What it checks:** the latest version is marked deprecated on npm, or every file of the latest release is yanked on PyPI. The author's message is shown when there is one, cut to one line, with control characters stripped (anyone who publishes a package can write that message).

**Why it matters:** deprecated packages don't get security fixes. Sometimes the message points you at a replacement. Sometimes a package was deprecated because it was compromised.

**What to do:** read the message. Usually it tells you what to use instead.

**Example:**

```
  WARN     left-pad      npm   package.json:11
           CD007  Deprecated: use String.prototype.padStart()
```

---

## CD008: version-not-found

**Severity:** high (block)

**What it checks:** you pinned an exact version (`"1.2.3"`, `==1.2.3`) and that version isn't on the registry.

**Why it matters:** either the version is a typo (the install will fail anyway) or it was removed. Registries remove versions for a reason, and malware is a common one. AI tools also invent version numbers just like they invent names.

**What to do:** check the package's real versions (`npm view <name> versions` or its PyPI page) and pin one that exists.

**Example:**

```
  BLOCK    axios         npm   package.json:9
           CD008  Version 9.4.1 doesn't exist
```
