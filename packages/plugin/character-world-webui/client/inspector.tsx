import * as React from 'react'
import { useNavigate } from 'react-router'
import {
  Badge,
  Button,
  cn,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Facts,
  Field,
  FieldLabel,
  Input,
  OptionText,
  Section,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Spinner,
  useNow
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import {
  IconAlarm,
  IconChevronDown,
  IconDice5,
  IconExternalLink,
  IconEye,
  IconGift,
  IconMoon,
  IconMoped,
  IconRefresh,
  IconSparkles,
  IconTrash,
  IconX
} from '@tabler/icons-react'
import type {
  ActivityKind,
  ObjectDriverMode,
  WorldNeedKey,
  WorldObject,
  WorldScheduleBlock
} from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'
import { ObjectIcon } from './icons'

export type InspectorTarget =
  | { readonly kind: 'resident'; readonly presetId: string }
  | { readonly kind: 'object'; readonly objectId: string }
  | { readonly kind: 'room'; readonly roomId: string }
  | { readonly kind: 'block'; readonly presetId: string; readonly blockIndex: number; readonly block: WorldScheduleBlock }

const NEED_KEYS: readonly WorldNeedKey[] = ['energy', 'hunger', 'mood', 'social', 'curiosity', 'creativity', 'comfort']

const DRIVER_MODE_OPTIONS: readonly { readonly value: ObjectDriverMode; readonly label: string }[] = [
  { value: 'simulator', label: '世界模拟模型' },
  { value: 'tool', label: '真实注册工具' },
  { value: 'device', label: '真实设备驱动（预留）' },
  { value: 'rule', label: '轻量规则模板' },
  { value: 'disabled', label: '停用互动' }
]

const KIND_OPTIONS: readonly { readonly value: ActivityKind; readonly label: string }[] = [
  { value: 'free', label: '空闲' },
  { value: 'busy', label: '忙碌' },
  { value: 'outing', label: '外出' },
  { value: 'sleep', label: '睡眠' }
]

export interface WorldInspectorProps {
  readonly state: CharacterWorldWebuiState
  readonly target: InspectorTarget
  readonly onReset: () => void
  readonly onOpenGift: (presetId: string) => void
  readonly onOpenDelivery: (presetId: string) => void
  readonly onSelectObject: (obj: WorldObject) => void
}

function VitalBar({ label, value, tone }: { readonly label: string; readonly value: number; readonly tone: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)))
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono tabular-nums text-foreground">{pct}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full rounded-full transition-all', tone)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export function WorldInspector({
  state,
  target,
  onReset,
  onOpenGift,
  onOpenDelivery,
  onSelectObject
}: WorldInspectorProps) {
  const t = useTranslate('character-world')
  const navigate = useNavigate()
  const { snapshot } = state
  const now = useNow(true)
  const [busy, setBusy] = React.useState(false)
  const [telemetryOpen, setTelemetryOpen] = React.useState(false)

  // Object Inspector states
  const [interactNote, setInteractNote] = React.useState('')
  const [lastObs, setLastObs] = React.useState<string>('')
  const [sleepConfirmFor, setSleepConfirmFor] = React.useState<{ presetId: string; obj: WorldObject } | undefined>()

  // Object binding editor state
  const currentObject = target.kind === 'object' ? snapshot.objects.find((o) => o.id === target.objectId) : undefined
  const [objMode, setObjMode] = React.useState<ObjectDriverMode>('simulator')
  const [objTool, setObjTool] = React.useState<string>('')
  const [objDriver, setObjDriver] = React.useState<string>('')
  const [objSimPrompt, setObjSimPrompt] = React.useState<string>('')

  React.useEffect(() => {
    if (!currentObject) return
    setObjMode(currentObject.binding?.mode ?? snapshot.world?.settings.defaultObjectMode ?? 'simulator')
    setObjTool(currentObject.binding?.toolName ?? currentObject.toolNames?.[0] ?? '')
    setObjDriver(currentObject.binding?.driverId ?? '')
    setObjSimPrompt(currentObject.binding?.simPrompt ?? '')
    setLastObs('')
    setSleepConfirmFor(undefined)
  }, [currentObject?.id])

  // Schedule block editor state
  const [blockActivity, setBlockActivity] = React.useState('')
  const [blockKind, setBlockKind] = React.useState<ActivityKind>('free')
  const [blockMood, setBlockMood] = React.useState('')
  const [blockDetail, setBlockDetail] = React.useState('')

  React.useEffect(() => {
    if (target.kind !== 'block') return
    setBlockActivity(target.block.activity)
    setBlockKind(target.block.kind)
    setBlockMood(target.block.mood)
    setBlockDetail(target.block.detail ?? '')
  }, [target.kind === 'block' ? `${target.presetId}:${target.blockIndex}:${target.block.activity}` : ''])

  const handleUseObject = async (presetId: string, obj: WorldObject, forceWake = false) => {
    setBusy(true)
    setSleepConfirmFor(undefined)
    try {
      const res = await callAction('character-world.object.interact', {
        presetId,
        roomId: obj.roomId,
        objectId: obj.id,
        note: interactNote.trim() || undefined,
        forceWake
      })
      if (res.blockedBySleep) {
        setSleepConfirmFor({ presetId, obj })
        toast.info(res.message)
      } else if (res.ok) {
        setLastObs(res.observation ?? res.message)
        setInteractNote('')
        toast.success(`${res.driverLabel ? `[${res.driverLabel}] ` : ''}互动完成`)
      } else {
        setLastObs(res.observation ?? res.message)
        toast.error(res.message)
      }
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleInspectObject = async (presetId: string, obj: WorldObject) => {
    setBusy(true)
    try {
      const obs = await callAction('character-world.object.inspect', { presetId, objectId: obj.id })
      setLastObs(obs.observation)
      if (!obs.ok) toast.info(obs.summary)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleSaveObjectBinding = async (obj: WorldObject) => {
    setBusy(true)
    try {
      await callAction('character-world.object.configure', {
        objectId: obj.id,
        binding: {
          mode: objMode,
          ...(objMode === 'tool' && objTool ? { toolName: objTool } : {}),
          ...(objMode === 'device' && objDriver ? { driverId: objDriver } : {}),
          ...(objMode === 'simulator' && objSimPrompt.trim() ? { simPrompt: objSimPrompt.trim() } : {}),
          fallbackMode: objMode === 'device' ? 'disabled' : 'rule'
        }
      })
      toast.success(`已保存「${obj.name}」的驱动配置`)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteObject = async (obj: WorldObject) => {
    setBusy(true)
    try {
      await callAction('character-world.object.delete', { objectId: obj.id })
      toast.success(`已移除「${obj.name}」`)
      onReset()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleTriggerAutonomous = async (presetId: string) => {
    setBusy(true)
    try {
      const res = await callAction('character-world.autonomous.trigger', { presetId })
      if (res.ran) toast.success(`已执行自主行动：${res.action}`)
      else if (res.reason === 'sleeping') toast.info('TA 正在熟睡中，请先叫醒再进行自主行动')
      else toast.info(`未触发：${res.reason ?? 'idle'}`)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleWakeUp = async (presetId: string, style: 'gentle' | 'abrupt') => {
    setBusy(true)
    try {
      const res = await callAction('character-world.resident.wakeUp', { presetId, style })
      toast.success(`${res.message}（起床气 ${res.grumpiness}/3）`)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleSleepBack = async (presetId: string) => {
    setBusy(true)
    try {
      const res = await callAction('character-world.resident.sleep', { presetId })
      toast.success(res.message)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleReroll = async (presetId: string) => {
    setBusy(true)
    try {
      const res = await callAction('character-world.resident.rerollActivity', { presetId })
      if (res.ok) toast.success(res.message)
      else toast.info(res.message)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteItem = async (itemId: string) => {
    try {
      await callAction('character-world.item.delete', { itemId })
      toast.success('已移除物品')
    } catch (error) {
      toast.error(apiErrorMessage(error))
    }
  }

  // 1. Smart Object Inspector (with Driver / Tool / Simulator Binding + Live State)
  if (target.kind === 'object') {
    if (!currentObject) return null
    const obj = currentObject
    const room = snapshot.rooms.find((r) => r.id === obj.roomId)
    const primaryResident = snapshot.residents[0]
    const externalDrivers = state.drivers.filter((d) => d.mode === 'device')
    const toolOptions = state.availableTools.map((tool) => ({
      value: tool.name,
      label: tool.name
    }))
    const driverOptions = externalDrivers.map((d) => ({ value: d.id, label: d.label }))
    const statePreview =
      typeof obj.state['screenSummary'] === 'string' && obj.state['screenSummary']
        ? obj.state['screenSummary']
        : typeof obj.state['fridgeSummary'] === 'string'
          ? obj.state['fridgeSummary']
          : typeof obj.state['currentCanvas'] === 'string'
            ? obj.state['currentCanvas']
            : typeof obj.state['lastEntry'] === 'string'
              ? obj.state['lastEntry']
              : undefined

    const items = snapshot.items
      .filter(
        (i) =>
          i.objectId === obj.id ||
          (obj.pluginKind === 'computer' && i.kind === 'bookmark') ||
          ((obj.pluginKind === 'album' || obj.pluginKind === 'easel') && (i.kind === 'artwork' || i.kind === 'postcard')) ||
          (obj.pluginKind === 'diary' && i.kind === 'note')
      )
      .slice(0, 6)
    const events = snapshot.events
      .filter(
        (e) =>
          e.objectId === obj.id ||
          (obj.pluginKind === 'calendar' && (e.kind === 'schedule' || e.kind === 'plan'))
      )
      .slice(0, 6)

    return (
      <div className="space-y-4 rounded-(--card-radius) border bg-card p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <ObjectIcon name={obj.icon} className="size-4 text-muted-foreground" />
            <h3 className="text-sm font-medium">{obj.name}</h3>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={busy}
              onClick={() => void handleDeleteObject(obj)}
              aria-label="删除家具"
              title="移除此家具"
            >
              <IconTrash />
            </Button>
            <Button variant="ghost" size="icon-xs" onClick={onReset} aria-label="关闭检查器">
              <IconX />
            </Button>
          </div>
        </div>

        <p className="text-xs text-muted-foreground">{obj.description}</p>

        {/* Live persistent object state preview */}
        {(statePreview || lastObs) && (
          <div className="rounded-md border bg-muted/35 px-3 py-2 text-xs leading-relaxed text-foreground">
            <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              当前状态观测
            </div>
            <div>{lastObs || statePreview}</div>
          </div>
        )}

        {/* Interactive test action bar */}
        <div className="space-y-2">
          <Input
            value={interactNote}
            onChange={(e) => setInteractNote(e.target.value)}
            placeholder="输入想让 TA 做的事（如：打开电脑看看屏幕 / 翻翻冰箱）"
            className="h-8 text-xs"
          />
          <div className="flex flex-wrap gap-1.5">
            {snapshot.residents.map((res) => (
              <Button
                key={res.presetId}
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void handleUseObject(res.presetId, obj)}
              >
                {busy && <Spinner />}
                让 {res.displayName} 互动
              </Button>
            ))}
            {primaryResident && (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => void handleInspectObject(primaryResident.presetId, obj)}
              >
                <IconEye />
                查看状态
              </Button>
            )}
            {obj.uiRoute && (
              <Button size="xs" variant="ghost" onClick={() => void navigate(obj.uiRoute!)}>
                <IconExternalLink />
                插件页
              </Button>
            )}
          </div>
        </div>

        {/* Sleep guard prompt */}
        {sleepConfirmFor && (
          <div className="space-y-2 rounded-md border border-status-warning/40 bg-status-warning/8 p-2.5 text-xs">
            <p className="text-foreground">TA 正在熟睡中，睡觉时不会跑去用家具。确定要先叫醒 TA 吗？（可能会有起床气）</p>
            <div className="flex gap-1.5">
              <Button
                size="xs"
                variant="default"
                disabled={busy}
                onClick={() => void handleUseObject(sleepConfirmFor.presetId, sleepConfirmFor.obj, true)}
              >
                轻声叫醒并互动
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setSleepConfirmFor(undefined)}>
                算了让 TA 睡
              </Button>
            </div>
          </div>
        )}

        <Separator />

        {/* Driver / Execution Mode Selector (Real Device / Registered Tool / Simulator LLM / Rule) */}
        <Section title="驱动与交互方式">
          <div className="space-y-2.5">
            <Field>
              <FieldLabel className="text-xs">执行模式</FieldLabel>
              <Select
                items={DRIVER_MODE_OPTIONS}
                value={objMode}
                onValueChange={(next) => {
                  if (
                    next === 'device' ||
                    next === 'tool' ||
                    next === 'simulator' ||
                    next === 'rule' ||
                    next === 'disabled'
                  ) {
                    setObjMode(next)
                  }
                }}
              >
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {DRIVER_MODE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        <OptionText>{opt.label}</OptionText>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            {objMode === 'tool' && (
              <Field>
                <FieldLabel className="text-xs">绑定已注册工具（{toolOptions.length} 个可用）</FieldLabel>
                {toolOptions.length > 0 ? (
                  <Select
                    items={toolOptions}
                    value={objTool}
                    onValueChange={(next) => {
                      if (next) setObjTool(next)
                    }}
                  >
                    <SelectTrigger size="sm" className="w-full">
                      <SelectValue placeholder="选择一个工具" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {toolOptions.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            <OptionText>{opt.label}</OptionText>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="text-xs text-muted-foreground">当前没有检测到已注册的工具。</p>
                )}
              </Field>
            )}

            {objMode === 'device' && (
              <Field>
                <FieldLabel className="text-xs">真实设备驱动（如 computer_use）</FieldLabel>
                {driverOptions.length > 0 ? (
                  <Select
                    items={driverOptions}
                    value={objDriver}
                    onValueChange={(next) => {
                      if (next) setObjDriver(next)
                    }}
                  >
                    <SelectTrigger size="sm" className="w-full">
                      <SelectValue placeholder="选择设备驱动" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {driverOptions.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            <OptionText>{opt.label}</OptionText>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    接口已预留（`registerObjectDriver`）。暂未安装外部设备驱动，建议先切为「世界模拟模型」或「真实注册工具」。
                  </p>
                )}
              </Field>
            )}

            {objMode === 'simulator' && (
              <Field>
                <FieldLabel className="text-xs">模拟提示补充（可选）</FieldLabel>
                <Input
                  value={objSimPrompt}
                  onChange={(e) => setObjSimPrompt(e.target.value)}
                  placeholder="例如：这台电脑常开着音游论坛和代码编辑器"
                  className="h-8 text-xs"
                />
              </Field>
            )}

            <Button size="xs" variant="outline" disabled={busy} onClick={() => void handleSaveObjectBinding(obj)}>
              保存驱动设置
            </Button>
          </div>
        </Section>

        <Facts
          rows={[
            room ? { label: '所在房间', value: room.name } : false,
            { label: '实体类型', value: obj.pluginKind },
            obj.pluginId ? { label: '关联插件', value: <span className="font-mono text-xs">{obj.pluginId}</span> } : false
          ]}
        />

        {items.length > 0 && (
          <>
            <Separator />
            <Section title={`关联物品与书签（${items.length}）`}>
              <div className="divide-y rounded-lg border">
                {items.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-2 px-2.5 py-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{item.name}</div>
                      <div className="line-clamp-2 text-muted-foreground">{item.description}</div>
                    </div>
                    <Button variant="ghost" size="icon-xs" onClick={() => void handleDeleteItem(item.id)}>
                      <IconTrash />
                    </Button>
                  </div>
                ))}
              </div>
            </Section>
          </>
        )}

        <Separator />
        <Section title={`近期记录（${events.length}）`}>
          {events.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('room.noRecords')}</p>
          ) : (
            <div className="divide-y text-xs">
              {events.map((evt) => (
                <div key={evt.id} className="py-2 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{evt.title}</span>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {new Date(evt.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="mt-0.5 text-muted-foreground">{evt.content}</p>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    )
  }

  // 2. Room Inspector (with non-destructive Room Regeneration)
  if (target.kind === 'room') {
    const room = snapshot.rooms.find((r) => r.id === target.roomId)
    if (!room) return null
    const objects = snapshot.objects.filter((o) => o.roomId === room.id)
    const items = snapshot.items.filter((i) => i.roomId === room.id)
    const occupants = snapshot.residents.filter((r) => r.currentRoomId === room.id)

    const handleRegenRoom = async () => {
      setBusy(true)
      try {
        const res = await callAction('character-world.room.regenerate', { roomId: room.id })
        toast.success(res.message)
      } catch (error) {
        toast.error(apiErrorMessage(error))
      } finally {
        setBusy(false)
      }
    }

    return (
      <div className="space-y-4 rounded-(--card-radius) border bg-card p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-medium">{room.name}</h3>
          <Button variant="ghost" size="icon-xs" onClick={onReset} aria-label="返回角色概览">
            <IconX />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{room.description}</p>
        <Facts
          rows={[
            { label: '归属', value: room.ownerPresetId ?? '公共空间' },
            { label: '当前在场', value: occupants.length > 0 ? occupants.map((o) => o.displayName).join('、') : '无人' },
            { label: '物件数量', value: `${objects.length} 件家具 · ${items.length} 件小物` }
          ]}
        />
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void handleRegenRoom()}>
          {busy ? <Spinner /> : <IconRefresh />}
          重新布置此房间
        </Button>
        <Separator />
        <Section title="房间物件">
          <div className="divide-y rounded-lg border">
            {objects.map((obj) => (
              <button
                key={obj.id}
                type="button"
                onClick={() => onSelectObject(obj)}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted/40"
              >
                <span className="flex items-center gap-2 font-medium">
                  <ObjectIcon name={obj.icon} className="size-3.5 text-muted-foreground" />
                  {obj.name}
                </span>
                <span className="text-muted-foreground">{obj.binding?.mode ?? 'rule'}</span>
              </button>
            ))}
          </div>
        </Section>
      </div>
    )
  }

  // 3. Editable & Regenerable Schedule Block Inspector
  if (target.kind === 'block') {
    const { block, presetId, blockIndex } = target

    const handleSaveBlock = async () => {
      setBusy(true)
      try {
        const res = await callAction('character-world.schedule.updateBlock', {
          presetId,
          blockIndex,
          activity: blockActivity,
          kind: blockKind,
          mood: blockMood,
          detail: blockDetail
        })
        if (res.ok) toast.success(res.message)
        else toast.error(res.message)
      } catch (error) {
        toast.error(apiErrorMessage(error))
      } finally {
        setBusy(false)
      }
    }

    const handleRegenBlock = async () => {
      setBusy(true)
      try {
        const res = await callAction('character-world.schedule.regenerateBlock', {
          presetId,
          blockIndex,
          forceLlm: state.hasLlm
        })
        if (res.ok) toast.success(res.message)
        else toast.error(res.message)
      } catch (error) {
        toast.error(apiErrorMessage(error))
      } finally {
        setBusy(false)
      }
    }

    return (
      <div className="space-y-4 rounded-(--card-radius) border bg-card p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-medium">时段编辑</h3>
            <p className="font-mono text-xs tabular-nums text-muted-foreground">
              {block.start} – {block.end}
            </p>
          </div>
          <Button variant="ghost" size="icon-xs" onClick={onReset} aria-label="返回角色概览">
            <IconX />
          </Button>
        </div>

        <div className="space-y-2.5">
          <Field>
            <FieldLabel className="text-xs">安排内容</FieldLabel>
            <Input value={blockActivity} onChange={(e) => setBlockActivity(e.target.value)} className="h-8 text-xs" />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field>
              <FieldLabel className="text-xs">类型</FieldLabel>
              <Select
                items={KIND_OPTIONS}
                value={blockKind}
                onValueChange={(next) => {
                  if (next === 'free' || next === 'busy' || next === 'outing' || next === 'sleep') setBlockKind(next)
                }}
              >
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {KIND_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        <OptionText>{opt.label}</OptionText>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel className="text-xs">预期心情</FieldLabel>
              <Input value={blockMood} onChange={(e) => setBlockMood(e.target.value)} className="h-8 text-xs" />
            </Field>
          </div>
          <Field>
            <FieldLabel className="text-xs">备注</FieldLabel>
            <Input value={blockDetail} onChange={(e) => setBlockDetail(e.target.value)} className="h-8 text-xs" />
          </Field>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" disabled={busy} onClick={() => void handleSaveBlock()}>
            {busy && <Spinner />}
            保存时段
          </Button>
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void handleRegenBlock()}>
            <IconRefresh />
            重生成此时段
          </Button>
        </div>
      </div>
    )
  }

  // 4. Default: Resident Presence Inspector (Vitals + Sleep/Wakeup + Delivery + Contextual Actions)
  const resident = snapshot.residents.find((r) => r.presetId === target.presetId) ?? snapshot.residents[0]
  if (!resident) return null
  const room = snapshot.rooms.find((r) => r.id === resident.currentRoomId)
  const pending = resident.pendingShares.filter((s) => !s.sharedAt)
  const items = snapshot.items.filter((i) => i.ownerPresetId === resident.presetId).slice(0, 6)
  const isAsleep = resident.sleep?.state === 'asleep'
  const isGroggy = resident.sleep?.state === 'groggy'
  const delivery = resident.activeDelivery
  const deliveryEta =
    delivery?.status === 'ordered' ? Math.max(1, Math.round((delivery.arrivesAt - now) / 60_000)) : undefined

  return (
    <div className="space-y-4 rounded-(--card-radius) border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-full bg-primary/15 text-sm font-medium text-primary">
            {resident.displayName.slice(0, 1)}
          </span>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{resident.displayName}</div>
            <div className="truncate text-xs text-muted-foreground">
              {room?.name ?? '房间'} · {resident.activity}
            </div>
          </div>
        </div>
        <Badge variant="secondary">{resident.mood}</Badge>
      </div>

      {/* At-a-Glance Vitals: Energy / Hunger / Mood */}
      <div className="grid grid-cols-3 gap-2.5 rounded-lg border bg-muted/25 p-2.5">
        <VitalBar label="精力" value={resident.needs.energy ?? 75} tone="bg-status-info" />
        <VitalBar label="饱腹" value={resident.needs.hunger ?? 75} tone="bg-status-warning" />
        <VitalBar label="心情" value={resident.needs.mood ?? 75} tone="bg-status-success" />
      </div>

      {/* Active delivery banner */}
      {delivery && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-status-warning/35 bg-status-warning/8 px-3 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <IconMoped className="size-4 shrink-0 text-status-warning" />
            <div className="min-w-0">
              <div className="truncate font-medium">外卖：{delivery.dish}</div>
              <div className="text-muted-foreground">
                {delivery.status === 'ordered'
                  ? `骑手配送中 · 约 ${deliveryEta} 分钟达`
                  : delivery.status === 'arrived'
                    ? '已放门口，等待取餐'
                    : '正在津津有味地吃'}
              </div>
            </div>
          </div>
        </div>
      )}

      {resident.activityDetail && (
        <p className="text-xs leading-relaxed text-muted-foreground">{resident.activityDetail}</p>
      )}

      {/* Contextual Actions */}
      <div className="flex flex-wrap gap-1.5">
        {isAsleep ? (
          <>
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void handleWakeUp(resident.presetId, 'gentle')}>
              <IconAlarm />
              轻声叫醒
            </Button>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void handleWakeUp(resident.presetId, 'abrupt')}>
              摇醒（易有起床气）
            </Button>
          </>
        ) : (
          <>
            {isGroggy && (
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void handleSleepBack(resident.presetId)}>
                <IconMoon />
                哄回去继续睡
              </Button>
            )}
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void handleReroll(resident.presetId)}>
              <IconDice5 />
              换件事做
            </Button>
            {state.hasLlm && (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void handleTriggerAutonomous(resident.presetId)}
              >
                {busy ? <Spinner /> : <IconSparkles />}
                自主探索一次
              </Button>
            )}
          </>
        )}
        <Button size="xs" variant="outline" onClick={() => onOpenDelivery(resident.presetId)}>
          <IconMoped />
          点外卖
        </Button>
        <Button size="xs" variant="ghost" onClick={() => onOpenGift(resident.presetId)}>
          <IconGift />
          放小物
        </Button>
      </div>

      {pending.length > 0 && (
        <>
          <Separator />
          <Section title="待聊天分享的见闻">
            <ul className="space-y-1.5 text-xs text-muted-foreground">
              {pending.slice(0, 4).map((share) => (
                <li key={share.id} className="leading-relaxed">
                  {share.summary}
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}

      {items.length > 0 && (
        <>
          <Separator />
          <Section title={`房间小物（${items.length}）`}>
            <div className="divide-y rounded-lg border">
              {items.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                  <span className="truncate font-medium">{item.name}</span>
                  <span className="shrink-0 text-muted-foreground">{item.kind}</span>
                </div>
              ))}
            </div>
          </Section>
        </>
      )}

      <Separator />
      <Collapsible open={telemetryOpen} onOpenChange={setTelemetryOpen}>
        <CollapsibleTrigger
          render={
            <button
              type="button"
              className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            />
          }
        >
          <span>全部数值与心绪</span>
          <IconChevronDown className={cn('size-3.5 transition-transform', telemetryOpen && 'rotate-180')} />
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-3 space-y-3">
          <Facts
            rows={NEED_KEYS.map((key) => ({
              label: t(`needs.${key}`),
              value: <span className="font-mono tabular-nums">{Math.round(resident.needs[key] ?? 70)}%</span>
            }))}
          />
          {resident.thoughts.length > 0 && (
            <div className="space-y-1 text-xs text-muted-foreground">
              <div className="font-medium text-foreground">当前心绪</div>
              {resident.thoughts.slice(0, 4).map((th) => (
                <div key={th.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">{th.label}</span>
                  <span className="shrink-0 font-mono tabular-nums">
                    {th.valence >= 0 ? `+${th.valence}` : th.valence}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
