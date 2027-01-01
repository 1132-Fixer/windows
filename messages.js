// User-facing message catalog — the single source for error and status copy
// shown by the renderer. Loaded as a plain browser script before renderer.js
// (contextIsolation keeps require() out of the renderer) and require()-able
// from Node for tests, same pattern the Chrome extension uses for popup.js
// helpers.
//
// Copy rules (support standard): say what happened, whether it is safe,
// what the app does next, what the user can do, and keep the internal code
// visible so support can identify the incident. Never show a bare code,
// enum, 'unknown', or raw exception text as the whole message.

// Environment checklist structure — row keys, fallback labels, display
// order, and the §9 Doctor group headers. Lives here (not renderer.js) so
// tools/messages-smoke.js can test the shipped mapping; renderer.js reads
// it as a global, the same way it reads the rest of this catalog.
const CHECK_ORDER = [
  { key: 'admin',       label: 'Administrator',       group: 'App' },
  { key: 'zoom',        label: 'Zoom Workplace',      group: 'Zoom' },
  { key: 'helperUser',    label: 'Helper account',      group: 'Helper account' },
  { key: 'helperProfile', label: 'Helper profile',      group: 'Helper account' },
  { key: 'seclogon',      label: 'Secondary Logon',     group: 'Helper account' },
  { key: 'camPolicy',   label: 'Camera policy',       group: 'Privacy policies' },
  { key: 'micPolicy',   label: 'Microphone policy',   group: 'Privacy policies' },
  { key: 'hku',         label: 'User registry hive',  group: 'Privacy policies' },
  { key: 'frameServer', label: 'Camera Frame Server', group: 'Camera service' }
];

// Tool-check failures do not prove that tools are missing. Keep process
// diagnostics in Support Report; do not infer a Windows policy or PATH cause.
const WINDOWS_TOOLS = {
  CHECKING:      'Checking the Windows tools needed to start the repair.',
  READY:         'Windows tools are ready.',
  PROBE_FAILED:  'The app could not check the Windows tools needed to start the repair. Try again. If this repeats, use Support Report.',
  PROBE_TIMEOUT: 'The check for Windows tools took too long. Try again. If this repeats, use Support Report.',
  // The check did not run slowly: Windows PowerShell itself took most of the
  // time limit to start (#275). No product is named; the app cannot know one.
  PROBE_SLOW_START: 'Windows PowerShell was slow to start on this computer, so the check for Windows tools did not finish in time. Security software can cause this. Try again. If this repeats, use Support Report.',
  MISSING:       'The app could not find a required tool in the Windows system folder. Use Support Report for the checked paths.'
};

const PROFILE_SERVICE_FAILURE = 'Windows profile services could not be verified, so the repair stopped. Save your work and restart Windows. If this happens again, use Support Report.';

const FRIENDLY_ERRORS = {
  operator_identity_unverified: 'The app could not verify the signed-in Windows account. Repair stopped before changes. Use Support Report.',
  helper_sid_unresolved: 'Windows could not verify the local helper account. The repair stopped before it changed the account or its profile. Select Check again. If this happens again, open Support Report.',
  operator_identity_mismatch: 'The app is running under a different account from the signed-in Windows user. Repair stopped before changes. Sign in with the administrator account that will own the helper launcher, then check again.',
  operator_is_helper: 'The signed-in account is the helper that this repair would replace. Repair stopped before changes. Use your usual Windows administrator account.',
  helper_settings_custody_unverified: 'The app could not confirm that its helper settings program stopped. Another reset and update are blocked. Save your work and use Support Report before restarting Windows.',
  helper_profile_busy_or_unverified: 'Windows is still using the previous Zoom setup, or the app could not verify that it is free. Close Zoom, then try again. If this repeats, use Support Report.',
  helper_profile_identity_unverified: 'The previous Zoom setup could not be identified safely. Repair stopped. Use Support Report before trying to reset it again.',
  profile_services_unverified: PROFILE_SERVICE_FAILURE,
  profile_service_probe_failed: PROFILE_SERVICE_FAILURE,
  profile_service_probe_timeout: PROFILE_SERVICE_FAILURE,
  not_elevated:             'Process is not running as Administrator. Re-launch the app elevated (right-click → Run as administrator).',
  running_as_target:        'You are currently signed in as user1. Sign in as a different administrator and try again.',
  preflight_failed:         'The repair could not start because a required check did not pass. Try again. If this repeats, use Support Report.',
  missing_tool:             WINDOWS_TOOLS.MISSING,
  create_user_failed:       'The new helper account could not be verified. Earlier changes may remain. Use Check again and Support Report before another reset.',
  delete_user_failed:       'Removal of the prior helper account could not be verified. Earlier changes may remain. Use Check again and Support Report before another reset.',
  delete_profile_failed:    'The prior helper profile could not be removed safely. Earlier changes may remain. Use Check again and Support Report before another reset.',
  delete_profile_timeout:   'The prior helper profile cleanup timed out. Its completion could not be verified. Use Check again and Support Report before another reset.',
  zoom_not_found:           'No machine-wide Zoom Workplace install was found on this PC. Install the machine-wide Zoom Workplace MSI (not the per-user installer) — download it from zoom.us/download under "Zoom Workplace for IT admins" — then try again.',
  launch_failed:            'Zoom could not be started. Earlier repair steps may have replaced the helper account and removed its old profile. Use Check again before another repair. View details and Support Report show the available evidence.',
  seclogon_disabled:        'Windows Secondary Logon is disabled. A Windows administrator must review its configuration before the helper can start. The app has not changed this service.',
  profile_not_materialized: 'The user1 profile did not appear in time. The account was created and Zoom was launched, but the per-user profile setup was skipped.',
  temp_or_suffixed_profile: 'The helper profile does not match its expected path. Do not use the unresolved setup. Use Check again and Support Report before another reset. The app does not delete TEMP folders by name.',
  temp_profile_fallback:    'Windows gave the helper a temporary profile. Do not use that setup. Use Check again and Support Report before another reset.',
  suffixed_profile:         'Windows created an unexpected suffixed helper profile. Use Check again and Support Report before another reset.',
  tool_probe_failed:        WINDOWS_TOOLS.PROBE_FAILED,
  tool_probe_timeout:       WINDOWS_TOOLS.PROBE_TIMEOUT
};

