import {
  type CollectorStatus,
  DESKTOP_CHANNELS,
  type DesktopBridge,
  type LoginProgress,
  type UpdateState,
} from '@flama/shared/desktop';
import { contextBridge, type IpcRendererEvent, ipcRenderer } from 'electron';

/**
 * Exposes `window.resetowl` (the `DesktopBridge`) to the screens. Sandboxed:
 * no Node, no fs — every call is an `ipcRenderer.invoke` the main process
 * validates. The static fields arrive as `--resetowl-bridge=<base64 JSON>`
 * in `process.argv` (`webPreferences.additionalArguments`).
 */

interface StaticInfo {
  version: string;
  platform: string;
  apiUrl: string;
  systemLocales: string[];
}

function readStaticInfo(): StaticInfo {
  const arg = process.argv.find((a) => a.startsWith('--resetowl-bridge='));
  const fallback: StaticInfo = {
    version: '0.0.0',
    platform: process.platform,
    apiUrl: '',
    systemLocales: [],
  };
  if (!arg) return fallback;
  try {
    const parsed = JSON.parse(atob(arg.slice('--resetowl-bridge='.length))) as Partial<StaticInfo>;
    return {
      version: String(parsed.version ?? fallback.version),
      platform: String(parsed.platform ?? fallback.platform),
      apiUrl: String(parsed.apiUrl ?? ''),
      systemLocales: Array.isArray(parsed.systemLocales)
        ? parsed.systemLocales.filter((l): l is string => typeof l === 'string').slice(0, 20)
        : [],
    };
  } catch {
    return fallback;
  }
}

const info = readStaticInfo();
const invoke = <T>(channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>;

const bridge: DesktopBridge = {
  version: info.version,
  platform: info.platform,
  apiUrl: info.apiUrl,
  systemLocales: Object.freeze(info.systemLocales),
  setLocale: (locale) => invoke(DESKTOP_CHANNELS.setLocale, locale),
  auth: {
    getToken: () => invoke(DESKTOP_CHANNELS.authGetToken),
    setToken: (token) => invoke(DESKTOP_CHANNELS.authSetToken, token),
    signInWithBrowser: (provider, intent) =>
      invoke(DESKTOP_CHANNELS.authSignInWithBrowser, provider, intent),
  },
  collector: {
    status: () => invoke(DESKTOP_CHANNELS.collectorStatus),
    refresh: () => invoke(DESKTOP_CHANNELS.collectorRefresh),
    onStatus(listener) {
      const handler = (_event: IpcRendererEvent, status: CollectorStatus) => listener(status);
      ipcRenderer.on(DESKTOP_CHANNELS.collectorChanged, handler);
      return () => {
        ipcRenderer.removeListener(DESKTOP_CHANNELS.collectorChanged, handler);
      };
    },
  },
  accounts: {
    addLogin: (provider, options) =>
      invoke(DESKTOP_CHANNELS.accountsAddLogin, provider, options ?? {}),
    onLoginProgress(listener) {
      const handler = (_event: IpcRendererEvent, progress: LoginProgress) => listener(progress);
      ipcRenderer.on(DESKTOP_CHANNELS.accountsLoginProgress, handler);
      return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.accountsLoginProgress, handler);
    },
    submitLoginCode: (code) => invoke(DESKTOP_CHANNELS.accountsLoginCode, code),
    cancelLogin: () => invoke(DESKTOP_CHANNELS.accountsLoginCancel),
    activate: (provider, externalId) =>
      invoke(DESKTOP_CHANNELS.accountsActivate, provider, externalId),
  },
  usageReaders: {
    connect: (accountId, provider, apiKey) =>
      invoke(DESKTOP_CHANNELS.usageReaderConnect, accountId, provider, apiKey),
    disconnect: (accountId) => invoke(DESKTOP_CHANNELS.usageReaderDisconnect, accountId),
  },
  shell: {
    integration: () => invoke(DESKTOP_CHANNELS.shellIntegration),
    install: () => invoke(DESKTOP_CHANNELS.shellInstall),
  },
  liveFeed: {
    targets: () => invoke(DESKTOP_CHANNELS.liveFeedTargets),
    install: (home) => invoke(DESKTOP_CHANNELS.liveFeedInstall, home),
    uninstall: (home) => invoke(DESKTOP_CHANNELS.liveFeedUninstall, home),
  },
  updates: {
    state: () => invoke(DESKTOP_CHANNELS.updatesState),
    onState(listener) {
      const handler = (_event: IpcRendererEvent, state: UpdateState) => listener(state);
      ipcRenderer.on(DESKTOP_CHANNELS.updatesChanged, handler);
      return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.updatesChanged, handler);
    },
    check: () => invoke(DESKTOP_CHANNELS.updatesCheck),
    install: () => invoke(DESKTOP_CHANNELS.updatesInstall),
    setInstallOnQuit: (on) => invoke(DESKTOP_CHANNELS.updatesInstallOnQuit, on),
    dismiss: () => invoke(DESKTOP_CHANNELS.updatesDismiss),
  },
  openExternal: (url) => invoke(DESKTOP_CHANNELS.openExternal, url),
};

contextBridge.exposeInMainWorld('resetowl', Object.freeze(bridge));
