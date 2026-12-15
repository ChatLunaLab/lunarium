import { useLive, useTranslate, type WidgetSize } from '@chatluna/ui-client/client'
import type {} from '../src'

export function CurrencyOverviewWidget({ size }: { size: WidgetSize }) {
  const t = useTranslate('currency')
  const { data: meta } = useLive('currency.meta')
  const { data } = useLive('currency.overview')

  const totalBalance = (data?.circulation ?? []).reduce((sum, row) => sum + row.total, 0)
  const holds = data?.openHolds ?? { count: 0, total: 0 }

  if (size === 'sm') {
    return (
      <div className="flex h-full flex-col">
        <span className="text-3xl leading-tight font-semibold tracking-tight tabular-nums">{totalBalance}</span>
        <span className="text-xs text-muted-foreground">{t('dashboard.totalBalance')}</span>
        {holds.count > 0 ? (
          <span className="mt-auto text-[11px] text-muted-foreground tabular-nums">
            {t('dashboard.pendingHolds')}：{holds.count}
          </span>
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col gap-2 text-sm">
      {(data?.circulation.length ?? 0) === 0 ? (
        <p className="flex flex-1 items-center justify-center text-muted-foreground">{t('dashboard.empty')}</p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y overflow-y-auto">
          {(data?.circulation ?? []).slice(0, 6).map((row) => (
            <li key={`${row.scope}:${row.currency}`} className="flex items-center justify-between py-1.5">
              <span className="truncate">
                {meta?.names[row.currency] ?? row.currency}
                {row.scope ? (
                  <span className="ml-1 text-xs text-muted-foreground">
                    ({row.scope.startsWith('guild:') ? row.scope.slice(6) : row.scope})
                  </span>
                ) : null}
              </span>
              <span className="font-medium tabular-nums">{row.total}</span>
            </li>
          ))}
        </ul>
      )}
      {holds.count > 0 ? (
        <div className="flex items-center justify-between border-t pt-1.5 text-xs text-muted-foreground tabular-nums">
          <span>{t('dashboard.pendingHolds')}</span>
          <span>
            {holds.count} / {holds.total}
          </span>
        </div>
      ) : null}
    </div>
  )
}
