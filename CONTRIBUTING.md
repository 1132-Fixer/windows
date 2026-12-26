# Contributing to 1132 Fixer for Windows

Thank you for helping. This repository is the canonical public source for the Windows app.

## Before you start

- Read the [README](README.md) safety note. The app creates and deletes a local Windows account named `user1`.
- Do not commit secrets, tokens, certificates, `.env` files, or unpacked release binaries.
- Do not open a pull request that rewrites git history.

## Setup

You need Windows 10/11 x64, Node.js 20+, and a machine-wide Zoom Workplace install to exercise the full fix path.

```bash
git clone https://github.com/1132-Fixer/windows.git
cd windows
npm ci
npm test
npm start
```

`git clone` creates a `windows/` directory (the repository name), so `cd windows` is the correct next step. `npm start` launches the Electron app. Most engine tests do not require Zoom. No settings file is needed; the [Configuration reference](docs/development/configuration.md) lists the optional build setting.

## Finding work

Open issues on this repository. Support questions use the Support issue form.
Security reports must not be public issues — see [SECURITY.md](SECURITY.md).

The app layout is documented in [docs/development/architecture.md](docs/development/architecture.md).
Public docs live under [docs/README.md](docs/README.md).

## What is testable without Zoom

`npm test` does not need a Zoom install. The separate support service has its own test suite.

## What needs Windows

Packaged builds, package inventory, and Authenticode checks.

## Physical Windows tests

Use approved physical Windows devices for native tests. Do not use a VM.
Delete and recreate `user1` only in an authorized, isolated test installation
with disposable local profiles and a verified way to restore the system.
Never use an everyday profile. Follow the [native acceptance procedure](docs/releases/6.5.0-acceptance.md).

## Branch naming and commits

- Branch from `main`. Open the pull request against `main`.
- One concern per branch. Names such as `fix/…`, `docs/…`, `chore/…` are fine.
- Write commits in the present tense. Do not rewrite published history.
- Do not bump `package.json` version, add a release tag, or edit the live
  updater feed unless a maintainer is publishing a release.

## Pull requests

1. Fork the repository (or branch from `main` if you have write access).
2. Create a focused branch. One concern per PR.
3. Run `npm test` and keep it green.
4. Fill in the [pull request template](.github/PULL_REQUEST_TEMPLATE.md): describe the user-visible change and how you verified it.
5. Open the PR against `main` on `1132-Fixer/windows`.

Please keep diffs small. Do not bundle a redesign, a release bump, and a dependency upgrade in the same PR.

### Required tests

Run `npm test` before you ask for review. If you change packaging, also build
and run `node scripts/package-inventory.mjs --unpacked dist/win-unpacked` on
Windows.

### Security-sensitive changes

Changes to account create/delete, credentials, elevation, the updater, or
`build/package-allowlist.json` must say so on the pull request template
**Safety impact** section. They need a real code-owner review.

### Branch protection and the review exception

`main` has two rulesets. `default-branch` requires these checks on every pull
request and has no bypass: Build & Test, Code Quality, Support Service,
Dependency audit, Licence and binary inventory, CodeQL and brand-assets. It also
blocks branch deletion. `default-branch-review` requires an approving review,
a code-owner review and approval of the last push.

A repository admin may merge without the second review only through a pull
request, only when every required check is green, and only after writing the
reason in the **Review exception** section of the pull request template. The
exception is never allowed for a change that ticks a **Safety impact** box;
those changes keep a real code-owner review. Nobody has a permanent bypass, and
the rulesets and required checks must not be disabled to merge a change.

### What must not change casually

- Product name **1132 Fixer**
- Electron as the framework
- `appId` `com.hightexas.1132fixer`
- Header mark `assets/brand/app-mark.png`
- Helper-shortcut artwork
- Independence wording
- Repository visibility
- SignPath (not used; do not add it here)

## Breaking changes

A change that deletes `user1` more aggressively, moves the updater feed, or
changes installer identity is a breaking change. Call it out. Do not ship it
inside an unrelated docs PR.

## What belongs here

- The Windows Electron app, installer, updater, and tests.
- Docs that help users or contributors of this app.

What does **not** belong here:

- The macOS app (`1132-Fixer/macos`).
- The browser extension for Chrome, Edge, Brave, and Firefox (`1132-Fixer/browser`).
- The public website at https://botify-network.com/apps/1132-fixer.
- Secrets or production service credentials.

## Releases

Maintainers publish by pushing a `v*` tag. GitHub Actions builds Setup and Portable artifacts onto this repository's Releases. The feed a build polls is fixed at build time by `build.publish` in the commit it was built from; `main` sets that to `https://github.com/1132-Fixer/windows/releases/latest/download/latest.yml`, which the **next** build will use and which no shipped binary polls yet. Shipped v5.6.0 binaries poll the generic `botify-network.com` broker, and v5.5.1 and earlier poll the old Releases repo — see [`docs/development/updater-channel.md`](docs/development/updater-channel.md). Do not point the updater at a different repository without a documented migration. Do not delete `PrimeUpYourLife/1132-Fixer-Windows-Releases` while residual v5.5.1 clients still poll its `latest.yml`; archive it rather than deleting it. Version truth is `package.json`; do not bump it without a matching release.

## Code of conduct

This project follows a [Code of Conduct](CODE_OF_CONDUCT.md). By taking part you agree to uphold it. In short: be precise, be kind, and do not file support reports that include unredacted personal data — if a report contains secrets or private paths, say so in the issue and do not paste the raw dump.
