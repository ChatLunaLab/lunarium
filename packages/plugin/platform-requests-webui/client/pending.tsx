import * as React from 'react'
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconCheck, IconX } from '@tabler/icons-react'
import type { PlatformRequest } from 'chatluna-plugin-platform-requests'
import type { PlatformRequestsSnapshot } from '../src/types'

export function PendingTab({ snapshot }: { snapshot: PlatformRequestsSnapshot }) {
  const t = useTranslate('platform-requests')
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
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">{t('pending.empty')}</CardContent>
      </Card>
    )
  }

  return (
    <div className="grid gap-3">
      {snapshot.pending.map((request) => {
        const botKey = `${request.platform}:${request.selfId}`
        const botInfo = snapshot.bots.find((item) => item.key === botKey)
        const applicant = request.username ? `${request.username} (${request.userId})` : request.userId
        const isBusy = busyId === request.id
        return (
          <Card key={request.id}>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{t(`kinds.${request.kind}`)}</Badge>
                <CardTitle className="text-base">{applicant}</CardTitle>
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{request.id}</code>
              </div>
              <Badge variant="outline" className="font-mono text-xs">
                {t('pending.receivingBot')}: {botInfo ? `${botInfo.name} (${botKey})` : botKey}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {request.guildId && (
                <div className="text-xs text-muted-foreground">
                  {t('pending.guild')}: <code className="font-mono">{request.guildId}</code>
                </div>
              )}
              <div className="rounded-md border bg-muted/40 px-3 py-2">
                <div className="mb-1 text-xs text-muted-foreground">{t('pending.comment')}</div>
                <p className="whitespace-pre-wrap text-sm">{request.comment || t('pending.emptyComment')}</p>
              </div>
              {snapshot.canManage && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="min-w-56 flex-1"
                    value={notes[request.id] ?? ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [request.id]: e.target.value }))}
                    placeholder={t('pending.notePlaceholder')}
                  />
                  <Button size="sm" disabled={isBusy} onClick={() => void settle(request, true)}>
                    <IconCheck className="size-4" />
                    {t('pending.approve')}
                  </Button>
                  <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void settle(request, false)}>
                    <IconX className="size-4" />
                    {t('pending.reject')}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}
