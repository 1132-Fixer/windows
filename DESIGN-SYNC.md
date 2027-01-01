# Design Sync — 1132 Fixer for Windows

## Secondary Logon

When the administrator scan finds Secondary Logon stopped and set to Manual,
the blocked screen offers **Start Secondary Logon** and **Check again**.
The Windows dialog defaults to Cancel. Starting the service keeps its
startup setting and runs a fresh check. Fix now still needs separate consent.

## Repair refusal and recovery (#252)

Repair confirmation names both effect scopes: replacing the `user1` account
and its profile (including files saved there), and writing helper launch/sign-in
files under the Windows account running the app. It does not promise that all
personal files remain unchanged. Missing confirmation controls refuse repair.

Cancellation is accepted at explicit engine checkpoints. Completed changes
remain; cancellation is not rollback. Failure and cancellation offer **Check
again**, which runs a read-only preflight. They do not immediately repeat the
destructive repair. Closing the window during repair explains why the window
must stay open. Update installation waits for repair and child-process custody
to finish, including when the app exits normally.

The app does not start Secondary Logon during a check, change machine privacy
settings, restart shared profile services, mount a profile hive, or send
untargeted keystrokes. Unavailable services and unverified helper settings
remain blockers or unresolved outcomes. Expected profile paths are labelled
as expected; they are not presented as measurements from the launched Zoom
process. Copying error details requires the sanitized support report and never
falls back to raw logs.

Recovery text does not infer a locked file, password policy, antivirus action,
or successful rollback from a failed process. It asks for a new read-only check
and a support report before another reset. Optional shortcut failure does not
claim that no launcher files were written. Setup waits for application-owned
exit and refuses busy or unknown process state; it does not force-close repair.
Legacy per-user installation data is preserved until a separate verified
migration can establish its ownership.

The app must prove that its token belongs to the user signed into its Windows
session before repair or launcher writes. A different administrator supplied
at the Windows prompt is a blocker, since its Desktop and encrypted launcher
storage would belong to a different person. The helper SID is checked again
before teardown and before shortcut or launch actions.

Profile descendants are writable by the helper. Elevated code does not write
through those paths or grant recursive permissions. First-run deployment and
Zoom dark mode run only under the verified standard helper token. The app no
longer copies preference files or encrypted Zoom databases from the operator's
profile. Windows desktop theme changes are removed. Unknown helper-program
exit blocks another reset, updates and normal app shutdown. Fatal interface
recovery must preserve that same boundary. Native credential launch remains
an acceptance requirement; inert adapters do not qualify this change.

Repair, shortcut creation and helper launch share one admission lock across
their asynchronous identity checks. Only one can mutate state at a time. A
failed Windows Desktop lookup does not create a guessed folder; the known
folder is read again so redirection changes are respected.

The existing failure screen names an in-use or unverified prior Zoom setup in
plain English and directs the user to close Zoom or use Support Report. An
unverified Windows profile-service state offers recovery guidance. These
messages do not claim that no earlier repair step changed state. Unknown
profile or service evidence cannot produce Complete or Open Zoom.

This uses the existing notice, details and recovery controls. The shared design
pin and product assets are retained. Source/mocked checks are recorded on
PR #254. The canonical design pin was read locally. CI credential access,
rendered integration and packaged Windows acceptance remain required before
release. Current operator instructions prohibit UI automation in this session;
rendered checks remain not run, rather than waived or reported as passed.

