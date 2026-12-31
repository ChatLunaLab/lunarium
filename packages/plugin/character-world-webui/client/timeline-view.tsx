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
import { apiErrorMessage, callAction, toast, type Translate, useTranslate } from '@chatluna/ui-client/client'
import { IconChevronDown, IconMoon, IconMoped, IconPlus, IconRefresh } from '@tabler/icons-react'
import type { ActivityKind, WorldCharacter, WorldScheduleBlock } from 'chatluna-plugin-character-world'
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

const PLAN_KINDS = ['free', 'busy', 'outing', 'sleep'] as const
const LOG_LAYERS = ['all', 'food', 'group_lurk', 'explore', 'diary', 'social', 'home', 'plan', 'gift'] as const
const OVERVIEW_TICKS = [0, 6, 12, 18] as const

type LogLayer = (typeof LOG_LAYERS)[number]

function parseMinutes(clock: string): number {
  const [h, m] = clock.split(':').map(Number)
  return ((h || 0) * 60 + (m || 0)) % 1440
}

function relativeSpan(block: WorldScheduleBlock, originMin: number) {
  const start = (parseMinutes(block.start) - originMin + 1440) % 1440
  const end = (parseMinutes(block.end) - originMin + 1440) % 1440
  return { start, end: end <= start ? end + 1440 : end }
}

export interface ScheduleViewProps {
  readonly state: CharacterWorldWebuiState
  readonly presetId: string
  readonly selectedBlockIndex?: number
  readonly onSelectBlock: (index: number | undefined) => void
}

