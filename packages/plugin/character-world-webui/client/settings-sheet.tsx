import * as React from 'react'
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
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
  SettingRow,
  Spinner,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useConfirmClose } from '@chatluna/ui-client/client'
import { IconPlayerPlay, IconPlus, IconRefresh, IconTrash, IconUserPlus, IconX } from '@tabler/icons-react'
import type {
  CustomHeartbeatAction,
  ObjectDriverMode,
  ObjectPluginKind,
  WeatherSourceMode,
  WorldMode
} from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'
import { WorldModelField } from './model-field'

export interface WorldSettingsDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly state: CharacterWorldWebuiState
  readonly onRebuild: () => void
}

const MODE_OPTIONS: readonly { readonly value: WorldMode; readonly label: string }[] = [
  { value: 'hybrid', label: '混合模式（每日模型日程 + 轻量推进）' },
  { value: 'autonomous', label: '自主模式（每日日程 + 自定义心跳探索）' },
  { value: 'deterministic', label: '轻量后台（仅每日日程用模型，后台零 Token）' }
]

const DEFAULT_OBJ_MODE_OPTIONS: readonly { readonly value: ObjectDriverMode; readonly label: string }[] = [
  { value: 'simulator', label: '世界模拟模型（推荐，维护持续屏幕/状态）' },
  { value: 'tool', label: '真实注册工具（无工具时降级模拟）' },
  { value: 'device', label: '真实设备驱动（预留 computer_use 等接口）' },
  { value: 'rule', label: '轻量规则模板（零 Token）' }
]

const WEATHER_SOURCE_OPTIONS: readonly { readonly value: WeatherSourceMode; readonly label: string }[] = [
  { value: 'auto', label: '自动（优先搜索 + 模型提取，失败降级直查）' },
  { value: 'direct', label: '直查实况天气（wttr.in，零 Token）' },
  { value: 'virtual', label: '虚拟昼夜天气（不联网）' }
]

const OBJECT_KIND_OPTIONS: readonly { readonly value: ObjectPluginKind | 'none'; readonly label: string }[] = [
  { value: 'none', label: '不限物件' },
  { value: 'phone', label: '手机' },
  { value: 'computer', label: '电脑' },
  { value: 'diary', label: '日记本' },
  { value: 'bookshelf', label: '书架' },
  { value: 'album', label: '画架与相册' },
  { value: 'door', label: '玄关/出门' }
]

/**
 * Centered Permission-style Settings Dialog (`sm:max-w-2xl`, sticky header with Save + X, tabbed scrollable body).
 */
