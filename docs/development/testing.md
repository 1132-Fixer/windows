# Testing

From a clone of this repository on Windows:

```powershell
npm ci
npm test
```

`npm test` is the unit and integration smoke chain in `package.json`. It covers
copy, identity, independence wording, brand placement, Fix-now routing,
cancellation, profile safety, Electron isolation, the updater channel, the
screen action map (`tools/screen-actions-smoke.js`), the plain-English
Details model (`tools/details-view-smoke.js`) and the release checksum
manifest bytes (`tools/release-checksums-smoke.js`: no CR, no BOM, final LF,
sorted, hashes match, `sha256sum -c` passes unmodified and rejects a wrong
digest or changed binary; needs `sha256sum` — coreutils or Git for Windows).
The repository byte-format verifier rejects CRLF regardless of the installed
tool version. GNU Coreutils 9.0 and later accept CRLF checksum input, so that
tool's acceptance does not replace the repository's strict LF gate.

Windows native fixtures require PowerShell 7. They do not use an execution-policy
override or fall back to Windows PowerShell 5.1. The native portion of
`packaged-runtime-smoke.js` also needs an already elevated test token: it creates
GUID-named directories directly under `C:\Users` to test the production quarantine
geometry. A limited token cannot qualify those cases. Do not relax directory
permissions or modify real profiles to make the test pass. Use the existing
authorized elevated test executor, and record its host, source hashes and result.
These temporary filesystem fixtures are separate from a real helper-account reset,
which still needs the disposable target and rollback described below.

On a host that is not elevated, `packaged-runtime-smoke.js` no longer stops at
an assertion inside those two fixtures. It reports them as **NOT RUN** with the
reason "elevation required" and runs every other check. The two fixtures are
required, so the default run still exits 1, with a **BLOCKED** line that says
it is a host condition and not a product defect. `npm test` on such a host
therefore still fails, as the rule against skipping a required check demands.
For a reduced run of only the checks the host can do, pass
`--allow-not-elevated`: it exits 0, says it is not the required suite, and
never says "authoritative". The suite decides this
with two facts: the token's integrity level (the production probe) and a real
attempt to create one empty, randomly named folder under `C:\Users`, removed
at once. In CI (`GITHUB_ACTIONS=true`) a host that is not elevated is a
failure, so the fixtures cannot be skipped there without notice.

## Windows tool and preflight regression checks

These Node-only checks run in `npm test`:

- `tools/windows-tools-smoke.js`: OS-loaded DLL consensus, forged environment
  and folder candidates, mismatching roots, missing DLLs, malformed paths,
  unavailable reports, caching, spaces and Unicode, and probe-result validation.
  On Windows it also starts a real Node child with forged `SystemRoot`/`WINDIR`
  and an empty PATH, then runs read-only commands through the trusted executable.
- `tools/preflight-regression-smoke.js`: the real preflight function with
  controlled process results. Empty output, malformed or incomplete JSON,
  nonzero exit, timeout and launch failure each produce one check blocker;
  none invents seven missing tools. A successful inventory can report actual
  missing tools, and service-check failure cannot pass the repair gate.
- `tools/windows-process-smoke.js`: actual production process functions with
  controlled children, deadline and single completion checks, UTF-8 chunk
  decoding, and stdin failures.
- `tools/packaged-runtime-smoke.js`: the actual acceptance gate with controlled
  main-process facts. Missing APIs, wrong archives, conflicting DLLs and failed
  child commands cannot produce a passing runtime result. On Windows it also tests
  real path identity, private quarantine ACLs and retained directory leases using
  uniquely owned fixtures. Account mutations use synthetic modules.
- `tools/profile-cleanup-methods-smoke.js`: actual cleanup functions on disposable
  trees with junction and literal-name sentinels. Busy profiles, unknown ACLs,
  enumeration failures, identity drift, escaped children and lease mismatch must
  refuse final deletion. Its profile/ACL adapters are synthetic; this check does
  not replace privileged runtime or disposable repair acceptance.
- `tools/ps-encoding-smoke.js`: fixed UTF-8 standard-input transport, no
  dynamic script or helper secret in arguments or a temporary script file,
  and the PowerShell preparation contract.

