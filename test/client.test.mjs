// test/client.test.mjs — the browser half's packaging and render contract.
//
// DSH only serves a plugin's client bundle when `package.json` declares `dsh.client` and exports
// `./client`; a typo there is a dialog that never appears, with no host error. These checks are the
// cheap guard for that failure mode, plus a syntax check of the classic script and render smoke
// tests for both surfaces: the v0.2 setup dialog and the v0.3 Settings page.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const CLIENT_SOURCE = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8');

/** Self-check ids the host reports; each title comes from `selfcheck.<id>`. */
const SELFCHECK_IDS = [
  'plugin-version', 'route', 'executable', 'version', 'config', 'install',
  'path-env', 'shipped', 'sandbox', 'install-job', 'routes', 'executor-runtime',
];

/** Settings-page copy that must exist in BOTH dictionaries. */
const SETTINGS_KEYS = [
  'settingsNav', 'settingsTitle', 'settingsSubtitle', 'loading', 'loadFailed', 'notInstalled',
  'statusReady', 'statusReadyNoVersion', 'sectionInstall', 'sectionRoute', 'sectionActions',
  'labelPsVersion', 'labelSystemInstall', 'labelPath', 'labelDirectory', 'labelScope', 'labelMethod',
  'labelConfig', 'labelManaged', 'labelRemovable', 'labelUserCopy', 'labelSystemCopy',
  'labelPathEntry', 'yes', 'no', 'unknown', 'scopeUser', 'scopeSystem', 'methodPortable',
  'methodWinget', 'methodAuto', 'methodExisting', 'methodMsi', 'methodLegacyPortable',
  'methodStore', 'methodChocolatey', 'methodScoop', 'methodMsix',
  'manualMsi', 'manualZip', 'manualUpgradeMsi', 'manualUpgradeZip',
  'manualMsix', 'manualMsixBundle', 'manualUpgradeMsix', 'manualUpgradeMsixBundle',
  'installedNone', 'routePlugin', 'routeSystem',
  'routePwsh5', 'routePluginHint', 'routeSystemHint', 'routePwsh5Hint', 'routeSystemPath',
  'routeSystemMissing', 'routeSaving', 'routeSaved', 'legacySystemHint',
  'actionInstall', 'actionInstallHint', 'actionRelocate', 'actionRelocateHint', 'relocateConfirm',
  'relocateConfirmButton', 'relocateStarted', 'relocateDone', 'relocateDoneNoPath',
  'relocateConfirmButtonMsix', 'relocateStartedMsix', 'relocateDoneMsix', 'relocateDoneMsixNoPath',
  'actionRelocateHintMsix', 'relocateConfirmMsix', 'updateToSystemMsix', 'installSystemMsix',
  'pickerLabel', 'pickerAutomatic', 'pickerActive', 'pickerUnverified', 'pickerHint',
  'pickerSystemHint', 'pickerPwsh5Hint', 'pickerLoading', 'pickerEmpty', 'pickerMissing',
  'pickerSaving', 'pickerSaved', 'pickerAutomaticSaved',
  'relocateRemoved', 'relocateFailed', 'actionUninstall', 'actionUninstallHint',
  'uninstallConfirm', 'uninstallConfirmButton', 'uninstallDone', 'uninstallWarnings',
  'actionFailed', 'elevationRequired', 'elevationHint', 'busyJob', 'selfcheckRun',
  'selfcheckRunning', 'selfcheckSummary', 'selfcheckAt', 'selfcheckEmpty', 'statusWarn',
  'statusFail', 'confirmCancel',
  'sectionDialect', 'dialectHint', 'dialectCommon', 'dialectCommonHint', 'dialectForce',
  'dialectForceHint', 'dialectMeasured', 'dialectSaved', 'dialectSaving',
  'dialectToggleCommon', 'dialectToggleForce',
  ...SELFCHECK_IDS.map((id) => `selfcheck.${id}`),
];

// ---------------------------------------------------------------------------
// Static packaging checks
// ---------------------------------------------------------------------------

