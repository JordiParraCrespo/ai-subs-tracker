import { DsAvatar, DsCard, DsCardHeader, DsCardRow } from '@flama/design-system-web';
import { useAccounts } from '@flama/frontend-consumer/react';
import { useNow } from '@flama/react-hooks';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { tokenmaxxSkipped } from '../lib/tokenmaxx-model';

/**
 * The accounts the person tracks that the queue cannot rank, each with the
 * reason, so a login never drops out of Tokenmaxx without a word. Each row
 * opens its provider's page, where the sign-in or the reading is fixed.
 */
export function TokenmaxxSkipped() {
  const { t } = useTranslation();
  const now = useNow(60_000);
  const { data: accounts = [] } = useAccounts();
  const skipped = tokenmaxxSkipped(accounts, new Date(now));
  if (!skipped.length) return null;

  return (
    <DsCard>
      <DsCardHeader title={t('accounts.tm.skipped.title')} />
      {skipped.map((row) => (
        <Link
          key={row.account.id}
          to="/accounts/$provider"
          params={{ provider: row.account.provider }}
          className="contents"
        >
          <DsCardRow
            leading={<DsAvatar initials={row.initials} color={row.color} size={32} />}
            title={row.name}
            subtitle={`${row.account.displayName} · ${t(`accounts.tm.skipped.reason.${row.reason}`)}`}
            value={row.session === null ? undefined : `${Math.round(row.session)}%`}
            subvalue={row.session === null ? undefined : t('accounts.tm.sessionUsed')}
          />
        </Link>
      ))}
    </DsCard>
  );
}
