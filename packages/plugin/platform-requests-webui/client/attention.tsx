import { Link } from 'react-router'
import { apiErrorMessage, callAction, toast, useLive, useTranslate } from '@chatluna/ui-client/client'
import { Button, Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@chatluna/ui-kit'
import { KIND_ICON } from './common'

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
    const botInfo = data.bots.find((item) => item.key === botKey)
    const botName = botInfo?.name || request.selfId
    const who = request.username || request.userId
    const KindIcon = KIND_ICON[request.kind]
    const sentence =
      request.kind === 'friend'
        ? t('pending.sentence.friend', { who })
        : t(`pending.sentence.${request.kind}`, { who, guild: request.guildId || '-' })
    return (
      <Item key={request.id} size="sm">
        <ItemMedia variant="icon">
          <KindIcon className="text-amber-600 dark:text-amber-400" />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>{sentence}</ItemTitle>
          <ItemDescription>
            {request.comment ? `${botName} · ${request.comment}` : botName}
          </ItemDescription>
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