test('package.json declares the Web client artifact and ships it', () => {
  assert.equal(PACKAGE.dsh.client.platform, 'web');
  assert.equal(PACKAGE.dsh.client.immediately, true);
  assert.ok(PACKAGE.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'));
  assert.equal(PACKAGE.exports['./client'], './client.js');
  assert.ok(PACKAGE.files.includes('client.js'));
  assert.ok(PACKAGE.files.includes('lib'));
});

test('index.js installs the routing features on the bare package row', () => {
  const source = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');
  assert.match(source, /import \{ installRouterFeatures \} from '\.\/lib\/router-features\.mjs'/);
  assert.match(source, /installRouterFeatures\(ctx\)/);
});

test('the bundle patch keeps the bare package row that owns the client bundle', () => {
  const patch = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8');
  const names = [...patch.matchAll(/^\s*name:\s*'([^']+)'/gm)].map((match) => match[1]);
  assert.deepEqual(names, ['dsh-plugin-pwsh7/pwsh-executor', 'dsh-plugin-pwsh7']);
  // DSH's scanner only accepts a bare specifier as a client source; the subpath row is skipped.
  assert.ok(names.includes('dsh-plugin-pwsh7'));
  assert.ok(names.includes('dsh-plugin-pwsh7/pwsh-executor'));
  // DSH patch semantics: `name` on an id-targeted entry asserts the row, it does not rename it.
  // The stock executor is disabled and the router executor is inserted under its own id.
  assert.match(patch, /- id: pwsh-sandbox\r?\n\s+disabled: true/);
  assert.match(patch, /- id: pwsh7-executor\r?\n\s+name: 'dsh-plugin-pwsh7\/pwsh-executor'/);
});

test('client.js is a valid classic script', () => {
  // Compile without executing: the bundle needs `window.__ModuleLoader__`, which this test has
  // no business faking, but a syntax error must fail here rather than silently in the browser.
  assert.doesNotThrow(() => new vm.Script(CLIENT_SOURCE, { filename: 'client.js' }));
});

test('the bundle registers exactly one loader entry under the package name', () => {
  assert.match(CLIENT_SOURCE, /window\.__ModuleLoader__\.load\(/);
  assert.match(CLIENT_SOURCE, /id: PLUGIN_ID/);
  assert.match(CLIENT_SOURCE, /var PLUGIN_ID = 'dsh-plugin-pwsh7'/);
  assert.equal((CLIENT_SOURCE.match(/__ModuleLoader__\.load\(/g) || []).length, 1);
  // One factory, and the client services it injects are exactly the two it uses.
  assert.equal((CLIENT_SOURCE.match(/factory: function \(require\)/g) || []).length, 1);
  assert.match(CLIENT_SOURCE, /inject: \['slots', 'locale'\]/);
});

test('the client registers the setup dialog into the shell overlay slot', () => {
  assert.match(CLIENT_SOURCE, /ctx\.slots\.inject\('shell\.overlay'/);
  assert.match(CLIENT_SOURCE, /name: 'shell\.overlay'/);
  assert.match(CLIENT_SOURCE, /locale: LOCALE_NS/);
});

test('the setup dialog keeps its four routes and streams progress', () => {
  assert.match(CLIENT_SOURCE, /var ROUTE_STATE = '\/pwsh7\/state'/);
  assert.match(CLIENT_SOURCE, /var ROUTE_EVENTS = '\/pwsh7\/events'/);
  assert.match(CLIENT_SOURCE, /var ROUTE_INSTALL = '\/pwsh7\/install'/);
  assert.match(CLIENT_SOURCE, /var ROUTE_CANCEL = '\/pwsh7\/cancel'/);
  assert.match(CLIENT_SOURCE, /new EventSource\(ROUTE_EVENTS\)/);
  assert.match(CLIENT_SOURCE, /missingSeq/);
  assert.match(CLIENT_SOURCE, /setInterval\(refresh, POLL_MS\)/);
});

test('the settings page is registered as a settings.section for pwsh7', () => {
  assert.match(CLIENT_SOURCE, /ctx\.slots\.inject\('settings\.section'/);
  assert.match(CLIENT_SOURCE, /name: 'settings\.section'/);
  assert.match(CLIENT_SOURCE, /id: 'pwsh7'/);
  assert.match(CLIENT_SOURCE, /order: 80/);
  // The nav row and the page's `t` come from the same bound translator.
  assert.match(CLIENT_SOURCE, /label: function \(\) \{ return translate\('settingsNav'\); \}/);
  assert.match(CLIENT_SOURCE, /inject: function \(\) \{ return \{ t: translate \}; \}/);

  const { registrations, dictionaries } = boot();
  const entry = registrations.find((candidate) => candidate.options.name === 'settings.section');
  assert.ok(entry, 'settings.section was registered');
  assert.equal(entry.options.id, 'pwsh7');
  assert.equal(entry.options.order, 80);
  assert.equal(entry.options.locale, 'pwsh7');
  assert.equal(entry.options.label(), dictionaries.en.settingsNav);
  assert.equal(typeof entry.options.inject().t, 'function');
  assert.equal(entry.options.inject().t('routePlugin'), dictionaries.en.routePlugin);
});

test('the composer dock registers the pwsh7 prompt toggle beside the model picker', () => {
  assert.match(CLIENT_SOURCE, /ctx\.slots\.inject\('conversation\.input\.right'/);
  assert.match(CLIENT_SOURCE, /id: 'pwsh7-prompt-toggle'/);
  const { registrations } = boot();
  const entry = registrations.find((candidate) => candidate.options.name === 'conversation.input.right');
  assert.ok(entry, 'the composer control-row slot is registered');
  assert.equal(entry.options.id, 'pwsh7-prompt-toggle');
  assert.equal(typeof entry.options.inject().t, 'function');
});

test('the settings page talks to every v0.3 maintenance route', () => {
  assert.match(CLIENT_SOURCE, /var ROUTE_ROUTE = '\/pwsh7\/route'/);
  assert.match(CLIENT_SOURCE, /var ROUTE_UNINSTALL = '\/pwsh7\/uninstall'/);
  assert.match(CLIENT_SOURCE, /var ROUTE_RELOCATE = '\/pwsh7\/relocate'/);
  assert.match(CLIENT_SOURCE, /var ROUTE_SELFCHECK = '\/pwsh7\/selfcheck'/);
  assert.match(CLIENT_SOURCE, /postJson\(ROUTE_ROUTE, \{ mode: mode \}\)/);
  assert.match(CLIENT_SOURCE, /postJson\(ROUTE_UNINSTALL, \{ confirm: true, scope: 'user' \}\)/);
  assert.match(CLIENT_SOURCE, /postJson\(ROUTE_RELOCATE, \{ removeUser: true, method: 'auto' \}\)/);
  assert.match(CLIENT_SOURCE, /postJson\(ROUTE_SELFCHECK, \{\}\)/);
  // Elevation refusals carry `requiresElevation` + `hint`; the page must render both.
  assert.match(CLIENT_SOURCE, /requiresElevation/);
  assert.match(CLIENT_SOURCE, /elevationRequired/);
  // Localized self-check titles are looked up by the server's id.
  assert.match(CLIENT_SOURCE, /t\('selfcheck\.' \+ id\)/);
  // Live progress reuses the dialog's phase/percent presentation.
  assert.match(CLIENT_SOURCE, /busyPhase\(host\.phase\)/);
  assert.match(CLIENT_SOURCE, /data-indeterminate/);
});

test('the settings page consumes the finished relocation reported in the state snapshot', () => {
  // `state.relocate` is not cleared by later snapshots, so it is adopted exactly once, keyed by a
  // signature, and a new action supersedes the previous report.
  assert.match(CLIENT_SOURCE, /relocateNoticeFor\(t, next\.relocate\)/);
  assert.match(CLIENT_SOURCE, /relocateSignature\(next\.relocate\)/);
  assert.match(CLIENT_SOURCE, /relocateSignature\(host\.raw\.relocate\)/);
  assert.match(CLIENT_SOURCE, /relocateSeen/);
  assert.match(CLIENT_SOURCE, /relocate\.relocated === true/);
  assert.match(CLIENT_SOURCE, /relocate\.systemPath/);
  assert.match(CLIENT_SOURCE, /relocate\.removedUserCopy/);
  assert.match(CLIENT_SOURCE, /relocate\.warnings/);
  assert.match(CLIENT_SOURCE, /relocate\.error/);
  // The outcome is copy from the dictionaries, never a hard-coded English sentence.
  assert.match(CLIENT_SOURCE, /t\('relocateDone'\)/);
  assert.match(CLIENT_SOURCE, /t\('relocateFailed'\)/);
});

test('both dictionaries carry every phase the host can send', () => {
  for (const key of ['downloading', 'extracting', 'verifying', 'installing', 'cancelling']) {
    const pattern = new RegExp(`\\n\\s*${key}: '[^']+'`);
    assert.match(CLIENT_SOURCE, pattern, `missing ${key} copy`);
  }
  assert.match(CLIENT_SOURCE, /var EN = \{/);
  assert.match(CLIENT_SOURCE, /var ZH = \{/);
});

// ---------------------------------------------------------------------------
// Harness: run the classic script under a fake loader and a fake React runtime.
// ---------------------------------------------------------------------------

function makeTranslate(dictionary) {
  return function translate(key, params) {
    const text = dictionary !== undefined && Object.prototype.hasOwnProperty.call(dictionary, key)
      ? dictionary[key]
      : key;
    if (!params) return text;
    return String(text).replace(/\{(\w+)\}/g, (match, name) => (
      Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
    ));
  };
}

/**
 * A tiny hook runtime: `useState` consumes an index into `overrides`, `useEffect` records the
 * callback for tests that want to mount (nothing runs automatically), and every setter is captured
 * so an event-driven update can be inspected without a real renderer.
 */
function makeReactStub(overrides = new Map(), captured = {}) {
  let stateIndex = 0;
  if (!Array.isArray(captured.setters)) captured.setters = [];
  if (!Array.isArray(captured.effects)) captured.effects = [];
  return {
    Fragment: Symbol('Fragment'),
    createElement(type, props) {
      const children = Array.prototype.slice.call(arguments, 2);
      return { type, props: props || {}, children };
    },
    useState(initial) {
      const at = stateIndex;
      stateIndex += 1;
      return [overrides.has(at) ? overrides.get(at) : initial, (next) => {
        captured.setters[at] = next;
      }];
    },
    useRef(initial) {
      return { current: initial };
    },
    useEffect(callback) {
      captured.effects.push(callback);
    },
  };
}

/**
 * Execute client.js in a fresh VM, call its factory, and apply the plugin to a fake cordis context.
 * @param {Map<number, unknown>} overrides per-render useState values.
 * @param {object} options optional `fetch`/`EventSource` fakes and render-tracking.
 * @returns {{dictionaries: object, registrations: object[], captured: object}}
 */
function boot(overrides = new Map(), options = {}) {
  let captured = null;
  const runtime = { setters: [], effects: [], cleanups: [], timers: new Map() };
  const sandbox = {
    console,
    navigator: { language: 'en-US' },
    document: { documentElement: { lang: 'en' } },
    window: {
      __ModuleLoader__: {
        load(optionsArg) {
          captured = optionsArg;
        },
      },
    },
  };
  // Track every timer the bundle creates. Even a test that forgets to unmount cannot leave a
  // polling interval behind and hang the process-isolated `node --test` child.
  sandbox.setInterval = (callback, ms) => {
    const id = setInterval(callback, ms);
    runtime.timers.set(id, 'interval');
    return id;
  };
  sandbox.setTimeout = (callback, ms) => {
    const id = setTimeout(callback, ms);
    runtime.timers.set(id, 'timeout');
    return id;
  };
  sandbox.clearInterval = (id) => {
    runtime.timers.delete(id);
    clearInterval(id);
  };
  sandbox.clearTimeout = (id) => {
    runtime.timers.delete(id);
    clearTimeout(id);
  };
  if (options.fetch !== undefined) sandbox.fetch = options.fetch;
  if (options.EventSource !== undefined) sandbox.EventSource = options.EventSource;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(CLIENT_SOURCE, sandbox, { filename: 'client.js' });
  assert.ok(captured !== null, 'the client registered a module');
  assert.equal(captured.id, 'dsh-plugin-pwsh7');

  /** Mount: run every recorded effect once and keep its cleanup for {@link runtime.dispose}. */
  runtime.runEffects = () => {
    for (const effect of runtime.effects.slice()) {
      const cleanup = effect();
      if (typeof cleanup === 'function') runtime.cleanups.push(cleanup);
    }
    runtime.effects.length = 0;
  };
  /** Unmount: run effect cleanups and clear any timer the bundle did not clear itself. */
  runtime.dispose = () => {
    for (const cleanup of runtime.cleanups.splice(0)) {
      try {
        cleanup();
      } catch (error) {
        // A cleanup that throws must not hide a test result.
      }
    }
    for (const [id, kind] of [...runtime.timers]) {
      if (kind === 'interval') clearInterval(id);
      else clearTimeout(id);
      runtime.timers.delete(id);
    }
  };

  const dictionaries = {};
  const registrations = [];
  const react = makeReactStub(overrides, runtime);
  const plugin = captured.factory((specifier) => {
    assert.equal(specifier, 'react');
    return react;
  });

  plugin.apply({
    locale: {
      register(namespace, locale, dictionary) {
        assert.equal(namespace, 'pwsh7');
        dictionaries[locale] = dictionary;
        return () => {};
      },
      bind() {
        return (key, params) => makeTranslate(dictionaries.en)(key, params);
      },
      getLocale() {
        return { active: 'en' };
      },
    },
    effect(run) {
      return run();
    },
    slots: {
      inject(_name, register) {
        register();
      },
      register(optionsArg, component) {
        registrations.push({ options: optionsArg, component });
        return () => {};
      },
    },
  });

  return { dictionaries, registrations, captured: runtime };
}

/** Render one registered slot; `t` comes from the registration's own inject when it has one. */
function renderSlot(booted, name, extraProps = {}) {
  const entry = booted.registrations.find((candidate) => candidate.options.name === name);
  assert.ok(entry, `no registration for slot ${name}`);
  const injected = typeof entry.options.inject === 'function' ? entry.options.inject() : {};
  const translate = typeof injected.t === 'function' ? injected.t : makeTranslate(booted.dictionaries.en);
  return entry.component(Object.assign({ t: translate }, extraProps));
}

function findNode(node, predicate, found = []) {
  if (node === null || typeof node !== 'object') return found;
  if (predicate(node)) found.push(node);
  for (const child of node.children || []) {
    if (Array.isArray(child)) {
      for (const nested of child) findNode(nested, predicate, found);
    } else {
      findNode(child, predicate, found);
    }
  }
  return found;
}

function textOf(node) {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (node === null || typeof node !== 'object') return '';
  return (node.children || []).map(textOf).join(' ');
}

function findByAction(tree, action) {
  return findNode(tree, (node) => node.props !== undefined && node.props['data-action'] === action);
}

// ---------------------------------------------------------------------------
// Setup dialog render smoke tests
// ---------------------------------------------------------------------------

function renderDialog(host) {
  // Hook order in Pwsh7SetupDialog: 0 host snapshot, 1 open, 2 busy, 3 local error, 4 scope.
  const booted = boot(new Map([[0, host], [1, true]]));
  const tree = renderSlot(booted, 'shell.overlay');
  assert.equal(booted.registrations.length, 3);
  return tree;
}

test('a persistent executor fault is shown even when the setup dialog is closed', () => {
  const host = { found: true, runtimeHealth: { status: 'conflict', issueId: 'incident-1' } };
  const booted = boot(new Map([[0, host], [1, false]]));
  const tree = renderSlot(booted, 'shell.overlay');
  assert.match(textOf(tree), /Another executor owns/);
  assert.match(textOf(tree), /pwsh-sandbox/);
  assert.match(textOf(tree), /disable and re-enable pwsh7-executor/);
  assert.match(textOf(tree), /save your work and restart DSH/);
  assert.equal(findNode(tree, (node) => node.props?.role === 'dialog').length, 0, 'notice does not open a modal or steal focus');
  const dismiss = findByAction(tree, 'runtime-dismiss')[0];
  assert.ok(dismiss);
  dismiss.props.onClick();
  assert.ok(booted.captured.setters.includes('incident-1'));
});

test('healthy and settling executor states do not open a warning', () => {
  for (const status of ['ready', 'starting', 'unknown']) {
    const tree = renderSlot(boot(new Map([[0, { found: true, runtimeHealth: { status } }], [1, false]])), 'shell.overlay');
    assert.equal(tree, null);
  }
});

test('closed setup keeps polling for runtime faults when EventSource is unavailable', (t) => {
  const booted = boot(new Map([[0, { found: true }], [1, false]]), {
    fetch: async () => ({ ok: true, json: async () => ({ found: true }) }),
  });
  t.after(() => booted.captured.dispose());
  renderSlot(booted, 'shell.overlay');
  booted.captured.runEffects();
  assert.ok([...booted.captured.timers.values()].includes('interval'));
});

test('settings keeps recovery instructions visible for an executor fault', () => {
  const tree = renderSettings(new Map([[0, makeState({ runtimeHealth: { status: 'missing', issueId: 'incident-2' } })]]));
  assert.match(textOf(tree), /shell service is unavailable/);
  assert.match(textOf(tree), /pwsh7-executor/);
  assert.match(textOf(tree), /Reinstalling PowerShell/);
});

test('the dialog renders a downloading state with a progress bar', () => {
  const tree = renderDialog({
    found: false,
    phase: 'downloading',
    percent: 42,
    received: 420,
    total: 1000,
    missingSeq: 1,
    installRoot: 'C:\\Users\\Tester\\AppData\\Local\\dsh\\pwsh7',
    releasesUrl: 'https://github.com/PowerShell/PowerShell/releases/latest',
  });
  const dialogs = findNode(tree, (node) => node.props && node.props.role === 'dialog');
  assert.equal(dialogs.length, 1);
  assert.equal(dialogs[0].props['aria-modal'], 'true');
  const bars = findNode(tree, (node) => node.props && node.props.className === 'pwsh7_bar');
  assert.equal(bars.length, 1);
  assert.equal(bars[0].props.style.width, '42%');
  assert.match(textOf(tree), /Downloading PowerShell 7/);
  assert.match(textOf(tree), /420 B \/ 1000 B \(42%\)/);
});

test('the dialog renders the installed and failed states', () => {
  const installed = renderDialog({
    found: true,
    phase: 'done',
    percent: 100,
    received: 10,
    total: 10,
    missingSeq: 2,
    installRoot: 'C:\\root',
    version: '7.6.7',
    path: 'C:\\root\\powershell7\\7.6.7\\pwsh.exe',
    releasesUrl: 'https://example.test',
  });
  assert.match(textOf(installed), /PowerShell 7 is installed/);
  assert.match(textOf(installed), /7\.6\.7/);

  const failed = renderDialog({
    found: false,
    phase: 'error',
    percent: null,
    received: 0,
    total: null,
    missingSeq: 3,
    installRoot: 'C:\\root',
    error: 'network unreachable',
    releasesUrl: 'https://example.test',
  });
  assert.match(textOf(failed), /PowerShell 7 could not be installed/);
  assert.match(textOf(failed), /network unreachable/);
});

test('the settings page renders the opt-in prompt guidance with its disclosed cost', () => {
  const tree = renderSettings(new Map([[0, makeState({
    dialect: {
      common: true,
      force: true,
      sizes: { commonChars: 1000, commonTokens: 250, forcedChars: 1200, forcedTokens: 300 },
    },
  })]]));
  const text = textOf(tree);
  assert.ok(text.includes('Prompt guidance'));
  assert.ok(text.includes('Common PowerShell 7 guidance'));
  assert.ok(text.includes('Force PowerShell 7 mode'));
  assert.ok(text.includes('250 tokens per request (1000 characters)'));
  assert.ok(text.includes('300 tokens per request (1200 characters)'));
  assert.ok(text.includes('98%'));

  const boxes = findNode(tree, (node) => node.props !== undefined && node.props.type === 'checkbox');
  // Two prompt-guidance toggles plus the deletion-protection switch (on by default).
  assert.equal(boxes.length, 3);
  assert.equal(boxes[0].props.checked, true);
  assert.equal(boxes[1].props.checked, true);
  assert.equal(boxes[2].props.checked, true);
});

test('an existing PowerShell 7 keeps the first-run dialog open across state frames', async () => {
  const instances = [];
  class FakeEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = {};
      instances.push(this);
    }
    addEventListener(name, handler) {
      (this.listeners[name] ??= []).push(handler);
    }
    close() {}
    emit(name, data) {
      for (const handler of this.listeners[name] ?? []) handler({ data });
    }
  }

  const pending = makeState({ onboarding: { completed: false } });
  const booted = boot(new Map(), {
    EventSource: FakeEventSource,
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(pending) }),
  });
  renderSlot(booted, 'shell.overlay');
  booted.captured.runEffects();
  try {
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(booted.captured.setters[1], true, 'the first load opens it');

    instances[0].emit('state', JSON.stringify(makeState({ onboarding: { completed: false } })));
    assert.equal(booted.captured.setters[1], true, 'an unchanged frame does not close it');

    instances[0].emit('state', JSON.stringify(makeState({ onboarding: { completed: true } })));
    assert.equal(booted.captured.setters[1], false, 'the confirmed flag closes it');
  } finally {
    booted.captured.dispose();
  }
});

test('the setup dialog confirms an already-detected PowerShell 7 and offers the guidance', () => {
  const tree = renderDialog({
    found: true,
    phase: 'idle',
    missingSeq: 0,
    path: PWSH_PATH,
    version: '7.6.7',
    source: 'detected',
    install: { scope: 'system', method: 'existing' },
    onboarding: { completed: false },
    dialect: {
      common: false,
      force: false,
      sizes: { commonChars: 1000, commonTokens: 250, forcedChars: 1200, forcedTokens: 300 },
    },
  });
  const text = textOf(tree);
  assert.ok(text.includes('PowerShell 7 is ready'), 'ready title');
  assert.ok(text.includes('automatic detection'), 'source');
  assert.ok(text.includes('System'), 'scope');
  assert.ok(text.includes(PWSH_PATH), 'executable path');
  assert.ok(text.includes('7.6.7'), 'version');
  assert.ok(text.includes('Prompt guidance'), 'guidance section');
  const boxes = findNode(tree, (node) => node.props !== undefined && node.props.type === 'checkbox');
  assert.equal(boxes.length, 2);
  const buttons = findNode(tree, (node) => node.props !== undefined && node.props.type === 'button');
  assert.ok(buttons.some((button) => textOf(button).includes('Done')), 'confirm button');
});

test('an installed PowerShell 7 opens the first-run dialog without claiming it is missing', () => {
  const tree = renderDialog({
    found: true,
    phase: 'idle',
    missingSeq: 0,
    path: PWSH_PATH,
    version: '7.6.7',
    source: 'config',
    install: { scope: 'system', method: 'msi' },
    onboarding: { completed: false },
    latest: {
      version: '7.6.9',
      current: '7.6.7',
      updateAvailable: true,
      checkedAt: 1,
      error: null,
      msiUrl: 'https://example.test/PowerShell-7.6.9-win-x64.msi',
      zipUrl: 'https://example.test/PowerShell-7.6.9-win-x64.zip',
    },
    dialect: {
      common: false,
      force: false,
      sizes: { commonChars: 1000, commonTokens: 250, forcedChars: 1200, forcedTokens: 300 },
    },
  });
  const text = textOf(tree);
  assert.ok(text.includes('PowerShell 7 setup'), 'ready title');
  assert.ok(text.includes('PowerShell 7 is installed. Confirm the setup choices below.'), 'ready lead');
  assert.ok(!text.includes('PowerShell 7 was not found on this machine.'), 'must not claim it is missing');
  assert.ok(text.includes('Manual MSI upgrade'), 'manual MSI upgrade link');
  const links = findNode(tree, (node) => node.type === 'a' && typeof node.props.href === 'string');
  assert.ok(links.some((link) => link.props.href.endsWith('.msi')));
});

test('the first-run install defaults to the system MSI and offers manual MSI/ZIP links', () => {
  const tree = renderDialog({
    found: false,
    phase: 'idle',
    installRoot: 'C:\\root',
    releasesUrl: 'https://example.test/releases/latest',
    latest: {
      version: '7.6.9',
      msiUrl: 'https://example.test/PowerShell-7.6.9-win-x64.msi',
      zipUrl: 'https://example.test/PowerShell-7.6.9-win-x64.zip',
    },
  });
  const selects = findNode(tree, (node) => node.type === 'select');
  assert.equal(selects.length, 1);
  assert.equal(selects[0].props.value, 'system', 'the first-run install defaults to system/MSI');
  const links = findNode(tree, (node) => node.type === 'a' && typeof node.props.href === 'string');
  assert.ok(links.some((link) => link.props.href.endsWith('.msi')), 'manual MSI link');
  assert.ok(links.some((link) => link.props.href.endsWith('.zip')), 'manual ZIP link');
  assert.ok(textOf(tree).includes('Manual MSI download'));
});

test('a release without an MSI labels the system action as the app package', () => {
  const userCopy = renderDialog({
    found: true,
    phase: 'idle',
    missingSeq: 0,
    path: PWSH_PATH,
    version: '7.6.7',
    source: 'config',
    install: { scope: 'user', method: 'portable' },
    onboarding: { completed: false },
    latest: {
      version: '7.7.0',
      current: '7.6.7',
      updateAvailable: true,
      checkedAt: 1,
      error: null,
      msiUrl: null,
      zipUrl: 'https://example.test/PowerShell-7.7.0-win-x64.zip',
      installerKind: 'msixbundle',
      installerUrl: 'https://example.test/PowerShell-7.7.0.msixbundle',
    },
  });
  const userText = textOf(userCopy);
  assert.ok(userText.includes('Update to the app package'), 'no "system-wide" promise on a no-MSI release');
  assert.ok(!userText.includes('Install system-wide'));
  assert.ok(userText.includes('Manual MSIX bundle upgrade'), 'the manual link follows the real installer');

  const missing = renderDialog({
    found: false,
    phase: 'idle',
    installRoot: 'C:\\root',
    releasesUrl: 'https://example.test/releases/latest',
    latest: {
      version: '7.7.0',
      msiUrl: null,
      zipUrl: 'https://example.test/PowerShell-7.7.0-win-x64.zip',
      installerKind: 'msixbundle',
      installerUrl: 'https://example.test/PowerShell-7.7.0.msixbundle',
    },
  });
  const missingText = textOf(missing);
  // The first-run dialog has no per-user copy yet, so there is no "move to system" button at all.
  assert.ok(!missingText.includes('Install system-wide'));
  assert.ok(missingText.includes('Manual MSIX bundle download'));
});

test('a user-folder install offers the system option and the update paths', () => {
  const tree = renderDialog({
    found: true,
    phase: 'idle',
    missingSeq: 0,
    path: PWSH_PATH,
    version: '7.6.7',
    source: 'config',
    install: { scope: 'user', method: 'portable' },
    onboarding: { completed: false },
    latest: { version: '7.7.0', current: '7.6.7', updateAvailable: true, checkedAt: 1, error: null },
    dialect: {
      common: false,
      force: false,
      sizes: { commonChars: 1000, commonTokens: 250, forcedChars: 1200, forcedTokens: 300 },
    },
  });
  const text = textOf(tree);
  assert.ok(text.includes('Latest 7.7.0; installed 7.6.7.'), 'update line');
  assert.ok(text.includes('Removes the user copy and its PATH entry.'), 'removal hint');
  const labels = findNode(tree, (node) => node.props !== undefined && node.props.type === 'button')
    .map((button) => textOf(button));
  assert.ok(labels.includes('Update in user folder'), 'user update');
  assert.ok(labels.includes('Update system-wide'), 'system update');
  assert.ok(labels.includes('Done'), 'confirm');
});

test('the setup dialog offers the prompt guidance when the host reports it', () => {
  const tree = renderDialog({
    found: false,
    phase: 'idle',
    missingSeq: 1,
    installRoot: 'C:\\root',
    releasesUrl: 'https://example.test',
    dialect: {
      common: false,
      force: false,
      sizes: { commonChars: 1000, commonTokens: 250, forcedChars: 1200, forcedTokens: 300 },
    },
  });
  const text = textOf(tree);
  assert.ok(text.includes('Prompt guidance'));
  assert.ok(text.includes('250 tokens per request'));
  const boxes = findNode(tree, (node) => node.props !== undefined && node.props.type === 'checkbox');
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0].props.checked, false);
  assert.equal(boxes[1].props.disabled, true);
});

test('the composer chip colours the pwsh7 word per level and turns yellow for pwsh5', () => {
  const cases = [
    [{ common: false, force: false, route: 'plugin' }, 'off', 'pwsh7'],
    [{ common: true, force: false, route: 'plugin' }, 'common', 'pwsh7'],
    [{ common: true, force: true, route: 'plugin' }, 'force', 'pwsh7'],
    [{ common: false, force: false, route: 'pwsh5' }, 'pwsh5', 'pwsh5'],
  ];
  for (const [state, level, label] of cases) {
    const booted = boot(new Map([[0, state]]));
    const tree = renderSlot(booted, 'conversation.input.right');
    const chip = findNode(tree, (node) => node.props !== undefined && node.props.className === 'pwsh7_chip');
    assert.equal(chip.length, 1);
    assert.equal(textOf(chip[0]), label);
    assert.equal(chip[0].props['data-state'], level);
    assert.equal(chip[0].props['aria-haspopup'], 'menu');
    // The chip mounts alone; it must ship its own stylesheet or it renders as a native button.
    const styles = findNode(tree, (node) => node.type === 'style');
    assert.ok(styles.length >= 1, 'the dock carries its stylesheet');
    assert.ok(styles[0].props.dangerouslySetInnerHTML.__html.includes('.pwsh7_chip'));
    assert.ok(styles[0].props.dangerouslySetInnerHTML.__html.includes('[data-state=pwsh5]'));
  }
});

test('clicking the chip opens a menu with the prompt levels and the pwsh5 route', () => {
  const booted = boot(new Map([[0, { common: true, force: true, route: 'plugin' }], [4, true]]));
  const tree = renderSlot(booted, 'conversation.input.right');
  const items = findNode(tree, (node) => node.props !== undefined && node.props.role === 'menuitemradio');
  assert.equal(items.length, 4);
  assert.deepEqual(
    items.map((item) => textOf(item).trim().replace(/\s*✓$/, '')),
    ['Off', 'Common', 'Force', 'Force pwsh5'],
  );
  assert.equal(items[2].props['data-selected'], 'true');
  assert.equal(items[0].props['data-selected'], 'false');
  assert.ok(textOf(items[2]).includes('✓'), 'the selected row is checked');
  const dots = findNode(tree, (node) => node.props !== undefined && node.props.className === 'pwsh7_dot');
  assert.deepEqual(dots.map((dot) => dot.props['data-state']), ['off', 'common', 'force', 'pwsh5']);
  const separators = findNode(tree, (node) => node.props !== undefined && node.props.className === 'pwsh7_menuSep');
  assert.equal(separators.length, 1, 'pwsh5 is separated from the prompt levels');
});

test('changing the level asks for confirmation before posting it', async () => {
  const calls = [];
  const booted = boot(new Map([
    [0, { common: true, force: true, route: 'plugin' }],
    [4, true],
    [1, { level: 'off', dialect: { common: false, force: false } }],
  ]), {
    fetch: (url, options) => {
      calls.push({ url: String(url), body: options && options.body });
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ ok: true, state: { dialect: { common: false, force: false } } }),
      });
    },
  });
  const tree = renderSlot(booted, 'conversation.input.right');
  assert.ok(textOf(tree).includes('may drop the prompt cache'), 'confirmation copy');
  const buttons = findNode(tree, (node) => node.props !== undefined && node.props.type === 'button');
  const confirm = buttons.find((button) => textOf(button) === 'Switch');
  assert.ok(confirm, 'a confirm button is rendered');
  confirm.props.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const post = calls.find((call) => call.url.endsWith('/pwsh7/dialect'));
  assert.ok(post, 'the dialect route received the change');
  assert.deepEqual(JSON.parse(post.body), { common: false, force: false });
});

