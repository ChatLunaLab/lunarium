import * as React from 'react'
import {
  Badge,
  Button,
  cn,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  FieldGroup,
  FieldLabel,
  FilterChips,
  Input,
  OptionText,
  Section,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  useNow
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconChevronDown, IconPlus, IconRefresh } from '@tabler/icons-react'
import type { ActivityKind, WorldScheduleBlock } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'
import { EventKindIcon } from './icons'

const KIND_RAIL: Record<ActivityKind, string> = {
  sleep: 'bg-muted-foreground/40',
  busy: 'bg-status-warning',
  free: 'bg-status-success',
  outing: 'bg-status-info'
}

const KIND_TINT: Record<ActivityKind, string> = {
  sleep: 'bg-muted/30',
  busy: 'bg-status-warning/8',
  free: 'bg-status-success/8',
  outing: 'bg-status-info/8'
}

const KIND_LABEL: Record<ActivityKind, string> = {
  sleep: '睡眠',
  busy: '忙碌',
  free: '空闲',
  outing: '外出'
}

const LOG_LAYERS = [
  { value: 'all', label: '全部' },
  { value: 'plan', label: '日程调整' },
  { value: 'search', label: '搜索' },
  { value: 'diary', label: '日记' },
  { value: 'draw', label: '画作' },
  { value: 'social', label: '串门' },
  { value: 'gift', label: '物品' }
] as const

type LogLayer = (typeof LOG_LAYERS)[number]['value']

function parseMinutes(clock: string): number {
  const [h, m] = clock.split(':').map(Number)
  return ((h || 0) * 60 + (m || 0)) % 1440
}

function isBlockActive(block: WorldScheduleBlock, nowMin: number, originMin: number): boolean {
  const relNow = (nowMin - originMin + 1440) % 1440
  const relStart = (parseMinutes(block.start) - originMin + 1440) % 1440
  let relEnd = (parseMinutes(block.end) - originMin + 1440) % 1440
  if (relEnd <= relStart) relEnd += 1440
  return relNow >= relStart && relNow < relEnd
}

export interface ScheduleViewProps {
  readonly state: CharacterWorldWebuiState
  readonly presetId: string
  readonly selectedBlockIndex?: number
  readonly onSelectBlock: (index: number | undefined) => void
}

/**
 * Issue #342-aligned Daily Schedule + Quiet Activity Stream:
 * Notion Calendar vertical time-rail with 3px semantic bar, NOW indicator, inline Now/Next strip,
 * and collapsible Things 3 flat hairline activity feed.
 */