function friendlyError(code) {
  if (FRIENDLY_ERRORS[code]) return FRIENDLY_ERRORS[code];
  if (code) {
    return `Something went wrong and the fix could not finish (code: ${code}). ` +
      'Completed changes may remain. Use Check again before another repair, or send this code with Feedback & Report.';
  }
  return 'Something went wrong and the fix could not finish. ' +
    'Completed changes may remain. Use Check again before another repair, or use Feedback & Report.';
}

// The fix flow threw before returning a result (IPC or renderer helper).
// An interrupted repair is not proof of either rollback or safe repetition.
// It takes no error: the raw message goes to the log only (renderer.js
// writes it there), never into this user-facing text.
function unexpectedFixFailure() {
  return 'The fix stopped before it could finish. Completed changes may remain. Use Check again before another repair. ' +
    'If this keeps happening, use Copy error details or Feedback & Report; the technical detail is in the log.';
}

// Fatal main-process error dialog (main.js uncaughtException). Fixed text
// with recovery actions; the raw error goes to the sanitized app log only.
const FATAL_ERROR_RECOVERY =
  'Start 1132 Fixer again. If this keeps happening, use Feedback & Report after the restart, or report it at\n' +
  'https://github.com/1132-Fixer/windows/issues\n\n' +
  'The technical detail was saved to the app log (logs\\app.log in the 1132 Fixer data folder).';

// Environment scan failed outright (the IPC threw) — shown as the single
// checklist row. Most common real cause: the app is not elevated.
function scanFailureMessage(err) {
  const detail = err && err.message ? String(err.message) : '';
  return 'The environment check could not finish. Close 1132 Fixer and start it again as Administrator ' +
    '(right-click → Run as administrator).' +
    (detail ? ` Detail for support: ${detail}` : '');
}

// Shortcut creation failed. result.error carries raw PowerShell stderr or an
// exit code — useful to support, useless alone.
function shortcutFailureMessage(rawError) {
  const detail = rawError ? String(rawError) : '';
  return 'Could not create the shortcut. Helper launcher files may have been written. You can retry with the ' +
    '"Create desktop shortcut" button.' +
    (detail ? ` Detail for support: ${detail}` : '');
}

// Fix-receipt describers. Known states map to plain explanations; an
// unrecognized state is reported honestly, with the raw value kept visible
// for support instead of a bare enum or 'unknown'.
const HKU_STATES = {
  'session':   { txt: 'Active user1 session — consent written live',                                icon: 'info' },
  'temp-load': { txt: 'NTUSER.DAT loaded to write consent, then unloaded cleanly',                  icon: 'info' },
  'skipped':   { txt: 'Per-user consent was not verified for this run',                           icon: 'warn' },
  'unverified': { txt: 'Helper identity or its loaded hive could not be verified',                icon: 'warn' }
};

const FRAME_SERVER_STATES = {
  'ok':                     { txt: 'Running normally',                                              icon: 'ok'   },
  'restored-from-disabled': { txt: 'Was Disabled — restored to Manual',                             icon: 'ok'   },
  'disabled-unfixable':     { txt: 'Disabled — this repair leaves the shared service unchanged',  icon: 'fail' },
  'missing':                { txt: 'Service not present — cameras may not enumerate',               icon: 'fail' }
};

function describeUnrecognized(value, whatBroken) {
  if (!value) {
    return { txt: `Not recorded for this run. If ${whatBroken} is not working, use Check again and Support Report before another reset.`, icon: 'info' };
  }
  return { txt: `Unrecognized state ("${value}") — this version does not know it. If ${whatBroken} is not working, send a support report and include this line.`, icon: 'warn' };
}

function describeHku(value) {
  return HKU_STATES[value] || describeUnrecognized(value, 'camera consent');
}

function describeFrameServer(value) {
  return FRAME_SERVER_STATES[value] || describeUnrecognized(value, 'the camera');
}

function receiptStatusFor(status) {
  switch (status) {
    case 'OK':
      return { text: 'GRANTED', status: 'ok' };
    case 'POLICY-BLOCKED':
      return { text: 'BLOCKED BY WINDOWS POLICY — your IT admin / device management blocks access. 1132 Fixer cannot override this.', status: 'fail' };
    case 'MACHINE-BLOCKED':
      return { text: 'BLOCKED IN WINDOWS PRIVACY SETTINGS — review camera or microphone access in Settings. This repair leaves shared settings unchanged.', status: 'fail' };
    case 'UNVERIFIED':
      return { text: 'UNVERIFIED — registry write did not confirm. Open Settings > Privacy & security under user1 and toggle on manually.', status: 'warn' };
    default: {
      const d = describeUnrecognized(status, 'camera or microphone');
      return { text: d.txt, status: d.icon === 'warn' ? 'warn' : 'info' };
    }
  }
}

