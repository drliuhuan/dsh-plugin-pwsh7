import test from 'node:test';
import assert from 'node:assert/strict';
import { EXECUTOR_MARKER, inspectExecutor, createRuntimeMonitor } from '../lib/runtime-health.mjs';
import { createSetupService } from '../lib/setup-service.mjs';

test('runtime inspection distinguishes missing, foreign, plugin and inaccessible services', () => {
  assert.equal(inspectExecutor({ get: () => undefined }).status, 'missing');
  assert.equal(inspectExecutor({ get: () => ({}) }).status, 'conflict');
  assert.equal(inspectExecutor({ get: () => new Proxy({ [EXECUTOR_MARKER]: true }, {}) }).status, 'ready');
  assert.equal(inspectExecutor({ get: () => { throw new Error('unavailable'); } }).status, 'unknown');
});

test('monitor suppresses transient reloads, reports persistent faults once and clears on recovery', () => {
  let time = 0;
  let shell;
  const events = [];
  const monitor = createRuntimeMonitor({ ctx: { get: () => shell }, platform: 'win32', now: () => time, publish: (v) => events.push(v) });
  assert.equal(monitor.check().status, 'starting');
  time = 5999;
  assert.equal(monitor.check().status, 'starting');
  assert.equal(events.length, 1);
  shell = { [EXECUTOR_MARKER]: true };
  assert.equal(monitor.check().status, 'ready');
  shell = {};
  time = 7000;
  assert.equal(monitor.check().status, 'starting');
  time = 13000;
  const fault = monitor.check();
  assert.equal(fault.status, 'conflict');
  assert.match(fault.recovery, /disable and re-enable pwsh7-executor/);
  const count = events.length;
  time = 15000;
  monitor.check();
  assert.equal(events.length, count, 'unchanged fault does not flood SSE or logs');
  shell = { [EXECUTOR_MARKER]: true };
  assert.equal(monitor.check().status, 'ready');
  shell = undefined;
  monitor.check();
  time = 21000;
  assert.notEqual(monitor.check().issueId, fault.issueId, 'new incident can notify again');
});

test('non-Windows monitor does not report the POSIX executor as a conflict', () => {
  const monitor = createRuntimeMonitor({ ctx: { get: () => ({}) }, platform: 'linux', publish() {} });
  assert.equal(monitor.check().status, 'unsupported');
});

test('runtime health reaches state subscribers and selfcheck independently of pwsh.exe detection', async (t) => {
  const service = createSetupService({
    detect: () => ({ platform: 'win32', pwsh: { found: false }, config: {} }),
    probeElevation: async () => false,
    describeShipped: () => ({ ok: true }),
  });
  t.after(() => service.dispose());
  const events = [];
  service.subscribe((state) => events.push(state));
  service.setRuntimeHealth({ status: 'conflict', issueId: 'test', detail: 'Foreign executor.' });
  assert.equal(events.at(-1).runtimeHealth.status, 'conflict');
  const check = await service.selfcheck();
  const runtime = check.checks.find((row) => row.id === 'executor-runtime');
  assert.equal(runtime.status, 'fail');
  assert.match(runtime.detail, /pwsh7-executor/);
  service.setRuntimeHealth({ status: 'ready', detail: 'Plugin active.' });
  assert.equal((await service.selfcheck()).checks.find((row) => row.id === 'executor-runtime').status, 'ok');
});