test('the chip forces the pwsh5 route and explains that prompts are disabled', async () => {
  const calls = [];
  const booted = boot(new Map([
    [0, { common: true, force: true, route: 'plugin' }],
    [4, true],
    [1, { level: 'pwsh5', route: 'pwsh5' }],
  ]), {
    fetch: (url, options) => {
      calls.push({ url: String(url), body: options && options.body });
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ ok: true, state: { route: 'pwsh5', dialect: { common: false, force: false } } }),
      });
    },
  });
  const tree = renderSlot(booted, 'conversation.input.right');
  assert.ok(textOf(tree).includes('Force the pwsh tool to Windows PowerShell 5.1'), 'pwsh5 confirmation copy');
  assert.ok(textOf(tree).includes('All PowerShell 7 prompt guidance and dialect hints are disabled'), 'warning');
  const buttons = findNode(tree, (node) => node.props !== undefined && node.props.type === 'button');
  const confirm = buttons.find((button) => textOf(button) === 'Switch');
  assert.ok(confirm);
  confirm.props.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const routePost = calls.find((call) => call.url.endsWith('/pwsh7/route'));
  assert.ok(routePost, 'the route endpoint received pwsh5');
  assert.deepEqual(JSON.parse(routePost.body), { mode: 'pwsh5' });
  assert.equal(calls.some((call) => call.url.endsWith('/pwsh7/dialect')), false);
});

