import * as React from 'react'
import {
  Badge,
  Button,
  Checkbox,
  cn,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  SearchBox,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton
} from '@chatluna/ui-kit'
import { useTranslate } from '@chatluna/ui-client/client'
import {
  IconAddressBook,
  IconArrowLeft,
  IconCheck,
  IconLoader2,
  IconUser,
  IconUsersGroup,
  IconX
} from '@tabler/icons-react'
import type { BotOptionView } from '../src/types'
import { BotAvatar } from './common'
import { type DirectoryItem, fetchDirectoryList, seedDirectoryProfile, useDirectoryProfile } from './directory'

export interface PickedEntity {
  readonly kind: 'guild' | 'user'
  readonly platform: string
  readonly id: string
  readonly selfId?: string | undefined
  readonly name?: string | undefined
  readonly avatar?: string | undefined
}

export function EntityAvatar({
  kind,
  avatar,
  name,
  size = 20
}: {
  kind: 'guild' | 'user'
  avatar?: string | undefined
  name?: string | undefined
  size?: number
}) {
  const [failed, setFailed] = React.useState(false)
  const src = failed ? undefined : avatar
  const Icon = kind === 'guild' ? IconUsersGroup : IconUser
  return (
    <span
      style={{ width: size, height: size }}
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden bg-muted text-muted-foreground',
        kind === 'guild' ? 'rounded-md' : 'rounded-full'
      )}
    >
      {src ? (
        <img src={src} alt={name ?? ''} className="size-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <Icon className="size-3" />
      )}
    </span>
  )
}

export function EntityChip({
  kind,
  platform,
  id,
  selfId,
  bots,
  showBot = false,
  onRemove
}: {
  kind: 'guild' | 'user'
  platform: string
  id: string
  selfId?: string | undefined
  bots: readonly BotOptionView[]
  showBot?: boolean
  onRemove?: (() => void) | undefined
}) {
  const profile = useDirectoryProfile(kind, platform, id, bots, selfId)
  const botInfo = selfId ? bots.find((b) => b.platform === platform && b.selfId === selfId) : undefined
  const label = profile?.name || id
  const tooltip = selfId ? `${platform}:${selfId}:${id}` : `${platform}:${id}`
  return (
    <span
      title={tooltip}
      className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/40 py-1 pr-1.5 pl-1.5 text-xs text-foreground"
    >
      <EntityAvatar kind={kind} avatar={profile?.avatar} name={label} size={16} />
      <span className="max-w-44 truncate font-medium">{label}</span>
      {showBot && botInfo && <span className="truncate text-[11px] text-muted-foreground">· {botInfo.name}</span>}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <IconX className="size-3" />
        </button>
      )}
    </span>
  )
}

type UserSource = 'friends' | 'members'