export function ScheduleView({ state, presetId, selectedBlockIndex, onSelectBlock }: ScheduleViewProps) {
  const t = useTranslate('character-world')
  const { snapshot } = state
  const world = snapshot.world!
  const now = useNow(true)
  const [layer, setLayer] = React.useState<LogLayer>('all')
  const [logsOpen, setLogsOpen] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const rowRefs = React.useRef<(HTMLButtonElement | null)[]>([])

  const [planOpen, setPlanOpen] = React.useState(false)
  const [planAt, setPlanAt] = React.useState('20:00-22:00')
  const [planActivity, setPlanActivity] = React.useState('')
  const [planKind, setPlanKind] = React.useState<ActivityKind>('free')
  const [planMood, setPlanMood] = React.useState('')

  const resident = snapshot.residents.find((r) => r.presetId === presetId) ?? snapshot.residents[0]
  const room = snapshot.rooms.find((r) => r.id === resident?.currentRoomId)
  const schedule = snapshot.schedules
    .filter((s) => s.presetId === resident?.presetId)
    .sort((a, b) => b.day.localeCompare(a.day))[0]

  const nowDate = new Date(now)
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes()
  const nowClock = `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}`
  const originMin = world.settings.dayStartHour * 60
  const relNow = (nowMin - originMin + 1440) % 1440

  const blocks = schedule?.blocks ?? []
  const activeIdx = blocks.findIndex((b) => {
    const span = relativeSpan(b, originMin)
    return relNow >= span.start && relNow < span.end
  })
  const currentBlock = activeIdx >= 0 ? blocks[activeIdx] : blocks[0]
  const nextBlock = activeIdx >= 0 && blocks.length > 1 ? blocks[(activeIdx + 1) % blocks.length] : blocks[1]

  React.useEffect(() => {
    rowRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx, presetId])

  const jumpToBlock = (index: number) => {
    onSelectBlock(index)
    rowRefs.current[index]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }

  const filteredEvents = snapshot.events
    .filter((evt) => {
      if (resident && evt.presetId !== resident.presetId && evt.partnerPresetId !== resident.presetId) return false
      if (evt.kind === 'schedule') return false
      if (layer === 'all') return true
      if (layer === 'food') return evt.kind === 'meal' || evt.kind === 'delivery'
      if (layer === 'explore') return evt.kind === 'search' || evt.kind === 'discovery' || evt.kind === 'custom_heartbeat'
      if (layer === 'home')
        return ['chore', 'garden', 'incident', 'note', 'gathering'].includes(evt.kind)
      if (layer === 'social') return evt.kind === 'social' || evt.kind === 'visit' || evt.kind === 'hearsay'
      return evt.kind === layer
    })
    .slice(0, 25)

  const handleRegen = async () => {
    if (!resident) return
    setBusy(true)
    try {
      await callAction('character-world.schedule.regenerate', {
        presetId: resident.presetId,
        forceLlm: state.hasLlm
      })
      toast.success(t('timeline.regenDone'))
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

  const kindOptions = PLAN_KINDS.map((value) => ({ value, label: t(`kinds.${value}`) }))
  const layerOptions = LOG_LAYERS.map((value) => ({ value, label: t(`layers.${value}`) }))
  const sourceLabel = schedule?.source === 'generated' ? t('timeline.sourceGenerated') : t('timeline.sourceDeterministic')
  const scheduleTitle = [t('timeline.todaySchedule'), schedule?.day, schedule && sourceLabel].filter(Boolean).join(' · ')

  return (
    <div className="space-y-6">
      <div className="flex min-w-0 items-center gap-3 border-b pb-3">
        <span
          className={cn(
            'h-9 w-[3px] shrink-0 rounded-full',
            currentBlock ? KIND_RAIL[currentBlock.kind] : 'bg-muted-foreground/30'
          )}
        />
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{currentBlock?.activity ?? resident?.activity ?? t('timeline.idle')}</span>
            {currentBlock && (
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {currentBlock.start} – {currentBlock.end}
              </span>
            )}
            <Badge variant="secondary" className="text-xs">
              {resident?.mood ?? currentBlock?.mood ?? t('timeline.calm')}
            </Badge>
            {resident && <ResidentStatusBadge resident={resident} now={now} />}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {resident && <span>{[room?.name, resident.activity].filter(Boolean).join(' · ')}</span>}
            {nextBlock && (
              <span>{t('timeline.next', { time: nextBlock.start, activity: nextBlock.activity })}</span>
            )}
          </div>
        </div>
      </div>

      <Section
        title={scheduleTitle}
        actions={
          <>
            <Button variant="outline" size="xs" onClick={() => setPlanOpen(true)} disabled={!resident}>
              <IconPlus />
              {t('timeline.addPlan')}
            </Button>
            <Button variant="ghost" size="xs" onClick={handleRegen} disabled={busy || !resident}>
              {busy ? <Spinner /> : <IconRefresh />}
              {t('timeline.regenSchedule')}
            </Button>
          </>
        }
      >
        {blocks.length === 0 ? (
          <EmptyState title={t('timeline.emptyScheduleTitle')} hint={t('timeline.emptyScheduleHint')} />
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <div className="relative h-3 overflow-hidden rounded-full bg-muted/40">
                {blocks.map((block, index) => {
                  const span = relativeSpan(block, originMin)
                  return (
                    <button
                      key={`${block.start}-${index}`}
                      type="button"
                      aria-label={`${block.start}–${block.end} ${block.activity}`}
                      title={`${block.start}–${block.end} ${block.activity}`}
                      onClick={() => jumpToBlock(index)}
                      className={cn(
                        'absolute inset-y-0 border-r border-background transition-opacity hover:opacity-80',
                        KIND_RAIL[block.kind],
                        selectedBlockIndex === index && 'ring-2 ring-primary ring-inset'
                      )}
                      style={{
                        left: `${(span.start / 1440) * 100}%`,
                        width: `${((Math.min(span.end, 1440) - span.start) / 1440) * 100}%`
                      }}
                    />
                  )
                })}
                <span
                  className="pointer-events-none absolute inset-y-0 w-0.5 bg-primary"
                  style={{ left: `${(relNow / 1440) * 100}%` }}
                />
              </div>
              <div className="relative h-3 font-mono text-[10px] tabular-nums text-muted-foreground">
                {OVERVIEW_TICKS.map((offset) => (
                  <span key={offset} className="absolute" style={{ left: `${(offset / 24) * 100}%` }}>
                    {String((world.settings.dayStartHour + offset) % 24).padStart(2, '0')}:00
                  </span>
                ))}
              </div>
            </div>

            <div className="divide-y rounded-(--card-radius) border bg-card">
              {blocks.map((block, index) => {
                const isNow = index === activeIdx
                const isSelected = selectedBlockIndex === index
                return (
                  <button
                    key={`${block.start}-${index}`}
                    ref={(el) => {
                      rowRefs.current[index] = el
                    }}
                    type="button"
                    onClick={() => onSelectBlock(isSelected ? undefined : index)}
                    className={cn(
                      'group relative flex w-full items-stretch gap-3 px-4 py-3 text-left transition-colors',
                      isNow ? KIND_TINT[block.kind] : 'hover:bg-muted/35',
                      isSelected && 'bg-accent/60'
                    )}
                  >
                    <span className={cn('w-[3px] shrink-0 rounded-full', isNow ? 'bg-primary' : KIND_RAIL[block.kind])} />
                    <div className="w-24 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                      <div>
                        {block.start}–{block.end}
                      </div>
                      {isNow && (
                        <div className="mt-0.5 text-[10px] font-medium text-primary">
                          {t('timeline.nowMarker', { time: nowClock })}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground">{block.activity}</span>
                        <span className="text-xs text-muted-foreground">
                          {t(`kinds.${block.kind}`)} · {block.mood}
                        </span>
                      </div>
                      {block.detail && <p className="mt-0.5 text-xs text-muted-foreground">{block.detail}</p>}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </Section>

      <Collapsible open={logsOpen} onOpenChange={setLogsOpen}>
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
          <CollapsibleTrigger
            render={
              <button
                type="button"
                className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              />
            }
          >
            <IconChevronDown className={cn('size-3.5 transition-transform', !logsOpen && '-rotate-90')} />
            <span>
              {t('timeline.events')} ({filteredEvents.length})
            </span>
          </CollapsibleTrigger>
          {logsOpen && (
            <FilterChips<LogLayer>
              options={layerOptions}
              value={layer}
              onChange={setLayer}
              label={t('timeline.filterLabel')}
            />
          )}
        </div>

        <CollapsibleContent>
          {filteredEvents.length === 0 ? (
            <EmptyState title={t('timeline.emptyEvents')} />
          ) : (
            <div className="divide-y rounded-(--card-radius) border bg-card">
              {filteredEvents.map((evt) => {
                const actor = snapshot.residents.find((r) => r.presetId === evt.presetId)
                return (
                  <div key={evt.id} className="flex items-start gap-3 px-4 py-2.5 text-xs">
                    <span className="mt-0.5 shrink-0">
                      <EventKindIcon kind={evt.kind} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-foreground">
                          {actor ? `${actor.displayName} · ` : ''}
                          {evt.title}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                          {new Date(evt.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      {evt.content && evt.content !== evt.title && (
                        <p className="mt-0.5 whitespace-pre-line text-muted-foreground">{evt.content}</p>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>

      <Dialog open={planOpen} onOpenChange={setPlanOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('timeline.applyPlan')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handlePlanSubmit} className="space-y-4">
            <FieldGroup>
              <Field>
                <FieldLabel>{t('timeline.planAt')}</FieldLabel>
                <Input value={planAt} onChange={(e) => setPlanAt(e.target.value)} placeholder="20:00-22:00" />
              </Field>
              <Field>
                <FieldLabel>{t('timeline.planActivity')}</FieldLabel>
                <Input
                  value={planActivity}
                  onChange={(e) => setPlanActivity(e.target.value)}
                  placeholder={t('timeline.planActivityPlaceholder')}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field>
                  <FieldLabel>{t('timeline.planKind')}</FieldLabel>
                  <Select
                    items={kindOptions}
                    value={planKind}
                    onValueChange={(next) => {
                      const kind = PLAN_KINDS.find((item) => item === next)
                      if (kind) setPlanKind(kind)
                    }}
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
                  <FieldLabel>{t('timeline.planMood')}</FieldLabel>
                  <Input
                    value={planMood}
                    onChange={(e) => setPlanMood(e.target.value)}
                    placeholder={t('timeline.planMoodPlaceholder')}
                  />
                </Field>
              </div>
            </FieldGroup>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>{t('page.cancel')}</DialogClose>
              <Button type="submit" disabled={busy || !planActivity.trim()}>
                {busy && <Spinner />}
                {t('timeline.planSubmit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function ResidentStatusBadge({ resident, now }: { resident: WorldCharacter; now: number }) {
  const t = useTranslate('character-world')
  const sleep = resident.sleep?.state
  const delivery = resident.activeDelivery

  if (sleep === 'asleep') {
    return (
      <Badge variant="outline" className="gap-1 text-[11px] font-normal text-muted-foreground">
        <IconMoon className="size-3" />
        {t('timeline.asleep')}
      </Badge>
    )
  }
  if (sleep === 'groggy') {
    return (
      <Badge variant="outline" className="text-[11px] font-normal text-status-warning">
        {t('timeline.groggy', { level: resident.sleep?.grumpiness ?? 0 })}
      </Badge>
    )
  }
  if (!delivery) return null
  return (
    <Badge variant="outline" className="gap-1 text-[11px] font-normal text-status-warning">
      <IconMoped className="size-3" />
      {deliveryLabel(t, delivery.status, delivery.dish, Math.max(1, Math.round((delivery.arrivesAt - now) / 60_000)))}
    </Badge>
  )
}

function deliveryLabel(t: Translate, status: string, dish: string, eta: number) {
  if (status === 'ordered') return t('timeline.deliveryOrdered', { dish, eta })
  if (status === 'arrived') return t('timeline.deliveryArrived', { dish })
  return t('timeline.deliveryEating', { dish })
}
