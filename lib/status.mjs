// Status and self-diagnosis for the Windows PowerShell 7 router.
//
// `status` is read-only: it resolves the pwsh executable, probes its version, and reports the
// current sandbox policy. `diagnose` actually runs commands through PowerShell 7 under the
// current policy, so a sandbox/grant problem is observed instead of guessed.

import { probePwsh } from './paths.mjs';
import { inspectExecutor, EXECUTOR_RECOVERY } from './runtime-health.mjs';
import {
  describeInstall,
  effectiveRoute,
  resolvePowerShell5,
  resolveSystemPwsh,
} from './route.mjs';
import { describeDialect } from './dialect-config.mjs';
import { basicRulesPromptSizes } from './rules.mjs';
import { describeShippedResolution, shipped } from './shipped.mjs';

const MAX_OUTPUT_BYTES = 32_000;
const SPILL_BYTES = 4 * 1024 * 1024;
const PROBE_ENCODING = '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); $OutputEncoding=[Console]::OutputEncoding; ';

function readStream(reader) {
  try {
    const read = reader.readFrom(0);
    return { text: read.text, truncated: read.lossy === true, spillPath: read.spillPath };
  } catch (error) {
    return { text: '', error: String(error instanceof Error ? error.message : error) };
  }
}

function currentPolicy(ctx, exec) {
  const service = ctx.get('sandboxPolicy');
  if (service === undefined) return undefined;
  try {
    const session = exec?.agent?.session;
    return service.resolve(session === undefined ? {} : { session });
  } catch {
    return undefined;
  }
}

async function currentCwd(ctx, exec) {
  try {
    const workingDirectory = ctx.get('workingDirectory');
    if (workingDirectory !== undefined && exec?.agent !== undefined) {
      return await workingDirectory.ensure(exec.agent, exec.signal);
    }
    const session = exec?.agent?.session;
    if (workingDirectory !== undefined && session !== undefined) return workingDirectory.get(session);
  } catch {
    // Fall through to the process directory.
  }
  return process.cwd();
}

async function spawnAndWait(ctx, argv, { cwd, signal, graceMs = 5000 }) {
  const subprocess = ctx.get('subprocess');
  if (subprocess === undefined) throw new Error('pwsh7-router: ctx.subprocess is not available');
  const handle = subprocess.spawn({
    argv,
    cwd,
    stdio: {
      stdin: 'ignore',
      stdout: { maxBytes: MAX_OUTPUT_BYTES, spill: { maxBytes: SPILL_BYTES } },
      stderr: { maxBytes: MAX_OUTPUT_BYTES, spill: { maxBytes: SPILL_BYTES } },
    },
    graceMs,
    ...(signal === undefined ? {} : { signal }),
  });
  const outcome = await handle.done;
  return {
    exitCode: outcome.exitCode,
    signal: outcome.signal,
    stdout: readStream(handle.collected.stdout),
    stderr: readStream(handle.collected.stderr),
  };
}

function terse(text, limit = 800) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n').trim();
  return normalized.length > limit ? `${normalized.slice(0, limit)}\n…` : normalized;
}