export function DirectoryPickerDialog({
  kind,
  mode = 'multiple',
  title,
  bots,
  initial,
  includeSelfId = false,
  onConfirm,
  onClose
}: {
  kind: 'guild' | 'user'
  mode?: 'single' | 'multiple'
  title: string
  bots: readonly BotOptionView[]
  initial: readonly PickedEntity[]
  includeSelfId?: boolean
  onConfirm(picked: PickedEntity[]): void
  onClose(): void
}) {
  const t = useTranslate('shared-memory')
  const sortedBots = React.useMemo(
    () => [...bots].sort((a, b) => Number(b.online) - Number(a.online)),
    [bots]
  )
  const [botKey, setBotKey] = React.useState(sortedBots[0]?.key ?? '')
  const activeBot = sortedBots.find((item) => item.key === botKey) ?? sortedBots[0]
  const [userSource, setUserSource] = React.useState<UserSource>('friends')
  const [memberGuild, setMemberGuild] = React.useState<DirectoryItem>()
  const [query, setQuery] = React.useState('')
  const [items, setItems] = React.useState<readonly DirectoryItem[]>([])
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string>()
  const [picked, setPicked] = React.useState<PickedEntity[]>([...initial])
  const [bindToBot, setBindToBot] = React.useState(includeSelfId)
  const [manualOpen, setManualOpen] = React.useState(sortedBots.length === 0)
  const [manualPlatform, setManualPlatform] = React.useState(activeBot?.platform ?? '')
  const [manualId, setManualId] = React.useState('')

  const listKind: 'guild' | 'user' =
    kind === 'guild' || (kind === 'user' && userSource === 'members' && !memberGuild) ? 'guild' : 'user'

  React.useEffect(() => {
    if (!activeBot) {
      setItems([])
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setLoading(true)
      setError(undefined)
      void fetchDirectoryList(
        {
          kind: listKind,
          platform: activeBot.platform,
          selfId: activeBot.selfId,
          guildId: listKind === 'user' && userSource === 'members' ? memberGuild?.id : undefined,
          scope: listKind === 'user' && userSource === 'friends' ? 'friends' : undefined,
          query: query.trim() || undefined,
          limit: 80
        },
        controller.signal
      )
        .then((page) => {
          if (controller.signal.aborted) return
          for (const entry of page.items) seedDirectoryProfile(listKind, activeBot.selfId, entry)
          setItems(page.items)
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return
          setError(err instanceof Error ? err.message : String(err))
          setItems([])
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false)
        })
    }, query ? 180 : 0)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [activeBot?.key, listKind, userSource, memberGuild?.id, query])

  const matchesPicked = (entry: PickedEntity, target: PickedEntity) =>
    entry.kind === target.kind &&
    entry.platform === target.platform &&
    entry.id === target.id &&
    (includeSelfId ? entry.selfId === target.selfId : true)

  const toggleItem = (entry: DirectoryItem) => {
    if (!activeBot) return
    if (kind === 'user' && userSource === 'members' && !memberGuild) {
      setMemberGuild(entry)
      setQuery('')
      return
    }
    const candidate: PickedEntity = {
      kind,
      platform: entry.platform || activeBot.platform,
      id: entry.id,
      ...(includeSelfId && bindToBot ? { selfId: activeBot.selfId } : {}),
      name: entry.name,
      avatar: entry.avatar
    }
    if (mode === 'single') {
      onConfirm([candidate])
      return
    }
    setPicked((prev) =>
      prev.some((item) => matchesPicked(item, candidate))
        ? prev.filter((item) => !matchesPicked(item, candidate))
        : [...prev, candidate]
    )
  }

  const addManual = () => {
    const platform = (manualPlatform.trim() || activeBot?.platform || '').trim()
    const id = manualId.trim()
    if (!platform || !id) return
    const candidate: PickedEntity = {
      kind,
      platform,
      id,
      ...(includeSelfId && bindToBot && activeBot ? { selfId: activeBot.selfId } : {})
    }
    if (mode === 'single') {
      onConfirm([candidate])
      return
    }
    setPicked((prev) => (prev.some((item) => matchesPicked(item, candidate)) ? prev : [...prev, candidate]))
    setManualId('')
  }

  const removePicked = (target: PickedEntity) => {
    setPicked((prev) => prev.filter((item) => !matchesPicked(item, target)))
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex h-[min(82dvh,38rem)] max-h-[82dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="border-b px-5 py-3.5 pr-12">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 border-b px-5 py-2.5">
          {sortedBots.length > 0 && (
            <Select
              value={activeBot?.key ?? ''}
              onValueChange={(value) => {
                if (!value) return
                setBotKey(value)
                setMemberGuild(undefined)
                setQuery('')
              }}
            >
              <SelectTrigger size="sm" className="max-w-48">
                <SelectValue>
                  {activeBot && (
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <BotAvatar bot={activeBot} size={16} />
                      <span className="truncate">{activeBot.name}</span>
                    </span>
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {sortedBots.map((bot) => (
                    <SelectItem key={bot.key} value={bot.key}>
                      <span className="inline-flex items-center gap-2">
                        <BotAvatar bot={bot} size={16} />
                        <span>{bot.name}</span>
                        <span className="text-xs text-muted-foreground">{bot.platform}</span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          )}

          {kind === 'user' && sortedBots.length > 0 && (
            <div className="inline-flex rounded-md bg-muted p-0.5">
              <button
                type="button"
                onClick={() => {
                  setUserSource('friends')
                  setMemberGuild(undefined)
                  setQuery('')
                }}
                className={cn(
                  'inline-flex h-[22px] items-center gap-1 rounded-sm px-2 text-xs transition-colors',
                  userSource === 'friends' ? 'bg-background font-medium text-foreground shadow-xs' : 'text-muted-foreground'
                )}
              >
                <IconAddressBook className="size-3.5" />
                {t('picker.friends')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setUserSource('members')
                  setQuery('')
                }}
                className={cn(
                  'inline-flex h-[22px] items-center gap-1 rounded-sm px-2 text-xs transition-colors',
                  userSource === 'members' ? 'bg-background font-medium text-foreground shadow-xs' : 'text-muted-foreground'
                )}
              >
                <IconUsersGroup className="size-3.5" />
                {t('picker.members')}
              </button>
            </div>
          )}

          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder={
              listKind === 'guild' ? t('picker.searchGuilds') : t('picker.searchUsers')
            }
            clearLabel={t('common.clear')}
            className="min-w-40 flex-1 sm:w-auto"
          />
        </div>

        {kind === 'user' && userSource === 'members' && memberGuild && (
          <div className="flex items-center gap-2 border-b bg-muted/25 px-5 py-1.5 text-xs">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                setMemberGuild(undefined)
                setQuery('')
              }}
            >
              <IconArrowLeft className="size-3.5" />
              {t('picker.backToGuilds')}
            </Button>
            <EntityAvatar kind="guild" avatar={memberGuild.avatar} name={memberGuild.name} size={16} />
            <span className="truncate font-medium">{memberGuild.name || memberGuild.id}</span>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
          {sortedBots.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('picker.noBots')}</p>
          ) : loading ? (
            <div className="space-y-2">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          ) : error ? (
            <p className="py-6 text-center text-xs text-muted-foreground">{error}</p>
          ) : items.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('picker.empty')}</p>
          ) : (
            <div className="divide-y overflow-hidden rounded-lg border">
              {items.map((entry) => {
                const isGroupStep = kind === 'user' && userSource === 'members' && !memberGuild
                const candidate: PickedEntity = {
                  kind,
                  platform: entry.platform || activeBot?.platform || '',
                  id: entry.id,
                  ...(includeSelfId && bindToBot && activeBot ? { selfId: activeBot.selfId } : {})
                }
                const selected = !isGroupStep && picked.some((item) => matchesPicked(item, candidate))
                return (
                  <button
                    key={`${entry.platform}:${entry.id}`}
                    type="button"
                    onClick={() => toggleItem(entry)}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors hover:bg-muted/45',
                      selected && 'bg-accent/45'
                    )}
                  >
                    <EntityAvatar kind={listKind} avatar={entry.avatar} name={entry.name} size={22} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-foreground">
                        {entry.name || entry.id}
                      </div>
                      {entry.name && (
                        <div className="truncate font-mono text-[11px] text-muted-foreground">{entry.id}</div>
                      )}
                    </div>
                    {selected && <IconCheck className="size-4 shrink-0 text-primary" />}
                  </button>
                )
              })}
            </div>
          )}

          <div className="mt-3">
            {manualOpen ? (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-2.5">
                <Input
                  className="h-(--control-height-sm) w-24 rounded-md font-mono text-xs"
                  value={manualPlatform}
                  onChange={(event) => setManualPlatform(event.target.value)}
                  placeholder={activeBot?.platform || 'qq'}
                />
                <Input
                  className="h-(--control-height-sm) min-w-36 flex-1 rounded-md font-mono text-xs"
                  value={manualId}
                  onChange={(event) => setManualId(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      addManual()
                    }
                  }}
                  placeholder={kind === 'guild' ? t('groups.guildIdPlaceholder') : t('groups.userIdPlaceholder')}
                />
                <Button type="button" size="sm" variant="outline" onClick={addManual}>
                  {t('common.add')}
                </Button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setManualOpen(true)}
                className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                {t('picker.manualToggle')}
              </button>
            )}
          </div>
        </div>

        {includeSelfId && activeBot && (
          <div className="flex items-center gap-2 border-t px-5 py-2 text-xs text-muted-foreground">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <Checkbox checked={bindToBot} onCheckedChange={(value) => setBindToBot(value === true)} />
              <span>{t('picker.bindToBot', { bot: activeBot.name })}</span>
            </label>
          </div>
        )}

        {mode === 'multiple' && (
          <>
            {picked.length > 0 && (
              <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto border-t px-5 py-2.5">
                {picked.map((item) => (
                  <Badge
                    key={`${item.kind}:${item.platform}:${item.selfId ?? ''}:${item.id}`}
                    variant="secondary"
                    className="gap-1 pr-1 text-xs"
                  >
                    <span>{item.name || item.id}</span>
                    <button
                      type="button"
                      onClick={() => removePicked(item)}
                      className="rounded p-0.5 opacity-70 hover:opacity-100"
                    >
                      <IconX className="size-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
            <DialogFooter className="border-t px-5 py-3">
              <Button type="button" size="sm" variant="outline" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="button" size="sm" onClick={() => onConfirm(picked)}>
                {t('picker.confirm', { count: picked.length })}
              </Button>
            </DialogFooter>
          </>
        )}

        {loading && mode === 'single' && (
          <div className="pointer-events-none sr-only">
            <IconLoader2 />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
