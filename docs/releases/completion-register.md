# Completion register (1132 Fixer 6.5.0)

Source of truth for every outstanding requirement across `1132-Fixer/windows`,
`1132-Fixer/design-system` and `1132-Fixer/support-reporting` (private; only
contract-level facts appear here). Status words: DISCOVERED, IN_PROGRESS,
IMPLEMENTED, INTEGRATED, VERIFIED, RELEASED, SUPERSEDED, BLOCKED.
VERIFIED needs objective evidence in the row. Opened 2026-12-11.

| ID | Source | Requirement | Status | Commit / PR | Evidence or blocker |
| --- | --- | --- | --- | --- | --- |
| R01 | windows#285 | Remove temporary node-gyp override | INTEGRATED | #304 `bd1292f` | Merged on green required checks. |
| R02 | windows (audit) | No high or critical dependency advisory (cross-spawn critical; tar high) | IN_PROGRESS | #313 | Local `npm audit --audit-level=high` clean; CI pending. Supersedes Dependabot #312, #310, #311 rebase. |
| R03 | windows#252 | Residual-drain regression test | IN_PROGRESS | #305 | CI green except Dependency audit (fixed by R02). |
| R04 | design-system#19, windows#303 (A09) | Primary fill and accent text reach 4.5:1; split `primary` / `primary-text` | IN_PROGRESS | ds#19 head `00f420c`, windows#303 | Contrast table in ds#19. Merge of ds#19 needs the repository owner account; `JG2547` lacks permission. |
| R05 | windows#238 | Feedback endpoint (support service) | BLOCKED | none | Live service needs the Discord bot credential handoff (support-reporting#2); written decision forbids copying the token. App declares support unavailable and keeps the draft. |
| R06 | windows#252 | Native acceptance on Windows 11 Home (Setup and Portable, UAC cancel and accept, upgrade from 6.4.0) | BLOCKED | none | Host `C:` has 2.5 GB free; the reviewed VM budget is 38 GiB. UAC cases need an observer. No receipt exists; none is fabricated. |
| R07 | windows#308 | Repository writer for native and support receipts | DISCOVERED | none | Held by the issue until 6.5.0 tag; not release-blocking. |
| R08 | windows#266, #274, #275 | Slow PowerShell start: shortcut format, named reason | DISCOVERED | none | Not 6.5.0 blocking per issue text. |
| R09 | windows#267 | Recovery checklist | SUPERSEDED | this register | Items carried into R01-R10. |
| R10 | windows release gates | `NATIVE_ACCEPTANCE_ARTIFACT_ID`, `SUPPORT_CLEARANCE_ARTIFACT_ID` repository variables | BLOCKED | none | Missing; depend on R05 and R06. Release workflow refuses a tag without them. |
| R11 | Dependabot #306, #309 | CI action bumps (CodeQL group, setup-node 7.2.0) | DISCOVERED | none | Failing on the inherited audit failure; re-run after R02. |
| R12 | support-reporting#13 | setup-node bump | DISCOVERED | none | Private repository; routine. |
| R13 | signing | Authenticode signing | BLOCKED | none | Owner has not approved a signing service (2026-11-14). 6.5.0 ships unsigned and says so. |

Final disposition of RELEASED rows is added at publication.
