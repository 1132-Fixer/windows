'use strict';

// Exercise the actual packaged driver's gate with controlled runtime facts.
// The Windows acceptance run separately proves these facts in real Electron.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { PROFILE_UNLOADED_GUARD, checkHelperProfileIdle } = require('../src/main/helper-profile-idle');
const { checkProfileServiceHealth } = require('../src/main/profile-service-health');
const { NATIVE_PS_STDIN_ARGS, nativePowerShell7, prepareNativeScript } = require('./native-powershell');
const { EventEmitter } = require('node:events');
const windowsTools = require('../src/main/windows-tools');
const source = fs.readFileSync(path.join(__dirname, 'packaged-acceptance.js'), 'utf8');
const mainSource = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const mockedOnly = process.argv.includes('--mocked-only');
// Can this process run the fixtures that work under C:\Users? Two facts must
// both hold; any failure counts as "no".
//   1. The token is elevated, read with the production probe (whoami
//      integrity level) from the trusted System32 path.
//   2. The process can really create a folder under C:\Users. A restricted
//      token can keep a high integrity level while its Administrators group
//      is deny-only, so the integrity level alone is not proof. The probe
//      creates one empty, randomly named folder and removes it at once.
const elevation = require('../src/main/elevation');
const NOT_ELEVATED_REASON = 'elevation required: run this suite from an elevated PowerShell 7 to include them';
function canCreateUnderUsersRoot() {
  const probe = path.join('C:\\Users', `.fixer-elevation-probe-${require('node:crypto').randomBytes(6).toString('hex')}`);
  try {
    fs.mkdirSync(probe);
  } catch (_) {
    return false;
  }
  try { fs.rmdirSync(probe); } catch (_) { /* an empty folder we just made; nothing else to do */ }
  return !fs.existsSync(probe);
}
function hostIsElevated() {
  if (process.platform !== 'win32') return false;
  try {
    const whoami = elevation.systemWhoami();
    if (!whoami) return false;
    const probe = spawnSync(whoami, ['/groups'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    if (probe.status !== 0 || elevation.parseWhoamiIntegrity(probe.stdout || '').elevated !== true) return false;
    return canCreateUnderUsersRoot();
  } catch (_) {
    return false;
  }
}
const nativeElevated = hostIsElevated();
let elevatedFixturesNotRun = '';
// The two fixtures are required checks (AGENTS.md: never skip a required
// check). Without elevation the default run therefore still FAILS, with a
// plain reason. A developer who wants only the checks that can run on this
// host asks for that explicitly; that reduced run is not the required suite.
const allowNotElevated = process.argv.includes('--allow-not-elevated');
// CI is the authority for the elevated fixtures. If a CI host is ever not
// elevated, that must fail loudly, not turn into a quiet NOT RUN.
if (process.env.GITHUB_ACTIONS === 'true' && process.platform === 'win32' && !mockedOnly) {
  assert.equal(nativeElevated, true, 'CI Windows host must be elevated: the profile identity and cleanup fixtures are mandatory in CI');
}
function productionFunction(name) {
  const asyncStart = source.indexOf(`async function ${name}(`);
  const fnStart = asyncStart >= 0 ? asyncStart : source.indexOf(`function ${name}(`);
  assert.notEqual(fnStart, -1, `production function ${name} exists`);
  const fnEnd = source.indexOf('\n}\n', fnStart);
  assert.notEqual(fnEnd, -1, `production function ${name} closes`);
  return source.slice(fnStart, fnEnd + 2);
}
function mainProductionFunction(name) {
  const asyncStart = mainSource.indexOf(`async function ${name}(`);
  const fnStart = asyncStart >= 0 ? asyncStart : mainSource.indexOf(`function ${name}(`);
  assert.notEqual(fnStart, -1, `production main function ${name} exists`);
  const fnEnd = mainSource.indexOf('\n}\n', fnStart);
  assert.notEqual(fnEnd, -1, `production main function ${name} closes`);
  return mainSource.slice(fnStart, fnEnd + 2);
}
function mainTemplateConstant(name, dependencies = {}) {
  const marker = `const ${name} = `;
  const start = mainSource.indexOf(marker);
  assert.notEqual(start, -1, `production main template ${name} exists`);
  const expressionStart = start + marker.length;
  const contentStart = mainSource.indexOf(String.fromCharCode(96), expressionStart);
  assert.notEqual(contentStart, -1, `production main template ${name} starts`);
  const end = mainSource.indexOf(String.fromCharCode(96) + ';', contentStart + 1);
  assert.notEqual(end, -1, `production main template ${name} closes`);
  return vm.runInNewContext(mainSource.slice(expressionStart, end + 1), { PROFILE_UNLOADED_GUARD, ...dependencies });
}
const profileIdentityHelper = mainTemplateConstant('PS_PROFILE_PATH_IDENTITY_HELPER');
const profileRecoveryHelper = mainTemplateConstant('PS_PROFILE_RECOVERY_HELPER');
const profileInventoryGuard = mainTemplateConstant('PS_PROFILE_INVENTORY_GUARD');
const removeProfileHelper = mainTemplateConstant('PS_REMOVE_PROFILE_HELPER');
const exactSidDisableHelper = mainTemplateConstant('PS_EXACT_SID_LOCAL_USER_DISABLE_HELPER');
const nonUserProcessGuard = mainTemplateConstant('PS_NON_USER_PROCESS_GUARD');
const exactSidProcessStopHelper = mainTemplateConstant('PS_EXACT_SID_PROCESS_STOP_HELPER', {
  PS_NON_USER_PROCESS_GUARD: nonUserProcessGuard
});
const identityFixtureFailureReceipt = `
$fixerFailure = $_.Exception
$fixerFailureFrames = @()
$fixerNativeSite = 'other'
$fixerIoReason = 'none'
$fixerSawIOException = $false
for ($fixerDepth = 0; $fixerDepth -lt 8 -and $null -ne $fixerFailure; $fixerDepth++) {
  $fixerFrame = [ordered]@{
    depth = [int]$fixerDepth
    exceptionClass = [string]$fixerFailure.GetType().FullName
    hresult = [int]$fixerFailure.HResult
  }
  if ($fixerFailure -is [System.ComponentModel.Win32Exception]) {
    $fixerFrame['nativeCode'] = [int]$fixerFailure.NativeErrorCode
    if ($fixerNativeSite -ceq 'other' -and $null -ne $fixerFailure.TargetSite) {
      $fixerNativeMethod = [string]$fixerFailure.TargetSite.Name
      if ($fixerNativeMethod -ceq 'DescribeDirectoryHandle' -or $fixerNativeMethod -ceq 'DescribeEntryHandle') {
        $fixerNativeSite = 'describe-handle'
      } elseif ($fixerNativeMethod -ceq 'RenameByHandle') {
        $fixerNativeSite = 'rename-by-handle'
      }
    }
  } elseif ($fixerFailure -is [System.IO.IOException]) {
    $fixerSawIOException = $true
    $fixerMappedIoReason = switch -CaseSensitive ([string]$fixerFailure.Message) {
      'profile path contains a reparse point' { 'path-reparse'; break }
      'profile path is not a directory' { 'path-not-directory'; break }
      'profile file identity is incomplete' { 'file-identity-incomplete'; break }
      'receipt-format' { 'receipt-format'; break }
      'receipt-identity' { 'receipt-identity'; break }
      'receipt-path' { 'receipt-path'; break }
      'receipt-destination-absent' { 'receipt-destination-absent'; break }
      'receipt-original-present' { 'receipt-original-present'; break }
      default { 'none' }
    }
    if ($fixerIoReason -ceq 'none' -and $fixerMappedIoReason -cne 'none') {
      $fixerIoReason = $fixerMappedIoReason
    }
  }
  $fixerFailureFrames += [pscustomobject]$fixerFrame
  $fixerNextFailure = $fixerFailure.InnerException
  if ($null -eq $fixerNextFailure -or [object]::ReferenceEquals($fixerFailure, $fixerNextFailure)) { break }
  $fixerFailure = $fixerNextFailure
}
if ($fixerIoReason -ceq 'none' -and $fixerSawIOException) { $fixerIoReason = 'other' }
$fixerLeaseMoved = [bool]($null -ne $lease -and
  -not [string]::IsNullOrEmpty([string]$lease.QuarantinePath))
$fixerReceipt = [ordered]@{
  marker = 'FIXER_PROFILE_IDENTITY_FIXTURE_V1'
  phase = [string]$phase
  outcome = 'failure'
  leaseMoved = $fixerLeaseMoved
  nativeSite = $fixerNativeSite
  ioReason = $fixerIoReason
  sourceParentIsUsersRoot = [bool]$fixerSourceParentIsUsersRoot
  destinationParentIsUsersRoot = [bool]$fixerDestinationParentIsUsersRoot
  destinationLeafValid = [bool]$fixerDestinationLeafValid
  destinationCharCount = [int]$fixerDestinationCharCount
  exceptions = @($fixerFailureFrames)
}
[pscustomobject]$fixerReceipt | ConvertTo-Json -Compress -Depth 5
`;
const start = source.indexOf('async function runtimeAuthority(');
const end = source.indexOf('\nasync function launch(', start);
assert.ok(start >= 0 && end > start, 'the production packaged runtime gate is present');
const root = 'C:\\Windows';
const archive = 'D:\\build\\resources\\app.asar';
const objects = ['ntdll.dll', 'kernel32.dll', 'kernelbase.dll'].map(name => `${root}\\System32\\${name}`);
const originalEnvironment = {
  SystemRoot: root,
  WINDIR: root,
  PATH: `${root}\\System32`,
  PROCESSOR_ARCHITEW6432: 'AMD64',
  ComSpec: `${root}\\System32\\cmd.exe`,
  FIXER_UNRELATED: 'preserve-me'
};
let checks = 0;

async function run(options = {}) {
  const records = [];
  const runtimeEnvironment = { ...originalEnvironment };
  const expectedForgedEnvironment = options.fakeRoot ? {
    SystemRoot: options.fakeRoot,
    WINDIR: options.fakeRoot,
    PATH: '',
    PROCESSOR_ARCHITEW6432: 'FORGED',
    ComSpec: path.win32.join(options.fakeRoot, 'System32', 'cmd.exe')
  } : null;
  let reports = 0;
  const report = { excludeEnv: false, excludeNetwork: false, getReport() {
    reports++;
    assert.equal(this.excludeEnv, true);
    assert.equal(this.excludeNetwork, true);
    if (expectedForgedEnvironment) {
      assert.deepEqual(runtimeEnvironment, { ...originalEnvironment, ...expectedForgedEnvironment });
    }
    if (options.reportThrows) throw new Error('PRIVATE_REPORT_ERROR');
    return { sharedObjects: options.objects || objects, environmentVariables: { PRIVATE: 'PRIVATE_REPORT_CONTENT' } };
  } };
  const tools = {
    ...windowsTools,
    resolveSystemRoot: () => options.cachedRoot || root,
    resolveTool: name => windowsTools.resolveTool(name, { getReport: () => ({ sharedObjects: objects }), arch: 'x64' })
  };
  let commands = 0;
  const runtime = {
    versions: { electron: options.electron || '44.2.0', node: '22.0.0' }, arch: 'x64',
    env: runtimeEnvironment,
    report: options.noReport ? undefined : report,
    getBuiltinModule: options.noBuiltin ? undefined : name => {
      if (name === 'path') return path.win32;
      if (name === 'module') return { createRequire: file => {
        assert.equal(file, path.win32.join(options.archive || archive, 'package.json'));
        return name => {
          if (name === './src/main/windows-tools.js') return tools;
          if (name === './src/main/config.js') return {
            FEEDBACK_PROXY_URL: options.supportEndpoint || 'https://support.example.test/v1/feedback',
            FEEDBACK_CONFIG_REVISION: options.supportConfigRevision || 'a'.repeat(64),
            FEEDBACK_CONFIG_SOURCE: options.supportConfigSource || 'bundled',
            FEEDBACK_CONFIG_INTEGRITY: options.supportConfigIntegrity !== false
          };
          if (name === './src/main/support-client.js') return {
            endpointUrl: value => {
              try { return /^https:\/\//.test(value) ? new URL(value) : null; } catch (_) { return null; }
            }
          };
          throw new Error('unexpected packaged module');
        };
      } };
      if (name === 'child_process') return { spawnSync: (exe, args, spawnOptions) => {
        commands++;
        assert.equal(exe, path.win32.join(path.win32.parse(root).root, 'Program Files', 'PowerShell', '7', 'pwsh.exe'));
        assert.deepEqual(Array.from(args), NATIVE_PS_STDIN_ARGS);
        assert.equal(spawnOptions.timeout, 40000);
        assert.ok(spawnOptions.input.toString().includes("$fixerTestWhoami = Resolve-FixerTool 'whoami.exe'"));
        assert.ok(spawnOptions.input.toString().includes('& $fixerTestWhoami'));
        assert.ok(!spawnOptions.input.toString().includes("Resolve-FixerTool 'cmd.exe'"));
        assert.ok(spawnOptions.input.toString().endsWith('$r | ConvertTo-Json -Compress'));
        if (options.fakeRoot) {
          assert.deepEqual(runtime.env, { ...originalEnvironment, ...expectedForgedEnvironment });
          assert.deepEqual(JSON.parse(spawnOptions.env.FIXER_TEST_FORGED_ENV), expectedForgedEnvironment);
          for (const [key, value] of Object.entries(originalEnvironment)) assert.equal(spawnOptions.env[key], value);
          assert.ok(spawnOptions.input.toString().includes('$env:ComSpec = [string]$fixerTestEnvironment.ComSpec'));
          assert.ok(spawnOptions.input.toString().includes('$env:ComSpec -eq [string]$fixerTestEnvironment.ComSpec'));
        }
        const reply = { systemDir: `${root}\\System32`, marker: 'FIXER_TRUSTED_RUNTIME',
          ...(options.fakeRoot ? { forgedEnvironment: true, nativePathTrusted: true } : {}) };
        return { status: options.exitCode ?? 0, stdout: options.stdout || JSON.stringify(reply),
          ...(options.spawnError ? { error: new Error('PRIVATE_PROCESS_ERROR') } : {}) };
      } };
      throw new Error('unexpected builtin');
    }
  };
  const acceptanceIdentity = {
    runtimeConfigObserved: false,
    effectiveSupportEndpoint: '',
    supportConfigRevision: '',
    supportConfigSource: '',
    supportConfigIntegrity: false,
    runtimeConfigConsistent: false
  };
  const context = {
    process: runtime, Buffer, path: path.win32, EXE: 'D:\\build\\1132 Fixer.exe',
    require: name => { assert.equal(name, 'electron/package.json'); return { version: '44.2.0' }; },
    supportClient: { endpointUrl: value => {
      try { return /^https:\/\//.test(value) ? new URL(value) : null; } catch (_) { return null; }
    } },
    normalizeSha256: value => /^[a-f0-9]{64}$/.test(String(value || '').toLowerCase())
      ? String(value).toLowerCase() : '',
    report: { acceptanceIdentity },
    EXPECTED_SUPPORT_ENDPOINT: '',
    EXPECTED_CONFIG_REVISION: '',
    passed: (id, detail, extra) => records.push({ id, status: 'passed', detail, ...extra }),
    failed: (id, detail, extra) => records.push({ id, status: 'failed', detail, ...extra })
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end) + '\nthis.gate = runtimeAuthority;', context);
  const app = {
    evaluate: callback => callback({ app: { isPackaged: options.packaged !== false, getAppPath: () => options.archive || archive } }, options.fakeRoot || null)
  };
  const ok = await context.gate(app, 'fixture', options.fakeRoot);
  assert.equal(records.length, 2, 'each gate produces support identity and OS authority results');
  assert.equal(report.excludeEnv, false);
  assert.equal(report.excludeNetwork, false);
  assert.deepEqual(runtime.env, originalEnvironment, 'the packaged main environment is restored exactly');
  assert.ok(!JSON.stringify(records).includes('PRIVATE_'), 'report and process errors cannot reach runtime evidence');
  return { ok, records, commands, reports, acceptanceIdentity };
}

(async () => {
  const acceptanceContract = {};
  vm.createContext(acceptanceContract);
  vm.runInContext([
    productionFunction('normalizeHead'),
    productionFunction('normalizeSha256'),
    productionFunction('normalizeArtifactKind'),
    productionFunction('inferPackageKind'),
    productionFunction('nativeReleaseEligibility'),
    productionFunction('rawLaunchSucceeded'),
    productionFunction('fixJourneySucceeded'),
    productionFunction('acceptanceExitCode'),
    productionFunction('selectFixLaunchTrace'),
    'this.nativeReleaseEligibility = nativeReleaseEligibility;',
    'this.rawLaunchSucceeded = rawLaunchSucceeded;',
    'this.fixJourneySucceeded = fixJourneySucceeded;',
    'this.acceptanceExitCode = acceptanceExitCode;',
    'this.selectFixLaunchTrace = selectFixLaunchTrace;'
  ].join('\n'), acceptanceContract);
  const launchDiagnosticContract = {};
  vm.createContext(launchDiagnosticContract);
  vm.runInContext([
    mainProductionFunction('normalizeLaunchExceptionClass'),
    mainProductionFunction('normalizeLaunchInteger'),
    mainProductionFunction('parseLaunchPhaseMarkers'),
    mainProductionFunction('formatLaunchDiagnostics'),
    'this.formatLaunchDiagnostics = formatLaunchDiagnostics;'
  ].join('\n'), launchDiagnosticContract);
  assert.equal(acceptanceContract.fixJourneySucceeded('success'), true);
  for (const state of ['error', 'notice', 'cancelled']) {
    assert.equal(acceptanceContract.fixJourneySucceeded(state), false, `${state} cannot satisfy the Fix now success assertion`);
  }
  checks++;
  assert.equal(acceptanceContract.acceptanceExitCode([{ status: 'not-run', mandatory: true }]), 1,
    'a mandatory not-run case makes packaged acceptance nonzero');
  assert.equal(acceptanceContract.acceptanceExitCode([{ status: 'not-run' }]), 0,
    'an explicitly optional not-run case stays report-only');
  assert.equal(acceptanceContract.acceptanceExitCode([{ status: 'failed' }]), 1,
    'a failed case makes packaged acceptance nonzero');
  assert.equal(acceptanceContract.acceptanceExitCode([{ status: 'passed' }]), 0,
    'a successful diagnostic execution can stay green without claiming release acceptance');
  checks++;

  const identityHead = '1'.repeat(40);
  const identitySha = '2'.repeat(64);
  const packageSha = '6'.repeat(64);
  const identityRevision = '3'.repeat(64);
  const identityEndpoint = 'https://support.example.test/v1/feedback';
  const operatorAttestation = {
    present: true, valid: true, schemaVersion: 2, packageKind: 'portable',
    packageFileName: '1132-Fixer-Portable-6.4.1.exe', artifactHead: identityHead,
    packageSha256: packageSha, runtimeExecutableSha256: identitySha,
    packageToRuntimeOperation: 'extract', packageToRuntimeReceiptSha256: '7'.repeat(64),
    runtimeLaunchObserved: true, unmodifiedRequireAdministrator: true,
    supportConfigRevision: identityRevision, uacEnabled: true,
    uacAcceptObserved: true, uacCancelObserved: true,
    disposableWindowsBoundary: true
  };
  const validNativeFacts = {
    testCopy: false, skipFix: false, platform: 'win32', enableLUA: 1,
    declaredArtifactKind: '', packageKind: 'portable', packageFileName: '1132-Fixer-Portable-6.4.1.exe',
    packagePresent: true, packageSha256: packageSha, packageToRuntimeVerified: true,
    runtimeManifestExecutionLevel: 'requireAdministrator',
    artifactHead: identityHead, expectedHead: identityHead,
    shippedExeSha256: identitySha, drivenExeSha256: identitySha,
    expectedExeSha256: identitySha, effectiveSupportEndpoint: identityEndpoint,
    expectedSupportEndpoint: identityEndpoint, supportConfigRevision: identityRevision,
    expectedSupportConfigRevision: identityRevision, supportConfigSource: 'bundled',
    supportConfigIntegrity: true, runtimeConfigConsistent: true, operatorAttestation
  };
  const passedCases = [{ id: 'required', status: 'passed' }];
  assert.deepEqual(Array.from(acceptanceContract.nativeReleaseEligibility(validNativeFacts, passedCases).reasons), [],
    'a fully bound native final-artifact result remains distinguishable and eligible');
  for (const [name, facts, cases, reasons] of [
    ['test-copy', { ...validNativeFacts, testCopy: true }, passedCases, ['test-copy']],
    ['skip-fix', { ...validNativeFacts, skipFix: true }, passedCases, ['skip-fix']],
    ['both diagnostic flags', { ...validNativeFacts, testCopy: true, skipFix: true }, passedCases, ['test-copy', 'skip-fix']],
    ['failed mandatory case', validNativeFacts, [{ id: 'required', status: 'failed', mandatory: true }], ['acceptance-case-failed']],
    ['mandatory not-run', validNativeFacts, [{ id: 'required', status: 'not-run', mandatory: true }], ['mandatory-case-not-run']],
    ['disabled UAC', { ...validNativeFacts, enableLUA: 0 }, passedCases, ['uac-not-enabled']],
    ['caller kind only', { ...validNativeFacts, declaredArtifactKind: 'portable', packageKind: '', packagePresent: false, packageSha256: '', packageToRuntimeVerified: false }, passedCases, ['package-kind-unverified', 'package-hash-missing', 'package-runtime-unbound']],
    ['caller kind mismatch', { ...validNativeFacts, declaredArtifactKind: 'setup' }, passedCases, ['caller-artifact-kind-mismatch']],
    ['wrong package hash', { ...validNativeFacts, packageSha256: '4'.repeat(64) }, passedCases, ['operator-attestation-identity-mismatch']],
    ['missing package-to-runtime receipt', { ...validNativeFacts, packageToRuntimeVerified: false }, passedCases, ['package-runtime-unbound']],
    ['runtime manifest changed', { ...validNativeFacts, runtimeManifestExecutionLevel: 'asInvoker' }, passedCases, ['runtime-manifest-not-require-admin']],
    ['wrong binary hash', { ...validNativeFacts, shippedExeSha256: '4'.repeat(64) }, passedCases, ['binary-hash-mismatch', 'operator-attestation-identity-mismatch']],
    ['mixed head', { ...validNativeFacts, artifactHead: '5'.repeat(40) }, passedCases, ['mixed-head', 'operator-attestation-identity-mismatch']],
    ['missing operator attestation', { ...validNativeFacts, operatorAttestation: { present: false, valid: false } }, passedCases, ['operator-attestation-missing']]
  ]) {
    const result = acceptanceContract.nativeReleaseEligibility(facts, cases);
    assert.equal(result.eligible, false, `${name} cannot be release eligible`);
    for (const reason of reasons) assert.ok(result.reasons.includes(reason), `${name} records ${reason}`);
  }
  checks++;
  assert.equal(acceptanceContract.rawLaunchSucceeded({ timedOut: true, terminationProved: true }, false), true,
    'a bounded raw launch with proved tree termination remains acceptable');
  for (const [name, receipt, fatal] of [
    ['early exit', { timedOut: false, terminationProved: true }, false],
    ['unproved termination', { timedOut: true, terminationProved: false }, false],
    ['fatal output', { timedOut: true, terminationProved: true }, true]
  ]) assert.equal(acceptanceContract.rawLaunchSucceeded(receipt, fatal), false, `${name} cannot pass raw launch`);
  checks++;

  const rawProbeHarness = ({ closeFails = false, holdClose = false } = {}) => {
    const child = new EventEmitter();
    child.pid = 1132;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    const app = new EventEmitter();
    app.process = () => child;
    let closeCalls = 0;
    let releaseDelay;
    let markDelayReady;
    const delayReady = new Promise(resolve => { markDelayReady = resolve; });
    let releaseClose;
    const closeGate = holdClose ? new Promise(resolve => { releaseClose = resolve; }) : null;
    app.close = async () => {
      closeCalls++;
      if (closeFails) throw new Error('fixture-close-failure');
      if (closeGate) await closeGate;
      app.emit('close');
    };
    const launcher = { launch: async () => app };
    let delayCalls = 0;
    const delayWaiters = [];
    const delay = () => new Promise(resolve => {
      releaseDelay = resolve;
      delayCalls++;
      markDelayReady();
      for (const waiter of delayWaiters.splice(0)) waiter();
    });
    const waitForDelayCall = count => delayCalls >= count ? Promise.resolve()
      : new Promise(resolve => delayWaiters.push(() => resolve(waitForDelayCall(count))));
    const custody = new Set();
    const context = { custody };
    vm.createContext(context);
    // The deadline comes from the production declaration, never a test copy.
    const deadlineDeclaration = source.match(/^const RAW_CLOSE_DEADLINE_MS = \d+;$/m);
    assert.ok(deadlineDeclaration, 'the production raw-launch close deadline is declared once');
    vm.runInContext(`const unresolvedRawLaunchCustody = this.custody;\n${deadlineDeclaration[0]}\n${productionFunction('rawLaunchProbe')}\nthis.rawLaunchProbe = rawLaunchProbe;`, context);
    return {
      child, app, custody,
      run: () => context.rawLaunchProbe('fixture.exe', launcher, delay),
      waitForDelay: () => delayReady,
      waitForDelayCall,
      releaseDelay: () => releaseDelay(),
      releaseClose: () => releaseClose && releaseClose(),
      closeCalls: () => closeCalls
    };
  };
  {
    const h = rawProbeHarness();
    const pending = h.run();
    await h.waitForDelay();
    h.child.emit('exit', 0);
    h.child.pid = 9911; // Simulated PID reuse is inert.
    h.releaseDelay();
    const result = await pending;
    assert.equal(result.why, 'exited 0');
    assert.equal(result.timedOut, false);
    assert.equal(h.closeCalls(), 1);
    assert.equal(h.custody.size, 0, 'exit-before-close and PID reuse release only the managed adapter');
  }
  {
    const h = rawProbeHarness({ holdClose: true });
    const pending = h.run();
    await h.waitForDelay();
    h.child.emit('exit', 0);
    h.releaseDelay();
    let settled = false;
    pending.then(() => { settled = true; });
    await Promise.resolve();
    assert.equal(settled, false, 'a benign surviving descendant stays under adapter custody until close completes');
    h.releaseClose();
    const result = await pending;
    assert.equal(result.terminationProved, true);
    assert.equal(h.custody.size, 0);
  }
  {
    const h = rawProbeHarness({ closeFails: true });
    const pending = h.run();
    await h.waitForDelay();
    h.releaseDelay();
    const result = await pending;
    assert.equal(result.terminationProved, false);
    assert.equal(h.custody.has(h.app), true, 'unresolved adapter custody is retained');
  }
  {
    // An app that never finishes closing: the bounded close ends the probe
    // with unproved termination instead of holding the driver forever.
    const h = rawProbeHarness({ holdClose: true });
    const pending = h.run();
    await h.waitForDelay();
    h.releaseDelay();
    await h.waitForDelayCall(2); // the probe has armed its close deadline
    h.releaseDelay(); // the close deadline elapses; close() is still pending
    const result = await pending;
    assert.equal(result.why, 'managed-close-deadline');
    assert.equal(result.terminationProved, false);
    assert.equal(h.custody.has(h.app), true, 'a close past its deadline keeps adapter custody');
  }
  const rawProbeSource = productionFunction('rawLaunchProbe');
  const unresolvedStart = source.indexOf('if (!raw.terminationProved) {');
  const unresolvedBlock = source.slice(unresolvedStart, source.indexOf('\n  }\n', unresolvedStart));
  assert.ok(!rawProbeSource.includes('taskkill') && !rawProbeSource.includes('child.kill') &&
    rawProbeSource.includes('delay(RAW_CLOSE_DEADLINE_MS)') &&
    unresolvedStart >= 0 && unresolvedBlock.includes("failed('raw-launch-custody'") &&
    unresolvedBlock.includes('finish(); return;') &&
    unresolvedStart < source.indexOf("const main = await runLanding(1, 'scale100');") &&
    !source.includes('await new Promise(() => {})'),
  'raw launch never targets a bare PID; unresolved custody starts no further launch and ends with a failed report');
  checks++;

  const secondHarness = () => {
    const child = new EventEmitter();
    child.pid = 1132;
    let deadline;
    let spawnCalls = 0;
    let killCalls = 0;
    let pageCalls = 0;
    let finishCalls = 0;
    const records = [];
    child.kill = () => { killCalls++; };
    const fakeChildProcess = Object.freeze({
      spawn: (exe, args, options) => {
        spawnCalls++;
        assert.equal(exe, 'fixture.exe');
        assert.deepEqual(Array.from(args), []);
        assert.equal(options.windowsHide, true);
        assert.equal(options.stdio, 'ignore');
        return child;
      }
    });
    const context = {
      require: name => {
        assert.equal(name, 'child_process');
        return fakeChildProcess;
      },
      setTimeout: callback => { deadline = callback; return 1; },
      clearTimeout: () => {},
      failed: (id, detail) => records.push({ id, status: 'failed', detail }),
      passed: (id, detail) => records.push({ id, status: 'passed', detail }),
      finish: () => { finishCalls++; },
      console: { error: () => {} }
    };
    vm.createContext(context);
    vm.runInContext([
      "const { spawn } = require('child_process');",
      "const EXE = 'fixture.exe';",
      'const unresolvedSecondInstanceCustody = new Set();',
      productionFunction('observeSecondInstance'),
      productionFunction('runSecondInstance'),
      'this.runSecondInstance = runSecondInstance;',
      'this.custody = unresolvedSecondInstanceCustody;'
    ].join('\n'), context);
    const page = { evaluate: async () => { pageCalls++; return 'visible'; } };
    return {
      child, context, records,
      run: () => context.runSecondInstance(page),
      fireDeadline: () => deadline(),
      finishCalls: () => finishCalls,
      killCalls: () => killCalls,
      spawnCalls: () => spawnCalls,
      pageCalls: () => pageCalls
    };
  };
  {
    const h = secondHarness();
    const pending = h.run();
    h.child.emit('exit', 0);
    h.child.pid = 9911; // Simulated reuse cannot affect the retained callback.
    h.fireDeadline();
    await pending;
    assert.equal(h.spawnCalls(), 1, 'the production default spawn binding is invoked once');
    assert.equal(h.killCalls(), 0, 'a queued deadline never kills a reused PID after exit');
    assert.equal(h.context.custody.size, 0);
    assert.equal(h.pageCalls(), 1);
    assert.equal(h.records.some(record => record.id === 'single-instance.second-launch-exits' &&
      record.status === 'passed'), true);
  }
  {
    const h = secondHarness();
    const pending = h.run();
    h.fireDeadline();
    await pending;
    assert.equal(h.finishCalls(), 1, 'the real caller ends the run with a report after unresolved timeout custody');
    assert.equal(h.spawnCalls(), 1);
    assert.equal(h.killCalls(), 0, 'an unresolved second instance is retained without a bare-PID kill');
    assert.equal(h.context.custody.has(h.child), true);
    assert.equal(h.pageCalls(), 0, 'caller cannot continue to the first-window probe');
    assert.equal(h.records.some(record => record.id === 'single-instance.second-launch-exits' &&
      record.status === 'failed'), true);
    h.context.custody.delete(h.child);
  }
  const secondSource = productionFunction('runSecondInstance');
  assert.ok(source.includes("const { spawn } = require('child_process');") &&
    secondSource.includes('observeSecondInstance(EXE)') &&
    !secondSource.includes('child.kill') &&
    source.includes('second-instance custody is unresolved; no further launches; the run ends as failed') &&
    /second-instance custody is unresolved[^\n]*\n\s*finish\(\); return;/.test(secondSource),
  'default spawn binding and real caller keep unresolved custody without a PID kill and end with a failed report');
  checks++;
  assert.ok(source.includes("'fix.completes-successfully'") && source.includes('fixJourneySucceeded(done.state)'),
    'the terminal Fix now result uses the strict success predicate');
  assert.ok(/notRun\('fix\.journey',[\s\S]*?mandatory:\s*true/.test(source),
    'an unavailable mandatory Fix now journey is blocking');
  checks++;

  const detailsRecords = [];
  const detailsContext = {
    notRun: (id, detail, extra) => detailsRecords.push({ id, status: 'not-run', detail, ...(extra || {}) })
  };
  vm.createContext(detailsContext);
  vm.runInContext([
    productionFunction('runDetailsRoundTrip'),
    'this.runDetailsRoundTrip = runDetailsRoundTrip;'
  ].join('\n'), detailsContext);
  await detailsContext.runDetailsRoundTrip({ evaluate: async () => false }, 'required-ready', 'ready');
  assert.deepEqual(detailsRecords, [{
    id: 'required-ready.details-round-trip',
    status: 'not-run',
    detail: 'View details is not offered on "ready"',
    mandatory: true
  }], 'the real missing View details branch records a mandatory not-run');
  assert.equal(acceptanceContract.acceptanceExitCode(detailsRecords, true), 1,
    'the real missing View details branch makes acceptance nonzero');
  checks++;

  const skipRecords = [];
  const skipEvaluations = [
    undefined,
    { role: 'dialog', labelledBy: 'fixConfirmTitle', body: 'personal files will not be changed', inside: true, focused: 'fixConfirmContinue' },
    { hidden: true, focused: 'fixBtn' }
  ];
  const skipPage = {
    clicks: [],
    evaluate: async () => skipEvaluations.shift(),
    keyboard: { press: async () => {} },
    waitForSelector: async () => ({}),
    click: async selector => { skipPage.clicks.push(selector); }
  };
  const skipContext = {
    SKIP_FIX: true,
    stateOf: async () => 'ready',
    sleep: async () => {},
    shot: async () => 'diagnostic.png',
    passed: (id, detail, extra) => skipRecords.push({ id, status: 'passed', detail, ...(extra || {}) }),
    failed: (id, detail, extra) => skipRecords.push({ id, status: 'failed', detail, ...(extra || {}) }),
    notRun: (id, detail, extra) => skipRecords.push({ id, status: 'not-run', detail, ...(extra || {}) })
  };
  vm.createContext(skipContext);
  vm.runInContext([
    productionFunction('runFixJourney'),
    'this.runFixJourney = runFixJourney;'
  ].join('\n'), skipContext);
  await skipContext.runFixJourney(skipPage);
  const skippedFix = skipRecords.find(row => row.id === 'fix.run');
  assert.equal(skippedFix.status, 'not-run');
  assert.equal(skippedFix.mandatory, true);
  assert.equal(skippedFix.acceptanceResult, 'non-acceptance');
  assert.equal(skipPage.clicks.length, 0, 'diagnostic mode never enters the destructive continuation branch');
  assert.equal(acceptanceContract.acceptanceExitCode(skipRecords), 1,
    'the real --skip-fix branch cannot be consumed as green acceptance');
  checks++;

  const secretMarker = 'DO-NOT-RECORD-SECRET-1132';
  const credentialRaw = 'FIXER_LAUNCH_PHASE_V1 phase=credential outcome=failure ' +
    'exceptionClass=System.Management.Automation.MethodInvocationException hresult=-2146233087 nativeCode=1326';
  const credentialDiagnostics = Array.from(launchDiagnosticContract.formatLaunchDiagnostics({
    code: 1, stdout: credentialRaw + '\n', timedOut: false
  }));
  assert.deepEqual(credentialDiagnostics, [
    'Launch diagnostic: phase=credential outcome=failure exceptionClass=System.Management.Automation.MethodInvocationException ' +
      'hresult=-2146233087 nativeCode=1326 exitCode=1 timeout=false markerPresent=true'
  ], 'forced credential-construction failure preserves only its allowlisted class and numeric codes');
  const preLaunchDiagnostics = Array.from(launchDiagnosticContract.formatLaunchDiagnostics({
    code: -1, stdout: '', timedOut: false,
    exceptionClass: 'System.ComponentModel.Win32Exception', nativeCode: 5
  }));
  assert.deepEqual(preLaunchDiagnostics, [
    'Launch diagnostic: phase=pre_launch outcome=failure exceptionClass=System.ComponentModel.Win32Exception ' +
      'hresult=none nativeCode=5 exitCode=-1 timeout=false markerPresent=false'
  ], 'forced pre-launch failure is explicit even when PowerShell emitted no marker');
  const malformedDiagnostics = Array.from(launchDiagnosticContract.formatLaunchDiagnostics({
    code: 1, timedOut: false,
    stdout: credentialRaw + ` exceptionMessage=${secretMarker}\n`
  }));
  assert.ok(!JSON.stringify(malformedDiagnostics).includes(secretMarker) &&
    malformedDiagnostics[0].includes('phase=pre_launch') && malformedDiagnostics[0].includes('markerPresent=false'),
  'a marker with any extra field is rejected without copying the field value');
  checks++;

  const launchTrace = acceptanceContract.selectFixLaunchTrace([
    { line: credentialDiagnostics[0], kind: 'err' },
    { line: preLaunchDiagnostics[0], kind: 'err' },
    { line: `Launch diagnostic: phase=credential outcome=failure exceptionClass=Error hresult=none nativeCode=none exitCode=1 timeout=false markerPresent=true message=${secretMarker}`, kind: 'err' },
    { line: `PowerShell launcher reported: Launch failed: ${secretMarker}`, kind: 'err' },
    { line: `raw stdout ${secretMarker}`, kind: 'out' },
    { line: "[5/8] Launching Zoom as 'user1'...", kind: 'header' }
  ]);
  assert.deepEqual(Array.from(launchTrace), [credentialDiagnostics[0], preLaunchDiagnostics[0]],
    'diagnostic receipt keeps only exact allowlisted launch markers');
  const allowedFields = ['phase', 'outcome', 'exceptionClass', 'hresult', 'nativeCode', 'exitCode', 'timeout', 'markerPresent'];
  for (const line of launchTrace) {
    const keys = line.slice('Launch diagnostic: '.length).split(' ').map(field => field.split('=')[0]);
    assert.deepEqual(Array.from(keys), allowedFields, 'receipt marker has exactly the approved fields');
  }
  assert.ok(!JSON.stringify(launchTrace).includes(secretMarker) &&
    !JSON.stringify(launchTrace).includes('username') && !JSON.stringify(launchTrace).includes('stdout'),
  'secret, account and raw-stream fields are excluded');
  assert.equal(acceptanceContract.acceptanceExitCode([{ status: 'failed', launchTrace }], true), 1,
    'capturing safe diagnostics never turns an error into success');
  checks++;

  const launchScriptStart = mainSource.indexOf('const launchPs = `');
  const launchScriptEnd = mainSource.indexOf('\n  `;', launchScriptStart);
  const launchScript = mainSource.slice(launchScriptStart, launchScriptEnd);
  const secureStringCtor = launchScript.indexOf('$pw = [System.Security.SecureString]::new()');
  const appendCharacter = launchScript.indexOf('$pw.AppendChar($fixerPasswordChar)');
  const clearCharacters = launchScript.indexOf('[Array]::Clear($fixerPasswordChars, 0, $fixerPasswordChars.Length)');
  const makeReadOnly = launchScript.indexOf('$pw.MakeReadOnly()');
  const localUser = launchScript.indexOf("$fixerLocalUser = [System.Environment]::MachineName + '\\\\${FIX_USER}'");
  const credentialCtor = launchScript.indexOf('$cred = [System.Management.Automation.PSCredential]::new($fixerLocalUser, $pw)');
  const credentialSuccess = launchScript.indexOf('phase=credential outcome=success');
  const startProcessPhase = launchScript.indexOf("$fixerLaunchPhase = 'start_process'");
  const startProcess = launchScript.indexOf('Start-Process -FilePath');
  assert.ok(launchScriptStart >= 0 && launchScriptEnd > launchScriptStart &&
    launchScript.indexOf('try {') < secureStringCtor &&
    secureStringCtor < appendCharacter && appendCharacter < clearCharacters &&
    clearCharacters < makeReadOnly && makeReadOnly < localUser && localUser < credentialCtor &&
    credentialCtor < credentialSuccess && credentialSuccess < startProcessPhase &&
    startProcessPhase < startProcess && launchScript.includes('-Credential $cred -EA Stop') &&
    !launchScript.includes('ConvertTo-SecureString') && !launchScript.includes('New-Object') &&
    launchScript.includes("$ErrorActionPreference = 'Stop'") &&
    launchScript.includes("$fixerFailurePhase = 'pre_launch'") &&
    launchScript.includes("$fixerFailurePhase = [string]$fixerLaunchPhase") &&
    !launchScript.includes('Exception.Message') && !launchScript.includes('StackTrace'),
  'typed read-only credential construction reaches Start-Process and failures stay in the closed phase marker');
  assert.ok(mainSource.includes('const launchDiagnostics = formatLaunchDiagnostics(launch);') &&
    source.includes("const launchLine = /^Launch diagnostic: phase=") &&
    source.includes('window.__fixerAcceptanceFixLog.length < 32'),
  'main and the bounded receipt capture use the closed launch-diagnostic path');
  checks++;

  const accountIdentitySource = mainProductionFunction('readLocalAccountIdentity');
  const resolveSidSource = mainProductionFunction('resolveSID');
  async function resolveSid(payload, staleSid = '') {
    const context = {
      runPSCapture: async script => {
        context.script = script;
        return { code: 0, timedOut: false, stdout: JSON.stringify(payload) };
      }
    };
    vm.createContext(context);
    vm.runInContext(accountIdentitySource + '\n' + resolveSidSource +
      '\nthis.resolveSID = resolveSID;', context);
    return { sid: await context.resolveSID('user1', staleSid), script: context.script };
  }
  async function readAccountIdentity(payload, overrides = {}) {
    const context = {
      runPSCapture: async () => ({
        code: 0,
        timedOut: false,
        stdout: JSON.stringify(payload),
        ...overrides
      })
    };
    vm.createContext(context);
    vm.runInContext(accountIdentitySource +
      '\nthis.readLocalAccountIdentity = readLocalAccountIdentity;', context);
    return context.readLocalAccountIdentity('user1');
  }
  const oldSid = 'S-1-5-21-100-200-300-1000';
  const newSid = 'S-1-5-21-100-200-300-1001';
  const exactAccount = { name: 'user1', domain: 'LOCALPC', localAccount: true, sid: newSid };
  const domainAccount = { name: 'user1', domain: 'CONTOSO', localAccount: false, sid: 'S-1-5-21-9-8-7-1001' };
  const exact = await resolveSid({ machine: 'LOCALPC', accounts: [domainAccount, exactAccount] });
  assert.equal(exact.sid, newSid, 'exact local-machine SID wins over a domain account with the same name');
  assert.equal((await resolveSid({ machine: 'LOCALPC', accounts: [domainAccount] })).sid, '',
    'domain same-name account is never accepted as the local helper');
  assert.equal((await resolveSid({ machine: 'LOCALPC', accounts: [] })).sid, '',
    'missing local helper SID fails closed');
  assert.equal((await resolveSid({ machine: 'LOCALPC', accounts: [exactAccount, { ...exactAccount }] })).sid, '',
    'ambiguous local helper SID fails closed');
  assert.equal((await resolveSid({ machine: 'LOCALPC', accounts: [{ ...exactAccount, sid: oldSid }] }, oldSid)).sid, '',
    'stale SID from the deleted account generation fails closed');
  const absentIdentity = await readAccountIdentity({ machine: 'LOCALPC', accounts: [domainAccount] });
  const invalidIdentity = await readAccountIdentity({
    machine: 'LOCALPC', accounts: [{ ...exactAccount, sid: 'malformed' }]
  });
  const uncertainIdentity = await readAccountIdentity({ machine: 'LOCALPC', accounts: [] }, { code: 1 });
  const timeoutIdentity = await readAccountIdentity({ machine: 'LOCALPC', accounts: [exactAccount] },
    { timedOut: true, elapsedMs: 40000, startMs: 500 });
  assert.ok(!timeoutIdentity.verified && timeoutIdentity.reason === 'timeout' &&
    timeoutIdentity.elapsedMs === 40000 && timeoutIdentity.startMs === 500,
    'late output cannot authorize repair and the timeout is attributable');
  assert.equal(uncertainIdentity.reason, 'query_failed');
  for (const accounts of [null, {}, [{ ...exactAccount, domain: 'OTHER' }]]) {
    assert.equal((await readAccountIdentity({ machine: 'LOCALPC', accounts })).verified, false,
      'an invalid inventory cannot prove local absence');
  }
  assert.equal((await readAccountIdentity({ machine: 'LOCALPC', accounts: [] })).verified, true);
  assert.ok(absentIdentity.verified && !absentIdentity.exists && !absentIdentity.sid &&
    !invalidIdentity.verified && !invalidIdentity.exists &&
    !uncertainIdentity.verified && !uncertainIdentity.exists,
  'post-delete identity distinguishes proved absence from malformed or failed inventory');
  assert.ok(exact.script.includes('Get-CimInstance Win32_UserAccount') &&
    exact.script.includes('LocalAccount=TRUE AND Name=') &&
    exact.script.includes('-OperationTimeoutSec 20') &&
    exact.script.includes('[System.Environment]::MachineName'),
  'SID receipt comes from the local account inventory and machine identity');
  const exactDeleteContext = {};
  vm.createContext(exactDeleteContext);
  vm.runInContext([
    mainProductionFunction('exactSidLocalUserDeleteScript'),
    mainProductionFunction('exactSidLocalUserDeleteProved'),
    mainProductionFunction('exactSidLocalUserDisableScript'),
    mainProductionFunction('exactSidLocalUserDisableProved'),
    mainProductionFunction('exactSidFinalDrainScript'),
    'this.exactSidLocalUserDeleteScript = exactSidLocalUserDeleteScript;',
    'this.exactSidLocalUserDeleteProved = exactSidLocalUserDeleteProved;',
    'this.exactSidLocalUserDisableScript = exactSidLocalUserDisableScript;',
    'this.exactSidLocalUserDisableProved = exactSidLocalUserDisableProved;',
    'this.exactSidFinalDrainScript = exactSidFinalDrainScript;'
  ].join('\n'), Object.assign(exactDeleteContext, {
    PS_EXACT_SID_LOCAL_USER_DISABLE_HELPER: exactSidDisableHelper,
    PS_NON_USER_PROCESS_GUARD: nonUserProcessGuard
  }));
  const exactDeleteScript = exactDeleteContext.exactSidLocalUserDeleteScript(oldSid, 'user1');
  const exactDeleteReceipt = JSON.stringify({
    marker: 'FIXER_LOCAL_USER_DELETE_V1', pre: 'exact', deletion: 'success',
    expectedSidPost: 'absent', namePost: 'absent'
  });
  assert.ok(exactDeleteScript.includes("Join-Path $PSHOME 'Modules\\Microsoft.PowerShell.LocalAccounts'") &&
    exactDeleteScript.includes('Import-Module -Name $trustedManifest -Force -PassThru') &&
    exactDeleteScript.includes("$removeLocalUser = $exactModules[0].ExportedCommands['Remove-LocalUser']") &&
    exactDeleteScript.includes('& $removeLocalUser -SID $expectedSid') &&
    !exactDeleteScript.includes('Remove-LocalUser -Name') &&
    !exactDeleteScript.includes('net user') &&
    exactDeleteContext.exactSidLocalUserDeleteProved({ code: 0, timedOut: false, stdout: exactDeleteReceipt }) &&
    !exactDeleteContext.exactSidLocalUserDeleteProved({ code: 0, timedOut: false, stdout: exactDeleteReceipt + '\nnoise' }) &&
    !exactDeleteContext.exactSidLocalUserDeleteProved({ code: 1, timedOut: false, stdout: exactDeleteReceipt }),
  'local-account deletion requires one strict exact-SID success receipt and has no name mutation fallback');
  const exactDisableScript = exactDeleteContext.exactSidLocalUserDisableScript(oldSid, 'user1');
  const exactDisableReceipt = JSON.stringify({
    marker: 'FIXER_LOCAL_USER_DISABLE_V1', pre: 'exact', disable: 'success',
    expectedSidPost: 'disabled', namePost: 'expected'
  });
  assert.ok(exactDisableScript.includes("Join-Path $PSHOME 'Modules\\Microsoft.PowerShell.LocalAccounts'") &&
    exactDisableScript.includes("$disableLocalUser = $exactModules[0].ExportedCommands['Disable-LocalUser']") &&
    exactDisableScript.includes('& $disableLocalUser -SID $expectedSidObject') &&
    !exactDisableScript.includes('Disable-LocalUser -Name') &&
    exactDeleteContext.exactSidLocalUserDisableProved({ code: 0, timedOut: false, stdout: exactDisableReceipt }) &&
    !exactDeleteContext.exactSidLocalUserDisableProved({ code: 0, timedOut: false, stdout: exactDisableReceipt + '\nnoise' }) &&
    !exactDeleteContext.exactSidLocalUserDisableProved({ code: 1, timedOut: false, stdout: exactDisableReceipt }),
  'local-account disable requires one strict exact-SID receipt and has no name mutation fallback');
  const verifyAdminSource = mainProductionFunction('verifyAdminMembership');
  async function verifyAdmin(stdout, code = 0, timedOut = false) {
    const context = { runPSCapture: async () => ({ stdout, code, timedOut }) };
    vm.createContext(context);
    vm.runInContext(verifyAdminSource + '\nthis.verifyAdminMembership = verifyAdminMembership;', context);
    return context.verifyAdminMembership(newSid);
  }
  const exactAdmin = await verifyAdmin(`METHOD=Get-LocalGroupMember\nRESULT=YES\nSID=${newSid}`);
  const exactStandard = await verifyAdmin(`METHOD=Get-LocalGroupMember\nRESULT=NO\nSID=${newSid}`);
  const unknownAdmin = await verifyAdmin(`METHOD=failed\nRESULT=UNKNOWN\nSID=${newSid}`, 1);
  assert.ok(exactAdmin.verified && exactAdmin.inGroup &&
    exactStandard.verified && !exactStandard.inGroup &&
    !unknownAdmin.verified && !unknownAdmin.inGroup &&
    !verifyAdminSource.includes('NTAccount') && !verifyAdminSource.includes('$m.Name') &&
    !verifyAdminSource.includes('net localgroup'),
  'administrator membership accepts only an exact SID result and fails closed on unknown identity');
  checks++;

  const profilePolicyContext = { path: path.win32 };
  vm.createContext(profilePolicyContext);
  vm.runInContext(
    mainProductionFunction('selectSidBoundProfileEntries') +
      '\nthis.selectSidBoundProfileEntries = selectSidBoundProfileEntries;',
    profilePolicyContext
  );
  const profileIdentity = value => {
    let hash = 0;
    for (const char of String(value).toLowerCase()) hash = ((hash * 33) + char.charCodeAt(0)) >>> 0;
    return '0000000000000001:' + hash.toString(16).toUpperCase().padStart(32, '0');
  };
  const profileEntry = (keyName, profileImagePath = '', hasNtUserDat = true, readable = true,
    pathExists = profileImagePath !== '', isReparsePoint = false,
    resolvedPath = profileImagePath,
    stableIdentity = pathExists ? profileIdentity(resolvedPath) : '',
    profileImagePathPresent = true) =>
    ({ keyName, profileImagePath, profileImagePathPresent, hasNtUserDat, readable, pathExists, isReparsePoint,
      resolvedPath, stableIdentity });
  const domainSid = 'S-1-5-21-900-800-700-1001';
  const staleSid = 'S-1-5-21-400-500-600-1001';
  const canonicalProfile = 'C:\\Users\\user1';
  const backupProfile = 'C:\\Users\\user1.OLDPC';
  const domainProfile = 'C:\\Users\\user1.CONTOSO';
  const selectProfiles = (entries, sid, purpose) =>
    profilePolicyContext.selectSidBoundProfileEntries(entries, sid, purpose);

  const noPriorSid = selectProfiles([
    profileEntry(domainSid, canonicalProfile),
    profileEntry(staleSid, backupProfile)
  ], '', 'cleanup');
  assert.ok(noPriorSid.ok && noPriorSid.keys.length === 0 && noPriorSid.paths.length === 0,
    'without a trusted prior SID, name-only canonical and suffixed folders are never cleanup targets');
  const noMatchingKey = selectProfiles([], oldSid, 'cleanup');
  assert.ok(noMatchingKey.ok && noMatchingKey.keys.length === 0,
    'a name-only folder without an exact SID key is never deleted');
  for (const [name, entries] of [
    ['blank live target', [profileEntry(oldSid, '')]],
    ['missing live target property', [profileEntry(oldSid, '', true, true, false, false, '', '', false)]],
    ['valid live plus blank backup', [profileEntry(oldSid, canonicalProfile), profileEntry(`${oldSid}.bak`, '')]],
    ['blank live plus valid backup', [profileEntry(oldSid, ''), profileEntry(`${oldSid}.bak`, backupProfile)]]
  ]) {
    assert.equal(selectProfiles(entries, oldSid, 'cleanup').ok, false,
      `${name} ProfileImagePath fails closed`);
  }
  const missingPresenceMetadata = profileEntry(oldSid, canonicalProfile);
  delete missingPresenceMetadata.profileImagePathPresent;
  assert.equal(selectProfiles([missingPresenceMetadata], oldSid, 'cleanup').reason, 'invalid_inventory_shape',
    'missing ProfileImagePath presence metadata fails closed');
  assert.equal(selectProfiles([
    profileEntry(oldSid, canonicalProfile),
    profileEntry(domainSid, '', false, true, false, false, '', '', false)
  ], oldSid, 'cleanup').ok, true,
  'a blank unrelated record is preserved while a valid exact-SID target remains selectable');
  const exactCleanup = selectProfiles([
    profileEntry(oldSid, canonicalProfile),
    profileEntry(`${oldSid}.bak`, backupProfile),
    profileEntry(domainSid, domainProfile),
    profileEntry(staleSid, 'C:\\Users\\stale-helper')
  ], oldSid, 'cleanup');
  assert.ok(exactCleanup.ok);
  assert.deepEqual(Array.from(exactCleanup.keys).sort(), [oldSid, `${oldSid}.bak`].sort(),
    'cleanup selects only the exact old SID and its .bak key');
  assert.deepEqual(Array.from(exactCleanup.paths).sort(), [canonicalProfile, backupProfile].sort(),
    'cleanup selects only folders resolved from those exact SID keys');
  assert.ok(!Array.from(exactCleanup.keys).includes(domainSid) && !Array.from(exactCleanup.keys).includes(staleSid),
    'same-name domain and stale unrelated SID entries remain preserved');
  const shortAliasProfile = 'C:\\Users\\FIXERP~1';
  const longAliasTarget = 'C:\\Users\\fixer-profile-with-long-name';
  const aliasPolicyState = {
    inventory: [
      profileEntry(oldSid, shortAliasProfile, true, true, true, false,
        longAliasTarget, profileIdentity(longAliasTarget)),
      profileEntry(domainSid, domainProfile)
    ],
    sentinels: { rawAlias: 'present', resolvedProfile: 'present', unrelatedProfile: 'present' }
  };
  const aliasPolicyBefore = JSON.stringify(aliasPolicyState);
  const aliasPolicyPlan = selectProfiles(aliasPolicyState.inventory, oldSid, 'cleanup');
  assert.deepEqual({
    ok: aliasPolicyPlan.ok,
    reason: aliasPolicyPlan.reason,
    entries: Array.from(aliasPolicyPlan.entries),
    keys: Array.from(aliasPolicyPlan.keys),
    paths: Array.from(aliasPolicyPlan.paths),
    entry: aliasPolicyPlan.entry,
    sentinels: aliasPolicyState.sentinels,
    stateUnchanged: JSON.stringify(aliasPolicyState) === aliasPolicyBefore
  }, {
    ok: false,
    reason: 'unsafe_target_identity',
    entries: [],
    keys: [],
    paths: [],
    entry: null,
    sentinels: { rawAlias: 'present', resolvedProfile: 'present', unrelatedProfile: 'present' },
    stateUnchanged: true
  }, 'a short-path alias that resolves elsewhere is rejected before lease or mutation and all sentinels survive');
  const sharedDomainPath = selectProfiles([
    profileEntry(oldSid, canonicalProfile),
    profileEntry(domainSid, canonicalProfile)
  ], oldSid, 'cleanup');
  assert.equal(sharedDomainPath.ok, false,
    'a path also referenced by a same-name domain SID blocks cleanup instead of deleting either profile');
  assert.equal(selectProfiles([
    profileEntry(oldSid, canonicalProfile),
    profileEntry(domainSid, domainProfile, true, true, true, false,
      domainProfile, profileIdentity(canonicalProfile))
  ], oldSid, 'cleanup').ok, false,
  'a different same-name domain path with the target file identity blocks cleanup');
  assert.equal(selectProfiles([
    profileEntry(oldSid, canonicalProfile),
    profileEntry(domainSid, domainProfile, true, true, true, true,
      canonicalProfile, profileIdentity(canonicalProfile))
  ], oldSid, 'cleanup').ok, false,
  'a same-name domain junction is unsafe even when its final target is known');
  assert.equal(selectProfiles([
    profileEntry(oldSid, canonicalProfile),
    profileEntry(domainSid, '\\\\?\\C:\\Users\\user1', true, true, true, false,
      canonicalProfile, profileIdentity(canonicalProfile))
  ], oldSid, 'cleanup').ok, false,
  'a device-namespace alias cannot enter the ProfileList inventory');
  for (const [field, value] of [
    ['keyName', 42],
    ['profileImagePath', 42],
    ['resolvedPath', 42],
    ['stableIdentity', 42],
    ['pathExists', 'false'],
    ['isReparsePoint', 'false'],
    ['hasNtUserDat', 'false'],
    ['readable', 'true'],
    ['profileImagePathPresent', 'true']
  ]) {
    const malformed = profileEntry(oldSid, canonicalProfile);
    malformed[field] = value;
    assert.equal(selectProfiles([malformed], oldSid, 'cleanup').ok, false,
      `non-typed ${field} inventory metadata fails closed`);
  }
  assert.equal(selectProfiles([
    profileEntry(oldSid, canonicalProfile, true, true, true, true)
  ], oldSid, 'cleanup').ok, false, 'a top-level profile junction blocks cleanup');
  assert.equal(selectProfiles([
    profileEntry(oldSid, 'C:\\Users\\Public')
  ], oldSid, 'cleanup').ok, false, 'a protected shared profile root blocks cleanup');
  const absentFolderPlan = selectProfiles([
    profileEntry(oldSid, 'C:\\Users\\user1.DOMAIN', false, true, false, false)
  ], oldSid, 'cleanup');
  assert.ok(absentFolderPlan.ok && absentFolderPlan.entries.length === 1 &&
    absentFolderPlan.entries[0].pathExists === false,
  'cleanup preserves the observed missing-folder state instead of treating a later name match as owned');
  checks++;

  const exactResolved = selectProfiles([profileEntry(newSid, canonicalProfile)], newSid, 'resolve');
  assert.ok(exactResolved.ok && exactResolved.entry.profileImagePath === canonicalProfile,
    'the exact live helper SID with its local profile and hive resolves');
  for (const [name, entries] of [
    ['unrelated stale SID only', [profileEntry(staleSid, canonicalProfile)]],
    ['bak only', [profileEntry(`${newSid}.bak`, canonicalProfile)]],
    ['live plus bak', [profileEntry(newSid, canonicalProfile), profileEntry(`${newSid}.bak`, backupProfile)]],
    ['duplicate live key', [profileEntry(newSid, canonicalProfile), profileEntry(newSid, canonicalProfile)]],
    ['missing path', [profileEntry(newSid, '')]],
    ['missing NTUSER.DAT', [profileEntry(newSid, canonicalProfile, false)]],
    ['unreadable inventory', [profileEntry(newSid, canonicalProfile, true, false)]],
    ['profile root junction', [profileEntry(newSid, canonicalProfile, true, true, true, true)]],
    ['path shared by unrelated SID', [profileEntry(newSid, canonicalProfile), profileEntry(domainSid, canonicalProfile)]]
  ]) {
    assert.equal(selectProfiles(entries, newSid, 'resolve').ok, false, name);
  }
  for (const unsafePath of [
    'D:\\Users\\user1',
    'C:\\Users\\user1\\nested',
    'C:\\Users\\other\\..\\user1',
    '\\\\server\\profiles\\user1',
    '\\\\?\\C:\\Users\\user1',
    'C:/Users/user1',
    'C:\\Users\\user1.',
    ' C:\\Users\\user1',
    'C:\\Users\\Public',
    'C:\\Users\\Default',
    'C:\\Users\\Default User',
    'C:\\Users\\CON',
    'C:\\Users\\LPT1.data'
  ]) {
    assert.equal(selectProfiles([profileEntry(newSid, unsafePath)], newSid, 'resolve').ok, false,
      `unsafe profile path is rejected: ${unsafePath}`);
  }
  checks++;

  const resolveProfileSource = mainProductionFunction('resolveUserProfilePath');
  async function resolveProfile(payload, { code = 0, timedOut = false, stdout } = {}) {
    const context = { path: path.win32, PS_PROFILE_PATH_IDENTITY_HELPER: profileIdentityHelper,
      PS_PROFILE_RECOVERY_HELPER: profileRecoveryHelper,
      capturedScript: '', runPSCapture: async script => {
      context.capturedScript = script;
      return {
        code,
        timedOut,
        stdout: stdout === undefined ? JSON.stringify(payload) : stdout
      };
    } };
    vm.createContext(context);
    vm.runInContext([
      mainProductionFunction('selectSidBoundProfileEntries'),
      resolveProfileSource,
      'this.resolveUserProfilePath = resolveUserProfilePath;'
    ].join('\n'), context);
    const result = await context.resolveUserProfilePath('user1', 1, () => {}, newSid);
    return { result, script: context.capturedScript };
  }
  const exactProfileReceipt = {
    marker: 'FIXER_PROFILELIST_V1', sid: newSid,
    entries: [profileEntry(newSid, canonicalProfile)]
  };
  const resolvedProfile = await resolveProfile(exactProfileReceipt);
  assert.equal(resolvedProfile.result.path, canonicalProfile);
  assert.equal(resolvedProfile.result.source, 'registry');
  assert.equal(resolvedProfile.result.sid, newSid);
  assert.ok(resolvedProfile.script.includes('$liveKey = Join-Path $base $sid') &&
    resolvedProfile.script.includes("$bakKey = $liveKey + '.bak'") &&
    resolvedProfile.script.includes('Get-ChildItem -LiteralPath $base -EA Stop') &&
    resolvedProfile.script.includes('Get-FixerProfilePathIdentity -Path $candidate') &&
    resolvedProfile.script.includes("Join-Path $candidateIdentity.resolvedPath 'NTUSER.DAT'") &&
    !resolvedProfile.script.includes("Join-Path $candidate 'NTUSER.DAT'") &&
    !resolveProfileSource.includes('NTAccount') &&
    !resolveProfileSource.includes('folder-suffixed') &&
    !resolveProfileSource.includes("Get-ChildItem 'C:\\\\Users'"),
  'profile resolution inventories only ProfileList and has no account-name or folder fallback');
  assert.equal((await resolveProfile({ ...exactProfileReceipt, entries: [] })).result.path, null,
    'a name-only folder cannot replace the exact helper SID key');
  assert.equal((await resolveProfile(exactProfileReceipt, { code: 1 })).result.path, null,
    'a nonzero ProfileList inventory fails closed');
  assert.equal((await resolveProfile(exactProfileReceipt, { timedOut: true })).result.path, null,
    'a timed-out ProfileList inventory fails closed');
  assert.equal((await resolveProfile(exactProfileReceipt, { stdout: '{bad-json' })).result.path, null,
    'a malformed ProfileList receipt fails closed');
  assert.equal((await resolveProfile(exactProfileReceipt, {
    stdout: `${JSON.stringify(exactProfileReceipt)}\n${JSON.stringify(exactProfileReceipt)}`
  })).result.path, null, 'multiple ProfileList receipts fail closed');
  const cleanupPlanIndex = mainSource.indexOf("profileCleanupPlan = selectSidBoundProfileEntries(payload.entries, preDeleteSid, 'cleanup')");
  const accountDeleteIndex = mainSource.indexOf('exactSidLocalUserDeleteScript(preDeleteSid, FIX_USER)');
  const folderDeleteIndex = mainSource.indexOf('Remove-ProfileFolder -Path $quarantinePath -Sid $expectedSid');
  const recoveryReceiptIndex = mainSource.indexOf("New-ItemProperty -LiteralPath $folderKey.PSPath -Name 'FixerProfileQuarantineV1'");
  const disableExactSidIndex = mainSource.indexOf('exactSidLocalUserDisableScript(preDeleteSid, FIX_USER)');
  const finalDrainIndex = mainSource.indexOf('exactSidFinalDrainScript(preDeleteSid)', disableExactSidIndex);
  const quarantineRenameIndex = mainSource.indexOf('$actualQuarantinePath = $lease.Quarantine()');
  const deletingReceiptIndex = mainSource.indexOf("phase = 'deleting'", quarantineRenameIndex);
  const recoveryReceiptRemovalIndex = mainSource.indexOf("Remove-ItemProperty -LiteralPath $folderKey.PSPath -Name 'FixerProfileQuarantineV1'");
  const residueProofIndex = mainSource.indexOf("throw 'profile folder remains after cleanup'", folderDeleteIndex);
  const keyDeleteIndex = mainSource.indexOf('Remove-Item -LiteralPath $key.PSPath', residueProofIndex);
  assert.ok(!mainSource.includes('const sourceProfile = `C:\\\\Users\\\\${FIX_USER}`') &&
    !mainSource.includes('$matchByPath') &&
    !mainSource.includes("Get-ChildItem 'C:\\\\Users' -Directory") &&
    cleanupPlanIndex >= 0 && cleanupPlanIndex < accountDeleteIndex &&
    folderDeleteIndex >= 0 && folderDeleteIndex < residueProofIndex &&
    recoveryReceiptIndex >= 0 && recoveryReceiptIndex < quarantineRenameIndex &&
    disableExactSidIndex >= 0 && disableExactSidIndex < finalDrainIndex &&
    finalDrainIndex < quarantineRenameIndex &&
    quarantineRenameIndex < folderDeleteIndex && folderDeleteIndex < recoveryReceiptRemovalIndex &&
    quarantineRenameIndex < deletingReceiptIndex && deletingReceiptIndex < folderDeleteIndex &&
    residueProofIndex < keyDeleteIndex && keyDeleteIndex < accountDeleteIndex &&
    mainSource.includes('GetFileInformationByHandleEx') &&
    mainSource.includes('AcquireQuarantineLease') &&
    mainSource.includes('string resolvedFull = Path.GetFullPath(expectedResolvedPath);') &&
    mainSource.includes('return new QuarantineLease(held, resolvedFull, expectedIdentity);') &&
    !mainSource.includes('return new QuarantineLease(held, full, expectedIdentity);') &&
    mainSource.includes('$profilePath = [string]$lease.OriginalPath') &&
    mainSource.includes('SetFileInformationByHandle') &&
    mainSource.includes('$actualQuarantinePath = $lease.Quarantine()') &&
    mainSource.includes('$Lease.DeleteEmpty()') &&
    mainSource.includes("$disableLocalUser = $exactModules[0].ExportedCommands['Disable-LocalUser']") &&
    mainSource.includes('& $disableLocalUser -SID $expectedSidObject') &&
    exactSidProcessStopHelper.includes('$heldProcess.SafeHandle') &&
    exactSidProcessStopHelper.includes('$refreshed[0].CreationDate') &&
    exactSidProcessStopHelper.includes('$heldProcess.Kill()') &&
    !exactSidProcessStopHelper.includes('Stop-Process -Id') &&
    !mainProductionFunction('exactSidFinalDrainScript').includes('Stop-Process') &&
    !mainSource.includes('Stop-Process -Id') &&
    removeProfileHelper.includes('Get-Acl -LiteralPath $Path -ErrorAction Stop') &&
    removeProfileHelper.includes('$receipt.GetOwner([System.Security.Principal.SecurityIdentifier])') &&
    removeProfileHelper.includes('$receipt.AreAccessRulesProtected') &&
    mainSource.includes("$owner.Value -cne 'S-1-5-32-544'") &&
    mainSource.includes('FILE_FLAG_OPEN_REPARSE_POINT') &&
    mainSource.includes('profile identity is shared by an unrelated SID') &&
    mainSource.includes('Assert-FixerProfilePathIdentity -Path $profilePath') &&
    mainSource.includes('$plannedPaths = @($Plan | Where-Object { [bool]$_.pathExists }') &&
    mainSource.includes("throw 'previously absent profile folder appeared after validation'") &&
    mainSource.includes("throw 'previously present profile folder disappeared after validation'") &&
    mainSource.includes('if ($expected.Count -ne 1 -or -not [bool]$expected[0].profileImagePathPresent -or') &&
    mainSource.indexOf("throw 'exact-SID ProfileImagePath is missing or blank'") <
      mainSource.indexOf('$targets.Add($key)') &&
    !mainSource.includes("runProcess('net.exe', ['user', FIX_USER, '/delete']") &&
    !mainSource.includes('if (profileCleanupPlan.entries.length > 0)'),
  'cleanup keeps the account/SID until stable-identity folder and ProfileList absence are proved');
  checks++;

  const launchZoomHelperSource = mainProductionFunction('launchZoomHelper');
  async function launchZoomProbe(probeResult, operatorResult = { ok: true }) {
    let spawns = 0;
    let probeScript = '';
    const context = {
      fixInProgress: false, helperSettingsCustodyUnverified: false,
      shutdown: { isShuttingDown: () => false },
      readLocalAccountIdentity: async () => ({ verified: true, exists: true, sid: newSid }),
      checkOperatorIdentity: async (_capture, options) => {
        assert.equal(options.helperSid, newSid, 'launch binds operator proof to independently read helper SID');
        return operatorResult;
      },
      fs: { existsSync: () => true },
      FIX_USER: 'user1',
      LAUNCHER_SCRIPT_PATH: () => 'C:\\ProgramData\\1132 Fixer\\launch.ps1',
      CRED_BLOB_PATH: () => 'C:\\ProgramData\\1132 Fixer\\helper.bin',
      resolveSID: async () => newSid,
      runPSCapture: async script => { probeScript = script; return probeResult; },
      spawnWindowsTool: () => { spawns++; return { unref() {} }; }
    };
    vm.createContext(context);
    vm.runInContext(launchZoomHelperSource + '\nthis.launchZoomHelper = launchZoomHelper;', context);
    return { result: await context.launchZoomHelper(), spawns, probeScript };
  }
  const yesProbe = await launchZoomProbe({ code: 0, timedOut: false, stdout: 'FIXER_ZOOM_DEDUP_V1=YES\n' });
  assert.ok(yesProbe.result.success && yesProbe.result.alreadyRunning && yesProbe.spawns === 0,
    'the exact helper SID YES receipt suppresses a duplicate launcher');
  for (const code of ['operator_identity_unverified', 'operator_identity_mismatch', 'operator_is_helper']) {
    const refused = await launchZoomProbe({ code: 0, timedOut: false, stdout: 'FIXER_ZOOM_DEDUP_V1=NO' }, { ok: false, code });
    assert.ok(!refused.result.success && refused.result.reason === code && refused.spawns === 0 && !refused.probeScript,
      `${code} blocks launch before dedup probe or spawn`);
  }
  const noProbe = await launchZoomProbe({ code: 0, timedOut: false, stdout: 'FIXER_ZOOM_DEDUP_V1=NO\n' });
  assert.ok(noProbe.result.success && noProbe.spawns === 1,
    'one exact successful NO receipt starts one launcher');
  const domainOnlyProbe = await launchZoomProbe({ code: 0, timedOut: false, stdout: 'FIXER_ZOOM_DEDUP_V1=NO' });
  assert.equal(domainOnlyProbe.spawns, 1,
    'a successful scan containing only a different domain SID does not impersonate the helper SID');
  for (const [name, probeResult] of [
    ['owner lookup failure', { code: 0, timedOut: false, stdout: 'FIXER_ZOOM_DEDUP_V1=UNKNOWN' }],
    ['enumeration failure', { code: 0, timedOut: false, stdout: 'FIXER_ZOOM_DEDUP_V1=UNKNOWN\n' }],
    ['timeout', { code: 0, timedOut: true, stdout: 'FIXER_ZOOM_DEDUP_V1=NO' }],
    ['nonzero exit', { code: 1, timedOut: false, stdout: 'FIXER_ZOOM_DEDUP_V1=NO' }],
    ['missing marker', { code: 0, timedOut: false, stdout: '' }],
    ['malformed marker', { code: 0, timedOut: false, stdout: 'FIXER_ZOOM_DEDUP_V1=MAYBE' }],
    ['multiple markers', { code: 0, timedOut: false, stdout: 'FIXER_ZOOM_DEDUP_V1=YES\nFIXER_ZOOM_DEDUP_V1=NO' }],
    ['duplicate markers', { code: 0, timedOut: false, stdout: 'FIXER_ZOOM_DEDUP_V1=NO\nFIXER_ZOOM_DEDUP_V1=NO' }],
    ['extra output', { code: 0, timedOut: false, stdout: 'noise\nFIXER_ZOOM_DEDUP_V1=NO' }]
  ]) {
    const blocked = await launchZoomProbe(probeResult);
    assert.equal(blocked.result.success, false, name);
    assert.equal(blocked.spawns, 0, `${name} cannot start the launcher`);
  }
  assert.ok(yesProbe.probeScript.includes("Get-CimInstance Win32_Process -Filter \"Name='Zoom.exe'\" -EA Stop") &&
    yesProbe.probeScript.includes('Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid -EA Stop') &&
    (yesProbe.probeScript.match(/catch \{ \$unknown = \$true \}/g) || []).length === 2 &&
    yesProbe.probeScript.includes('if (-not $o -or $o.ReturnValue -ne 0 -or -not $o.Sid) { $unknown = $true; continue }') &&
    yesProbe.probeScript.includes('if ([string]$o.Sid -ieq $sid) { $hit = $true }') &&
    !/MethodName GetOwner(?!Sid)/.test(yesProbe.probeScript) &&
    !/\.User\b|\.Domain\b|user1/i.test(yesProbe.probeScript),
  'the real probe maps both enumeration and owner uncertainty to UNKNOWN and uses no same-name owner fallback');

  for (const reason of [
    'receipt-format', 'receipt-identity', 'receipt-path',
    'receipt-destination-absent', 'receipt-original-present'
  ]) {
    assert.ok(profileIdentityHelper.includes(`throw new IOException("${reason}")`),
      `production receipt validation has the fixed ${reason} failure`);
  }
  assert.ok(profileIdentityHelper.includes(
    'RequireIdentity(DescribeDirectoryHandle(heldHandle, false), expectedIdentity);'),
  'post-rename held-handle proof validates attributes and identity without a reported-path dependency');
  assert.ok(!profileIdentityHelper.includes('throw new IOException("profile directory identity changed after validation")'),
    'production receipt validation no longer merges format, identity, and path failures');
  const renameByHandleStart = profileIdentityHelper.indexOf(
    'private static void RenameByHandle(SafeFileHandle handle, string destination)');
  const renameByHandleEnd = profileIdentityHelper.indexOf(
    '\n  private static void MarkDeleteByHandle', renameByHandleStart);
  assert.ok(renameByHandleStart >= 0 && renameByHandleEnd > renameByHandleStart,
    'the evaluated production identity helper contains RenameByHandle');
  const renameByHandleSource = profileIdentityHelper.slice(renameByHandleStart, renameByHandleEnd);
  const renameValidationIndex = renameByHandleSource.indexOf('String.IsNullOrEmpty(leaf)');
  const renameSeparatorIndex = renameByHandleSource.indexOf(
    'leaf.IndexOf(Path.DirectorySeparatorChar) >= 0');
  const renameAltSeparatorIndex = renameByHandleSource.indexOf(
    'leaf.IndexOf(Path.AltDirectorySeparatorChar) >= 0');
  const renameRecombinationIndex = renameByHandleSource.indexOf(
    'Path.GetFullPath(Path.Combine(parent, leaf)), fullDestination');
  const renameEncodeIndex = renameByHandleSource.indexOf(
    'Encoding.Unicode.GetBytes(fullDestination)');
  const renameZeroIndex = renameByHandleSource.indexOf(
    'Marshal.WriteByte(buffer, index, 0)');
  const renameRootIndex = renameByHandleSource.indexOf(
    'Marshal.WriteIntPtr(buffer, rootOffset, IntPtr.Zero)');
  const renameLengthIndex = renameByHandleSource.indexOf(
    'Marshal.WriteInt32(buffer, lengthOffset, name.Length)');
  const renameCopyIndex = renameByHandleSource.indexOf(
    'Marshal.Copy(name, 0, IntPtr.Add(buffer, nameOffset), name.Length)');
  const renameNativeIndex = renameByHandleSource.indexOf(
    'SetFileInformationByHandle(handle, FILE_RENAME_INFO_CLASS, buffer, (uint)bufferSize)');
  assert.ok(renameValidationIndex >= 0 && renameValidationIndex < renameEncodeIndex &&
    renameSeparatorIndex > renameValidationIndex && renameSeparatorIndex < renameEncodeIndex &&
    renameAltSeparatorIndex > renameSeparatorIndex && renameAltSeparatorIndex < renameEncodeIndex &&
    renameRecombinationIndex > renameAltSeparatorIndex && renameRecombinationIndex < renameEncodeIndex &&
    renameByHandleSource.includes('throw new IOException("profile quarantine destination is invalid")') &&
    !renameByHandleSource.includes('CreateFileW(parent') &&
    !renameByHandleSource.includes('parentHandle') &&
    !renameByHandleSource.includes('Encoding.Unicode.GetBytes(leaf)') &&
    !renameByHandleSource.includes('Encoding.Unicode.GetBytes(destination)') &&
    renameByHandleSource.includes('int rootOffset = IntPtr.Size == 8 ? 8 : 4;') &&
    renameByHandleSource.includes('int lengthOffset = rootOffset + IntPtr.Size;') &&
    renameByHandleSource.includes('int nameOffset = lengthOffset + 4;') &&
    renameByHandleSource.includes('int structureSize = IntPtr.Size == 8 ? 24 : 16;') &&
    renameByHandleSource.includes('int bufferSize = structureSize + name.Length;') &&
    renameByHandleSource.includes('Marshal.AllocHGlobal(bufferSize)') &&
    renameByHandleSource.includes('for (int index = 0; index < bufferSize; index++)') &&
    renameZeroIndex > renameEncodeIndex && renameRootIndex > renameZeroIndex &&
    renameLengthIndex > renameRootIndex && renameCopyIndex > renameLengthIndex &&
    renameNativeIndex > renameCopyIndex &&
    renameByHandleSource.includes('Marshal.WriteIntPtr(buffer, rootOffset, IntPtr.Zero)'),
  'FILE_RENAME_INFO uses a NULL RootDirectory and the exact normalized full-destination UTF-16 layout');

  assert.ok(profileIdentityHelper.includes('CreateFileW(path, FILE_READ_ATTRIBUTES, FILE_SHARE_ALL') &&
    profileIdentityHelper.includes('RootDirectory = parent.DangerousGetHandle()') &&
    profileIdentityHelper.includes('uint access = DELETE_ACCESS | FILE_READ_ATTRIBUTES | SYNCHRONIZE_ACCESS;') &&
    // Protected Windows 11 profile entries (SFAP) grant Administrators DELETE only.
    !/uint access = [^;]*FILE_WRITE_ATTRIBUTES/.test(profileIdentityHelper) &&
    profileIdentityHelper.includes('access | FILE_LIST_DIRECTORY, FILE_SHARE_READ, out status') &&
    // Only a reparse entry may be held without list access.
    profileIdentityHelper.includes('if (withoutList && !lease.IsReparsePoint) ThrowNativeStatus(STATUS_ACCESS_DENIED);') &&
    // ReadOnly is ignored for directories only; a readonly file fails closed.
    profileIdentityHelper.includes('MarkDeleteByHandle(handle, IsDirectory);') &&
    removeProfileHelper.includes('$frame.entry.OpenChild($name)') &&
    removeProfileHelper.includes('$frame.entry.Delete()') &&
    removeProfileHelper.includes('$owned[$index].Dispose()') &&
    !/Remove-Item|\[IO\.(?:Directory|File)\]::Delete/.test(removeProfileHelper),
  'cleanup retains no-follow parent-relative child handles and deletes their objects without path recursion');

  if (process.platform === 'win32' && !mockedOnly) {
    const productPowerShell = nativePowerShell7();
    const executeProductPowerShell = (script, options = {}) => spawnSync(
      productPowerShell,
      NATIVE_PS_STDIN_ARGS,
      {
        input: prepareNativeScript(script),
        encoding: 'utf8',
        windowsHide: true,
        timeout: 15000,
        ...options
      });
    const identityDiagnosticFixture = executeProductPowerShell(`
      $ErrorActionPreference = 'Stop'
      ${profileIdentityHelper}
      Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;

public static class FixerIdentityDiagnosticFixtureV1 {
  private static Win32Exception CreateNativeFailure(int code) {
    Win32Exception failure = new Win32Exception(
      code, "PRIVATE_DIAGNOSTIC_MESSAGE PRIVATE_DIAGNOSTIC_PATH");
    failure.Source = "PRIVATE_DIAGNOSTIC_SOURCE";
    failure.Data["PRIVATE_DIAGNOSTIC_DATA_KEY"] = "PRIVATE_DIAGNOSTIC_DATA_VALUE";
    return failure;
  }

  public static void RenameByHandle() { throw CreateNativeFailure(5); }
  public static void DescribeDirectoryHandle() { throw CreateNativeFailure(6); }

  public static void ThrowIo(string reason) {
    IOException failure = new IOException(reason);
    failure.Source = "PRIVATE_DIAGNOSTIC_SOURCE";
    failure.Data["PRIVATE_DIAGNOSTIC_DATA_KEY"] = "PRIVATE_DIAGNOSTIC_DATA_VALUE";
    throw failure;
  }

  public static void ThrowWrappedIo() {
    throw new IOException(
      "PRIVATE_DIAGNOSTIC_OUTER_IO", new IOException("receipt-path"));
  }

  public static void ThrowDeep() {
    Exception failure = new Exception();
    for (int index = 0; index < 10; index++) failure = new Exception(null, failure);
    throw failure;
  }
}
'@ -ErrorAction Stop
      $fixerDiagnosticUsersRoot = [IO.Path]::GetFullPath('C:\\Users').TrimEnd([char]92)
      $fixerDiagnosticDestinationLeaf = '.1132-fixer-quarantine-0123456789abcdef0123456789abcdef'
      $lease = [pscustomobject]@{
        OriginalPath = Join-Path $fixerDiagnosticUsersRoot 'PRIVATE_DIAGNOSTIC_SOURCE_PATH'
        PlannedQuarantinePath = Join-Path $fixerDiagnosticUsersRoot $fixerDiagnosticDestinationLeaf
        QuarantinePath = 'moved'
      }
      $fixerSourceParentIsUsersRoot = [string]::Equals(
        [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath([string]$lease.OriginalPath)).TrimEnd([char]92),
        $fixerDiagnosticUsersRoot, [System.StringComparison]::OrdinalIgnoreCase)
      $fixerDestinationParentIsUsersRoot = [string]::Equals(
        [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath([string]$lease.PlannedQuarantinePath)).TrimEnd([char]92),
        $fixerDiagnosticUsersRoot, [System.StringComparison]::OrdinalIgnoreCase)
      $fixerDestinationLeafValid = [bool]([IO.Path]::GetFileName(
        [string]$lease.PlannedQuarantinePath) -cmatch '^[.]1132-fixer-quarantine-[0-9a-f]{32}$')
      $fixerDestinationCharCount = [int]([string]$lease.PlannedQuarantinePath).Length
      $phase = 'diagnostic-native'
      try { [FixerIdentityDiagnosticFixtureV1]::RenameByHandle() }
      catch { ${identityFixtureFailureReceipt} }
      $phase = 'diagnostic-describe'
      try { [FixerIdentityDiagnosticFixtureV1]::DescribeDirectoryHandle() }
      catch { ${identityFixtureFailureReceipt} }
      $phase = 'diagnostic-bounded'
      $lease = [pscustomobject]@{
        OriginalPath = 'D:\\PRIVATE_DIAGNOSTIC_SOURCE_PATH'
        PlannedQuarantinePath = 'D:\\PRIVATE_DIAGNOSTIC_DESTINATION_PATH'
        QuarantinePath = ''
      }
      $fixerSourceParentIsUsersRoot = $false
      $fixerDestinationParentIsUsersRoot = $false
      $fixerDestinationLeafValid = $false
      $fixerDestinationCharCount = [int]([string]$lease.PlannedQuarantinePath).Length
      try { [FixerIdentityDiagnosticFixtureV1]::ThrowDeep() }
      catch { ${identityFixtureFailureReceipt} }
      foreach ($fixerIoCase in @(
        [pscustomobject]@{ Phase = 'diagnostic-io-path-reparse'; Reason = 'profile path contains a reparse point' },
        [pscustomobject]@{ Phase = 'diagnostic-io-path-not-directory'; Reason = 'profile path is not a directory' },
        [pscustomobject]@{ Phase = 'diagnostic-io-file-identity-incomplete'; Reason = 'profile file identity is incomplete' },
        [pscustomobject]@{ Phase = 'diagnostic-io-destination-absent'; Reason = 'receipt-destination-absent' },
        [pscustomobject]@{ Phase = 'diagnostic-io-original-present'; Reason = 'receipt-original-present' },
        [pscustomobject]@{ Phase = 'diagnostic-io-other'; Reason = 'PRIVATE_DIAGNOSTIC_IO_MESSAGE' }
      )) {
        $phase = [string]$fixerIoCase.Phase
        try { [FixerIdentityDiagnosticFixtureV1]::ThrowIo([string]$fixerIoCase.Reason) }
        catch { ${identityFixtureFailureReceipt} }
      }
      $fixerRequireReceiptFlags = [System.Reflection.BindingFlags]::NonPublic -bor
        [System.Reflection.BindingFlags]::Static
      $fixerRequireReceipt = [FixerProfileIdentityV1].GetMethod(
        'RequireReceipt', $fixerRequireReceiptFlags)
      foreach ($fixerReceiptCase in @(
        [pscustomobject]@{
          Phase = 'diagnostic-io-receipt-format'
          Receipt = 'PRIVATE_FORMAT_RECEIPT'
          ExpectedIdentity = 'PRIVATE_EXPECTED_IDENTITY'
          ExpectedPath = 'C:\Users\PRIVATE_EXPECTED_PATH'
        },
        [pscustomobject]@{
          Phase = 'diagnostic-io-receipt-identity'
          Receipt = 'PRIVATE_ACTUAL_IDENTITY|C:\Users\PRIVATE_EXPECTED_PATH'
          ExpectedIdentity = 'PRIVATE_EXPECTED_IDENTITY'
          ExpectedPath = 'C:\Users\PRIVATE_EXPECTED_PATH'
        },
        [pscustomobject]@{
          Phase = 'diagnostic-io-receipt-path'
          Receipt = 'PRIVATE_EXPECTED_IDENTITY|C:\Users\PRIVATE_ACTUAL_PATH'
          ExpectedIdentity = 'PRIVATE_EXPECTED_IDENTITY'
          ExpectedPath = 'C:\Users\PRIVATE_EXPECTED_PATH'
        }
      )) {
        $phase = [string]$fixerReceiptCase.Phase
        try {
          $null = $fixerRequireReceipt.Invoke($null, [object[]]@(
            [string]$fixerReceiptCase.Receipt,
            [string]$fixerReceiptCase.ExpectedIdentity,
            [string]$fixerReceiptCase.ExpectedPath))
          throw 'PRIVATE_DIAGNOSTIC_EXPECTED_RECEIPT_FAILURE'
        } catch { ${identityFixtureFailureReceipt} }
      }
      $phase = 'diagnostic-io-nested-recognized'
      try { [FixerIdentityDiagnosticFixtureV1]::ThrowWrappedIo() }
      catch { ${identityFixtureFailureReceipt} }
    `);
    assert.equal(identityDiagnosticFixture.status, 0, 'PowerShell identity diagnostic fixture failed');
    const diagnosticLines = String(identityDiagnosticFixture.stdout || '')
      .split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    assert.equal(diagnosticLines.length, 13, 'identity diagnostic fixture emits exactly thirteen receipts');
    let diagnosticReceipts;
    try {
      diagnosticReceipts = diagnosticLines.map(line => JSON.parse(line));
    } catch (_) {
      assert.fail('identity diagnostic fixture emitted malformed JSON');
    }
    const allowedReceiptKeys = [
      'marker', 'phase', 'outcome', 'leaseMoved', 'nativeSite', 'ioReason',
      'sourceParentIsUsersRoot', 'destinationParentIsUsersRoot',
      'destinationLeafValid', 'destinationCharCount', 'exceptions'
    ];
    const forbiddenDiagnosticKeys = new Set([
      'message', 'errorrecord', 'data', 'source', 'targetsite', 'script', 'scripttext',
      'path', 'stack', 'tostring', 'environment', 'command', 'commandline'
    ]);
    const collectDiagnosticKeys = value => {
      if (Array.isArray(value)) return value.flatMap(collectDiagnosticKeys);
      if (!value || typeof value !== 'object') return [];
      return Object.entries(value).flatMap(([key, nested]) => [key, ...collectDiagnosticKeys(nested)]);
    };
    const allowedIoReasons = [
      'none', 'other', 'path-reparse', 'path-not-directory',
      'file-identity-incomplete', 'receipt-format', 'receipt-identity', 'receipt-path',
      'receipt-destination-absent', 'receipt-original-present'
    ];
    const assertDiagnosticReceipt = (receipt, phase, leaseMoved, nativeSite, ioReason, geometry) => {
      assert.deepEqual(Object.keys(receipt), allowedReceiptKeys);
      assert.equal(receipt.marker, 'FIXER_PROFILE_IDENTITY_FIXTURE_V1');
      assert.equal(receipt.phase, phase);
      assert.equal(receipt.outcome, 'failure');
      assert.equal(typeof receipt.leaseMoved, 'boolean');
      assert.equal(receipt.leaseMoved, leaseMoved);
      assert.equal(receipt.nativeSite, nativeSite);
      assert.ok(['describe-handle', 'rename-by-handle', 'other'].includes(receipt.nativeSite));
      assert.equal(receipt.ioReason, ioReason);
      assert.ok(allowedIoReasons.includes(receipt.ioReason));
      assert.equal(typeof receipt.sourceParentIsUsersRoot, 'boolean');
      assert.equal(typeof receipt.destinationParentIsUsersRoot, 'boolean');
      assert.equal(typeof receipt.destinationLeafValid, 'boolean');
      assert.equal(receipt.sourceParentIsUsersRoot, geometry.sourceParentIsUsersRoot);
      assert.equal(receipt.destinationParentIsUsersRoot, geometry.destinationParentIsUsersRoot);
      assert.equal(receipt.destinationLeafValid, geometry.destinationLeafValid);
      assert.equal(receipt.destinationCharCount, geometry.destinationCharCount);
      assert.ok(Number.isInteger(receipt.destinationCharCount) && receipt.destinationCharCount >= 0);
      assert.ok(Array.isArray(receipt.exceptions) && receipt.exceptions.length > 0 &&
        receipt.exceptions.length <= 8);
      receipt.exceptions.forEach((frame, depth) => {
        const allowedFrameKeys = frame.exceptionClass === 'System.ComponentModel.Win32Exception'
          ? ['depth', 'exceptionClass', 'hresult', 'nativeCode']
          : ['depth', 'exceptionClass', 'hresult'];
        assert.deepEqual(Object.keys(frame), allowedFrameKeys);
        assert.equal(frame.depth, depth);
        assert.ok(Number.isInteger(frame.hresult) && frame.hresult >= -2147483648 && frame.hresult <= 2147483647);
      });
      for (const key of collectDiagnosticKeys(receipt)) {
        assert.ok(!forbiddenDiagnosticKeys.has(key.toLowerCase()),
          'identity diagnostic receipt contains a forbidden field');
      }
    };
    const safeFailureReceiptFromLines = (lines, allowedPhases) => {
      const receipts = [];
      for (const line of lines) {
        try {
          const value = JSON.parse(line);
          if (value && value.marker === 'FIXER_PROFILE_IDENTITY_FIXTURE_V1') receipts.push(value);
        } catch (_) {}
      }
      if (receipts.length !== 1 || !allowedPhases.includes(receipts[0].phase)) return null;
      const receipt = receipts[0];
      try {
        assertDiagnosticReceipt(receipt, receipt.phase, receipt.leaseMoved, receipt.nativeSite,
          receipt.ioReason, {
            sourceParentIsUsersRoot: receipt.sourceParentIsUsersRoot,
            destinationParentIsUsersRoot: receipt.destinationParentIsUsersRoot,
            destinationLeafValid: receipt.destinationLeafValid,
            destinationCharCount: receipt.destinationCharCount
          });
      } catch (_) {
        return null;
      }
      return JSON.stringify(receipt);
    };
    const validDiagnosticDestination = path.win32.join(
      'C:\\Users', '.1132-fixer-quarantine-0123456789abcdef0123456789abcdef');
    const invalidDiagnosticDestination = 'D:\\PRIVATE_DIAGNOSTIC_DESTINATION_PATH';
    const validGeometry = {
      sourceParentIsUsersRoot: true,
      destinationParentIsUsersRoot: true,
      destinationLeafValid: true,
      destinationCharCount: validDiagnosticDestination.length
    };
    const [renameDiagnostic, describeDiagnostic, boundedDiagnostic, ...ioDiagnostics] = diagnosticReceipts;
    assertDiagnosticReceipt(renameDiagnostic, 'diagnostic-native', true, 'rename-by-handle', 'none', validGeometry);
    assert.deepEqual(renameDiagnostic.exceptions.map(frame => frame.depth), [0, 1]);
    assert.equal(renameDiagnostic.exceptions[0].exceptionClass,
      'System.Management.Automation.MethodInvocationException');
    assert.equal(renameDiagnostic.exceptions[1].exceptionClass, 'System.ComponentModel.Win32Exception');
    assert.equal(renameDiagnostic.exceptions[1].nativeCode, 5);
    assertDiagnosticReceipt(describeDiagnostic, 'diagnostic-describe', true, 'describe-handle', 'none', validGeometry);
    assert.deepEqual(describeDiagnostic.exceptions.map(frame => frame.depth), [0, 1]);
    assert.equal(describeDiagnostic.exceptions[1].nativeCode, 6);
    assertDiagnosticReceipt(boundedDiagnostic, 'diagnostic-bounded', false, 'other', 'none', {
      sourceParentIsUsersRoot: false,
      destinationParentIsUsersRoot: false,
      destinationLeafValid: false,
      destinationCharCount: invalidDiagnosticDestination.length
    });
    assert.deepEqual(boundedDiagnostic.exceptions.map(frame => frame.depth), [0, 1, 2, 3, 4, 5, 6, 7]);
    assert.equal(boundedDiagnostic.exceptions[0].exceptionClass,
      'System.Management.Automation.MethodInvocationException');
    assert.ok(boundedDiagnostic.exceptions.every(frame => !Object.prototype.hasOwnProperty.call(frame, 'nativeCode')));
    const expectedIoDiagnostics = [
      ['diagnostic-io-path-reparse', 'path-reparse', 2],
      ['diagnostic-io-path-not-directory', 'path-not-directory', 2],
      ['diagnostic-io-file-identity-incomplete', 'file-identity-incomplete', 2],
      ['diagnostic-io-destination-absent', 'receipt-destination-absent', 2],
      ['diagnostic-io-original-present', 'receipt-original-present', 2],
      ['diagnostic-io-other', 'other', 2],
      ['diagnostic-io-receipt-format', 'receipt-format', null],
      ['diagnostic-io-receipt-identity', 'receipt-identity', null],
      ['diagnostic-io-receipt-path', 'receipt-path', null],
      ['diagnostic-io-nested-recognized', 'receipt-path', 3]
    ];
    assert.equal(ioDiagnostics.length, expectedIoDiagnostics.length);
    ioDiagnostics.forEach((receipt, index) => {
      const [phase, ioReason, frameCount] = expectedIoDiagnostics[index];
      assertDiagnosticReceipt(receipt, phase, false, 'other', ioReason, {
        sourceParentIsUsersRoot: false,
        destinationParentIsUsersRoot: false,
        destinationLeafValid: false,
        destinationCharCount: invalidDiagnosticDestination.length
      });
      if (frameCount === null) {
        assert.ok(receipt.exceptions.length >= 2 &&
          receipt.exceptions[0].exceptionClass === 'System.Management.Automation.MethodInvocationException' &&
          receipt.exceptions[receipt.exceptions.length - 1].exceptionClass === 'System.IO.IOException',
        'evaluated production receipt failure retains a bounded wrapper chain and terminal IOException');
      } else {
        assert.deepEqual(receipt.exceptions.map(frame => frame.exceptionClass), [
          'System.Management.Automation.MethodInvocationException',
          ...Array(frameCount - 1).fill('System.IO.IOException')
        ]);
      }
      assert.ok(receipt.exceptions.every(frame => !Object.prototype.hasOwnProperty.call(frame, 'nativeCode')));
    });
    const diagnosticOutput = diagnosticLines.join('\n');
    assert.ok(!diagnosticOutput.includes('PRIVATE_DIAGNOSTIC_MESSAGE') &&
      !diagnosticOutput.includes('PRIVATE_DIAGNOSTIC_PATH') &&
      !diagnosticOutput.includes('PRIVATE_DIAGNOSTIC_SOURCE') &&
      !diagnosticOutput.includes('PRIVATE_DIAGNOSTIC_DATA_KEY') &&
      !diagnosticOutput.includes('PRIVATE_DIAGNOSTIC_DATA_VALUE') &&
      !diagnosticOutput.includes('PRIVATE_DIAGNOSTIC_IO_MESSAGE') &&
      !diagnosticOutput.includes('PRIVATE_DIAGNOSTIC_OUTER_IO') &&
      !diagnosticOutput.includes('PRIVATE_FORMAT_RECEIPT') &&
      !diagnosticOutput.includes('PRIVATE_ACTUAL_IDENTITY') &&
      !diagnosticOutput.includes('PRIVATE_EXPECTED_IDENTITY') &&
      !diagnosticOutput.includes('PRIVATE_ACTUAL_PATH') &&
      !diagnosticOutput.includes('PRIVATE_EXPECTED_PATH') &&
      !diagnosticOutput.includes('PRIVATE_DIAGNOSTIC_EXPECTED_RECEIPT_FAILURE') &&
      !diagnosticOutput.includes('C:\\\\Users') &&
      !diagnosticOutput.includes('PRIVATE_DIAGNOSTIC_DESTINATION_PATH') &&
      !diagnosticOutput.includes('DescribeDirectoryHandle') &&
      !diagnosticOutput.includes('RenameByHandle'),
    'identity diagnostic receipts exclude messages, paths, source, data, target site, and stack');
    const executeOwnerFixture = setup => {
      const child = executeProductPowerShell(`${setup}\n${yesProbe.probeScript}`);
      assert.equal(child.status, 0, String(child.stderr || 'PowerShell fixture failed'));
      return String(child.stdout || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    };
    const enumerationFailure = executeOwnerFixture(`
      function Get-CimInstance { [CmdletBinding()] param([Parameter(Position=0)][string]$ClassName,[string]$Filter) throw 'fixture enumeration failure' }
      function Invoke-CimMethod { [CmdletBinding()] param([object]$InputObject,[string]$MethodName) throw 'must not run' }
    `);
    const ownerFailure = executeOwnerFixture(`
      function Get-CimInstance { [CmdletBinding()] param([Parameter(Position=0)][string]$ClassName,[string]$Filter) [pscustomobject]@{ ProcessId = 10 } }
      function Invoke-CimMethod { [CmdletBinding()] param([object]$InputObject,[string]$MethodName) throw 'fixture owner failure' }
    `);
    const domainOwner = executeOwnerFixture(`
      function Get-CimInstance { [CmdletBinding()] param([Parameter(Position=0)][string]$ClassName,[string]$Filter) [pscustomobject]@{ ProcessId = 11 } }
      function Invoke-CimMethod { [CmdletBinding()] param([object]$InputObject,[string]$MethodName) [pscustomobject]@{ ReturnValue = 0; Sid = '${domainSid}' } }
    `);
    const exactOwner = executeOwnerFixture(`
      function Get-CimInstance { [CmdletBinding()] param([Parameter(Position=0)][string]$ClassName,[string]$Filter) [pscustomobject]@{ ProcessId = 12 } }
      function Invoke-CimMethod { [CmdletBinding()] param([object]$InputObject,[string]$MethodName) [pscustomobject]@{ ReturnValue = 0; Sid = '${newSid}' } }
    `);
    assert.deepEqual(enumerationFailure, ['FIXER_ZOOM_DEDUP_V1=UNKNOWN'],
      'a real PowerShell enumeration failure emits one UNKNOWN marker');
    assert.deepEqual(ownerFailure, ['FIXER_ZOOM_DEDUP_V1=UNKNOWN'],
      'a real PowerShell owner lookup failure emits one UNKNOWN marker');
    assert.deepEqual(domainOwner, ['FIXER_ZOOM_DEDUP_V1=NO'],
      'a real PowerShell different/domain SID emits one NO marker');
    assert.deepEqual(exactOwner, ['FIXER_ZOOM_DEDUP_V1=YES'],
      'a real PowerShell exact helper SID emits one YES marker');

    const executeFinalDrainFixture = setup => executeProductPowerShell(
      `${setup}\n${exactDeleteContext.exactSidFinalDrainScript(oldSid)}`);
    const finalDrainClear = executeFinalDrainFixture(`
      function Get-CimInstance { [CmdletBinding()] param([Parameter(Position=0)][string]$ClassName) return @() }
      function Invoke-CimMethod { throw 'must not run' }
    `);
    assert.equal(finalDrainClear.status, 0, String(finalDrainClear.stderr || 'final-drain clear fixture failed'));
    assert.deepEqual(String(finalDrainClear.stdout || '').trim().split(/\r?\n/),
      ['FIXER_HELPER_FINAL_DRAIN_V1=CLEAR'],
      'the evaluated production final drain emits one exact CLEAR marker');
    const finalDrainUnknown = executeFinalDrainFixture(`
      function Get-CimInstance { [CmdletBinding()] param([Parameter(Position=0)][string]$ClassName) throw 'fixture inventory failure' }
      function Invoke-CimMethod { throw 'must not run' }
    `);
    assert.equal(finalDrainUnknown.status, 1, 'an uncertain final owner inventory fails closed');
    assert.deepEqual(String(finalDrainUnknown.stdout || '').trim().split(/\r?\n/),
      ['FIXER_HELPER_FINAL_DRAIN_V1=UNKNOWN'],
      'the evaluated production final drain emits one exact UNKNOWN marker');
    const finalDrainDomain = executeFinalDrainFixture(`
      function Get-CimInstance { [CmdletBinding()] param([Parameter(Position=0)][string]$ClassName) [pscustomobject]@{ ProcessId = 41 } }
      function Invoke-CimMethod { [CmdletBinding()] param([object]$InputObject,[string]$MethodName) [pscustomobject]@{ ReturnValue = 0; Sid = '${domainSid}' } }
    `);
    assert.equal(finalDrainDomain.status, 0, 'a same-name domain SID is not the disabled local helper');
    assert.deepEqual(String(finalDrainDomain.stdout || '').trim().split(/\r?\n/),
      ['FIXER_HELPER_FINAL_DRAIN_V1=CLEAR'],
      'the evaluated production final drain compares only the exact helper SID');

    const processCustodyFixture = executeProductPowerShell(`
      ${exactSidProcessStopHelper}
      $trustedPowerShell = Join-Path $PSHOME 'pwsh.exe'
      $currentSid = [string][System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
      $exactChild = $null
      $wrongOwnerChild = $null
      try {
        $exactChild = Start-Process -FilePath $trustedPowerShell -ArgumentList @(
          '-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 60') -PassThru -WindowStyle Hidden
        $exactCandidate = @(Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $exactChild.Id) -EA Stop)
        if ($exactCandidate.Count -ne 1) { throw 'exact fixture process inventory failed' }
        $exactOutcome = Stop-FixerOwnedProcessBySid -Candidate $exactCandidate[0] -ExpectedSid $currentSid

        $wrongOwnerChild = Start-Process -FilePath $trustedPowerShell -ArgumentList @(
          '-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 60') -PassThru -WindowStyle Hidden
        $wrongCandidate = @(Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $wrongOwnerChild.Id) -EA Stop)
        if ($wrongCandidate.Count -ne 1) { throw 'wrong-owner fixture process inventory failed' }
        $wrongOwnerBlocked = $false
        try {
          $null = Stop-FixerOwnedProcessBySid -Candidate $wrongCandidate[0] -ExpectedSid '${domainSid}'
        } catch { $wrongOwnerBlocked = $true }
        $wrongOwnerChild.Refresh()
        [pscustomobject]@{
          exactOutcome = $exactOutcome
          exactExited = [bool]$exactChild.HasExited
          wrongOwnerBlocked = $wrongOwnerBlocked
          wrongOwnerSurvived = -not [bool]$wrongOwnerChild.HasExited
        } | ConvertTo-Json -Compress
      } finally {
        foreach ($fixtureChild in @($exactChild,$wrongOwnerChild)) {
          if ($null -ne $fixtureChild) {
            try { $fixtureChild.Refresh(); if (-not $fixtureChild.HasExited) { $fixtureChild.Kill(); $null = $fixtureChild.WaitForExit(2000) } } catch {}
            $fixtureChild.Dispose()
          }
        }
      }
    `, { timeout: 30000 });
    assert.equal(processCustodyFixture.status, 0,
      String(processCustodyFixture.stderr || 'retained-process-handle fixture failed'));
    assert.deepEqual(JSON.parse(String(processCustodyFixture.stdout || '').trim()), {
      exactOutcome: 'TERMINATED', exactExited: true,
      wrongOwnerBlocked: true, wrongOwnerSurvived: true
    }, 'retained Process custody kills only the refreshed exact SID and preserves a different-SID process');

    // Core 7 has a different PSHOME from the product compatibility host.
    // Bind this read-only absent-account probe to the original OS module;
    // later account effects remain restricted to the synthetic fixture module.
    const trustedLocalAccountsRoot = path.win32.join(windowsTools.resolveSystemRoot(),
      'System32', 'WindowsPowerShell', 'v1.0', 'Modules', 'Microsoft.PowerShell.LocalAccounts');
    const trustedModuleProbe = executeProductPowerShell(
      exactDeleteContext.exactSidLocalUserDeleteScript(oldSid, '__fixer_fixture_absent__', trustedLocalAccountsRoot));
    const trustedModuleReceipt = JSON.parse(String(trustedModuleProbe.stdout || '').trim());
    assert.equal(trustedModuleReceipt.pre, 'mismatch',
      'the native fixture loads production LocalAccounts commands from the explicit trusted OS module tree');

    const fakeLocalAccountsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fixer-localaccounts-'));
    try {
      const fakeLocalAccountsVersion = path.join(fakeLocalAccountsRoot, '1.0.0.0');
      fs.mkdirSync(fakeLocalAccountsVersion);
      fs.writeFileSync(path.join(fakeLocalAccountsVersion, 'Microsoft.PowerShell.LocalAccounts.psm1'), `
        $script:oldSidText = '${oldSid}'
        $script:newSidText = '${newSid}'
        $script:users = @([pscustomobject]@{
          Name = 'user1'
          SID = [System.Security.Principal.SecurityIdentifier]::new($script:oldSidText)
          Enabled = [bool]($env:FIXER_TEST_ACCOUNT_DISABLED -ne '1')
        })
        function Get-LocalUser {
          [CmdletBinding()]
          param()
          return @($script:users)
        }
        function Remove-LocalUser {
          [CmdletBinding(SupportsShouldProcess=$true)]
          param([Parameter(Mandatory=$true)][System.Security.Principal.SecurityIdentifier[]]$SID)
          $requested = [string]$SID[0].Value
          if ($requested -ine $script:oldSidText) { throw 'fixture received a non-target SID' }
          $script:users = @([pscustomobject]@{
            Name = 'user1'
            SID = [System.Security.Principal.SecurityIdentifier]::new($script:newSidText)
          })
          throw 'fixture old SID no longer exists'
        }
        function Disable-LocalUser {
          [CmdletBinding(SupportsShouldProcess=$true)]
          param([Parameter(Mandatory=$true)][System.Security.Principal.SecurityIdentifier[]]$SID)
          if ($SID.Count -ne 1 -or [string]$SID[0].Value -ine $script:oldSidText) {
            throw 'fixture received a non-target account'
          }
          $script:users[0].Enabled = $false
        }
        Export-ModuleMember -Function Get-LocalUser,Remove-LocalUser,Disable-LocalUser
      `, 'utf8');
      fs.writeFileSync(path.join(fakeLocalAccountsVersion, 'Microsoft.PowerShell.LocalAccounts.psd1'), `@{
        RootModule = 'Microsoft.PowerShell.LocalAccounts.psm1'
        ModuleVersion = '1.0.0'
        GUID = '8aa1a81d-fd55-4ed2-934c-179b9a42c09d'
        FunctionsToExport = @('Get-LocalUser','Remove-LocalUser','Disable-LocalUser')
        CmdletsToExport = @()
        VariablesToExport = @()
        AliasesToExport = @()
      }`, 'utf8');
      const raceDeleteScript = exactDeleteContext.exactSidLocalUserDeleteScript(
        oldSid, 'user1', fakeLocalAccountsRoot);
      const sidDisableScript = exactDeleteContext.exactSidLocalUserDisableScript(
        oldSid, 'user1', fakeLocalAccountsRoot);
      const sidDisable = executeProductPowerShell(sidDisableScript);
      assert.equal(sidDisable.status, 0, String(sidDisable.stderr || 'exact-SID disable fixture failed'));
      assert.equal(exactDeleteContext.exactSidLocalUserDisableProved({
        code: sidDisable.status,
        timedOut: false,
        stdout: String(sidDisable.stdout || '')
      }), true, 'the production helper disables and reads back only the exact local SID through trusted commands');
      const sidDisableRetry = executeProductPowerShell(sidDisableScript, {
        env: { ...process.env, FIXER_TEST_ACCOUNT_DISABLED: '1' }
      });
      assert.equal(exactDeleteContext.exactSidLocalUserDisableProved({
        code: sidDisableRetry.status,
        timedOut: false,
        stdout: String(sidDisableRetry.stdout || '')
      }), true, 'an already-disabled exact SID is a proved idempotent retry');
      const sidDeleteRace = executeProductPowerShell(raceDeleteScript);
      assert.equal(sidDeleteRace.status, 1, 'a same-name replacement makes exact-SID deletion fail closed');
      assert.deepEqual(JSON.parse(String(sidDeleteRace.stdout || '').trim()), {
        marker: 'FIXER_LOCAL_USER_DELETE_V1',
        pre: 'exact',
        deletion: 'failed',
        expectedSidPost: 'absent',
        namePost: 'replacement'
      }, 'the production deletion script preserves and reports the replacement SID without selecting it by name');
    } finally {
      fs.rmSync(fakeLocalAccountsRoot, { recursive: true, force: true });
    }

    const executeMalformedProfileTarget = (profileState, receiptState = 'absent') => {
      const itemExpression = profileState === 'missing'
        ? '[pscustomobject]@{}'
        : `[pscustomobject]@{ ProfileImagePath = '${profileState === 'safe' ? 'C:\\Users\\user1' : ''}' }`;
      const receiptSetup = receiptState === 'valid'
        ? `$fixtureReceipt = [ordered]@{
            marker = 'FIXER_PROFILE_QUARANTINE_V1'
            phase = 'moving'
            originalPath = 'C:\\Users\\user1'
            quarantinePath = 'C:\\Users\\.1132-fixer-quarantine-00112233445566778899aabbccddeeff'
            stableIdentity = '0000000000000001:00112233445566778899AABBCCDDEEFF'
          } | ConvertTo-Json -Compress`
        : (receiptState === 'blank' ? "$fixtureReceipt = '   '" : '');
      const receiptAdd = receiptState === 'absent'
        ? ''
        : '$item | Add-Member -NotePropertyName FixerProfileQuarantineV1 -NotePropertyValue $fixtureReceipt';
      const child = executeProductPowerShell(`
          $ErrorActionPreference = 'Stop'
          ${profileRecoveryHelper}
          ${profileInventoryGuard}
          ${receiptSetup}
          $script:identityCalls = 0
          function Get-ChildItem {
            [CmdletBinding()] param([string]$LiteralPath)
            [pscustomobject]@{ PSChildName = '${oldSid}'; PSPath = 'fixture-key' }
          }
          function Get-ItemProperty {
            [CmdletBinding()] param([string]$LiteralPath)
            $item = ${itemExpression}
            ${receiptAdd}
            $item
          }
          function Get-FixerProfilePathIdentity { param([string]$Path) $script:identityCalls++; throw 'must not inspect malformed target' }
          function Assert-FixerProfilePathIdentity { param() throw 'must not inspect malformed target' }
          $plan = @([pscustomobject]@{
            keyName = '${oldSid}'
            profileImagePath = 'C:\\Users\\user1'
            profileImagePathPresent = $true
            pathExists = $true
            stableIdentity = '0000000000000001:00112233445566778899AABBCCDDEEFF'
            resolvedPath = 'C:\\Users\\user1'
          })
          $blocked = $false
          $reason = ''
          try { $null = Assert-FixerProfileInventory -Plan $plan -ExpectedSid '${oldSid}' -Base 'fixture-base' }
          catch { $blocked = $true; $reason = [string]$_.Exception.Message }
          [pscustomobject]@{ blocked = $blocked; identityCalls = $script:identityCalls; reason = $reason } | ConvertTo-Json -Compress
        `);
      assert.equal(child.status, 0, String(child.stderr || 'PowerShell malformed-profile fixture failed'));
      return JSON.parse(String(child.stdout || '').trim());
    };
    assert.deepEqual(executeMalformedProfileTarget('blank'), {
      blocked: true, identityCalls: 0, reason: 'exact-SID ProfileImagePath is missing or blank'
    },
      'the production mutation guard rejects a blank exact-SID ProfileImagePath before any identity or mutation call');
    assert.deepEqual(executeMalformedProfileTarget('missing'), {
      blocked: true, identityCalls: 0, reason: 'exact-SID ProfileImagePath is missing or blank'
    },
      'the production mutation guard rejects a missing exact-SID ProfileImagePath before any identity or mutation call');
    for (const profileState of ['blank', 'missing']) {
      assert.deepEqual(executeMalformedProfileTarget(profileState, 'valid'), {
        blocked: true, identityCalls: 0, reason: 'profile quarantine receipt has no exact-SID path authority'
      }, `a recovery receipt cannot authorize a ${profileState} exact-SID ProfileImagePath`);
    }
    assert.deepEqual(executeMalformedProfileTarget('safe', 'blank'), {
      blocked: true, identityCalls: 0, reason: 'profile quarantine receipt is malformed'
    }, 'a present blank quarantine receipt fails closed before identity or mutation');

    // The two fixtures below create and rename real folders under C:\Users.
    // Windows allows that only to an elevated process. On a host that is
    // not elevated they are reported NOT RUN with the reason; they are not
    // run to an assertion that reads like a product defect (issue 264).
    // CI must run them: a non-elevated CI host fails above.
    // (The block keeps its original indentation: it is mostly PowerShell text.)
    elevatedFixtures: {
    if (!nativeElevated) {
      elevatedFixturesNotRun = NOT_ELEVATED_REASON;
      console.log(`packaged-runtime-smoke: NOT RUN profile identity and cleanup fixtures (${NOT_ELEVATED_REASON})`);
      break elevatedFixtures;
    }
    const identityFixture = executeProductPowerShell(`
        $ErrorActionPreference = 'Stop'
        function Test-FixerExpectedIdentityIOException {
          [CmdletBinding(DefaultParameterSetName='Action')]
          param(
            [Parameter(Mandatory=$true, ParameterSetName='Action')][scriptblock]$Action,
            [Parameter(Mandatory=$true, ParameterSetName='Method')][System.Reflection.MethodInfo]$Method,
            [Parameter(Mandatory=$true, ParameterSetName='Method')][object[]]$Arguments,
            [Parameter(Mandatory=$true)][string]$Reason
          )
          try {
            if ($PSCmdlet.ParameterSetName -ceq 'Method') {
              $null = $Method.Invoke($null, $Arguments)
            } else {
              & $Action
            }
            return $false
          } catch {
            $failure = $_.Exception
            for ($depth = 0; $depth -lt 8 -and $null -ne $failure; $depth++) {
              if ($failure -is [System.IO.IOException] -and
                  [string]$failure.Message -ceq $Reason) {
                return $true
              }
              $nextFailure = $failure.InnerException
              if ($null -eq $nextFailure -or [object]::ReferenceEquals($failure, $nextFailure)) { break }
              $failure = $nextFailure
            }
            throw
          }
        }
        $root = ''
        $fixtureTemp = ''
        $fixturePrefix = ''
        $bound = ''
        $boundLeaf = ''
        $plannedQuarantinePath = ''
        $plannedQuarantineLeaf = ''
        $lease = $null
        $rootOwned = $false
        $boundOwned = $false
        $quarantineOwned = $false
        $quarantineMoveObserved = $false
        $negativeJunction = ''
        $negativeFile = ''
        $negativeJunctionOwned = $false
        $negativeFileOwned = $false
        $usersRoot = [IO.Path]::GetFullPath('C:\\Users').TrimEnd([char]92)
        $fixerSourceParentIsUsersRoot = $false
        $fixerDestinationParentIsUsersRoot = $false
        $fixerDestinationLeafValid = $false
        $fixerDestinationCharCount = 0
        $phase = 'identity-helper-load'
        try {
          ${profileIdentityHelper}
          $phase = 'recovery-helper-load'
          ${profileRecoveryHelper}
          $phase = 'root-create'
          $fixtureId = [Guid]::NewGuid().ToString('N')
          $fixturePrefix = 'fixer-profile-identity-' + $fixtureId
          $fixtureTemp = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Temp'
          $root = Join-Path $fixtureTemp $fixturePrefix
          if ([IO.Directory]::Exists($root) -or [IO.File]::Exists($root)) {
            throw 'identity fixture scratch collision'
          }
          $null = New-Item -ItemType Directory -Path $root
          $rootOwned = $true
          $phase = 'fixture-paths'
          $target = Join-Path $root 'user1'
          $moved = Join-Path $root 'user1-original'
          $junction = Join-Path $root 'user1.CONTOSO'
          $vanishing = Join-Path $root 'vanishing-profile'
          $vanished = Join-Path $root 'vanished-profile'
          $boundLeaf = 'fixer-profile-identity-bound-' + $fixtureId
          $bound = Join-Path $usersRoot $boundLeaf
          $unrelated = Join-Path $root 'unrelated'
          $phase = 'baseline-identity'
          $null = New-Item -ItemType Directory -Path $target -Force
          [IO.File]::WriteAllText((Join-Path $target 'old-sentinel.txt'), 'old')
          $first = Get-FixerProfilePathIdentity -Path $target

          $null = New-Item -ItemType Junction -Path $junction -Target $target
          $junctionRejected = $false
          try { $null = Get-FixerProfilePathIdentity -Path $junction } catch { $junctionRejected = $true }
          $renameFlags = [System.Reflection.BindingFlags]::NonPublic -bor
            [System.Reflection.BindingFlags]::Static
          $renameParameterTypes = [Type[]]@(
            [Microsoft.Win32.SafeHandles.SafeFileHandle], [string])
          $renameMethod = [FixerProfileIdentityV1].GetMethod(
            'RenameByHandle', $renameFlags, $null, $renameParameterTypes, $null)
          if ($null -eq $renameMethod) { throw 'identity fixture rename contract mismatch' }
          $invalidSourceHandle = [Microsoft.Win32.SafeHandles.SafeFileHandle]::new([IntPtr](-1), $false)
          try {
            $renameArguments = [object[]]::new(2)
            $renameArguments[0] = [Microsoft.Win32.SafeHandles.SafeFileHandle]$invalidSourceHandle
            $renameArguments[1] = [string][IO.Path]::GetPathRoot($usersRoot)
            $renameEmptyLeafBlocked = Test-FixerExpectedIdentityIOException -Reason 'profile quarantine destination is invalid' -Method $renameMethod -Arguments $renameArguments
          } finally {
            $invalidSourceHandle.Dispose()
          }
          [IO.Directory]::Delete($junction, $false)

          $device = [string]([char]92) + [char]92 + '?' + [char]92 + $target
          $deviceRejected = $false
          try { $null = Get-FixerProfilePathIdentity -Path $device } catch { $deviceRejected = $true }

          Move-Item -LiteralPath $target -Destination $moved -EA Stop
          $null = New-Item -ItemType Directory -Path $target -Force
          [IO.File]::WriteAllText((Join-Path $target 'new-sentinel.txt'), 'new')
          $replacement = Get-FixerProfilePathIdentity -Path $target
          $driftBlocked = $false
          try {
            $null = Assert-FixerProfilePathIdentity -Path $target -ExpectedExists $true -ExpectedIdentity $first.stableIdentity -ExpectedResolvedPath $first.resolvedPath
          } catch { $driftBlocked = $true }

          $null = New-Item -ItemType Directory -Path $vanishing -Force
          $vanishingIdentity = Get-FixerProfilePathIdentity -Path $vanishing
          Move-Item -LiteralPath $vanishing -Destination $vanished -EA Stop
          $missingIdentityBlocked = $false
          try {
            $null = Assert-FixerProfilePathIdentity -Path $vanishing -ExpectedExists $true -ExpectedIdentity $vanishingIdentity.stableIdentity -ExpectedResolvedPath $vanishingIdentity.resolvedPath
          } catch { $missingIdentityBlocked = $true }

          if ([IO.Directory]::Exists($bound) -or [IO.File]::Exists($bound)) {
            throw 'identity fixture profile collision'
          }
          $fixerSourceParentIsUsersRoot = [string]::Equals(
            [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($bound)).TrimEnd([char]92),
            $usersRoot, [System.StringComparison]::OrdinalIgnoreCase)
          if (-not $fixerSourceParentIsUsersRoot) { throw 'identity fixture source parent mismatch' }
          $null = New-Item -ItemType Directory -Path $bound
          $boundOwned = $true
          $null = New-Item -ItemType Directory -Path $unrelated -Force
          [IO.File]::WriteAllText((Join-Path $bound 'verified-sentinel.txt'), 'verified')
          [IO.File]::WriteAllText((Join-Path $unrelated 'unrelated-sentinel.txt'), 'unrelated')
          $phase = 'alias-identity'
          $boundIdentity = Get-FixerProfilePathIdentity -Path $bound
          $wrongIdentityBlocked = $false
          try {
            $badLease = [FixerProfileIdentityV1]::AcquireQuarantineLease($bound, $first.stableIdentity, $boundIdentity.resolvedPath)
            $badLease.Dispose()
          } catch { $wrongIdentityBlocked = $true }
          $phase = 'lease-acquire'
          $lease = [FixerProfileIdentityV1]::AcquireQuarantineLease(
            $bound, $boundIdentity.stableIdentity, $boundIdentity.resolvedPath)
          $leaseOriginalPath = [string]$lease.OriginalPath
          $quarantinePath = ''
          try {
            $plannedQuarantinePath = [string]$lease.PlannedQuarantinePath
            $plannedQuarantineLeaf = [IO.Path]::GetFileName($plannedQuarantinePath)
            $fixerSourceParentIsUsersRoot = [string]::Equals(
              [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($leaseOriginalPath)).TrimEnd([char]92),
              $usersRoot, [System.StringComparison]::OrdinalIgnoreCase)
            $fixerDestinationParentIsUsersRoot = [string]::Equals(
              [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($plannedQuarantinePath)).TrimEnd([char]92),
              $usersRoot, [System.StringComparison]::OrdinalIgnoreCase)
            $fixerDestinationLeafValid = [bool]($plannedQuarantineLeaf -cmatch
              '^[.]1132-fixer-quarantine-[0-9a-f]{32}$')
            $fixerDestinationCharCount = [int]$plannedQuarantinePath.Length
            if (-not $fixerSourceParentIsUsersRoot -or -not $fixerDestinationParentIsUsersRoot -or
                -not $fixerDestinationLeafValid) {
              throw 'identity fixture quarantine geometry mismatch'
            }
            $phase = 'recovery-before-rename'
            $recoveryJson = [ordered]@{
              marker = 'FIXER_PROFILE_QUARANTINE_V1'
              phase = 'moving'
              originalPath = $leaseOriginalPath
              quarantinePath = $plannedQuarantinePath
              stableIdentity = $boundIdentity.stableIdentity
            } | ConvertTo-Json -Compress
            $recoveryItem = [pscustomobject]@{
              ProfileImagePath = $leaseOriginalPath
              FixerProfileQuarantineV1 = $recoveryJson
            }
            $preRenameRecovered = Resolve-FixerProfileInventoryPath -Item $recoveryItem -KeyName '${oldSid}' -ExpectedSid '${oldSid}'
            $phase = 'quarantine-call'
            $quarantinePath = $lease.Quarantine()
            $phase = 'quarantine-returned'
            $quarantineMoveObserved = $true
            $boundOwned = $false
            $quarantineOwned = $true
            $fixerStaticFlags = [System.Reflection.BindingFlags]::NonPublic -bor
              [System.Reflection.BindingFlags]::Static
            $fixerInstanceFlags = [System.Reflection.BindingFlags]::NonPublic -bor
              [System.Reflection.BindingFlags]::Instance
            $leaseHandleField = $lease.GetType().GetField('handle', $fixerInstanceFlags)
            $stateProofParameterTypes = [Type[]]@(
              [Microsoft.Win32.SafeHandles.SafeFileHandle], [string], [string], [string])
            $stateProofMethod = [FixerProfileIdentityV1].GetMethod(
              'RequireQuarantinedState', $fixerStaticFlags, $null,
              $stateProofParameterTypes, $null)
            if ($null -eq $leaseHandleField -or $null -eq $stateProofMethod) {
              throw 'identity fixture reflection contract mismatch'
            }
            $leaseHandle = $leaseHandleField.GetValue($lease)
            $stateProofArguments = [object[]]::new(4)
            $stateProofArguments[0] = [Microsoft.Win32.SafeHandles.SafeFileHandle]$leaseHandle
            $stateProofArguments[1] = [string]$boundIdentity.stableIdentity
            $stateProofArguments[2] = [string]$leaseOriginalPath
            $stateProofArguments[3] = [string]$quarantinePath
            $phase = 'quarantine-stale-held-proof'
            $null = $stateProofMethod.Invoke($null, $stateProofArguments)
            $staleHeldPathAccepted = $true

            $phase = 'quarantine-wrong-identity-proof'
            $stateProofArguments[1] = [string]$first.stableIdentity
            $wrongStateIdentityBlocked = Test-FixerExpectedIdentityIOException -Reason 'receipt-identity' -Method $stateProofMethod -Arguments $stateProofArguments

            $phase = 'quarantine-wrong-destination-proof'
            $stateProofArguments[1] = [string]$boundIdentity.stableIdentity
            $stateProofArguments[3] = [string][IO.Path]::GetFullPath([string]$unrelated)
            $wrongDestinationBlocked = Test-FixerExpectedIdentityIOException -Reason 'receipt-identity' -Method $stateProofMethod -Arguments $stateProofArguments

            $phase = 'quarantine-reparse-proof'
            $negativeJunction = Join-Path $root 'negative-destination-junction'
            $null = New-Item -ItemType Junction -Path $negativeJunction -Target $unrelated
            $negativeJunctionOwned = $true
            $stateProofArguments[3] = [string][IO.Path]::GetFullPath([string]$negativeJunction)
            $reparseDestinationBlocked = Test-FixerExpectedIdentityIOException -Reason 'profile path contains a reparse point' -Method $stateProofMethod -Arguments $stateProofArguments
            [IO.Directory]::Delete($negativeJunction, $false)
            $negativeJunctionOwned = $false

            $phase = 'quarantine-missing-destination-proof'
            $missingDestination = Join-Path $root 'negative-missing-destination'
            $stateProofArguments[3] = [string][IO.Path]::GetFullPath([string]$missingDestination)
            $missingDestinationBlocked = Test-FixerExpectedIdentityIOException -Reason 'receipt-destination-absent' -Method $stateProofMethod -Arguments $stateProofArguments

            $phase = 'quarantine-inspection-failure-proof'
            $negativeFile = Join-Path $root 'negative-destination-file'
            [IO.File]::WriteAllText($negativeFile, 'negative')
            $negativeFileOwned = $true
            $stateProofArguments[3] = [string][IO.Path]::GetFullPath([string]$negativeFile)
            $inspectionFailureBlocked = Test-FixerExpectedIdentityIOException -Reason 'profile path is not a directory' -Method $stateProofMethod -Arguments $stateProofArguments
            [IO.File]::Delete($negativeFile)
            $negativeFileOwned = $false
            $verifiedAfterNegatives = Get-FixerProfilePathIdentity -Path $quarantinePath
            $negativeProofsPreserved = [bool](
              [IO.File]::Exists((Join-Path $quarantinePath 'verified-sentinel.txt')) -and
              [IO.File]::Exists((Join-Path $unrelated 'unrelated-sentinel.txt')) -and
              $verifiedAfterNegatives.stableIdentity -ceq $boundIdentity.stableIdentity)
            $phase = 'replacement-create'
            $null = New-Item -ItemType Directory -Path $leaseOriginalPath
            $boundOwned = $true
            $phase = 'replacement-write'
            [IO.File]::WriteAllText((Join-Path $leaseOriginalPath 'replacement-sentinel.txt'), 'replacement')
            $movedSentinelPresent = [IO.File]::Exists((Join-Path $quarantinePath 'verified-sentinel.txt'))
            $phase = 'recovery-after-rename'
            $recoveredPath = Resolve-FixerProfileInventoryPath -Item $recoveryItem -KeyName '${oldSid}' -ExpectedSid '${oldSid}'
            $deletingJson = [ordered]@{
              marker = 'FIXER_PROFILE_QUARANTINE_V1'
              phase = 'deleting'
              originalPath = $leaseOriginalPath
              quarantinePath = $plannedQuarantinePath
              stableIdentity = $boundIdentity.stableIdentity
            } | ConvertTo-Json -Compress
            $deletingItem = [pscustomobject]@{
              ProfileImagePath = $quarantinePath
              FixerProfileQuarantineV1 = $deletingJson
            }
            $deleteReadyRecovered = Resolve-FixerProfileInventoryPath -Item $deletingItem -KeyName '${oldSid}' -ExpectedSid '${oldSid}'
            $phase = 'handle-delete-original-reappearance'
            $originalReappearanceBlocked = Test-FixerExpectedIdentityIOException -Reason 'receipt-original-present' -Action {
              $lease.DeleteEmpty()
            }
            $originalReappearancePreservedQuarantine = [bool](
              [IO.File]::Exists((Join-Path $quarantinePath 'verified-sentinel.txt')) -and
              -not [bool]$lease.DeleteProved)
            $originalReappearancePreservedReplacement = [IO.File]::Exists(
              (Join-Path $leaseOriginalPath 'replacement-sentinel.txt'))
            [IO.File]::Delete((Join-Path $leaseOriginalPath 'replacement-sentinel.txt'))
            [IO.Directory]::Delete($leaseOriginalPath, $false)
            $boundOwned = $false
            Remove-Item -LiteralPath (Join-Path $quarantinePath 'verified-sentinel.txt') -Force -EA Stop
            $phase = 'handle-delete'
            $lease.DeleteEmpty()
            $deleteProved = [bool]$lease.DeleteProved
            if ($deleteProved) { $quarantineOwned = $false }
            $phase = 'recovery-after-delete'
            $deleteCompleteRecovered = Resolve-FixerProfileInventoryPath -Item $deletingItem -KeyName '${oldSid}' -ExpectedSid '${oldSid}'
            $phase = 'replacement-recreate'
            $null = New-Item -ItemType Directory -Path $leaseOriginalPath
            $boundOwned = $true
            [IO.File]::WriteAllText((Join-Path $leaseOriginalPath 'replacement-sentinel.txt'), 'replacement')

            $missingOriginal = Join-Path $root 'missing-original'
            $missingQuarantine = Join-Path $root '.1132-fixer-quarantine-ffeeddccbbaa99887766554433221100'
            $movingMissingJson = [ordered]@{
              marker = 'FIXER_PROFILE_QUARANTINE_V1'
              phase = 'moving'
              originalPath = $missingOriginal
              quarantinePath = $missingQuarantine
              stableIdentity = $boundIdentity.stableIdentity
            } | ConvertTo-Json -Compress
            $movingMissingBlocked = $false
            try {
              $null = Resolve-FixerProfileInventoryPath -Item ([pscustomobject]@{
                ProfileImagePath = $missingOriginal
                FixerProfileQuarantineV1 = $movingMissingJson
              }) -KeyName '${oldSid}' -ExpectedSid '${oldSid}'
            } catch { $movingMissingBlocked = $true }
            $null = New-Item -ItemType Directory -Path $quarantinePath
            $quarantineOwned = $true
            $wrongQuarantineBlocked = $false
            try {
              $null = Resolve-FixerProfileInventoryPath -Item $deletingItem -KeyName '${oldSid}' -ExpectedSid '${oldSid}'
            } catch { $wrongQuarantineBlocked = $true }
            [IO.Directory]::Delete($quarantinePath, $false)
            $quarantineOwned = $false
          } finally {
            if (-not $quarantineMoveObserved -and $null -ne $lease -and
                -not [string]::IsNullOrEmpty([string]$lease.QuarantinePath) -and
                [string]$lease.QuarantinePath -ieq $plannedQuarantinePath) {
              $quarantineMoveObserved = $true
              $boundOwned = $false
              $quarantineOwned = $true
            }
            $lease.Dispose()
          }
          $phase = 'evidence'
          $boundReplacement = Get-FixerProfilePathIdentity -Path $leaseOriginalPath

          [pscustomobject]@{
            exactPresent = [bool]$first.pathExists
            exactIdentity = [bool]($first.stableIdentity -match '^[0-9A-F]{16}:[0-9A-F]{32}$')
            junctionRejected = $junctionRejected
            renameEmptyLeafBlocked = $renameEmptyLeafBlocked
            deviceRejected = $deviceRejected
            driftBlocked = $driftBlocked
            missingIdentityBlocked = $missingIdentityBlocked
            identityChanged = [bool]($first.stableIdentity -cne $replacement.stableIdentity)
            oldSentinelPresent = [IO.File]::Exists((Join-Path $moved 'old-sentinel.txt'))
            newSentinelPresent = [IO.File]::Exists((Join-Path $target 'new-sentinel.txt'))
            wrongIdentityBlocked = $wrongIdentityBlocked
            staleHeldPathAccepted = $staleHeldPathAccepted
            wrongStateIdentityBlocked = $wrongStateIdentityBlocked
            wrongDestinationBlocked = $wrongDestinationBlocked
            reparseDestinationBlocked = $reparseDestinationBlocked
            missingDestinationBlocked = $missingDestinationBlocked
            inspectionFailureBlocked = $inspectionFailureBlocked
            negativeProofsPreserved = $negativeProofsPreserved
            originalReappearanceBlocked = $originalReappearanceBlocked
            originalReappearancePreservedQuarantine = $originalReappearancePreservedQuarantine
            originalReappearancePreservedReplacement = $originalReappearancePreservedReplacement
            handleDeleteProved = $deleteProved
            nonEmptyObjectMoved = $movedSentinelPresent
            plannedPathUsed = [bool]($plannedQuarantinePath -ieq $quarantinePath)
            receiptAuthenticatedBeforeRename = [bool]([string]$preRenameRecovered.profileImagePath -ieq $leaseOriginalPath)
            receiptRecoveredMovedIdentity = [bool]([string]$recoveredPath.profileImagePath -ieq $quarantinePath)
            deleteReceiptRecoveredIdentity = [bool]([string]$deleteReadyRecovered.profileImagePath -ieq $quarantinePath -and
              -not [bool]$deleteReadyRecovered.recoveryCompleted)
            deleteReceiptRecoveredAbsence = [bool]([string]$deleteCompleteRecovered.profileImagePath -ieq $quarantinePath -and
              [bool]$deleteCompleteRecovered.recoveryCompleted)
            movingMissingBlocked = $movingMissingBlocked
            wrongQuarantineBlocked = $wrongQuarantineBlocked
            quarantineAbsent = -not [IO.Directory]::Exists($quarantinePath)
            replacementSurvived = [IO.File]::Exists((Join-Path $leaseOriginalPath 'replacement-sentinel.txt'))
            replacementIdentityChanged = [bool]($boundReplacement.stableIdentity -cne $boundIdentity.stableIdentity)
            unrelatedSurvived = [IO.File]::Exists((Join-Path $unrelated 'unrelated-sentinel.txt'))
            sourceParentIsUsersRoot = $fixerSourceParentIsUsersRoot
            destinationParentIsUsersRoot = $fixerDestinationParentIsUsersRoot
            destinationLeafValid = $fixerDestinationLeafValid
          } | ConvertTo-Json -Compress
        } catch {
          ${identityFixtureFailureReceipt}
          exit 1
        } finally {
          if ($null -ne $lease) {
            try { $lease.Dispose() } catch {}
          }
          if ($negativeJunctionOwned -and -not [string]::IsNullOrWhiteSpace($negativeJunction) -and
              [IO.Directory]::Exists($negativeJunction)) {
            try {
              [IO.Directory]::Delete($negativeJunction, $false)
              $negativeJunctionOwned = $false
            } catch {}
          }
          if ($negativeFileOwned -and -not [string]::IsNullOrWhiteSpace($negativeFile) -and
              [IO.File]::Exists($negativeFile)) {
            try {
              [IO.File]::Delete($negativeFile)
              $negativeFileOwned = $false
            } catch {}
          }
          foreach ($ownedPath in @(
            [pscustomobject]@{ Path = $bound; Parent = $usersRoot; Leaf = $boundLeaf; Allowed = $boundOwned },
            [pscustomobject]@{ Path = $plannedQuarantinePath; Parent = $usersRoot; Leaf = $plannedQuarantineLeaf; Allowed = ($quarantineOwned -and $fixerDestinationLeafValid) }
          )) {
            if ([bool]$ownedPath.Allowed -and
                -not [string]::IsNullOrWhiteSpace([string]$ownedPath.Path) -and
                -not [string]::IsNullOrWhiteSpace([string]$ownedPath.Leaf) -and
                (Test-Path -LiteralPath ([string]$ownedPath.Path))) {
              $ownedFull = [IO.Path]::GetFullPath([string]$ownedPath.Path)
              $ownedParent = [IO.Path]::GetDirectoryName($ownedFull).TrimEnd([char]92)
              $ownedLeaf = [IO.Path]::GetFileName($ownedFull)
              if ([string]::Equals($ownedParent, [string]$ownedPath.Parent,
                    [System.StringComparison]::OrdinalIgnoreCase) -and
                  $ownedLeaf -ceq [string]$ownedPath.Leaf) {
                Remove-Item -LiteralPath $ownedFull -Recurse -Force -EA SilentlyContinue
              }
            }
          }
          if ($rootOwned -and -not $negativeJunctionOwned -and -not $negativeFileOwned -and
              -not [string]::IsNullOrWhiteSpace($root) -and
              -not [string]::IsNullOrWhiteSpace($fixturePrefix) -and
              (Test-Path -LiteralPath $root)) {
            $rootFull = [IO.Path]::GetFullPath($root)
            $rootParent = [IO.Path]::GetDirectoryName($rootFull).TrimEnd([char]92)
            if ([string]::Equals($rootParent, [IO.Path]::GetFullPath($fixtureTemp).TrimEnd([char]92),
                  [System.StringComparison]::OrdinalIgnoreCase) -and
                [IO.Path]::GetFileName($rootFull) -ceq $fixturePrefix) {
              Remove-Item -LiteralPath $rootFull -Recurse -Force -EA SilentlyContinue
            }
          }
        }
      `, { timeout: 30000 });
    assert.equal(identityFixture.status, 0,
      String(identityFixture.stdout || identityFixture.stderr || 'PowerShell identity fixture failed').trim());
    const identityEvidence = JSON.parse(String(identityFixture.stdout || '').trim());
    assert.deepEqual(identityEvidence, {
      exactPresent: true,
      exactIdentity: true,
      junctionRejected: true,
      renameEmptyLeafBlocked: true,
      deviceRejected: true,
      driftBlocked: true,
      missingIdentityBlocked: true,
      identityChanged: true,
      oldSentinelPresent: true,
      newSentinelPresent: true,
      wrongIdentityBlocked: true,
      staleHeldPathAccepted: true,
      wrongStateIdentityBlocked: true,
      wrongDestinationBlocked: true,
      reparseDestinationBlocked: true,
      missingDestinationBlocked: true,
      inspectionFailureBlocked: true,
      negativeProofsPreserved: true,
      originalReappearanceBlocked: true,
      originalReappearancePreservedQuarantine: true,
      originalReappearancePreservedReplacement: true,
      handleDeleteProved: true,
      nonEmptyObjectMoved: true,
      plannedPathUsed: true,
      receiptAuthenticatedBeforeRename: true,
      receiptRecoveredMovedIdentity: true,
      deleteReceiptRecoveredIdentity: true,
      deleteReceiptRecoveredAbsence: true,
      movingMissingBlocked: true,
      wrongQuarantineBlocked: true,
      quarantineAbsent: true,
      replacementSurvived: true,
      replacementIdentityChanged: true,
      unrelatedSurvived: true,
      sourceParentIsUsersRoot: true,
      destinationParentIsUsersRoot: true,
      destinationLeafValid: true
    }, 'native handle custody quarantines and deletes only the verified object while replacement and unrelated trees survive');

    const cleanupFixtureScript = forceDiagnostic => `
        $ErrorActionPreference = 'Stop'
        ${profileIdentityHelper}
        ${removeProfileHelper}
        function Resolve-FixerTool {
          param([string]$Name)
          $candidate = Join-Path (Join-Path $env:SystemRoot 'System32') $Name
          if (-not [IO.File]::Exists($candidate)) { throw 'fixture tool missing' }
          return $candidate
        }
        function Test-FixerFixtureEntryPresent {
          param([string]$Path)
          try {
            $entry = Get-Item -LiteralPath $Path -Force -EA Stop
            return [bool]($null -ne $entry)
          } catch [System.Management.Automation.ItemNotFoundException] {
            return $false
          } catch [System.IO.FileNotFoundException] {
            return $false
          } catch [System.IO.DirectoryNotFoundException] {
            return $false
          } catch {
            return $true
          }
        }
        $usersRoot = [IO.Path]::GetFullPath('C:\\Users').TrimEnd([char]92)
        $fixtureTemp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([char]92)
        $fixtureId = [Guid]::NewGuid().ToString('N')
        $fixturePrefix = 'fixer-profile-cleanup-' + $fixtureId
        $root = Join-Path $fixtureTemp $fixturePrefix
        $profileLeaf = $fixturePrefix
        $profile = Join-Path $usersRoot $profileLeaf
        $unrelated = Join-Path $root 'unrelated'
        $outsideLink = Join-Path $profile 'outside-link'
        $privatePath = ''
        $plannedQuarantinePath = ''
        $plannedQuarantineLeaf = ''
        $lease = $null
        $rootOwned = $false
        $profileOwned = $false
        $quarantineOwned = $false
        $quarantineMoveObserved = $false
        $phase = 'cleanup-init'
        $fixerSourceParentIsUsersRoot = $false
        $fixerDestinationParentIsUsersRoot = $false
        $fixerDestinationLeafValid = $false
        $fixerDestinationCharCount = 0
        $forceDiagnostic = ${forceDiagnostic ? '$true' : '$false'}
        try {
          if ($forceDiagnostic) {
            $phase = 'cleanup-receipt-proof'
            $fixerDiagnosticFailure = [System.IO.IOException]::new('receipt-path')
            throw $fixerDiagnosticFailure
          }
          if ([IO.Directory]::Exists($root) -or [IO.File]::Exists($root) -or
              [IO.Directory]::Exists($profile) -or [IO.File]::Exists($profile)) {
            throw 'cleanup fixture path collision'
          }
          $null = New-Item -ItemType Directory -Path $root
          $rootOwned = $true
          $fixerSourceParentIsUsersRoot = [string]::Equals(
            [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($profile)).TrimEnd([char]92),
            $usersRoot, [System.StringComparison]::OrdinalIgnoreCase)
          if (-not $fixerSourceParentIsUsersRoot) { throw 'cleanup fixture source parent mismatch' }
          $null = New-Item -ItemType Directory -Path $profile
          $profileOwned = $true
          $null = New-Item -ItemType Directory -Path $unrelated -Force
          $null = New-Item -ItemType Directory -Path (Join-Path $profile 'nested') -Force
          [IO.File]::WriteAllText((Join-Path $profile 'nested\\owned.txt'), 'owned')
          [IO.File]::WriteAllText((Join-Path $unrelated 'unrelated-sentinel.txt'), 'unrelated')
          $null = New-Item -ItemType Junction -Path $outsideLink -Target $unrelated
          $identity = Get-FixerProfilePathIdentity -Path $profile
          $phase = 'cleanup-lease-acquire'
          $lease = [FixerProfileIdentityV1]::AcquireQuarantineLease(
            $profile, $identity.stableIdentity, $identity.resolvedPath)
          $plannedQuarantinePath = [string]$lease.PlannedQuarantinePath
          $plannedQuarantineLeaf = [IO.Path]::GetFileName($plannedQuarantinePath)
          $fixerSourceParentIsUsersRoot = [string]::Equals(
            [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath([string]$lease.OriginalPath)).TrimEnd([char]92),
            $usersRoot, [System.StringComparison]::OrdinalIgnoreCase)
          $fixerDestinationParentIsUsersRoot = [string]::Equals(
            [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($plannedQuarantinePath)).TrimEnd([char]92),
            $usersRoot, [System.StringComparison]::OrdinalIgnoreCase)
          $fixerDestinationLeafValid = [bool]($plannedQuarantineLeaf -cmatch
            '^[.]1132-fixer-quarantine-[0-9a-f]{32}$')
          $fixerDestinationCharCount = [int]$plannedQuarantinePath.Length
          if (-not $fixerSourceParentIsUsersRoot -or -not $fixerDestinationParentIsUsersRoot -or
              -not $fixerDestinationLeafValid) {
            throw 'cleanup fixture quarantine geometry mismatch'
          }
          try {
            $phase = 'cleanup-protect'
            Protect-FixerProfileQuarantineRoot -Path $profile
            $phase = 'cleanup-quarantine-call'
            $privatePath = $lease.Quarantine()
            $phase = 'cleanup-quarantine-returned'
            $quarantineMoveObserved = $true
            $profileOwned = $false
            $quarantineOwned = $true
            $phase = 'cleanup-remove-profile-call'
            Remove-ProfileFolder -Path $privatePath -Sid '' -ExpectedIdentity $identity.stableIdentity -ExpectedResolvedPath $privatePath -Lease $lease
            $phase = 'cleanup-remove-profile-returned'
            $proved = [bool]$lease.DeleteProved
            if ($proved) { $quarantineOwned = $false }
            $phase = 'cleanup-replacement-create'
            $null = New-Item -ItemType Directory -Path $profile
            $profileOwned = $true
            $phase = 'cleanup-replacement-write'
            [IO.File]::WriteAllText((Join-Path $profile 'replacement-sentinel.txt'), 'replacement')
          } finally {
            if (-not $quarantineMoveObserved -and $null -ne $lease -and
                -not [string]::IsNullOrEmpty([string]$lease.QuarantinePath) -and
                [string]$lease.QuarantinePath -ieq $plannedQuarantinePath) {
              $quarantineMoveObserved = $true
              $profileOwned = $false
              $quarantineOwned = $true
            }
            $lease.Dispose()
          }
          $phase = 'cleanup-evidence'
          [pscustomobject]@{
            proved = $proved
            quarantineAbsent = -not [IO.Directory]::Exists($privatePath)
            replacementSurvived = [IO.File]::Exists((Join-Path $profile 'replacement-sentinel.txt'))
            unrelatedSurvived = [IO.File]::Exists((Join-Path $unrelated 'unrelated-sentinel.txt'))
            sourceParentIsUsersRoot = $fixerSourceParentIsUsersRoot
            destinationParentIsUsersRoot = $fixerDestinationParentIsUsersRoot
            destinationLeafValid = $fixerDestinationLeafValid
          } | ConvertTo-Json -Compress
        } catch {
          ${identityFixtureFailureReceipt}
          exit 1
        } finally {
          if ($null -ne $lease) {
            try { $lease.Dispose() } catch {}
          }
          foreach ($ownedPath in @(
            [pscustomobject]@{ Path = $profile; Parent = $usersRoot; Leaf = $profileLeaf; Allowed = $profileOwned },
            [pscustomobject]@{ Path = $plannedQuarantinePath; Parent = $usersRoot; Leaf = $plannedQuarantineLeaf; Allowed = ($quarantineOwned -and $fixerDestinationLeafValid) }
          )) {
            if ([bool]$ownedPath.Allowed -and
                -not [string]::IsNullOrWhiteSpace([string]$ownedPath.Path) -and
                -not [string]::IsNullOrWhiteSpace([string]$ownedPath.Leaf) -and
                (Test-Path -LiteralPath ([string]$ownedPath.Path))) {
              $ownedFull = [IO.Path]::GetFullPath([string]$ownedPath.Path)
              $ownedParent = [IO.Path]::GetDirectoryName($ownedFull).TrimEnd([char]92)
              $ownedLeaf = [IO.Path]::GetFileName($ownedFull)
              if ([string]::Equals($ownedParent, [string]$ownedPath.Parent,
                    [System.StringComparison]::OrdinalIgnoreCase) -and
                $ownedLeaf -ceq [string]$ownedPath.Leaf) {
                $ownedLink = Join-Path $ownedFull 'outside-link'
                $ownedLinkRemoved = $true
                if (Test-FixerFixtureEntryPresent -Path $ownedLink) {
                  try { [IO.Directory]::Delete($ownedLink, $false) } catch { $ownedLinkRemoved = $false }
                  if (Test-FixerFixtureEntryPresent -Path $ownedLink) {
                    $ownedLinkRemoved = $false
                  }
                }
                if ($ownedLinkRemoved) {
                  Remove-Item -LiteralPath $ownedFull -Recurse -Force -EA SilentlyContinue
                }
              }
            }
          }
          if ($rootOwned -and [IO.Directory]::Exists($root)) {
            $rootFull = [IO.Path]::GetFullPath($root)
            $rootParent = [IO.Path]::GetDirectoryName($rootFull).TrimEnd([char]92)
            if ([string]::Equals($rootParent, $fixtureTemp,
                  [System.StringComparison]::OrdinalIgnoreCase) -and
                [IO.Path]::GetFileName($rootFull) -ceq $fixturePrefix) {
              Remove-Item -LiteralPath $rootFull -Recurse -Force -EA SilentlyContinue
            }
          }
        }
      `;
    const cleanupFailurePhases = [
      'cleanup-init', 'cleanup-lease-acquire', 'cleanup-protect',
      'cleanup-quarantine-call', 'cleanup-quarantine-returned',
      'cleanup-replacement-create', 'cleanup-replacement-write',
      'cleanup-remove-profile-call', 'cleanup-remove-profile-returned',
      'cleanup-evidence', 'cleanup-receipt-proof'
    ];
    const cleanupDiagnosticFixture = executeProductPowerShell(cleanupFixtureScript(true), { timeout: 60000 });
    const cleanupDiagnosticLines = String(cleanupDiagnosticFixture.stdout || '')
      .split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    assert.equal(cleanupDiagnosticFixture.status, 1,
      'cleanup receipt proof must exit nonzero without filesystem mutation');
    assert.equal(cleanupDiagnosticLines.length, 1,
      'cleanup receipt proof emits exactly one sanitized receipt');
    const cleanupDiagnosticReceiptLine = safeFailureReceiptFromLines(
      cleanupDiagnosticLines, cleanupFailurePhases);
    assert.ok(cleanupDiagnosticReceiptLine, 'cleanup receipt proof uses the validated shared receipt');
    const cleanupDiagnosticReceipt = JSON.parse(cleanupDiagnosticReceiptLine);
    assertDiagnosticReceipt(cleanupDiagnosticReceipt, 'cleanup-receipt-proof', false, 'other',
      'receipt-path', {
        sourceParentIsUsersRoot: false,
        destinationParentIsUsersRoot: false,
        destinationLeafValid: false,
        destinationCharCount: 0
      });

    const cleanupFixture = executeProductPowerShell(cleanupFixtureScript(false), { timeout: 60000 });
    const cleanupLines = String(cleanupFixture.stdout || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const cleanupFailureReceiptLine = safeFailureReceiptFromLines(cleanupLines, cleanupFailurePhases);
    assert.equal(cleanupFixture.status, 0,
      cleanupFailureReceiptLine || 'PowerShell cleanup fixture failed without a valid sanitized receipt');
    assert.deepEqual(JSON.parse(cleanupLines[cleanupLines.length - 1]), {
      proved: true,
      quarantineAbsent: true,
      replacementSurvived: true,
      unrelatedSurvived: true,
      sourceParentIsUsersRoot: true,
      destinationParentIsUsersRoot: true,
      destinationLeafValid: true
    }, 'the evaluated production cleanup deletes only the quarantined tree and preserves replacement and junction targets');
    } // elevatedFixtures
  } else {
    console.log(`packaged-runtime-smoke: not-run native PowerShell 7 fixtures (${mockedOnly ? 'explicit --mocked-only mode; source and mocks only' : 'non-Windows host'})`);
  }
  checks++;

  const ownerSidCalls = (mainSource.match(/MethodName GetOwnerSid/g) || []).length;
  const sidAclGrants = (mainSource.match(/`\*\$\{helperSID\}:/g) || []).length;
  const preflightScanSource = mainSource.slice(mainSource.indexOf("ipcMain.handle('preflight-scan'"));
  assert.ok(ownerSidCalls >= 5 && !/MethodName GetOwner(?!Sid)/.test(mainSource) &&
    mainSource.includes("const helperSID = await resolveSID(FIX_USER, preDeleteSid)") &&
    mainSource.includes("$sid = '${helperSID}'") &&
    mainSource.includes('$liveKey = Join-Path $base $sid') &&
    mainSource.includes("if (-not $o -or $o.ReturnValue -ne 0 -or -not $o.Sid) { $unknown = $true; continue }") &&
    mainSource.includes("error: 'zoom_process_custody_unresolved'") &&
    mainSource.includes("verifyAdminMembership(preDeleteSid)") &&
    mainSource.includes("Remove-LocalGroupMember -SID 'S-1-5-32-544' -Member $matches[0]") &&
    !mainSource.includes("Remove-LocalGroupMember -SID 'S-1-5-32-544' -Member '${FIX_USER}'") &&
    sidAclGrants === 0 &&
    mainSource.includes('const settingsScript = buildHelperSettingsScript({') &&
    mainSource.includes('helperSettingsCustodyUnverified = true;') &&
    preflightScanSource.includes("$out['user1_identity_verified']") &&
    preflightScanSource.includes("$out['user1_admin_verified']") &&
    !preflightScanSource.includes("NTAccount('${FIX_USER}')") &&
    !preflightScanSource.includes("$m.Name -ieq '${FIX_USER}'"),
  'helper drain, Zoom liveness, close, verification and helper launch use exact SID ownership');
  checks++;

  assert.ok(source.includes("mode: ACCEPTANCE_MODE") &&
    source.includes("evidenceClass = releaseEligibility.eligible ? 'native-final-artifact' : 'diagnostic'") &&
    source.includes('report.executionResult = exitCode === 0'),
  'report separates diagnostic execution success from native final-artifact eligibility');
  checks++;
  const disabledUacClaim = ['U', 'AC dis', 'abled'].join('');
  assert.ok(!source.includes(`host has ${disabledUacClaim}`) &&
    !source.includes(`GitHub-hosted runners have ${disabledUacClaim}`),
  'test-copy evidence never infers the host UAC state');
  checks++;

  const good = await run();
  assert.equal(good.ok, true);
  assert.equal(good.commands, 1);
  checks++;
  const forged = await run({ fakeRoot: 'E:\\Fake Windows' });
  assert.equal(forged.ok, true);
  assert.equal(forged.commands, 1);
  assert.equal(forged.reports, 1);
  const forgedRuntime = forged.records.find(record => record.runtime).runtime;
  assert.equal(forgedRuntime.forgedEnvironmentApplied, true);
  assert.equal(forgedRuntime.nativeEnvironmentApplied, true);
  assert.equal(forgedRuntime.nativePathTrusted, true);
  assert.equal(forgedRuntime.environmentRestored, true);
  checks++;
  for (const [name, options] of [
    ['report API unavailable', { noReport: true }],
    ['report collection throws', { reportThrows: true }],
    ['builtin API unavailable', { noBuiltin: true }],
    ['missing core DLL', { objects: objects.slice(0, 2) }],
    ['conflicting DLL root', { objects: [objects[0], objects[1], 'E:\\Fake\\System32\\kernelbase.dll'] }],
    ['cache differs from OS report', { cachedRoot: 'E:\\Fake' }],
    ['wrong packaged archive', { archive: 'E:\\other\\app.asar' }],
    ['unpackaged application', { packaged: false }],
    ['different Electron runtime', { electron: '43.0.0' }],
    ['nonzero trusted command', { exitCode: 7 }],
    ['spawn error despite successful status', { spawnError: true }],
    ['malformed command response', { stdout: 'not JSON' }],
    ['command reports different system directory', { stdout: JSON.stringify({ systemDir: 'E:\\Fake\\System32', marker: 'FIXER_TRUSTED_RUNTIME' }) }],
    ['embedded native command has no marker', { stdout: JSON.stringify({ systemDir: `${root}\\System32` }) }],
    ['tool resolves inside forged root', { fakeRoot: root }]
  ]) {
    const result = await run(options);
    assert.equal(result.ok, false, name);
    assert.equal(result.records.find(record => record.id === 'fixture.os-tool-authority').status, 'failed', name);
    if (name === 'tool resolves inside forged root') assert.equal(result.commands, 0, 'fake PowerShell is never executed');
    checks++;
  }
  if (process.platform === 'win32' && !mockedOnly && elevatedFixturesNotRun) {
    // Never "authoritative": two fixtures did not run, and the line says why.
    console.log(`packaged-runtime-smoke: ${checks} check groups passed; NOT RUN: profile identity and cleanup fixtures (${elevatedFixturesNotRun})`);
    if (allowNotElevated) {
      console.log('packaged-runtime-smoke: reduced run (--allow-not-elevated). This is not the required suite.');
    } else {
      console.error('packaged-runtime-smoke: BLOCKED. Two required fixtures could not run on this host, so the required suite is not complete. ' +
        'This is a host condition, not a product defect. Run from an elevated PowerShell 7, or pass --allow-not-elevated for a reduced run that is not the required suite.');
      process.exitCode = 1;
    }
  } else {
    console.log(process.platform === 'win32' && !mockedOnly
      ? `packaged-runtime-smoke: ${checks} authoritative runtime gate checks passed`
      : `packaged-runtime-smoke: ${checks} source/mocked check groups passed; native fixtures not-run`);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