test('leaving pwsh5 restores the previous route and the chosen prompt level', async () => {
  const calls = [];
  const booted = boot(new Map([
    [0, { common: false, force: false, route: 'pwsh5', routePrevious: 'system' }],
    [4, true],
    [1, { level: 'common', dialect: { common: true, force: false }, route: 'system' }],
  ]), {
    fetch: (url, options) => {
      calls.push({ url: String(url), body: options && options.body });
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ ok: true, state: { route: 'system', dialect: { common: true, force: false } } }),
      });
    },
  });
  const tree = renderSlot(booted, 'conversation.input.right');
  const buttons = findNode(tree, (node) => node.props !== undefined && node.props.type === 'button');
  const confirm = buttons.find((button) => textOf(button) === 'Switch');
  assert.ok(confirm);
  confirm.props.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const routePost = calls.find((call) => call.url.endsWith('/pwsh7/route'));
  assert.ok(routePost);
  assert.deepEqual(JSON.parse(routePost.body), { mode: 'system' });
  const dialectPost = calls.find((call) => call.url.endsWith('/pwsh7/dialect'));
  assert.ok(dialectPost);
  assert.deepEqual(JSON.parse(dialectPost.body), { common: true, force: false });
});

// ---------------------------------------------------------------------------
// Locale dictionaries
// ---------------------------------------------------------------------------

