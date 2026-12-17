import * as React from 'react'
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  FieldLabel,
  Input
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconCalendar, IconPlus, IconRefresh } from '@tabler/icons-react'
import type { ActivityKind } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'

const EVENT_LAYERS = [
  { id: 'all', label: '全部图层' },
  { id: 'schedule', label: '日程' },
  { id: 'plan', label: '计划调整' },
  { id: 'search', label: '电脑搜索' },
  { id: 'diary', label: '日记便签' },
  { id: 'draw', label: '相册画作' },
  { id: 'social', label: '串门社交' },
  { id: 'discovery', label: '外出发现' },
  { id: 'gift', label: '礼物' },
  { id: 'memory', label: '书架记忆' },
  { id: 'voice', label: '语音' }
] as const

const KIND_BADGE_STYLE: Record<string, string> = {
  sleep: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
  busy: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  free: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  outing: 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
}

export function TimelineView({ state }: { readonly state: CharacterWorldWebuiState }) {
  const t = useTranslate('character-world')
  const { snapshot } = state
  const [residentFilter, setResidentFilter] = React.useState<string>('all')
  const [layerFilter, setLayerFilter] = React.useState<string>('all')
  const [busy, setBusy] = React.useState(false)
  const [planOpen, setPlanOpen] = React.useState(false)

  // Plan modal state
  const [planPreset, setPlanPreset] = React.useState(snapshot.residents[0]?.presetId ?? '')
  const [planAt, setPlanAt] = React.useState('20:00-22:00')
  const [planActivity, setPlanActivity] = React.useState('')
  const [planKind, setPlanKind] = React.useState<ActivityKind>('free')
  const [planMood, setPlanMood] = React.useState('')

  const activePreset =
    residentFilter === 'all' ? snapshot.residents[0]?.presetId : residentFilter
  const activeSchedule = snapshot.schedules
    .filter((s) => !activePreset || s.presetId === activePreset)
    .sort((a, b) => b.day.localeCompare(a.day))[0]

  const filteredEvents = snapshot.events.filter((evt) => {
    if (residentFilter !== 'all' && evt.presetId !== residentFilter && evt.partnerPresetId !== residentFilter) {
      return false
    }
    if (layerFilter !== 'all') {
      if (layerFilter === 'social') {
        if (evt.kind !== 'social' && evt.kind !== 'visit') return false
      } else if (evt.kind !== layerFilter) {
        return false
      }
    }
    return true
  })

  const handleRegen = async () => {
    if (!activePreset) return
    setBusy(true)
    try {
      await callAction('character-world.schedule.regenerate', { presetId: activePreset, forceLlm: state.hasLlm })
      toast.success('已重新生成今日日程')
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handlePlanSubmit = async () => {
    if (!planPreset || !planAt.trim() || !planActivity.trim()) return
    setBusy(true)
    try {
      const res = await callAction('character-world.plan.apply', {
        presetId: planPreset,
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

  return (
    <div className="space-y-5 py-4">
      {/* Resident & Layer Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={residentFilter === 'all' ? 'default' : 'outline'}
            onClick={() => setResidentFilter('all')}
          >
            {t('timeline.allResidents')}
          </Button>
          {snapshot.residents.map((res) => (
            <Button
              key={res.presetId}
              size="sm"
              variant={residentFilter === res.presetId ? 'default' : 'outline'}
              onClick={() => setResidentFilter(res.presetId)}
            >
              {res.displayName}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setPlanOpen(true)}>
            <IconPlus className="mr-1 size-3.5" />
            {t('timeline.addPlan')}
          </Button>
          {activePreset && (
            <Button size="sm" variant="secondary" onClick={handleRegen} disabled={busy}>
              <IconRefresh className="mr-1 size-3.5" />
              {t('timeline.regenSchedule')}
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {EVENT_LAYERS.map((layer) => (
          <button
            key={layer.id}
            type="button"
            onClick={() => setLayerFilter(layer.id)}
            className={cn(
              'rounded-full border px-3 py-1 text-xs transition-colors',
              layerFilter === layer.id
                ? 'border-primary bg-primary text-primary-foreground'
                : 'bg-card text-muted-foreground hover:bg-muted'
            )}
          >
            {layer.label}
          </button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Today's Schedule Panel */}
        <div className="space-y-3 rounded-xl border bg-card p-4 lg:col-span-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-medium">
              <IconCalendar className="size-4 text-primary" />
              <span>{t('timeline.todaySchedule')}</span>
              {activeSchedule && <Badge variant="outline">{activeSchedule.day}</Badge>}
            </div>
            {activeSchedule && (
              <Badge variant="secondary" className="text-[11px]">
                {activeSchedule.source === 'generated' ? 'LLM 规划' : '确定性作息'}
              </Badge>
            )}
          </div>

          {!activeSchedule ? (
            <p className="text-xs text-muted-foreground">暂无日程记录。</p>
          ) : (
            <div className="space-y-2">
              {activeSchedule.blocks.map((block, idx) => (
                <div key={`${block.start}-${idx}`} className="flex items-start gap-3 rounded-lg border bg-background/60 p-2.5">
                  <div className="w-24 shrink-0 font-mono text-xs text-muted-foreground">
                    {block.start}–{block.end}
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-medium">{block.activity}</span>
                      <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-medium', KIND_BADGE_STYLE[block.kind])}>
                        {block.kind}
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      心情基线：{block.mood}
                      {block.detail ? ` · ${block.detail}` : ''}
                    </div>
                  </div>
                </div>
              ))}
              {activeSchedule.pending.length > 0 && (
                <div className="rounded-lg border border-dashed p-2.5 text-xs">
                  <div className="font-medium">明日待办约定</div>
                  {activeSchedule.pending.map((p, i) => (
                    <div key={i} className="mt-1 text-muted-foreground">
                      {p.day} {p.start}-{p.end} · {p.activity}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Unified Chronological Timeline */}
        <div className="space-y-3 rounded-xl border bg-card p-4 lg:col-span-7">
          <div className="font-medium">世界时间线（{filteredEvents.length}）</div>
          {filteredEvents.length === 0 ? (
            <EmptyState title={t('timeline.emptyEvents')} />
          ) : (
            <div className="space-y-2.5">
              {filteredEvents.slice(0, 60).map((evt) => {
                const resident = snapshot.residents.find((r) => r.presetId === evt.presetId)
                const room = evt.roomId ? snapshot.rooms.find((r) => r.id === evt.roomId) : undefined
                return (
                  <div key={evt.id} className="rounded-lg border bg-background/60 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {resident && (
                          <span
                            className="flex size-5 items-center justify-center rounded-full text-[10px] font-bold text-white"
                            style={{ backgroundColor: resident.avatarColor }}
                          >
                            {resident.displayName.slice(0, 1)}
                          </span>
                        )}
                        <span className="text-sm font-medium">{evt.title}</span>
                        <Badge variant="outline" className="text-[10px]">{evt.kind}</Badge>
                        {room && <span className="text-xs text-muted-foreground">@{room.name}</span>}
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {evt.day} {new Date(evt.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-xs text-muted-foreground">{evt.content}</p>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Add / Adjust Plan Dialog */}
      <Dialog open={planOpen} onOpenChange={setPlanOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('timeline.addPlan')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Field>
              <FieldLabel>角色</FieldLabel>
              <select
                className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                value={planPreset}
                onChange={(e) => setPlanPreset(e.target.value)}
              >
                {snapshot.residents.map((res) => (
                  <option key={res.presetId} value={res.presetId}>{res.displayName}</option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel>{t('timeline.planAt')}</FieldLabel>
              <Input value={planAt} onChange={(e) => setPlanAt(e.target.value)} placeholder="20:00-22:00 或 tomorrow 10:00-12:00" />
            </Field>
            <Field>
              <FieldLabel>{t('timeline.planActivity')}</FieldLabel>
              <Input value={planActivity} onChange={(e) => setPlanActivity(e.target.value)} placeholder="陪大家打游戏 / 去旧书店" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>类型</FieldLabel>
                <select
                  className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                  value={planKind}
                  onChange={(e) => setPlanKind(e.target.value as ActivityKind)}
                >
                  <option value="free">free (空闲)</option>
                  <option value="busy">busy (忙碌)</option>
                  <option value="outing">outing (外出)</option>
                  <option value="sleep">sleep (睡眠)</option>
                </select>
              </Field>
              <Field>
                <FieldLabel>{t('timeline.planMood')}</FieldLabel>
                <Input value={planMood} onChange={(e) => setPlanMood(e.target.value)} placeholder="期待" />
              </Field>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPlanOpen(false)}>取消</Button>
            <Button onClick={handlePlanSubmit} disabled={busy || !planActivity.trim()}>
              {t('timeline.planSubmit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
