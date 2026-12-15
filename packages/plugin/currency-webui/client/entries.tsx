import {
  Badge,
  Button,
  ButtonLabel,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FilterChips,
  SearchBox,
  Skeleton,
  Textarea
} from '@chatluna/ui-kit'
import { CatalogItem, CatalogItems } from '@chatluna/ui-catalog'
import { apiErrorMessage, callAction, toast, useLive, useTranslate } from '@chatluna/ui-client/client'
import {
  IconArrowBackUp,
  IconArrowDownLeft,
  IconArrowUpRight,
  IconClock
} from '@tabler/icons-react'
import * as React from 'react'
import type { CurrencyEntryView, CurrencyMetaView } from '../src'
import { currencyLabel, formatScope, formatTime, friendlySource, stickyToolbarClass } from './common'

const PAGE_SIZE = 50

export function EntriesTab({
  meta,
  initialAccount
}: {
  meta?: CurrencyMetaView
  initialAccount?: string
}) {
  const t = useTranslate('currency')
  const [account, setAccount] = React.useState(initialAccount ?? '')
  const [statusFilter, setStatusFilter] = React.useState<'all' | 'settled' | 'held' | 'refunded'>('all')
  const [page, setPage] = React.useState(0)

  React.useEffect(() => {
    if (initialAccount !== undefined) {
      setAccount(initialAccount)
      setPage(0)
    }
  }, [initialAccount])

  const { data, status } = useLive('currency.entries', {
    ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
    ...(account.trim() ? { account: account.trim() } : {}),
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE
  })

  const [pendingAction, setPendingAction] = React.useState<{ kind: 'undo' | 'refund'; entry: CurrencyEntryView }>()
  const [reason, setReason] = React.useState('')
  const [busy, setBusy] = React.useState(false)

  const total = data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  async function confirmAction() {
    if (!pendingAction) return
    setBusy(true)
    try {
      if (pendingAction.kind === 'refund') {
        await callAction('currency.refund', {
          entryId: pendingAction.entry.id,
          reason: reason.trim() || t('entries.refund')
        })
        toast.success(t('entries.refundSuccess'))
      } else {
        await callAction('currency.reverse', {
          entryId: pendingAction.entry.id,
          reason: reason.trim() || t('entries.undo')
        })
        toast.success(t('entries.undoSuccess'))
      }
      setPendingAction(undefined)
      setReason('')
    } catch (error) {
      toast.error(t('common.actionFailed'), { description: apiErrorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className={stickyToolbarClass}>
        <SearchBox
          value={account}
          onChange={(v) => {
            setAccount(v)
            setPage(0)
          }}
          placeholder={t('entries.searchPlaceholder')}
          clearLabel={t('common.cancel')}
          className="w-64 max-w-full"
        />
        <FilterChips
          label={t('tabs.entries')}
          value={statusFilter}
          onChange={(v) => {
            setStatusFilter(v as 'all' | 'settled' | 'held' | 'refunded')
            setPage(0)
          }}
          options={[
            { value: 'all', label: t('entries.statusAll') },
            { value: 'settled', label: t('entries.statusSettled') },
            { value: 'held', label: t('entries.statusHeld') },
            { value: 'refunded', label: t('entries.statusRefunded') }
          ]}
        />
      </div>

      <div className="flex flex-col gap-4 pb-8">
        {status === 'loading' && !data ? (
          <div className="space-y-2.5">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : (data?.rows.length ?? 0) === 0 ? (
          <EmptyState title={t('entries.empty')} />
        ) : (
          <CatalogItems view="list">
            {data!.rows.map((entry) => {
              const positive = entry.amount > 0
              const curName = currencyLabel(meta, entry.currency)
              const statusLabel =
                entry.status === 'settled'
                  ? t('entries.statusSettled')
                  : entry.status === 'held'
                    ? t('entries.statusHeld')
                    : t('entries.statusRefunded')
              const Icon =
                entry.status === 'held' ? IconClock : positive ? IconArrowDownLeft : IconArrowUpRight

              return (
                <CatalogItem
                  key={entry.id}
                  view="list"
                  icon={Icon}
                  title={`${friendlySource(entry.source, t)} · ${entry.account}`}
                  description={entry.reason || undefined}
                  meta={
                    <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                      <span>{formatTime(entry.createdAt)}</span>
                      {entry.scope ? <span>· {formatScope(entry.scope, t('common.global'))}</span> : null}
                    </span>
                  }
                  badges={
                    <>
                      <Badge
                        variant={positive ? 'secondary' : 'outline'}
                        className={
                          positive
                            ? 'font-mono text-emerald-600 tabular-nums dark:text-emerald-400'
                            : 'font-mono text-rose-600 tabular-nums dark:text-rose-400'
                        }
                      >
                        {positive ? `+${entry.amount}` : entry.amount} {curName}
                      </Badge>
                      {entry.status !== 'settled' ? <Badge variant="outline">{statusLabel}</Badge> : null}
                    </>
                  }
                  actions={
                    meta?.canManage ? (
                      entry.status === 'held' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setPendingAction({ kind: 'refund', entry })
                            setReason('')
                          }}
                        >
                          <IconArrowBackUp className="size-4" />
                          <ButtonLabel>{t('entries.refund')}</ButtonLabel>
                        </Button>
                      ) : entry.status === 'settled' && entry.source !== 'reverse' && entry.amount !== 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setPendingAction({ kind: 'undo', entry })
                            setReason('')
                          }}
                        >
                          <IconArrowBackUp className="size-4" />
                          <ButtonLabel>{t('entries.undo')}</ButtonLabel>
                        </Button>
                      ) : undefined
                    ) : undefined
                  }
                />
              )
            })}
          </CatalogItems>
        )}

        {total > PAGE_SIZE ? (
          <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground">
            <span>{t('entries.pageInfo', { page: page + 1, totalPages, total })}</span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                {t('entries.prevPage')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                {t('entries.nextPage')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <Dialog
        open={pendingAction !== undefined}
        onOpenChange={(next) => {
          if (!next) setPendingAction(undefined)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {pendingAction?.kind === 'refund' ? t('entries.refundTitle') : t('entries.undoTitle')}
            </DialogTitle>
            <DialogDescription>
              {pendingAction?.kind === 'refund' ? t('entries.refundDesc') : t('entries.undoDesc')}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5 py-1">
            <div className="text-sm font-medium">{t('common.reason')}</div>
            <Textarea
              rows={2}
              placeholder={t('common.reasonPlaceholder')}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingAction(undefined)}>
              {t('common.cancel')}
            </Button>
            <Button disabled={busy} onClick={() => void confirmAction()}>
              {t('common.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