test('the EN and ZH dictionaries have identical keys and the new settings copy', () => {
  const { dictionaries } = boot();
  assert.ok(dictionaries.en, 'the en dictionary was registered');
  assert.ok(dictionaries.zh, 'the zh dictionary was registered');
  assert.deepEqual(Object.keys(dictionaries.en).sort(), Object.keys(dictionaries.zh).sort());
  for (const key of SETTINGS_KEYS) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(dictionaries.en, key),
      `missing EN settings key ${key}`,
    );
    assert.ok(
      Object.prototype.hasOwnProperty.call(dictionaries.zh, key),
      `missing ZH settings key ${key}`,
    );
  }
  // Every self-check title exists in both dictionaries.
  for (const id of SELFCHECK_IDS) {
    assert.match(dictionaries.en[`selfcheck.${id}`], /[A-Za-z]/);
    assert.match(dictionaries.zh[`selfcheck.${id}`], /[\u4e00-\u9fff]/);
  }
});

// ---------------------------------------------------------------------------
// Settings page render smoke tests
// ---------------------------------------------------------------------------

const PWSH_PATH = 'C:\\Users\\Tester\\AppData\\Local\\dsh\\pwsh7\\powershell7\\7.6.7\\pwsh.exe';
const PWSH_DIRECTORY = 'C:\\Users\\Tester\\AppData\\Local\\dsh\\pwsh7\\powershell7\\7.6.7';
const CONFIG_PATH = 'C:\\Users\\Tester\\AppData\\Local\\dsh\\pwsh7\\config.json';

/** A complete v0.3 `/pwsh7/state` snapshot, with per-test patches. */
function makeState(patch = {}, installPatch = {}, elevationPatch = {}) {
  const install = Object.assign({
    exists: true,
    managed: true,
    removable: true,
    scope: 'user',
    method: 'portable',
    version: '7.6.7',
    path: PWSH_PATH,
    directory: PWSH_DIRECTORY,
    userCopy: true,
    systemCopy: false,
    systemExe: null,
    legacySystemPaths: [],
    legacySystem: false,
    pathEntry: true,
  }, installPatch);
  return Object.assign({
    pluginVersion: '0.3.0',
    found: install.exists === true,
    path: install.path,
    version: install.version,
    installRoot: 'C:\\Users\\Tester\\AppData\\Local\\dsh\\pwsh7',
    installRoots: {
      user: 'C:\\Users\\Tester\\AppData\\Local\\dsh\\pwsh7',
      system: 'C:\\ProgramData\\dsh\\pwsh7',
    },
    scope: install.scope,
    method: install.method,
    configPath: CONFIG_PATH,
    phase: 'idle',
    percent: null,
    received: 0,
    total: null,
    message: null,
    error: null,
    missingSeq: 3,
    releasesUrl: 'https://example.test',
    route: 'plugin',
    routePrevious: 'plugin',
    routeConfigured: true,
    systemPath: null,
    busy: false,
    install,
    elevation: Object.assign({ available: false, requiredForSystem: true }, elevationPatch),
  }, patch);
}

function renderSettings(overrides = new Map()) {
  const booted = boot(overrides);
  return renderSlot(booted, 'settings.section');
}

