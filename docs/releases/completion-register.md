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
| R04 | design-system#19, windows#303 (A09) | Primary fill and accent text reach 4.5:1; split `primary` / `primary-text` | INTEGRATED | ds#19 merge commit `6f9955a`; windows #315 (pin), #316 `1ed8499` | Code owner `patricktobias86` approved ds#19. The operator authorized one use of the owner identity for ready-and-merge (2026-12-12); no other use. Windows #303 was rebuilt as #316 on the synced pin. Contrast figures are those in ds#19. Not yet VERIFIED on rendered screens at 100/125/150/200% DPI (needs the native VM). |
| R05 | windows#238 | Feedback endpoint (support service) | BLOCKED | none | Live service needs the Discord bot credential handoff (support-reporting#2); written decision forbids copying the token. App declares support unavailable and keeps the draft. |
| R06 | windows#252 | Native acceptance on Windows 11 Home (Setup and Portable, UAC cancel and accept, upgrade from 6.4.0) | BLOCKED | none | Candidate for acceptance: `main` `1ed8499`, CI run 48928225759, artifact 16596339292 (`release-candidate-1ed8499…`), manifest verified (9 exact assets); Setup SHA-256 `8cd27da689d69d95aba8b67815df53a7f889162e7b108ca5766cf1c59a3e27af`, Portable `a89bdcffd175a3b3e57c9306477497756b6014d3c033fabc4b4c339ac38fd062`. Hosted-runner diagnostics on it: run 48929183187, success, artifact 16597512049 (diagnostic only). DESKTOP-NVH6QUO now has 74 GiB free on `C:` (budget 38 GiB met), Hyper-V is installed, and a 15.9 GB Windows 11 Home disk image exists, but no VM is registered, the ISO is gone, the install session is not elevated (`Get-VM` is denied), and free physical memory (3.1 GiB) is below the 4.5 GiB start gate. Elevation needs a person to approve UAC on that PC. The guest scripts also still refuse to run until process containment is repaired. DESKTOP-IRIOK3T (Home, 291.8 GB free, not elevated, no Hyper-V) is an everyday PC, not a disposable VM, and Smart App Control refused the unsigned installer there; not used. UAC cases need an observer. No receipt exists; none is fabricated. |
| R07 | windows#308 | Repository writer for native and support receipts | DISCOVERED | none | Held by the issue until 6.5.0 tag; not release-blocking. |
| R08 | windows#266, #274, #275 | Slow PowerShell start: shortcut format, named reason | DISCOVERED | none | Not 6.5.0 blocking per issue text. |
| R09 | windows#267 | Recovery checklist | SUPERSEDED | this register | Items carried into R01-R10. |
| R10 | windows release gates | `NATIVE_ACCEPTANCE_ARTIFACT_ID`, `SUPPORT_CLEARANCE_ARTIFACT_ID` repository variables | BLOCKED | none | Missing; depend on R05 and R06. Release workflow refuses a tag without them. |
| R11 | Dependabot #306, #309 | CI action bumps (CodeQL group, setup-node 7.2.0) | INTEGRATED | #306, #309 | Both merged on 7 of 7 required checks after R02. #309 also needed the setup-node pin in `docs/development/release-process.md`. |
| R12 | support-reporting#13 | setup-node bump | DISCOVERED | none | Private repository; routine. |
| R13 | signing | Authenticode signing | SUPERSEDED | none | Operator ruling 2026-12-12: unsigned installers are permitted by release history, so signing is not a gate for 6.5.0. Release notes already say the build is unsigned. |

Final disposition of RELEASED rows is added at publication.
