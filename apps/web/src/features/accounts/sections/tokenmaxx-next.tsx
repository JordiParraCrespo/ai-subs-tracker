import {
  DsAvatar,
  DsButton,
  DsCard,
  DsCardHeader,
  DsCardRow,
  Skeleton,
} from '@flama/design-system-web';
import { useAccounts } from '@flama/frontend-consumer/react';
import { useNow } from '@flama/react-hooks';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { WindowUse } from '../components/window-use';
import { useResetIn } from '../hooks/use-reset-in';
import { pickCandidates, tokenmaxxRows } from '../lib/tokenmaxx-model';

/**
 * Tokenmaxx's pick on the overview: the account to use next, with this
 * week's and this session's use side by side, and the way to the full queue.
 */
export function TokenmaxxNext() {
  const { t } = useTranslation();
  const now = useNow(60_000);
  const resetIn = useResetIn();
  const navigate = useNavigate();
  const { data: accounts } = useAccounts();
  // Until the accounts arrive, "nothing usable" would be a false claim.
  if (!accounts) return <Skeleton className="h-60 w-full" />;
  const [pick] = pickCandidates(tokenmaxxRows(accounts, new Date(now)), {
    goal: 'expiring',
    minLeft: 0,
  });

  return (
    <DsCard>
      <DsCardHeader
        title={t('accounts.tm.useNext')}
        action={
          <DsButton size="text" onClick={() => navigate({ to: '/tokenmaxx' })}>
            {t('accounts.tm.next.open')}
          </DsButton>
        }
      />
      {pick ? (
        <>
          <DsCardRow
            leading={<DsAvatar initials={pick.initials} color={pick.color} size={32} />}
            title={pick.name}
            subtitle={t('accounts.tm.pickLine', {
              left: `${Math.round(pick.left)}%`,
              when: resetIn(pick.hours),
            })}
          />
          <div className="px-5 pt-1 pb-5">
            <WindowUse week={pick.used} session={pick.session} />
          </div>
        </>
      ) : (
        <p className="ds-text-label ds-muted px-5 py-4">{t('accounts.tokenmaxx.nothingUsable')}</p>
      )}
    </DsCard>
  );
}
