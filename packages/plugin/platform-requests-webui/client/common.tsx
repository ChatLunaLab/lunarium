import * as React from 'react'
import { cn } from '@chatluna/ui-kit'
import {
  IconBan,
  IconCheck,
  IconEyeOff,
  IconMessageForward,
  IconRobot,
  IconUserPlus,
  IconUsersGroup,
  IconUsersPlus
} from '@tabler/icons-react'
import type { PlatformRequestAction, PlatformRequestKind } from 'chatluna-plugin-platform-requests'
import type { RequestBotOptionView } from '../src/types'

export const ALL_KINDS: readonly PlatformRequestKind[] = ['friend', 'guild-invite', 'guild-member']
export const ALL_ACTIONS: readonly PlatformRequestAction[] = ['agent', 'approve', 'reject', 'ignore']

export const stickyToolbarClass =
  'sticky top-0 z-10 -mx-(--page-gutter) flex flex-wrap items-center gap-2 bg-glass-page px-(--page-gutter) py-3 backdrop-blur-glass'

export const KIND_ICON: Readonly<Record<PlatformRequestKind, typeof IconUserPlus>> = {
  friend: IconUserPlus,
  'guild-invite': IconUsersPlus,
  'guild-member': IconUsersGroup
}

export const ACTION_ICON: Readonly<Record<PlatformRequestAction, typeof IconCheck>> = {
  agent: IconMessageForward,
  approve: IconCheck,
  reject: IconBan,
  ignore: IconEyeOff
}

export const ACTION_TONE: Readonly<Record<PlatformRequestAction, string>> = {
  agent: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  approve: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  reject: 'bg-destructive/12 text-destructive',
  ignore: 'bg-muted text-muted-foreground'
}

export const ACTION_BADGE: Readonly<
  Record<PlatformRequestAction, { variant: 'secondary' | 'outline' | 'destructive'; className?: string }>
> = {
  agent: { variant: 'outline', className: 'border-amber-500/40 text-amber-700 dark:text-amber-300' },
  approve: { variant: 'secondary' },
  reject: { variant: 'destructive' },
  ignore: { variant: 'outline', className: 'text-muted-foreground' }
}

export function BotAvatar({
  bot,
  size = 18,
  className
}: {
  bot?: Pick<RequestBotOptionView, 'name' | 'avatar' | 'online'> | undefined
  size?: number
  className?: string
}) {
  const [failed, setFailed] = React.useState(false)
  const src = failed ? undefined : bot?.avatar
  return (
    <span
      style={{ width: size, height: size }}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-muted-foreground',
        className
      )}
    >
      {src ? (
        <img
          src={src}
          alt={bot?.name ?? ''}
          className="size-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <IconRobot className="size-3" />
      )}
    </span>
  )
}

export function BotInline({
  botKey,
  bots,
  fallbackLabel,
  className
}: {
  botKey: string
  bots: readonly RequestBotOptionView[]
  fallbackLabel?: string
  className?: string
}) {
  const bot = bots.find((item) => item.key === botKey)
  const label = bot?.name || fallbackLabel || botKey
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)} title={botKey}>
      <BotAvatar bot={bot} size={18} />
      <span className="truncate">{label}</span>
    </span>
  )
}
