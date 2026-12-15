import * as React from 'react'
import { cn } from '@chatluna/ui-kit'
import { IconRobot } from '@tabler/icons-react'
import type { BotOptionView } from '../src/types'

export const stickyToolbarClass =
  'sticky top-0 z-10 -mx-(--page-gutter) flex flex-wrap items-center gap-2 bg-glass-page px-(--page-gutter) py-3 backdrop-blur-glass'

export function slugifyId(input: string, prefix: string): string {
  const ascii = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (ascii) return ascii
  return `${prefix}-${Date.now().toString(36)}`
}

export function BotAvatar({
  bot,
  size = 20,
  className
}: {
  bot?: Pick<BotOptionView, 'name' | 'avatar' | 'online'> | undefined
  size?: number
  className?: string
}) {
  const [failed, setFailed] = React.useState(false)
  const src = failed ? undefined : bot?.avatar
  return (
    <span
      style={{ width: size, height: size }}
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-muted-foreground',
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

export function BotAvatarStack({
  botKeys,
  bots,
  max = 4
}: {
  botKeys: readonly string[]
  bots: readonly BotOptionView[]
  max?: number
}) {
  const visible = botKeys.slice(0, max)
  const overflow = botKeys.length - visible.length
  const title = botKeys
    .map((key) => {
      const info = bots.find((item) => item.key === key)
      return info ? `${info.name} (${key})` : key
    })
    .join('、')
  return (
    <span className="inline-flex shrink-0 items-center -space-x-1.5" title={title}>
      {visible.map((key) => (
        <BotAvatar
          key={key}
          bot={bots.find((item) => item.key === key)}
          size={22}
          className="ring-2 ring-background"
        />
      ))}
      {overflow > 0 && (
        <span className="inline-flex size-[22px] items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-background tabular-nums">
          +{overflow}
        </span>
      )}
    </span>
  )
}
