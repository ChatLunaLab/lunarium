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
  cn,
  EmptyState,
  Field,
  FieldDescription,
  FieldLabel,
  FieldTitle,
  Input,
  Section,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingRow,
  Switch,
  ToggleGroup,
  ToggleGroupItem
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconCircleCheck, IconMessage, IconUsersGroup } from '@tabler/icons-react'
import type { MemoryMigrationStrategy } from '@chatluna/memory'
import type { AdoptionPreview, SharingTargetKind } from 'chatluna-plugin-shared-memory'
import type { SharedMemorySnapshot } from '../src/types'
import { BotAvatar } from './common'

const AUTO_PRESET = '__auto__'
const STRATEGIES: readonly MemoryMigrationStrategy[] = [
  'merge-keep-target',
  'merge-keep-source',
  'replace'
]

export function AdoptionTab({ snapshot }: { snapshot: SharedMemorySnapshot }) {
  const t = useTranslate('shared-memory')
  const strategyId = React.useId()
  const [groupId, setGroupId] = React.useState(snapshot.groups[0]?.id ?? '')
  const [kind, setKind] = React.useState<SharingTargetKind>('guild')
  const [platform, setPlatform] = React.useState(snapshot.bots[0]?.platform ?? '')
  const [targetId, setTargetId] = React.useState('')
  const [presetId, setPresetId] = React.useState('')
  const [preview, setPreview] = React.useState<AdoptionPreview>()
  const [sourceBot, setSourceBot] = React.useState('')
  const [strategy, setStrategy] = React.useState<MemoryMigrationStrategy>('merge-keep-target')
  const [removeSource, setRemoveSource] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [confirmApply, setConfirmApply] = React.useState(false)

  if (snapshot.groups.length === 0) {
    return (
      <div className="pt-4">
        <EmptyState title={t('adoption.noGroupsTitle')} hint={t('adoption.noGroupsHint')} />
      </div>
    )
  }

  const activeGroup = snapshot.groups.find((item) => item.id === groupId) ?? snapshot.groups[0]
  const resolvedGroupId = activeGroup?.id ?? ''

  const runPreview = async () => {
    if (!resolvedGroupId) return
    setBusy(true)
    try {
      const data = await callAction('shared-memory.adoption.preview', {
        groupId: resolvedGroupId,
        target: { kind, platform: platform.trim(), id: targetId.trim() },
        presetId: presetId || undefined
      })
      setPreview(data)
      if (!data.members.some((item) => item.bot === sourceBot) && data.members[0]) {
        setSourceBot(data.members[0].bot)
      }
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const runApply = async () => {
    if (!preview || !sourceBot) return
    setBusy(true)
    try {
      const result = await callAction('shared-memory.adoption.apply', {
        groupId: preview.groupId,
        target: preview.target,
        sourceBot,
        presetId: preview.presetId,
        strategy,
        removeSource
      })
      toast.success(
        t('adoption.done', {
          created: result.memory?.created ?? 0,
          overwritten: result.memory?.overwritten ?? 0,
          skipped: result.memory?.skipped ?? 0,
          chatState: t(result.characterChat?.migrated ? 'adoption.chatMigrated' : 'adoption.chatUnchanged')
        })
      )
      setConfirmApply(false)
      await runPreview()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const presetLabel =
    presetId === ''
      ? t('adoption.presetAuto')
      : snapshot.presets.find((item) => item.id === presetId)?.name ?? presetId

  const needsConfirm = strategy === 'replace' || removeSource

  return (
    <div className="max-w-3xl space-y-6 pt-4">
      <Section title={t('adoption.targetSection')}>
        <div className="space-y-4 rounded-lg border p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1.5">
              <FieldLabel>{t('adoption.group')}</FieldLabel>
              <Select
                value={resolvedGroupId}
                onValueChange={(value) => {
                  if (value === null) return
                  setGroupId(value)
                  setPreview(undefined)
                }}
              >
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue>{activeGroup?.name || activeGroup?.id}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {snapshot.groups.map((group) => (
                      <SelectItem key={group.id} value={group.id}>
                        {group.name || group.id}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field className="gap-1.5">
              <FieldLabel>{t('adoption.preset')}</FieldLabel>
              <Select
                value={presetId || AUTO_PRESET}
                onValueChange={(value) => {
                  if (value === null) return
                  setPresetId(value === AUTO_PRESET ? '' : value)
                  setPreview(undefined)
                }}
              >
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue>{presetLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={AUTO_PRESET}>{t('adoption.presetAuto')}</SelectItem>
                    {snapshot.presets.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>

          {activeGroup && activeGroup.targets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">{t('adoption.quickPick')}</span>
              {activeGroup.targets.map((item) => (
                <Button
                  key={`${item.kind}:${item.platform}:${item.id}`}
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setKind(item.kind)
                    setPlatform(item.platform)
                    setTargetId(item.id)
                    setPreview(undefined)
                  }}
                >
                  {t(`common.${item.kind}`)} · {item.id}
                </Button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <Field className="gap-1.5">
              <FieldLabel>{t('adoption.kind')}</FieldLabel>
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={0}
                value={[kind]}
                onValueChange={(next) => {
                  if (next.includes('guild') && kind !== 'guild') setKind('guild')
                  else if (next.includes('direct') && kind !== 'direct') setKind('direct')
                }}
              >
                <ToggleGroupItem value="guild" className="gap-1.5 px-2.5">
                  <IconUsersGroup className="size-3.5" />
                  {t('common.guild')}
                </ToggleGroupItem>
                <ToggleGroupItem value="direct" className="gap-1.5 px-2.5">
                  <IconMessage className="size-3.5" />
                  {t('common.direct')}
                </ToggleGroupItem>
              </ToggleGroup>
            </Field>

            <Field className="w-24 gap-1.5">
              <FieldLabel>{t('common.platform')}</FieldLabel>
              <Input
                className="h-(--control-height-sm) rounded-md font-mono text-xs"
                value={platform}
                onChange={(event) => setPlatform(event.target.value)}
                placeholder="qq"
              />
            </Field>

            <Field className="min-w-40 flex-1 gap-1.5">
              <FieldLabel>{t(kind === 'guild' ? 'adoption.guildId' : 'adoption.userId')}</FieldLabel>
              <Input
                className="h-(--control-height-sm) rounded-md font-mono text-xs"
                value={targetId}
                onChange={(event) => setTargetId(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && platform.trim() !== '' && targetId.trim() !== '') {
                    event.preventDefault()
                    void runPreview()
                  }
                }}
                placeholder="123456"
              />
            </Field>

            <Button
              size="sm"
              disabled={busy || !resolvedGroupId || platform.trim() === '' || targetId.trim() === ''}
              onClick={() => void runPreview()}
            >
              {t('adoption.preview')}
            </Button>
          </div>
        </div>
      </Section>

      {preview && (
        <Section title={t('adoption.resultSection')}>
          <div className="space-y-4">
            {preview.hasConflicts ? (
              <Alert variant="destructive">
                <AlertDescription>{t('adoption.conflictWarn')}</AlertDescription>
              </Alert>
            ) : (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <IconCircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
                <span>{t('adoption.noConflict')}</span>
              </div>
            )}

            <div className="divide-y overflow-hidden rounded-lg border">
              {preview.members.map((member) => {
                const botInfo = snapshot.bots.find((item) => item.key === member.bot)
                const selected = sourceBot === member.bot
                const memCount = member.memoryPlan?.sourceCount ?? 0
                const memConflicts = member.memoryPlan?.conflicts.length ?? 0
                const summaryParts = [
                  member.memoryPlan && t('adoption.memoryCount', { count: memCount }),
                  member.characterChatPlan &&
                    t(member.characterChatPlan.hasSource ? 'adoption.chatHasData' : 'adoption.chatEmpty')
                ].filter((part): part is string => Boolean(part))
                return (
                  <button
                    key={member.bot}
                    type="button"
                    onClick={() => setSourceBot(member.bot)}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors outline-none hover:bg-muted/45',
                      selected && 'bg-accent/50'
                    )}
                  >
                    <span
                      className={cn(
                        'flex size-4 shrink-0 items-center justify-center rounded-full border',
                        selected ? 'border-primary bg-primary' : 'border-muted-foreground/40'
                      )}
                    >
                      {selected && <span className="size-1.5 rounded-full bg-primary-foreground" />}
                    </span>
                    <BotAvatar bot={botInfo} size={22} />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="truncate text-[13px] font-medium text-foreground">
                        {botInfo?.name || member.bot}
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {member.characterChatPlan?.sourcePreview || summaryParts.join(' · ')}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {memConflicts > 0 && (
                        <Badge variant="destructive">{t('adoption.conflictCount', { count: memConflicts })}</Badge>
                      )}
                      {member.characterChatPlan?.conflict && (
                        <Badge variant="destructive">{t('adoption.chatConflict')}</Badge>
                      )}
                      <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
                        {summaryParts.join(' · ')}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>

            {snapshot.canManage && preview.members.length > 0 && (
              <div className="space-y-4 rounded-lg border p-4">
                <Field className="gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <FieldTitle id={strategyId}>{t('adoption.strategy')}</FieldTitle>
                    <ToggleGroup
                      variant="outline"
                      size="sm"
                      spacing={0}
                      aria-labelledby={strategyId}
                      value={[strategy]}
                      onValueChange={(next) => {
                        const picked = STRATEGIES.find((item) => next.includes(item) && item !== strategy)
                        if (picked !== undefined) setStrategy(picked)
                      }}
                    >
                      {STRATEGIES.map((item) => (
                        <ToggleGroupItem key={item} value={item} className="px-2.5">
                          {t(`adoption.strategy.${item}`)}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  </div>
                  <FieldDescription>{t(`adoption.strategyHint.${strategy}`)}</FieldDescription>
                </Field>

                <SettingRow
                  className="border-t py-3 pb-0"
                  title={t('adoption.removeSource')}
                  description={t('adoption.removeSourceHint')}
                  control={<Switch size="sm" checked={removeSource} onCheckedChange={setRemoveSource} />}
                />

                <div className="flex justify-end pt-1">
                  <Button
                    size="sm"
                    disabled={busy || !sourceBot}
                    onClick={() => {
                      if (needsConfirm) setConfirmApply(true)
                      else void runApply()
                    }}
                  >
                    {t('adoption.apply')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </Section>
      )}

      <AlertDialog open={confirmApply} onOpenChange={setConfirmApply}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('adoption.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('adoption.confirmBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void runApply()}>
              {t('adoption.apply')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
