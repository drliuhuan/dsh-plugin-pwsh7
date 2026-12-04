// Read-only observation, independent of the executor row that may fail to load.
export const EXECUTOR_MARKER = Symbol.for('dsh-plugin-pwsh7.executor');
export const EXECUTOR_RECOVERY = 'In DSH plugin settings, confirm pwsh-sandbox is disabled, then disable and re-enable pwsh7-executor. If it still fails, save your work and restart DSH. Do not reinstall PowerShell or disable deletion protection to fix this.';

export function inspectExecutor(ctx) {
  if (typeof ctx?.get !== 'function') return { status: 'unknown', detail: 'Host service inspection is unavailable.' };
  try {
    const shell = ctx.get('shell');
    if (shell === undefined || shell === null) return { status: 'missing', detail: 'The shell service is not registered.' };
    if (shell[EXECUTOR_MARKER] === true) return { status: 'ready', detail: 'The pwsh7 executor owns the shell service.' };
    return { status: 'conflict', detail: 'The shell service is owned by another executor; pwsh7 routing and deletion protection are not confirmed.' };
  } catch {
    return { status: 'unknown', detail: 'The host did not allow inspection of the shell service.' };
  }
}

// A transient unload/reload is normal. Publish a fault only after the same condition persists.
export function createRuntimeMonitor({ ctx, publish, platform = process.platform, now = Date.now, graceMs = 6000 }) {
  let candidate = null;
  let since = now();
  let previous = '';
  let issueId = 0;
  let lastFault = false;
  function check() {
    const current = platform === 'win32' ? inspectExecutor(ctx) : { status: 'unsupported', detail: 'Windows executor check does not apply on this platform.' };
    if (candidate !== current.status) { candidate = current.status; since = now(); }
    const fault = current.status === 'missing' || current.status === 'conflict';
    const pending = fault && now() - since < graceMs;
    const status = pending ? 'starting' : current.status;
    const confirmedFault = fault && !pending;
    if (confirmedFault && !lastFault) issueId++;
    lastFault = confirmedFault;
    const value = {
      status, issueId: confirmedFault ? `${since}:${issueId}` : null,
      detail: pending ? 'Waiting for executor loading to settle.' : current.detail,
      recovery: confirmedFault ? EXECUTOR_RECOVERY : null,
    };
    const key = JSON.stringify(value);
    if (key !== previous) { previous = key; publish(value); }
    return value;
  }
  return { check };
}
