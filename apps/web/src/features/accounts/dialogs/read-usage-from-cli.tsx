import {
  Alert,
  AlertDescription,
  DsBadge,
  DsButton,
  DsModal,
  DsModalBody,
  DsModalFooter,
  DsModalHeader,
  toast,
} from '@flama/design-system-web';
import type { AccountEntity } from '@flama/frontend-consumer';
import { useLocale } from '@flama/frontend-web';
import { useNow } from '@flama/react-hooks';
import { cliUsageReader, type ManualProviderId } from '@flama/shared/subscriptions';
import { useTranslation } from 'react-i18next';
import { useUsageReader } from '../hooks/use-usage-reader';
import { formatResetIn } from '../lib/format';
import { PROVIDER_NAMES } from '../lib/providers';

/**
 * Turns the desktop app's reading of a hand-tracked plan through the vendor's
 * own CLI on or off (Google AI through Antigravity CLI's `agy usage`). There
 * is no key: the CLI reads its own login, which ResetOwl never touches, and
 * holds one per computer, so only one subscription can read from it. In a
 * browser there is no reader, only where to find it.
 */
export function ReadUsageFromCliDialog({
  account,
  provider,
  onClose,
}: {
  account: AccountEntity;
  provider: ManualProviderId;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const now = useNow(60_000);
  const name = PROVIDER_NAMES[provider];
  const cli = cliUsageReader(provider);
  const reader = useUsageReader(account.id, provider);
  const state = reader.state;
  if (!cli) return null;
  const words = { name, cli: cli.name, version: cli.minVersion, command: cli.command };

  const turnOn = () =>
    reader.connect.mutate(null, {
      onSuccess: () => {
        toast.success(t('toasts.usageReaderOn', { name }));
        onClose();
      },
    });
  const turnOff = () =>
    reader.disconnect.mutate(undefined, {
      onSuccess: () => {
        toast.success(t('toasts.usageReaderOff'));
        onClose();
      },
    });

  const ok = state?.status === 'ok' || state?.status === null;
  const status = ok
    ? t('accounts.reader.on', {
        ago: formatResetIn(state.lastReadAt, now, locale) ?? t('accounts.reader.notYet'),
      })
    : state
      ? (state.message ?? t('accounts.reader.failed', { name: cli.name }))
      : reader.available
        ? t('accounts.reader.cli.needs', words)
        : t('accounts.reader.cli.desktopOnly');

  return (
    <DsModal open onOpenChange={(open) => !open && onClose()}>
      <DsModalHeader
        title={t('accounts.reader.title', { name: cli.name })}
        description={t('accounts.reader.cli.description')}
        closeLabel={t('common.close')}
      />
      <DsModalBody className="ds-modal__body--rows">
        <div className="ds-setting-row">
          <div className="ds-setting-row__meta">
            <span className="ds-label-strong">{cli.name}</span>
            <span className="ds-t-sub">{status}</span>
          </div>
          <div className="ds-setting-row__control">
            <DsBadge tone={!state ? 'neutral' : ok ? 'info' : 'negative'}>
              {!state
                ? t('accounts.reader.cli.off')
                : ok
                  ? t('accounts.group.readerOn')
                  : t('accounts.group.readerFailing')}
            </DsBadge>
          </div>
        </div>
        {reader.connect.error && (
          <Alert variant="destructive">
            <AlertDescription>{reader.connect.error.message}</AlertDescription>
          </Alert>
        )}
      </DsModalBody>
      <DsModalFooter
        start={
          state && (
            <DsButton size="text" onClick={turnOff} disabled={reader.disconnect.isPending}>
              {t('accounts.reader.turnOff')}
            </DsButton>
          )
        }
      >
        <DsButton variant="ghost" size="sm" onClick={onClose}>
          {t('common.cancel')}
        </DsButton>
        {reader.available && (
          <DsButton
            variant="primary"
            size="sm"
            onClick={turnOn}
            disabled={reader.connect.isPending}
          >
            {state ? t('accounts.reader.cli.readAgain') : t('accounts.reader.turnOn')}
          </DsButton>
        )}
      </DsModalFooter>
    </DsModal>
  );
}
