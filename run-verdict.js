// Pure verdict + aggregation logic for the fix flow — decides the final
// headline (success / needs-attention / failed) from per-step outcomes,
// warnings, and blockers. Loaded as a plain browser script before renderer.js
// (same pattern as messages.js) and require()-able from main.js and
// tools/run-verdict-smoke.js.
//
// Contract:
//  - steps: [{ id, label, outcome: 'ok'|'warn'|'fail', detail }]
//  - a 'fail' step means the flow ran to the end but an outcome the fix
//    exists to deliver could not be confirmed (incomplete data clear,
//    unconfirmed consent write, Zoom not running as user1, profile-service
//    refresh failure) -> overall partial: NEEDS ATTENTION, never a silent
//    green.
//  - 'warn' steps and plain warnings never flip a run to partial — additive
//    honesty only.
//  - empty/missing steps preserve the legacy verdict exactly: success, with
//    the warning-count headline when warnings exist.

const VERDICT_HEADERS = {
  success:   'FIX COMPLETE',
  attention: 'FIX COMPLETE — NEEDS ATTENTION',
  failed:    'FIX FAILED'
};

function computeRunVerdict(steps, warnings, blockers) {
  const stepList  = Array.isArray(steps)    ? steps.filter(s => s && typeof s === 'object') : [];
  const warnList  = Array.isArray(warnings) ? warnings  : [];
  const blockList = Array.isArray(blockers) ? blockers  : [];
  const attention = stepList.filter(s => s.outcome === 'fail');

  if (blockList.length > 0) {
    return { verdict: 'failed', success: false, partial: false, header: VERDICT_HEADERS.failed, attention };
  }
  if (attention.length > 0) {
    return { verdict: 'partial', success: true, partial: true, header: VERDICT_HEADERS.attention, attention };
  }
  const header = warnList.length > 0
    ? `FIX COMPLETE (with ${warnList.length} warning(s))`
    : VERDICT_HEADERS.success;
  return { verdict: 'success', success: true, partial: false, header, attention: [] };
}

// Outcome for a countable removal pass: `deleted` confirmed-gone out of
// `total` attempted. Anything left behind fails the step (partial fix) —
// leftover profile data is the exact 1132 relapse mechanism.
function deletionOutcome(deleted, total) {
  const t = Math.max(0, Number(total) || 0);
  const d = Math.min(Math.max(0, Number(deleted) || 0), t);
  if (t === 0) return { outcome: 'ok', detail: 'nothing needed removing' };
  if (d === t) return { outcome: 'ok', detail: `deleted ${d} of ${t}` };
  return {
    outcome: 'fail',
    detail: `deleted ${d} of ${t} — some old profile data could not be removed. Reboot once and run the fix again.`
  };
}

// Consent verdict for one device (P1-A). The per-user (HKU) ConsentStore
// value is the toggle Zoom actually reads (grant-media-consent.ps1); HKLM is
// only the device-wide floor and must NEVER rescue a missing per-user value
// to OK.
//   writeTime         complete identity-bound script status; unknown proof is
//                     never rescued by an unrelated later registry read
//   userWriteVerified the consent script's own post-write readback confirmed
//                     the PER-USER value — the only per-user evidence when
//                     the hive is no longer loaded at verify time
//   userReadback      'YES' | 'NO' from the verification pass, '' when the
//                     hive was not readable (not loaded, or probe failed)
function consentOutcome(writeTime, userWriteVerified, userReadback) {
  if (writeTime === 'POLICY-BLOCKED' || writeTime === 'MACHINE-BLOCKED') return writeTime;
  if (writeTime !== 'OK') return 'UNVERIFIED';
  if (userReadback === 'YES') return 'OK';
  if (userReadback === 'NO') return 'UNVERIFIED';
  return userWriteVerified === true ? 'OK' : 'UNVERIFIED';
}

// Parse the PROFSVC_REFRESH structured marker from captured flush-script
// output (P1-B). Returns 'OK', 'FAILED', or '' when the marker is absent
// (script killed or died before emitting it) — callers treat anything but
// 'OK' as a failed refresh.
function profsvcRefreshResult(stdout) {
  const m = /^\s*PROFSVC_REFRESH=(OK|FAILED)\s*$/m.exec(stdout || '');
  return m ? m[1] : '';
}

// Do not accept partial stdout from a failed process or conflicting observations.
function verifiedZoomResult(probe) {
  if (probe?.code !== 0 || probe.timedOut || probe.errorCode) return null;
  const rows = String(probe.stdout || '').split(/\r?\n/).filter(line => line.startsWith('VERIFY_ZOOM_USER1='));
  if (rows.length !== 1) return null;
  if (rows[0] === 'VERIFY_ZOOM_USER1=YES') return true;
  return rows[0] === 'VERIFY_ZOOM_USER1=NO' ? false : null;
}

// A missing shortcut or an advisory about a shared Windows service
// does not override independently verified repair steps.
function advisoryWarnings(warnings) {
  return Array.isArray(warnings) && warnings.every(warning =>
    ['firstrun_missing', 'dpapi_seal_failed', 'frameserver_disabled'].includes(warning?.code));
}

// The legacy success verdict alone does not establish a verified repair.
function verifiedForExplore(probe, receipt, steps, warnings) {
  return verifiedZoomResult(probe) === true &&
    receipt?.zoomRelaunch === 'confirmed' && receipt.camera === 'OK' && receipt.microphone === 'OK' &&
    advisoryWarnings(warnings) && Array.isArray(steps) &&
    steps.every(step => step?.outcome === 'ok') &&
    ['close-sessions', 'data-clear', 'profile-service-health', 'create-account', 'launch-zoom',
      'profile-setup', 'zoom-config', 'consent', 'relaunch'].every(id => steps.some(step => step.id === id));
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { verifiedForExplore, verifiedZoomResult, advisoryWarnings, VERDICT_HEADERS, computeRunVerdict, deletionOutcome, consentOutcome, profsvcRefreshResult };
}