async function runThroughExecutorPath(ctx, argv, { mode, policy, cwd, signal, label }) {
  const record = { label, argv, mode, ok: false };
  try {
    let prepared;
    let spawnArgv = argv;
    if (mode !== 'danger-full-access') {
      const sandbox = ctx.get('sandbox');
      if (sandbox === undefined) throw new Error('pwsh7-router: ctx.sandbox is not available');
      prepared = await sandbox.confine(argv, policy, signal ?? new AbortController().signal);
      record.enforcement = prepared.enforcement;
      spawnArgv = prepared.argv;
    }
    Object.assign(record, await spawnAndWait(ctx, spawnArgv, { cwd, signal }));
    record.ok = record.exitCode === 0;
    if (!record.ok && prepared !== undefined) {
      try {
        const sandbox = shipped('@deepseek-ai/dsh-sandbox');
        record.denied = sandbox.matchesSignature(record.exitCode, record.stderr?.text ?? '', prepared.denialSignatures ?? []);
        record.runnerFailure = sandbox.classifyRunnerFailure(record.exitCode, record.stderr?.text ?? '', prepared.runnerFailureRules ?? []);
      } catch {
        record.denied = false;
      }
      if (record.runnerFailure !== undefined) {
        record.hint = `The Windows sandbox runner failed before the command ran (${terse(record.runnerFailure, 300)}). `
          + 'Run the bundled diagnose-windows-sandbox-acl skill against the workspace root, or switch this session to full access.';
      } else if (record.denied) {
        record.hint = `A file operation was denied under ${mode} mode. Writes are only expected inside the workspace`
          + (mode === 'read-only' ? ' and none are expected in read-only.' : '; use the tool\'s sandbox_permissions escalation for a genuinely wider need.');
      }
    }
  } catch (error) {
    record.error = String(error instanceof Error ? error.message : error);
    if (/SetNamedSecurityInfoW|grantWrite|Win32 5/i.test(record.error)) {
      record.hint = 'The Windows sandbox could not provision the workspace write grant. '
        + 'Run the bundled diagnose-windows-sandbox-acl skill on the workspace root, or switch this session to full access.';
    } else if (/SANDBOX_UNAVAILABLE/i.test(record.error)) {
      record.hint = 'No usable sandbox runner for this platform/mode, so the command was not run. '
        + 'Switching to full access or fixing the sandbox runner is required.';
    } else if (/not found/i.test(record.error)) {
      record.hint = 'Ask the user to install PowerShell 7 from the Web setup dialog or Settings → PowerShell 7, or install it manually.';
    }
  }
  return record;
}

/** Human/model readable status, including the async version probe. */
export async function describeStatus(ctx, state, exec) {
  const lines = [`pwsh7-router (${state.platform})`];
  const runtime = inspectExecutor(ctx);
  lines.push(`executor runtime: ${runtime.status} — ${runtime.detail}`);
  if (runtime.status === 'missing' || runtime.status === 'conflict') lines.push(`recovery: ${EXECUTOR_RECOVERY}`);
  const route = state.route ?? effectiveRoute(state.config);
  if (route === 'pwsh5') {
    const path = resolvePowerShell5();
    const probe = await probePwsh(path);
    lines.push(`Windows PowerShell 5.1 (forced): ${path}${probe.version ? ` (${probe.version})` : ' (probe failed)'}`);
    if (!probe.version && probe.output) lines.push(`  probe output: ${terse(probe.output, 300)}`);
    lines.push('PowerShell 7 prompt guidance and dialect hints are disabled on this route.');
  } else if (state.pwsh.found) {
    const probe = await probePwsh(state.pwsh.path);
    lines.push(`PowerShell 7: ${state.pwsh.path}${probe.ok ? ` (${probe.version})` : ' (probe failed)'}`);
    if (!probe.ok && probe.output) lines.push(`  probe output: ${terse(probe.output, 300)}`);
  } else {
    lines.push('PowerShell 7: NOT FOUND — the Web setup dialog and Settings → PowerShell 7 can install it (per-user, no admin); alternatively set DSH_PWSH_PATH or install manually.');
  }
  lines.push(`config: ${state.configPath}`);
  let install;
  try {
    install = describeInstall({ state });
  } catch (error) {
    install = undefined;
    lines.push(`install: unknown (${error instanceof Error ? error.message : String(error)})`);
  }
  if (install !== undefined) {
    lines.push(`route: ${route}`);
    if (route === 'system') lines.push(`system executable: ${resolveSystemPwsh()}`);
    if (install.exists) {
      lines.push(
        `install: scope=${install.scope ?? 'unknown'} method=${install.method ?? 'unknown'}`
        + ` path=${install.path}${install.removable ? ' (removable)' : ''}`,
      );
    } else {
      lines.push('install: not detected');
    }
    if (install.systemCopy === true && typeof install.systemExe === 'string') {
      lines.push(`system install (official installer target): ${install.systemExe}`);
    }
    if (Array.isArray(install.legacySystemPaths) && install.legacySystemPaths.length > 0) {
      lines.push(
        `legacy side-by-side system copies: ${install.legacySystemPaths.join(' | ')}`
        + ' — a system update replaces the main installation and removes them',
      );
    }
  }
  if (Array.isArray(state.notes) && state.notes.length > 0) lines.push(`notes: ${state.notes.join('; ')}`);
  const dialect = describeDialect();
  const dialectLevel = dialect.common ? (dialect.force ? 'forced' : 'common') : 'off';
  if (route === 'pwsh5') {
    lines.push('dialect prompt: disabled by the forced pwsh5 route');
  } else {
    lines.push(dialect.common
      ? `dialect prompt: ${dialectLevel} (~${dialect.sizes.forcedTokens} tokens/request when forced, ~${dialect.sizes.commonTokens} for common)`
      : 'dialect prompt: off (enable it in Settings → PowerShell 7 or the setup dialog)');
  }
  const basic = basicRulesPromptSizes();
  lines.push(`basic rules: always on — every Remove-Item goes to the Recycle Bin (~${basic.tokens} tokens/request)`);

  try {
    const policy = currentPolicy(ctx, exec);
    lines.push(`sandbox: ${policy === undefined ? 'unknown (no sandboxPolicy service)' : `${policy.mode} (workspace ${policy.workspaceRoot})`}`);
  } catch {
    lines.push('sandbox: unknown');
  }
  const shipped = describeShippedResolution();
  lines.push(`shipped packages: ${shipped.ok ? 'ok' : `unavailable (${shipped.error})`}`);
  return lines.join('\n');
}