// ============================================================
// Zoom Workplace guided recovery card.
// Copy below is approved copy, pinned byte-exact by
// tools/messages-smoke.js: title, primary description, both helper texts,
// the seven state strings, the official admin download URL, and the two
// accepted publisher names. Never reword them here.
//
// Truthfulness rule: the card never claims
// automatic or background repair that has no mechanism. Detection is
// read-only; nothing on the computer changes unless the user launches an
// installer they chose and approved; the ONE automatic behavior described
// (re-check when the installer finishes) is implemented exactly as written
// (installer process exit -> read-only environment re-scan).
// ============================================================
const ZOOM_RECOVERY = {
  TITLE: 'Zoom Workplace needs to be installed',
  DESCRIPTION: '1132 Fixer uses the computer-wide version of Zoom Workplace. We could not find that version on this PC.',
  HELPER_LABEL: 'What does this mean?',
  HELPER_TEXT: 'Zoom may be missing, or you may have a personal version installed only for your Windows account. Install the 64-bit MSI version so Zoom works for every user on this computer.',
  WHY_LABEL: 'Why is the MSI version required?',
  WHY_TEXT: 'The MSI package installs Zoom in the standard Windows program folder. This lets 1132 Fixer reliably find, check, and repair Zoom for every Windows user on this computer.',
  TECH_LABEL: 'Technical details',
  FLAG_LABEL: 'Action required',
  DOWNLOAD_URL: 'https://zoom.us/download/admin',
  PUBLISHERS: ['Zoom Communications, Inc.', 'Zoom Video Communications, Inc.'],
  ACTIONS: {
    download: 'Download Zoom MSI',
    recheck: 'I installed it — Check again',
    choose: 'Choose installer file',
    cancel: 'Cancel setup',
    // Replaces the "Cancel setup" label once msiexec is running: at that point
    // closing the app no longer cancels anything, so the label must not imply
    // it does.
    close_installing: 'Close 1132 Fixer'
  },
  // Accessible name for the download button — the external-link icon is
  // decorative (aria-hidden), so the name itself says a browser opens and
  // where it goes. Nothing essential lives in a tooltip.
  DOWNLOAD_ARIA: "Download Zoom MSI — opens Zoom's official download page (zoom.us/download/admin) in your browser",
  STATES: {
    downloading: "Opening Zoom's official download page…",
    waiting: 'Install Zoom Workplace, then return here and select Check again.',
    checking: 'Checking for Zoom Workplace…',
    success: 'Zoom Workplace is installed and ready.',
    still_not_found: 'We still cannot find the computer-wide Zoom installation. Make sure you installed the MSI version, then check again.',
    wrong_version: 'We found Zoom, but it is installed only for one Windows user. Install the computer-wide MSI version to continue.',
    offline: "We could not open Zoom's download page. Check your internet connection, or choose an MSI installer already saved on this computer."
  },
  // Cancel row copy — truthfulness: states exactly what has and has not
  // been changed. Checking is read-only; nothing installs without the user.
  CANCEL_NOTE: 'Cancelling makes no changes: checking for Zoom is read-only, and 1132 Fixer installs nothing unless you choose an installer and approve it. Closing the app now leaves this computer exactly as it is.',
  // Replaces CANCEL_NOTE once msiexec is running. The "leaves this computer
  // exactly as it is" promise is no longer true — Windows is mid-install and
  // closing 1132 Fixer does not stop it — so the copy must say so.
  CANCEL_NOTE_INSTALLING: 'The installer is running now. Closing 1132 Fixer will not stop it — Windows finishes the installation on its own. When it finishes, 1132 Fixer checks for Zoom again automatically.',
  // Shown AFTER a chosen installer passes every validation check and BEFORE
  // msiexec starts — explains the Windows admin-approval prompt first, and
  // describes the one real automatic behavior (installer-exit re-check).
  UAC_NOTE: 'The file passed all checks. Windows may now ask you to approve the installation — approval happens in the Windows prompt, and 1132 Fixer never asks for or stores your password. When the installer finishes, 1132 Fixer checks for Zoom again automatically.'
};

// "Technical details" disclosure body — the raw paths, demoted out of the
// main explanation per the directive. Mirrors what resolveZoomInstall()
// actually probes: both default machine-wide dirs plus any custom install
// dir a Zoom MSI registered in the Windows installer registry.
function zoomRecoveryTechDetails(install) {
  const { perUserPath } = install || {};
  const lines = [
    'Machine-wide locations checked: C:\\Program Files\\Zoom\\bin\\Zoom.exe, ' +
    'C:\\Program Files (x86)\\Zoom\\bin\\Zoom.exe, plus any custom install directory ' +
    'registered by a Zoom MSI in the Windows installer registry (HKLM uninstall keys). ' +
    'This check is read-only — nothing on this computer was changed.'
  ];
  if (perUserPath) {
    lines.push(`Per-user Zoom found at: ${perUserPath} — installed only for your Windows account, so the fix's helper account cannot use it.`);
  }
  return lines.join('\n');
}

// Installer-validation refusal copy — names the EXACT failed check and states
// that nothing was executed (truthfulness rule). `detail` carries the raw
// status / signer / architecture facts so support can identify the incident.
function zoomInstallerRefusal(code, detail) {
  const d = detail ? String(detail) : '';
  const source = `Download the installer again from ${ZOOM_RECOVERY.DOWNLOAD_URL} and retry.`;
  switch (code) {
    case 'not_msi_ext':
      return `Failed check: file type. The selected file is not a .msi installer package — nothing was run. Choose the MSI file downloaded from ${ZOOM_RECOVERY.DOWNLOAD_URL}.`;
    case 'not_msi_magic':
      return `Failed check: file format. The selected file has a .msi name but its contents are not a real Windows Installer package — nothing was run. ${source}`;
    case 'changed':
      return `Failed check: file integrity. The chosen installer changed on disk after it passed its checks — nothing was run. ${source}`;
    case 'unreadable':
      return `Failed check: file access. The selected file could not be read${d ? ` (${d})` : ''} — nothing was run. ${source}`;
    case 'signature':
      return `Failed check: digital signature. The selected file's signature is not valid (Windows reports: ${d || 'no signature'}) — nothing was run. ${source}`;
    case 'publisher':
      return `Failed check: publisher. The selected file is signed by "${d || 'an unknown publisher'}", not by Zoom — nothing was run. ${source}`;
    case 'architecture':
      // detail is the full archCompare explanation — never a silent mismatch.
      return `Failed check: processor architecture. ${d} Nothing was run. ${source}`;
    default:
      return `The selected installer could not be validated${d ? ` (${d})` : ''} — nothing was run. It is safe to try again. ${source}`;
  }
}

// ============================================================
// Wizard copy — the state-driven center card (UX simplification,
// operator directive 2026-08-23). Titles/subtitles for each wizard
// state live here so tools/messages-smoke.js can pin them and the
// renderer stays presentation-only. Technical diagnostics stay in
// Advanced details; nothing here repeats a raw code or log line.
// ============================================================

// Grouped summary rows for the CHECKING pane — derived from CHECK_ORDER so
// the wizard can never drift from the real checklist. Each group's status
// is the WORST of its rows (the same unknown!==success discipline).
const WIZARD_GROUP_LABELS = {
  'App':             'Administrator',
  'Zoom':            'Zoom Workplace',
  'Helper account':  'Helper account',
  'Privacy policies':'Privacy policies',
  'Camera service':  'Camera service'
};
const WIZARD_GROUPS = CHECK_ORDER.reduce((groups, c) => {
  const last = groups[groups.length - 1];
  if (last && last.group === c.group) { last.keys.push(c.key); return groups; }
  groups.push({ group: c.group, label: WIZARD_GROUP_LABELS[c.group] || c.group, keys: [c.key] });
  return groups;
}, []);