test('the settings page renders installation details, flags and the route control', () => {
  const tree = renderSettings(new Map([[0, makeState()]]));
  const text = textOf(tree);

  assert.ok(text.includes('PowerShell 7'), 'page title');
  assert.ok(text.includes('v0.3.0'), 'plugin version');
  assert.ok(text.includes('PowerShell 7.6.7'), 'PowerShell status badge');
  assert.ok(text.includes('Installation'), 'installation section');
  assert.ok(text.includes('Routing'), 'routing section');
  assert.ok(text.includes('Maintenance'), 'actions section');
  assert.ok(text.includes(PWSH_PATH), 'executable path');
  assert.ok(text.includes(PWSH_DIRECTORY), 'install directory');
  assert.ok(text.includes(CONFIG_PATH), 'config path');
  assert.ok(text.includes('Current user'), 'scope');
  assert.ok(text.includes('Portable archive'), 'install method');
  assert.ok(text.includes('Removable from this page: Yes'), 'removable flag');
  assert.ok(text.includes('System-wide copy: No'), 'system copy flag');

  const pluginRoute = findByAction(tree, 'route-plugin');
  const systemRoute = findByAction(tree, 'route-system');
  const pwsh5Route = findByAction(tree, 'route-pwsh5');
  assert.equal(pluginRoute.length, 1);
  assert.equal(systemRoute.length, 1);
  assert.equal(pwsh5Route.length, 1);
  assert.equal(pluginRoute[0].props['data-on'], 'true');
  assert.equal(systemRoute[0].props['data-on'], 'false');
  assert.equal(pwsh5Route[0].props['data-on'], 'false');
  assert.ok(text.includes('Prefers the plugin-managed copy'), 'plugin-route hint');

  // Installation details are rendered as rows, not as one blob.
  const rows = findNode(tree, (node) => node.props !== undefined && node.props.className === 'pwsh7_row');
  assert.ok(rows.length >= 6, `expected detail rows, got ${rows.length}`);
});