These checks prove the source contracts. They do not prove what stopped
PowerShell on a reported user's PC. Preserve process status and checked paths
in a redacted Support Report to diagnose that environment.

On an approved physical Windows test device, run Setup and Portable from
folders with spaces and with a restricted or empty PATH. Confirm the tool
check uses Windows system-folder executables and that **Fix now** reaches the
expected repair gate. Also test missing-tool and failed-check cases without
changing the real system tools: use the controlled fixtures, then confirm
their renderer outcomes in the capture harness. A failed check must show one
plain-English explanation with retry and support actions. Report unavailable
Windows runtime or packaged cases as `not-run`.

`tools/packaged-acceptance.js` has mandatory actual Electron main-process
checks for the shipped archive hash, diagnostic-report availability, all three
loaded OS DLLs, resolved system tools and a read-only PowerShell command. A
separate launch supplies fake Windows tool folders, forged root variables and
an empty PATH. These cases fail if the packaged runtime cannot establish OS
authority or execute the trusted command; a Node-only pass cannot replace them.
The driver records only narrow runtime metadata, never the diagnostic report.
CI uses `--test-copy` for non-interactive diagnostic automation. A successful
CI execution stays useful as packaged-code evidence, but its report is explicitly
`diagnostic` and `releaseGateEligible=false`. Native release evidence must bind
the exact unmodified executable hash and head, isolated physical test device with UAC enabled,
effective bundled support endpoint/revision, mandatory cases and operator
attestation.

## Rendered screens (headless Chromium)

```bash
npm install -g playwright   # once; downloads Chromium
node tools/ready-screen-capture.js --out artifacts/ready-screen
```

Renders the real `index.html`, `renderer.js` and shell with a mocked
`window.electronAPI`, drives Checking, Ready, Fixing, Complete, Unable and
Blocked through the real renderer paths at 520×600 (100/125/150 %), 520×560
and 440×520, and checks that each screen shows only its allowed controls.
A verified repair leaves Complete visible. Open Explore from About and
press Escape to return focus to About.
Check for no document or nested scrollbar on the underlying screens, nothing outside
the viewport, footer not overlapped, focus rings and 24px targets, the
Details round trip (open, category, Back to details, Back, Escape) with the
checkbox preserved and focus returned, and no technical text on the Details
surface. Label every capture "harness render — real page code and assets,
mocked electronAPI"; the packaged binary is proven by
`tools/packaged-acceptance.js` on CI (diagnostic packaged-code evidence, not
native UAC or final-artifact acceptance).

## What does not need Zoom

Most `tools/*-smoke.js` suites are offline. They read source and fixtures.

## What needs Windows

Packaged portable/NSIS builds, `scripts/package-inventory.mjs` against
`dist/win-unpacked`, and Authenticode checks.

## Packaged update acceptance (version A → version B)

Unit tests cannot prove that an installed app updates itself. From an
**elevated** Windows session (the per-machine installer and the
requireAdministrator app would otherwise each need a Windows approval prompt
that automation cannot answer):

```bash
node tools/build-update-test-pair.js
```

```bash
node tools/packaged-update-acceptance.js
```

The first builds two real NSIS installers (default 6.9.0 and 6.9.1) whose
only difference from a release is a generic update feed at
`http://127.0.0.1:47831/`. The second uninstalls any existing copy, installs
A, launches it from the installed path, serves B, waits for *Ready to
restart*, approves, and proves B was applied to the same directory,
relaunched itself from the canonical executable, logged the verified
relaunch, opens again on manual reopen, and left shortcuts, registry
records and app data correct. Evidence (report, screenshots, updater log
excerpt) lands in `update-acceptance/evidence/`. The reboot check is
reported as not-run and is done by hand. `--keep` leaves B installed;
`--dry-run` checks preconditions only.

## Packaged inactivity acceptance (real elapsed time)

```bash
node tools/packaged-inactivity-acceptance.js --exe "dist/win-unpacked/1132 Fixer.exe"
```

