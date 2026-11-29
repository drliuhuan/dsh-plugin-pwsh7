// test/recycle-script.test.mjs — the recycle helper script itself, run for real against a real
// pwsh child. The bridge tests inject a fake runRecycles, so nothing before this file ever
// executed RECYCLE_SCRIPT: a bug in the script's own decoding was invisible to the suite.
//
// The bug this covers: the host writes the payload as UTF-8 bytes, but the script read stdin with
// [Console]::In, which decodes with the CONSOLE's input code page (CP936 on a zh-CN Windows). Any
// path holding non-ASCII characters was then mangled — the backslash of a C:\... path was misread
// as a JSON escape — and ConvertFrom-Json failed with 'Bad JSON escape sequence'. Because the
// bridge reports that failure as "nothing was deleted permanently", a deletion of a Chinese-named
// path could not be recycled at all.
//
// Run with: node --test test/recycle-script.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RECYCLE_SCRIPT } from '../lib/recycle-service.mjs';

const isWindows = process.platform === 'win32';
const pwshPath = process.env.PWSH_BIN || 'pwsh';

/**
 * Run the recycle script exactly as the host does: spawn pwsh, write the payload as UTF-8 JSON
 * on stdin, read the JSON verdict from stdout.
 */
const runScript = (paths) => new Promise((resolve) => {
  const child = spawn(pwshPath, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', RECYCLE_SCRIPT], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.on('error', (error) => resolve({ code: -1, stdout: '', stderr: String(error) }));
  child.on('close', (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }));
  child.stdin.on('error', () => { /* the child may exit before the write lands */ });
  child.stdin.end(JSON.stringify({ paths }));
});

const makeFixture = (name) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pwsh7-script-'));
  const target = join(root, name);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, 'payload.txt'), 'recycled', 'utf8');
  return { root, target };
};

test('the recycle script text stays ASCII-only', () => {
  // The script travels to pwsh through the -Command argument, and that argument is decoded with
  // the console code page (CP936 on a zh-CN Windows). A non-ASCII character in the script body --
  // even one in a comment -- is therefore mangled into a parse error. The paths themselves are
  // safe because they arrive on stdin as UTF-8 bytes, not as script text.
  const nonAscii = [...RECYCLE_SCRIPT].filter((character) => character.codePointAt(0) > 127);
  assert.deepEqual(nonAscii, [], 'RECYCLE_SCRIPT must not contain non-ASCII characters');
});
test('the recycle script decodes a UTF-8 payload that holds a non-ASCII path', { skip: !isWindows }, async () => {
  const { root, target } = makeFixture('中文目录_回收测试');
  const result = await runScript([target]);

  assert.equal(result.code, 0, 'the helper must not fail on a non-ASCII path: ' + result.stderr);
  assert.match(result.stdout, /"code":0/, 'the helper must report a successful recycle');
  assert.equal(existsSync(target), false, 'the path must be gone from the filesystem');
});

test('the recycle script still accepts an ASCII path', { skip: !isWindows }, async () => {
  const { root, target } = makeFixture('ascii_only');
  const result = await runScript([target]);

  assert.equal(result.code, 0, 'the helper must not fail on an ASCII path: ' + result.stderr);
  assert.match(result.stdout, /"code":0/, 'the helper must report a successful recycle');
  assert.equal(existsSync(target), false, 'the path must be gone from the filesystem');
});

test('the recycle script accepts a path holding non-ASCII, spaces and brackets', { skip: !isWindows }, async () => {
  const { root, target } = makeFixture('混合 名称 (括号) 中文');
  const result = await runScript([target]);

  assert.equal(result.code, 0, 'the helper must not fail on such a path: ' + result.stderr);
  assert.match(result.stdout, /"code":0/, 'the helper must report a successful recycle');
  assert.equal(existsSync(target), false, 'the path must be gone from the filesystem');
});