test('the settings page explains the system-default fallback and its resolved path', () => {
  const tree = renderSettings(new Map([[0, makeState({ route: 'system', systemPath: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' })]]));
  const text = textOf(tree);
  assert.ok(text.includes('Windows PowerShell 5.1'), '5.1 fallback hint');
  assert.ok(text.includes('C:\\Program Files\\PowerShell\\7\\pwsh.exe'), 'resolved system path');
  assert.equal(findByAction(tree, 'route-system')[0].props['data-on'], 'true');

  const missing = renderSettings(new Map([[0, makeState({ route: 'system', systemPath: null })]]));
  assert.ok(textOf(missing).includes('No system-wide PowerShell 7 was found'));
});

test('the settings page exposes the forced pwsh5 route', () => {
  const tree = renderSettings(new Map([[0, makeState({
    route: 'pwsh5',
    routePrevious: 'system',
    found: true,
    path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    version: '5.1',
  })]]));
  const text = textOf(tree);
  assert.equal(findByAction(tree, 'route-pwsh5')[0].props['data-on'], 'true');
  assert.ok(text.includes('All PowerShell 7 prompt guidance and dialect hints are off'), 'pwsh5 hint');
});

test('the settings page shows the canonical system install and warns about a legacy side-by-side copy', () => {
  const systemExe = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  const legacy = 'C:\\Program Files\\PowerShell\\7\\7.6.9\\pwsh.exe';
  const tree = renderSettings(new Map([[0, makeState({}, {
    systemCopy: true,
    systemExe,
    legacySystemPaths: [legacy],
    legacySystem: true,
  })]]));
  const text = textOf(tree);
  assert.ok(text.includes(systemExe), 'canonical system executable');
  assert.ok(text.includes('versioned copy'), 'legacy copy warning');
  assert.ok(text.includes('Windows Terminal'), 'explains what the system install affects');
});

test('the maintenance card has one Update action and offers a system-level upgrade for user installs', async () => {
  const state = makeState({
    latest: { version: '7.7.0', current: '7.6.7', updateAvailable: true, checkedAt: 1, error: null },
  });

  const collapsed = renderSettings(new Map([[0, state]]));
  const labels = findNode(collapsed, (node) => node.props !== undefined && node.props.type === 'button')
    .map((button) => textOf(button));
  assert.ok(labels.includes('Update'), 'the only upgrade label is Update');
  assert.ok(!labels.includes('Update in user folder'), 'no separate user-scope update');
  assert.ok(!labels.includes('Update system-wide'), 'no separate system update');

  // Hook order: 0 host, 1 local error, 2 busy, 3 confirming, 4 updating.
  const opened = renderSettings(new Map([[0, state], [4, true]]));
  const openLabels = findNode(opened, (node) => node.props !== undefined && node.props.type === 'button')
    .map((button) => textOf(button));
  assert.ok(openLabels.includes('Update in place'), 'user-folder upgrade stays available');
  assert.ok(openLabels.includes('Update and move to system'), 'system-level upgrade is offered');
  assert.ok(textOf(opened).includes('Update PowerShell 7?'), 'confirmation copy');

  const calls = [];
  const booted = boot(new Map([[0, state], [4, true]]), {
    fetch: (url, options) => {
      calls.push({ url: String(url), body: options && options.body });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ state }) });
    },
  });
  const tree = renderSlot(booted, 'settings.section');
  const toSystem = findNode(tree, (node) => node.props !== undefined && node.props.type === 'button')
    .find((button) => textOf(button) === 'Update and move to system');
  assert.ok(toSystem, 'system-level upgrade button');
  toSystem.props.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const post = calls.find((call) => call.url.endsWith('/pwsh7/relocate'));
  assert.ok(post, 'the upgrade goes through the relocate route');
  assert.deepEqual(JSON.parse(post.body), { removeUser: true, method: 'auto' });
});

test('the installation picker lists every detected installation and persists a pick', async () => {
  const canonical = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  const picker = {
    ok: true,
    selected: null,
    active: PWSH_PATH,
    installations: [
      {
        path: canonical,
        version: '7.6.10',
        scope: 'system',
        method: 'msi',
        source: 'msi',
        verified: true,
        active: false,
        selected: false,
      },
      {
        path: PWSH_PATH,
        version: '7.6.7',
        scope: 'user',
        method: 'portable',
        source: 'plugin',
        verified: true,
        active: true,
        selected: false,
      },
    ],
  };
  const calls = [];
  const booted = boot(new Map([[0, makeState()], [7, picker]]), {
    fetch: (url, options) => {
      calls.push({ url: String(url), options: options || {} });
      const body = String(url).endsWith('/pwsh7/installation')
        ? { ok: true, selected: canonical, state: makeState() }
        : makeState();
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
    },
  });
  const tree = renderSlot(booted, 'settings.section');
  const text = textOf(tree);
  assert.ok(text.includes('PowerShell 7 to use'), 'picker label');
  assert.ok(text.includes('Automatic (plugin route order)'), 'automatic option');

  const selects = findNode(tree, (node) => node.type === 'select');
  assert.equal(selects.length, 1, 'one picker select');
  const options = findNode(tree, (node) => node.type === 'option');
  assert.ok(options.some((option) => textOf(option).includes('v7.6.10')));
  assert.ok(options.some((option) => textOf(option).includes('v7.6.7')));
  assert.ok(options.some((option) => textOf(option).includes('active')));
  assert.equal(selects[0].props.value, '', 'automatic order is the default selection');

  selects[0].props.onChange({ target: { value: canonical } });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  const post = calls.find((call) => call.url.endsWith('/pwsh7/installation'));
  assert.ok(post, 'the pick was posted');
  assert.deepEqual(JSON.parse(post.options.body), { path: canonical });
  booted.captured.dispose();
});

test('the installation picker shows the recorded pick and is disabled on the pwsh5 route', () => {
  const canonical = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  const selectedState = makeState({ route: 'pwsh5', selection: { path: canonical, found: true } });
  const booted = boot(new Map([[0, selectedState], [7, {
    ok: true,
    selected: canonical,
    active: canonical,
    installations: [{
      path: canonical,
      version: '7.6.10',
      scope: 'system',
      method: 'msi',
      source: 'msi',
      verified: true,
      active: true,
      selected: true,
    }],
  }]]));
  const tree = renderSlot(booted, 'settings.section');
  const select = findNode(tree, (node) => node.type === 'select')[0];
  assert.equal(select.props.value, canonical, 'the recorded pick preselects the dropdown');
  assert.equal(select.props.disabled, true, 'a forced pwsh5 route ignores the picker');
  assert.ok(textOf(tree).includes('Switch to the plugin route'), 'the disabled reason is shown');
  booted.captured.dispose();
});

test('the settings page only offers uninstall when the install is removable', () => {
  const removable = renderSettings(new Map([[0, makeState()]]));
  assert.equal(findByAction(removable, 'uninstall').length, 1);
  assert.equal(findByAction(removable, 'relocate').length, 1);

  const notRemovable = renderSettings(new Map([[0, makeState({}, { removable: false, managed: false })]]));
  assert.equal(findByAction(notRemovable, 'uninstall').length, 0);
  // The per-user copy still allows relocation even when this page may not remove it.
  assert.equal(findByAction(notRemovable, 'relocate').length, 1);
});

test('a missing PowerShell makes the settings page offer install plus manual MSI/ZIP links', () => {
  const state = makeState({
    found: false,
    path: null,
    version: null,
    busy: false,
    latest: {
      version: '7.6.9',
      current: null,
      updateAvailable: null,
      checkedAt: 1,
      error: null,
      msiUrl: 'https://example.test/PowerShell-7.6.9-win-x64.msi',
      zipUrl: 'https://example.test/PowerShell-7.6.9-win-x64.zip',
    },
  }, {
    exists: false, managed: false, removable: false, scope: null, method: null,
    version: null, path: null, directory: null, userCopy: false, systemCopy: false, pathEntry: false,
  });
  const tree = renderSettings(new Map([[0, state]]));
  const text = textOf(tree);
  assert.ok(text.includes('PowerShell 7 was not found'));
  assert.equal(findByAction(tree, 'install').length, 1);
  assert.equal(findByAction(tree, 'uninstall').length, 0);
  assert.equal(findByAction(tree, 'relocate').length, 0);
  assert.ok(text.includes('Not found'), 'missing status badge');
  assert.ok(text.includes('Manual MSI download'), 'manual MSI download');
  assert.ok(text.includes('Portable ZIP'), 'manual ZIP download');
  const links = findNode(tree, (node) => node.type === 'a' && typeof node.props.href === 'string');
  assert.ok(links.some((link) => link.props.href.endsWith('.msi')));
});

test('an available update in Settings offers a manual MSI upgrade link', () => {
  const state = makeState({
    latest: {
      version: '7.7.0',
      current: '7.6.7',
      updateAvailable: true,
      checkedAt: 1,
      error: null,
      msiUrl: 'https://example.test/PowerShell-7.7.0-win-x64.msi',
      zipUrl: 'https://example.test/PowerShell-7.7.0-win-x64.zip',
    },
  });
  const tree = renderSettings(new Map([[0, state]]));
  const text = textOf(tree);
  assert.ok(text.includes('Manual MSI upgrade'));
  const links = findNode(tree, (node) => node.type === 'a' && typeof node.props.href === 'string');
  assert.ok(links.some((link) => link.props.href.endsWith('7.7.0-win-x64.msi')));
});

test('a finished install renders its result message and warnings', () => {
  const tree = renderDialog({
    found: true,
    phase: 'done',
    missingSeq: 1,
    version: '7.7.0',
    path: 'C:\\Users\\Tester\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe',
    installRoot: 'C:\\root',
    releasesUrl: 'https://example.test/releases/latest',
    result: {
      ok: true,
      method: 'msix',
      scope: 'user',
      version: '7.7.0',
      message: 'release v7.7.0 publishes no MSI; Windows installs app packages per user',
      warnings: ['the machine-wide installation was left untouched'],
    },
  });
  const text = textOf(tree);
  assert.match(text, /installed/i);
  assert.ok(text.includes('publishes no MSI'), 'the install explanation is shown');
  assert.ok(text.includes('machine-wide installation was left untouched'), 'warnings are shown');
});

test('a zip installer kind is not labelled as an MSI download', () => {
  const state = makeState({
    latest: {
      version: '7.7.0',
      current: '7.6.7',
      updateAvailable: true,
      checkedAt: 1,
      error: null,
      msiUrl: null,
      zipUrl: 'https://example.test/PowerShell-7.7.0-win-x64.zip',
      installerKind: 'zip',
      installerUrl: 'https://example.test/PowerShell-7.7.0-win-x64.zip',
    },
  });
  const text = textOf(renderSettings(new Map([[0, state]])));
  assert.ok(text.includes('Manual ZIP upgrade'));
  assert.equal(text.includes('Manual MSI upgrade'), false);
});

test('the settings page shows the last install result message and warnings', () => {
  const state = makeState({ result: {
    ok: true,
    method: 'msix',
    scope: 'user',
    version: '7.7.0',
    message: 'release v7.7.0 publishes no MSI; Windows installs app packages per user',
    warnings: ['the machine-wide installation was left untouched'],
  } });
  const text = textOf(renderSettings(new Map([[0, state]])));
  assert.ok(text.includes('publishes no MSI'));
  assert.ok(text.includes('machine-wide installation was left untouched'));
});

test('a release without an MSI offers the MSIX bundle upgrade link', () => {
  const state = makeState({
    latest: {
      version: '7.7.0',
      current: '7.6.7',
      updateAvailable: true,
      checkedAt: 1,
      error: null,
      msiUrl: null,
      zipUrl: 'https://example.test/PowerShell-7.7.0-win-x64.zip',
      installerKind: 'msixbundle',
      installerUrl: 'https://example.test/PowerShell-7.7.0.msixbundle',
    },
  });
  const tree = renderSettings(new Map([[0, state]]));
  const text = textOf(tree);
  assert.ok(text.includes('Manual MSIX bundle upgrade'), 'the manual link names the real installer');
  const links = findNode(tree, (node) => node.type === 'a' && typeof node.props.href === 'string');
  assert.ok(links.some((link) => link.props.href.endsWith('PowerShell-7.7.0.msixbundle')));
});

test('an MSIX app-package installation shows the MSIX method', () => {
  const state = makeState({ scope: 'user' }, {
    exists: true,
    managed: false,
    removable: false,
    scope: 'user',
    method: 'msix',
    version: '7.7.0',
    path: 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.7.0.0_x64__8wekyb3d8bbwe\\pwsh.exe',
    directory: 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.7.0.0_x64__8wekyb3d8bbwe',
    userCopy: false,
    systemCopy: false,
    pathEntry: true,
  });
  const text = textOf(renderSettings(new Map([[0, state]])));
  assert.ok(text.includes('Official MSIX app package'), 'the method row names the app package');
});

test('relocate and uninstall both require an inline confirmation', () => {
  // Hook order in Pwsh7Settings: 0 state, 1 error, 2 busy, 3 confirming, 4 selfcheck, 5 notice.
  const relocate = renderSettings(new Map([[0, makeState()], [3, 'relocate']]));
  const relocateText = textOf(relocate);
  assert.ok(relocateText.includes('Install PowerShell 7 for all users'));
  assert.equal(findByAction(relocate, 'relocate-confirm').length, 1);
  assert.equal(findByAction(relocate, 'relocate').length, 0);
  assert.equal(findByAction(relocate, 'relocate-cancel').length, 1);

  const uninstall = renderSettings(new Map([[0, makeState()], [3, 'uninstall']]));
  const uninstallText = textOf(uninstall);
  assert.ok(uninstallText.includes('Remove the per-user PowerShell 7 copy'));
  assert.equal(findByAction(uninstall, 'uninstall-confirm').length, 1);
  assert.equal(findByAction(uninstall, 'uninstall').length, 0);
  assert.equal(findByAction(uninstall, 'uninstall-cancel').length, 1);
});

test('a self-check result renders localized titles, server detail and status styling', () => {
  const selfcheck = {
    ok: false,
    checkedAt: '2026-10-19T12:00:00.000Z',
    summary: { ok: 1, warn: 1, fail: 1 },
    checks: [
      { id: 'executable', status: 'fail', detail: 'pwsh.exe was not found' },
      { id: 'plugin-version', status: 'ok', detail: '0.3.0' },
      { id: 'route', status: 'warn', detail: 'route=system' },
    ],
  };
  const tree = renderSettings(new Map([[0, makeState()], [5, selfcheck]]));
  const text = textOf(tree);

  assert.ok(text.includes('Plugin version'), 'localized plugin-version title');
  assert.ok(text.includes('Routing mode'), 'localized route title');
  assert.ok(text.includes('pwsh executable'), 'localized executable title');
  assert.ok(text.includes('pwsh.exe was not found'), 'server detail');
  assert.ok(text.includes('route=system'), 'server detail for warn');
  assert.ok(text.includes('1 ok · 1 warnings · 1 failures'), 'summary');
  assert.ok(text.includes('Checked at'), 'checked timestamp');

  const checks = findNode(tree, (node) => node.props !== undefined && node.props['data-status'] !== undefined && node.props.className === 'pwsh7_check');
  assert.equal(checks.length, 3);
  // Contract order: plugin-version, route, executable — regardless of server order.
  assert.equal(checks[0].props['data-status'], 'ok');
  assert.equal(checks[1].props['data-status'], 'warn');
  assert.equal(checks[2].props['data-status'], 'fail');
  assert.equal(findByAction(tree, 'selfcheck').length, 1);
});

test('an elevation refusal renders the server error, its hint and the local elevation copy', () => {
  const failure = {
    message: 'system scope requires an elevated host',
    hint: 'Restart DSH from an administrator terminal.',
    requiresElevation: true,
    warnings: [],
  };
  const tree = renderSettings(new Map([[0, makeState()], [1, failure]]));
  const text = textOf(tree);
  assert.ok(text.includes('This action needs administrator rights.'));
  assert.ok(text.includes('Restart DSH as administrator'));
  assert.ok(text.includes('system scope requires an elevated host'));
  assert.ok(text.includes('Restart DSH from an administrator terminal.'));
  const alerts = findNode(tree, (node) => node.props !== undefined && node.props.role === 'alert');
  assert.equal(alerts.length, 1);
});

test('uninstall warnings are shown after a successful removal', () => {
  const notice = {
    text: 'The per-user PowerShell 7 copy was removed.',
    warnings: ['C:\\Users\\Tester\\AppData\\Local\\dsh\\pwsh7\\tmp\\pwsh.zip'],
  };
  const tree = renderSettings(new Map([[0, makeState()], [6, notice]]));
  const text = textOf(tree);
  assert.ok(text.includes('The per-user PowerShell 7 copy was removed.'));
  assert.ok(text.includes('Some files could not be removed:'));
  assert.ok(text.includes('C:\\Users\\Tester\\AppData\\Local\\dsh\\pwsh7\\tmp\\pwsh.zip'));
});

test('a finished relocation from the state stream becomes exactly one localized notice', () => {
  const systemPath = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  const removedPath = 'C:\\Users\\Tester\\AppData\\Local\\dsh\\pwsh7\\powershell7\\7.6.7';
  const lockedPath = 'C:\\Users\\Tester\\AppData\\Local\\dsh\\pwsh7\\tmp\\pwsh.zip';
  const instances = [];
  class FakeEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = {};
      this.closed = false;
      instances.push(this);
    }
    addEventListener(name, handler) {
      (this.listeners[name] ??= []).push(handler);
    }
    close() {
      this.closed = true;
    }
    emit(name, data) {
      for (const handler of this.listeners[name] ?? []) handler({ data });
    }
  }

  const booted = boot(new Map(), {
    EventSource: FakeEventSource,
    // A resolvable response, like the real route; its stale ticket is dropped once the SSE frame
    // lands, so it cannot race the outcome under test.
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(makeState()) }),
  });
  renderSlot(booted, 'settings.section');
  assert.equal(booted.captured.effects.length, 1);
  booted.captured.runEffects();
  try {
    assert.equal(instances.length, 1, 'the page subscribed to /pwsh7/events');

    const state = makeState({
      relocate: {
        ok: true,
        relocated: true,
        systemPath,
        removedUserCopy: [removedPath],
        warnings: [lockedPath],
      },
    });
    instances[0].emit('state', JSON.stringify(state));

    const notice = booted.captured.setters[6];
    assert.ok(notice !== undefined && typeof notice.text === 'string', 'a relocation notice was raised');
    assert.ok(notice.text.includes(systemPath), 'the system executable is named');
    assert.ok(notice.text.includes('Removed 1 per-user copies.'));
    assert.deepEqual(Array.from(notice.details), [removedPath], 'removed user copies are listed');
    assert.deepEqual(Array.from(notice.warnings), [lockedPath], 'warnings are listed');
    // The adopted snapshot is the SSE frame (cross-realm: compare as JSON).
    assert.equal(JSON.stringify(booted.captured.setters[0]), JSON.stringify(state));

    // The same outcome arriving in a later frame must not re-announce itself.
    booted.captured.setters[6] = undefined;
    instances[0].emit('state', JSON.stringify(state));
    assert.equal(booted.captured.setters[6], undefined, 'the same relocation is announced once');

    // A failed relocation reports its server error through the same notice.
    booted.captured.setters[6] = undefined;
    const failed = makeState({
      relocate: {
        ok: false,
        relocated: false,
        systemPath: null,
        removedUserCopy: [],
        warnings: [],
        error: 'the per-user copy is locked by a running process',
      },
    });
    instances[0].emit('state', JSON.stringify(failed));
    const failure = booted.captured.setters[6];
    assert.ok(failure !== undefined && failure.text.includes('System-wide installation failed'));
    assert.ok(failure.text.includes('the per-user copy is locked by a running process'));
  } finally {
    booted.captured.dispose();
  }
});

