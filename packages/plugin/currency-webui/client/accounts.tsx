import {
  Badge,
  Button,
  ButtonLabel,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FilterChips,
  Input,
  resourceGridClass,
  SearchBox,
  SettingRow,
  Skeleton,
  Textarea
} from '@chatluna/ui-kit'
import { CatalogItem, CatalogItems, type ViewMode } from '@chatluna/ui-catalog'
import { apiErrorMessage, callAction, toast, useLive, useTranslate } from '@chatluna/ui-client/client'
import {
  IconArrowDownLeft,
  IconArrowUpRight,
  IconCoins,
  IconEdit,
  IconHistory,
  IconMinus,
  IconPlus,
  IconUser
} from '@tabler/icons-react'
import * as React from 'react'
import type { CurrencyMetaView } from '../src'
import { currencyLabel, formatScope, stickyToolbarClass, ViewToggle } from './common'

export type AdjustMode = 'grant' | 'deduct' | 'set'

export interface AdjustTarget {
  mode: AdjustMode
  account?: string
  currency?: string
  scope?: string
  currentValue?: number
}

export function AdjustBalanceDialog({
  target,
  meta,
  onClose
}: {
  target?: AdjustTarget
  meta?: CurrencyMetaView
  onClose(): void
}) {
  const t = useTranslate('currency')
  const [mode, setMode] = React.useState<AdjustMode>('grant')
  const [account, setAccount] = React.useState('')
  const [currency, setCurrency] = React.useState('')
  const [scope, setScope] = React.useState('')
  const [amount, setAmount] = React.useState('100')
  const [reason, setReason] = React.useState('')
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    if (!target) return
    setMode(target.mode)
    setAccount(target.account ?? '')
    setCurrency(target.currency ?? meta?.defaultCurrency ?? 'default')
    setScope(target.scope ?? '')
    setAmount(target.mode === 'set' ? String(target.currentValue ?? 0) : '100')
    setReason('')
  }, [target, meta?.defaultCurrency])

  const currencyOptions = React.useMemo(() => {
    const codes = new Set<string>()
    if (meta?.defaultCurrency) codes.add(meta.defaultCurrency)
    for (const code of Object.keys(meta?.names ?? {})) codes.add(code)
    if (currency) codes.add(currency)
    return [...codes]
  }, [meta?.defaultCurrency, meta?.names, currency])

  async function submit() {
    const acc = account.trim()
    const num = Number(amount)
    if (!acc || !Number.isSafeInteger(num)) return
    if (mode !== 'set' && num <= 0) return
    if (mode === 'set' && num < 0) return

    const finalReason =
      reason.trim() ||
      (mode === 'grant' ? t('accounts.grant') : mode === 'deduct' ? t('accounts.deduct') : t('accounts.set'))

    setBusy(true)
    try {
      if (mode === 'grant') {
        await callAction('currency.grant', {
          account: acc,
          amount: num,
          currency: currency.trim() || undefined,
          scope: scope.trim() || undefined,
          reason: finalReason
        })
        toast.success(t('accounts.grantSuccess'))
      } else if (mode === 'deduct') {
        await callAction('currency.deduct', {
          account: acc,
          amount: num,
          currency: currency.trim() || undefined,
          scope: scope.trim() || undefined,
          reason: finalReason
        })
        toast.success(t('accounts.deductSuccess'))
      } else {
        await callAction('currency.set', {
          account: acc,
          value: num,
          currency: currency.trim() || undefined,
          scope: scope.trim() || undefined,
          reason: finalReason
        })
        toast.success(t('accounts.setSuccess'))
      }
      onClose()
    } catch (error) {
      toast.error(t('common.actionFailed'), { description: apiErrorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  const title =
    mode === 'grant'
      ? t('accounts.grantTitle')
      : mode === 'deduct'
        ? t('accounts.deductTitle')
        : t('accounts.setTitle')

  return (
    <Dialog
      open={target !== undefined}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <FilterChips
            label={t('accounts.adjustTitle')}
            value={mode}
            onChange={(v) => setMode(v as AdjustMode)}
            options={[
              { value: 'grant', label: t('accounts.grant') },
              { value: 'deduct', label: t('accounts.deduct') },
              { value: 'set', label: t('accounts.set') }
            ]}
          />

          <SettingRow title={t('common.account')}>
            <Input
              className="w-56 font-mono text-sm"
              placeholder={t('common.accountPlaceholder')}
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            />
          </SettingRow>

          <SettingRow title={t('common.currency')}>
            <select
              className="h-8 w-56 rounded-md border bg-background px-2.5 text-sm"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {currencyOptions.map((code) => (
                <option key={code} value={code}>
                  {currencyLabel(meta, code)} ({code})
                </option>
              ))}
            </select>
          </SettingRow>

          <SettingRow title={mode === 'set' ? t('accounts.newBalance') : t('common.amount')}>
            <Input
              type="number"
              min={mode === 'set' ? 0 : 1}
              className="w-56 tabular-nums"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </SettingRow>

          {meta?.scope === 'guild' || scope ? (
            <SettingRow title={t('common.scope')}>
              <Input
                className="w-56 font-mono text-sm"
                placeholder={t('common.global')}
                value={scope}
                onChange={(e) => setScope(e.target.value)}
              />
            </SettingRow>
          ) : null}

          <div className="space-y-1.5">
            <div className="text-sm font-medium">{t('common.reason')}</div>
            <Textarea
              rows={2}
              placeholder={t('common.reasonPlaceholder')}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={busy || !account.trim() || amount === ''} onClick={() => void submit()}>
            {t('common.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AccountsTab({
  meta,
  onAdjust,
  onViewHistory
}: {
  meta?: CurrencyMetaView
  onAdjust(target: AdjustTarget): void
  onViewHistory(account: string): void
}) {
  const t = useTranslate('currency')
  const [query, setQuery] = React.useState('')
  const [currencyFilter, setCurrencyFilter] = React.useState('all')
  const [view, setView] = React.useState<ViewMode>('list')

  const { data: overview } = useLive('currency.overview')
  const { data: snapshot, status } = useLive('currency.accounts', { q: query })

  const flow7d = overview?.flows.find((f) => f.days === 7)
  const inflow7d = (flow7d?.rows ?? []).reduce((sum, r) => sum + r.inflow, 0)
  const outflow7d = (flow7d?.rows ?? []).reduce((sum, r) => sum + r.outflow, 0)

  const currencyCodes = React.useMemo(() => {
    const set = new Set<string>()
    for (const row of overview?.circulation ?? []) set.add(row.currency)
    for (const acc of snapshot?.accounts ?? []) {
      for (const b of acc.balances) set.add(b.currency)
    }
    return [...set]
  }, [overview?.circulation, snapshot?.accounts])

  const filteredAccounts = React.useMemo(() => {
    const list = snapshot?.accounts ?? []
    if (currencyFilter === 'all') return list
    return list.filter((acc) => acc.balances.some((b) => b.currency === currencyFilter))
  }, [snapshot?.accounts, currencyFilter])

  return (
    <div>
      <div className={stickyToolbarClass}>
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t('accounts.searchPlaceholder')}
          clearLabel={t('common.cancel')}
          className="w-64 max-w-full"
        />
        {currencyCodes.length > 1 ? (
          <FilterChips
            label={t('common.currency')}
            value={currencyFilter}
            onChange={setCurrencyFilter}
            options={[
              { value: 'all', label: t('common.all') },
              ...currencyCodes.map((code) => ({ value: code, label: currencyLabel(meta, code) }))
            ]}
          />
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <ViewToggle
            view={view}
            onChange={setView}
            cardLabel={t('common.cardView')}
            listLabel={t('common.listView')}
          />
        </div>
      </div>

      <div className="flex flex-col gap-5 pb-8">
        {(overview?.circulation.length ?? 0) > 0 || inflow7d > 0 || outflow7d > 0 ? (
          <div className={resourceGridClass}>
            {(overview?.circulation ?? []).map((row) => (
              <Card key={`${row.scope}:${row.currency}`}>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                    <IconCoins className="size-4" />
                    <span>{currencyLabel(meta, row.currency)}</span>
                  </CardTitle>
                  {row.scope ? (
                    <Badge variant="outline">{formatScope(row.scope, t('common.global'))}</Badge>
                  ) : null}
                </CardHeader>
                <CardContent className="flex items-baseline justify-between">
                  <span className="text-2xl font-semibold tracking-tight tabular-nums">{row.total}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {t('accounts.holdersCount', { count: row.accounts })}
                  </span>
                </CardContent>
              </Card>
            ))}

            {inflow7d > 0 || outflow7d > 0 ? (
              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                    {inflow7d >= outflow7d ? (
                      <IconArrowDownLeft className="size-4 text-emerald-500" />
                    ) : (
                      <IconArrowUpRight className="size-4 text-rose-500" />
                    )}
                    <span>{t('accounts.recent7d')}</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex items-baseline justify-between gap-2">
                  <span className="text-2xl font-semibold tracking-tight tabular-nums">
                    {inflow7d - outflow7d >= 0 ? `+${inflow7d - outflow7d}` : inflow7d - outflow7d}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {t('accounts.recent7dDetail', { inflow: inflow7d, outflow: outflow7d })}
                  </span>
                </CardContent>
              </Card>
            ) : null}
          </div>
        ) : null}

        {status === 'loading' && !snapshot ? (
          <div className="space-y-2.5">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : filteredAccounts.length === 0 ? (
          <EmptyState
            title={t('accounts.empty')}
            hint={meta?.canManage ? t('accounts.emptyDesc') : undefined}
          />
        ) : (
          <CatalogItems view={view}>
            {filteredAccounts.map((acc) => {
              const primary = acc.balances[0]
              return (
                <CatalogItem
                  key={acc.account}
                  view={view}
                  icon={IconUser}
                  title={acc.label ?? acc.account}
                  description={acc.label ? acc.account : undefined}
                  badges={
                    acc.balances.length === 0 ? (
                      <Badge variant="outline">{t('accounts.noBalance')}</Badge>
                    ) : (
                      acc.balances.map((b) => (
                        <Badge key={`${b.scope}:${b.currency}`} variant="secondary" className="tabular-nums">
                          {currencyLabel(meta, b.currency)} {b.value}
                          {b.scope ? ` · ${formatScope(b.scope, t('common.global'))}` : ''}
                        </Badge>
                      ))
                    )
                  }
                  actions={
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onViewHistory(acc.account)}
                        title={t('accounts.viewHistory')}
                      >
                        <IconHistory className="size-4" />
                        <ButtonLabel>{t('accounts.viewHistory')}</ButtonLabel>
                      </Button>
                      {meta?.canManage ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              onAdjust({
                                mode: 'grant',
                                account: acc.account,
                                currency: primary?.currency ?? meta.defaultCurrency,
                                scope: primary?.scope ?? ''
                              })
                            }
                          >
                            <IconPlus className="size-4" />
                            <ButtonLabel>{t('accounts.grant')}</ButtonLabel>
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              onAdjust({
                                mode: 'deduct',
                                account: acc.account,
                                currency: primary?.currency ?? meta.defaultCurrency,
                                scope: primary?.scope ?? ''
                              })
                            }
                          >
                            <IconMinus className="size-4" />
                            <ButtonLabel>{t('accounts.deduct')}</ButtonLabel>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              onAdjust({
                                mode: 'set',
                                account: acc.account,
                                currency: primary?.currency ?? meta.defaultCurrency,
                                scope: primary?.scope ?? '',
                                currentValue: primary?.value ?? 0
                              })
                            }
                          >
                            <IconEdit className="size-4" />
                            <ButtonLabel>{t('accounts.set')}</ButtonLabel>
                          </Button>
                        </>
                      ) : null}
                    </div>
                  }
                />
              )
            })}
          </CatalogItems>
        )}
      </div>
    </div>
  )
}
