// Load the shipped @deepseek-ai packages from the running DSH installation.
//
// A profile-installed bundle is a linked directory outside the DSH install, so a bare
// `import '@deepseek-ai/dsh-tools'` fails with ERR_MODULE_NOT_FOUND (verified live).
// Under Electron Desktop, patched `fs`/`createRequire` can read app.asar, so we root a CommonJS
// require at the dsh install's package.json. Under a plain-Node host (`dsh web` CLI, where
// `process.resourcesPath` is undefined and `process.execPath` is `node`), we also check
// `DSH_INSTALL_DIR` and walk upward from `process.argv[1]`. Node 22+/24 supports `require()` of
// ESM packages, and the shipped tools are ESM, so named exports arrive on the returned namespace
// object.
//
// `DSH_PWSH7_APP_ROOT` overrides the install root for tests or unusual layouts; it must
// point at the directory that contains the shipped `node_modules` (normally
// `<resources>/app.asar/dsh` on Electron Desktop or `<install>/node_modules/@deepseek-ai/dsh`
// under a CLI install).

import { existsSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

let cachedResolution;

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function tryRealpath(path) {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

function trimNonEmpty(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function addDirWithLayouts(add, base) {
  add(base);
  add(join(base, 'resources', 'app.asar', 'dsh'));
  add(join(base, 'resources', 'app', 'dsh'));
  add(join(base, 'node_modules', '@deepseek-ai', 'dsh'));
}

function addArgvEntryCandidates(add, rawEntry) {
  const trimmed = trimNonEmpty(rawEntry);
  if (trimmed === undefined) return;
  let entry = trimmed;
  if (entry.startsWith('file:')) {
    try {
      entry = fileURLToPath(entry);
    } catch {
      return;
    }
  }
  const absEntry = resolve(entry);
  const starts = [];
  const addStart = (dir) => {
    if (typeof dir === 'string' && dir.length > 0 && !starts.includes(dir)) {
      starts.push(dir);
    }
  };
  addStart(isDirectory(absEntry) ? absEntry : dirname(absEntry));
  const realEntry = tryRealpath(absEntry);
  if (realEntry !== undefined) {
    addStart(isDirectory(realEntry) ? realEntry : dirname(realEntry));
  } else {
    // Handle extensionless entries (e.g. `node .../lib/bin` for `bin.js`).
    addStart(tryRealpath(dirname(absEntry)));
  }
  for (const start of starts) {
    let dir = start;
    while (true) {
      if (existsSync(join(dir, 'package.json'))) add(dir);
      const nestedDsh = join(dir, 'node_modules', '@deepseek-ai', 'dsh');
      if (existsSync(join(nestedDsh, 'package.json'))) add(nestedDsh);
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
}

/**
 * Candidate DSH install roots in priority order (deduplicated).
 * @param {{ env?: NodeJS.ProcessEnv, resourcesPath?: string, execPath?: string, argv?: string[] }} [runtime]
 * @returns {string[]}
 */
export function appRootCandidates(runtime = process) {
  const candidates = [];
  const seen = new Set();
  const add = (value) => {
    const trimmed = trimNonEmpty(value);
    if (trimmed === undefined || seen.has(trimmed)) return;
    seen.add(trimmed);
    candidates.push(trimmed);
  };
  const env = runtime?.env ?? {};
  const override = trimNonEmpty(env.DSH_PWSH7_APP_ROOT);
  if (override !== undefined) add(resolve(override));
  const resources = trimNonEmpty(runtime?.resourcesPath);
  if (resources !== undefined) {
    add(join(resources, 'app.asar', 'dsh'));
    add(join(resources, 'app', 'dsh'));
  }
  const execPath = trimNonEmpty(runtime?.execPath);
  if (execPath !== undefined) {
    const installRoot = dirname(execPath);
    add(join(installRoot, 'resources', 'app.asar', 'dsh'));
    add(join(installRoot, 'resources', 'app', 'dsh'));
  }
  const dshInstallDir = trimNonEmpty(env.DSH_INSTALL_DIR);
  if (dshInstallDir !== undefined) {
    addDirWithLayouts(add, resolve(dshInstallDir));
  }
  addArgvEntryCandidates(add, runtime?.argv?.[1]);
  return candidates;
}

/**
 * Resolve the shipped package `require` function and the winning app root (`null` when resolved
 * from this module's own location).
 * @param {{ env?: NodeJS.ProcessEnv, resourcesPath?: string, execPath?: string, argv?: string[], moduleUrl?: string }} [runtime]
 * @returns {{ req: NodeRequire, appRoot: string | null }}
 */
export function resolveShipped(runtime = process) {
  const candidates = appRootCandidates(runtime);
  const errors = [];
  for (const root of candidates) {
    const manifest = resolve(join(root, 'package.json'));
    if (!existsSync(manifest)) continue;
    // In strict pnpm layouts, `node_modules/@deepseek-ai/dsh` is a symlink/junction into `.pnpm`.
    // Node's `createRequire` does not realpath its argument, so resolving through the realpath
    // finds sibling dependencies inside `.pnpm/.../node_modules`; keep the lexical path as a
    // fallback for external `pnpm link` targets.
    const realManifest = tryRealpath(manifest);
    const manifests = realManifest !== undefined && realManifest !== manifest
      ? [realManifest, manifest]
      : [manifest];
    let lastError;
    for (const candidateManifest of manifests) {
      try {
        const req = createRequire(candidateManifest);
        req.resolve('@deepseek-ai/dsh-tools');
        return { req, appRoot: root };
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError !== undefined) {
      errors.push(`${root}: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
    }
  }
  // Source checkout / CLI runs resolve shipped packages normally from this module's location.
  try {
    const req = createRequire(runtime?.moduleUrl ?? import.meta.url);
    req.resolve('@deepseek-ai/dsh-tools');
    return { req, appRoot: null };
  } catch (error) {
    errors.push(`module location: ${error instanceof Error ? error.message : String(error)}`);
  }
  throw new Error(
    'pwsh7-router: cannot locate the shipped @deepseek-ai packages. '
    + `Tried: ${candidates.join(' | ') || '(no candidates)'}. `
    + `Set DSH_PWSH7_APP_ROOT to the dsh app root. Details: ${errors.join(' | ')}`,
  );
}

function getResolution() {
  cachedResolution ??= resolveShipped(process);
  return cachedResolution;
}

/**
 * Load one shipped package through the DSH installation's module resolution.
 * @param {string} specifier package specifier, e.g. '@deepseek-ai/dsh-shell'.
 * @returns {any} the package namespace (ESM exports are reachable as properties).
 */
export function shipped(specifier) {
  return getResolution().req(specifier);
}

/** `defineTool` from the shipped tool registry, bound lazily. */
export function defineTool(options) {
  return shipped('@deepseek-ai/dsh-tools').defineTool(options);
}

/** Diagnostic fact for the setup/status tool; does not throw when resolution fails. */
export function describeShippedResolution(runtime) {
  try {
    const { req, appRoot } = runtime === undefined ? getResolution() : resolveShipped(runtime);
    return {
      ok: true,
      appRoot,
      tools: req.resolve('@deepseek-ai/dsh-tools'),
      shell: req.resolve('@deepseek-ai/dsh-shell'),
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Reset the cached require (tests only). */
export function resetShippedRequire() {
  cachedResolution = undefined;
}

// Keep the path delimiter import used for future executable lookups in this module's tests.
export const PATH_DELIMITER = delimiter;