const WIZARD = {
  LOGON_START: 'Start Secondary Logon',
  LOGON_TITLE: 'Secondary Logon',
  LOGON_QUESTION: 'Start Secondary Logon?',
  LOGON_DETAIL: 'Windows needs this service to open Zoom with the helper account. This action keeps the Manual startup setting. It does not run the repair.',
  LOGON_BUTTONS: ['Cancel', 'Start service'],
  LOGON_FAILURE: 'Could not confirm Secondary Logon',
  LOGON_RETRY: 'Check again. If the service stays stopped, ask your Windows administrator for help.',
  LOGON_DISABLED: 'Secondary Logon is disabled. Ask your Windows administrator to check the service policy.',
  LOGON_STOPPED: 'Start Secondary Logon to let Windows open Zoom with the helper account.',
  // Ready means the tool can run the repair. It is NOT a claim that Zoom
  // error 1132 is absent, that the helper account works, or that Zoom is healthy.
  LEGACY_HELPER_TITLE: 'Run Fix now once to secure the helper account',
  LEGACY_HELPER_SUB:   'The helper account on this PC has administrator rights. If 1132 Fixer 5.2.0 to 5.5.1 or the old user.bat script set up this account, it may still use a password that was the same on every computer.\nFix now replaces it with a standard account and a new random password. Nothing changes until you press Fix now.',
  READY_TITLE:    'Ready to fix Zoom',
  READY_SUB:      'Start Zoom with a fresh setup.\nReview the helper account and profile changes before continuing.',
  CHECKING_TITLE: 'Checking…',
  CHECKING_SUB:   'Making sure everything is ready.',
  READY_WARN_TITLE: 'Ready, with warnings',
  READY_WARN_SUB: 'The fix can run, but some checks reported warnings — open View details to see them.',
  UNKNOWN_TITLE:  "Couldn't verify everything",
  UNKNOWN_SUB:    'Some checks did not report a result, so their state is unknown — not a pass. ' +
                  'The fix can still run. Open View details for the per-check detail.',
  BLOCKED_TITLE:  'Action required',
  ADMIN_TITLE:    'Administrator access required',
  // Shown when the automatic elevation attempt did not go through (declined
  // Windows prompt, or the probe could not confirm rights). The button is
  // the retry; the manual right-click path stays as the fallback of record.
  ADMIN_SUB:      '1132 Fixer needs administrator access to create the fresh Windows setup used for Zoom.',
  ADMIN_PRIMARY:  'Restart as administrator',
  ADMIN_CLOSE:    'Close',
  ADMIN_DECLINED_SUB: 'Windows approval was declined or did not complete, so 1132 Fixer is still not ' +
                  'running as Administrator. Nothing has been changed. Select "Restart as administrator" ' +
                  'to try again.',
  ADMIN_RESTARTING: 'Restarting with administrator access…',
  UNABLE_TITLE:   'Unable to complete',
  // Fallback only. The window normally shows startupFailureSub(), which says
  // which operation stopped and whether it timed out or failed. This line
  // used to claim a timeout for every kind of failure.
  UNABLE_SUB:     'The startup check could not be completed. The check only reads settings, so nothing was changed on this computer.',
  TRY_AGAIN:      'Try again',
  FIXING_TITLE:   'Fixing Zoom',
  FIXING_START:   'Getting things ready…',
  SUCCESS_TITLE:  'Complete',
  SUCCESS_SUB:    'Zoom has been fixed and is ready to use.',
  PARTIAL_TITLE:  'Finished — some items need attention',
  PARTIAL_SUB:    'The fix ran, but some steps could not be completed. Open View details to see exactly what needs attention.',
  WARNINGS_SUB:   'The fix finished with warnings. Open View details to read them.',
  FAIL_TITLE:     "Couldn't complete the fix",
  CONFIRM_TITLE:  'Before we start',
  CONFIRM_BODY:   '1132 Fixer will replace user1 and delete its verified old profile, including files saved there. It will create sign-in files for its Zoom shortcut under the Windows account running this app. Zoom will open in the new helper profile. Cancellation waits for the current step; completed changes remain.',
  CONFIRM_CONTINUE: 'Continue',
  CONFIRM_CANCEL: 'Go back',
  SHORTCUT_NOT_READY_TITLE: "Shortcut isn't ready yet",
  SHORTCUT_NOT_READY_SUB:   'Run the repair once before creating the Zoom Helper shortcut — it stores the sign-in the shortcut needs.',
  SHORTCUT_FAILED_TITLE:    "The shortcut couldn't be created",
  SHORTCUT_FAILED_SUB:      'Helper launcher files may have been written. You can retry shortcut creation. The technical detail is under Advanced details.',
  SHORTCUT_DONE_TITLE:      'Shortcut created',
  SHORTCUT_DONE_SUB:        "It's on your desktop — double-click it to start Zoom as the helper."
};

// "One fix found" / "3 fixes found" — count comes from the repairable rows
// actually rendered, so the headline can never promise more than the scan
// reported.
function wizardFixFoundTitle(count) {
  return count === 1 ? 'One fix found' : `${count} fixes found`;
}
// Safety is stated ONCE, here (design review P0-4) — no second
// explanatory line elsewhere on the screen.
function wizardFixFoundSub(labels) {
  const list = (Array.isArray(labels) ? labels : []).filter(Boolean);
  if (list.length === 1) {
    const label = list[0].charAt(0).toLowerCase() + list[0].slice(1);
    return `The ${label} needs repair. Your Zoom files and data won't be changed.`;
  }
  const what = list.length ? list.join(', ') : 'Repairable items';
  return `${what} need repair. Your Zoom files and data won't be changed.`;
}
// Manual blockers — name them, plainly, without the raw diagnostics.
function wizardBlockedSub(labels) {
  const list = (Array.isArray(labels) ? labels : []).filter(Boolean);
  if (!list.length) {
    return 'Something on this PC blocks the fix, but this version could not name it. ' +
      'Select Check again; if it stays blocked, send a support report.';
  }
  // Callers pass two kinds of entry: short names ("Zoom Workplace") and whole
  // blocker messages that already end as sentences and say what to do. A
  // sentence joined into "… needs your attention" produced broken copy such
  // as "…did not change this service. need your attention…". Sentences stand
  // on their own; a name is listed only when no sentence already mentions it.
  const isSentence = (text) => /[.!?]\s*$/.test(String(text).trim());
  const sentences = list.filter(isSentence).map((text) => String(text).trim());
  const mentioned = sentences.join(' ').toLowerCase();
  const names = list.filter((text) => !isSentence(text))
    .map((text) => String(text).trim())
    .filter((name, index, all) => all.indexOf(name) === index && mentioned.indexOf(name.toLowerCase()) === -1);
  const parts = [];
  if (names.length) {
    parts.push(`${names.join(', ')} ${names.length > 1 ? 'need' : 'needs'} your attention before the fix can run.`);
  }
  return parts.concat(sentences).join(' ');
}

