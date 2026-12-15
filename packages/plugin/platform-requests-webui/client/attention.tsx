import { Link } from 'react-router'
import { apiErrorMessage, callAction, toast, useLive, useTranslate } from '@chatluna/ui-client/client'
import { Button, Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@chatluna/ui-kit'
import { IconInbox } from '@tabler/icons-react'

export function PendingRequestsAttention() {
  const t = useTranslate('platform-requests')
  const { data } = useLive('platform-requests.state')
  if (!data || !data.canView || data.pending.length === 0) return null

  const settle = async (requestId: string, approve: boolean) => {
    try {
      const result = await callAction('platform-requests.handle', { requestId, approve })
      if (!result.ok) {
        toast.error(result.message)
        return
      }
      toast.success(t(approve ? 'pending.approved' : 'pending.rejected'))
    } catch (error) {
      toast.error(apiErrorMessage(error))
    }
  }

  return data.pending.slice(0, 5).map((request) => {
    const botKey = `${request.platform}:${request.selfId}`
    const botInfo = data.bots.find((b) => b.key === botKey)
    const botLabel = botInfo ? `${botInfo.name} (${botKey})` : botKey
    const who = request.username ? `${request.username} (${request.userId})` : request.userId
    return (
      <Item key={request.id} size="sm">
        <ItemMedia variant="icon">
          <IconInbox className="text-sky-600 dark:text-sky-400" />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>
            {t('pending.dashboardTitle', {
              bot: botLabel,
              kind: t(`kinds.${request.kind}`),
              who
            })}
          </ItemTitle>
          <ItemDescription>{request.comment || t('pending.emptyComment')}</ItemDescription>
        </ItemContent>
        <ItemActions>
          {data.canManage && (
            <>
              <Button size="sm" onClick={() => void settle(request.id, true)}>
                {t('pending.approve')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void settle(request.id, false)}>
                {t('pending.reject')}
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" render={<Link to="/platform-requests" />}>
            {t('common.more')}
          </Button>
        </ItemActions>
      </Item>
    )
  })
}
