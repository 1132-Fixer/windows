'use strict';

// Called only after native confirmation. Never trust an earlier scan to authorize a start.
async function startSecondaryLogon(run) {
  try {
    const result = await run(`
      $ErrorActionPreference = 'Stop'
      $svc = Get-Service -Name seclogon -ErrorAction Stop
      if ($svc.StartType -ne 'Manual' -or $svc.Status -ne 'Stopped') { exit 2 }
      if (@($svc.ServicesDependedOn | Where-Object { $_.Status -ne 'Running' }).Count) { exit 3 }
      Start-Service -InputObject $svc -ErrorAction Stop
      $svc.WaitForStatus('Running', [TimeSpan]::FromSeconds(10))
      $svc.Refresh()
      if ($svc.Status -ne 'Running' -or $svc.StartType -ne 'Manual') { exit 4 }
      Write-Output 'SECONDARY_LOGON_RUNNING'
    `, { timeoutMs: 20000 });
    return { success: result.code === 0 && !result.timedOut && !result.errorCode &&
      result.stdout.trim() === 'SECONDARY_LOGON_RUNNING' };
  } catch {
    return { success: false };
  }
}

module.exports = { startSecondaryLogon };
