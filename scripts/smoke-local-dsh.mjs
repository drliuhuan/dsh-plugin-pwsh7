// Run against an installed DSH without connecting to or restarting its running host:
// DSH_PWSH7_APP_ROOT=<DSH install root> node scripts/smoke-local-dsh.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shipped } from '../lib/shipped.mjs';
import { runDiagnosis } from '../lib/status.mjs';

const { Context } = shipped('@deepseek-ai/cordis');
const { LocalSubprocessRuntime } = shipped('@deepseek-ai/dsh-subprocess-local');
// Importing the executor checks its compatibility with this installation's shipped superclass.
await import('../lib/executors/pwsh.mjs');
const ctx = new Context();
const fiber = ctx.plugin(LocalSubprocessRuntime);
const cwd = mkdtempSync(join(tmpdir(), 'pwsh7-本机DSH-'));
try {
  await fiber.inertia;
  const subprocess = ctx.get('subprocess');
  assert.ok(subprocess, 'DSH subprocess service loaded');
  const pwsh = await subprocess.resolveExecutable(process.env.DSH_PWSH7_TEST_EXE ?? 'pwsh', {});
  const services = {
    subprocess,
    sandboxPolicy: { resolve: () => ({ mode: 'danger-full-access', workspaceRoot: cwd }) },
    workingDirectory: { ensure: async () => cwd },
  };
  const result = await runDiagnosis({ get: (name) => services[name] }, {
    route: 'plugin', pwsh: { found: true, path: pwsh },
  }, { agent: {} });
  console.log(result.summary);
  assert.equal(result.ok, true);
  const reportedCwd = result.details.results[0].stdout.text.trim().split(/\r?\n/).at(-1);
  assert.equal(realpathSync.native(reportedCwd).toLowerCase(), realpathSync.native(cwd).toLowerCase());
  console.log('\nPASS: local DSH subprocess, plugin executor import, Unicode diagnosis.');
} finally {
  await fiber.dispose();
  rmSync(cwd, { recursive: true, force: true });
}
