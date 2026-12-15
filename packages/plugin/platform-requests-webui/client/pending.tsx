import * as React from 'react'
import { Button, EmptyState, FilterChips, Input, matchesQuery, SearchBox } from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import type { PlatformRequest, PlatformRequestKind } from 'chatluna-plugin-platform-requests'
import type { PlatformRequestsSnapshot } from '../src/types'
import { ALL_KINDS, BotInline, KIND_ICON, stickyToolbarClass } from './common'

type KindFilter = 'all' | PlatformRequestKind

export function PendingTab({ snapshot }: { snapshot: PlatformRequestsSnapshot }) {
  const t = useTranslate('platform-requests')
  const [query, setQuery] = React.useState('')
  const [kindFilter, setKindFilter] = React.useState<KindFilter>('all')
  const [notes, setNotes] = React.useState<Record<string, string>>({})
  const [busyId, setBusyId] = React.useState<string>()

  const settle = async (request: PlatformRequest, approve: boolean) => {
    setBusyId(request.id)
    try {
      const result = await callAction('platform-requests.handle', {
        requestId: request.id,
        approve,
        comment: notes[request.id] ?? ''
      })
      if (!result.ok) {
        toast.error(result.message)
        return
      }
      toast.success(t(approve ? 'pending.approved' : 'pending.rejected'))
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusyId(undefined)
    }
  }

  if (snapshot.pending.length === 0) {
    return (
      <div className="pt-4">
        <EmptyState title={t('pending.emptyTitle')} hint={t('pending.emptyHint')} />
      </div>
    )
  }

  const searched = snapshot.pending.filter((item) => {
    const bot = snapshot.bots.find((b) => b.key === `${item.platform}:${item.selfId}`)
    return matchesQuery(query, item.username, item.userId, item.guildId, item.comment, bot?.name, item.selfId)
  })
  const visible = searched.filter((item) => kindFilter === 'all' || item.kind === kindFilter)

  return (
    <div className="space-y-3">
      <div className={stickyToolbarClass}>
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t('pending.search')}
          clearLabel={t('common.clear')}
        />
        <FilterChips<KindFilter>
          label={t('pending.filter')}
          value={kindFilter}
          options={(['all', ...ALL_KINDS] satisfies KindFilter[]).map((value) => ({
            value,
            label: value === 'all' ? t('common.all') : t(`kinds.${value}`),
            count: value === 'all' ? searched.length : searched.filter((item) => item.kind === value).length
          }))}
          onChange={setKindFilter}
        />
      </div>

      {visible.length === 0 ? (
        <EmptyState art="search" title={t('common.noMatch')} />
      ) : (
        <div className="max-w-3xl space-y-3">
          {visible.map((request) => {
            const botKey = `${request.platform}:${request.selfId}`
            const who = request.username ? `${request.username} (${request.userId})` : request.userId
            const KindIcon = KIND_ICON[request.kind]
            const isBusy = busyId === request.id
            const sentence =
              request.kind === 'friend'
                ? t('pending.sentence.friend', { who })
                : t(`pending.sentence.${request.kind}`, { who, guild: request.guildId || '-' })
            return (
              <div key={request.id} className="space-y-3 rounded-lg border p-4">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    <KindIcon className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-medium text-foreground">{sentence}</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <BotInline botKey={botKey} bots={snapshot.bots} />
                      <span>{t(`kinds.${request.kind}`)}</span>
                    </div>
                  </div>
                </div>

                {request.comment && (
                  <p className="border-l-2 border-border pl-3 text-sm whitespace-pre-wrap text-muted-foreground">
                    {request.comment}
                  </p>
                )}

                {snapshot.canManage && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <Input
                      className="h-(--control-height-sm) min-w-48 flex-1 rounded-md text-xs"
                      value={notes[request.id] ?? ''}
                      onChange={(event) => setNotes((prev) => ({ ...prev, [request.id]: event.target.value }))}
                      placeholder={t('pending.notePlaceholder')}
                    />
                    <Button size="sm" disabled={isBusy} onClick={() => void settle(request, true)}>
                      {t('pending.approve')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      disabled={isBusy}
                      onClick={() => void settle(request, false)}
                    >
                      {t('pending.reject')}
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
