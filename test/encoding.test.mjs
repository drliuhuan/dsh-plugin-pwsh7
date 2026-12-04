import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RECYCLE_SCRIPT } from '../lib/recycle-service.mjs';
import { runDiagnosis } from '../lib/status.mjs';

const pwsh = process.env.DSH_PWSH7_TEST_EXE ?? 'pwsh';
const available = spawnSync(pwsh, ['-NoProfile', '-Command', 'exit 0'], { windowsHide: true, timeout: 15000 }).status === 0;
const run = (script, options = {}) => spawnSync(pwsh, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
  windowsHide: true, encoding: 'utf8', timeout: 30000, ...options,
});

test('recycle helper command stays ASCII-only', () => {
  assert.doesNotMatch(RECYCLE_SCRIPT, /[^\x00-\x7f]/);
});

test('PR #2: real recycle stdin decoder preserves UTF-8 under CP936', { skip: !available }, () => {
  // Exercise the production decoding prefix, stopping before any filesystem operation.
  const prefix = RECYCLE_SCRIPT.slice(0, RECYCLE_SCRIPT.indexOf('Add-Type'));
  for (const path of ['D:\\ascii.txt', 'D:\\中文目录\\文件.txt', 'D:\\中文 [a b]\\文件.txt']) {
    const result = run('[Console]::InputEncoding=[Text.Encoding]::GetEncoding(936);\n' + prefix + '\n$payload | ConvertTo-Json -Compress', {
      input: JSON.stringify({ paths: [path] }),
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).paths, [path]);
  }
});

test('issue #3: diagnosis runs real children in a Chinese cwd with UTF-8 output', { skip: !available }, async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-中文诊断-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  let calls = 0;
  const ctx = { get(name) {
    if (name === 'sandboxPolicy') return { resolve: () => ({ mode: 'danger-full-access', workspaceRoot: cwd }) };
    if (name === 'workingDirectory') return { ensure: async () => cwd };
    if (name === 'subprocess') return { spawn({ argv, cwd }) {
      calls++;
      assert.doesNotMatch(argv.at(-1), /[^\x00-\x7f]/);
      const result = run('[Console]::OutputEncoding=[Text.Encoding]::GetEncoding(936); ' + argv.at(-1), { cwd });
      return {
        done: Promise.resolve({ exitCode: result.status }),
        collected: {
          stdout: { readFrom: () => ({ text: result.stdout }) },
          stderr: { readFrom: () => ({ text: result.stderr }) },
        },
      };
    } };
  } };
  const result = await runDiagnosis(ctx, { route: 'plugin', pwsh: { found: true, path: pwsh } }, { agent: {} });
  assert.equal(calls, 2);
  assert.equal(result.ok, true, result.summary);
  const reportedCwd = result.details.results[0].stdout.text.trim().split(/\r?\n/).at(-1);
  // Compare canonical paths case-insensitively: CI temp dirs can be 8.3 short paths and the
  // drive/package casing reported by the child may differ from realpath's canonical form.
  assert.equal(realpathSync.native(reportedCwd).toLowerCase(), realpathSync.native(cwd).toLowerCase());
  assert.match(result.details.results[1].stdout.text, /workspace-write-ok/);
  assert.equal(existsSync(join(cwd, '.pwsh7-write-probe')), false);
});