// ============================================================
// Explore launcher catalog (directive 2026-08-23). Pure destination
// VIEW data — display name, subtitle, logo asset, grouping — keyed by the
// same fixed keys the security layer owns (electron-security.js
// EXPLORE_DESTINATIONS). The renderer builds the modal from this list, so
// destinations are never hand-duplicated across markup, and the smoke can
// assert the view and the security map never drift.
// logo:null = no supplied brand asset -> the renderer shows the generic
// 40×40 fallback glyph (never a broken image, never invented artwork).
// ============================================================
const EXPLORE_COPY = {
  TITLE: 'Explore',
  SUB: 'Explore apps, bots, and tools. Links open in your browser.',
  // The secondary directory heading. Deliberately quieter than the hero:
  // 1132 Fixer is the subject of this panel, and everything below it is
  // the network around it.
  NETWORK_TITLE: 'Explore the network',
  NETWORK_SUB: 'Services, community tools, creativity and music',
  VISIT: 'Visit project',
  OPENED: 'Opened in your browser.',
  FAILED: 'Could not open the website — try again.'
};

// Category order IS render order IS focus order. One list, so the three
// can never drift apart - the ordering tests assert against this.
const EXPLORE_CATEGORIES = [
  { id: 'featured',       label: 'FEATURED' },
  { id: 'organizations',  label: 'ORGANIZATIONS & SERVICES' },
  { id: 'community',      label: 'COMMUNITY' },
  { id: 'media',          label: 'CREATIVE TOOLS & MUSIC' }
];
const EXPLORE_VIEW = [
  { id: 'fixer', name: '1132 Fixer', description: 'Project website', category: 'featured',
    icon: 'assets/logo-transparent.png', accent: 'blue', featured: true },
  { id: 'botify', name: 'Botify Network', description: 'Browse all products', category: 'organizations',
    icon: 'assets/explore/botify.png', accent: 'blue', featured: false },
  { id: 'primeHosting', name: 'PRIME Hosting Dev', description: 'Developer projects', category: 'organizations',
    icon: 'assets/explore/prime-hosting.png', accent: 'violet', featured: false },
  { id: 'gifDirectory', name: 'GIF Directory', description: 'Find and save GIFs', category: 'organizations',
    icon: 'assets/explore/gif-directory.png', accent: 'purple', featured: false },
  { id: 'guard', name: 'Botify Guard', description: 'Moderate groups', category: 'community',
    icon: 'assets/explore/botify-guard.png', accent: null, featured: false },
  { id: 'pnpDirectory', name: 'PnP Directory', description: 'Find groups', category: 'community',
    icon: 'assets/explore/pnp-directory.png', accent: null, featured: false },
  { id: 'pnpLive', name: 'PnP Directory Live', description: 'See live activity', category: 'community',
    icon: 'assets/explore/pnp-directory-live.png', accent: null, featured: false },
  { id: 'emojiGenerator', name: 'Emoji Generator Bot', description: 'Create custom emoji', category: 'media',
    icon: 'assets/explore/emojiGenerator.png', accent: null, featured: false },
  { id: 'waveportSync', name: 'WavePort Sync', description: 'Sync your SoundCloud library', category: 'media',
    icon: 'assets/explore/waveport-sync.png', accent: null, featured: false },
  { id: 'waveportPlayer', name: 'WavePort Player', description: 'Play local music', category: 'media',
    icon: 'assets/explore/waveport-player.png', accent: null, featured: false },
];

// ============================================================
// Project disclosure (addendum 2026-08-23) — persistent trust line.
// INDEPENDENCE is the exact approved wording; never reworded. Rendered
// into the shell (above the footer) and, subdued, at the bottom of the
// Explore panel — from this single source.
// ============================================================
const DISCLOSURE = {
  OS_LABEL: 'Open Source',
  INDEPENDENCE: 'Independent project. Not affiliated with Zoom.',
  LEGAL: 'Independent project. Not affiliated with, sponsored by, or endorsed by Zoom Communications, Inc.',
  DESCRIPTION: '1132 Fixer is an independent open-source Windows profile-isolation utility that recreates a local helper account and starts an existing Zoom Workplace installation using that separate Windows profile.',
  ZOOM_OBTAIN: 'Zoom Workplace must be installed separately. Obtain it from Zoom’s official Download Center. 1132 Fixer does not download, bundle, modify, or redistribute Zoom Workplace.',
  ARIA: 'Open Source. Independent project. Not affiliated with Zoom.'
};

// Public support submission copy. No response text or raw error reaches the UI.
const FEEDBACK = Object.freeze({
  SENT: 'Sent',
  SENDING: 'Sending…',
  RECEIPT_BACK: 'Back',
  RECEIPT_RETURN: 'Return to form',
  RECEIPT_NEW: 'Start a new report',
  RECEIPT_DISCARD: 'Discard and start new',
  RECEIPT_UNSENT: 'The service was busy. Your report was not sent. Retry the same report later or discard it to start a new one.',
  RECEIPT_UNSENT_NO_DRAFT: 'Your previous report was not sent. The draft is no longer available.',
  RECEIPT_SENT: 'Your previous report was sent.',
  RECEIPT_HELD: 'Delivery is unconfirmed. Check with support before sending again.',
  RECEIPT_FAILED: 'Could not start a new report. Go back and try again.',
  NOT_CONFIGURED: 'Support is unavailable in this build. Keep your message and try an updated version.',
  FAILED: 'Could not confirm the request. Your draft is kept. You can try again.',
  NETWORK: 'Could not confirm the request. Check your connection. Your draft is kept.',
  TIMEOUT: 'The request timed out. Your draft is kept. You can try again.',
  DELIVERY_HELD: 'Delivery is unconfirmed. Your draft is kept. Contact support before sending again.',
  RATE_LIMITED: 'Too many requests. Your draft is kept. Try again later.',
  UNAVAILABLE: 'Support is unavailable right now. Your draft is kept. Try again later.',
  REJECTED: 'Check your message and try again. Your draft is kept.',
  TOO_LARGE: 'The request is too large. Shorten the message or remove the screenshot. Your draft is kept.',
  TEXT_TOO_LARGE: 'The message exceeds 100 KB. Shorten it and try again. Your draft is kept.',
  DIAGNOSTICS_TOO_LARGE: 'The Support Report is too large to include. Your draft is kept. Send your message without the report.',
  // Bug Report form: the Support Report is sent only after the person selects
  // the control, and a second press withdraws that choice.
  REPORT_INCLUDE: 'Include Support Report',
  REPORT_REMOVE: 'Remove Support Report',
  REPORT_PREPARING: 'Preparing…',
  REPORT_INCLUDED: 'The Support Report will be sent with this bug report. You can preview it first.',
  REPORT_NOT_INCLUDED: 'The Support Report will not be sent.',
  REPORT_BUILD_FAILED: 'Could not build the Support Report. Your draft is kept. You can try again.',
  REPORT_ONLY_TEXT: 'No description was written. The Support Report is included.',
  SCREENSHOT_INVALID: 'Attach a PNG, JPEG, WebP or GIF screenshot of 5 MB or less. Your draft is kept.',
  BUSY: 'This request is still sending. Wait before trying again.',
  RATING_REQUIRED: 'Choose your overall rating from 1 to 5 before sending.',
  NOT_ANSWERED: 'Not answered',
  VERSION_PREFIX: 'Version: ',
  VERSION_UNAVAILABLE: 'The app version could not be shown. Close this window and try again.',
});
const FEEDBACK_FALLBACK = FEEDBACK.FAILED;
const FEEDBACK_NETWORK = FEEDBACK.NETWORK;

