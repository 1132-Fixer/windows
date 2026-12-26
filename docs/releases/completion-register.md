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
| R04 | design-system#19, windows#303 (A09) | Primary fill and accent text reach 4.5:1; split `primary` / `primary-text` | INTEGRATED | ds#19 merge commit `6f9955a`; windows #315 (pin), #316 `1ed8499` | Code owner `patricktobias86` approved ds#19. The operator authorized one use of the owner identity for ready-and-merge (2026-12-12); no other use. Windows #303 was rebuilt as #316 on the synced pin. Contrast figures are those in ds#19. Not yet VERIFIED on rendered screens at 100/125/150/200% DPI (requires an approved physical Windows device). |
| R05 | windows#238 | Feedback | BLOCKED | #256, support-reporting#2 | On December 14 the configured health check returned 404. No cutover or second consumer. Verify all six journeys against the final candidate under the unavailable-service contract below, or require real acknowledgments if the service returns. |
| R06 | windows#252 | Native Windows 11 Home acceptance | BLOCKED | #320–323 | The historical 1ed8499 build and later failed sittings do not qualify. Keep prior VM records as history only. Use an approved, isolated physical Windows 11 Home device. Verify capacity, a clean baseline and rollback. Require actual UAC observations, exact package and runtime hashes, time limits, failure capture and safe termination. Follow the [acceptance procedure](6.5.0-acceptance.md). |
| R07 | windows#308 | Repository writer for native and support receipts | DISCOVERED | none | Held by the issue until 6.5.0 tag; not release-blocking. |
| R08 | windows#266, #274, #275 | Startup delay and repair responsiveness | IN_PROGRESS | #320, #328 | Compare startup, PowerShell and repair timings on the affected host. Require a new sanitized report and a matched native comparison. |
| R09 | windows#267 | Recovery checklist | SUPERSEDED | this register | Items carried into R01-R10. |
| R10 | Windows release | Immutable evidence | BLOCKED | release-evidence.yml | Immutable releases enabled. Neither evidence ID is set. Require matching issuer and tag actor, final package hashes, both immutable artifacts, fresh preflight and unused tag. |
| R11 | Dependabot #306, #309 | CI action bumps (CodeQL group, setup-node 7.2.0) | INTEGRATED | #306, #309 | Both merged on 7 of 7 required checks after R02. #309 also needed the setup-node pin in `docs/development/release-process.md`. |
| R12 | support-reporting#13 | setup-node update | BLOCKED | support-reporting#13 | Support maintainers own review, CI and integration. |
| R13 | signing | Authenticode signing | SUPERSEDED | none | Operator ruling 2026-12-12: unsigned installers are permitted by release history, so signing is not a gate for 6.5.0. Release notes already say the build is unsigned. |

Final disposition of RELEASED rows is added at publication.

## Q12 recovery and qualification, December 14, 2026

The Windows release owner accepted #267 directly. The public release remains v6.4.0. No v6.5.0 candidate has been accepted. Retain historical evidence in #317 and the earlier runs. A later source change requires new candidate evidence.

| Assignment | Disposition and required proof |
| --- | --- |
| F01 | Q12 recovered. Preserve the original dependency work at fa5414e. #313 supersedes its audit and header-streaming fixes. |
| F02 | R03 and R06. Verify profile identity, refusal of loaded or uncertain profiles, helper safety, consent denials, services, session health, camera, microphone, Zoom and restart. Include cancellation, retries and partial results. |
| F03 | R08. Verify a read-only scan, preserved completed results and bounded children. Investigate progress gaps over 1 s, tasks over 50 ms and visible stalls over 250 ms. Log gaps alone cannot establish UI responsiveness. |
| F04 | R05. Run Bug Report, User Rating and Contact in both Setup and Portable. For unavailable service require schema 2, visible failure, intact drafts, no delivery claim, endpoint revision, exact package and receipt hashes, and the release disclosure. Keep restoration with the service owner. |
| F05 | R06, R10 and R13. Use one protected main workflow artifact. Record first parent, reviewed head, merged SHA, checks, run, artifact ID and digest, binaries, ASAR and runtime hashes, signature state, checksums, update metadata, blockmap, inventory, SBOM and provenance. |
| F06 | Verify both public downloads and updater channels before final installation on the designated Windows host. |
| F07 | Recheck the final dependency audit and binary inventory. Confirm historical screenshots and reports stay outside both archives. |
| F08 | R03 and R06. Exercise real residual processes, cancellation, service recovery and safe shutdown. |
| F09 | Windows maintainers retain #308 after publication. Existing evidence requirements still apply. |
| F10 | R04. Design maintainers retain design-system#12 and #14. Verify the packaged application at 440×520, 520×600, 828×630 and larger, at 100%, 125%, 150% and 200%. Include labels, keyboard, focus, contrast, disclosure, menus and errors. |
| F11 | R11 and R12. Windows CI maintainers retain #325 for trusted CodeQL verification. |
| F12 | Windows maintainers retain #326 and #327. All three dependency PRs passed Dependency audit but failed Build & Test and Brand assets at private design fetch. No demonstrated release dependency. Keep current pins. Review install scripts and recreate reviewed deltas in trusted branches with scoped read-only fetch. Never expose credentials to untrusted PR code. Requalify any runtime change. |
| F13 | Preserve 45 closed-unmerged PRs and 13 original branches. Retain distinct helper-reset work for comparison. See historical review below. |

## Application changes and historical review

- #324 merged as 7f04e31132fa88eb72648ed92811f117e1d208fa from a3a6ec21f657d89cc4ae21b3052621084be0d992. All seven required checks passed. The earlier skipped acceptance artifact 16731097904 is ineligible. Verify real Complete paint, one offer per newly verified success, manual About access, no automatic navigation, warning and shortcut outcomes, stale replies, Escape and return focus. All eleven source icon hashes matched and the destination checks returned 200, including both WavePort fragments. Repeat in the final packages.
- #328 merged as 1a4e9b6a31eef59041138280856698faec41f858 from e3acc918e661a9608ab249fd8f41f38d7fcae8f9. All seven PR checks passed. This covers report copy, explicit attachment consent, historical packaging exclusions and repair measurements. Test full clipboard readback after selection and focus changes, stale IDs, two windows, contention, retry and privacy in both packages.
- #42 discussions 3350591292 and 3350594143 concern profile normalization and ambiguous success. Profile checks normalize paths. A partial result with no receipt must never qualify for Explore.
- #95 and #96 concern product identity, contrast, layout and footer targets. The maintained app uses Electron. The current primary fill and hover meet 4.5 to 1 against white. #324 uses 44 px minimum footer targets with an inset focus outline. Verify visibility, wrapping and scrolling at each size.
- #303 discussion 4895777329 concerned stale accent guidance. #324 aligned DESIGN-SYNC.md with the pinned tokens. These dispositions do not change the historical GitHub thread states.

Before release, verify UAC cancellation and acceptance, both install modes, repair and recovery, shortcuts, restart, reboot, upgrade from v6.4.0, both automatic update settings, manual checks, countdown, cancellation and recovery. Use only the current uninstaller. Verify unsigned and support disclosures, draft assets, public Latest status and public hashes.