/** Run PowerShell 7 commands under the current policy. */
export async function runDiagnosis(ctx, state, exec) {
  const policy = currentPolicy(ctx, exec);
  const mode = policy?.mode ?? 'unknown';
  const cwd = await currentCwd(ctx, exec);
  const results = [];
  const route = state.route ?? effectiveRoute(state.config);
  const activePath = route === 'pwsh5'
    ? resolvePowerShell5()
    : route === 'system'
      ? resolveSystemPwsh()
      : (state.pwsh.found ? state.pwsh.path : undefined);
  const label = route === 'pwsh5' ? 'Windows PowerShell 5.1' : 'pwsh';

  if (activePath !== undefined) {
    results.push(await runThroughExecutorPath(
      ctx,
      [activePath, '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        PROBE_ENCODING + '$PSVersionTable.PSVersion.ToString(); $PSHOME; (Get-Location).Path'],
      { mode, policy, cwd, signal: exec?.signal, label: `${label} version` },
    ));
    results.push(await runThroughExecutorPath(
      ctx,
      [activePath, '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        PROBE_ENCODING + '"ok" | Set-Content .pwsh7-write-probe -ErrorAction Stop; Remove-Item .pwsh7-write-probe -ErrorAction Stop; "workspace-write-ok"'],
      { mode, policy, cwd, signal: exec?.signal, label: `${label} workspace write` },
    ));
  } else {
    results.push({ label: 'pwsh', ok: false, error: 'PowerShell 7 not found', hint: 'Ask the user to install it from the Web setup dialog or Settings → PowerShell 7, or install it manually.' });
  }

  const hints = results.filter((record) => record.hint !== undefined).map((record) => record.hint);
  const lines = [
    `pwsh7-router diagnose (sandbox mode: ${mode}${mode === 'danger-full-access' ? ', commands run unconfined' : ''})`,
    `cwd: ${cwd}`,
  ];
  results.forEach((record, index) => {
    const status = record.ok ? 'ok' : 'FAILED';
    const exit = record.exitCode !== undefined && record.exitCode !== null ? ` (exit ${record.exitCode})` : '';
    lines.push(`\n[${index + 1}] ${record.label}: ${status}${exit}`);
    if (record.error !== undefined) lines.push(`error: ${terse(record.error)}`);
    if (record.stdout?.text) lines.push(`stdout: ${terse(record.stdout.text)}`);
    if (record.stderr?.text) lines.push(`stderr: ${terse(record.stderr.text)}`);
    if (record.denied === true) lines.push('denied: yes');
    if (record.runnerFailure !== undefined) lines.push(`runner failure: ${terse(record.runnerFailure, 300)}`);
    if (record.hint !== undefined) lines.push(`hint: ${record.hint}`);
  });
  if (hints.length > 0) lines.push(`\nnext: ${hints[0]}`);
  const ok = results.every((record) => record.ok === true);
  return { ok, summary: lines.join('\n'), details: { mode, cwd, results } };
}
