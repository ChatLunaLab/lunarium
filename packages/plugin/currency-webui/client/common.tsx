import { ToggleGroup, ToggleGroupItem } from '@chatluna/ui-kit'
import type { ViewMode } from '@chatluna/ui-catalog'
import { IconLayoutGrid, IconList } from '@tabler/icons-react'
import * as React from 'react'
import type { CurrencyMetaView } from '../src'

export const stickyToolbarClass =
  'sticky top-0 z-10 -mx-(--page-gutter) mb-4 flex flex-wrap items-center gap-2 border-b bg-glass-page/90 px-(--page-gutter) py-2.5 backdrop-blur-md'

export function formatTime(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function currencyLabel(meta: CurrencyMetaView | undefined, name: string): string {
  return meta?.names[name] ?? name
}

export function formatScope(scope: string, globalLabel: string): string {
  if (!scope) return globalLabel
  if (scope.startsWith('guild:')) return scope.slice(6)
  return scope
}

export function friendlySource(
  source: string,
  t: (key: string, params?: Record<string, string | number>) => string
): string {
  if (source === 'admin:webui' || source === 'admin:set') return t('entries.source.adminWebui')
  if (source === 'reverse') return t('entries.source.reverse')
  if (source === 'transfer') return t('entries.source.transfer')
  if (source === 'checkin') return t('entries.source.checkin')
  if (source === 'exchange') return t('entries.source.exchange')
  if (source === 'gain') return t('entries.source.gain')
  if (source === 'hold') return t('entries.source.hold')
  if (source.startsWith('command:')) {
    return t('entries.source.command', { name: source.slice('command:'.length) })
  }
  if (source.startsWith('topup:')) return t('entries.source.topup')
  return source
}

export function ViewToggle({
  view,
  onChange,
  cardLabel,
  listLabel
}: {
  view: ViewMode
  onChange(next: ViewMode): void
  cardLabel: string
  listLabel: string
}) {
  return (
    <ToggleGroup
      value={[view]}
      onValueChange={(next) => {
        const picked = next.find((item) => item === 'card' || item === 'list')
        if (picked !== undefined) onChange(picked)
      }}
      size="sm"
      variant="outline"
    >
      <ToggleGroupItem value="card" aria-label={cardLabel}>
        <IconLayoutGrid className="size-4" />
      </ToggleGroupItem>
      <ToggleGroupItem value="list" aria-label={listLabel}>
        <IconList className="size-4" />
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
