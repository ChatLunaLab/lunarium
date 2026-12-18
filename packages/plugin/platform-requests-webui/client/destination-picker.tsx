import * as React from 'react'
import { Avatar, AvatarFallback, AvatarImage, cn, Picker, type PickerGroup, type PickerItem } from '@chatluna/ui-kit'
import { useTranslate } from '@chatluna/ui-client/client'
import { IconCrown, IconPencil, IconSelector, IconUser, IconUsersGroup } from '@tabler/icons-react'
import type { DestinationOption } from 'chatluna-plugin-platform-requests'

const CUSTOM_GROUP = 'custom'

export interface DestinationChoice {
  readonly value: string
  readonly group: DestinationOption['kind']
  readonly title: string
  readonly detail?: string | undefined
  readonly avatar?: string | undefined
}

export interface DestinationPickerProps {
  choices: readonly DestinationChoice[]
  value: string | undefined
  onChange(next: string): void
  id?: string | undefined
  disabled?: boolean | undefined
  invalid?: boolean | undefined
  loading?: boolean | undefined
  triggerClassName?: string | undefined
}

/** Grouped, searchable destination picker with peer avatars and manual route-key fallback. */
export function DestinationPicker({
  choices,
  value,
  onChange,
  id,
  disabled = false,
  invalid = false,
  loading = false,
  triggerClassName
}: DestinationPickerProps) {
  const t = useTranslate('platform-requests')
  const [open, setOpen] = React.useState(false)
  const groups: PickerGroup[] = [
    { id: 'owner', label: t('destination.owner'), icon: <IconCrown className="size-4" /> },
    { id: 'direct', label: t('destination.direct'), icon: <IconUser className="size-4" /> },
    { id: 'guild', label: t('destination.guild'), icon: <IconUsersGroup className="size-4" /> },
    { id: CUSTOM_GROUP, label: t('destination.custom'), icon: <IconPencil className="size-4" /> }
  ]
  const items: PickerItem[] = choices.map((choice) => {
    const fallback = groupIconOf(groups, choice.group)
    const isOwner = choice.group === 'owner'
    return {
      value: choice.value,
      label: isOwner ? t('destination.owner') : choice.title,
      group: choice.group,
      detail: isOwner ? t('destination.ownerDetail') : choice.detail,
      icon: choice.avatar ? <PeerAvatar src={choice.avatar} fallback={fallback} /> : fallback
    }
  })
  const current = value !== undefined && value !== '' ? value : undefined
  if (current !== undefined && !items.some((entry) => entry.value === current)) {
    const isOwner = current === 'owner'
    items.push({
      value: current,
      label: isOwner ? t('destination.owner') : current,
      group: isOwner ? 'owner' : CUSTOM_GROUP,
      detail: isOwner ? t('destination.ownerDetail') : t('destination.customHint'),
      icon: groupIconOf(groups, isOwner ? 'owner' : CUSTOM_GROUP)
    })
  }
  const item = items.find((entry) => entry.value === current)
  const icon = item?.icon ?? groupIconOf(groups, CUSTOM_GROUP)

  return (
    <Picker
      groups={groups}
      items={items}
      selected={current === undefined ? [] : [current]}
      loading={loading}
      placeholder={t('destination.search')}
      empty={t('common.noMatch')}
      customItem={(query) =>
        query === ''
          ? undefined
          : { value: query, label: query, group: CUSTOM_GROUP, detail: t('destination.customHint') }
      }
      open={!disabled && open}
      onOpenChange={(next) => {
        if (!disabled) setOpen(next)
      }}
      onSelect={(next) => {
        onChange(next)
        setOpen(false)
      }}
      trigger={
        <button
          type="button"
          id={id}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          title={current}
          className={cn(
            'flex h-8 items-center gap-2 rounded-lg border border-input bg-control px-2.5 text-left outline-none transition-colors hover:border-muted-foreground/60 focus-visible:border-primary aria-invalid:border-destructive disabled:pointer-events-none disabled:opacity-50',
            triggerClassName
          )}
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

function groupIconOf(groups: readonly PickerGroup[], id: string): React.ReactNode {
  return groups.find((entry) => entry.id === id)?.icon
}

/** A peer's avatar at icon size; the kind icon shows while it loads or when the image fails. */
function PeerAvatar({ src, fallback }: { src: string; fallback: React.ReactNode }) {
  return (
    <Avatar className="size-5">
      <AvatarImage src={src} alt="" referrerPolicy="no-referrer" />
      <AvatarFallback>{fallback}</AvatarFallback>
    </Avatar>
  )
}
