# Completion register (1132 Fixer 6.5.0)

Source of truth for every outstanding requirement across `1132-Fixer/windows`,
`1132-Fixer/design-system` and `1132-Fixer/support-reporting` (private; only
contract-level facts appear here). Status words: DISCOVERED, IN_PROGRESS,
IMPLEMENTED, INTEGRATED, VERIFIED, RELEASED, SUPERSEDED, BLOCKED.
VERIFIED needs objective evidence in the row. Opened 2026-12-11.

| ID | Source | Requirement | Status | Commit / PR | Evidence or blocker |
| --- | --- | --- | --- | --- | --- |
| R01 | windows#285 | Remove temporary node-gyp override | INTEGRATED | #304 `bd1292f` | Merged on green required checks. |
| R02 | windows (audit) | No high or critical dependency advisory (cross-spawn critical; tar high) | INTEGRATED | #313 | Merged on 7 of 7 required checks; both Copilot review threads fixed and resolved (tar shim error handler; Windows batch-file test). Dependabot #312 closed as superseded. Not yet VERIFIED on a packaged build. |
| R03 | windows#252 | Residual-drain regression test | INTEGRATED | #305 `f407364` | Merged on 7 of 7 required checks. |
| R04 | design-system#19, windows#303 (A09) | Primary fill and accent text reach 4.5:1; split `primary` / `primary-text` | IN_PROGRESS | ds#19 head `00f420c`, windows#303 | Contrast table in ds#19. Code owner `patricktobias86` approved. PR is a draft; `JG2547` has read-only access, so a maintainer with write access must mark it ready and merge with a merge commit (request posted 2026-12-12). The `hightexas` identity is not used until the operator decides. #303 follows the merge. |
| R05 | windows#238 | Feedback endpoint (support service) | BLOCKED | none | Live service needs the Discord bot credential handoff (support-reporting#2); written decision forbids copying the token. App declares support unavailable and keeps the draft. |
| R06 | windows#252 | Native acceptance on Windows 11 Home (Setup and Portable, UAC cancel and accept, upgrade from 6.4.0) | BLOCKED | none | DESKTOP-NVH6QUO (Pro, elevated, Hyper-V running) had 2.5 GB free on 2026-12-12 and 20.7 GB later; the reviewed VM budget is 38 GiB. Storage remediation session owns the cleanup. DESKTOP-IRIOK3T (Home, 291.8 GB free, not elevated, no Hyper-V) is an everyday PC, not a disposable VM, and Smart App Control refused the unsigned installer there; not used. UAC cases need an observer. No receipt exists; none is fabricated. |
| R07 | windows#308 | Repository writer for native and support receipts | DISCOVERED | none | Held by the issue until 6.5.0 tag; not release-blocking. |
| R08 | windows#266, #274, #275 | Slow PowerShell start: shortcut format, named reason | DISCOVERED | none | Not 6.5.0 blocking per issue text. |
| R09 | windows#267 | Recovery checklist | SUPERSEDED | this register | Items carried into R01-R10. |
| R10 | windows release gates | `NATIVE_ACCEPTANCE_ARTIFACT_ID`, `SUPPORT_CLEARANCE_ARTIFACT_ID` repository variables | BLOCKED | none | Missing; depend on R05 and R06. Release workflow refuses a tag without them. |
| R11 | Dependabot #306, #309 | CI action bumps (CodeQL group, setup-node 7.2.0) | DISCOVERED | none | Failing on the inherited audit failure; re-run after R02. |
| R12 | support-reporting#13 | setup-node bump | DISCOVERED | none | Private repository; routine. |
| R13 | signing | Authenticode signing | SUPERSEDED | none | Operator ruling 2026-12-12: unsigned installers are permitted by release history, so signing is not a gate for 6.5.0. Release notes already say the build is unsigned. |

Final disposition of RELEASED rows is added at publication.
