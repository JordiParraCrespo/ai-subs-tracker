import {
  type AddLoginOptions,
  type AddLoginResult,
  type BrowserSignInIntent,
  type BrowserSignInResult,
  type CollectorStatus,
  type ConnectUsageReaderResult,
  DESKTOP_CHANNELS,
  type LiveFeedTarget,
  type ShellIntegration,
  type UpdateState,
} from '@flama/shared/desktop';
import type { LocalProviderId, ManualProviderId } from '@flama/shared/subscriptions';
import type { IpcMainInvokeEvent } from 'electron';
import {
  isTrustedSender,
  MAX_ID_LENGTH,
  parseAccountId,
  parseAddLoginOptions,
  parseBoolean,
  parseBoundedString,
  parseExternalUrl,
  parseHome,
  parseLocale,
  parseLoginCode,
  parseProvider,
  parseReaderKey,
  parseReaderProvider,
  parseSignInIntent,
  parseSocialProvider,
  parseToken,
} from './ipc-validation';
import type { Locale } from './locale';

/**
 * One `ipcMain.handle` per invoke channel of `DESKTOP_CHANNELS`, each parsing
 * its arguments before anything runs and refusing a sender that is not the
 * app's own renderer. `collectorChanged`, `accountsLoginProgress` and
 * `updatesChanged` are main → renderer only.
 */

export interface DesktopServices {
  getToken(): Promise<string | null>;
  setToken(token: string | null): Promise<void>;
  signInWithBrowser(provider: string, intent: BrowserSignInIntent): Promise<BrowserSignInResult>;
  collectorStatus(): CollectorStatus;
  collectorRefresh(): Promise<CollectorStatus>;
  addLogin(provider: LocalProviderId, options: AddLoginOptions): Promise<AddLoginResult>;
  submitLoginCode(code: string): void;
  cancelLogin(): void;
  activate(provider: LocalProviderId, externalId: string): Promise<void>;
  usageReaderConnect(
    accountId: string,
    provider: ManualProviderId,
    /** The pasted key, or null for a reader that reads its vendor CLI's own login. */
    apiKey: string | null,
  ): Promise<ConnectUsageReaderResult>;
  usageReaderDisconnect(accountId: string): Promise<void>;
  shellIntegration(): Promise<ShellIntegration>;
  shellInstall(): Promise<ShellIntegration>;
  liveFeedTargets(): Promise<LiveFeedTarget[]>;
  liveFeedInstall(home: string): Promise<LiveFeedTarget[]>;
  liveFeedUninstall(home: string): Promise<LiveFeedTarget[]>;
  openExternal(url: string): Promise<void>;
  setLocale(locale: Locale): void;
  updatesState(): UpdateState;
  updatesCheck(): Promise<UpdateState>;
  updatesInstall(): void;
  updatesSetInstallOnQuit(on: boolean): Promise<UpdateState>;
  updatesDismiss(): UpdateState;
}

type Handler = (...args: unknown[]) => unknown;

/** The handlers, keyed by channel, with argument parsing applied. Pure: no Electron. */
export function ipcHandlers(services: DesktopServices): Record<string, Handler> {
  return {
    [DESKTOP_CHANNELS.authGetToken]: () => services.getToken(),
    [DESKTOP_CHANNELS.authSetToken]: (token) => services.setToken(parseToken(token)),
    [DESKTOP_CHANNELS.authSignInWithBrowser]: (provider, intent) =>
      services.signInWithBrowser(parseSocialProvider(provider), parseSignInIntent(intent)),
    [DESKTOP_CHANNELS.collectorStatus]: () => services.collectorStatus(),
    [DESKTOP_CHANNELS.collectorRefresh]: () => services.collectorRefresh(),
    [DESKTOP_CHANNELS.accountsAddLogin]: (provider, options) =>
      services.addLogin(parseProvider(provider), parseAddLoginOptions(options)),
    [DESKTOP_CHANNELS.accountsLoginCode]: (code) => services.submitLoginCode(parseLoginCode(code)),
    [DESKTOP_CHANNELS.accountsLoginCancel]: () => services.cancelLogin(),
    [DESKTOP_CHANNELS.accountsActivate]: (provider, externalId) =>
      services.activate(
        parseProvider(provider),
        parseBoundedString(externalId, MAX_ID_LENGTH, 'account id'),
      ),
    [DESKTOP_CHANNELS.usageReaderConnect]: (accountId, provider, apiKey) => {
      const reader = parseReaderProvider(provider);
      return services.usageReaderConnect(
        parseAccountId(accountId),
        reader,
        parseReaderKey(reader, apiKey),
      );
    },
    [DESKTOP_CHANNELS.usageReaderDisconnect]: (accountId) =>
      services.usageReaderDisconnect(parseAccountId(accountId)),
    [DESKTOP_CHANNELS.shellIntegration]: () => services.shellIntegration(),
    [DESKTOP_CHANNELS.shellInstall]: () => services.shellInstall(),
    [DESKTOP_CHANNELS.liveFeedTargets]: () => services.liveFeedTargets(),
    [DESKTOP_CHANNELS.liveFeedInstall]: (home) => services.liveFeedInstall(parseHome(home)),
    [DESKTOP_CHANNELS.liveFeedUninstall]: (home) => services.liveFeedUninstall(parseHome(home)),
    [DESKTOP_CHANNELS.openExternal]: (url) => services.openExternal(parseExternalUrl(url)),
    [DESKTOP_CHANNELS.setLocale]: (locale) => services.setLocale(parseLocale(locale)),
    [DESKTOP_CHANNELS.updatesState]: () => services.updatesState(),
    [DESKTOP_CHANNELS.updatesCheck]: () => services.updatesCheck(),
    [DESKTOP_CHANNELS.updatesInstall]: () => services.updatesInstall(),
    [DESKTOP_CHANNELS.updatesInstallOnQuit]: (on) =>
      services.updatesSetInstallOnQuit(parseBoolean(on, 'switch')),
    [DESKTOP_CHANNELS.updatesDismiss]: () => services.updatesDismiss(),
  };
}

export interface IpcMainLike {
  handle(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
  ): void;
}

export function registerIpc(
  ipcMain: IpcMainLike,
  services: DesktopServices,
  opts: { rendererOrigin: string; isAppWebContents(id: number): boolean },
): void {
  for (const [channel, handler] of Object.entries(ipcHandlers(services))) {
    ipcMain.handle(channel, (event, ...args) => {
      if (
        !opts.isAppWebContents(event.sender.id) ||
        !isTrustedSender(event.senderFrame?.url, opts.rendererOrigin)
      ) {
        throw new Error('Refused: not the ResetOwl renderer.');
      }
      return handler(...args);
    });
  }
}
