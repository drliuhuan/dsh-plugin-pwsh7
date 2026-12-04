// dsh-plugin-pwsh7 — client half.
//
// A setup dialog for the one Windows failure the host half cannot fix silently: PowerShell 7 is
// missing, so the `pwsh` tool cannot run. The host opens no window of its own, so the dialog is
// rendered into the shell's root `shell.overlay` slot:
//
//   * on first load it asks `/pwsh7/state` and opens when `pwsh.exe` is absent;
//   * it subscribes to `/pwsh7/events` (SSE) so a `pwsh` run that fails *later* re-opens it, with
//     live download progress. Polling is the fallback when SSE is unavailable;
//   * "Download and install" POSTs `/pwsh7/install`; the host downloads the official PowerShell 7
//     zip per-user, and every later frame carries bytes/total/phase;
//   * closing the dialog never cancels the install. It stays open on success or failure so the
//     result is visible, and the next failed `pwsh` run re-opens it by `missingSeq`.
//
// The component is deliberately plain React over `var`/`function` (like the other third-party DSH
// client bundles): this file is a classic script, not part of a TypeScript build.
(function () {
  'use strict';

  /** The Loader row name, which is also this browser artifact's module id. */
  var PLUGIN_ID = 'dsh-plugin-pwsh7';

  /** Locale namespace owned by this plugin (registered in apply). */
  var LOCALE_NS = 'pwsh7';

  /** Host routes; every URL is relative to the page's own origin. */
  var ROUTE_STATE = '/pwsh7/state';
  var ROUTE_EVENTS = '/pwsh7/events';
  var ROUTE_INSTALL = '/pwsh7/install';
  var ROUTE_CANCEL = '/pwsh7/cancel';
  /** Maintenance routes used by the Settings page (v0.3.0). */
  var ROUTE_ROUTE = '/pwsh7/route';
  var ROUTE_DIALECT = '/pwsh7/dialect';
  var ROUTE_DELETION_GUARD = '/pwsh7/deletion-guard';
  var ROUTE_ONBOARDING = '/pwsh7/onboarding';
  var ROUTE_LATEST = '/pwsh7/latest';
  /** Installation picker: the probed list and the persisted pick (v0.7.0). */
  var ROUTE_INSTALLATIONS = '/pwsh7/installations';
  var ROUTE_INSTALLATION = '/pwsh7/installation';
  var ROUTE_UNINSTALL = '/pwsh7/uninstall';
  var ROUTE_RELOCATE = '/pwsh7/relocate';
  var ROUTE_SELFCHECK = '/pwsh7/selfcheck';

  /**
   * Self-check ids the host reports. The title is always looked up as
   * `selfcheck.<id>` in this plugin's dictionaries; the server owns `detail`.
   */
  var SELFCHECK_IDS = [
    'plugin-version', 'route', 'executable', 'version', 'config', 'install',
    'path-env', 'shipped', 'sandbox', 'install-job', 'routes', 'executor-runtime'
  ];

  /** Progress polling remains a safety net for a browser without EventSource. */
  var POLL_MS = 3000;

  var EN = {
    runtimeTitle: 'The PowerShell plugin executor is not ready',
    runtimeMissing: 'The shell service is unavailable. This can happen while DSH reloads plugins after an online install or upgrade.',
    runtimeConflict: 'Another executor owns the shell service. The plugin route and deletion protection have not been confirmed.',
    runtimeSteps: 'Wait for running commands to finish. In DSH plugin configuration, confirm pwsh-sandbox is disabled, then disable and re-enable pwsh7-executor. If this does not help, save your work and restart DSH.',
    runtimeNoInstall: 'Reinstalling PowerShell or turning off deletion protection will not fix this loading problem.',
    runtimeDismiss: 'Dismiss this notice',
    'selfcheck.executor-runtime': 'Active plugin executor',
    title: 'PowerShell 7 is required',
    titleReady: 'PowerShell 7 setup',
    lead: 'PowerShell 7 was not found on this machine.',
    leadReady: 'PowerShell 7 is installed. Confirm the setup choices below.',
    body: 'Install location: {path}. The default system install runs the official installer (the Windows MSI, or the signed MSIX app package when a release publishes no MSI); choose the current-user option for a portable copy.',
    scopeLabel: 'Installation scope',
    userScope: 'Current user (portable ZIP, no administrator rights)',
    systemScope: 'System (official installer; UAC only when the MSI runs)',
    hint: 'About 100 MB for the portable ZIP (the MSIX app bundle is larger). The system install upgrades %ProgramFiles%\\PowerShell\\7 with the official MSI; when a release publishes no MSI (for example 7.7.0), the signed MSIX app package is installed for your Windows account instead. The current-user option extracts the portable ZIP without elevation. If you installed the app package and a later release publishes an MSI, Update system-wide installs the MSI and removes the app package.',
    download: 'Download and install',
    later: 'Not now',
    cancel: 'Cancel download',
    close: 'Close',
    retry: 'Retry',
    done: 'Done',
    preparing: 'Preparing the download…',
    downloading: 'Downloading PowerShell 7…',
    extracting: 'Extracting and installing…',
    verifying: 'Verifying the new pwsh.exe…',
    installing: 'Installing PowerShell 7…',
    cancelling: 'Cancelling the download…',
    installed: 'PowerShell 7 is installed',
    installedBody: 'Version {version} at {path}. The pwsh tool is ready again; retry the command that needed it.',
    installedNoVersion: 'PowerShell 7 is installed at {path}. The pwsh tool is ready again.',
    failed: 'PowerShell 7 could not be installed',
    cancelled: 'The download was cancelled',
    cancelledBody: 'You can retry, or install PowerShell 7 yourself from {url}.',
    offline: 'Could not reach the DSH host. Retry from this dialog or Settings → PowerShell 7 once the host is back.',
    progress: '{received} / {total} ({percent}%)',
    progressUnknown: 'Downloaded {received}',
    manual: 'Manual download',
    manualMsi: 'Manual MSI download',
    manualMsix: 'Manual MSIX download',
    manualMsixBundle: 'Manual MSIX bundle download',
    manualUpgradeMsix: 'Manual MSIX upgrade',
    manualUpgradeMsixBundle: 'Manual MSIX bundle upgrade',
    manualZip: 'Portable ZIP',
    manualUpgradeZip: 'Manual ZIP upgrade',
    manualUpgradeMsi: 'Manual MSI upgrade',
    retryHint: 'If the download keeps failing, install PowerShell 7 from {url}, then try again.',
    pathLabel: 'Install location',
    detectedTitle: 'PowerShell 7 is ready',
    detectedTitlePwsh5: 'Windows PowerShell 5.1 is forced',
    detectedBody: 'Version {version} at {path}. This plugin did not install it; the executable was detected automatically and the pwsh tool already uses it.',
    detectedSource: 'Source: {source} · {scope} installation. Choose the prompt guidance for this deployment, then continue.',
    sourceDetected: 'automatic detection',
    sourceEnv: 'DSH_PWSH_PATH',
    sourceConfig: 'router config',
    sourcePwsh5: 'pwsh5 route',
    onboardingSaving: 'Saving the setup choice…',
    infoVersion: 'Version',
    infoLocation: 'Location',
    infoScope: 'Scope',
    infoSource: 'Source',
    latestLine: 'Latest {latest}; installed {current}.',
    updateUser: 'Update in user folder',
    updateSystem: 'Update system-wide',
    actionUpdate: 'Update',
    updateConfirm: 'Update PowerShell 7?',
    updateInPlace: 'Update in place',
    updateToSystem: 'Update and move to system',
    installSystem: 'Install system-wide',
    updateToSystemMsix: 'Update to the app package',
    installSystemMsix: 'Install the app package',
    systemRemovalHint: 'Removes the user copy and its PATH entry.',
    latestError: 'Update check failed: {error}',
    checkingLatest: 'Checking for the latest version…',
    promptToggle: 'PowerShell 7 prompt guidance',
    levelOff: 'Off',
    levelCommon: 'Common',
    levelForce: 'Force',
    levelPwsh5: 'Force pwsh5',
    switchConfirm: 'Switching changes the model request prefix and may drop the prompt cache (KV cache). Switch anyway?',
    switchToPwsh5Confirm: 'Force the pwsh tool to Windows PowerShell 5.1? All PowerShell 7 prompt guidance and dialect hints are disabled. The always-on deletion-safety rule still applies: Remove-Item moves items to the Recycle Bin. Other terminals are not changed.',
    switchConfirmButton: 'Switch',
    saveFailed: 'Could not update: {error}',
    // Settings page (settings.section, id `pwsh7`) ---------------------------
    settingsNav: 'PowerShell 7',
    settingsTitle: 'PowerShell 7',
    settingsSubtitle: 'Installation state, routing and maintenance for the PowerShell 7 that this plugin manages.',
    loading: 'Reading the PowerShell 7 state…',
    loadFailed: 'Could not read the PowerShell 7 state from the DSH host.',
    notInstalled: 'Not found',
    statusReady: 'PowerShell {version}',
    statusReadyNoVersion: 'PowerShell 7 is ready',
    sectionInstall: 'Installation',
    sectionRoute: 'Routing',
    sectionDialect: 'Prompt guidance',
    dialectHint: 'Optional system-prompt injection that teaches the model PowerShell 7 syntax. Both levels are off by default; enabling them adds prompt tokens to every request. The basic deletion-safety rules are separate and always on: every Remove-Item is redirected to the Recycle Bin.',
    dialectCommon: 'Common PowerShell 7 guidance',
    dialectCommonHint: 'Names the dialect and lists the bash-only forms with their PowerShell replacements. About {tokens} tokens per request ({chars} characters).',
    dialectForce: 'Force PowerShell 7 mode',
    dialectForceHint: 'Also replaces the PowerShell equivalent when the request names a POSIX tool; requires the common guidance. About {tokens} tokens per request ({chars} characters).',
    dialectMeasured: 'Measured on 12 bash-inviting tasks with 5 samples each: 38–42% correct commands without guidance, 98% with both levels (docs/dialect-ab.md).',
    dialectSaved: 'Prompt guidance updated.',
    dialectSaving: 'Saving prompt guidance…',
    dialectToggleCommon: 'Common guidance',
    dialectToggleForce: 'Force substitution',
    sectionDeletion: 'Deletion protection',
    deletionHint: 'On by default: every removal goes to the Recycle Bin, destructive commands and protected locations are refused, and scripts are inspected before they run. Turning it off makes deletions behave exactly like stock PowerShell — permanent, with no Recycle Bin and no DSH recovery.',
    deletionToggle: 'Protect deletions (Recycle Bin only)',
    deletionSaving: 'Saving deletion protection…',
    deletionOff1: 'Turn off deletion protection? Every deletion will behave like stock PowerShell: files are removed permanently and DSH will no longer use the Recycle Bin.',
    deletionOff2: 'Second warning: with deletion protection off, deleted files CANNOT be recovered by DSH. Turn it off anyway?',
    deletionOnSaved: 'Deletion protection is on again.',
    deletionOffSaved: 'Deletion protection is off: deletions now behave like stock PowerShell.',
    sectionActions: 'Maintenance',
    labelPsVersion: 'PowerShell version',
    labelSystemInstall: 'System installation',
    labelPath: 'Executable',
    labelDirectory: 'Install directory',
    labelScope: 'Installation scope',
    labelMethod: 'Install method',
    labelConfig: 'Configuration file',
    labelLatest: 'Latest version',
    labelManaged: 'Managed by this plugin',
    labelRemovable: 'Removable from this page',
    labelUserCopy: 'Per-user copy',
    labelSystemCopy: 'System-wide copy',
    labelPathEntry: 'PATH entry present',
    yes: 'Yes',
    no: 'No',
    unknown: 'Unknown',
    scopeUser: 'Current user',
    scopeSystem: 'System',
    methodPortable: 'Portable archive',
    methodMsi: 'Official MSI',
    methodMsix: 'Official MSIX app package (per user)',
    methodLegacyPortable: 'Legacy side-by-side copy',
    methodStore: 'Microsoft Store',
    methodChocolatey: 'Chocolatey',
    methodScoop: 'Scoop',
    methodWinget: 'winget',
    methodAuto: 'Automatic',
    methodExisting: 'Existing installation',
    installedNone: 'PowerShell 7 was not found. Install a per-user copy here, or install PowerShell 7 yourself.',
    routePlugin: 'Plugin-managed',
    routeSystem: 'System default',
    routePwsh5: 'Force pwsh5',
    routePluginHint: 'Prefers the plugin-managed copy (or DSH_PWSH_PATH), then any PowerShell 7 installed on this machine.',
    routeSystemHint: 'Uses a system-wide PowerShell 7 only. When none is installed, the pwsh tool falls back to Windows PowerShell 5.1.',
    routePwsh5Hint: 'Forces the pwsh tool to Windows PowerShell 5.1. All PowerShell 7 prompt guidance and dialect hints are off while this route is active; the always-on deletion-safety rule still sends Remove-Item targets to the Recycle Bin.',
    pickerLabel: 'PowerShell 7 to use',
    pickerAutomatic: 'Automatic (plugin route order)',
    pickerActive: 'active',
    pickerUnverified: 'version unknown',
    pickerHint: 'Runs this installation through the plugin route. The choice is stored in config.json; installing, updating, uninstalling or relocating PowerShell 7 clears it.',
    pickerSystemHint: 'The system route is independent. Selecting an installation switches to the plugin route so the choice takes effect.',
    pickerPwsh5Hint: 'The pwsh5 route is forced and ignores the selection. Switch to the plugin route to choose a PowerShell 7 installation.',
    pickerLoading: 'Looking for PowerShell 7 installations…',
    pickerEmpty: 'No PowerShell 7 installations were detected.',
    pickerMissing: 'The selected installation no longer exists ({path}); automatic detection is used instead.',
    pickerSaving: 'Saving the installation selection…',
    pickerSaved: 'PowerShell 7 installation selection saved.',
    pickerAutomaticSaved: 'Selection cleared; the plugin route order is used again.',
    routeSystemPath: 'The system default currently resolves to {path}.',
    routeSystemMissing: 'No system-wide PowerShell 7 was found; the pwsh tool will fall back to Windows PowerShell 5.1.',
    legacySystemHint: 'The active executable is a versioned copy that an older plugin release extracted into the system folder; Windows Terminal launches the main installation instead. An MSI-release update replaces that main installation with the official MSI and removes the extra copy; a release that publishes no MSI installs the per-user MSIX app package and leaves this copy (and its machine PATH entry) for an elevated manual removal.',
    routeSaving: 'Switching the route…',
    routeSaved: 'Routing switched to {mode}.',
    actionInstall: 'Install for current user',
    actionInstallHint: 'Downloads the portable PowerShell 7 archive (about 100 MB) into the per-user plugin folder. No administrator rights are needed.',
    actionRelocate: 'Move to system scope',
    actionRelocateHint: 'Installs PowerShell 7 for all users and removes the per-user copy. Windows asks for administrator approval.',
    relocateConfirm: 'Install PowerShell 7 for all users, then remove the per-user copy? This lets every Windows account use it.',
    relocateConfirmButton: 'Move to system',
    relocateConfirmButtonMsix: 'Install app package',
    relocateStarted: 'Installing PowerShell 7 system-wide…',
    relocateStartedMsix: 'Installing the official PowerShell 7 app package…',
    relocateDone: 'PowerShell 7 is now installed system-wide at {path}.',
    relocateDoneNoPath: 'PowerShell 7 is now installed system-wide.',
    relocateDoneMsix: 'PowerShell 7 is installed from the official MSIX app package at {path}. App packages are per-user, so other Windows accounts and the old system installation are unchanged.',
    relocateDoneMsixNoPath: 'PowerShell 7 is installed from the official MSIX app package. App packages are per-user, so other Windows accounts and the old system installation are unchanged.',
    actionRelocateHintMsix: 'This release publishes no MSI: installs the official PowerShell 7 app package for the current Windows account and removes the per-user copy. No administrator approval; other accounts are not changed.',
    relocateConfirmMsix: 'This release publishes no MSI. Install the official PowerShell 7 app package for the current Windows account, then remove the per-user copy? Other Windows accounts and the old system installation are unchanged.',
    relocateRemoved: 'Removed {count} per-user copies.',
    relocateFailed: 'System-wide installation failed: {error}',
    actionUninstall: 'Uninstall per-user copy',
    actionUninstallHint: 'Removes only the PowerShell 7 copy this plugin installed for the current user, plus its PATH entry.',
    uninstallConfirm: 'Remove the per-user PowerShell 7 copy and its PATH entry? A system-wide installation is not touched.',
    uninstallConfirmButton: 'Remove per-user copy',
    uninstallDone: 'The per-user PowerShell 7 copy was removed.',
    uninstallWarnings: 'Some files could not be removed:',
    actionFailed: 'The action failed.',
    elevationRequired: 'This action needs administrator rights.',
    elevationHint: 'Restart DSH as administrator, then try again.',
    busyJob: 'A PowerShell 7 install or removal job is already running.',
    selfcheckRun: 'Run self-check',
    selfcheckRunning: 'Checking…',
    selfcheckSummary: '{ok} ok · {warn} warnings · {fail} failures',
    selfcheckAt: 'Checked at {time}',
    selfcheckEmpty: 'Run the self-check to verify the plugin, the installation and the routing.',
    statusWarn: 'warning',
    statusFail: 'failed',
    confirmCancel: 'Cancel',
    'selfcheck.plugin-version': 'Plugin version',
    'selfcheck.route': 'Routing mode',
    'selfcheck.executable': 'pwsh executable',
    'selfcheck.version': 'PowerShell version',
    'selfcheck.config': 'Configuration file',
    'selfcheck.install': 'Installation',
    'selfcheck.path-env': 'PATH environment',
    'selfcheck.shipped': 'Bundled executor',
    'selfcheck.sandbox': 'Sandbox integration',
    'selfcheck.install-job': 'Install job',
    'selfcheck.routes': 'HTTP routes'
  };

  var ZH = {
    runtimeTitle: 'PowerShell 插件执行器尚未就绪',
    runtimeMissing: 'shell 服务当前不可用，在线安装或升级后的插件重载可能导致这种情况。',
    runtimeConflict: 'shell 服务被其他执行器占用，尚未确认插件路由及删除保护已生效。',
    runtimeSteps: '请先等待正在运行的命令结束。打开 DSH 插件配置，确认 pwsh-sandbox 已禁用，再将 pwsh7-executor 禁用后重新启用。若仍未恢复，请保存工作并重启 DSH。',
    runtimeNoInstall: '无需重装 PowerShell，也不要通过关闭删除保护来处理此加载问题。',
    runtimeDismiss: '暂时关闭此提示',
    'selfcheck.executor-runtime': '插件执行器运行状态',
    title: '需要 PowerShell 7',
    titleReady: 'PowerShell 7 设置',
    lead: '这个部署会把 pwsh 工具交给 PowerShell 7 执行，但这台电脑上没有找到 pwsh.exe。',
    leadReady: '已检测到 PowerShell 7。请在下方确认本次部署的设置。',
    body: '安装位置：{path}。默认走官方安装器系统级安装（Windows MSI；若该版本不提供 MSI，则用签名 MSIX 应用包）；需要便携副本时可选当前用户。',
    scopeLabel: '安装范围',
    userScope: '当前用户（便携 ZIP，无需管理员权限）',
    systemScope: '系统（官方安装器；仅运行 MSI 时弹 UAC）',
    hint: '便携 ZIP 约 100 MB（MSIX 应用包更大）。系统级安装用官方 MSI 原地升级 %ProgramFiles%\\PowerShell\\7；若该版本不提供 MSI（例如 7.7.0），则改为给当前 Windows 账户安装签名 MSIX 应用包。当前用户选项解压便携 ZIP，无需提权。 若已安装应用包、之后发布的版本提供了 MSI，系统级升级会安装 MSI 并卸载应用包。',
    download: '下载并安装',
    later: '稍后',
    cancel: '取消下载',
    close: '关闭',
    retry: '重试',
    done: '完成',
    preparing: '正在准备下载…',
    downloading: '正在下载 PowerShell 7…',
    extracting: '正在解压并安装…',
    verifying: '正在验证 pwsh.exe…',
    installing: '正在安装 PowerShell 7…',
    cancelling: '正在取消下载…',
    installed: 'PowerShell 7 已安装',
    installedBody: '版本 {version}，位置 {path}。pwsh 工具已经可以使用，请重试刚才的命令。',
    installedNoVersion: 'PowerShell 7 已安装到 {path}。pwsh 工具已经可以使用。',
    failed: 'PowerShell 7 安装失败',
    cancelled: '下载已取消',
    cancelledBody: '你可以重试，或者从 {url} 手动安装 PowerShell 7。',
    offline: '无法连接到 DSH 宿主；恢复后请重试本弹窗或 设置 → PowerShell 7。',
    progress: '{received} / {total}（{percent}%）',
    progressUnknown: '已下载 {received}',
    manual: '手动下载',
    manualMsi: '手动下载 MSI',
    manualMsix: '手动下载 MSIX',
    manualMsixBundle: '手动下载 MSIX 应用包',
    manualUpgradeMsix: '手动升级 MSIX',
    manualUpgradeMsixBundle: '手动升级 MSIX 应用包',
    manualZip: '便携 ZIP',
    manualUpgradeZip: '手动升级 ZIP',
    manualUpgradeMsi: '手动升级 MSI',
    retryHint: '如果下载一直失败，请从 {url} 安装 PowerShell 7，然后重试。',
    pathLabel: '安装位置',
    detectedTitle: 'PowerShell 7 已就绪',
    detectedTitlePwsh5: '已强制使用 Windows PowerShell 5.1',
    detectedBody: '版本 {version}，位于 {path}。本插件没有安装它；可执行文件是自动识别到的，`pwsh` 工具已经在使用它。',
    detectedSource: '来源：{source} · {scope}安装。请为本次部署选择提示词注入档位，然后继续。',
    sourceDetected: '自动识别',
    sourceEnv: 'DSH_PWSH_PATH',
    sourceConfig: '路由配置',
    sourcePwsh5: 'pwsh5 路由',
    onboardingSaving: '正在保存初始设置…',
    infoVersion: '版本',
    infoLocation: '位置',
    infoScope: '范围',
    infoSource: '来源',
    latestLine: '最新 {latest}；当前 {current}。',
    updateUser: '升级用户目录',
    updateSystem: '升级系统级',
    actionUpdate: '升级',
    updateConfirm: '升级 PowerShell 7？',
    updateInPlace: '仅升级',
    updateToSystem: '升级并迁移到系统级',
    installSystem: '安装到系统级',
    updateToSystemMsix: '升级并改为应用包',
    installSystemMsix: '安装应用包',
    systemRemovalHint: '会删除用户目录副本及其 PATH 条目。',
    latestError: '检查更新失败：{error}',
    checkingLatest: '正在检查最新版本…',
    promptToggle: 'PowerShell 7 提示词注入',
    levelOff: '关闭',
    levelCommon: '常见',
    levelForce: '强制',
    levelPwsh5: '强制pwsh5',
    switchConfirm: '切换会改变模型请求前缀，可能丢失输入缓存（KV cache）。仍要切换吗？',
    switchToPwsh5Confirm: '强制把 pwsh 工具切到 Windows PowerShell 5.1？全部 PowerShell 7 提示词注入和方言提示都会关闭。始终开启的删除安全规则仍然生效：Remove-Item 仍会把目标移入回收站。其他终端不受影响。',
    switchConfirmButton: '切换',
    saveFailed: '更新失败：{error}',
    // 设置页（settings.section，id 为 `pwsh7`） -----------------------------
    settingsNav: 'PowerShell 7',
    settingsTitle: 'PowerShell 7',
    settingsSubtitle: '本插件所管理 PowerShell 7 的安装状态、路由方式与维护操作。',
    loading: '正在读取 PowerShell 7 状态…',
    loadFailed: '无法从 DSH 宿主读取 PowerShell 7 状态。',
    notInstalled: '未找到',
    statusReady: 'PowerShell {version}',
    statusReadyNoVersion: 'PowerShell 7 已就绪',
    sectionInstall: '安装信息',
    sectionRoute: '路由方式',
    sectionDialect: '提示词注入',
    dialectHint: '可选的系统提示词注入，教模型使用 PowerShell 7 语法。两档默认都关闭；开启后每次请求都会增加提示词 token。基础删除安全规则独立于此且始终开启：所有 Remove-Item 都会改为移入回收站。',
    dialectCommon: '常见 PowerShell 7 提示词注入',
    dialectCommonHint: '声明当前方言，并列出 bash 写法及其 PowerShell 替代。每次请求约 {tokens} tokens（{chars} 字符）。',
    dialectForce: '强制 PowerShell 7 模式',
    dialectForceHint: '当请求点名 POSIX 工具时也替换为等价 PowerShell 命令；依赖常见注入。每次请求约 {tokens} tokens（{chars} 字符）。',
    dialectMeasured: '在 12 个诱导 bash 的任务上各采样 5 次：无提示时 38–42% 命令正确，两档全开时 98%（见 docs/dialect-ab.md）。',
    dialectSaved: '提示词注入设置已更新。',
    dialectSaving: '正在保存提示词注入设置…',
    dialectToggleCommon: '常见注入',
    dialectToggleForce: '强制替换',
    sectionDeletion: '删除保护',
    deletionHint: '默认开启：所有删除都进回收站，毁灭性命令和受保护位置会被拒绝，脚本执行前会先检查。关闭后删除行为完全恢复为 PowerShell 原始行为——永久删除、不进回收站、DSH 无法恢复。',
    deletionToggle: '删除保护（只进回收站）',
    deletionSaving: '正在保存删除保护…',
    deletionOff1: '确定要关闭删除保护吗？关闭后所有删除都按 PowerShell 原始行为执行：文件被永久删除，DSH 不再使用回收站。',
    deletionOff2: '第二次警告：关闭删除保护后，删除的文件 DSH 将无法恢复。仍然继续关闭吗？',
    deletionOnSaved: '删除保护已重新开启。',
    deletionOffSaved: '删除保护已关闭：删除行为现在与 PowerShell 原始行为一致。',
    sectionActions: '维护操作',
    labelPsVersion: 'PowerShell 版本',
    labelSystemInstall: '系统安装',
    labelPath: '可执行文件',
    labelDirectory: '安装目录',
    labelScope: '安装范围',
    labelMethod: '安装方式',
    labelConfig: '配置文件',
    labelLatest: '最新版本',
    labelManaged: '由本插件托管',
    labelRemovable: '可在此卸载',
    labelUserCopy: '当前用户副本',
    labelSystemCopy: '系统副本',
    labelPathEntry: '已加入 PATH',
    yes: '是',
    no: '否',
    unknown: '未知',
    scopeUser: '当前用户',
    scopeSystem: '系统',
    methodPortable: '便携压缩包',
    methodMsi: '官方 MSI',
    methodMsix: '官方 MSIX 应用包（按用户）',
    methodLegacyPortable: '旧版并排副本',
    methodStore: 'Microsoft Store',
    methodChocolatey: 'Chocolatey',
    methodScoop: 'Scoop',
    methodWinget: 'winget',
    methodAuto: '自动',
    methodExisting: '已有安装',
    installedNone: '没有找到 PowerShell 7。可以在这里安装当前用户副本，或自行安装 PowerShell 7。',
    routePlugin: '插件托管',
    routeSystem: '系统默认',
    routePwsh5: '强制pwsh5',
    routePluginHint: '优先使用插件托管的副本或 DSH_PWSH_PATH，其次是本机已安装的 PowerShell 7。',
    routeSystemHint: '只使用系统范围的 PowerShell 7。本机没有安装时，pwsh 工具会回退到 Windows PowerShell 5.1。',
    routePwsh5Hint: '强制 pwsh 工具使用 Windows PowerShell 5.1。此路由生效期间，全部 PowerShell 7 提示词注入和方言提示都会关闭；始终开启的删除安全规则仍会把 Remove-Item 的目标移入回收站。',
    pickerLabel: '使用的 PowerShell 7',
    pickerAutomatic: '自动（插件路由顺序）',
    pickerActive: '当前',
    pickerUnverified: '版本未知',
    pickerHint: '通过插件路由运行这个安装。选择会写入 config.json；安装、升级、卸载或迁移 PowerShell 7 时会清除该选择。',
    pickerSystemHint: '系统默认路由与此无关；选择某个安装会切换到插件路由以便生效。',
    pickerPwsh5Hint: '当前强制使用 pwsh5，选择被忽略。请先切换到插件路由再选择 PowerShell 7 安装。',
    pickerLoading: '正在查找 PowerShell 7 安装…',
    pickerEmpty: '没有检测到其他 PowerShell 7 安装。',
    pickerMissing: '所选安装已不存在（{path}），将改用自动检测。',
    pickerSaving: '正在保存安装选择…',
    pickerSaved: '已保存 PowerShell 7 安装选择。',
    pickerAutomaticSaved: '已清除选择，重新使用插件路由顺序。',
    routeSystemPath: '系统默认目前解析到 {path}。',
    routeSystemMissing: '没有找到系统范围的 PowerShell 7，pwsh 工具将回退到 Windows PowerShell 5.1。',
    legacySystemHint: '当前可执行文件是旧版插件解压到系统目录的带版本号副本；Windows Terminal 启动的其实是主安装。带 MSI 的版本升级会用官方 MSI 替换主安装并删除这个多余副本；不提供 MSI 的版本改为安装当前用户的 MSIX 应用包，并保留该副本及其系统 PATH 条目，需要以管理员权限手动删除。',
    routeSaving: '正在切换路由…',
    routeSaved: '已切换到{mode}。',
    actionInstall: '为当前用户安装',
    actionInstallHint: '把约 100 MB 的便携版 PowerShell 7 下载到当前用户的插件目录，无需管理员权限。',
    actionRelocate: '迁移到系统范围',
    actionRelocateHint: '为所有用户安装 PowerShell 7 并删除当前用户副本。Windows 会请求管理员授权。',
    relocateConfirm: '为所有用户安装 PowerShell 7，然后删除当前用户副本？这样每个 Windows 账户都能使用。',
    relocateConfirmButton: '迁移到系统',
    relocateConfirmButtonMsix: '安装应用包',
    relocateStarted: '正在安装系统级 PowerShell 7…',
    relocateStartedMsix: '正在安装官方 PowerShell 7 应用包…',
    relocateDone: 'PowerShell 7 已安装到系统级：{path}。',
    relocateDoneNoPath: 'PowerShell 7 已安装到系统级。',
    relocateDoneMsix: '已从官方 MSIX 应用包安装 PowerShell 7：{path}。应用包按用户安装，其他 Windows 账户和原有系统级安装都不受影响。',
    relocateDoneMsixNoPath: '已从官方 MSIX 应用包为当前 Windows 账户安装 PowerShell 7。应用包按用户安装，其他 Windows 账户和原有系统级安装都不受影响。',
    actionRelocateHintMsix: '该版本不提供 MSI：为当前 Windows 账户安装官方 PowerShell 7 应用包，并删除当前用户副本。无需管理员授权，其他账户不受影响。',
    relocateConfirmMsix: '该版本不提供 MSI。为当前 Windows 账户安装官方 PowerShell 7 应用包，然后删除当前用户副本？其他 Windows 账户和原有系统级安装都不受影响。',
    relocateRemoved: '已删除 {count} 个当前用户副本。',
    relocateFailed: '系统级安装失败：{error}',
    actionUninstall: '卸载当前用户副本',
    actionUninstallHint: '只删除本插件为当前用户安装的 PowerShell 7 及其 PATH 项。',
    uninstallConfirm: '删除当前用户的 PowerShell 7 副本及其 PATH 项？系统范围的安装不受影响。',
    uninstallConfirmButton: '删除当前用户副本',
    uninstallDone: '当前用户的 PowerShell 7 副本已删除。',
    uninstallWarnings: '以下文件未能删除：',
    actionFailed: '操作失败。',
    elevationRequired: '此操作需要管理员权限。',
    elevationHint: '请以管理员身份重新启动 DSH，然后重试。',
    busyJob: '已有 PowerShell 7 安装或删除任务在运行。',
    selfcheckRun: '运行自检',
    selfcheckRunning: '正在检查…',
    selfcheckSummary: '{ok} 项正常 · {warn} 项警告 · {fail} 项失败',
    selfcheckAt: '检查时间：{time}',
    selfcheckEmpty: '运行自检以检查插件、安装与路由配置。',
    statusWarn: '警告',
    statusFail: '失败',
    confirmCancel: '取消',
    'selfcheck.plugin-version': '插件版本',
    'selfcheck.route': '路由方式',
    'selfcheck.executable': 'pwsh 可执行文件',
    'selfcheck.version': 'PowerShell 版本',
    'selfcheck.config': '配置文件',
    'selfcheck.install': '安装状态',
    'selfcheck.path-env': 'PATH 环境变量',
    'selfcheck.shipped': '内置执行器',
    'selfcheck.sandbox': '沙箱集成',
    'selfcheck.install-job': '安装任务',
    'selfcheck.routes': 'HTTP 路由'
  };

  /**
   * Dialog styling copied from the shell's own modal layer (`--dsw-*` tokens only), prefixed so a
   * theme change reaches this dialog exactly like a shipped one. The mask/panel geometry follows
   * the app's modal CSS: fixed whole-viewport root, blurred mask, 440 px panel, 24 px insets.
   */
  var CSS = [
    '.pwsh7_root{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;',
    'padding:max(24px,var(--dsh-frame-overlay-top,24px)) 24px}',
    '.pwsh7_mask{position:absolute;inset:var(--dsh-frame-chrome-top,0px) 0 0;background:var(--dsw-alias-bg-mask-1);',
    'backdrop-filter:var(--dsw-mask-blur);animation:pwsh7_fade var(--ds-transition-duration) var(--ds-ease-in-out)}',
    '.pwsh7_dialog{box-sizing:border-box;position:relative;z-index:1;display:flex;flex-direction:column;gap:16px;',
    'width:min(440px,100%);max-height:calc(100dvh - 48px);overflow:hidden;border:0;border-radius:var(--dsw-radius-panel);',
    'background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);',
    'animation:pwsh7_fade var(--ds-transition-duration) var(--ds-ease-in-out)}',
    '.pwsh7_header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:22px 14px 0 24px}',
    '.pwsh7_title{margin:0;font-size:16px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary)}',
    '.pwsh7_close{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;',
    'padding:0;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);',
    'font:inherit;font-size:18px;line-height:1;cursor:pointer}',
    '.pwsh7_close:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
    '.pwsh7_close:focus-visible,.pwsh7_button:focus-visible,.pwsh7_link:focus-visible{',
    'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
    '.pwsh7_description{margin:0;padding:0 24px;font-size:14px;line-height:22px;color:var(--dsw-alias-label-secondary)}',
    '.pwsh7_body{display:flex;flex-direction:column;gap:12px;min-width:0;max-height:min(52vh,360px);overflow-y:auto;',
    'padding:4px 24px 0;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);',
    '--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}',
    '.pwsh7_text{margin:0;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
    '.pwsh7_hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);word-break:break-word}',
    '.pwsh7_path{font-family:var(--ds-font-family-code);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);',
    'word-break:break-all}',
    '.pwsh7_progress{position:relative;height:6px;overflow:hidden;border-radius:999px;background:var(--dsw-alias-bg-module-platform)}',
    '.pwsh7_bar{display:block;height:100%;width:0;border-radius:inherit;background:var(--dsw-alias-state-business-primary);',
    'transition:width .2s ease-out}',
    '.pwsh7_progress[data-indeterminate=true] .pwsh7_bar{width:35%;animation:pwsh7_indeterminate 1.2s ease-in-out infinite}',
    '.pwsh7_meta{display:flex;align-items:baseline;justify-content:space-between;gap:12px;font-size:12px;line-height:18px;',
    'color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
    '.pwsh7_state{display:flex;align-items:flex-start;gap:10px}',
    '.pwsh7_stateIcon{flex:none;display:grid;place-items:center;width:22px;height:22px;margin-top:1px;border-radius:999px}',
    '.pwsh7_stateIcon[data-tone=success]{background:var(--dsw-alias-state-success-tertiary);color:var(--dsw-alias-state-success-primary)}',
    '.pwsh7_stateIcon[data-tone=error]{background:var(--dsw-alias-state-error-tertiary);color:var(--dsw-alias-state-error-primary)}',
    '.pwsh7_stateTitle{margin:0;font-size:14px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary)}',
    '.pwsh7_stateBody{margin:4px 0 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);word-break:break-word}',
    '.pwsh7_error{margin:0;padding:8px 10px;max-height:150px;overflow:auto;border:.5px solid var(--dsw-alias-border-l2);',
    'border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-state-error-primary);',
    'font-family:var(--ds-font-family-code);font-size:12px;line-height:18px;white-space:pre-wrap;word-break:break-word}',
    '.pwsh7_footer{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:20px 24px 24px}',
    '.pwsh7_button{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:36px;',
    'padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);',
    'font:inherit;font-size:14px;line-height:22px;cursor:pointer;white-space:nowrap}',
    '.pwsh7_button:disabled{opacity:.4;cursor:not-allowed}',
    '.pwsh7_primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}',
    '.pwsh7_primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}',
    '.pwsh7_outline{border:.5px solid var(--dsw-alias-border-l3);background:transparent}',
    '.pwsh7_outline:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
    '.pwsh7_ghost{color:var(--dsw-alias-label-secondary)}',
    '.pwsh7_ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
    '.pwsh7_link{color:var(--dsw-alias-link);text-decoration:none;font-weight:500;word-break:break-all}',
    '.pwsh7_link:hover{text-decoration:underline dotted;text-underline-offset:3px}',
    // Settings page (`settings.section`, id `pwsh7`) --------------------------
    '.pwsh7_setRoot{box-sizing:border-box;height:100%;display:flex;flex-direction:column;min-width:0;',
    'color:var(--dsw-alias-label-primary)}',
    '.pwsh7_setScroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:4px 4px 48px;scroll-padding-bottom:48px;',
    '--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}',
    '.pwsh7_setInner{box-sizing:border-box;width:100%;max-width:760px;margin:0 auto;display:flex;flex-direction:column;gap:16px}',
    '.pwsh7_setHead{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0;padding:4px 4px 0}',
    '.pwsh7_setTitle{margin:0;font-size:16px;line-height:24px;font-weight:500}',
    '.pwsh7_setSubtitle{flex:1 1 100%;margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
    '.pwsh7_badge{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:999px;font-size:11px;line-height:20px;',
    'font-variant-numeric:tabular-nums;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);white-space:nowrap}',
    '.pwsh7_badge[data-tone=success]{background:var(--dsw-alias-state-success-tertiary);color:var(--dsw-alias-state-success-primary)}',
    '.pwsh7_badge[data-tone=error]{background:var(--dsw-static-red-600-a08);color:var(--dsw-alias-state-error-primary)}',
    '.pwsh7_card{box-sizing:border-box;display:flex;flex-direction:column;gap:10px;min-width:0;padding:14px 16px;',
    'border:1px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-settings-card-fill)}',
    '.pwsh7_cardHead{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.pwsh7_cardTitle{margin:0;font-size:14px;line-height:22px;font-weight:500}',
    '.pwsh7_rows{display:flex;flex-direction:column;gap:6px;margin:0;padding:0}',
    '.pwsh7_row{display:grid;grid-template-columns:minmax(120px,170px) minmax(0,1fr);gap:8px 12px;align-items:baseline;min-width:0;margin:0}',
    '.pwsh7_rowLabel{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
    '.pwsh7_rowValue{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);word-break:break-word}',
    '.pwsh7_rowValue[data-mono=true]{font-family:var(--ds-font-family-code);font-size:12px;line-height:18px;',
    'color:var(--dsw-alias-label-secondary);word-break:break-all}',
    '.pwsh7_picker{display:flex;flex-direction:column;gap:4px;min-width:0}',
    '.pwsh7_pickerSelect{box-sizing:border-box;width:100%;max-width:100%;height:30px;padding:0 8px;border-radius:var(--dsw-radius-md);',
    'border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px}',
    '.pwsh7_pickerSelect:disabled{opacity:.6}',
    '.pwsh7_flags{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0}',
    '.pwsh7_flag{display:inline-flex;align-items:center;gap:5px;padding:1px 8px;border-radius:999px;',
    'border:.5px solid var(--dsw-alias-border-l2);font-size:11px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
    '.pwsh7_flag[data-on=true]{border-color:var(--dsw-alias-border-l3);color:var(--dsw-alias-label-secondary)}',
    '.pwsh7_flagDot{width:6px;height:6px;border-radius:999px;background:var(--dsw-alias-state-idle-primary)}',
    '.pwsh7_flag[data-on=true] .pwsh7_flagDot{background:var(--dsw-alias-state-success-primary)}',
    '.pwsh7_empty{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary)}',
    '.pwsh7_seg{display:inline-flex;flex-wrap:wrap;gap:2px;padding:2px;border-radius:var(--dsw-radius-md);',
    'background:var(--dsw-alias-bg-module-platform)}',
    '.pwsh7_segBtn{box-sizing:border-box;height:28px;padding:0 12px;border:0;border-radius:calc(var(--dsw-radius-md) - 2px);',
    'background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:28px;',
    'cursor:pointer;white-space:nowrap}',
    '.pwsh7_segBtn:hover:not(:disabled){color:var(--dsw-alias-label-primary)}',
    '.pwsh7_segBtn[data-on=true]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);',
    'box-shadow:var(--dsw-elevation-soft)}',
    '.pwsh7_segBtn:disabled{opacity:.5;cursor:not-allowed}',
    '.pwsh7_segBtn:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
    '.pwsh7_actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
    '.pwsh7_toggle{display:flex;align-items:flex-start;gap:8px;min-width:0;cursor:pointer}',
    '.pwsh7_toggle input{margin:3px 0 0;flex:none}',
    '.pwsh7_toggleBody{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.pwsh7_toggleTitle{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}',
    '.pwsh7_toggleHint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
    '.pwsh7_dialect{display:flex;flex-direction:column;gap:6px;margin-top:6px}',
    '.pwsh7_info{display:flex;flex-direction:column;gap:4px;margin:6px 0}',
    '.pwsh7_infoRow{display:grid;grid-template-columns:72px minmax(0,1fr);gap:4px 10px;align-items:baseline}',
    '.pwsh7_infoLabel{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
    '.pwsh7_infoValue{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);word-break:break-all}',
    '.pwsh7_dock{position:relative;display:inline-flex;align-items:center;gap:3px;min-width:0;font-size:13px}',
    '.pwsh7_chip{height:20px;padding:0 4px;border-radius:5px;border:1px solid var(--dsw-alias-border-l2);',
    'background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);font:inherit;font-size:13px;',
    'line-height:18px;cursor:pointer}',
    '.pwsh7_chip[data-state=common]{color:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary)}',
    '.pwsh7_chip[data-state=force]{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}',
    '.pwsh7_chip[data-state=pwsh5]{color:var(--dsw-alias-state-warning-primary,#d29922);border-color:var(--dsw-alias-state-warning-primary,#d29922)}',
    '.pwsh7_chip:hover{filter:brightness(1.08)}',
    '.pwsh7_chip:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
    '.pwsh7_menu{position:absolute;bottom:calc(100% + 8px);left:0;z-index:50;width:224px;padding:4px;',
    'border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);',
    'box-shadow:var(--dsw-elevation-soft);display:flex;flex-direction:column}',
    '.pwsh7_menuItem{display:flex;align-items:center;gap:8px;height:30px;padding:0 10px;border:0;border-radius:7px;',
    'background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;text-align:left;cursor:pointer}',
    '.pwsh7_menuItem:hover{background:var(--dsw-alias-bg-layer-2)}',
    '.pwsh7_menuItem[data-selected=true]{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}',
    '.pwsh7_menuSep{height:1px;margin:4px 6px;background:var(--dsw-alias-border-l2)}',
    '.pwsh7_menuLabel{flex:1;min-width:0}',
    '.pwsh7_dot{width:6px;height:6px;border-radius:999px;flex:none;background:var(--dsw-alias-state-idle-primary)}',
    '.pwsh7_dot[data-state=common]{background:var(--dsw-alias-state-business-primary)}',
    '.pwsh7_dot[data-state=force]{background:var(--dsw-alias-state-success-primary)}',
    '.pwsh7_dot[data-state=pwsh5]{background:var(--dsw-alias-state-warning-primary,#d29922)}',
    '.pwsh7_check{flex:none;font-size:11px;color:var(--dsw-alias-state-success-primary)}',
    '.pwsh7_dockError{font-size:11px;color:var(--dsw-alias-state-error-primary);max-width:220px;overflow-wrap:anywhere}',
    '.pwsh7_menuConfirm{margin:6px 8px 4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
    '.pwsh7_menuActions{display:flex;gap:8px;justify-content:flex-end;padding:4px 6px 6px}',
    '.pwsh7_menuBtn{height:24px;padding:0 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);',
    'background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}',
    '.pwsh7_menuPrimary{background:var(--dsw-alias-state-business-primary);border-color:transparent;color:#fff}',
    '.pwsh7_actionHint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
    '.pwsh7_confirm{display:flex;flex-direction:column;gap:8px;padding:10px 12px;',
    'border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base)}',
    '.pwsh7_confirmText{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
    '.pwsh7_danger{color:var(--dsw-alias-state-error-primary)}',
    '.pwsh7_danger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger)}',
    '.pwsh7_notice{margin:0;padding:8px 10px;border-radius:var(--dsw-radius-md);font-size:12px;line-height:18px;',
    'background:var(--dsw-alias-state-success-tertiary);color:var(--dsw-alias-state-success-primary);word-break:break-word}',
    '.pwsh7_warnBox{margin:0;padding:8px 10px;border-radius:var(--dsw-radius-md);font-size:12px;line-height:18px;',
    'background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-primary);word-break:break-word}',
    '.pwsh7_warnList{margin:4px 0 0;padding:0 0 0 18px;font-family:var(--ds-font-family-code);font-size:11px;line-height:17px}',
    '.pwsh7_detailList{margin:4px 0 0;padding:0 0 0 18px;font-family:var(--ds-font-family-code);font-size:11px;line-height:17px;',
    'color:var(--dsw-alias-label-secondary);word-break:break-all}',
    '.pwsh7_errorBox{display:flex;flex-direction:column;gap:4px;margin:0;padding:8px 10px;border-radius:var(--dsw-radius-md);',
    'background:var(--dsw-static-red-600-a08);color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px;word-break:break-word}',
    '.pwsh7_checks{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}',
    '.pwsh7_check{display:flex;align-items:flex-start;gap:8px;min-width:0}',
    '.pwsh7_checkDot{flex:none;width:7px;height:7px;margin-top:7px;border-radius:999px;background:var(--dsw-alias-state-idle-primary)}',
    '.pwsh7_check[data-status=ok] .pwsh7_checkDot{background:var(--dsw-alias-state-success-primary)}',
    '.pwsh7_check[data-status=warn] .pwsh7_checkDot{background:var(--dsw-alias-state-warn-primary)}',
    '.pwsh7_check[data-status=fail] .pwsh7_checkDot{background:var(--dsw-alias-state-error-primary)}',
    '.pwsh7_checkBody{display:flex;flex-direction:column;gap:1px;min-width:0}',
    '.pwsh7_checkTitle{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
    '.pwsh7_checkTitle[data-status=warn]{color:var(--dsw-alias-state-warn-label)}',
    '.pwsh7_checkTitle[data-status=fail]{color:var(--dsw-alias-state-error-primary)}',
    '.pwsh7_checkDetail{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}',
    '.pwsh7_summary{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
    '.pwsh7_selfHead{display:flex;align-items:center;flex-wrap:wrap;gap:8px}',
    '@media (max-width:560px){.pwsh7_row{grid-template-columns:1fr;gap:2px 0}.pwsh7_setInner{max-width:none}}',
    '@keyframes pwsh7_fade{0%{opacity:0}to{opacity:1}}',
    '@keyframes pwsh7_indeterminate{0%{transform:translateX(-110%)}100%{transform:translateX(320%)}}',
    '@media (prefers-reduced-motion:reduce){.pwsh7_mask,.pwsh7_dialog,.pwsh7_progress[data-indeterminate=true] .pwsh7_bar{animation:none}',
    '.pwsh7_bar{transition:none}}'
  ].join('');

  /** The active locale service, captured on apply for fallback translation. */
  var localeFace = null;

  /** React runtime, assigned when the loader materializes this module. */
  var React = null;

  //#region helpers -----------------------------------------------------------

  /** `{name}` interpolation used by both the bound translator and the fallback. */
  function interpolate(template, params) {
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, function (match, name) {
      return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match;
    });
  }

  /** The language this surface should draw in when no `t` prop is bound. */
  function activeLanguage() {
    try {
      if (localeFace !== null && typeof localeFace.getLocale === 'function') {
        var active = String(localeFace.getLocale().active || '');
        if (active.indexOf('zh') === 0) return 'zh';
        if (active.length > 0) return 'en';
      }
    } catch (error) {
      // Fall through to the document/browser hints.
    }
    try {
      var hint = String((globalThis.navigator && globalThis.navigator.language) || document.documentElement.lang || '');
      return hint.indexOf('zh') === 0 ? 'zh' : 'en';
    } catch (error) {
      return 'en';
    }
  }

  function fallbackTranslate(key, params) {
    var dictionary = activeLanguage() === 'zh' ? ZH : EN;
    var text = dictionary[key];
    if (text === undefined) return key;
    return interpolate(text, params);
  }

  /** Human byte size, matching the host tool's own wording. */
  function formatBytes(bytes) {
    var value = Number(bytes);
    if (!isFinite(value) || value <= 0) return '0 B';
    if (value >= 1024 * 1024 * 1024) return (value / (1024 * 1024 * 1024)).toFixed(2) + ' GiB';
    if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MiB';
    if (value >= 1024) return (value / 1024).toFixed(1) + ' KiB';
    return Math.round(value) + ' B';
  }

  function busyPhase(phase) {
    return phase === 'downloading' || phase === 'extracting' || phase === 'verifying'
      || phase === 'installing' || phase === 'cancelling';
  }

  function onlineFetch(url, options) {
    return fetch(url, options);
  }

  /** Local time for a self-check `checkedAt`, degrading to the raw server string. */
  function formatCheckedAt(value) {
    try {
      var date = new Date(String(value));
      if (isNaN(date.getTime())) return String(value);
      return date.toLocaleString();
    } catch (error) {
      return String(value);
    }
  }

  /** Contract order for self-check ids, so the page never reorders the host's answer. */
  function runtimeWarning(health, t, floating, onDismiss) {
    if (!health || (health.status !== 'missing' && health.status !== 'conflict')) return null;
    return React.createElement('div', {
      key: 'runtime-warning', className: 'pwsh7_warnBox', role: 'status',
      'data-runtime-status': health.status,
      style: floating ? { position: 'fixed', bottom: '88px', right: '20px', maxWidth: '440px', maxHeight: '65vh', overflow: 'auto', zIndex: 1000, pointerEvents: 'auto', padding: '16px', background: 'var(--dsw-alias-bg-base,#202020)', color: 'var(--dsw-alias-text-primary,#eee)' } : undefined
    },
    React.createElement('strong', null, t('runtimeTitle')),
    React.createElement('p', null, t(health.status === 'missing' ? 'runtimeMissing' : 'runtimeConflict')),
    React.createElement('p', null, t('runtimeSteps')),
    React.createElement('p', null, t('runtimeNoInstall')),
    onDismiss ? React.createElement('button', { type: 'button', className: 'pwsh7_button', 'data-action': 'runtime-dismiss', onClick: onDismiss }, t('runtimeDismiss')) : null);
  }

  function selfcheckRank(id) {
    var at = SELFCHECK_IDS.indexOf(id);
    return at === -1 ? SELFCHECK_IDS.length : at;
  }

  function textOrNull(value) {
    return typeof value === 'string' && value.length > 0 ? value : null;
  }

  /**
   * Normalize one `/pwsh7/state` snapshot into the view model the Settings page renders.
   *
   * The contract's extended fields are read first; a host that has not restarted with the new
   * version still sends the older dialogs fields, so `found`/`path`/`version` remain the fallback
   * and the page degrades to "unknown" instead of throwing.
   *
   * @param {object|null} raw
   * @returns {object|null}
   */
  function readState(raw) {
    if (raw === null || typeof raw !== 'object') return null;
    var install = raw.install !== null && typeof raw.install === 'object' ? raw.install : null;
    var elevation = raw.elevation !== null && typeof raw.elevation === 'object' ? raw.elevation : null;
    var route = raw.route === 'pwsh5' ? 'pwsh5' : (raw.route === 'system' ? 'system' : 'plugin');
    var pwsh5 = route === 'pwsh5';
    var installExists = install !== null && install.exists === true;
    return {
      raw: raw,
      pluginVersion: textOrNull(raw.pluginVersion),
      // `raw.found` is the executor's resolution truth. Do not let a transient/empty
      // `describeInstall` result turn a working installation into "not found".
      found: pwsh5 ? raw.found === true : (raw.found === true || installExists),
      version: pwsh5
        ? textOrNull(raw.version)
        : (install !== null && textOrNull(install.version) ? textOrNull(install.version) : textOrNull(raw.version)),
      path: pwsh5
        ? textOrNull(raw.path)
        : (install !== null && textOrNull(install.path) ? textOrNull(install.path) : textOrNull(raw.path)),
      directory: install !== null ? textOrNull(install.directory) : null,
      scope: install !== null && (install.scope === 'user' || install.scope === 'system')
        ? install.scope
        : (raw.scope === 'user' || raw.scope === 'system' ? raw.scope : null),
      method: install !== null ? textOrNull(install.method) : null,
      managed: install !== null && install.managed === true,
      removable: install !== null && install.removable === true,
      userCopy: install !== null && install.userCopy === true,
      systemCopy: install !== null && install.systemCopy === true,
      systemExe: install !== null ? textOrNull(install.systemExe) : null,
      legacySystemPaths: install !== null && Array.isArray(install.legacySystemPaths)
        ? install.legacySystemPaths.filter(function (entry) { return typeof entry === 'string'; })
        : [],
      pathEntry: install !== null && install.pathEntry === true,
      configPath: textOrNull(raw.configPath),
      route: route,
      routePrevious: raw.routePrevious === 'system' ? 'system' : 'plugin',
      routeConfigured: raw.routeConfigured === true,
      dialect: (function (rawDialect) {
        var source = rawDialect !== null && typeof rawDialect === 'object' ? rawDialect : {};
        var sizes = source.sizes !== null && typeof source.sizes === 'object' ? source.sizes : {};
        var common = source.common === true;
        return {
          common: common,
          force: common && source.force === true,
          commonTokens: typeof sizes.commonTokens === 'number' ? sizes.commonTokens : null,
          commonChars: typeof sizes.commonChars === 'number' ? sizes.commonChars : null,
          forcedTokens: typeof sizes.forcedTokens === 'number' ? sizes.forcedTokens : null,
          forcedChars: typeof sizes.forcedChars === 'number' ? sizes.forcedChars : null
        };
      })(raw.dialect),
      deletionGuard: raw.deletionGuard === undefined
        ? true
        : (raw.deletionGuard !== null && typeof raw.deletionGuard === 'object'
          ? raw.deletionGuard.enabled === true
          : raw.deletionGuard === true),
      onboarding: {
        completed: raw.onboarding !== null && typeof raw.onboarding === 'object' && raw.onboarding.completed === true
      },
      latest: (function (rawLatest) {
        var source = rawLatest !== null && typeof rawLatest === 'object' ? rawLatest : {};
        return {
          version: textOrNull(source.version),
          current: textOrNull(source.current),
          updateAvailable: source.updateAvailable === true,
          checkedAt: typeof source.checkedAt === 'number' ? source.checkedAt : null,
          error: textOrNull(source.error),
          msiUrl: textOrNull(source.msiUrl),
          zipUrl: textOrNull(source.zipUrl),
          installerKind: textOrNull(source.installerKind),
          installerUrl: textOrNull(source.installerUrl)
        };
      })(raw.latest),
      selection: (function (rawSelection) {
        var source = rawSelection !== null && typeof rawSelection === 'object' ? rawSelection : {};
        return {
          path: textOrNull(source.path),
          found: source.found === true
        };
      })(raw.selection),
      releasesUrl: textOrNull(raw.releasesUrl),
      source: textOrNull(raw.source),
      systemPath: textOrNull(raw.systemPath),
      elevationAvailable: elevation !== null && elevation.available === true,
      elevationRequired: elevation === null || elevation.requiredForSystem !== false,
      busy: raw.busy === true,
      phase: typeof raw.phase === 'string' ? raw.phase : 'idle',
      percent: typeof raw.percent === 'number' ? raw.percent : null,
      received: typeof raw.received === 'number' ? raw.received : 0,
      total: typeof raw.total === 'number' && raw.total > 0 ? raw.total : null,
      message: textOrNull(raw.message),
      error: textOrNull(raw.error),
      installRoot: textOrNull(raw.installRoot),
      result: raw.result !== null && typeof raw.result === 'object' ? raw.result : null
    };
  }

  /** String values from a server array, dropping anything else. */
  function stringList(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(function (entry) {
      return typeof entry === 'string' && entry.length > 0;
    });
  }

  /**
   * A stable identity for one `state.relocate` outcome.
   *
   * The snapshot is rebuilt on every event, so object identity cannot answer "have I already shown
   * this result?". The signature can: identical content means the same finished relocation, while a
   * later relocation (or a different outcome) changes it and earns one fresh notice.
   *
   * @param {object|null|undefined} relocate
   * @returns {string|null}
   */
  function relocateSignature(relocate) {
    if (relocate === null || typeof relocate !== 'object') return null;
    return JSON.stringify([
      relocate.ok === true,
      relocate.relocated === true,
      textOrNull(relocate.systemPath),
      textOrNull(relocate.error),
      stringList(relocate.removedUserCopy),
      stringList(relocate.warnings)
    ]);
  }

  /**
   * Translate the host's finished relocation into one page notice.
   *
   * `state.relocate` is `{ok, relocated, systemPath, removedUserCopy, warnings, error?}` and is NOT
   * cleared by later state frames, so the page renders it exactly once (see `relocateSignature`)
   * instead of letting every event re-announce the same outcome.
   *
   * @param {Function} t the page translator.
   * @param {object|null|undefined} relocate
   * @returns {{text: string, warnings: string[], details: string[]}|null}
   */
  function relocateNoticeFor(t, relocate) {
    if (relocate === null || typeof relocate !== 'object') return null;
    var removed = stringList(relocate.removedUserCopy);
    var warnings = stringList(relocate.warnings);
    var systemPath = textOrNull(relocate.systemPath);
    var succeeded = relocate.ok === true || relocate.relocated === true;
    if (succeeded) {
      // A release without an MSI installs a per-user app package, so "system-wide" would be a lie.
      var appPackage = relocate.method === 'msix';
      var done = appPackage
        ? (systemPath !== null
          ? interpolate(t('relocateDoneMsix'), { path: systemPath })
          : t('relocateDoneMsixNoPath'))
        : (systemPath !== null
          ? interpolate(t('relocateDone'), { path: systemPath })
          : t('relocateDoneNoPath'));
      if (removed.length > 0) {
        done += ' ' + interpolate(t('relocateRemoved'), { count: removed.length });
      }
      return { text: done, warnings: warnings, details: removed };
    }
    // A record with no verdict at all says nothing worth a notice.
    var error = textOrNull(relocate.error);
    if (error === null && relocate.ok !== false) return null;
    return {
      text: interpolate(t('relocateFailed'), { error: error === null ? t('actionFailed') : error }),
      warnings: warnings,
      details: []
    };
  }

  //#endregion

  //#region component ---------------------------------------------------------

  /**
   * The setup dialog. Rendered into `shell.overlay`; returns `null` while closed so the overlay
   * layer stays click-through outside the modal.
   * @param {object} props slot props; `t` is bound by `locale`.
   * @returns {object|null} the dialog tree.
   */
  function Pwsh7SetupDialog(props) {
    var t = typeof props.t === 'function' ? props.t : fallbackTranslate;

    var hostState = React.useState(null);
    var host = hostState[0];
    var setHost = hostState[1];

    /** True when the latest release publishes no MSI, so a "system" action installs the per-user app package. */
    function installsAppPackage() {
      var latestInfo = host.latest !== null && typeof host.latest === 'object' ? host.latest : {};
      return latestInfo.installerKind === 'msix' || latestInfo.installerKind === 'msixbundle';
    }

    var openState = React.useState(false);
    var open = openState[0];
    var setOpen = openState[1];
    /** Latest `open` for the visibility handler, which outlives a single render. */
    var openRef = React.useRef(false);
    openRef.current = open === true;

    var busyState = React.useState(false);
    var busy = busyState[0];
    var setBusy = busyState[1];

    var localErrorState = React.useState(null);
    var localError = localErrorState[0];
    var setLocalError = localErrorState[1];

    // First-run download defaults to the official system-wide MSI. The portable per-user copy is
    // still available by changing the scope select to "Current user".
    var scopeState = React.useState('system');
    var scope = scopeState[0];
    var setScope = scopeState[1];

    /** Prompt-injection choice made in this dialog; defaults come from the host snapshot. */
    var dialectCommonState = React.useState(false);
    var dialectCommon = dialectCommonState[0];
    var setDialectCommon = dialectCommonState[1];
    var dialectForceState = React.useState(false);
    var dialectForce = dialectForceState[0];
    var setDialectForce = dialectForceState[1];
    var dialectTouched = React.useRef(false);

    var dismissed = React.useRef(0);
    /** True only while the user has hidden a RUNNING install; a new busy phase may re-open it. */
    var suppressBusy = React.useRef(false);
    var initialised = React.useRef(false);
    var mounted = React.useRef(true);
    var serial = React.useRef(0);
    var pollTimer = React.useRef(null);
    var source = React.useRef(null);
    var primaryRef = React.useRef(null);
    var restoreFocus = React.useRef(null);
    var dismissRef = React.useRef(null);

    /** Adopt one host snapshot. `missingSeq` is the "every run re-opens it" signal. */
    function adopt(next) {
      if (!mounted.current) return;
      if (next === null || typeof next !== 'object') return;
      // Invalidate any poll response still in flight: an SSE frame or a POST response is fresher
      // than a snapshot requested before it.
      serial.current += 1;
      setHost(next);
      if (!initialised.current) {
        initialised.current = true;
        dismissed.current = Number(next.missingSeq) || 0;
        if (next.dialect !== null && typeof next.dialect === 'object' && dialectTouched.current !== true) {
          setDialectCommon(next.dialect.common === true);
          setDialectForce(next.dialect.common === true && next.dialect.force === true);
        }
        // The initial setup dialog opens once even when PowerShell 7 is already present: it
        // confirms the executable and its source, and records the prompt-injection choice.
        var onboardingDone = next.onboarding !== null
          && typeof next.onboarding === 'object'
          && next.onboarding.completed === true;
        if (next.found !== true || onboardingDone !== true) setOpen(true);
        return;
      }
      if (next.found !== true) {
        var seq = Number(next.missingSeq) || 0;
        var running = busyPhase(next.phase);
        if (!running) suppressBusy.current = false;
        // A new failed run always re-opens. A running install also re-opens unless the user hid
        // THIS run; auto-opening on every progress frame would make "hide while it downloads"
        // impossible. Starting a later install clears the suppression above.
        if (seq > dismissed.current || (running && !suppressBusy.current)) setOpen(true);
        return;
      }
      // A "found" frame closes the dialog only after the initial setup was confirmed: with an
      // existing PowerShell 7 the dialog is the first-run confirmation surface, and SSE/poll
      // frames keep arriving while the user reads it — closing on those would make it flash and
      // disappear. A finished job still keeps the success panel visible.
      suppressBusy.current = false;
      var onboardingConfirmed = next.onboarding !== null
        && typeof next.onboarding === 'object'
        && next.onboarding.completed === true;
      if (onboardingConfirmed && next.phase !== 'done') setOpen(false);
    }

    function refresh() {
      var ticket = (serial.current += 1);
      onlineFetch(ROUTE_STATE, { cache: 'no-store', credentials: 'omit' })
        .then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        })
        .then(function (next) {
          if (ticket === serial.current) adopt(next);
        })
        .catch(function () {
          // A missing route means a host without this version of the plugin; do not invent a popup.
        });
    }

    function stopPolling() {
      if (pollTimer.current !== null) {
        clearInterval(pollTimer.current);
        pollTimer.current = null;
      }
    }

    function startPolling() {
      if (pollTimer.current !== null) return;
      pollTimer.current = setInterval(refresh, POLL_MS);
    }

    function connectEvents() {
      if (source.current !== null) return;
      if (typeof EventSource !== 'function') {
        startPolling();
        return;
      }
      try {
        source.current = new EventSource(ROUTE_EVENTS);
      } catch (error) {
        startPolling();
        return;
      }
      source.current.addEventListener('state', function (event) {
        try {
          adopt(JSON.parse(event.data));
        } catch (error) {
          // A malformed frame is not worth a broken dialog; polling still covers the state.
        }
      });
      source.current.onopen = function () {
        setLocalError(null);
      };
      source.current.onerror = function () {
        // EventSource reconnects on its own; the always-on poll also keeps progress moving if a
        // carrier buffers the stream.
        startPolling();
      };
    }

    function dismiss() {
      dismissed.current = host && Number.isFinite(Number(host.missingSeq)) ? Number(host.missingSeq) : 0;
      suppressBusy.current = host !== null && busyPhase(host.phase);
      setOpen(false);
    }
    dismissRef.current = dismiss;

    function post(url, body) {
      return onlineFetch(url, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {})
      }).then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok || (data && data.ok === false)) {
            var failure = new Error(data && data.error ? data.error : 'HTTP ' + response.status);
            failure.status = response.status;
            failure.payload = data !== null && typeof data === 'object' ? data : {};
            throw failure;
          }
          return data;
        });
      });
    }

    /** Ask the host once per open for the newest release (it caches and never throws). */
    function checkLatest() {
      return post(ROUTE_LATEST, {})
        .then(function (data) {
          if (data && data.state) adopt(data.state);
        })
        .catch(function () {
          // A failed check keeps the installed state; the update row simply stays absent.
        });
    }

    /** Update the current per-user copy in place (keeps the folder and PATH). */
    function startUserUpdate() {
      if (busy) return;
      setBusy(true);
      setLocalError(null);
      post(ROUTE_INSTALL, { method: 'auto', scope: 'user', dialect: { common: dialectCommon, force: dialectForce } })
        .then(function (data) {
          if (data && data.state) adopt(data.state);
        })
        .catch(function (error) {
          setLocalError(error && error.message ? error.message : String(error));
        })
        .then(function () {
          if (mounted.current) setBusy(false);
        });
    }

    /** Install or update system-wide with the elevation preflight, optionally removing the user copy. */
    function startSystemInstall(removeUser) {
      if (busy) return;
      setBusy(true);
      setLocalError(null);
      post(ROUTE_RELOCATE, { method: 'auto', removeUser: removeUser === true })
        .then(function (data) {
          if (data && data.state) adopt(data.state);
        })
        .catch(function (error) {
          var payload = error !== null && error !== undefined && error.payload ? error.payload : {};
          var text = error && error.message ? error.message : String(error);
          setLocalError(payload.hint ? text + '\n' + payload.hint : text);
        })
        .then(function () {
          if (mounted.current) setBusy(false);
        });
    }

    function startInstall() {
      if (busy) return;
      setBusy(true);
      setLocalError(null);
      post(ROUTE_INSTALL, {
        method: 'auto',
        scope: scope,
        dialect: { common: dialectCommon, force: dialectForce }
      })
        .then(function (data) {
          if (data && data.state) adopt(data.state);
        })
        .catch(function (error) {
          setLocalError(error && error.message ? error.message : String(error));
        })
        .then(function () {
          if (mounted.current) setBusy(false);
        });
    }

    /** Save the prompt-injection choice, record the confirmation, and close the dialog. */
    function applyOnboarding() {
      if (busy) return;
      setBusy(true);
      setLocalError(null);
      post(ROUTE_DIALECT, { common: dialectCommon, force: dialectForce })
        .then(function () {
          return post(ROUTE_ONBOARDING, { completed: true });
        })
        .then(function (data) {
          if (data && data.state) adopt(data.state);
          setOpen(false);
        })
        .catch(function (error) {
          setLocalError(error && error.message ? error.message : String(error));
        })
        .then(function () {
          if (mounted.current) setBusy(false);
        });
    }

    /** Confirm a finished installation: the initial setup is complete once the job succeeded. */
    function finishAfterInstall() {
      if (busy) {
        dismiss();
        return;
      }
      setBusy(true);
      post(ROUTE_ONBOARDING, { completed: true })
        .then(function (data) {
          if (data && data.state) adopt(data.state);
        })
        .catch(function () {
          // The confirmation is best-effort; the install itself already succeeded.
        })
        .then(function () {
          if (mounted.current) setBusy(false);
          dismiss();
        });
    }

    function cancelInstall() {
      if (busy) return;
      setBusy(true);
      post(ROUTE_CANCEL, {})
        .then(function (data) {
          if (data && data.state) adopt(data.state);
        })
        .catch(function (error) {
          setLocalError(error && error.message ? error.message : String(error));
        })
        .then(function () {
          if (mounted.current) setBusy(false);
        });
    }

    React.useEffect(function () {
      mounted.current = true;
      refresh();
      void checkLatest();
      // SSE stays connected while the dialog is closed: missingSeq is what re-opens it. The
      // periodic poll is a fallback while the dialog is open or SSE is unavailable. A hidden tab
      // drops both, and a working SSE connection needs no background polling.
      connectEvents();
      function onVisibility() {
        if (typeof document === 'undefined' || typeof document.visibilityState !== 'string') return;
        if (document.visibilityState === 'hidden') {
          stopPolling();
          if (source.current !== null) {
            try {
              source.current.close();
            } catch (error) {
              // Already closed.
            }
            source.current = null;
          }
          return;
        }
        refresh();
        connectEvents();
        if (openRef.current === true || source.current === null) startPolling();
      }
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', onVisibility);
      }
      return function () {
        mounted.current = false;
        stopPolling();
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', onVisibility);
        }
        if (source.current !== null) {
          try {
            source.current.close();
          } catch (error) {
            // Already closed.
          }
          source.current = null;
        }
      };
    }, []);

    // A closed dialog must still receive runtime faults on browsers without EventSource.
    React.useEffect(function () {
      var hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      if ((open === true || source.current === null) && !hidden) startPolling();
      else stopPolling();
    }, [open]);

    React.useEffect(function () {
      if (!open) return undefined;
      restoreFocus.current = document.activeElement;
      var timer = setTimeout(function () {
        if (primaryRef.current !== null && typeof primaryRef.current.focus === 'function') primaryRef.current.focus();
      }, 0);
      function onKeyDown(event) {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        if (dismissRef.current) dismissRef.current();
      }
      document.addEventListener('keydown', onKeyDown, true);
      return function () {
        clearTimeout(timer);
        document.removeEventListener('keydown', onKeyDown, true);
        var previous = restoreFocus.current;
        restoreFocus.current = null;
        if (previous !== null && typeof previous.focus === 'function') {
          try {
            previous.focus();
          } catch (error) {
            // The element may have unmounted.
          }
        }
      };
    }, [open]);

    var runtimeDismissed = React.useState(null);
    if (host === null) return null;
    var health = host.runtimeHealth;
    if (!open) {
      if (health && health.issueId !== runtimeDismissed[0]) {
        var warning = runtimeWarning(health, t, true, function () { runtimeDismissed[1](health.issueId); });
        if (warning) return React.createElement(React.Fragment, null,
          React.createElement('style', { dangerouslySetInnerHTML: { __html: CSS } }), warning);
      }
      return null;
    }

    var phase = typeof host.phase === 'string' ? host.phase : 'idle';
    var working = busyPhase(phase);
    var accepted = phase === 'done';
    var failed = phase === 'error';
    var cancelled = phase === 'cancelled';
    var percent = typeof host.percent === 'number' ? host.percent : null;
    var total = typeof host.total === 'number' && host.total > 0 ? host.total : null;
    var received = typeof host.received === 'number' ? host.received : 0;
    var releasesUrl = typeof host.releasesUrl === 'string' ? host.releasesUrl : 'https://github.com/PowerShell/PowerShell/releases/latest';
    var latestInfo = host.latest !== null && typeof host.latest === 'object' ? host.latest : {};
    // Manual downloads default to the installer the release actually publishes: the MSI normally,
    // an MSIX app package or bundle when the release has no MSI (7.7.0). The portable ZIP stays
    // available as a second link. Until the latest-release check returns, the release page is the
    // safe fallback.
    var manualInstallerUrl = (typeof latestInfo.installerUrl === 'string' && latestInfo.installerUrl)
      ? latestInfo.installerUrl
      : (typeof latestInfo.msiUrl === 'string' && latestInfo.msiUrl ? latestInfo.msiUrl : releasesUrl);
    var manualZipUrl = typeof latestInfo.zipUrl === 'string' && latestInfo.zipUrl
      ? latestInfo.zipUrl
      : releasesUrl;
    function manualInstallerLabel(upgrade) {
      var kind = typeof latestInfo.installerKind === 'string' ? latestInfo.installerKind : null;
      if (kind === 'msixbundle') return t(upgrade ? 'manualUpgradeMsixBundle' : 'manualMsixBundle');
      if (kind === 'msix') return t(upgrade ? 'manualUpgradeMsix' : 'manualMsix');
      if (kind === 'zip') return t(upgrade ? 'manualUpgradeZip' : 'manualZip');
      return t(upgrade ? 'manualUpgradeMsi' : 'manualMsi');
    }
    function manualLinkRow(key, installerLabel) {
      return React.createElement(
        'p',
        { key: key, className: 'pwsh7_hint' },
        React.createElement('a', {
          className: 'pwsh7_link',
          href: manualInstallerUrl,
          target: '_blank',
          rel: 'noopener noreferrer'
        }, installerLabel),
        ' · ',
        React.createElement('a', {
          className: 'pwsh7_link',
          href: manualZipUrl,
          target: '_blank',
          rel: 'noopener noreferrer'
        }, t('manualZip'))
      );
    }
    function manualLinks(key) {
      return manualLinkRow(key, manualInstallerLabel(false));
    }
    function manualUpgradeLinks(key) {
      return manualLinkRow(key, manualInstallerLabel(true));
    }

    // Status body ------------------------------------------------------------
    var body = [];
    if (localError !== null) {
      body.push(React.createElement('p', { key: 'offline', className: 'pwsh7_hint' }, t('offline')));
      body.push(React.createElement('pre', { key: 'offline-error', className: 'pwsh7_error' }, localError));
    }

    if (working) {
      body.push(React.createElement('p', { key: 'working', className: 'pwsh7_text', 'aria-live': 'polite' }, t(phase)));
      body.push(React.createElement(
        'div',
        {
          key: 'progress',
          className: 'pwsh7_progress',
          role: 'progressbar',
          'aria-label': t(phase),
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': percent === null ? undefined : percent,
          'data-indeterminate': percent === null || phase === 'installing' || phase === 'cancelling' ? 'true' : undefined
        },
        React.createElement('span', {
          key: 'bar',
          className: 'pwsh7_bar',
          style: percent === null || phase === 'installing' || phase === 'cancelling' ? undefined : { width: percent + '%' }
        })
      ));
      if (phase !== 'installing' && phase !== 'cancelling' && phase !== 'verifying') {
        var progressText = total === null
          ? (received > 0 ? interpolate(t('progressUnknown'), { received: formatBytes(received) }) : t('preparing'))
          : interpolate(t('progress'), {
            received: formatBytes(received),
            total: formatBytes(total),
            percent: String(percent === null ? 0 : percent)
          });
        body.push(React.createElement(
          'div',
          { key: 'meta', className: 'pwsh7_meta' },
          React.createElement('span', { key: 'text' }, progressText),
          React.createElement('span', { key: 'root' }, formatBytes(received))
        ));
      }
      if (typeof host.installRoot === 'string') {
        body.push(React.createElement('p', { key: 'path', className: 'pwsh7_hint' }, host.installRoot));
      }
    } else if (accepted) {
      body.push(React.createElement(
        'div',
        { key: 'done', className: 'pwsh7_state' },
        React.createElement(
          'span',
          { className: 'pwsh7_stateIcon', 'data-tone': 'success', 'aria-hidden': 'true' },
          React.createElement('svg', { viewBox: '0 0 16 16', width: 12, height: 12, focusable: 'false' },
            React.createElement('path', {
              d: 'M3 8.5 6.2 11.7 13 4.9',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 2,
              strokeLinecap: 'round',
              strokeLinejoin: 'round'
            }))
        ),
        React.createElement(
          'div',
          { style: { minWidth: 0 } },
          React.createElement('p', { className: 'pwsh7_stateTitle' }, t('installed')),
          React.createElement('p', { className: 'pwsh7_stateBody' },
            host.version && host.path
              ? interpolate(t('installedBody'), { version: host.version, path: host.path })
              : interpolate(t('installedNoVersion'), { path: host.path || host.installRoot || '' }))
        )
      ));
      // The installer result can explain what the summary line cannot: a release without an MSI
      // installs the per-user app package, and older machine-wide copies may still win on PATH.
      var doneResult = host.result !== null && typeof host.result === 'object' ? host.result : null;
      if (doneResult !== null) {
        if (typeof doneResult.message === 'string' && doneResult.message.length > 0) {
          body.push(React.createElement('p', { key: 'result-message', className: 'pwsh7_hint' }, doneResult.message));
        }
        var resultWarnings = Array.isArray(doneResult.warnings)
          ? doneResult.warnings.filter(function (entry) { return typeof entry === 'string' && entry.length > 0; })
          : [];
        for (var warnIndex = 0; warnIndex < resultWarnings.length; warnIndex += 1) {
          body.push(React.createElement(
            'p',
            { key: 'result-warning-' + warnIndex, className: 'pwsh7_hint' },
            '⚠ ' + resultWarnings[warnIndex]
          ));
        }
      }
    } else if (host.found === true && !failed && !cancelled) {
      // Compact confirmation: version, executable, scope and source — the facts the user asked to
      // see — plus the latest-release row when an update exists.
      var detectedSource = host.source === 'env' ? t('sourceEnv')
        : host.source === 'config' ? t('sourceConfig')
          : host.source === 'pwsh5' ? t('sourcePwsh5') : t('sourceDetected');
      var installInfo = host.install !== null && typeof host.install === 'object' ? host.install : {};
      var detectedScope = installInfo.scope === 'system' ? t('scopeSystem') : t('scopeUser');
      var detectedPath = typeof host.path === 'string' && host.path.length > 0
        ? host.path
        : (typeof host.installRoot === 'string' ? host.installRoot : '');
      var currentVersion = typeof latestInfo.current === 'string'
        ? latestInfo.current
        : (typeof host.version === 'string' ? host.version : '');
      var infoRow = function (key, label, value) {
        return React.createElement(
          'div',
          { key: 'info-' + key, className: 'pwsh7_infoRow' },
          React.createElement('span', { className: 'pwsh7_infoLabel' }, label),
          React.createElement('span', { className: 'pwsh7_infoValue' }, value)
        );
      };
      body.push(React.createElement(
        'p',
        { key: 'ready', className: 'pwsh7_text' },
        host.route === 'pwsh5' ? t('detectedTitlePwsh5') : t('detectedTitle')
      ));
      body.push(React.createElement(
        'div',
        { key: 'info', className: 'pwsh7_info' },
        infoRow('version', t('infoVersion'), currentVersion === '' ? t('unknown') : currentVersion),
        infoRow('location', t('infoLocation'), detectedPath),
        infoRow('scope', t('infoScope'), detectedScope),
        infoRow('source', t('infoSource'), detectedSource)
      ));
      var updateAvailable = latestInfo.updateAvailable === true
        && typeof latestInfo.version === 'string' && latestInfo.version !== '';
      if (updateAvailable) {
        body.push(React.createElement(
          'p',
          { key: 'latest', className: 'pwsh7_hint' },
          interpolate(t('latestLine'), { latest: latestInfo.version, current: currentVersion })
        ));
        body.push(manualUpgradeLinks('manual-upgrade'));
      } else if (latestInfo.error) {
        body.push(React.createElement(
          'p',
          { key: 'latest-error', className: 'pwsh7_hint' },
          interpolate(t('latestError'), { error: latestInfo.error })
        ));
      }
      if (installInfo.scope !== 'system') {
        body.push(React.createElement('p', { key: 'system-hint', className: 'pwsh7_hint' }, t('systemRemovalHint')));
      }
      if (Array.isArray(host.legacySystemPaths) && host.legacySystemPaths.length > 0) {
        body.push(React.createElement('p', { key: 'legacy-hint', className: 'pwsh7_hint' }, t('legacySystemHint')));
      }
    } else if (failed) {
      body.push(React.createElement(
        'div',
        { key: 'failed', className: 'pwsh7_state' },
        React.createElement(
          'span',
          { className: 'pwsh7_stateIcon', 'data-tone': 'error', 'aria-hidden': 'true' },
          React.createElement('svg', { viewBox: '0 0 16 16', width: 12, height: 12, focusable: 'false' },
            React.createElement('path', {
              d: 'M8 2.2 1.6 13.4h12.8L8 2.2Zm0 3.2v3.4m0 2.1v.2',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.5,
              strokeLinecap: 'round',
              strokeLinejoin: 'round'
            }))
        ),
        React.createElement(
          'div',
          { style: { minWidth: 0 } },
          React.createElement('p', { className: 'pwsh7_stateTitle' }, t('failed')),
          React.createElement('p', { className: 'pwsh7_stateBody' }, host.error || t('failed'))
        )
      ));
      body.push(React.createElement('p', { key: 'retry-hint', className: 'pwsh7_hint' },
        interpolate(t('retryHint'), { url: manualInstallerUrl })));
      body.push(manualLinks('manual'));
    } else {
      if (cancelled) {
        body.push(React.createElement('p', { key: 'cancelled', className: 'pwsh7_text' }, t('cancelled')));
        body.push(React.createElement('p', { key: 'cancelled-body', className: 'pwsh7_hint' },
          interpolate(t('cancelledBody'), { url: manualInstallerUrl })));
        body.push(manualLinks('manual-cancelled'));
      } else {
        body.push(React.createElement('p', { key: 'body', className: 'pwsh7_text' },
          interpolate(t('body'), { path: (host.installRoots && host.installRoots[scope]) || host.installRoot || '' })));
        body.push(React.createElement('p', { key: 'hint', className: 'pwsh7_hint' }, t('hint')));
        body.push(manualLinks('manual'));
      }
    }

    if (!working && !accepted && !failed && !cancelled) {
      if (!host.found) {
        body.push(React.createElement('label', { key: 'scope', className: 'pwsh7_text' },
          t('scopeLabel'),
          React.createElement('select', {
            value: scope, disabled: busy,
            onChange: function (event) { setScope(event.target.value); }
          },
            React.createElement('option', { value: 'system' }, t('systemScope')),
            React.createElement('option', { value: 'user' }, t('userScope')))));
      }
      if (host.dialect !== null && typeof host.dialect === 'object') {
        var sizes = host.dialect.sizes !== null && typeof host.dialect.sizes === 'object' ? host.dialect.sizes : {};
        var dialogSize = function (value) { return typeof value === 'number' ? String(value) : '?'; };
        body.push(React.createElement(
          'div',
          { key: 'dialect', className: 'pwsh7_dialect' },
          React.createElement('p', { key: 'label', className: 'pwsh7_text' }, t('sectionDialect')),
          React.createElement(
            'label',
            { key: 'dialect-common', className: 'pwsh7_toggle' },
            React.createElement('input', {
              type: 'checkbox',
              checked: dialectCommon,
              disabled: busy,
              onChange: function (event) {
                var next = event !== null && event.target !== null && event.target.checked === true;
                dialectTouched.current = true;
                setDialectCommon(next);
                if (!next) setDialectForce(false);
              }
            }),
            React.createElement(
              'span',
              { className: 'pwsh7_toggleBody' },
              React.createElement('span', { className: 'pwsh7_toggleTitle' }, t('dialectCommon')),
              React.createElement('span', { className: 'pwsh7_toggleHint' }, interpolate(t('dialectCommonHint'), {
                tokens: dialogSize(sizes.commonTokens), chars: dialogSize(sizes.commonChars)
              }))
            )
          ),
          React.createElement(
            'label',
            { key: 'dialect-force', className: 'pwsh7_toggle' },
            React.createElement('input', {
              type: 'checkbox',
              checked: dialectForce,
              disabled: busy || !dialectCommon,
              onChange: function (event) {
                var next = event !== null && event.target !== null && event.target.checked === true;
                dialectTouched.current = true;
                setDialectForce(next);
                if (next) setDialectCommon(true);
              }
            }),
            React.createElement(
              'span',
              { className: 'pwsh7_toggleBody' },
              React.createElement('span', { className: 'pwsh7_toggleTitle' }, t('dialectForce')),
              React.createElement('span', { className: 'pwsh7_toggleHint' }, interpolate(t('dialectForceHint'), {
                tokens: dialogSize(sizes.forcedTokens), chars: dialogSize(sizes.forcedChars)
              }))
            )
          ),
          React.createElement('p', { key: 'measured', className: 'pwsh7_hint' }, t('dialectMeasured'))
        ));
      }
    }

    // Footer -----------------------------------------------------------------
    var footer = [];
    if (working) {
      footer.push(React.createElement(
        'button',
        {
          key: 'cancel',
          type: 'button',
          className: 'pwsh7_button pwsh7_outline',
          disabled: phase === 'cancelling' || busy,
          onClick: cancelInstall
        },
        t('cancel')
      ));
      footer.push(React.createElement(
        'button',
        {
          key: 'working-primary',
          type: 'button',
          className: 'pwsh7_button pwsh7_primary',
          disabled: true
        },
        t(phase)
      ));
    } else if (accepted) {
      footer.push(React.createElement(
        'button',
        {
          key: 'done',
          type: 'button',
          ref: primaryRef,
          className: 'pwsh7_button pwsh7_primary',
          onClick: finishAfterInstall
        },
        t('done')
      ));
    } else if (host.found === true && !failed && !cancelled) {
      var footerInfo = host.install !== null && typeof host.install === 'object' ? host.install : {};
      var footerLatest = host.latest !== null && typeof host.latest === 'object' ? host.latest : {};
      var canUpdate = footerLatest.updateAvailable === true;
      var userCopy = footerInfo.scope !== 'system';
      footer.push(React.createElement(
        'button',
        {
          key: 'later',
          type: 'button',
          className: 'pwsh7_button pwsh7_ghost',
          onClick: dismiss
        },
        t('later')
      ));
      if (userCopy) {
        footer.push(React.createElement(
          'button',
          {
            key: 'system',
            type: 'button',
            className: 'pwsh7_button pwsh7_outline',
            disabled: busy,
            onClick: function () { startSystemInstall(true); }
          },
          canUpdate
            ? t(installsAppPackage() ? 'updateToSystemMsix' : 'updateSystem')
            : t(installsAppPackage() ? 'installSystemMsix' : 'installSystem')
        ));
      }
      if (canUpdate) {
        footer.push(React.createElement(
          'button',
          {
            key: 'update',
            type: 'button',
            ref: primaryRef,
            className: 'pwsh7_button pwsh7_primary',
            disabled: busy,
            onClick: userCopy
              ? startUserUpdate
              : function () { startSystemInstall(false); }
          },
          userCopy ? t('updateUser') : t(installsAppPackage() ? 'updateToSystemMsix' : 'updateSystem')
        ));
      }
      footer.push(React.createElement(
        'button',
        {
          key: 'continue',
          type: 'button',
          ref: canUpdate ? undefined : primaryRef,
          className: canUpdate ? 'pwsh7_button pwsh7_outline' : 'pwsh7_button pwsh7_primary',
          disabled: busy,
          onClick: applyOnboarding
        },
        t('done')
      ));
    } else {
      footer.push(React.createElement(
        'button',
        {
          key: 'later',
          type: 'button',
          className: 'pwsh7_button pwsh7_ghost',
          onClick: dismiss
        },
        failed || cancelled ? t('close') : t('later')
      ));
      footer.push(React.createElement(
        'button',
        {
          key: 'install',
          type: 'button',
          ref: primaryRef,
          className: 'pwsh7_button pwsh7_primary',
          disabled: busy,
          onClick: startInstall
        },
        failed || cancelled ? t('retry') : (busy ? t('preparing') : t('download'))
      ));
    }

    return React.createElement(
      React.Fragment,
      null,
      React.createElement('style', { key: 'style', dangerouslySetInnerHTML: { __html: CSS } }),
      React.createElement(
        'div',
        {
          key: 'root',
          className: 'pwsh7_root'
        },
        React.createElement('div', {
          key: 'mask',
          className: 'pwsh7_mask',
          'aria-hidden': 'true',
          onMouseDown: dismiss
        }),
        React.createElement(
          'div',
          {
            key: 'dialog',
            className: 'pwsh7_dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'pwsh7-dialog-title'
          },
          React.createElement(
            'div',
            { key: 'header', className: 'pwsh7_header' },
            React.createElement(
              'h2',
              { key: 'title', id: 'pwsh7-dialog-title', className: 'pwsh7_title' },
              host.found === true ? t('titleReady') : t('title')
            ),
            React.createElement(
              'button',
              {
                key: 'close',
                type: 'button',
                className: 'pwsh7_close',
                'aria-label': t('close'),
                title: t('close'),
                onClick: dismiss
              },
              '\u00d7'
            )
          ),
          React.createElement(
            'p',
            { key: 'lead', className: 'pwsh7_description' },
            host.found === true ? t('leadReady') : t('lead')
          ),
          runtimeWarning(health, t, false),
          React.createElement('div', { key: 'body', className: 'pwsh7_body' }, body),
          React.createElement('div', { key: 'footer', className: 'pwsh7_footer' }, footer)
        )
      )
    );
  }

  //#region settings page -----------------------------------------------------

  /**
   * The plugin's Settings page, registered into the `settings.section` slot (id `pwsh7`, order 80).
   *
   * The host gives a section the content area only — no card wrapper — so this component draws its
   * own header, cards and scrolling region, like every other third-party settings section. It reads
   * the SAME live snapshot the setup dialog uses (`/pwsh7/state`, `/pwsh7/events` with the 3 s poll
   * as the fallback), so an install, a relocation or a removal that is running in the host is
   * visible here while it happens, and every action adopts the state the server returns.
   *
   * Only `react` is available to this bundle: everything below is `React.createElement` plus the
   * classic-script style of the rest of this file. Copy lives in the `pwsh7` dictionaries.
   *
   * @param {object} props owner props; `t` is bound by the `settings.section` inject.
   * @returns {object} the page tree.
   */
  function Pwsh7Settings(props) {
    var t = typeof props.t === 'function' ? props.t : fallbackTranslate;

    var hostState = React.useState(null);
    var host = readState(hostState[0]);
    var setHost = hostState[1];

    /**
     * True when the latest release publishes no MSI. The "system" actions then install the official
     * MSIX app package, which Windows registers per user (no UAC), so the copy must not promise a
     * system-wide installation.
     */
    function installsAppPackage() {
      var latestInfo = host.latest !== null && typeof host.latest === 'object' ? host.latest : {};
      return latestInfo.installerKind === 'msix' || latestInfo.installerKind === 'msixbundle';
    }

    /** `{message, hint, requiresElevation, warnings}` for the last failed request. */
    var errorState = React.useState(null);
    var actionError = errorState[0];
    var setActionError = errorState[1];

    /** Which local request is in flight: route | install | relocate | uninstall | selfcheck. */
    var busyState = React.useState(null);
    var busyAction = busyState[0];
    var setBusyAction = busyState[1];

    /** Which inline confirmation is open: relocate | uninstall | null. */
    var confirmState = React.useState(null);
    var confirming = confirmState[0];
    var setConfirming = confirmState[1];

    /** The upgrade chooser is open. */
    var updateState = React.useState(false);
    var updating = updateState[0];
    var setUpdating = updateState[1];

    /** The last `/pwsh7/selfcheck` response, or null before the first run. */
    var checkState = React.useState(null);
    var selfcheck = checkState[0];
    var setSelfcheck = checkState[1];

    /** `{text, warnings}` for the last successful action. */
    var noticeState = React.useState(null);
    var notice = noticeState[0];
    var setNotice = noticeState[1];

    /** `/pwsh7/installations` payload (`{ok, installations, selected, active, error}`), or null. */
    var pickerState = React.useState(null);
    var picker = pickerState[0];
    var setPicker = pickerState[1];
    var pickerSerial = React.useRef(0);
    /** Active/selected path pair whose picker list is already loaded. */
    var pickerKey = React.useRef(null);

    var mounted = React.useRef(true);
    var serial = React.useRef(0);
    var pollTimer = React.useRef(null);
    var source = React.useRef(null);
    var hadState = React.useRef(false);
    /** Signature of the `state.relocate` outcome already turned into a notice. */
    var relocateSeen = React.useRef(null);

    /** Adopt one host snapshot; the serial guard drops a stale poll response. */
    function adopt(next) {
      if (!mounted.current) return;
      if (next === null || typeof next !== 'object') return;
      serial.current += 1;
      // A "could not reach the host" message belongs to the loading surface only; the first real
      // snapshot retires it. Later action failures keep their own message.
      var firstState = hadState.current !== true;
      hadState.current = true;
      if (firstState) setActionError(null);
      // A finished relocation reports through state, not through the 202 that started it: show the
      // system executable, the removed user copies and any warnings once the job settles.
      var signature = relocateSignature(next.relocate);
      if (signature !== null && signature !== relocateSeen.current) {
        var relocationNotice = relocateNoticeFor(t, next.relocate);
        if (relocationNotice !== null) {
          relocateSeen.current = signature;
          setNotice(relocationNotice);
        }
      }
      // The active/selected executable changed (install finished, selection changed, path vanished):
      // reload the picker so its options and marks stay correct.
      var selectionInfo = next.selection !== null && typeof next.selection === 'object' ? next.selection : {};
      var nextPickerKey = (typeof selectionInfo.path === 'string' ? selectionInfo.path : '')
        + '|' + (next.found === true && typeof next.path === 'string' ? next.path : '');
      if (nextPickerKey !== pickerKey.current) {
        pickerKey.current = nextPickerKey;
        loadInstallations();
      }
      setHost(next);
    }

    function refresh() {
      var ticket = (serial.current += 1);
      onlineFetch(ROUTE_STATE, { cache: 'no-store', credentials: 'omit' })
        .then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        })
        .then(function (next) {
          if (ticket === serial.current) adopt(next);
        })
        .catch(function () {
          if (!mounted.current || hadState.current) return;
          setActionError({
            message: t('loadFailed'),
            hint: null,
            requiresElevation: false,
            warnings: []
          });
        });
    }

    function stopPolling() {
      if (pollTimer.current !== null) {
        clearInterval(pollTimer.current);
        pollTimer.current = null;
      }
    }

    function startPolling() {
      if (pollTimer.current !== null) return;
      pollTimer.current = setInterval(refresh, POLL_MS);
    }

    function connectEvents() {
      if (source.current !== null) return;
      if (typeof EventSource !== 'function') {
        startPolling();
        return;
      }
      try {
        source.current = new EventSource(ROUTE_EVENTS);
      } catch (error) {
        startPolling();
        return;
      }
      source.current.addEventListener('state', function (event) {
        try {
          adopt(JSON.parse(event.data));
        } catch (error) {
          // A malformed frame is not worth a broken page; polling still covers the state.
        }
      });
      source.current.onerror = function () {
        // EventSource reconnects on its own; the always-on poll keeps progress moving if not.
        startPolling();
      };
    }

    /** POST JSON and reject with the server's `error`/`hint` attached, so 412 can be rendered. */
    function postJson(url, body) {
      return onlineFetch(url, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {})
      }).then(function (response) {
        return response.json().then(function (data) {
          var payload = data !== null && typeof data === 'object' ? data : {};
          if (!response.ok || payload.ok === false) {
            var failure = new Error(textOrNull(payload.error) || ('HTTP ' + response.status));
            failure.status = response.status;
            failure.payload = payload;
            throw failure;
          }
          return payload;
        }, function () {
          // A non-JSON body (proxy page, host gone): the status is still worth showing.
          throw new Error('HTTP ' + response.status);
        });
      });
    }

    /**
     * Run one action with the page-wide busy guard, then clear it. Every rejection becomes the
     * inline error block; an HTTP 412 (elevation required) is marked so the hint is rendered.
     */
    function runAction(label, work) {
      if (busyAction !== null || (host !== null && host.busy)) return;
      setBusyAction(label);
      setActionError(null);
      setNotice(null);
      setConfirming(null);
      // A new action supersedes the previous relocation report: mark the outcome currently in the
      // snapshot as seen, so only a NEWER relocation can raise a notice again.
      if (host !== null && host.raw !== null && typeof host.raw === 'object') {
        relocateSeen.current = relocateSignature(host.raw.relocate);
      }
      Promise.resolve()
        .then(work)
        .catch(function (error) {
          if (!mounted.current) return;
          var failure = error !== null && typeof error === 'object' ? error : {};
          var payload = failure.payload !== null && typeof failure.payload === 'object' ? failure.payload : {};
          setActionError({
            message: textOrNull(failure.message) || t('actionFailed'),
            hint: textOrNull(payload.hint),
            requiresElevation: payload.requiresElevation === true || failure.status === 412,
            warnings: Array.isArray(payload.warnings)
              ? payload.warnings.filter(function (entry) { return typeof entry === 'string'; })
              : []
          });
        })
        .then(function () {
          if (mounted.current) setBusyAction(null);
        });
    }

    function swapRoute(mode) {
      if (host === null || host.route === mode) return;
      runAction('route', function () {
        return postJson(ROUTE_ROUTE, { mode: mode }).then(function (data) {
          if (data.state) adopt(data.state);
          else refresh();
          if (mounted.current) {
            setNotice({
              text: interpolate(t('routeSaved'), { mode: t(mode === 'system' ? 'routeSystem' : 'routePlugin') }),
              warnings: []
            });
          }
        });
      });
    }

    function setDialectLevel(nextCommon, nextForce) {
      if (host === null) return;
      var common = nextCommon === true;
      var force = common && nextForce === true;
      if (host.dialect.common === common && host.dialect.force === force) return;
      runAction('dialect', function () {
        return postJson(ROUTE_DIALECT, { common: common, force: force }).then(function (data) {
          if (data.state) adopt(data.state);
          else refresh();
          if (mounted.current) setNotice({ text: t('dialectSaved'), warnings: [] });
        });
      });
    }

    function setDeletionGuard(enabled) {
      if (host === null) return;
      var next = enabled === true;
      if (next === host.deletionGuard) return;
      if (!next) {
        // Two consecutive warnings before the protection is removed; either cancel keeps it on.
        if (!window.confirm(t('deletionOff1'))) { refresh(); return; }
        if (!window.confirm(t('deletionOff2'))) { refresh(); return; }
      }
      runAction('deletion-guard', function () {
        return postJson(ROUTE_DELETION_GUARD, { enabled: next }).then(function (data) {
          if (data.state) adopt(data.state);
          else refresh();
          if (mounted.current) {
            setNotice({ text: t(next ? 'deletionOnSaved' : 'deletionOffSaved'), warnings: [] });
          }
        });
      });
    }

    function startInstall() {
      runAction('install', function () {
        return postJson(ROUTE_INSTALL, { method: 'auto', scope: 'user' }).then(function (data) {
          if (data.state) adopt(data.state);
          else refresh();
        });
      });
    }

    function startRelocate() {
      runAction('relocate', function () {
        return postJson(ROUTE_RELOCATE, { removeUser: true, method: 'auto' }).then(function (data) {
          if (data.state) adopt(data.state);
          else refresh();
          if (mounted.current) setNotice({ text: t(installsAppPackage() ? 'relocateStartedMsix' : 'relocateStarted'), warnings: [] });
        });
      });
    }

    /** "Update" in place: keep the current (user) installation and its PATH entry. */
    function startUserUpdate() {
      setUpdating(false);
      startInstall();
    }

    /**
     * "Update" as a system-level install: same relocate path as the migration action, so the user
     * copy and its PATH entry are removed once the system copy is in place.
     */
    function startSystemUpdate() {
      setUpdating(false);
      runAction('relocate', function () {
        return postJson(ROUTE_RELOCATE, { removeUser: true, method: 'auto' }).then(function (data) {
          if (data.state) adopt(data.state);
          else refresh();
          if (mounted.current) setNotice({ text: t(installsAppPackage() ? 'relocateStartedMsix' : 'relocateStarted'), warnings: [] });
        });
      });
    }

    function startUninstall() {
      runAction('uninstall', function () {
        return postJson(ROUTE_UNINSTALL, { confirm: true, scope: 'user' }).then(function (data) {
          if (data.state) adopt(data.state);
          else refresh();
          var warnings = Array.isArray(data.warnings)
            ? data.warnings.filter(function (entry) { return typeof entry === 'string'; })
            : [];
          if (mounted.current) setNotice({ text: t('uninstallDone'), warnings: warnings });
        });
      });
    }

    function runSelfcheck() {
      runAction('selfcheck', function () {
        return postJson(ROUTE_SELFCHECK, {}).then(function (data) {
          if (mounted.current) setSelfcheck(data);
        });
      });
    }

    React.useEffect(function () {
      mounted.current = true;
      refresh();
      loadInstallations();
      void postJson(ROUTE_LATEST, {})
        .then(function (data) {
          if (data && data.state) adopt(data.state);
        })
        .catch(function () {
          // An offline update check must not disturb the page.
        });
      function visible() {
        return typeof document === 'undefined' || document.visibilityState !== 'hidden';
      }
      function onVisibility() {
        if (!visible()) {
          stopPolling();
          if (source.current !== null) {
            try {
              source.current.close();
            } catch (error) {
              // Already closed.
            }
            source.current = null;
          }
          return;
        }
        refresh();
        connectEvents();
        startPolling();
      }
      if (visible()) {
        startPolling();
        connectEvents();
      }
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', onVisibility);
      }
      return function () {
        mounted.current = false;
        stopPolling();
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', onVisibility);
        }
        if (source.current !== null) {
          try {
            source.current.close();
          } catch (error) {
            // Already closed.
          }
          source.current = null;
        }
      };
    }, []);

    /** One label/value row; `mono` marks paths and configuration values. */
    function row(key, label, value, mono) {
      return React.createElement(
        'div',
        { key: key, className: 'pwsh7_row' },
        React.createElement('span', { key: 'label', className: 'pwsh7_rowLabel' }, label),
        React.createElement('span', {
          key: 'value',
          className: 'pwsh7_rowValue',
          'data-mono': mono === true ? 'true' : undefined
        }, value)
      );
    }

    /** One boolean flag chip, with an explicit yes/no so absence never reads as "off". */
    function flag(key, label, on) {
      return React.createElement(
        'span',
        { key: key, className: 'pwsh7_flag', 'data-on': on ? 'true' : 'false' },
        React.createElement('span', { key: 'dot', className: 'pwsh7_flagDot', 'aria-hidden': 'true' }),
        label + ': ' + (on ? t('yes') : t('no'))
      );
    }

    /**
     * Load the installation picker's options. They live on their own route because probing every
     * executable is too expensive for the frequently polled state snapshot; a serial guard drops a
     * stale reply that would race a newer one.
     */
    function loadInstallations() {
      var ticket = (pickerSerial.current += 1);
      onlineFetch(ROUTE_INSTALLATIONS, { cache: 'no-store', credentials: 'omit' })
        .then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        })
        .then(function (data) {
          if (mounted.current && ticket === pickerSerial.current) setPicker(data);
        })
        .catch(function (error) {
          if (!mounted.current || ticket !== pickerSerial.current) return;
          setPicker({
            ok: false,
            installations: [],
            error: textOrNull(error && error.message) || 'HTTP error'
          });
        });
    }

    /** Persist the installation picked in the dropdown (`null` = automatic order). */
    function chooseInstallation(pathValue) {
      if (host === null) return;
      var target = typeof pathValue === 'string' && pathValue.length > 0 ? pathValue : null;
      runAction('installation', function () {
        return postJson(ROUTE_INSTALLATION, { path: target }).then(function (data) {
          if (data.state) adopt(data.state);
          else refresh();
          loadInstallations();
          if (mounted.current) {
            setNotice({ text: t(target === null ? 'pickerAutomaticSaved' : 'pickerSaved'), warnings: [] });
          }
        });
      });
    }

    /**
     * The installation picker: one `<select>` over the probed installations plus the automatic
     * order. `host.selection.path` preselects before the list finishes loading, and a stale pick
     * is called out instead of silently running something else.
     */
    function pickerControl() {
      var selectedPath = host.selection !== null && host.selection.path !== null ? host.selection.path : '';
      var list = picker !== null && Array.isArray(picker.installations) ? picker.installations : [];
      var options = [React.createElement('option', { key: 'automatic', value: '' }, t('pickerAutomatic'))];
      for (var index = 0; index < list.length; index += 1) {
        var entry = list[index];
        var versionText = entry.version === null || entry.version === undefined
          ? t('pickerUnverified')
          : 'v' + entry.version;
        var optionLabel = versionText
          + ' · ' + scopeLabel(entry.scope)
          + ' · ' + methodLabel(entry.method)
          + (entry.active === true ? ' · ' + t('pickerActive') : '');
        options.push(React.createElement(
          'option',
          { key: 'entry-' + index, value: entry.path, title: entry.path },
          optionLabel + ' — ' + entry.path
        ));
      }
      var disabled = busy || host.route === 'pwsh5';
      var hint = host.route === 'pwsh5'
        ? t('pickerPwsh5Hint')
        : (host.route === 'system' ? t('pickerSystemHint') : t('pickerHint'));
      return React.createElement(
        'div',
        { key: 'picker-control', className: 'pwsh7_picker' },
        React.createElement('select', {
          key: 'select',
          className: 'pwsh7_pickerSelect',
          value: selectedPath,
          'aria-label': t('pickerLabel'),
          disabled: disabled,
          onChange: function (event) {
            chooseInstallation(event !== null && event.target !== null ? event.target.value : '');
          }
        }, options),
        React.createElement('p', { key: 'hint', className: 'pwsh7_hint' }, hint),
        picker === null
          ? React.createElement('p', { key: 'loading', className: 'pwsh7_hint' }, t('pickerLoading'))
          : (picker.ok === false
            ? React.createElement('p', { key: 'error', className: 'pwsh7_hint' }, picker.error)
            : (list.length === 0
              ? React.createElement('p', { key: 'empty', className: 'pwsh7_hint' }, t('pickerEmpty'))
              : null)),
        host.selection !== null && host.selection.path !== null && host.selection.found !== true
          ? React.createElement('p', { key: 'missing', className: 'pwsh7_hint' }, interpolate(t('pickerMissing'), { path: host.selection.path }))
          : null,
        busyAction === 'installation'
          ? React.createElement('p', { key: 'saving', className: 'pwsh7_hint' }, t('pickerSaving'))
          : null
      );
    }

    function scopeLabel(scope) {
      if (scope === 'user') return t('scopeUser');
      if (scope === 'system') return t('scopeSystem');
      return t('unknown');
    }

    function methodLabel(method) {
      if (method === 'portable') return t('methodPortable');
      if (method === 'msi') return t('methodMsi');
      if (method === 'msix') return t('methodMsix');
      if (method === 'legacy-portable') return t('methodLegacyPortable');
      if (method === 'store') return t('methodStore');
      if (method === 'chocolatey') return t('methodChocolatey');
      if (method === 'scoop') return t('methodScoop');
      if (method === 'winget') return t('methodWinget');
      if (method === 'auto') return t('methodAuto');
      if (method === 'existing') return t('methodExisting');
      return method === null ? t('unknown') : method;
    }

    /** The inline failure block: server message, an elevation hint for 412, warnings for uninstall. */
    function errorBlock(key, failure) {
      var children = [];
      if (failure.requiresElevation) {
        children.push(React.createElement('p', { key: 'elevation', className: 'pwsh7_rowValue' }, t('elevationRequired')));
      }
      children.push(React.createElement('p', { key: 'message', className: 'pwsh7_rowValue' }, failure.message));
      if (failure.hint !== null && failure.hint !== undefined) {
        children.push(React.createElement('p', { key: 'hint', className: 'pwsh7_hint' }, failure.hint));
      }
      if (failure.requiresElevation) {
        children.push(React.createElement('p', { key: 'elevation-hint', className: 'pwsh7_hint' }, t('elevationHint')));
      }
      if (Array.isArray(failure.warnings) && failure.warnings.length > 0) {
        children.push(React.createElement('p', { key: 'warnings', className: 'pwsh7_hint' }, t('uninstallWarnings')));
        children.push(React.createElement(
          'ul',
          { key: 'warning-list', className: 'pwsh7_warnList' },
          failure.warnings.map(function (entry, index) {
            return React.createElement('li', { key: 'warning-' + index }, entry);
          })
        ));
      }
      return React.createElement('div', { key: key, className: 'pwsh7_errorBox', role: 'alert' }, children);
    }

    function actionButton(key, label, action, options) {
      var extra = options !== null && typeof options === 'object' ? options : {};
      return React.createElement('button', {
        key: key,
        type: 'button',
        className: 'pwsh7_button ' + (extra.danger === true ? 'pwsh7_outline pwsh7_danger' : 'pwsh7_outline'),
        'data-action': action,
        disabled: extra.disabled === true,
        onClick: extra.onClick
      }, label);
    }

    function routeButton(mode, label, on, disabled) {
      return React.createElement('button', {
        key: 'route-' + mode,
        type: 'button',
        className: 'pwsh7_segBtn',
        'data-action': 'route-' + mode,
        'data-on': on ? 'true' : 'false',
        'aria-pressed': on ? 'true' : 'false',
        disabled: disabled,
        onClick: function () { swapRoute(mode); }
      }, label);
    }

    // Loading / unreachable host -------------------------------------------------
    if (host === null) {
      var loadingHead = React.createElement(
        'div',
        { key: 'head', className: 'pwsh7_setHead' },
        React.createElement('h2', { key: 'title', className: 'pwsh7_setTitle' }, t('settingsTitle')),
        React.createElement('p', { key: 'subtitle', className: 'pwsh7_setSubtitle' }, t('settingsSubtitle'))
      );
      return React.createElement(
        React.Fragment,
        null,
        React.createElement('style', { key: 'style', dangerouslySetInnerHTML: { __html: CSS } }),
        React.createElement(
          'div',
          { key: 'root', className: 'pwsh7_setRoot' },
          React.createElement(
            'div',
            { key: 'scroll', className: 'pwsh7_setScroll' },
            React.createElement(
              'div',
              { key: 'inner', className: 'pwsh7_setInner' },
              loadingHead,
              actionError !== null ? errorBlock('load-error', actionError) : null,
              actionError === null
                ? React.createElement('p', { key: 'loading', className: 'pwsh7_empty' }, t('loading'))
                : null,
              React.createElement(
                'div',
                { key: 'retry-row', className: 'pwsh7_actions' },
                actionButton('retry', t('retry'), 'retry', {
                  onClick: function () { setActionError(null); refresh(); }
                })
              )
            )
          )
        )
      );
    }

    var busy = host.busy || busyAction !== null;

    // Header --------------------------------------------------------------------
    var header = React.createElement(
      'div',
      { key: 'head', className: 'pwsh7_setHead' },
      React.createElement('h2', { key: 'title', className: 'pwsh7_setTitle' }, t('settingsTitle')),
      host.pluginVersion !== null
        ? React.createElement('span', { key: 'plugin-version', className: 'pwsh7_badge' }, 'v' + host.pluginVersion)
        : null,
      React.createElement('span', {
        key: 'status',
        className: 'pwsh7_badge',
        'data-tone': host.found ? 'success' : 'error'
      }, host.found
        ? (host.version !== null ? interpolate(t('statusReady'), { version: host.version }) : t('statusReadyNoVersion'))
        : t('notInstalled')),
      React.createElement('p', { key: 'subtitle', className: 'pwsh7_setSubtitle' }, t('settingsSubtitle'))
    );

    // Live install/relocate progress --------------------------------------------
    var workingPhase = busyPhase(host.phase);
    var determinate = workingPhase && host.percent !== null
      && host.phase !== 'installing' && host.phase !== 'cancelling' && host.phase !== 'verifying';
    var phaseLabel = workingPhase ? t(host.phase) : t('busyJob');
    var progressCard = host.busy || workingPhase
      ? React.createElement(
        'section',
        { key: 'progress', className: 'pwsh7_card', 'aria-live': 'polite' },
        React.createElement('p', { key: 'phase', className: 'pwsh7_rowValue' }, phaseLabel),
        React.createElement(
          'div',
          {
            key: 'track',
            className: 'pwsh7_progress',
            role: 'progressbar',
            'aria-label': phaseLabel,
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': determinate ? host.percent : undefined,
            'data-indeterminate': determinate ? undefined : 'true'
          },
          React.createElement('span', {
            key: 'bar',
            className: 'pwsh7_bar',
            style: determinate ? { width: host.percent + '%' } : undefined
          })
        ),
        host.total !== null
          ? React.createElement(
            'div',
            { key: 'meta', className: 'pwsh7_meta' },
            React.createElement('span', { key: 'text' }, interpolate(t('progress'), {
              received: formatBytes(host.received),
              total: formatBytes(host.total),
              percent: String(host.percent === null ? 0 : host.percent)
            })),
            React.createElement('span', { key: 'received' }, formatBytes(host.received))
          )
          : null,
        host.message !== null
          ? React.createElement('p', { key: 'message', className: 'pwsh7_hint' }, host.message)
          : null
      )
      : null;

    // Installation ---------------------------------------------------------------
    var installRows = [];
    if (host.found) {
      installRows.push(row('version', t('labelPsVersion'), host.version === null ? t('unknown') : host.version));
      installRows.push(row('path', t('labelPath'), host.path === null ? t('unknown') : host.path, true));
      installRows.push(row('directory', t('labelDirectory'), host.directory === null ? t('unknown') : host.directory, true));
      installRows.push(row('scope', t('labelScope'), scopeLabel(host.scope)));
      installRows.push(row('method', t('labelMethod'), methodLabel(host.method)));
      if (host.systemExe !== null) {
        installRows.push(row('system-exe', t('labelSystemInstall'), host.systemExe, true));
      }
      installRows.push(row('latest', t('labelLatest'), host.latest.version === null ? t('unknown') : host.latest.version));
    } else {
      installRows.push(React.createElement('p', { key: 'missing', className: 'pwsh7_empty' }, t('installedNone')));
    }
    installRows.push(row('config', t('labelConfig'), host.configPath === null ? t('unknown') : host.configPath, true));
    installRows.push(React.createElement(
      'div',
      { key: 'flags', className: 'pwsh7_flags' },
      [
        flag('managed', t('labelManaged'), host.managed),
        flag('removable', t('labelRemovable'), host.removable),
        flag('user-copy', t('labelUserCopy'), host.userCopy),
        flag('system-copy', t('labelSystemCopy'), host.systemCopy),
        flag('path-entry', t('labelPathEntry'), host.pathEntry)
      ]
    ));

    var installResultNotes = [];
    if (host.result !== null && typeof host.result === 'object') {
      if (typeof host.result.message === 'string' && host.result.message.length > 0) {
        installResultNotes.push(React.createElement(
          'p',
          { key: 'result-message', className: 'pwsh7_actionHint' },
          host.result.message
        ));
      }
      var installResultWarnings = Array.isArray(host.result.warnings)
        ? host.result.warnings.filter(function (entry) { return typeof entry === 'string' && entry.length > 0; })
        : [];
      for (var resultIndex = 0; resultIndex < installResultWarnings.length; resultIndex += 1) {
        installResultNotes.push(React.createElement(
          'p',
          { key: 'result-warning-' + resultIndex, className: 'pwsh7_actionHint' },
          '⚠ ' + installResultWarnings[resultIndex]
        ));
      }
    }
    var installCard = React.createElement(
      'section',
      { key: 'install', className: 'pwsh7_card' },
      React.createElement('h3', { key: 'title', className: 'pwsh7_cardTitle' }, t('sectionInstall')),
      React.createElement('div', { key: 'rows', className: 'pwsh7_rows' }, installRows),
      React.createElement(
        'div',
        { key: 'picker', className: 'pwsh7_row' },
        React.createElement('span', { key: 'label', className: 'pwsh7_rowLabel' }, t('pickerLabel')),
        pickerControl()
      ),
      host.legacySystemPaths.length > 0
        ? React.createElement('p', { key: 'legacy-hint', className: 'pwsh7_actionHint' }, t('legacySystemHint'))
        : null,
      installResultNotes.length > 0
        ? React.createElement('div', { key: 'result-notes' }, installResultNotes)
        : null
    );

    // Routing --------------------------------------------------------------------
    var routeCard = React.createElement(
      'section',
      { key: 'route', className: 'pwsh7_card' },
      React.createElement('h3', { key: 'title', className: 'pwsh7_cardTitle' }, t('sectionRoute')),
      React.createElement(
        'div',
        { key: 'seg', className: 'pwsh7_seg', role: 'group', 'aria-label': t('sectionRoute') },
        routeButton('plugin', t('routePlugin'), host.route === 'plugin', busy),
        routeButton('system', t('routeSystem'), host.route === 'system', busy),
        routeButton('pwsh5', t('routePwsh5'), host.route === 'pwsh5', busy)
      ),
      React.createElement(
        'p',
        { key: 'hint', className: 'pwsh7_actionHint' },
        host.route === 'system'
          ? t('routeSystemHint')
          : host.route === 'pwsh5' ? t('routePwsh5Hint') : t('routePluginHint')
      ),
      host.route === 'system'
        ? React.createElement(
          'p',
          { key: 'resolved', className: 'pwsh7_actionHint' },
          host.systemPath !== null
            ? interpolate(t('routeSystemPath'), { path: host.systemPath })
            : t('routeSystemMissing')
        )
        : null,
      busyAction === 'route'
        ? React.createElement('p', { key: 'saving', className: 'pwsh7_hint' }, t('routeSaving'))
        : null
    );

    // Prompt guidance (opt-in) ----------------------------------------------------
    var dialect = host.dialect;
    function dialectToggle(key, label, hint, checked, disabled) {
      return React.createElement(
        'label',
        { key: 'dialect-' + key, className: 'pwsh7_toggle' },
        React.createElement('input', {
          type: 'checkbox',
          checked: checked,
          disabled: disabled === true || busy,
          onChange: function (event) {
            var next = event !== null && event.target !== null && event.target.checked === true;
            if (key === 'common') setDialectLevel(next, next ? host.dialect.force : false);
            else setDialectLevel(true, next);
          }
        }),
        React.createElement(
          'span',
          { className: 'pwsh7_toggleBody' },
          React.createElement('span', { className: 'pwsh7_toggleTitle' }, label),
          React.createElement('span', { className: 'pwsh7_toggleHint' }, hint)
        )
      );
    }
    function sizeText(value) {
      return value === null || value === undefined ? '?' : String(value);
    }
    var dialectCard = React.createElement(
      'section',
      { key: 'dialect', className: 'pwsh7_card' },
      React.createElement('h3', { key: 'title', className: 'pwsh7_cardTitle' }, t('sectionDialect')),
      React.createElement('p', { key: 'hint', className: 'pwsh7_actionHint' }, t('dialectHint')),
      dialectToggle(
        'common',
        t('dialectCommon'),
        interpolate(t('dialectCommonHint'), { tokens: sizeText(dialect.commonTokens), chars: sizeText(dialect.commonChars) }),
        dialect.common,
        false
      ),
      dialectToggle(
        'force',
        t('dialectForce'),
        interpolate(t('dialectForceHint'), { tokens: sizeText(dialect.forcedTokens), chars: sizeText(dialect.forcedChars) }),
        dialect.force,
        !dialect.common
      ),
      React.createElement('p', { key: 'measured', className: 'pwsh7_actionHint' }, t('dialectMeasured')),
      busyAction === 'dialect'
        ? React.createElement('p', { key: 'saving', className: 'pwsh7_hint' }, t('dialectSaving'))
        : null
    );

    // Deletion protection (on by default; turning it off takes two warnings) -------------
    var deletionCard = React.createElement(
      'section',
      { key: 'deletion', className: 'pwsh7_card' },
      React.createElement('h3', { key: 'title', className: 'pwsh7_cardTitle' }, t('sectionDeletion')),
      React.createElement('p', { key: 'hint', className: 'pwsh7_actionHint' }, t('deletionHint')),
      React.createElement(
        'label',
        { key: 'toggle', className: 'pwsh7_toggle' },
        React.createElement('input', {
          type: 'checkbox',
          checked: host.deletionGuard === true,
          disabled: busy,
          onChange: function (event) {
            setDeletionGuard(event !== null && event.target.checked === true);
          }
        }),
        React.createElement(
          'span',
          { className: 'pwsh7_toggleBody' },
          React.createElement('span', { className: 'pwsh7_toggleTitle' }, t('deletionToggle'))
        )
      ),
      busyAction === 'deletion-guard'
        ? React.createElement('p', { key: 'saving', className: 'pwsh7_hint' }, t('deletionSaving'))
        : null
    );

    // Maintenance actions --------------------------------------------------------
    var actionChildren = [];
    var latestLinks = host.latest !== null && typeof host.latest === 'object' ? host.latest : {};
    var manualInstallerUrl = textOrNull(latestLinks.installerUrl)
      || textOrNull(latestLinks.msiUrl)
      || textOrNull(host.releasesUrl)
      || 'https://github.com/PowerShell/PowerShell/releases/latest';
    function manualInstallerLabel(upgrade) {
      var kind = textOrNull(latestLinks.installerKind);
      if (kind === 'msixbundle') return t(upgrade ? 'manualUpgradeMsixBundle' : 'manualMsixBundle');
      if (kind === 'msix') return t(upgrade ? 'manualUpgradeMsix' : 'manualMsix');
      if (kind === 'zip') return t(upgrade ? 'manualUpgradeZip' : 'manualZip');
      return t(upgrade ? 'manualUpgradeMsi' : 'manualMsi');
    }
    var manualZipUrl = textOrNull(latestLinks.zipUrl)
      || textOrNull(host.releasesUrl)
      || 'https://github.com/PowerShell/PowerShell/releases/latest';
    function manualLinkRow(key, msiLabel) {
      return React.createElement(
        'p',
        { key: key, className: 'pwsh7_actionHint' },
        React.createElement('a', {
          className: 'pwsh7_link',
          href: manualInstallerUrl,
          target: '_blank',
          rel: 'noopener noreferrer'
        }, msiLabel),
        ' · ',
        React.createElement('a', {
          className: 'pwsh7_link',
          href: manualZipUrl,
          target: '_blank',
          rel: 'noopener noreferrer'
        }, t('manualZip'))
      );
    }

    if (host.found && host.latest.updateAvailable) {
      actionChildren.push(React.createElement(
        'p',
        { key: 'update-hint', className: 'pwsh7_actionHint' },
        interpolate(t('latestLine'), {
          latest: host.latest.version,
          current: host.latest.current !== null ? host.latest.current : (host.version !== null ? host.version : '')
        })
      ));
      actionChildren.push(manualLinkRow('manual-upgrade', manualInstallerLabel(true)));
      if (updating) {
        var updateButtons = [
          actionButton('update-cancel', t('confirmCancel'), 'update-cancel', {
            onClick: function () { setUpdating(false); }
          })
        ];
        if (host.userCopy) {
          // A user-folder install can upgrade in place or move to the system-level layout.
          updateButtons.push(actionButton('update-in-place', t('updateInPlace'), 'update-in-place', {
            disabled: busy,
            onClick: startUserUpdate
          }));
          updateButtons.push(actionButton('update-to-system', t(installsAppPackage() ? 'updateToSystemMsix' : 'updateToSystem'), 'update-to-system', {
            disabled: busy,
            onClick: startSystemUpdate
          }));
        } else {
          updateButtons.push(actionButton('update-system', t('actionUpdate'), 'update-system', {
            disabled: busy,
            onClick: startSystemUpdate
          }));
        }
        actionChildren.push(React.createElement(
          'div',
          { key: 'update-confirm', className: 'pwsh7_confirm' },
          React.createElement('p', { key: 'text', className: 'pwsh7_confirmText' }, t('updateConfirm')),
          React.createElement('div', { key: 'buttons', className: 'pwsh7_actions' }, updateButtons)
        ));
      } else {
        actionChildren.push(React.createElement(
          'div',
          { key: 'update-row', className: 'pwsh7_actions' },
          actionButton('update-button', t('actionUpdate'), 'update', {
            disabled: busy,
            onClick: function () { setUpdating(true); }
          })
        ));
      }
    }

    if (!host.found) {
      actionChildren.push(React.createElement('p', { key: 'install-hint', className: 'pwsh7_actionHint' }, t('actionInstallHint')));
      actionChildren.push(React.createElement(
        'div',
        { key: 'install-row', className: 'pwsh7_actions' },
        actionButton('install-button', t('actionInstall'), 'install', {
          disabled: busy,
          onClick: startInstall
        })
      ));
      actionChildren.push(manualLinkRow('manual-install', manualInstallerLabel(false)));
    }

    if (host.userCopy) {
      actionChildren.push(React.createElement('p', { key: 'relocate-hint', className: 'pwsh7_actionHint' }, t(installsAppPackage() ? 'actionRelocateHintMsix' : 'actionRelocateHint')));
      if (confirming === 'relocate') {
        actionChildren.push(React.createElement(
          'div',
          { key: 'relocate-confirm', className: 'pwsh7_confirm' },
          React.createElement('p', { key: 'text', className: 'pwsh7_confirmText' }, t(installsAppPackage() ? 'relocateConfirmMsix' : 'relocateConfirm')),
          React.createElement(
            'div',
            { key: 'buttons', className: 'pwsh7_actions' },
            actionButton('relocate-cancel', t('confirmCancel'), 'relocate-cancel', {
              onClick: function () { setConfirming(null); }
            }),
            actionButton('relocate-do', t(installsAppPackage() ? 'relocateConfirmButtonMsix' : 'relocateConfirmButton'), 'relocate-confirm', {
              disabled: busy,
              onClick: startRelocate
            })
          )
        ));
      } else {
        actionChildren.push(React.createElement(
          'div',
          { key: 'relocate-row', className: 'pwsh7_actions' },
          actionButton('relocate-button', t('actionRelocate'), 'relocate', {
            disabled: busy,
            onClick: function () { setConfirming('relocate'); }
          })
        ));
      }
    }

    if (host.removable) {
      actionChildren.push(React.createElement('p', { key: 'uninstall-hint', className: 'pwsh7_actionHint' }, t('actionUninstallHint')));
      if (confirming === 'uninstall') {
        actionChildren.push(React.createElement(
          'div',
          { key: 'uninstall-confirm', className: 'pwsh7_confirm' },
          React.createElement('p', { key: 'text', className: 'pwsh7_confirmText' }, t('uninstallConfirm')),
          React.createElement(
            'div',
            { key: 'buttons', className: 'pwsh7_actions' },
            actionButton('uninstall-cancel', t('confirmCancel'), 'uninstall-cancel', {
              onClick: function () { setConfirming(null); }
            }),
            actionButton('uninstall-do', t('uninstallConfirmButton'), 'uninstall-confirm', {
              danger: true,
              disabled: busy,
              onClick: startUninstall
            })
          )
        ));
      } else {
        actionChildren.push(React.createElement(
          'div',
          { key: 'uninstall-row', className: 'pwsh7_actions' },
          actionButton('uninstall-button', t('actionUninstall'), 'uninstall', {
            danger: true,
            disabled: busy,
            onClick: function () { setConfirming('uninstall'); }
          })
        ));
      }
    }

    if (host.busy) {
      actionChildren.push(React.createElement('p', { key: 'busy-job', className: 'pwsh7_hint' }, t('busyJob')));
    }

    if (notice !== null && typeof notice.text === 'string') {
      actionChildren.push(React.createElement('p', { key: 'notice', className: 'pwsh7_notice' }, notice.text));
      if (Array.isArray(notice.details) && notice.details.length > 0) {
        actionChildren.push(React.createElement(
          'ul',
          { key: 'notice-details', className: 'pwsh7_detailList' },
          notice.details.map(function (entry, index) {
            return React.createElement('li', { key: 'detail-' + index }, entry);
          })
        ));
      }
      if (Array.isArray(notice.warnings) && notice.warnings.length > 0) {
        actionChildren.push(React.createElement(
          'div',
          { key: 'notice-warnings', className: 'pwsh7_warnBox' },
          t('uninstallWarnings'),
          React.createElement(
            'ul',
            { key: 'list', className: 'pwsh7_warnList' },
            notice.warnings.map(function (entry, index) {
              return React.createElement('li', { key: 'warning-' + index }, entry);
            })
          )
        ));
      }
    }

    if (actionError !== null) actionChildren.push(errorBlock('action-error', actionError));

    // Self-check -----------------------------------------------------------------
    var checks = [];
    if (selfcheck !== null && Array.isArray(selfcheck.checks)) {
      checks = selfcheck.checks.slice().sort(function (left, right) {
        return selfcheckRank(left && left.id) - selfcheckRank(right && right.id);
      });
    }
    var checkRows = checks.map(function (check, index) {
      var item = check !== null && typeof check === 'object' ? check : {};
      var id = typeof item.id === 'string' ? item.id : '';
      var status = item.status === 'ok' || item.status === 'warn' || item.status === 'fail' ? item.status : 'fail';
      var detail = typeof item.detail === 'string' ? item.detail : '';
      var suffix = status === 'ok' ? '' : ' · ' + t(status === 'warn' ? 'statusWarn' : 'statusFail');
      return React.createElement(
        'li',
        { key: 'check-' + (id || index), className: 'pwsh7_check', 'data-status': status },
        React.createElement('span', { key: 'dot', className: 'pwsh7_checkDot', 'aria-hidden': 'true' }),
        React.createElement(
          'span',
          { key: 'body', className: 'pwsh7_checkBody' },
          React.createElement('span', {
            key: 'title',
            className: 'pwsh7_checkTitle',
            'data-status': status
          }, t('selfcheck.' + id) + suffix),
          detail !== '' ? React.createElement('span', { key: 'detail', className: 'pwsh7_checkDetail' }, detail) : null
        )
      );
    });

    var summaryText = null;
    var checkedText = null;
    if (selfcheck !== null) {
      var summary = selfcheck.summary !== null && typeof selfcheck.summary === 'object' ? selfcheck.summary : null;
      if (summary !== null) {
        summaryText = interpolate(t('selfcheckSummary'), {
          ok: Number(summary.ok) || 0,
          warn: Number(summary.warn) || 0,
          fail: Number(summary.fail) || 0
        });
      }
      if (typeof selfcheck.checkedAt === 'string' && selfcheck.checkedAt.length > 0) {
        checkedText = interpolate(t('selfcheckAt'), { time: formatCheckedAt(selfcheck.checkedAt) });
      }
    }

    actionChildren.push(React.createElement(
      'div',
      { key: 'selfcheck', className: 'pwsh7_rows' },
      React.createElement(
        'div',
        { key: 'head', className: 'pwsh7_selfHead' },
        actionButton('selfcheck-button', busyAction === 'selfcheck' ? t('selfcheckRunning') : t('selfcheckRun'), 'selfcheck', {
          disabled: busy,
          onClick: runSelfcheck
        }),
        summaryText !== null
          ? React.createElement('p', { key: 'summary', className: 'pwsh7_summary' }, summaryText)
          : null,
        checkedText !== null
          ? React.createElement('p', { key: 'at', className: 'pwsh7_summary' }, checkedText)
          : null
      ),
      checkRows.length > 0
        ? React.createElement('ul', { key: 'checks', className: 'pwsh7_checks' }, checkRows)
        : React.createElement('p', { key: 'empty', className: 'pwsh7_empty' }, t('selfcheckEmpty'))
    ));

    var actionsCard = React.createElement(
      'section',
      { key: 'actions', className: 'pwsh7_card' },
      React.createElement('h3', { key: 'title', className: 'pwsh7_cardTitle' }, t('sectionActions')),
      actionChildren
    );

    return React.createElement(
      React.Fragment,
      null,
      React.createElement('style', { key: 'style', dangerouslySetInnerHTML: { __html: CSS } }),
      React.createElement(
        'div',
        { key: 'root', className: 'pwsh7_setRoot' },
        React.createElement(
          'div',
          { key: 'scroll', className: 'pwsh7_setScroll' },
          React.createElement(
            'div',
            { key: 'inner', className: 'pwsh7_setInner' },
            header,
            runtimeWarning(host.raw.runtimeHealth, t, false),
            progressCard,
            installCard,
            routeCard,
            dialectCard,
            deletionCard,
            actionsCard
          )
        )
      )
    );
  }

  /**
   * Composer-dock quick toggle for the prompt-injection level.
   *
   * Three levels map to the stored `dialect` value: off (grey), common (blue) and forced
   * (green, common + substitution). A change is never applied silently: switching mid-session
   * changes the model request prefix and can drop the prompt cache, so the user confirms first.
   */
  function Pwsh7PromptToggle(props) {
    var t = typeof props.t === 'function' ? props.t : fallbackTranslate;

    var stateHook = React.useState(null);
    var state = stateHook[0];
    var setState = stateHook[1];

    /** `{common, force}` waiting for the confirmation click, or null. */
    var pendingHook = React.useState(null);
    var pending = pendingHook[0];
    var setPending = pendingHook[1];

    var busyHook = React.useState(false);
    var busy = busyHook[0];
    var setBusy = busyHook[1];

    var errorHook = React.useState(null);
    var error = errorHook[0];
    var setError = errorHook[1];

    /** Whether the menu is open. */
    var openHook = React.useState(false);
    var open = openHook[0];
    var setOpen = openHook[1];

    var rootRef = React.useRef(null);
    var mounted = React.useRef(true);

    function adopt(next) {
      if (!mounted.current) return;
      if (next === null || typeof next !== 'object') return;
      var dialect = next.dialect !== null && typeof next.dialect === 'object' ? next.dialect : {};
      var common = dialect.common === true;
      setState({
        common: common,
        force: common && dialect.force === true,
        route: next.route === 'pwsh5' ? 'pwsh5' : (next.route === 'system' ? 'system' : 'plugin'),
        routePrevious: next.routePrevious === 'system' ? 'system' : 'plugin'
      });
    }

    function refresh() {
      onlineFetch(ROUTE_STATE, { cache: 'no-store', credentials: 'omit' })
        .then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        })
        .then(adopt)
        .catch(function () {
          // A host without the route (or a restart in progress) hides the control.
          if (mounted.current) setState(null);
        });
    }

    function levelOf(value) {
      if (value === null) return 'off';
      if (value.route === 'pwsh5') return 'pwsh5';
      return value.force === true ? 'force' : value.common === true ? 'common' : 'off';
    }

    var currentLevel = levelOf(state);

    function choose(nextLevel) {
      if (state === null) return;
      if (nextLevel === currentLevel) {
        setPending(null);
        setOpen(false);
        return;
      }
      setError(null);
      if (nextLevel === 'pwsh5') {
        setPending({ level: 'pwsh5', route: 'pwsh5' });
        return;
      }
      var dialectValue = nextLevel === 'force'
        ? { common: true, force: true }
        : nextLevel === 'common' ? { common: true, force: false } : { common: false, force: false };
      setPending({
        level: nextLevel,
        dialect: dialectValue,
        // Leaving the forced pwsh5 mode restores the route the user had before it.
        route: state.route === 'pwsh5' ? (state.routePrevious || 'plugin') : undefined
      });
    }

    function post(url, body) {
      return onlineFetch(url, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {})
      }).then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok) throw new Error(data && data.error ? data.error : 'HTTP ' + response.status);
          return data;
        });
      });
    }

    function applyChoice() {
      if (pending === null || busy) return;
      var choice = pending;
      setBusy(true);
      var work = Promise.resolve();
      if (typeof choice.route === 'string' && choice.route !== state.route) {
        work = post(ROUTE_ROUTE, { mode: choice.route }).then(function (data) {
          if (data && data.state) adopt(data.state);
        });
      }
      work.then(function () {
        if (choice.dialect === undefined) return null;
        return post(ROUTE_DIALECT, choice.dialect).then(function (data) {
          if (data && data.state) adopt(data.state);
        });
      }).then(function () {
        setPending(null);
        setOpen(false);
      }).catch(function (failure) {
        if (mounted.current) setError(failure && failure.message ? failure.message : String(failure));
      }).then(function () {
        if (mounted.current) setBusy(false);
      });
    }

    React.useEffect(function () {
      mounted.current = true;
      refresh();
      // 60 s is enough for a chip that mostly mirrors Settings; a hidden tab skips the tick so an
      // idle browser does not keep asking the host for snapshots.
      var timer = setInterval(function () {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        refresh();
      }, 60000);
      return function () {
        mounted.current = false;
        clearInterval(timer);
      };
    }, []);

    // Close on an outside click or Escape, like the host's own menus.
    React.useEffect(function () {
      if (open !== true) return undefined;
      if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined;
      function onPointerDown(event) {
        var node = rootRef.current;
        if (node !== null && typeof node.contains === 'function' && node.contains(event.target)) return;
        setOpen(false);
        setPending(null);
      }
      function onKeyDown(event) {
        if (event.key === 'Escape') {
          setOpen(false);
          setPending(null);
        }
      }
      document.addEventListener('mousedown', onPointerDown, true);
      document.addEventListener('keydown', onKeyDown, true);
      return function () {
        document.removeEventListener('mousedown', onPointerDown, true);
        document.removeEventListener('keydown', onKeyDown, true);
      };
    }, [open]);

    if (state === null) return null;

    var labels = {
      off: t('levelOff'),
      common: t('levelCommon'),
      force: t('levelForce'),
      pwsh5: t('levelPwsh5')
    };
    function menuItem(level) {
      return React.createElement(
        'button',
        {
          key: level,
          type: 'button',
          className: 'pwsh7_menuItem',
          role: 'menuitemradio',
          'aria-checked': level === currentLevel ? 'true' : 'false',
          'data-selected': level === currentLevel ? 'true' : 'false',
          disabled: busy,
          onClick: function () { choose(level); }
        },
        React.createElement('span', { className: 'pwsh7_dot', 'data-state': level, 'aria-hidden': 'true' }),
        React.createElement('span', { className: 'pwsh7_menuLabel' }, labels[level]),
        level === currentLevel
          ? React.createElement('span', { className: 'pwsh7_check', 'aria-hidden': 'true' }, '✓')
          : null
      );
    }
    var menuItems = ['off', 'common', 'force'].map(menuItem);
    // A separator makes clear that pwsh5 is a routing switch, not another prompt level.
    menuItems.push(React.createElement('div', { key: 'sep', className: 'pwsh7_menuSep', 'aria-hidden': 'true' }));
    menuItems.push(menuItem('pwsh5'));
    var menuContent = pending === null
      ? menuItems
      : [
        React.createElement(
          'p',
          { key: 'confirm', className: 'pwsh7_menuConfirm' },
          pending.route === 'pwsh5' ? t('switchToPwsh5Confirm') : t('switchConfirm')
        ),
        React.createElement(
          'div',
          { key: 'actions', className: 'pwsh7_menuActions' },
          React.createElement(
            'button',
            { type: 'button', className: 'pwsh7_menuBtn', disabled: busy, onClick: function () { setPending(null); } },
            t('confirmCancel')
          ),
          React.createElement(
            'button',
            { type: 'button', className: 'pwsh7_menuBtn pwsh7_menuPrimary', disabled: busy, onClick: applyChoice },
            t('switchConfirmButton')
          )
        )
      ];
    return React.createElement(
      React.Fragment,
      null,
      // This component mounts on its own (the dialog and the settings page may never render), so
      // it must carry the stylesheet itself; without it the chip falls back to native button chrome.
      React.createElement('style', { key: 'style', dangerouslySetInnerHTML: { __html: CSS } }),
      React.createElement(
        'div',
        { key: 'dock', className: 'pwsh7_dock', ref: rootRef },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'pwsh7_chip',
            'data-state': currentLevel,
            'aria-haspopup': 'menu',
            'aria-expanded': open === true ? 'true' : 'false',
            title: state.route === 'pwsh5' ? t('routePwsh5Hint') : t('promptToggle'),
            onClick: function () {
              setOpen(open !== true);
              setPending(null);
              setError(null);
            }
          },
          state.route === 'pwsh5' ? 'pwsh5' : 'pwsh7'
        ),
        error !== null
          ? React.createElement('span', { className: 'pwsh7_dockError' }, interpolate(t('saveFailed'), { error: error }))
          : null,
        open === true
          ? React.createElement('div', { className: 'pwsh7_menu', role: 'menu', 'aria-label': t('promptToggle') }, menuContent)
          : null
      )
    );
  }

  //#endregion

  if (typeof window !== 'undefined' && window.__ModuleLoader__ && typeof window.__ModuleLoader__.load === 'function') {
    window.__ModuleLoader__.load({
      id: PLUGIN_ID,
      factory: function (require) {
        React = require('react');

        return {
          inject: ['slots', 'locale'],
          /**
           * Client plugin body: own the locale dictionaries and contribute the setup dialog to the
           * shell's root overlay slot.
           * @param {object} ctx the plugin's client cordis context.
           */
          apply: function (ctx) {
            localeFace = ctx.locale;

            if (ctx.locale !== undefined && typeof ctx.locale.register === 'function') {
              ctx.effect(function () {
                return ctx.locale.register(LOCALE_NS, 'en', EN);
              }, PLUGIN_ID + ': en dictionary');
              ctx.effect(function () {
                return ctx.locale.register(LOCALE_NS, 'zh', ZH);
              }, PLUGIN_ID + ': zh dictionary');
            }

            // The settings page's label and its `t` prop come from the SAME bound translator, so a
            // language switch re-labels the nav row and the mounted page together. A host without
            // `locale.bind` keeps working through the plugin's own fallback translator.
            var translate = fallbackTranslate;
            try {
              if (ctx.locale !== undefined && typeof ctx.locale.bind === 'function') {
                var bound = ctx.locale.bind(LOCALE_NS);
                if (typeof bound === 'function') translate = bound;
              }
            } catch (error) {
              // Keep the fallback translator.
            }

            ctx.slots.inject('shell.overlay', function () {
              return ctx.slots.register({
                name: 'shell.overlay',
                id: 'pwsh7-setup',
                order: 90,
                locale: LOCALE_NS
              }, Pwsh7SetupDialog);
            });

            ctx.slots.inject('settings.section', function () {
              return ctx.slots.register({
                name: 'settings.section',
                id: 'pwsh7',
                order: 80,
                label: function () { return translate('settingsNav'); },
                locale: LOCALE_NS,
                inject: function () { return { t: translate }; }
              }, Pwsh7Settings);
            });

            // `conversation.input.right` is a list slot rendered immediately before the model
            // selector in the composer's control row, so the chip sits beside the model picker.
            ctx.slots.inject('conversation.input.right', function () {
              return ctx.slots.register({
                name: 'conversation.input.right',
                id: 'pwsh7-prompt-toggle',
                order: 20,
                locale: LOCALE_NS,
                inject: function () { return { t: translate }; }
              }, Pwsh7PromptToggle);
            });
          }
        };
      }
    });
  }
})();