// Support-report modal copy. The report window is labelled "sanitized", so
// its failure text is fixed: it takes no argument and never includes an
// error message, which can hold private paths or a user name (audit A14).
const SUPPORT_REPORT = Object.freeze({
  GENERATING: 'Generating sanitized report…',
  COPIED: 'Copied — paste into your support thread.',
  COPY_BLOCKED: 'Auto-copy blocked — text is selected, press Ctrl+C.',
  NOT_READY: 'The report is not ready, so nothing was copied.'
});
function reportBuildFailure() {
  return 'Could not build the report. Close this window and try again. If it keeps failing, ' +
    'describe the problem with Feedback & Report instead.';
}

// ------------------------------------------------------------
// Update lifecycle copy. One line per state, plain English, no library
// error text. The {v} and {s} placeholders are the target version and the
// countdown seconds. REASONS explains a failed stage in one sentence; the
// technical detail stays in the updater log and the diagnostics dialog.
// ------------------------------------------------------------
const UPDATE = {
  // Banner title / message per state ({v} target version, {c} current
  // version, {p} percent, {s} countdown seconds).
  CHECKING:    'Checking for updates',
  CHECKING_MSG: 'This only takes a moment.',
  CURRENT:     '1132 Fixer is up to date',
  AVAILABLE:   'Update available',
  AVAILABLE_MSG: 'Version {v} is ready to download.',
  DOWNLOADING: 'Downloading update',
  DOWNLOADING_MSG: 'Version {v} — {p}%. You can keep using 1132 Fixer.',
  VERIFYING:   'Verifying update',
  VERIFYING_MSG: 'Checking that version {v} downloaded correctly.',
  READY:       'Ready to restart',
  READY_MSG:   '1132 Fixer restarts in {s} seconds to install version {v}.',
  READY_DEFERRED_MSG: 'Version {v} installs when you exit, or restart now.',
  READY_MANUAL: 'Update downloaded',
  READY_MANUAL_MSG: 'Version {v} is downloaded. It installs only when you choose Restart now.',
  CHECK_FAILED_MANUAL_MSG: 'You can continue using 1132 Fixer. Choose Retry to check again.',
  INSTALLING:  'Installing update',
  INSTALLING_MSG: 'Version {v} is being installed. 1132 Fixer will reopen automatically.',
  RESTARTING:  'Restarting 1132 Fixer',
  RESTARTING_MSG: 'The installer is finishing. 1132 Fixer reopens by itself.',
  UPDATED:     '1132 Fixer was updated',
  UPDATED_MSG: 'You are now on version {v}.',
  CHECK_FAILED: 'Couldn’t check for updates',
  CHECK_FAILED_MSG: 'You can continue using 1132 Fixer. We’ll try again the next time the app starts.',
  DOWNLOAD_FAILED: 'The update didn’t finish downloading',
  DOWNLOAD_FAILED_MSG: 'You can continue using 1132 Fixer and try the download again.',
  INSTALL_FAILED: 'The update could not be installed',
  INSTALL_FAILED_MSG: '1132 Fixer is still on version {c} and works normally.',
  RECOVERY:    'The update could not be completed',
  RECOVERY_MSG: '1132 Fixer is still on version {c} and works normally.',
  MANUAL:      'Update available',
  MANUAL_MSG:  "Version {v} is available. This portable version can't update itself — download the new one.",
  UNKNOWN:     'Update status unknown',
  UNKNOWN_MSG: '1132 Fixer could not tell whether a newer version exists. You can continue using it.',
  RESTART_NOW: 'Restart now',
  LATER:       'Later',
  NOT_NOW:     'Not now',
  RETRY:       'Retry',
  RETRY_UPDATE: 'Retry update',
  DISMISS:     'Dismiss',
  CONTINUE:    'Continue with current version',
  DIAGNOSTICS: 'View diagnostic details',
  DOWNLOAD:    'Download update',
  DOWNLOAD_PAGE: 'Check the download page',
  OK:          'OK',
  INSTALL_OVERLAY_TITLE: 'Installing update',
  INSTALL_OVERLAY_BODY:  'The verified update {v} is being installed. 1132 Fixer will close and reopen automatically — this takes about a minute.',
  RESTART_OVERLAY_TITLE: 'Restarting 1132 Fixer',
  RESTART_OVERLAY_BODY:  '1132 Fixer is closing so the installer can finish. It reopens by itself when the update is in place.',
  DIAG_TITLE: 'Update diagnostic details',
  DIAG_NOTE:  'Paths and names are redacted. The full log is in the updater log file listed below.',
  DIAG_COPY:  'Copy details',
  DIAG_COPIED: 'Copied',
  DIAG_CLOSE: 'Close',
  REASONS: {
    'offline':                     'No internet connection was available.',
    'timeout':                     'The update service did not answer in time.',
    'service-unavailable':         'The update service could not be reached.',
    'invalid-response':            'The update service sent a response 1132 Fixer could not read.',
    'no-compatible-asset':         'The release has no installer for this Windows.',
    'integrity-failed':            'The downloaded file did not pass its integrity check.',
    'download-failed':             'The download was interrupted.',
    'library-error':               'Something interrupted the update.',
    'check-rejected':              'The update check did not finish. Check your internet connection.',
    'metadata-missing':            'The release information was empty.',
    'metadata-version-invalid':    'The release information had an invalid version.',
    'metadata-version-current':    'The release offered is the version already installed.',
    'metadata-version-older':      'The release offered is older than the installed version.',
    'metadata-prerelease-on-stable': 'A pre-release build was offered to the stable channel and was refused.',
    'metadata-no-installer':       'The release information named no installer.',
    'metadata-artifact-name':      'The installer name in the release information was not recognised.',
    'metadata-artifact-version-mismatch': 'The installer name did not match the release version.',
    'metadata-arch-mismatch':      'The release is built for a different processor type than this Windows.',
    'metadata-sha512-missing':     'The release information carried no checksum.',
    'downloaded-version-mismatch': 'The downloaded release did not match the one that was announced.',
    'downloaded-file-missing':     'The downloaded file could not be found.',
    'downloaded-file-name':        'The downloaded file had an unexpected name.',
    'size-mismatch':               'The downloaded file was the wrong size.',
    'sha512-mismatch':             'The downloaded file did not match the published checksum.',
    'hash-failed':                 'The downloaded file could not be read for verification.',
    'verify-threw':                'Verification stopped unexpectedly.',
    'no-verified-file':            'No verified update file was available.',
    'not-installed-build':         'This copy of 1132 Fixer was not installed with the installer, so it cannot update itself.',
    'unexpected-executable':       '1132 Fixer is running from an unexpected file.',
    'elevation-required':          '1132 Fixer needs administrator access to install the update.',
    'file-changed-after-verify':   'The downloaded file changed after it was verified.',
    'install-location-mismatch':   '1132 Fixer is running from a different folder than the one Windows has registered.',
    'handoff-write-failed':        'The update record could not be saved.',
    'installer-missing':           'The installer file was missing when it was time to run it.',
    'installer-elevation-refused': 'Windows did not allow the installer to start.',
    'installer-launch-failed':     'The installer did not start.',
    'installer-not-started':       'The installer did not start last time.',
    'previous-version-running':    'The previous version opened instead of the new one.',
    'version-mismatch':            'A different version opened than the one that was installed.',
    'unexpected-executable-path':  '1132 Fixer opened from a different location than the one that was updated.',
    'retry-limit-reached':         'Automatic retries have stopped. Download the update to install it by hand.',
    'install-threw':               'The install step stopped unexpectedly.'
  }
};

