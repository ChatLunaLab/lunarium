import * as React from 'react'
import { Avatar, AvatarFallback, AvatarImage, Picker, type PickerGroup, type PickerItem } from '@chatluna/ui-kit'
import { useTranslate } from '@chatluna/ui-client/client'
import {
  controlTextClass,
  controlWidthClass,
  extensionProps,
  type SchemaRendererProps
} from '@chatluna/ui-schema-form/client'
import { IconCrown, IconPencil, IconSelector, IconUser, IconUsersGroup } from '@tabler/icons-react'
import type { DestinationOption } from 'chatluna-plugin-platform-requests'

const CUSTOM_GROUP = 'custom'

/** What the server attaches to each destination option in `meta.extra` (`buildDestinationSchema`). */
interface DestinationExtra {
  group?: DestinationOption['kind']
  title?: string
  detail?: string
  avatar?: string
}

/** The 审核会话 field: the server's per-bot destination union, shown as a grouped, searchable picker. */
export function DestinationField(props: SchemaRendererProps) {
  const t = useTranslate('platform-requests')
  const [open, setOpen] = React.useState(false)
  const groups: PickerGroup[] = [
    { id: 'owner', label: t('destination.owner'), icon: <IconCrown className="size-4" /> },
    { id: 'direct', label: t('destination.direct'), icon: <IconUser className="size-4" /> },
    { id: 'guild', label: t('destination.guild'), icon: <IconUsersGroup className="size-4" /> },
    { id: CUSTOM_GROUP, label: t('destination.custom'), icon: <IconPencil className="size-4" /> }
  ]
  const items = (props.schema.list ?? []).flatMap((option) => itemOf(option, groups))
  const current = typeof props.value === 'string' && props.value !== '' ? props.value : undefined
  const item = items.find((entry) => entry.value === current)
  const icon = item?.icon ?? groups.find((entry) => entry.id === CUSTOM_GROUP)?.icon
  return extensionProps(
    props,
    <Picker
      groups={groups}
      items={items}
      selected={current === undefined ? [] : [current]}
      placeholder={t('destination.search')}
      empty={t('common.noMatch')}
      customItem={(query) => ({ value: query, label: query, group: CUSTOM_GROUP, detail: t('destination.customHint') })}
      open={open}
      onOpenChange={setOpen}
      onSelect={(next) => {
        props.onChange(next)
        setOpen(false)
      }}
      trigger={
        <button
          type="button"
          id={props.path}
          title={current}
          className={`flex h-8 items-center gap-2 rounded-lg border border-input bg-control px-2.5 text-left outline-none transition-colors hover:border-muted-foreground/60 focus-visible:border-primary ${controlWidthClass} ${controlTextClass}`}
        >
          {current !== undefined && (
            <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
              {icon}
            </span>
          )}
          <span className={`min-w-0 flex-1 truncate ${current === undefined ? 'text-muted-foreground' : ''}`}>
            {item?.label ?? current ?? t('destination.none')}
          </span>
          <IconSelector className="size-4 shrink-0 text-muted-foreground" />
        </button>
      }
    />
  )
}

/** A known destination as a picker row; the manual-entry `string` branch is replaced by the picker's custom item. */
function itemOf(
  option: NonNullable<SchemaRendererProps['schema']['list']>[number],
  groups: PickerGroup[]
): PickerItem[] {
  if (option.type !== 'const' || typeof option.value !== 'string') return []
  const extra: DestinationExtra = option.meta?.extra ?? {}
  const group = extra.group ?? 'guild'
  const fallback = groups.find((entry) => entry.id === group)?.icon
  return [
    {
      value: option.value,
      label: extra.title ?? option.value,
      group,
      detail: extra.detail,
      icon: extra.avatar ? <PeerAvatar src={extra.avatar} fallback={fallback} /> : fallback
    }
  ]
}

/** A peer's avatar at icon size; the kind icon shows while it loads or when the image fails. */
function PeerAvatar({ src, fallback }: { src: string; fallback: React.ReactNode }) {
  return (
    <Avatar size="sm" className="size-5">
      <AvatarImage src={src} alt="" referrerPolicy="no-referrer" />
      <AvatarFallback>{fallback}</AvatarFallback>
    </Avatar>
  )
}