Drives a throwaway asInvoker copy of the unpacked build (no approval
prompt) through the real 30 s warning and 60 s exit, activity reset,
reopen, keyboard, reduced motion and the 100/125/150 % layouts. With
`--feed-dir <dir holding latest.yml + installer>` it also proves a verified
update waiting to install suspends the warning. Evidence lands in
`inactivity-evidence/`. Cases that need elevation (a running repair, an
installing update) are reported as not-run and covered by
`tools/inactivity-smoke.js` and `tools/packaged-update-acceptance.js`.

## Tests that require isolation

Use only approved physical Windows devices for native tests. Do not use a VM.
Before you delete and recreate `user1`, verify the local account identity and
confirm that its profile is unloaded. Use an authorized, disposable local
profile on an isolated test installation with verified rollback. Never use
an everyday profile. Launch Zoom as the test account and verify that Windows
did not load a temporary profile. Follow the [native acceptance procedure](../releases/6.5.0-acceptance.md).

## Visual acceptance

Brand-guard CI is not packaged visual proof. Packaged Electron screenshots of
Checking, Ready, Fixing, Success, and Failure belong under this repository
when they are captured from the shipped `.exe`.

## Profile service regression (#252)

`node tools/profile-service-health-smoke.js` verifies the read-only service
probe, rejects timeouts, nonzero exits, missing/contradictory output and adapter
errors, and exercises both repair gates with mocked adapters. It also rejects
service restart/stop commands in the repair source. `npm test` includes it.

These tests do not establish native crash causation or Windows recovery. Before
merge or release, use a disposable Windows 11 Home installation on an isolated
physical device to verify healthy
repair, unhealthy-service refusal, ordinary app launch and elevation afterward,
and absence of new UserManager crashes. Capture the installed version/hash,
service states and Application/System events before and after. Do not reproduce
by resetting a helper account on the affected everyday workstation. The
remaining loaded-profile/teardown safety work is tracked in #252; this patch
must not be described as full incident resolution.

## Support submission boundary

`tools/support-submission-smoke.js` exercises the actual desktop client and
renderer submission handler against a local mock endpoint. It checks one POST,
acknowledgment validation, failed responses, draft retention, explicit retry,
size limits and numeric overall ratings. No live Discord message is posted.
The separate support service owns its HTTP and Discord integration tests;
this Windows repository does not need Postgres or Redis.

## Helper-profile safety and native test shell (#252)

The repair checks the exact local SID before process termination and refuses a
loaded, special, mounted or unverified profile. Cleanup rechecks the same guard
before directory/key mutations and account deletion. It does not force a live
profile hive to unload. The source tests exercise these refusals through the
actual repair function with mocked Windows adapters.

Operator/native test drivers use PowerShell 7 from the standard installation
on the verified Windows volume. They do not search PATH or fall back to Windows
PowerShell 5.1. Missing PowerShell 7 blocks the native check. Non-Windows runs
report the native portions as not-run; Node/mocked checks do not establish
native profile cleanup or final-artifact release acceptance. The app's inbox
PowerShell compatibility contract remains separately testable; using PowerShell
7 for these drivers does not prove that legacy host compatibility.

## Private design dependency fetch

CI uses `.github/scripts/fetch-design-system.js` and the existing
`DESIGN_SYSTEM_TOKEN` read-only credential contract. It checks the canonical
submodule URL and exact consumer pin before a credentialed fetch. The private
header is passed only in the git child's environment, with tracing disabled;
it is not written to disk or command arguments. Missing credentials, an
unavailable repository/commit, or a mismatched checkout fail the required gate.

The preferred credential is `DESIGN_SYSTEM_DEPLOY_KEY`: a read-only deploy key
registered on `1132-Fixer/design-system` only. When it is set, the token is not
used. The script rewrites only the canonical design URL to SSH, pins GitHub's
published Ed25519 host key, and writes the key to a private temporary directory
that it removes after the fetch. To rotate it, add a new read-only deploy key to
the design repository, set the secret, then delete the old deploy key.
There is no public/anonymous or alternate-design fallback. Test the boundary
with `node tools/design-fetch-smoke.js`; mocked success does not prove that
CI currently has the required private repository access.
