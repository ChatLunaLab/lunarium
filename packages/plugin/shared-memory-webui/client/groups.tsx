import * as React from 'react'
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Checkbox,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  FieldDescription,
  FieldLabel,
  FieldTitle,
  FilterChips,
  Input,
  matchesQuery,
  SearchBox,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  ToggleGroup,
  ToggleGroupItem
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import {
  IconListCheck,
  IconPlus,
  IconTrash,
  IconUsersGroup,
  IconWorld,
  IconX
} from '@tabler/icons-react'
import type { SharingGroup, SharingTarget, SharingTargetKind } from 'chatluna-plugin-shared-memory'
import type { SharedMemorySnapshot } from '../src/types'
import { BotAvatar, BotAvatarStack, slugifyId, stickyToolbarClass } from './common'

type StatusFilter = 'all' | 'enabled' | 'disabled'
const STATUS_FILTERS: readonly StatusFilter[] = ['all', 'enabled', 'disabled']
const NO_PRESET = '__none__'

export function GroupsTab({ snapshot }: { snapshot: SharedMemorySnapshot }) {
  const t = useTranslate('shared-memory')
  const [query, setQuery] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('all')
  const [editing, setEditing] = React.useState<{ group: SharingGroup; isNew: boolean }>()
  const editable = snapshot.canManage && snapshot.hasDatabase

  const emptyGroup = (): SharingGroup => ({
    id: '',
    name: '',
    enabled: true,
    bots: [],
    preset: '',
    scopeMode: 'explicit',
    targets: [],
    shares: { memory: true, characterMemory: true, impression: true },
    failoverDelivery: false
  })

  const toggleEnabled = async (group: SharingGroup, enabled: boolean) => {
    try {
      await callAction('shared-memory.group.save', { ...group, enabled })
    } catch (error) {
      toast.error(apiErrorMessage(error))
    }
  }

  const searched = snapshot.groups.filter((group) => {
    const botNames = group.bots.map((key) => snapshot.bots.find((b) => b.key === key)?.name ?? key)
    return matchesQuery(query, group.name, group.id, group.preset, ...botNames)
  })
  const visible = searched.filter((group) => {
    if (statusFilter === 'enabled') return group.enabled
    if (statusFilter === 'disabled') return !group.enabled
    return true
  })

  return (
    <div className="space-y-3">
      {!snapshot.hasDatabase && (
        <Alert className="mt-4">
          <AlertDescription>{t('common.noDatabase')}</AlertDescription>
        </Alert>
      )}

      <div className={stickyToolbarClass}>
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t('groups.search')}
          clearLabel={t('common.clear')}
        />
        <FilterChips<StatusFilter>
          label={t('groups.filter')}
          value={statusFilter}
          options={STATUS_FILTERS.map((value) => ({
            value,
            label: t(`groups.filter.${value}`),
            count:
              value === 'all'
                ? searched.length
                : searched.filter((group) => (value === 'enabled' ? group.enabled : !group.enabled)).length
          }))}
          onChange={setStatusFilter}
        />
        {editable && (
          <Button size="sm" className="ml-auto" onClick={() => setEditing({ group: emptyGroup(), isNew: true })}>
            <IconPlus />
            {t('groups.add')}
          </Button>
        )}
      </div>

      {snapshot.groups.length === 0 ? (
        <EmptyState
          title={t('groups.emptyTitle')}
          hint={t('groups.emptyHint')}
          actions={
            editable ? (
              <Button size="sm" onClick={() => setEditing({ group: emptyGroup(), isNew: true })}>
                <IconPlus />
                {t('groups.add')}
              </Button>
            ) : undefined
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState art="search" title={t('common.noMatch')} />
      ) : (
        <div className="divide-y overflow-hidden rounded-lg border">
          {visible.map((group) => {
            const presetName = group.preset
              ? snapshot.presets.find((item) => item.id === group.preset)?.name ?? group.preset
              : undefined
            const sharedParts = [
              group.shares.memory && t('groups.shareMemory'),
              group.shares.characterMemory && t('groups.shareCharacterMemory'),
              group.shares.impression && t('groups.shareImpression')
            ].filter((part): part is string => Boolean(part))
            const scopeSummary =
              group.scopeMode === 'explicit'
                ? t('groups.explicitCount', { count: group.targets.length })
                : t('groups.allMatched')
            const metaParts = [
              t('groups.botCount', { count: group.bots.length }),
              scopeSummary,
              sharedParts.join('、'),
              presetName ? t('groups.presetTag', { name: presetName }) : undefined
            ].filter((part): part is string => Boolean(part))
            const canToggle = editable && group.source === 'database'
            return (
              <div
                key={group.id}
                className={cn(
                  'flex items-center transition-colors hover:bg-muted/45',
                  !group.enabled && 'opacity-65'
                )}
              >
                <button
                  type="button"
                  onClick={() => setEditing({ group, isNew: false })}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left outline-none focus-visible:bg-muted/50"
                >
                  <span
                    className={cn(
                      'flex size-7 shrink-0 items-center justify-center rounded-md',
                      group.enabled
                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    <IconUsersGroup className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {group.name || group.id}
                      </span>
                      {group.failoverDelivery && (
                        <Badge variant="outline" className="hidden text-[11px] sm:inline-flex">
                          {t('groups.failoverShort')}
                        </Badge>
                      )}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{metaParts.join(' · ')}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    {group.bots.length > 0 && <BotAvatarStack botKeys={group.bots} bots={snapshot.bots} />}
                    {group.source === 'config' && (
                      <span className="hidden text-xs text-muted-foreground md:inline">
                        {t('common.configSource')}
                      </span>
                    )}
                    {!canToggle && (
                      <Badge variant={group.enabled ? 'secondary' : 'outline'}>
                        {t(group.enabled ? 'common.enabled' : 'common.disabled')}
                      </Badge>
                    )}
                  </div>
                </button>
                {canToggle && (
                  <div className="flex shrink-0 items-center pr-3.5">
                    <Switch
                      size="sm"
                      checked={group.enabled}
                      aria-label={group.name || group.id}
                      onCheckedChange={(checked) => void toggleEnabled(group, checked)}
                    />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {editing && (
        <GroupDialog
          initial={editing.group}
          isNew={editing.isNew}
          readOnly={!editable || (!editing.isNew && editing.group.source === 'config')}
          snapshot={snapshot}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  )
}

function GroupDialog({
  initial,
  isNew,
  readOnly,
  snapshot,
  onClose
}: {
  initial: SharingGroup
  isNew: boolean
  readOnly: boolean
  snapshot: SharedMemorySnapshot
  onClose(): void
}) {
  const t = useTranslate('shared-memory')
  const scopeId = React.useId()
  const [name, setName] = React.useState(initial.name)
  const [id, setId] = React.useState(initial.id)
  const [idTouched, setIdTouched] = React.useState(!isNew)
  const [bots, setBots] = React.useState<string[]>([...initial.bots])
  const [customBot, setCustomBot] = React.useState('')
  const [preset, setPreset] = React.useState(initial.preset ?? '')
  const [scopeMode, setScopeMode] = React.useState<'explicit' | 'all-matched'>(initial.scopeMode)
  const [targets, setTargets] = React.useState<SharingTarget[]>([...initial.targets])
  const [newKind, setNewKind] = React.useState<SharingTargetKind>('guild')
  const [newPlatform, setNewPlatform] = React.useState(snapshot.bots[0]?.platform ?? '')
  const [newTargetId, setNewTargetId] = React.useState('')
  const [memory, setMemory] = React.useState(initial.shares.memory)
  const [characterMemory, setCharacterMemory] = React.useState(initial.shares.characterMemory)
  const [impression, setImpression] = React.useState(initial.shares.impression)
  const [failoverDelivery, setFailoverDelivery] = React.useState(initial.failoverDelivery === true)
  const [saving, setSaving] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)

  const toggleBot = (key: string) => {
    setBots((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]))
  }

  const addCustomBot = () => {
    const trimmed = customBot.trim()
    if (!trimmed) return
    if (!bots.includes(trimmed)) setBots((prev) => [...prev, trimmed])
    setCustomBot('')
  }

  const addTarget = () => {
    const platform = newPlatform.trim()
    const targetId = newTargetId.trim()
    if (!platform || !targetId) return
    const duplicate = targets.some(
      (item) => item.kind === newKind && item.platform === platform && item.id === targetId
    )
    if (!duplicate) setTargets((prev) => [...prev, { kind: newKind, platform, id: targetId }])
    setNewTargetId('')
  }

  const removeTarget = (index: number) => {
    setTargets((prev) => prev.filter((_, idx) => idx !== index))
  }

  const save = async () => {
    const finalName = name.trim()
    const finalId = id.trim() || slugifyId(finalName, 'group')
    if (!finalId) return
    setSaving(true)
    try {
      await callAction('shared-memory.group.save', {
        id: finalId,
        name: finalName || finalId,
        enabled: initial.enabled,
        bots,
        preset: preset.trim() || undefined,
        scopeMode,
        targets,
        shares: { memory, characterMemory, impression },
        failoverDelivery
      })
      toast.success(t('common.saved'))
      onClose()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    setSaving(true)
    try {
      await callAction('shared-memory.group.delete', { id: initial.id })
      toast.success(t('common.deleted'))
      setConfirmDelete(false)
      onClose()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const knownKeys = new Set(snapshot.bots.map((item) => item.key))
  const extraBotKeys = bots.filter((key) => !knownKeys.has(key))
  const presetLabel =
    preset === ''
      ? t('groups.presetNone')
      : snapshot.presets.find((item) => item.id === preset)?.name ?? preset

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
      >
        <DialogContent className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
          <DialogHeader className="border-b px-5 py-3.5 pr-12">
            <DialogTitle>
              {readOnly ? t('groups.dialogView') : t(isNew ? 'groups.dialogCreate' : 'groups.dialogEdit')}
            </DialogTitle>
            {readOnly && <DialogDescription>{t('common.readOnlyHint')}</DialogDescription>}
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field className="gap-1.5">
                <FieldLabel>{t('groups.name')}</FieldLabel>
                <Input
                  className="h-(--control-height-sm) rounded-md"
                  disabled={readOnly}
                  value={name}
                  onChange={(event) => {
                    const next = event.target.value
                    setName(next)
                    if (isNew && !idTouched) {
                      const slug = next
                        .trim()
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/^-+|-+$/g, '')
                      setId(slug)
                    }
                  }}
                  placeholder={t('groups.namePlaceholder')}
                />
              </Field>
              <Field className="gap-1.5">
                <FieldLabel>{t('groups.id')}</FieldLabel>
                <Input
                  disabled={!isNew || readOnly}
                  value={id}
                  onChange={(event) => {
                    setIdTouched(true)
                    setId(event.target.value)
                  }}
                  placeholder={t('groups.idPlaceholder')}
                  className="h-(--control-height-sm) rounded-md font-mono text-xs"
                />
              </Field>
            </div>

            <Field className="gap-1.5">
              <FieldLabel>{t('groups.bots')}</FieldLabel>
              {snapshot.bots.length > 0 ? (
                <div className="divide-y overflow-hidden rounded-lg border">
                  {snapshot.bots.map((item) => {
                    const checked = bots.includes(item.key)
                    return (
                      <label
                        key={item.key}
                        className={cn(
                          'flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-sm transition-colors hover:bg-muted/45',
                          readOnly && 'pointer-events-none opacity-65'
                        )}
                      >
                        <Checkbox
                          checked={checked}
                          disabled={readOnly}
                          onCheckedChange={() => toggleBot(item.key)}
                        />
                        <BotAvatar bot={item} size={20} />
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{item.name}</span>
                        <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
                          {item.platform} · {item.selfId}
                        </span>
                        <span
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            item.online ? 'bg-status-success' : 'bg-muted-foreground/40'
                          )}
                          title={t(item.online ? 'common.online' : 'common.offline')}
                        />
                      </label>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t('groups.noOnlineBots')}</p>
              )}

              {extraBotKeys.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {extraBotKeys.map((key) => (
                    <Badge key={key} variant="secondary" className="gap-1 pr-1 font-mono text-xs">
                      {key}
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => toggleBot(key)}
                          className="rounded p-0.5 hover:bg-muted"
                          aria-label={t('common.remove')}
                        >
                          <IconX className="size-3" />
                        </button>
                      )}
                    </Badge>
                  ))}
                </div>
              )}

              {!readOnly && (
                <div className="flex items-center gap-2">
                  <Input
                    value={customBot}
                    onChange={(event) => setCustomBot(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        addCustomBot()
                      }
                    }}
                    placeholder={t('groups.customBotPlaceholder')}
                    className="h-(--control-height-sm) rounded-md font-mono text-xs"
                  />
                  <Button type="button" size="sm" variant="outline" onClick={addCustomBot}>
                    {t('common.add')}
                  </Button>
                </div>
              )}
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field className="gap-1.5">
                <FieldLabel>{t('groups.preset')}</FieldLabel>
                <Select
                  value={preset || NO_PRESET}
                  disabled={readOnly}
                  onValueChange={(value) => {
                    if (value === null) return
                    setPreset(value === NO_PRESET ? '' : value)
                  }}
                >
                  <SelectTrigger size="sm" className="w-full">
                    <SelectValue>{presetLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value={NO_PRESET}>{t('groups.presetNone')}</SelectItem>
                      {snapshot.presets.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="gap-1.5">
                <FieldTitle id={scopeId}>{t('groups.scopeMode')}</FieldTitle>
                <ToggleGroup
                  variant="outline"
                  size="sm"
                  spacing={0}
                  className="w-full"
                  aria-labelledby={scopeId}
                  disabled={readOnly}
                  value={[scopeMode]}
                  onValueChange={(next) => {
                    if (next.includes('explicit') && scopeMode !== 'explicit') setScopeMode('explicit')
                    else if (next.includes('all-matched') && scopeMode !== 'all-matched') setScopeMode('all-matched')
                  }}
                >
                  <ToggleGroupItem value="explicit" className="flex-1 gap-1.5 px-2.5">
                    <IconListCheck className="size-3.5" />
                    {t('groups.explicit')}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="all-matched" className="flex-1 gap-1.5 px-2.5">
                    <IconWorld className="size-3.5" />
                    {t('groups.allMatched')}
                  </ToggleGroupItem>
                </ToggleGroup>
              </Field>
            </div>

            {scopeMode === 'explicit' && (
              <Field className="gap-1.5">
                <FieldLabel>{t('groups.targets')}</FieldLabel>
                {targets.length > 0 && (
                  <div className="divide-y overflow-hidden rounded-lg border">
                    {targets.map((target, index) => (
                      <div
                        key={`${target.kind}:${target.platform}:${target.id}`}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Badge variant="outline" className="text-[11px]">
                            {t(`common.${target.kind}`)}
                          </Badge>
                          <span className="truncate font-mono">
                            {target.platform} · {target.id}
                          </span>
                        </div>
                        {!readOnly && (
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={t('common.remove')}
                            onClick={() => removeTarget(index)}
                          >
                            <IconX className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {!readOnly && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={newKind}
                      onValueChange={(value) => {
                        if (value === 'guild' || value === 'direct') setNewKind(value)
                      }}
                    >
                      <SelectTrigger size="sm" className="w-24">
                        <SelectValue>{t(`common.${newKind}`)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="guild">{t('common.guild')}</SelectItem>
                          <SelectItem value="direct">{t('common.direct')}</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <Input
                      className="h-(--control-height-sm) w-24 rounded-md font-mono text-xs"
                      value={newPlatform}
                      onChange={(event) => setNewPlatform(event.target.value)}
                      placeholder="qq"
                    />
                    <Input
                      className="h-(--control-height-sm) min-w-36 flex-1 rounded-md font-mono text-xs"
                      value={newTargetId}
                      onChange={(event) => setNewTargetId(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          addTarget()
                        }
                      }}
                      placeholder={t(newKind === 'guild' ? 'groups.guildIdPlaceholder' : 'groups.userIdPlaceholder')}
                    />
                    <Button type="button" size="sm" variant="outline" onClick={addTarget}>
                      {t('common.add')}
                    </Button>
                  </div>
                )}
              </Field>
            )}

            <Field className="gap-1.5">
              <FieldLabel>{t('groups.shares')}</FieldLabel>
              <div className="divide-y rounded-lg border px-3">
                <ToggleRow
                  label={t('groups.shareMemory')}
                  checked={memory}
                  disabled={readOnly}
                  onCheckedChange={setMemory}
                />
                <ToggleRow
                  label={t('groups.shareCharacterMemory')}
                  checked={characterMemory}
                  disabled={readOnly}
                  onCheckedChange={setCharacterMemory}
                />
                <ToggleRow
                  label={t('groups.shareImpression')}
                  checked={impression}
                  disabled={readOnly}
                  onCheckedChange={setImpression}
                />
                <ToggleRow
                  label={t('groups.failover')}
                  hint={t('groups.failoverHint')}
                  checked={failoverDelivery}
                  disabled={readOnly}
                  onCheckedChange={setFailoverDelivery}
                />
              </div>
              <FieldDescription>{t('groups.scopeHint')}</FieldDescription>
            </Field>
          </div>

          <DialogFooter className="border-t px-5 py-3 sm:justify-between">
            <div>
              {!readOnly && !isNew && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  disabled={saving}
                  onClick={() => setConfirmDelete(true)}
                >
                  <IconTrash />
                  {t('common.delete')}
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={onClose}>
                {t(readOnly ? 'common.close' : 'common.cancel')}
              </Button>
              {!readOnly && (
                <Button
                  type="button"
                  size="sm"
                  disabled={saving || (name.trim() === '' && id.trim() === '')}
                  onClick={() => void save()}
                >
                  {t('common.save')}
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('groups.deleteTitle', { name: initial.name || initial.id })}</AlertDialogTitle>
            <AlertDialogDescription>{t('groups.deleteBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void remove()}>
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function ToggleRow({
  label,
  hint,
  checked,
  disabled,
  onCheckedChange
}: {
  label: string
  hint?: string
  checked: boolean
  disabled: boolean
  onCheckedChange(checked: boolean): void
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-foreground">{label}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </div>
      <Switch size="sm" disabled={disabled} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  )
}
