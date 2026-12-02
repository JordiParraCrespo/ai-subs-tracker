import { useTranslation } from 'react-i18next';

/**
 * "Used this week" beside "Used this session": the two limit windows an
 * account is read against, each with its own label so they are never
 * confused. A plan with no session window says "weekly only".
 */
export function WindowUse({ week, session }: { week: number; session: number | null }) {
  const { t } = useTranslation();
  const windows = [
    { key: 'week', label: t('accounts.tm.weekUsed'), sub: t('accounts.tm.weekWindow'), used: week },
    {
      key: 'session',
      label: t('accounts.tm.sessionUsed'),
      sub: session === null ? t('accounts.tm.noSession') : t('accounts.tm.sessionWindow'),
      used: session,
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-4">
      {windows.map((window) => (
        <div key={window.key} className="flex min-w-0 flex-col gap-1.5">
          <span className="ds-text-label">{window.label}</span>
          <span className="ds-label-strong">
            {window.used === null ? '—' : `${Math.round(window.used)}%`}
          </span>
          <div className="ds-meter">
            {window.used !== null && (
              <div
                className="ds-meter__fill ds-meter__fill--accent"
                data-hot={window.used >= 95 ? '' : undefined}
                // oxlint-disable-next-line no-inline-styles -- the fill is the reading
                style={{ width: `${window.used.toFixed(1)}%` }}
              />
            )}
          </div>
          {/* Inherits the card's colour, so it reads on the promo card too. */}
          <span className="ds-text-label opacity-70">{window.sub}</span>
        </div>
      ))}
    </div>
  );
}