// ------------------------------------------------------------
// App updates section of the About dialog. Reachable from the footer on
// every screen, including "Unable to complete" and "Action required".
// {v} is a version, {c} the running version.
// ------------------------------------------------------------
const UPDATE_SETTINGS = {
  HEADING: 'App updates',
  TOGGLE_LABEL: 'Automatic app updates',
  ON_HELP: 'On: 1132 Fixer checks for a new version when it starts and every four hours. You choose when to download. A downloaded update installs after a short countdown or when you exit.',
  OFF_HELP: 'Off: 1132 Fixer does not check for, download or install updates on its own. Use Check for updates when you want one.',
  DEFAULT_NOTE: 'Automatic app updates are on by default. You have not changed this setting.',
  UNREADABLE_NOTE: 'Your saved setting could not be read, so automatic app updates are off until you choose.',
  CHECK_BUTTON: 'Check for updates',
  CHECKING: 'Checking for updates…',
  UP_TO_DATE: 'You have the latest version ({c}).',
  AVAILABLE: 'Version {v} is available. Choose Download update in the update bar to get it. Nothing installs until you choose Restart now.',
  AVAILABLE_PORTABLE: 'Version {v} is available. This portable copy cannot update itself. Use the update bar to open the download page.',
  SAVED_ON: 'Saved. Automatic app updates are on.',
  SAVED_OFF: 'Saved. Automatic app updates are off.',
  SAVE_FAILED: 'The setting could not be saved, so it was not changed. Try again.',
  STOPPED_COUNTDOWN: 'The restart countdown was stopped. The downloaded update installs only when you choose Restart now.',
  STOPPED_CHECK: 'The update check that was running was stopped.',
  UNINTERRUPTIBLE: 'An update is already installing and cannot be stopped safely. The setting is saved and applies after this install.',
  BUSY: 'An update step is already running. Try again when it finishes.',
  NOT_INSTALLED: 'This copy was not installed with the installer, so there is nothing to check.',
  FAILED: 'Could not check for updates. {reason}',
  FAILED_GENERIC: 'Could not check for updates. Try again later.'
};

// ------------------------------------------------------------
// Startup check failures. One sentence says what kind of failure it was and
// which operation it was; the check is read-only, which is why "nothing was
// changed" is a statement about the check and not a guess.
// ------------------------------------------------------------
const STARTUP_FAILURE = {
  OPERATIONS: {
    'startup-status': 'the administrator check',
    'windows-checks': 'the Windows tools, Zoom and Secondary Logon check',
    'account-and-policy': 'the helper account, privacy policy and camera service check',
    results: 'reading the check results',
    scan: 'the startup check',
    bridge: 'the connection between the window and the app'
  },
  TIMEOUT_SUB: 'The startup check stopped because {op} did not finish in time. The check only reads settings, so nothing was changed on this computer.',
  ERROR_SUB: 'The startup check stopped because {op} could not run. The check only reads settings, so nothing was changed on this computer.',
  PARTIAL_SUB: '{n} of {total} checks could not be verified because {op} {why}. The other results are shown in View details. Nothing was changed on this computer.',
  // reason 'slow-start': the start of Windows PowerShell used most of the
  // step's time limit, measured from the process start to its first line.
  SLOW_START_SUB: 'The startup check stopped because Windows PowerShell was slow to start on this computer, so {op} did not finish in time. Security software can cause this. The check only reads settings, so nothing was changed on this computer.',
  // One check on the Details view whose step never ran for that reason.
  SLOW_START_CARD: 'Not checked: Windows PowerShell was slow to start on this computer. Security software can cause this. Nothing was changed. Choose Try again.',
  // One value of the account and policy step that could not be read in time.
  SLOW_START_VALUE: 'Windows PowerShell was slow to start on this computer, so this value could not be read in time. Security software can cause this. Nothing was changed. The checklist re-scans when you come back to this window.',
  WHY_TIMEOUT: 'did not finish in time',
  WHY_SLOW_START: 'did not finish in time: Windows PowerShell was slow to start on this computer, which security software can cause',
  WHY_ERROR: 'could not run',
  LOG_LINE: 'Startup check: {op} {why} (code {code}).'
};