test('the relocate copy explains the per-user app package when no MSI is published', () => {
  const state = makeState({
    latest: {
      version: '7.7.0',
      current: '7.6.7',
      updateAvailable: true,
      checkedAt: 1,
      error: null,
      msiUrl: null,
      zipUrl: 'https://example.test/PowerShell-7.7.0-win-x64.zip',
      installerKind: 'msixbundle',
      installerUrl: 'https://example.test/PowerShell-7.7.0.msixbundle',
    },
  });
  const hint = textOf(renderSettings(new Map([[0, state]])));
  assert.ok(hint.includes('This release publishes no MSI'), 'the migration hint explains the app package');
  const confirm = textOf(renderSettings(new Map([[0, state], [3, 'relocate']])));
  assert.ok(confirm.includes('This release publishes no MSI'), 'the confirmation explains the app package');
  assert.ok(!confirm.includes('for all users'), 'the copy must not promise a system-wide install');
});

test('a relocation through an MSIX app package does not claim a system-wide install', () => {
  const appxExe = 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.7.0.0_x64__8wekyb3d8bbwe\\pwsh.exe';
  const instances = [];
  class FakeEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = {};
      this.closed = false;
      instances.push(this);
    }
    addEventListener(name, handler) {
      (this.listeners[name] ??= []).push(handler);
    }
    close() {
      this.closed = true;
    }
    emit(name, data) {
      for (const handler of this.listeners[name] ?? []) handler({ data });
    }
  }
  const booted = boot(new Map(), {
    EventSource: FakeEventSource,
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(makeState()) }),
  });
  renderSlot(booted, 'settings.section');
  booted.captured.runEffects();
  try {
    assert.equal(instances.length, 1);
    instances[0].emit('state', JSON.stringify(makeState({
      relocate: {
        ok: true,
        relocated: true,
        method: 'msix',
        scope: 'user',
        systemPath: appxExe,
        removedUserCopy: [],
        warnings: [],
      },
    })));
    const notice = booted.captured.setters[6];
    assert.ok(notice !== undefined && typeof notice.text === 'string');
    assert.ok(notice.text.includes('MSIX app package'), 'the app package is named');
    assert.ok(notice.text.includes(appxExe), 'the actual executable is named');
    assert.ok(!notice.text.includes('system-wide'), 'a per-user app package is not system-wide');
  } finally {
    booted.captured.dispose();
  }
});

test('an existing installation reports a localized method instead of the raw server value', () => {
  const tree = renderSettings(new Map([[0, makeState({}, { method: 'existing', managed: false, removable: false })]]));
  const text = textOf(tree);
  assert.ok(text.includes('Existing installation'));
  assert.ok(!text.includes('existing'), 'the raw method id must not reach the page');
});

test('a running host job renders live progress and disables the maintenance buttons', () => {
  const state = makeState({ busy: true, phase: 'downloading', percent: 42, received: 420, total: 1000 });
  const tree = renderSettings(new Map([[0, state]]));
  const text = textOf(tree);

  assert.ok(text.includes('Downloading PowerShell 7'), 'phase copy');
  assert.ok(text.includes('420 B / 1000 B (42%)'), 'progress meta');
  const bars = findNode(tree, (node) => node.props !== undefined && node.props.className === 'pwsh7_bar');
  assert.equal(bars.length, 1);
  assert.equal(bars[0].props.style.width, '42%');

  for (const action of ['install', 'relocate', 'uninstall', 'selfcheck']) {
    for (const node of findByAction(tree, action)) {
      assert.equal(node.props.disabled, true, `${action} must be disabled while busy`);
    }
  }
});