export function WorldSettingsDialog({ open, onOpenChange, state, onRebuild }: WorldSettingsDialogProps) {
  const world = state.snapshot.world!
  const s = world.settings

  const [tab, setTab] = React.useState<'general' | 'heartbeat' | 'space'>('general')
  const [busy, setBusy] = React.useState(false)
  const [dirty, setDirty] = React.useState(false)

  // General & Model settings
  const [mode, setMode] = React.useState<WorldMode>(s.mode)
  const [model, setModel] = React.useState(s.model ?? '')
  const [smallModel, setSmallModel] = React.useState(s.smallModel ?? '')
  const [simModel, setSimModel] = React.useState(s.simModel ?? '')
  const [defaultObjMode, setDefaultObjMode] = React.useState<ObjectDriverMode>(s.defaultObjectMode ?? 'simulator')
  const [budget, setBudget] = React.useState(s.dailyLlmBudgetPerResident)
  const [idleFreeze, setIdleFreeze] = React.useState(s.idleFreezeDays)
  const [wakeGrace, setWakeGrace] = React.useState(s.wakeGraceMinutes ?? 15)
  const [quietStart, setQuietStart] = React.useState(s.quietHours[0])
  const [quietEnd, setQuietEnd] = React.useState(s.quietHours[1])
  const [weatherLocation, setWeatherLocation] = React.useState(s.weatherLocation ?? '')
  const [weatherSource, setWeatherSource] = React.useState<WeatherSourceMode>(s.weatherSource ?? 'auto')

  // Heartbeat, tools & multi-group browse
  const [heartbeatInterval, setHeartbeatInterval] = React.useState(s.autonomousIntervalMin)
  const [allowSearch, setAllowSearch] = React.useState(s.allowAutonomousSearch)
  const [allowDraw, setAllowDraw] = React.useState(s.allowAutonomousDraw)
  const [allowGroupBrowse, setAllowGroupBrowse] = React.useState(s.allowAutonomousGroupBrowse ?? true)
  const [allowDelivery, setAllowDelivery] = React.useState(s.allowAutonomousDelivery ?? true)
  const [allowProactive, setAllowProactive] = React.useState(s.allowProactiveShare)
  const [allowedTools, setAllowedTools] = React.useState<string[]>([...(s.allowedAutonomousTools ?? [])])
  const [browseChannels, setBrowseChannels] = React.useState<string[]>([...(s.browseChannels ?? [])])
  const [customActions, setCustomActions] = React.useState<CustomHeartbeatAction[]>([
    ...(s.customHeartbeatActions ?? [])
  ])

  // New custom heartbeat action draft
  const [newActionName, setNewActionName] = React.useState('')
  const [newActionPrompt, setNewActionPrompt] = React.useState('')
  const [newActionKind, setNewActionKind] = React.useState<ObjectPluginKind | 'none'>('none')

  // Space: add object
  const [addRoomId, setAddRoomId] = React.useState(state.snapshot.rooms[0]?.id ?? '')
  const [addSpecKey, setAddSpecKey] = React.useState(state.objectSpecs[0]?.key ?? 'phone')
  const [addObjName, setAddObjName] = React.useState('')

  React.useEffect(() => {
    if (!open) return
    setMode(s.mode)
    setModel(s.model ?? '')
    setSmallModel(s.smallModel ?? '')
    setSimModel(s.simModel ?? '')
    setDefaultObjMode(s.defaultObjectMode ?? 'simulator')
    setBudget(s.dailyLlmBudgetPerResident)
    setIdleFreeze(s.idleFreezeDays)
    setWakeGrace(s.wakeGraceMinutes ?? 15)
    setQuietStart(s.quietHours[0])
    setQuietEnd(s.quietHours[1])
    setWeatherLocation(s.weatherLocation ?? '')
    setWeatherSource(s.weatherSource ?? 'auto')
    setHeartbeatInterval(s.autonomousIntervalMin)
    setAllowSearch(s.allowAutonomousSearch)
    setAllowDraw(s.allowAutonomousDraw)
    setAllowGroupBrowse(s.allowAutonomousGroupBrowse ?? true)
    setAllowDelivery(s.allowAutonomousDelivery ?? true)
    setAllowProactive(s.allowProactiveShare)
    setAllowedTools([...(s.allowedAutonomousTools ?? [])])
    setBrowseChannels([...(s.browseChannels ?? [])])
    setCustomActions([...(s.customHeartbeatActions ?? [])])
    setDirty(false)
  }, [open, world.updatedAt])

  const [requestClose, confirmClose] = useConfirmClose(dirty, () => onOpenChange(false))

  const mark = <T,>(setter: React.Dispatch<React.SetStateAction<T>>) => (val: T) => {
    setter(val)
    setDirty(true)
  }

  const handleSave = async () => {
    setBusy(true)
    try {
      await callAction('character-world.settings.update', {
        mode,
        model: model.trim() || undefined,
        smallModel: smallModel.trim() || undefined,
        simModel: simModel.trim() || undefined,
        defaultObjectMode: defaultObjMode,
        dailyLlmBudgetPerResident: Math.max(1, Number(budget) || 6),
        idleFreezeDays: Math.max(1, Number(idleFreeze) || 3),
        wakeGraceMinutes: Math.max(5, Number(wakeGrace) || 15),
        quietHours: [Math.max(0, Math.min(23, Number(quietStart) || 23)), Math.max(0, Math.min(23, Number(quietEnd) || 7))],
        weatherLocation: weatherLocation.trim() || undefined,
        weatherSource,
        autonomousIntervalMin: Math.max(10, Number(heartbeatInterval) || 45),
        allowAutonomousSearch: allowSearch,
        allowAutonomousDraw: allowDraw,
        allowAutonomousGroupBrowse: allowGroupBrowse,
        allowAutonomousDelivery: allowDelivery,
        allowProactiveShare: allowProactive,
        allowedAutonomousTools: allowedTools,
        browseChannels,
        customHeartbeatActions: customActions
      })
      toast.success('世界设置已保存')
      setDirty(false)
      onOpenChange(false)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleRefreshWeather = async () => {
    setBusy(true)
    try {
      await callAction('character-world.settings.update', {
        weatherLocation: weatherLocation.trim() || undefined,
        weatherSource
      })
      const res = await callAction('character-world.weather.refresh', {})
      if (res.ok) toast.success(res.message)
      else toast.info(res.message)
      setDirty(false)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleAddCustomAction = () => {
    if (!newActionName.trim() || !newActionPrompt.trim()) return
    const item: CustomHeartbeatAction = {
      id: `hb_${Date.now().toString(36)}`,
      name: newActionName.trim().slice(0, 24),
      prompt: newActionPrompt.trim().slice(0, 240),
      enabled: true,
      ...(newActionKind !== 'none' ? { objectKind: newActionKind } : {})
    }
    setCustomActions((prev) => [...prev, item])
    setNewActionName('')
    setNewActionPrompt('')
    setNewActionKind('none')
    setDirty(true)
  }

  const handleTestCustomAction = async (actionId: string) => {
    const firstResident = state.snapshot.residents[0]
    if (!firstResident) return
    setBusy(true)
    try {
      // Save first if dirty so backend sees the custom action
      if (dirty) {
        await callAction('character-world.settings.update', { customHeartbeatActions: customActions })
        setDirty(false)
      }
      const res = await callAction('character-world.autonomous.trigger', {
        presetId: firstResident.presetId,
        customActionId: actionId
      })
      if (res.ran) toast.success(`已试跑自定义心跳：${res.action}`)
      else toast.info(`未触发：${res.reason ?? 'idle'}`)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleMoveIn = async (presetId: string) => {
    setBusy(true)
    try {
      await callAction('character-world.resident.moveIn', { presetId })
      toast.success(`已为 ${presetId} 办理入住`)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleAddObject = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!addRoomId || !addSpecKey) return
    setBusy(true)
    try {
      await callAction('character-world.object.add', {
        roomId: addRoomId,
        specKey: addSpecKey,
        name: addObjName.trim() || undefined
      })
      toast.success('已添置家具')
      setAddObjName('')
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const toggleItem = (list: string[], value: string, setter: (next: string[]) => void) => {
    setter(list.includes(value) ? list.filter((x) => x !== value) : [...list, value])
    setDirty(true)
  }

  const availablePresets = state.presets.filter((p) => !p.residentInWorld)
  const roomOptions = state.snapshot.rooms.map((r) => ({ value: r.id, label: r.name }))
  const specOptions = state.objectSpecs.map((sp) => ({ value: sp.key, label: sp.name }))

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) requestClose()
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        {/* Permission-style sticky top bar */}
        <div className="flex items-center gap-2 border-b py-3 pr-3 pl-4">
          <DialogTitle className="min-w-0 flex-1 text-base font-medium">世界与心跳设置</DialogTitle>
          <Button size="sm" disabled={busy || !dirty} onClick={() => void handleSave()}>
            {busy && <Spinner />}
            保存设置
          </Button>
          <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="关闭" />}>
            <IconX />
          </DialogClose>
        </div>

        <Tabs
          value={tab}
          onValueChange={(next) => {
            if (next === 'general' || next === 'heartbeat' || next === 'space') setTab(next)
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="border-b px-4">
            <TabsList variant="line">
              <TabsTrigger value="general">基础与模型</TabsTrigger>
              <TabsTrigger value="heartbeat">自主心跳与群聊</TabsTrigger>
              <TabsTrigger value="space">居民与房间</TabsTrigger>
            </TabsList>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {/* Tab 1: General & Models */}
            <TabsContent value="general" className="mt-0 space-y-5">
              <Section title="模型与推演策略">
                <div className="divide-y">
                  <SettingRow
                    title="主规划模型"
                    description="用于每日日程规划与自主探索决策（即使后台选择轻量模式，每日日程也会优先使用此模型生成）。"
                  >
                    <div className="w-60">
                      <WorldModelField
                        value={model}
                        onChange={(next) => {
                          setModel(next ?? '')
                          setDirty(true)
                        }}
                        placeholder="默认使用 @chat"
                      />
                    </div>
                  </SettingRow>
                  <SettingRow
                    title="世界模拟模型（家具 / 电脑推演）"
                    description="当电脑、手机、冰箱等物件选择「世界模拟模型」时，由该独立模型维护真实屏幕与状态，留空则回退小模型。"
                  >
                    <div className="w-60">
                      <WorldModelField
                        value={simModel}
                        onChange={(next) => {
                          setSimModel(next ?? '')
                          setDirty(true)
                        }}
                        placeholder="留空回退小模型 / @small"
                      />
                    </div>
                  </SettingRow>
                  <SettingRow title="轻量微场景模型" description="用于室友串门对话与单段日程重生成。">
                    <div className="w-60">
                      <WorldModelField
                        value={smallModel}
                        onChange={(next) => {
                          setSmallModel(next ?? '')
                          setDirty(true)
                        }}
                        placeholder="默认使用 @small"
                      />
                    </div>
                  </SettingRow>
                  <SettingRow title="后台运行模式" description="控制日常推演的活跃程度。">
                    <Select
                      items={MODE_OPTIONS}
                      value={mode}
                      onValueChange={(next) => {
                        if (next === 'deterministic' || next === 'hybrid' || next === 'autonomous') {
                          setMode(next)
                          setDirty(true)
                        }
                      }}
                    >
                      <SelectTrigger size="sm" className="w-60">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {MODE_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              <OptionText>{opt.label}</OptionText>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </SettingRow>
                  <SettingRow
                    title="默认家具交互方式"
                    description="未单独配置驱动的设备类家具（电脑、手机等）默认使用的模式；可在房间检查器中按单件覆写。"
                  >
                    <Select
                      items={DEFAULT_OBJ_MODE_OPTIONS}
                      value={defaultObjMode}
                      onValueChange={(next) => {
                        if (next === 'device' || next === 'tool' || next === 'simulator' || next === 'rule' || next === 'disabled') {
                          setDefaultObjMode(next)
                          setDirty(true)
                        }
                      }}
                    >
                      <SelectTrigger size="sm" className="w-60">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {DEFAULT_OBJ_MODE_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              <OptionText>{opt.label}</OptionText>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </SettingRow>
                </div>
              </Section>

              <Separator />

              <Section title="地区天气与作息保护">
                <div className="divide-y">
                  <SettingRow
                    title="所在地区（实况天气）"
                    description={
                      world.weatherDetail
                        ? `当前已获取：${world.weatherDetail}`
                        : '填写城市或地区（如 上海 / 杭州 / Tokyo），留空使用虚拟昼夜天气。'
                    }
                  >
                    <div className="flex w-60 items-center gap-1.5">
                      <Input
                        value={weatherLocation}
                        onChange={(e) => {
                          setWeatherLocation(e.target.value)
                          setDirty(true)
                        }}
                        placeholder="上海 / 杭州 / Tokyo"
                        className="h-8 text-xs"
                      />
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={busy || !weatherLocation.trim()}
                        onClick={() => void handleRefreshWeather()}
                      >
                        查天气
                      </Button>
                    </div>
                  </SettingRow>
                  <SettingRow
                    title="天气获取方式"
                    description="自动模式默认用已注册的 web_search + 模型提取实况，无搜索工具时自动降级直查天气接口。"
                  >
                    <Select
                      items={WEATHER_SOURCE_OPTIONS}
                      value={weatherSource}
                      onValueChange={(next) => {
                        if (next === 'auto' || next === 'direct' || next === 'virtual') {
                          setWeatherSource(next)
                          setDirty(true)
                        }
                      }}
                    >
                      <SelectTrigger size="sm" className="w-60">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {WEATHER_SOURCE_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              <OptionText>{opt.label}</OptionText>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </SettingRow>
                  <SettingRow
                    title="被叫醒后的清醒对话窗口（分钟）"
                    description="睡眠中被 @ 或叫醒后保持清醒接话的时长，超时安静后再自动回床继续睡。"
                  >
                    <Input
                      type="number"
                      min={5}
                      max={60}
                      value={wakeGrace}
                      onChange={(e) => {
                        setWakeGrace(Number(e.target.value))
                        setDirty(true)
                      }}
                      className="h-8 w-20 font-mono text-xs tabular-nums"
                    />
                  </SettingRow>
                  <SettingRow title="后台静音时段（24h）" description="此时段内不触发自动后台心跳与主动打扰。">
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        min={0}
                        max={23}
                        value={quietStart}
                        onChange={(e) => {
                          setQuietStart(Number(e.target.value))
                          setDirty(true)
                        }}
                        className="h-8 w-16 font-mono text-xs tabular-nums"
                      />
                      <span className="text-xs text-muted-foreground">至</span>
                      <Input
                        type="number"
                        min={0}
                        max={23}
                        value={quietEnd}
                        onChange={(e) => {
                          setQuietEnd(Number(e.target.value))
                          setDirty(true)
                        }}
                        className="h-8 w-16 font-mono text-xs tabular-nums"
                      />
                    </div>
                  </SettingRow>
                  <SettingRow title="每日后台预算上限" description="自主模式下每位居民每天最多执行几次后台心跳。">
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={budget}
                      onChange={(e) => {
                        setBudget(Number(e.target.value))
                        setDirty(true)
                      }}
                      className="h-8 w-20 font-mono text-xs tabular-nums"
                    />
                  </SettingRow>
                  <SettingRow title="无对话自动休眠天数" description="超过该天数没有用户聊天后暂停后台 LLM 调用。">
                    <Input
                      type="number"
                      min={1}
                      max={30}
                      value={idleFreeze}
                      onChange={(e) => {
                        setIdleFreeze(Number(e.target.value))
                        setDirty(true)
                      }}
                      className="h-8 w-20 font-mono text-xs tabular-nums"
                    />
                  </SettingRow>
                </div>
              </Section>
            </TabsContent>

            {/* Tab 2: Autonomous Heartbeat, All Tools & Multi-Group Lurk */}
            <TabsContent value="heartbeat" className="mt-0 space-y-5">
              <Section title="心跳频率与内置能力">
                <div className="divide-y">
                  <SettingRow title="自主心跳间隔（分钟）" description="自主模式下两次心跳之间的最短冷却时间。">
                    <Input
                      type="number"
                      min={10}
                      max={240}
                      value={heartbeatInterval}
                      onChange={(e) => {
                        setHeartbeatInterval(Number(e.target.value))
                        setDirty(true)
                      }}
                      className="h-8 w-20 font-mono text-xs tabular-nums"
                    />
                  </SettingRow>
                  <SettingRow
                    title="偷偷刷多个群聊（只读潜水）"
                    description="允许角色在空闲时翻看自己所在多个群聊的近期聊天，默默吃瓜并沉淀进记忆与想法。"
                  >
                    <Switch checked={allowGroupBrowse} onCheckedChange={mark(setAllowGroupBrowse)} />
                  </SettingRow>
                  <SettingRow title="自主点外卖" description="饿了且在餐段内时允许角色自己拿手机点外卖等送达。">
                    <Switch checked={allowDelivery} onCheckedChange={mark(setAllowDelivery)} />
                  </SettingRow>
                  <SettingRow title="自主联网搜索" description="允许用电脑搜索人设好奇的话题。">
                    <Switch checked={allowSearch} onCheckedChange={mark(setAllowSearch)} />
                  </SettingRow>
                  <SettingRow title="自主画架涂鸦" description="允许记录速写草稿与相册作品。">
                    <Switch checked={allowDraw} onCheckedChange={mark(setAllowDraw)} />
                  </SettingRow>
                  <SettingRow title="高重要度主动冒泡" description="关闭时所有心跳静默沉淀，只在下次聊天时自然提起。">
                    <Switch checked={allowProactive} onCheckedChange={mark(setAllowProactive)} />
                  </SettingRow>
                </div>
              </Section>

              <Separator />

              {/* Explorable Tools (default: ALL tools!) */}
              <Section
                title={`可探索工具范围（${allowedTools.length === 0 ? `全部 ${state.availableTools.length} 个已注册工具` : `已限定 ${allowedTools.length} 个`}）`}
              >
                <p className="mb-2 text-xs text-muted-foreground">
                  不勾选任何项表示默认允许角色探索<strong>全部已注册工具</strong>；勾选后仅限选中的工具。
                </p>
                {state.availableTools.length === 0 ? (
                  <p className="text-xs text-muted-foreground">当前没有检测到额外注册的工具。</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {state.availableTools.map((tool) => {
                      const active = allowedTools.includes(tool.name)
                      return (
                        <button
                          key={tool.name}
                          type="button"
                          onClick={() => toggleItem(allowedTools, tool.name, setAllowedTools)}
                          title={tool.description}
                          className={`rounded-md border px-2 py-1 font-mono text-xs transition-colors ${
                            active
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border bg-card text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {tool.name}
                        </button>
                      )
                    })}
                  </div>
                )}
              </Section>

              {/* Multi-group channels selector */}
              {state.boundChannels.length > 0 && (
                <>
                  <Separator />
                  <Section
                    title={`允许潜水的群聊列表（${browseChannels.length === 0 ? '全部绑定群聊' : `已选 ${browseChannels.length} 个`}）`}
                  >
                    <p className="mb-2 text-xs text-muted-foreground">
                      留空则允许角色刷所有绑定了该预设的群聊；勾选则只刷指定频道。
                    </p>
                    <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-lg border p-2.5">
                      {state.boundChannels.map((ch) => (
                        <label key={ch.conversationKey} className="flex cursor-pointer items-center gap-2 text-xs">
                          <Checkbox
                            checked={browseChannels.includes(ch.conversationKey)}
                            onCheckedChange={() => toggleItem(browseChannels, ch.conversationKey, setBrowseChannels)}
                          />
                          <span className="truncate font-mono">{ch.label}</span>
                          <Badge variant="outline" className="ml-auto text-[10px] font-normal">
                            {ch.presetId}
                          </Badge>
                        </label>
                      ))}
                    </div>
                  </Section>
                </>
              )}

              <Separator />

              {/* Custom Heartbeat Actions */}
              <Section title={`自定义心跳行为（${customActions.length}）`}>
                <p className="mb-2.5 text-xs text-muted-foreground">
                  自由定义角色在空闲心跳时可能会做的特色事（例如「翻看开源仓库」「研究新甜品配方」「整理歌单」）。
                </p>
                {customActions.length > 0 && (
                  <div className="mb-3 divide-y rounded-lg border">
                    {customActions.map((act) => (
                      <div key={act.id} className="flex items-start justify-between gap-2 px-3 py-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={act.enabled}
                              onCheckedChange={(checked) => {
                                setCustomActions((prev) =>
                                  prev.map((item) => (item.id === act.id ? { ...item, enabled: checked } : item))
                                )
                                setDirty(true)
                              }}
                            />
                            <span className="font-medium">{act.name}</span>
                            {act.objectKind && (
                              <Badge variant="outline" className="text-[10px] font-normal">
                                {act.objectKind}
                              </Badge>
                            )}
                          </div>
                          <p className="mt-1 text-muted-foreground">{act.prompt}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            disabled={busy}
                            title="立即试跑此心跳"
                            onClick={() => void handleTestCustomAction(act.id)}
                          >
                            <IconPlayerPlay />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            title="删除"
                            onClick={() => {
                              setCustomActions((prev) => prev.filter((item) => item.id !== act.id))
                              setDirty(true)
                            }}
                          >
                            <IconTrash />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      value={newActionName}
                      onChange={(e) => setNewActionName(e.target.value)}
                      placeholder="行为名称（如：逛二次元新番表）"
                      className="h-8 text-xs"
                    />
                    <Select
                      items={OBJECT_KIND_OPTIONS}
                      value={newActionKind}
                      onValueChange={(next) => {
                        const matched = OBJECT_KIND_OPTIONS.find((opt) => opt.value === next)
                        if (matched) setNewActionKind(matched.value)
                      }}
                    >
                      <SelectTrigger size="sm" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {OBJECT_KIND_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              <OptionText>{opt.label}</OptionText>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                  <Input
                    value={newActionPrompt}
                    onChange={(e) => setNewActionPrompt(e.target.value)}
                    placeholder="给模型的触发说明（如：在电脑或手机上看看今天有什么有趣的新番/热搜并记一条吐槽）"
                    className="h-8 text-xs"
                  />
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!newActionName.trim() || !newActionPrompt.trim()}
                    onClick={handleAddCustomAction}
                  >
                    <IconPlus />
                    添加自定义心跳
                  </Button>
                </div>
              </Section>
            </TabsContent>

            {/* Tab 3: Residents & Rooms */}
            <TabsContent value="space" className="mt-0 space-y-5">
              {availablePresets.length > 0 && (
                <Section title="办理更多角色入住">
                  <div className="divide-y rounded-lg border">
                    {availablePresets.map((preset) => (
                      <div key={preset.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{preset.name}</div>
                          <div className="truncate text-muted-foreground">{preset.id}</div>
                        </div>
                        <Button size="xs" variant="outline" disabled={busy} onClick={() => void handleMoveIn(preset.id)}>
                          <IconUserPlus />
                          入住
                        </Button>
                      </div>
                    ))}
                  </div>
                </Section>
              )}

              <Section title="添置房间家具与设备">
                <form onSubmit={handleAddObject} className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <Select
                      items={roomOptions}
                      value={addRoomId}
                      onValueChange={(next) => {
                        if (next) setAddRoomId(next)
                      }}
                    >
                      <SelectTrigger size="sm" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {roomOptions.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              <OptionText>{opt.label}</OptionText>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <Select
                      items={specOptions}
                      value={addSpecKey}
                      onValueChange={(next) => {
                        if (next) setAddSpecKey(next)
                      }}
                    >
                      <SelectTrigger size="sm" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {specOptions.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              <OptionText>{opt.label}</OptionText>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={addObjName}
                      onChange={(e) => setAddObjName(e.target.value)}
                      placeholder="自定义名称（留空用默认名）"
                      className="h-8 text-xs"
                    />
                    <Button type="submit" size="sm" variant="outline" disabled={busy}>
                      <IconPlus />
                      添置
                    </Button>
                  </div>
                </form>
              </Section>

              <Separator />

              <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed p-3 text-xs">
                <div>
                  <div className="font-medium text-foreground">重新运行搭建向导</div>
                  <div className="text-muted-foreground">按当前预设重新规划整个世界的布局与房间。</div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false)
                    onRebuild()
                  }}
                >
                  <IconRefresh />
                  重新搭建
                </Button>
              </div>
            </TabsContent>
          </div>
        </Tabs>

        {confirmClose}
      </DialogContent>
    </Dialog>
  )
}