// kind: 'timeout' | anything else. Returns the result-pane sentence.
function startupFailureSub(issue, counts) {
  const i = issue && typeof issue === 'object' ? issue : {};
  const op = STARTUP_FAILURE.OPERATIONS[i.operation] || STARTUP_FAILURE.OPERATIONS.scan;
  const timeout = i.kind === 'timeout';
  const slowStart = timeout && i.reason === 'slow-start';
  if (counts && counts.unverified > 0 && counts.unverified < counts.total) {
    return STARTUP_FAILURE.PARTIAL_SUB
      .replace('{n}', String(counts.unverified))
      .replace('{total}', String(counts.total))
      .replace('{op}', op)
      .replace('{why}', startupFailureWhy(i));
  }
  if (slowStart) return STARTUP_FAILURE.SLOW_START_SUB.replace('{op}', op);
  return (timeout ? STARTUP_FAILURE.TIMEOUT_SUB : STARTUP_FAILURE.ERROR_SUB).replace('{op}', op);
}

function startupFailureWhy(issue) {
  if (!issue || issue.kind !== 'timeout') return STARTUP_FAILURE.WHY_ERROR;
  return issue.reason === 'slow-start' ? STARTUP_FAILURE.WHY_SLOW_START : STARTUP_FAILURE.WHY_TIMEOUT;
}

function startupFailureLogLine(issue) {
  const i = issue && typeof issue === 'object' ? issue : {};
  const op = STARTUP_FAILURE.OPERATIONS[i.operation] || STARTUP_FAILURE.OPERATIONS.scan;
  const code = typeof i.code === 'string' && /^[A-Za-z0-9_.:-]{1,48}$/.test(i.code) ? i.code : 'unknown';
  return STARTUP_FAILURE.LOG_LINE
    .replace('{op}', op)
    .replace('{why}', startupFailureWhy(i))
    .replace('{code}', code);
}

// ------------------------------------------------------------
// Inactivity warning. Shown after 30 s without use; the app closes 30 s
// later unless the user does something. {s} is the live seconds value.
// ------------------------------------------------------------
const INACTIVITY = {
  TITLE: 'Closing soon',
  BODY: '1132 Fixer will close in 30 seconds because it hasn’t been used.',
  COUNTDOWN: '{s} seconds',
  COUNTDOWN_ONE: '1 second',
  ANNOUNCE: 'Closing in {s} seconds',
  KEEP_OPEN: 'Keep open',
  CLOSE_NOW: 'Close now',
  ARIA_DIALOG: 'Closing soon. 1132 Fixer will close because it hasn’t been used.',
  ARIA_HOURGLASS: 'Hourglass showing the time left'
};

// ------------------------------------------------------------
// Product discovery on the completed-repair screen (operator request
// 2026-09-05). Secondary to the repair result; opens the official product
// directory in the default browser. No URL is ever shown to the user.
// ------------------------------------------------------------
const DISCOVERY = {
  TITLE: 'Explore more tools',
  BODY: 'Discover other products and tools designed to make your experience easier.',
  BUTTON: 'Explore Our Products',
  ARIA: 'Explore Our Products — opens our product directory in your browser',
  FAILED: 'We couldn’t open that page. Please try again.'
};

// Helper account (user1) checklist copy. 1132 Fixer 5.2.0 to 5.5.1 created
// user1 as an administrator with a password that was the same on every
// computer where it ran. 5.6.0 and later never add user1 to Administrators,
// and every completed FIX NOW deletes and recreates it as a standard account
// with a new random password. So user1 in Administrators most likely comes
// from those versions (or the old user.bat script, or a manual change), and
// a FIX NOW has not completed since. Never state the old password.
const HELPER_ACCOUNT = Object.freeze({
  WILL_CREATE: (user) => `'${user}' will be created on FIX NOW.`,
  LEGACY_ADMIN: (user) => `'${user}' has administrator rights. It may have been set up by an older 1132 Fixer (5.5.1 or earlier) or the old user.bat script, with a password that was the same on every computer. Press FIX NOW once: it replaces '${user}' with a standard account and a new random password.`,
  READY: (user) => `'${user}' is set up — standard account, profile present. FIX NOW rebuilds it fresh.`,
  NO_PROFILE: (user) => `'${user}' account exists but no profile yet. FIX NOW will reset.`,
  STALE_PROFILE: (profileDir) => `Stale profile folder at ${profileDir} with no account. FIX NOW will clean it up.`
});

// Result pane after a scan that allows Fix now. A helper account left with
// administrator rights (scan reason 'legacy_admin') gets a warning pane;
// Fix now stays available and nothing changes until the user presses it.
function readyPaneFor(legacyHelperAdmin) {
  return legacyHelperAdmin === true
    ? { tone: 'warn', title: WIZARD.LEGACY_HELPER_TITLE, sub: WIZARD.LEGACY_HELPER_SUB }
    : { tone: 'ok', title: WIZARD.READY_TITLE, sub: WIZARD.READY_SUB };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    HELPER_ACCOUNT, readyPaneFor,
    UPDATE,
    UPDATE_SETTINGS,
    STARTUP_FAILURE, startupFailureSub, startupFailureLogLine,
    INACTIVITY,
    DISCOVERY,
    CHECK_ORDER,
    WINDOWS_TOOLS,
    FRIENDLY_ERRORS, friendlyError, unexpectedFixFailure, FATAL_ERROR_RECOVERY, scanFailureMessage,
    shortcutFailureMessage, HKU_STATES, FRAME_SERVER_STATES, describeHku,
    describeFrameServer, receiptStatusFor, describeUnrecognized,
    ZOOM_RECOVERY, zoomRecoveryTechDetails, zoomInstallerRefusal,
    WIZARD_GROUPS, WIZARD, wizardFixFoundTitle, wizardFixFoundSub, wizardBlockedSub,
    EXPLORE_COPY, EXPLORE_CATEGORIES, EXPLORE_VIEW, DISCLOSURE,
    FEEDBACK, FEEDBACK_FALLBACK, FEEDBACK_NETWORK, reportBuildFailure, SUPPORT_REPORT
  };
}