export function ScheduleView({ state, presetId, selectedBlockIndex, onSelectBlock }: ScheduleViewProps) {
  const t = useTranslate('character-world')
  const { snapshot } = state
  const world = snapshot.world!
  const now = useNow(true)
  const [layer, setLayer] = React.useState<LogLayer>('all')
  const [logsOpen, setLogsOpen] = React.useState(true)
  const [busy, setBusy] = React.useState(false)

  // Quick plan adjustment dialog
  const [planOpen, setPlanOpen] = React.useState(false)
  const [planAt, setPlanAt] = React.useState('20:00-22:00')
  const [planActivity, setPlanActivity] = React.useState('')
  const [planKind, setPlanKind] = React.useState<ActivityKind>('free')
  const [planMood, setPlanMood] = React.useState('')

  const resident = snapshot.residents.find((r) => r.presetId === presetId) ?? snapshot.residents[0]
  const schedule = snapshot.schedules
    .filter((s) => s.presetId === resident?.presetId)
    .sort((a, b) => b.day.localeCompare(a.day))[0]

  const nowDate = new Date(now)
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes()
  const nowClock = `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}`
  const originMin = world.settings.dayStartHour * 60

  const blocks = schedule?.blocks ?? []
  const activeIdx = blocks.findIndex((b) => isBlockActive(b, nowMin, originMin))
  const currentBlock = activeIdx >= 0 ? blocks[activeIdx] : blocks[0]
  const nextBlock = activeIdx >= 0 && blocks.length > 1 ? blocks[(activeIdx + 1) % blocks.length] : blocks[1]

  const filteredEvents = snapshot.events
    .filter((evt) => {
      if (resident && evt.presetId !== resident.presetId && evt.partnerPresetId !== resident.presetId) return false
      if (evt.kind === 'schedule') return false
      if (layer === 'all') return true
      if (layer === 'social') return evt.kind === 'social' || evt.kind === 'visit'
      return evt.kind === layer
    })
    .slice(0, 20)

  const handleRegen = async () => {
    if (!resident) return
    setBusy(true)
    try {
      await callAction('character-world.schedule.regenerate', {
        presetId: resident.presetId,
        forceLlm: state.hasLlm && world.settings.mode !== 'deterministic'
      })
      toast.success('已重新生成今日日程')
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handlePlanSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!resident || !planAt.trim() || !planActivity.trim()) return
    setBusy(true)
    try {
      const res = await callAction('character-world.plan.apply', {
        presetId: resident.presetId,
        at: planAt.trim(),
        activity: planActivity.trim(),
        kind: planKind,
        mood: planMood.trim() || undefined
      })
      if (res.ok) {
        toast.success(res.message)
        setPlanActivity('')
        setPlanOpen(false)
      } else {
        toast.error(res.message)
      }
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const kindOptions = (['free', 'busy', 'outing', 'sleep'] as const).map((value) => ({
    value,
    label: KIND_LABEL[value]
  }))

  return (
    <div className="space-y-6">
      {/* Inline Now & Next Strip (1 calm row, hairline bottom) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={cn(
              'h-8 w-[3px] shrink-0 rounded-full',
              currentBlock ? KIND_RAIL[currentBlock.kind] : 'bg-muted-foreground/30'
            )}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">
                {currentBlock?.activity ?? resident?.activity ?? '空闲中'}
              </span>
              {currentBlock && (
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {currentBlock.start} – {currentBlock.end}
                </span>
              )}
              <Badge variant="secondary" className="text-xs">
                {currentBlock?.mood ?? resident?.mood ?? '平静'}
              </Badge>
            </div>
            {nextBlock && (
              <div className="text-xs text-muted-foreground">
                下一段 · {nextBlock.start} {nextBlock.activity}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <Button variant="outline" size="sm" onClick={() => setPlanOpen(true)}>
            <IconPlus />
            调整日程
          </Button>
          <Button variant="ghost" size="sm" onClick={handleRegen} disabled={busy || !resident}>
            {busy ? <Spinner /> : <IconRefresh />}
            重新生成
          </Button>
        </div>
      </div>

      {/* Vertical Time-Rail Schedule */}
      <Section
        title={`${t('timeline.todaySchedule')}${schedule ? ` · ${schedule.day}` : ''}`}
        actions={
          schedule && (
            <span className="text-xs text-muted-foreground">
              {schedule.source === 'generated' ? '模型规划' : '确定性作息'}
            </span>
          )
        }
      >
        {blocks.length === 0 ? (
          <EmptyState title="尚未生成今日日程" hint="点击右上角「重新生成」即可按角色预设规划今日安排。" />
        ) : (
          <div className="divide-y rounded-(--card-radius) border bg-card">
            {blocks.map((block, index) => {
              const isNow = index === activeIdx
              const isSelected = selectedBlockIndex === index
              return (
                <button
                  key={`${block.start}-${index}`}
                  type="button"
                  onClick={() => onSelectBlock(isSelected ? undefined : index)}
                  className={cn(
                    'group relative flex w-full items-stretch gap-3 px-4 py-3 text-left transition-colors',
                    isNow ? KIND_TINT[block.kind] : 'hover:bg-muted/35',
                    isSelected && 'bg-accent/60'
                  )}
                >
                  {/* 3px Notion-Calendar semantic left rail */}
                  <span className={cn('w-[3px] shrink-0 rounded-full', KIND_RAIL[block.kind])} />

                  {/* Monospace time gutter */}
                  <div className="w-24 shrink-0 pt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                    <div>{block.start}</div>
                    <div className="text-[11px] opacity-70">{block.end}</div>
                  </div>

                  {/* Block body */}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'text-[13px] font-medium',
                          block.kind === 'sleep' && 'text-muted-foreground'
                        )}
                      >
                        {block.activity}
                      </span>
                      <span className="text-xs text-muted-foreground">{KIND_LABEL[block.kind]}</span>
                      {isNow && (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-primary tabular-nums">
                          <span className="size-1.5 rounded-full bg-primary" />
                          {nowClock}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      心情基线：{block.mood}
                      {block.detail ? ` · ${block.detail}` : ''}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </Section>

      {/* Quiet Collapsible Activity & World Log Feed (Things 3 flat hairline rows) */}
      <Collapsible open={logsOpen} onOpenChange={setLogsOpen}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CollapsibleTrigger
            render={
              <button
                type="button"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              />
            }
          >
            <IconChevronDown className={cn('size-3.5 transition-transform', !logsOpen && '-rotate-90')} />
            <span>近期动态与记录（{filteredEvents.length}）</span>
          </CollapsibleTrigger>
          {logsOpen && (
            <FilterChips<LogLayer>
              label="图层筛选"
              options={LOG_LAYERS}
              value={layer}
              onChange={(next) => setLayer(next)}
            />
          )}
        </div>

        <CollapsibleContent className="pt-2.5">
          {filteredEvents.length === 0 ? (
            <p className="rounded-lg border px-4 py-6 text-center text-xs text-muted-foreground">
              {t('timeline.emptyEvents')}
            </p>
          ) : (
            <div className="divide-y rounded-(--card-radius) border bg-card">
              {filteredEvents.map((evt) => {
                const room = evt.roomId ? snapshot.rooms.find((r) => r.id === evt.roomId) : undefined
                return (
                  <div key={evt.id} className="flex items-start gap-3 px-4 py-2.5 text-xs">
                    <span className="w-11 shrink-0 pt-0.5 font-mono tabular-nums text-muted-foreground">
                      {new Date(evt.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <EventKindIcon kind={evt.kind} className="mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <span className="font-medium text-foreground">{evt.title}</span>
                      {room && <span className="ml-1.5 text-muted-foreground">· {room.name}</span>}
                      <p className="mt-0.5 text-muted-foreground">{evt.content}</p>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>

      {/* Adjust / Add Plan Dialog (ChatLuna native CreateDialog pattern) */}
      <Dialog open={planOpen} onOpenChange={setPlanOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('timeline.addPlan')}</DialogTitle>
          </DialogHeader>
          <form id="world-plan-form" onSubmit={handlePlanSubmit}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="plan-at">{t('timeline.planAt')}</FieldLabel>
                <Input
                  id="plan-at"
                  value={planAt}
                  onChange={(e) => setPlanAt(e.target.value)}
                  placeholder="20:00-22:00 或 tomorrow 10:00-12:00"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="plan-activity">{t('timeline.planActivity')}</FieldLabel>
                <Input
                  id="plan-activity"
                  value={planActivity}
                  onChange={(e) => setPlanActivity(e.target.value)}
                  placeholder="陪大家打游戏 / 去旧书店"
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field>
                  <FieldLabel>时段类型</FieldLabel>
                  <Select
                    items={kindOptions}
                    value={planKind}
                    onValueChange={(next) => next && setPlanKind(next)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {kindOptions.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            <OptionText>{opt.label}</OptionText>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="plan-mood">{t('timeline.planMood')}</FieldLabel>
                  <Input
                    id="plan-mood"
                    value={planMood}
                    onChange={(e) => setPlanMood(e.target.value)}
                    placeholder="期待"
                  />
                </Field>
              </div>
            </FieldGroup>
          </form>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
            <Button type="submit" form="world-plan-form" disabled={busy || !planActivity.trim()}>
              {busy && <Spinner />}
              {t('timeline.planSubmit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