Visual source of truth for this repository is the separate
[1132-Fixer/design-system](https://github.com/1132-Fixer/design-system) repo
(docs and tokens; nothing in it is built, imported, or shipped here). This file
records the decisions this repository owns, and the evidence behind them.

---

## Windows tool check outcomes (2026-10-05)

The repair check distinguishes an unavailable result from a tool proved
missing. A failed or timed-out check produces one blocker. It must not create
one missing-tool error for every tool. Only a successful system-folder check
can report a missing required tool; several absent tools share one blocker.

The existing Unable screen keeps its existing controls and tokens. Primary
copy states what the app could check and gives **Try again** and **Support
Report** as next steps. It does not blame PATH, cleanup software, antivirus,
AppLocker, or a Windows policy without evidence. It never asks the user to
disable security software. Paths, process status and check diagnostics belong
in the support report rather than the primary explanation. Do not claim that
nothing changed unless the recorded repair stage proves that claim.

The source defect in 6.4.0 is reproducible: empty output was treated as an
empty tool inventory, and process failure and timeout were not validated
before accepting JSON. The reported Windows incident has no accompanying
runtime log. Its exact environmental or policy trigger remains unproven.

---

## Support submission (2026-10-05)

The existing feedback chooser, dialogs, buttons and tokens remain the Windows
support surface. Bug Report, Rate Your Experience and Share Other Feedback
send only after the user selects Submit. All three use one public support
endpoint. The normal submission includes the app version and user-entered
text. It does not collect device inventories, usernames, administrator state
or Zoom details. The sanitized support report remains an optional attachment
that the user chooses and can preview first.

Rate Your Experience requires the existing Overall score from 1 to 5. That
selected score is the numeric rating sent with the survey. No average of other
answers replaces the user's Overall choice.

Each Submit action makes at most one HTTP request. Show **Sending…** during
the exchange. Show **Sent** only for a matching acknowledgement or its saved
receipt. Never retry automatically. On failure, keep the open draft in memory.

Before sending, the main process saves a random request ID and a SHA-256
digest of the endpoint and payload in the local user data folder under
`support-operations`. The file name identifies the form and its state.
The request ID identifies one submission. It does not identify the installation.
The record never contains the message, screenshot, rating, diagnostics or
attachment contents. It cannot restore a draft after restart.

Opening a form reads local status only. The renderer receives the status
and, when available, the request ID. It receives no digest.

- **Pending or unknown.** Block another send. Keep incomplete, conflicting
  or damaged records for reconciliation. Navigation cannot clear them.
- **Unsent.** Only an explicit rate limit refusal before delivery permits
  retry. **Return to form** keeps the draft. An unchanged retry uses the
  same ID. **Discard and start new** cancels only that unsent request. If
  the draft is gone, the form explains the unsent outcome and offers
  **Start a new report** to cancel that request and open a blank form.
- **Accepted.** Keep the receipt across restarts. A matching submission
  returns the saved success without a new request. **Start a new report**
  retires only the matching accepted receipt.

After either explicit retirement succeeds, clear that form's old text,
rating and attachments, including consent to share diagnostics. Do this
even if the user selected Back. Leave the current screen and other drafts
unchanged. Wait for retirement before reopening the same form. A failed
retirement keeps the draft and blocks the reset.

Screenshot attachment is available when a valid public endpoint is configured.
The capability check is local and sends no startup or dialog-opening network
request. Screenshots remain optional, with the existing PNG, JPEG, WebP and
GIF controls and 5 MB limit. Reports over the service text limit are rejected
with clear copy rather than cut short. No server credential, bot identity,
private destination or support database code belongs in the Windows client.

---

## Explore panel

Governing issue: [#185](https://github.com/1132-Fixer/windows/issues/185).

### Hierarchy

1132 Fixer is the subject of this panel. It is not the first cell of a grid — it
is the panel's headline, with a full-width featured surface, a centered logo and
title, the largest product name, and the single primary action. Everything below
it is the network around it, grouped by purpose.

```text
Explore
Explore apps, bots, and tools. Links open in your browser.

FEATURED
  [logo] 1132 Fixer / Project website
  [Open Source]  [Visit project]
  Independent project — not affiliated with Zoom.

Explore the network

ORGANIZATIONS & SERVICES
  Botify Network      PRIME Hosting Dev     GIF Directory
COMMUNITY
  Botify Guard        PnP Directory         PnP Directory Live
CREATIVE TOOLS & MUSIC
  Emoji Generator Bot
  WavePort Sync          WavePort Player
```

The independence line lives **inside the hero**, not in a panel footer. As a
footer it read as a statement about every product listed, including ones this
project does not own and cannot speak for.

`Open Source` is a status badge, not a control: there is no separate
open-source destination, so it must not look like it goes somewhere.

### Destination model

One catalog in `messages.js` (`EXPLORE_VIEW`), one category list
(`EXPLORE_CATEGORIES`). Category order is render order is focus order — a single
list, so the three cannot drift apart.

Fields: `id · name · description · category · icon · accent · featured`.
The URL is deliberately **not** in this model. The renderer only ever sends an
`id`; the id→URL map lives in trusted main-process code
(`src/main/electron-security.js`), so the renderer cannot supply an arbitrary
URL — not even a different path on an approved host.

| # | id | Name | Description | Category | URL |
|--:|----|------|-------------|----------|-----|
| 1 | `fixer` | 1132 Fixer | Project website | featured | `https://botify-network.com/apps/1132-fixer` |
| 2 | `botify` | Botify Network | Browse all products | organizations | `https://botify-network.com/` |
| 3 | `primeHosting` | PRIME Hosting Dev | Developer projects | organizations | `https://primehosting.dev/` |
| 4 | `gifDirectory` | GIF Directory | Find and save GIFs | organizations | `https://gif.directory/` |
| 5 | `guard` | Botify Guard | Moderate groups | community | `https://botify-network.com/apps/botify-guard` |
| 6 | `pnpDirectory` | PnP Directory | Find groups | community | `https://botify-network.com/apps/pnp-directory` |
| 7 | `pnpLive` | PnP Directory Live | See live activity | community | `https://botify-network.com/apps/pnp-directory-live` |
| 8 | `emojiGenerator` | Emoji Generator Bot | Create custom emoji | media | `https://botify-network.com/apps/emoji-generator-bot` |
| 9 | `waveportSync` | WavePort Sync | Sync your SoundCloud library | media | `https://botify-network.com/waveport#sync` |
| 10 | `waveportPlayer` | WavePort Player | Play local music | media | `https://botify-network.com/waveport#player` |

The December 2026 [network directory](https://botify-network.com/apps)
lists nine live products, including 1132 Fixer. The network and hosting
organization keep their own cards. The two former moderation links and
Waiting Room Attendant now lead to Botify Guard. Show it once. Keep both
PnP products distinct and link each WavePort tool to its own section.
Products in private testing or without a published destination stay out.

### Update the directory

Check the published directory, product names, public artwork and redirects
together. Change the view and trusted map in one review. Pin the reviewed
keys, labels, artwork hashes and URLs in `tools/electron-security-smoke.js`.
Use only bundled icons. Opening Explore must never fetch a remote catalog.

### Component structure

| Component | Role |
|---|---|
| `.explore-hero` | 1132 Fixer. Informational; `Visit project` is its one control. |
| `.explore-network-intro` | "Explore the network" — secondary directory heading. |
| `.explore-section` + `.explore-group` | One category, with a real `<h3>` label the section is `aria-labelledby`. |
| `.explore-choice` | One reusable destination card, variants `accent-blue` / `accent-violet` / `accent-purple`. |

Each secondary card is **one** interactive control. The trailing external-link
glyph is decorative and inside the button, so a click on it bubbles to exactly
one handler — there is no nested control to launch the browser twice.

### Semantic tokens

Component-scoped, defined on `.explore-card` and mapped onto the existing
STYLEGUIDE palette rather than re-inventing colour:

```text
--explore-surface        --explore-text            --explore-accent-blue
--explore-surface-raised --explore-text-secondary  --explore-accent-violet
--explore-border         --explore-text-muted      --explore-accent-purple
--explore-border-strong  --explore-focus
```

### Breakpoints

The normal window is 520×600, with a 440×520 minimum. The body scrolls
inside the dialog so the heading, status and close button stay reachable.
Reopening the directory starts at the featured project. On compact
screens the footer uses smaller side gaps so About, the other links, the
version and the full disclosure can share a line at the default width.

| Viewport width | Organizations and Community | Creative tools and music |
|---|---|---|
| Below 720 | One column | One column |
| 720–819 | Two columns, final item spans the row | Two columns |
| 820–1099 | Three columns | Two columns |
| 1100 and up | Three columns | Four columns |

### One-screen acceptance contract

The resized 828×630 and 1280×900 views must show all 10 destinations
without scrolling. Keep at least 14 pixels below the final row. At smaller
sizes every card must remain reachable without horizontal scrolling.
Measure the normal and minimum window sizes at 100%, 125%, 150% and 200%.

### Interaction and accessibility

- Dialog accessible name `Explore`; `role="dialog"`, `aria-modal="true"`.
- Escape closes; close control is a 40×40 target though the glyph is 13px.
- Focus is trapped while open. Closing Explore also closes About and returns
  focus to the footer About control (landing decision, 2026-09-05).
- Every destination exposes `Open <product> in your default browser`.
- Focus is an **outline**, hover is a **fill** — never the same signal, and the
  focus ring is never clipped by a card container.
- Category is carried by a labelled heading, not by accent colour alone.
- `prefers-reduced-motion` is honoured.

### Asset mapping

Use the catalog's public icons for the network and products. The network
uses the 256px emblem. The WavePort Sync and Player source images are
`soundsync.png` and `soundsync-mini-player.png`, respectively. The separate
PnP Directory Live mark has the word LIVE. Keep the hosting artwork supplied
on #185, which matches the [hosting site](https://primehosting.dev/).
All use `object-fit: contain`. The WavePort exports include extra transparent
padding. Scale their artwork in place to match the other marks without
clipping. Preserve aspect ratio and transparency.

The Explore hero uses the managed full-logo export `assets/logo-transparent.png`.
Do not introduce `assets/explore/fixer-hero.png` or any other derived copy.
`assets/1132-fixer-logo-transparent.png` remains excluded from the package;
the header product mark remains `assets/brand/app-mark.png`.

No destination falls back to the generic globe in normal operation; the fallback
is reserved for a genuinely missing or corrupt asset.

### Verification

1. Run `npm test` and `node tools/explore-capture.js --out artifacts/explore`.
2. Build with `npx electron-builder --win dir --x64 --publish never`.
3. Run `node tools/explore-package-smoke.js`. Require the packaged check to
   pass for all 11 icons. A skip means there was no archive to check.
4. Extract the archive and run `node tools/explore-capture.js` with
   `--root <extracted-directory> --out artifacts/explore-packaged`.
   Compare the screenshots, labels, focus, links and clipping checks.

**Boundary:** captures are headless-Chromium renders of the real page files
(worktree and packaged), with only `window.electronAPI` mocked. The packaged
Electron binary is a Windows executable and cannot be launched on the Linux
build host, so running the shipped `.exe` remains Windows-only verification.

---

## Compact repair panel — token reconciliation (2026-09-04, closed 2026-09-05)

Pinned design source: `design-system` @ `6f9955a93165e2042004151a14e4264143f745f1`
([1132-Fixer/design-system#4](https://github.com/1132-Fixer/design-system/pull/4),
closes [#196](https://github.com/1132-Fixer/windows/issues/196)). The shipped
Windows panel (6.2.0 onward) follows the **operator acceptance spec of
2026-08-23 (§4–§9)**, whose values are the single `:root` block in
`index.html`. The design system now records those values as the Windows
platform overlay — `tokens/windows.json`, `docs/platforms/windows.md`,
`docs/02-colors.md` § "Windows shipped palette" — instead of describing a
Windows app that "ships later". Every row below is therefore a **recorded**
platform value, not a divergence; the cross-platform tokens are unchanged and
still govern macOS, the Chrome extension and the website.

| Role | design-system Windows overlay | Shipped app token | Status |
|---|---|---|---|
| App background | `background` `#0F1724` | `--bg` `#0F1724` | match |
| Surface | `surface` `#172235`, `surface-2` `#1D2A3F` | `--panel`, `--panel-2` | recorded |
| Modal surface | `surface-2` (one navy theme, no plum tier) | `--panel-3` `#1D2A3F` | recorded |
| Hover / pressed fill | `surface-hover` `#243550`, `surface-pressed` `#293D5B` | `--surface-hover`, `--surface-pressed` | recorded |
| Primary / hover / pressed | `primary` `#2676D8`, `primary-hover` `#196FD6`, `primary-pressed` `#286BC2` | `--accent`, `--accent-2`, `--accent-pressed` | recorded |
| Accent text | `primary-text` `#679FE4` | `--accent-text` | recorded |
| Focus ring | `focus` `#71AFFF`, 2px ring on a 2px `background` gap | `--focus-ring: 0 0 0 2px var(--bg), 0 0 0 4px var(--focus)` | recorded |
| Success / warning / error | `#2BC66D` / `#F3B84A` / `#F05D67` | `--success` / `--warning` / `--danger` | recorded |
| Text primary / secondary / muted | `#F5F7FB` / `#A8B5C7` / `#7F8DA1` | `--text` / `--muted` / `--dim` | recorded |
| Border | `border` `#2B3D57`, `border-strong` `#3B5578` | `--border`, `--border-strong` | recorded |
| Radii | control 10 / card 14 / modal 18 / pill 999 | `--r-sm` / `--r-md` / `--r-lg` / `--r-pill` | recorded |
| Spacing | 4 8 12 16 20 24 32 40 (`20`/`40` Explore + feedback dialogs only) | `--s-1` … `--s-8` | recorded |
| Window | default 520×600, min 440×520, header 56, footer 48, content max 420 | `main.js` `compactWindowBounds`, `index.html` APP SHELL — header 104 with an 80px mark since the landing rebalance (2026-09-05); `tokens/windows.json` records 104 and 80 since design-system `f8b7687` | match |
| Typography | Segoe UI Variable stack, 14/400 body; screen title 24/32/700 | same | match |
| Motion | 150–250 ms, reduced-motion honoured | transitions ≤ 250 ms, `prefers-reduced-motion` in `index.html` and the compact shell | match |

Rules that follow from this:

- One token authority, and it is the design system (2026-11-17). The values
  in the table above are no longer copied by hand. `assets/design/tokens.css`
  is an exact copy of the design system's generated `css/tokens.windows.css`
  at the pinned commit; `.brand-assets.tsv` maps it, so the brand guard fails
  when the copy differs. `index.html` links that file and has exactly one
  `:root` block, which only gives the tokens the short names in the "Shipped
  app token" column. `tools/design-tokens-smoke.js` fails when the block
  states a value of its own. The compact shell
  (`src/preload/compact-shell.js`) reads `var(--…)` from the block and defines
  no hex of its own.
- To change a token: change it in `1132-Fixer/design-system`, let the sync
  pull request move the pin and the copy, and review the result here. Never
  edit `assets/design/tokens.css`.
- No rule in `index.html` or in the compact shell states a colour, a shadow
  or a font family. Shadows are the design-system `--shadow-*` tokens,
  diagnostic text uses `--font-mono`, and the Explore dialog uses the
  `--color-explore-*` tokens. `tools/design-tokens-smoke.js` fails when a
  colour value or a font name returns.
- Tints (status tints, hover fills, the Explore outline) are mixed from a
  token with `color-mix`, so they follow the token. A tint is not a token.
- `main.js` states the window background colour once, because the window
  paints it before the page loads. The smoke compares it with the
  `--color-background` token.
- Every focusable control shows the `--focus-ring`; `tools/packaged-acceptance.js`
  checks this on the packaged build for every visible control.

---

## Ready screen and Details view (2026-09-04)

Pinned design source: `design-system` @ `6f9955a93165e2042004151a14e4264143f745f1`
(`docs/platforms/windows.md`, `docs/08-components.md`, `04-spacing.md`,
`05-layout.md`, `09-accessibility.md`, `07-motion.md`). Tokens are the `:root`
block in `index.html`, recorded in the design system as the Windows overlay
(section above; #196 closed by that pin).

### Screen structure

```text
┌ header 104px ─ [Back]        ( mark 80px )         [Exit] ─┐
│                                                            │
│  main — one column, max 420px, optically centered          │
│      Ready to fix Zoom                 24/32/700           │
│      Start Zoom with a fresh setup.    14/20 text-secondary│
│      Your personal files won’t be changed.                 │
│      [ Fix now ]                       240×44 primary       │
│      [x] Create desktop shortcut       18px box, 14/20 text │
│      View details ›                    tertiary, 32px       │
│                                                            │
└ footer 48px ── v6.3.2  Independent project. …   Support Feedback About ┘
```

- The renderer owns the result title, description and glyph. The compact
  ready state hides the ordinary success glyph. When the helper account has
  administrator rights, it keeps the renderer's warning glyph and explanation
  alongside Fix now. Both results use the same confirmation flow.
- Header (landing rebalance 2026-09-05): a 104px band on `--panel` with a
  hairline divider; `grid-template-columns: 1fr auto 1fr` with
  `place-items: center`, the product mark in the middle track (`grid-column: 2`,
  `--mark-size` 80px, `object-fit: contain`, artwork ~78px tall) so it is
  mathematically centered against the full width whatever Back (Details view
  only) and Exit occupy — no absolute positioning or transforms. `srcset`
  serves the 96px export at 100% and the 256px export at 125%/150%. Header actions are quiet text (13/600 `--muted`, 32px min height,
  hover fill, pressed `--surface-pressed`, `--focus-ring`).
- Main: `.main` flex → `.workspace` column (`max-width: 420px`,
  `justify-content: center`, `padding-bottom: --s-6` for the optical lift).
  Title → sub `--s-2`; sub → action area `--s-6`; action area gap `--s-3`.
- Primary `Fix now`: `flex: 0 1 240px`, `min-height: 44px`, `--r-sm`;
  hover `--accent-2`, pressed `--accent-pressed`, disabled 50 %, ring
  `--focus-ring` (explicit `.btn-primary:focus-visible` — the box-shadow reset
  used to beat it).
- Repair option: `inline-flex`, 18px checkbox with `accent-color: --accent-text`,
  label 14/20/500 `--text`; the whole label is the target; `:focus-within`
  shows the ring.
- Tertiary `View details`: `.btn-quiet.btn-disclosure` — 13/600 `--muted`,
  32px, 1px transparent border; hover fill + `--border`; pressed
  `--surface-pressed`; Lucide `chevron-right` 16px that rotates 90° while
  `aria-expanded="true"`. Never a filled button, never a bare link.
- Footer: `min-height: 48px` (`--footer-h`), `--panel` surface,
  `border-top: 1px solid --border`, padding `--s-1 --s-4`. Left group (`--s-2` gap): version 12/600 `--muted` + the exact
  independence line 12/16 `--muted` (contrast raised from `--dim`). Right group:
  Support · Feedback · About as `.footer-link` (12/600, 44px minimum target, hover fill,
  pressed, ring). The line stays on one row at 520px and may wrap to two rows
  only below 480px; it never clips.
  Footer links use 4px horizontal padding and a 4px inter-link gap, with 8px
  between groups, so the full disclosure fits alongside version and links
  at 520px without reducing typography or touch-target height.
- Spacing uses only 4/8/12/16/24/32 (`--s-1…--s-4`, `--s-6`, `--s-7`); `20`
  and `40` remain defined for the Explore and feedback surfaces.
- Motion: `wiz-in` 200ms on pane and Details entry, 150ms hover/press
  transitions, chevron rotate 150ms; all collapse under
  `prefers-reduced-motion`.

### Action map — one allowlist per screen (`screen-actions.js`)

| Screen | Visible controls (besides Exit and the footer) |
|---|---|
| Checking | — |
| Ready | Fix now · Create desktop shortcut · View details |
| Blocked / action required | Restart as administrator or the Zoom recovery card · Check again · Close · View details |
| Fixing / Cancelling | Cancel fix · View details |
| Cancelled | Try again · View details |
| Complete | Open Zoom · (Create desktop shortcut only if that step did not complete) · Done · View details |
| Unable | Try again · Support Report · Copy error details · Close · View details |
| Details overlay (any state) | Back (header) · category rows · Back to details |

Root cause of the mixed-control defect this replaces: two owners painted the
same buttons — the renderer's per-outcome `setActions()` and the compact
shell, which reparented View details beside Cancel/Done, rebuilt the footer
from moved nodes, hid Explore with `display:none !important`, and showed its
own Cancel/Done through per-state CSS. The shell now derives the state and
calls `applyScreenControls(state, document, view)`: everything not on the
screen's list is hidden; nothing is ever revealed by the gate. Header, footer
and action area are static markup. Explore is a control of the About dialog
only. `tools/screen-actions-smoke.js` pins the map; `tools/ready-screen-capture.js`
and `tools/packaged-acceptance.js` assert the rendered result.

### Details view

- Opens in place (`renderer.js` `openDetails`): `#wizardCard` and
  `.action-area` get `hidden`, `#detailsView` shows, `body[data-view="details"]`,
  Back appears in the header, focus lands on Back. The state underneath is
  untouched, so Back and Escape restore it exactly (readiness result,
  checkbox, repair outcome) and focus returns to View details.
- Layout: heading 20/26/700 (`heading`), one-sentence intro 13/18, a summary
  strip (`--panel`, `--border`, `--r-md`: tone icon + headline 14/600 + count
  12/16), then one 40px row per category (icon · name 14/600 · summary 13
  `--muted` · chevron). Rows have no borders; hover fill, pressed, ring.
  Design-system checklist rows go two-column only above the 720px minimum
  window, so at 520px the overview is a single column by that rule.
- Category view replaces the overview in the same region: `Back to details`
  (tertiary, focus lands here), category name 16/22/600, then one row per
  check (icon · plain label 14/600 · status word 13/600 · explanation 13/18
  `--muted` on the next line, only when not Ready). Rows separated by a single
  `--border` line, no nested containers.
- Status vocabulary is exactly four words, mapped in `details-view.js`:
  pending → **Checking**, ready → **Ready**, repairable and blocked → **Needs
  attention**, warning and unknown → **Unable to verify**. A key the scan did
  not report is Unable to verify, never Ready. Icons: Lucide `check-circle`
  (`--success`), `alert-circle` (`--warning`), `help-circle` (`--muted`),
  `circle` (`--dim`); the word beside the icon carries the meaning.
- Plain English: every check has a user-facing label and description
  (Administrator access, Zoom installation, Helper account, Helper profile,
  Windows sign-in service, Camera permission, Microphone permission, Windows
  profile settings, Camera service). No registry hive, account name, path,
  command or policy key can reach the surface (`isPlainEnglish` guard,
  `tools/details-view-smoke.js`).
- After a run, **Repair results** (Camera permission, Microphone permission,
  Windows profile settings, Camera service) appears as one more category
  from the orchestrator receipt.
- Nothing scrolls: the overview (headline + 5–6 rows) and every category
  (≤ 4 checks) fit 440×520 at 150 % scaling; that is asserted, not assumed.

### Verification

| Command | Result |
|---|---|
| `npm test` | exit 0 (adds `screen-actions-smoke`, `details-view-smoke`) |
| `node tools/ready-screen-capture.js --out …` | exit 0 — 6 viewports × Ready/Details/5 categories/Back/Escape/Enter, plus Checking, Fixing (+Details, Exit confirm), Complete (+Repair results), Unable (+retry to Complete), Blocked (+App category), About → Explore |
| `tools/packaged-acceptance.js` (CI, shipped binary) | per landing scale: `controls-belong-to-state`, `details-opens-in-place`, `details-focus-starts-on-back`, `details-no-foreign-controls`, `details-no-scrollbars`, `details-plain-english`, `details-categories`, `details-category-opens`, `details-back-restores-state`, `details-back-returns-focus`, `details-back-preserves-option` |

Captures: `harness render — real page code and assets, mocked electronAPI`;
the packaged `.exe` is Windows-only verification on the CI runner.
