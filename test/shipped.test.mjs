// test/shipped.test.mjs — locating shipped @deepseek-ai packages under Electron and plain-Node CLI hosts.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  appRootCandidates,
  defineTool,
  describeShippedResolution,
  resetShippedRequire,
  resolveShipped,
  shipped,
} from '../lib/shipped.mjs';

function makeTemp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwsh7-shipped-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return fs.realpathSync(dir);
}

function writeFile(filePath, content = '') {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function writeShippedPackage(nodeModulesDir, pkgName, body) {
  const pkgDir = path.join(nodeModulesDir, ...pkgName.split('/'));
  writeFile(
    path.join(pkgDir, 'package.json'),
    JSON.stringify({ name: pkgName, type: 'module', main: 'index.js' }, null, 2),
  );
  writeFile(path.join(pkgDir, 'index.js'), body);
  return pkgDir;
}

function writeShippedSet(nodeModulesDir, label) {
  writeShippedPackage(
    nodeModulesDir,
    '@deepseek-ai/dsh-tools',
    `export const source = ${JSON.stringify(label)};\nexport function defineTool(options) { return { source: ${JSON.stringify(label)}, options }; }\n`,
  );
  writeShippedPackage(
    nodeModulesDir,
    '@deepseek-ai/dsh-shell',
    `export const source = ${JSON.stringify(label)};\n`,
  );
  writeShippedPackage(
    nodeModulesDir,
    '@deepseek-ai/dsh-pwsh-sandbox',
    `export class SandboxPwshExecutor { static source = ${JSON.stringify(label)}; }\n`,
  );
}

function makeIsolatedModuleUrl(base) {
  const isolatedDir = path.join(base, 'isolated-plugin', 'lib');
  fs.mkdirSync(isolatedDir, { recursive: true });
  return pathToFileURL(path.join(isolatedDir, 'shipped.mjs')).href;
}

function makeHoistedCliInstall(base, label, entryRel = path.join('lib', 'bin.js')) {
  const nodeModules = path.join(base, label, 'node_modules');
  const dshRoot = path.join(nodeModules, '@deepseek-ai', 'dsh');
  writeFile(path.join(dshRoot, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh' }));
  const binJs = path.join(dshRoot, entryRel);
  writeFile(binJs, '// cli entry\n');
  writeShippedSet(nodeModules, label);
  return { prefix: path.join(base, label), dshRoot, binJs, nodeModules };
}

function makeStrictPnpmInstall(base, label) {
  const storeNodeModules = path.join(
    base,
    label,
    'node_modules',
    '.pnpm',
    '@deepseek-ai+dsh@0.3.0',
    'node_modules',
  );
  const realDsh = path.join(storeNodeModules, '@deepseek-ai', 'dsh');
  writeFile(path.join(realDsh, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh' }));
  writeFile(path.join(realDsh, 'lib', 'bin.js'), '// cli entry\n');
  writeShippedSet(storeNodeModules, label);

  const topScope = path.join(base, label, 'node_modules', '@deepseek-ai');
  fs.mkdirSync(topScope, { recursive: true });
  const linkDsh = path.join(topScope, 'dsh');
  fs.symlinkSync(path.resolve(realDsh), linkDsh, 'junction');
  return {
    linkDsh,
    realDsh,
    linkBin: path.join(linkDsh, 'lib', 'bin.js'),
    realBin: path.join(realDsh, 'lib', 'bin.js'),
    storeNodeModules,
  };
}

test('resolves shipped packages under a plain-Node hoisted CLI layout via argv[1]', (t) => {
  const base = makeTemp(t);
  const cli = makeHoistedCliInstall(base, 'cli-hoisted');
  const runtime = {
    env: {},
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node'), cli.binJs],
    moduleUrl: makeIsolatedModuleUrl(base),
  };

  const info = describeShippedResolution(runtime);
  assert.equal(info.ok, true);
  assert.equal(info.appRoot, cli.dshRoot);
  assert.match(info.tools, /dsh-tools/);
  assert.match(info.shell, /dsh-shell/);

  const { req } = resolveShipped(runtime);
  assert.equal(req('@deepseek-ai/dsh-pwsh-sandbox').SandboxPwshExecutor.source, 'cli-hoisted');
});

test('walks upward from deeper CLI entry paths instead of assuming two levels', (t) => {
  const base = makeTemp(t);
  const cli = makeHoistedCliInstall(base, 'cli-deep', path.join('dist', 'cli', 'nested', 'bin.js'));
  const runtime = {
    env: {},
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node'), cli.binJs],
    moduleUrl: makeIsolatedModuleUrl(base),
  };

  const info = describeShippedResolution(runtime);
  assert.equal(info.ok, true);
  assert.equal(info.appRoot, cli.dshRoot);
});

test('resolves non-hoisted dependencies through pnpm symlink/junction layout', (t) => {
  const base = makeTemp(t);
  const pnpm = makeStrictPnpmInstall(base, 'pnpm-strict');
  const isolatedUrl = makeIsolatedModuleUrl(base);

  const cases = [
    {
      label: 'argv[1]',
      runtime: {
        env: {},
        resourcesPath: undefined,
        execPath: path.join(base, 'fake-node', 'node'),
        argv: [path.join(base, 'fake-node', 'node'), pnpm.linkBin],
        moduleUrl: isolatedUrl,
      },
      expectedRoot: pnpm.linkDsh,
    },
    {
      label: 'DSH_INSTALL_DIR',
      runtime: {
        env: { DSH_INSTALL_DIR: pnpm.linkDsh },
        resourcesPath: undefined,
        execPath: path.join(base, 'fake-node', 'node'),
        argv: [path.join(base, 'fake-node', 'node')],
        moduleUrl: isolatedUrl,
      },
      expectedRoot: pnpm.linkDsh,
    },
    {
      label: 'DSH_PWSH7_APP_ROOT',
      runtime: {
        env: { DSH_PWSH7_APP_ROOT: pnpm.linkDsh },
        resourcesPath: undefined,
        execPath: path.join(base, 'fake-node', 'node'),
        argv: [path.join(base, 'fake-node', 'node')],
        moduleUrl: isolatedUrl,
      },
      expectedRoot: pnpm.linkDsh,
    },
  ];

  for (const { label, runtime, expectedRoot } of cases) {
    const info = describeShippedResolution(runtime);
    assert.equal(info.ok, true, `${label}: ${info.error}`);
    assert.equal(info.appRoot, expectedRoot, label);
    const { req } = resolveShipped(runtime);
    assert.equal(req('@deepseek-ai/dsh-tools').source, 'pnpm-strict', label);
    assert.equal(req('@deepseek-ai/dsh-pwsh-sandbox').SandboxPwshExecutor.source, 'pnpm-strict', label);
  }
});

test('resolves through a symlinked bin entrypoint when supported by the OS', (t) => {
  const base = makeTemp(t);
  const cli = makeHoistedCliInstall(base, 'cli-bin-link');
  const binDir = path.join(base, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const linkPath = path.join(binDir, 'dsh');
  try {
    fs.symlinkSync(cli.binJs, linkPath, 'file');
  } catch (error) {
    if (error && (error.code === 'EPERM' || error.code === 'ENOTSUP')) {
      t.skip(`file symlinks unavailable: ${error.code}`);
      return;
    }
    throw error;
  }

  const info = describeShippedResolution({
    env: {},
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node'), linkPath],
    moduleUrl: makeIsolatedModuleUrl(base),
  });
  assert.equal(info.ok, true);
  assert.equal(info.appRoot, cli.dshRoot);
});

test('resolves relative and extensionless argv[1] paths', (t) => {
  const base = makeTemp(t);
  const pnpm = makeStrictPnpmInstall(base, 'pnpm-argv-variants');
  const isolatedUrl = makeIsolatedModuleUrl(base);

  const prevCwd = process.cwd();
  try {
    process.chdir(base);
    const relBin = path.relative(base, pnpm.linkBin);
    assert.equal(path.isAbsolute(relBin), false);
    const relInfo = describeShippedResolution({
      env: {},
      resourcesPath: undefined,
      execPath: path.join(base, 'fake-node', 'node'),
      argv: [path.join(base, 'fake-node', 'node'), relBin],
      moduleUrl: isolatedUrl,
    });
    assert.equal(relInfo.ok, true, relInfo.error);
    assert.equal(relInfo.appRoot, pnpm.linkDsh);
  } finally {
    process.chdir(prevCwd);
  }

  const extensionless = path.join(pnpm.linkDsh, 'lib', 'bin');
  const extInfo = describeShippedResolution({
    env: {},
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node'), extensionless],
    moduleUrl: isolatedUrl,
  });
  assert.equal(extInfo.ok, true, extInfo.error);
  assert.equal(extInfo.appRoot, pnpm.linkDsh);
});

test('supports DSH_INSTALL_DIR pointing at package, prefix, or Electron outer directory', (t) => {
  const base = makeTemp(t);
  const isolatedUrl = makeIsolatedModuleUrl(base);

  // 1. Direct @deepseek-ai/dsh package directory.
  const direct = makeHoistedCliInstall(base, 'install-direct');
  const directInfo = describeShippedResolution({
    env: { DSH_INSTALL_DIR: direct.dshRoot },
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node')],
    moduleUrl: isolatedUrl,
  });
  assert.equal(directInfo.ok, true);
  assert.equal(directInfo.appRoot, direct.dshRoot);

  // 2. Prefix directory containing node_modules/@deepseek-ai/dsh.
  const prefix = makeHoistedCliInstall(base, 'install-prefix');
  const prefixInfo = describeShippedResolution({
    env: { DSH_INSTALL_DIR: prefix.prefix },
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node')],
    moduleUrl: isolatedUrl,
  });
  assert.equal(prefixInfo.ok, true);
  assert.equal(prefixInfo.appRoot, prefix.dshRoot);

  // 3. Outer directory containing resources/app/dsh.
  const outer = path.join(base, 'install-electron');
  const appDsh = path.join(outer, 'resources', 'app', 'dsh');
  writeFile(path.join(appDsh, 'package.json'), JSON.stringify({ name: 'dsh-app' }));
  writeShippedSet(path.join(appDsh, 'node_modules'), 'install-electron');
  const outerInfo = describeShippedResolution({
    env: { DSH_INSTALL_DIR: outer },
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node')],
    moduleUrl: isolatedUrl,
  });
  assert.equal(outerInfo.ok, true);
  assert.equal(outerInfo.appRoot, appDsh);
});

test('preserves priority order: override > resourcesPath > execPath > DSH_INSTALL_DIR > argv[1]', (t) => {
  const base = makeTemp(t);
  const isolatedUrl = makeIsolatedModuleUrl(base);

  const overrideRoot = path.join(base, 'override-dsh');
  writeFile(path.join(overrideRoot, 'package.json'), '{}');
  writeShippedSet(path.join(overrideRoot, 'node_modules'), 'override');

  const resourcesDir = path.join(base, 'electron-res');
  const resourcesDsh = path.join(resourcesDir, 'app', 'dsh');
  writeFile(path.join(resourcesDsh, 'package.json'), '{}');
  writeShippedSet(path.join(resourcesDsh, 'node_modules'), 'resourcesPath');

  const execDir = path.join(base, 'electron-exec');
  const execDsh = path.join(execDir, 'resources', 'app', 'dsh');
  writeFile(path.join(execDsh, 'package.json'), '{}');
  writeShippedSet(path.join(execDsh, 'node_modules'), 'execPath');

  const installEnv = makeHoistedCliInstall(base, 'env-install');
  const argvCli = makeHoistedCliInstall(base, 'argv-cli');

  // All present -> DSH_PWSH7_APP_ROOT wins.
  let resolved = resolveShipped({
    env: { DSH_PWSH7_APP_ROOT: overrideRoot, DSH_INSTALL_DIR: installEnv.dshRoot },
    resourcesPath: resourcesDir,
    execPath: path.join(execDir, 'dsh'),
    argv: [path.join(execDir, 'dsh'), argvCli.binJs],
    moduleUrl: isolatedUrl,
  });
  assert.equal(resolved.appRoot, overrideRoot);
  assert.equal(resolved.req('@deepseek-ai/dsh-tools').source, 'override');

  // No override -> resourcesPath wins.
  resolved = resolveShipped({
    env: { DSH_INSTALL_DIR: installEnv.dshRoot },
    resourcesPath: resourcesDir,
    execPath: path.join(execDir, 'dsh'),
    argv: [path.join(execDir, 'dsh'), argvCli.binJs],
    moduleUrl: isolatedUrl,
  });
  assert.equal(resolved.appRoot, resourcesDsh);
  assert.equal(resolved.req('@deepseek-ai/dsh-tools').source, 'resourcesPath');

  // No override or resourcesPath -> execPath wins.
  resolved = resolveShipped({
    env: { DSH_INSTALL_DIR: installEnv.dshRoot },
    resourcesPath: undefined,
    execPath: path.join(execDir, 'dsh'),
    argv: [path.join(execDir, 'dsh'), argvCli.binJs],
    moduleUrl: isolatedUrl,
  });
  assert.equal(resolved.appRoot, execDsh);
  assert.equal(resolved.req('@deepseek-ai/dsh-tools').source, 'execPath');

  // Plain Node (non-matching execPath) -> DSH_INSTALL_DIR beats argv[1].
  resolved = resolveShipped({
    env: { DSH_INSTALL_DIR: installEnv.dshRoot },
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node'), argvCli.binJs],
    moduleUrl: isolatedUrl,
  });
  assert.equal(resolved.appRoot, installEnv.dshRoot);
  assert.equal(resolved.req('@deepseek-ai/dsh-tools').source, 'env-install');

  // Only argv[1] matches.
  resolved = resolveShipped({
    env: {},
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node'), argvCli.binJs],
    moduleUrl: isolatedUrl,
  });
  assert.equal(resolved.appRoot, argvCli.dshRoot);
  assert.equal(resolved.req('@deepseek-ai/dsh-tools').source, 'argv-cli');
});

test('describeShippedResolution reports the actual winning appRoot and null on module fallback', (t) => {
  const base = makeTemp(t);
  const decoy = path.join(base, 'decoy');
  writeFile(path.join(decoy, 'package.json'), JSON.stringify({ name: 'decoy' }));
  const cli = makeHoistedCliInstall(base, 'real-cli');
  const isolatedUrl = makeIsolatedModuleUrl(base);

  const info = describeShippedResolution({
    env: { DSH_PWSH7_APP_ROOT: decoy },
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node'), cli.binJs],
    moduleUrl: isolatedUrl,
  });
  assert.equal(info.ok, true);
  assert.equal(info.appRoot, cli.dshRoot);

  // Module fallback when all candidates fail.
  const fallbackBase = path.join(base, 'checkout');
  writeShippedSet(path.join(fallbackBase, 'node_modules'), 'module-fallback');
  const fallbackUrl = pathToFileURL(path.join(fallbackBase, 'lib', 'shipped.mjs')).href;
  const fallbackInfo = describeShippedResolution({
    env: { DSH_PWSH7_APP_ROOT: decoy },
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node')],
    moduleUrl: fallbackUrl,
  });
  assert.equal(fallbackInfo.ok, true);
  assert.equal(fallbackInfo.appRoot, null);
  assert.equal(resolveShipped({
    env: { DSH_PWSH7_APP_ROOT: decoy },
    resourcesPath: undefined,
    execPath: path.join(base, 'fake-node', 'node'),
    argv: [path.join(base, 'fake-node', 'node')],
    moduleUrl: fallbackUrl,
  }).req('@deepseek-ai/dsh-tools').source, 'module-fallback');
});

test('reports clear diagnostics without spamming ancestors without package.json', (t) => {
  const base = makeTemp(t);
  const unrelatedEntry = path.join(base, 'a', 'b', 'c', 'script.js');
  writeFile(unrelatedEntry, '// unrelated');
  const fakeNode = path.join(base, 'fake-node', 'node');
  const runtime = {
    env: {},
    resourcesPath: undefined,
    execPath: fakeNode,
    argv: [fakeNode, unrelatedEntry],
    moduleUrl: makeIsolatedModuleUrl(base),
  };

  const candidates = appRootCandidates(runtime);
  assert.ok(!candidates.includes(path.join(base, 'a', 'b', 'c')));
  assert.ok(!candidates.includes(path.join(base, 'a', 'b')));
  assert.ok(!candidates.includes(path.join(base, 'a')));

  const info = describeShippedResolution(runtime);
  assert.equal(info.ok, false);
  assert.match(info.error, /DSH_PWSH7_APP_ROOT/);
  assert.match(info.error, /module location/);
});

test('default process-backed shipped() and defineTool() cache and reset cleanly', (t) => {
  const base = makeTemp(t);
  const firstRoot = path.join(base, 'first-dsh');
  writeFile(path.join(firstRoot, 'package.json'), '{}');
  writeShippedSet(path.join(firstRoot, 'node_modules'), 'first');

  const secondRoot = path.join(base, 'second-dsh');
  writeFile(path.join(secondRoot, 'package.json'), '{}');
  writeShippedSet(path.join(secondRoot, 'node_modules'), 'second');

  const prevOverride = process.env.DSH_PWSH7_APP_ROOT;
  t.after(() => {
    if (prevOverride === undefined) delete process.env.DSH_PWSH7_APP_ROOT;
    else process.env.DSH_PWSH7_APP_ROOT = prevOverride;
    resetShippedRequire();
  });

  process.env.DSH_PWSH7_APP_ROOT = firstRoot;
  resetShippedRequire();
  assert.equal(shipped('@deepseek-ai/dsh-tools').source, 'first');
  assert.deepEqual(defineTool({ name: 'demo' }), { source: 'first', options: { name: 'demo' } });

  // Cached value stays active until resetShippedRequire() is called.
  process.env.DSH_PWSH7_APP_ROOT = secondRoot;
  assert.equal(shipped('@deepseek-ai/dsh-tools').source, 'first');
  resetShippedRequire();
  assert.equal(shipped('@deepseek-ai/dsh-tools').source, 'second');
  assert.equal(describeShippedResolution().appRoot, secondRoot);
});
