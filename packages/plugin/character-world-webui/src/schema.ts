import { Schema, schemaDocument, type SchemaDocument } from '@chatluna/schema'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
import type { AvailableToolSummary, BoundChannelSummary, WorldSettings } from 'chatluna-plugin-character-world'

export interface WorldSettingsFormValue {
  model?: string
  simModel?: string
  smallModel?: string
  mode: WorldSettings['mode']
  defaultObjectMode: NonNullable<WorldSettings['defaultObjectMode']>
  weatherLocation?: string
  weatherSource: NonNullable<WorldSettings['weatherSource']>
  wakeGraceMinutes: number
  quietHoursStart: number
  quietHoursEnd: number
  idleFreezeDays: number
  dailyLlmBudgetPerResident: number
  autonomousIntervalMin: number
  allowAutonomousGroupBrowse: boolean
  allowAutonomousDelivery: boolean
  allowAutonomousSearch: boolean
  allowAutonomousDraw: boolean
  allowDreams: boolean
  allowIllness: boolean
  allowGossip: boolean
  allowIncidents: boolean
  allowGroupObserver: boolean
  antiRepetitionWindowDays: number
  calendarLeadDays: number
  proactiveCooldownMin: number
  allowProactiveShare: boolean
  allowedAutonomousTools: string[]
  browseChannels: string[]
  customHeartbeatActions: {
    id?: string
    name: string
    objectKind?: string
    prompt: string
    enabled: boolean
  }[]
}

export function settingsToFormValue(s: WorldSettings): WorldSettingsFormValue {
  return {
    model: s.model ?? '',
    simModel: s.simModel ?? '',
    smallModel: s.smallModel ?? '',
    mode: s.mode,
    defaultObjectMode: s.defaultObjectMode ?? 'simulator',
    weatherLocation: s.weatherLocation ?? '',
    weatherSource: s.weatherSource ?? 'auto',
    wakeGraceMinutes: s.wakeGraceMinutes ?? 15,
    quietHoursStart: s.quietHours[0],
    quietHoursEnd: s.quietHours[1],
    idleFreezeDays: s.idleFreezeDays,
    dailyLlmBudgetPerResident: s.dailyLlmBudgetPerResident,
    autonomousIntervalMin: s.autonomousIntervalMin,
    allowAutonomousGroupBrowse: s.allowAutonomousGroupBrowse ?? true,
    allowAutonomousDelivery: s.allowAutonomousDelivery ?? true,
    allowAutonomousSearch: s.allowAutonomousSearch,
    allowAutonomousDraw: s.allowAutonomousDraw,
    allowDreams: s.allowDreams ?? true,
    allowIllness: s.allowIllness ?? true,
    allowGossip: s.allowGossip ?? true,
    allowIncidents: s.allowIncidents ?? true,
    allowGroupObserver: s.allowGroupObserver ?? true,
    antiRepetitionWindowDays: s.antiRepetitionWindowDays ?? 4,
    calendarLeadDays: s.calendarLeadDays ?? 5,
    proactiveCooldownMin: s.proactiveCooldownMin ?? 120,
    allowProactiveShare: s.allowProactiveShare,
    allowedAutonomousTools: [...(s.allowedAutonomousTools ?? [])],
    browseChannels: [...(s.browseChannels ?? [])],
    customHeartbeatActions: (s.customHeartbeatActions ?? []).map((item) => ({
      id: item.id,
      name: item.name,
      objectKind: item.objectKind ?? '',
      prompt: item.prompt,
      enabled: item.enabled
    }))
  }
}

export function formValueToSettingsPatch(raw: Record<string, unknown>): Partial<WorldSettings> {
  const str = (k: string) => (typeof raw[k] === 'string' ? raw[k].trim() || undefined : undefined)
  const num = (k: string) => (typeof raw[k] === 'number' ? raw[k] : undefined)
  const bool = (k: string) => (typeof raw[k] === 'boolean' ? raw[k] : undefined)
  const strArr = (k: string) =>
    Array.isArray(raw[k]) ? raw[k].filter((x): x is string => typeof x === 'string') : undefined

  const mode = raw['mode']
  const defaultObjMode = raw['defaultObjectMode']
  const weatherSource = raw['weatherSource']
  const qStart = num('quietHoursStart')
  const qEnd = num('quietHoursEnd')
  const rawActions = Array.isArray(raw['customHeartbeatActions']) ? raw['customHeartbeatActions'] : undefined

  return {
    ...('model' in raw ? { model: str('model') } : {}),
    ...('simModel' in raw ? { simModel: str('simModel') } : {}),
    ...('smallModel' in raw ? { smallModel: str('smallModel') } : {}),
    ...(mode === 'hybrid' || mode === 'autonomous' || mode === 'deterministic' ? { mode } : {}),
    ...(defaultObjMode === 'device' ||
    defaultObjMode === 'tool' ||
    defaultObjMode === 'simulator' ||
    defaultObjMode === 'rule' ||
    defaultObjMode === 'disabled'
      ? { defaultObjectMode: defaultObjMode }
      : {}),
    ...('weatherLocation' in raw ? { weatherLocation: str('weatherLocation') } : {}),
    ...(weatherSource === 'auto' || weatherSource === 'direct' || weatherSource === 'virtual' ? { weatherSource } : {}),
    ...(num('wakeGraceMinutes') !== undefined
      ? { wakeGraceMinutes: clampInt(num('wakeGraceMinutes')!, 5, 60, 15) }
      : {}),
    ...(num('idleFreezeDays') !== undefined ? { idleFreezeDays: clampInt(num('idleFreezeDays')!, 1, 30, 3) } : {}),
    ...(num('dailyLlmBudgetPerResident') !== undefined
      ? { dailyLlmBudgetPerResident: clampInt(num('dailyLlmBudgetPerResident')!, 1, 50, 6) }
      : {}),
    ...(num('autonomousIntervalMin') !== undefined
      ? { autonomousIntervalMin: clampInt(num('autonomousIntervalMin')!, 10, 240, 45) }
      : {}),
    ...(bool('allowAutonomousGroupBrowse') !== undefined
      ? { allowAutonomousGroupBrowse: bool('allowAutonomousGroupBrowse') }
      : {}),
    ...(bool('allowAutonomousDelivery') !== undefined
      ? { allowAutonomousDelivery: bool('allowAutonomousDelivery') }
      : {}),
    ...(bool('allowAutonomousSearch') !== undefined ? { allowAutonomousSearch: bool('allowAutonomousSearch') } : {}),
    ...(bool('allowAutonomousDraw') !== undefined ? { allowAutonomousDraw: bool('allowAutonomousDraw') } : {}),
    ...(bool('allowDreams') !== undefined ? { allowDreams: bool('allowDreams') } : {}),
    ...(bool('allowIllness') !== undefined ? { allowIllness: bool('allowIllness') } : {}),
    ...(bool('allowGossip') !== undefined ? { allowGossip: bool('allowGossip') } : {}),
    ...(bool('allowIncidents') !== undefined ? { allowIncidents: bool('allowIncidents') } : {}),
    ...(bool('allowGroupObserver') !== undefined ? { allowGroupObserver: bool('allowGroupObserver') } : {}),
    ...(num('antiRepetitionWindowDays') !== undefined
      ? { antiRepetitionWindowDays: clampInt(num('antiRepetitionWindowDays')!, 1, 14, 4) }
      : {}),
    ...(num('calendarLeadDays') !== undefined
      ? { calendarLeadDays: clampInt(num('calendarLeadDays')!, 1, 14, 5) }
      : {}),
    ...(num('proactiveCooldownMin') !== undefined
      ? { proactiveCooldownMin: clampInt(num('proactiveCooldownMin')!, 10, 1440, 120) }
      : {}),
    ...(bool('allowProactiveShare') !== undefined ? { allowProactiveShare: bool('allowProactiveShare') } : {}),
    ...(strArr('allowedAutonomousTools') !== undefined
      ? { allowedAutonomousTools: strArr('allowedAutonomousTools') }
      : {}),
    ...(strArr('browseChannels') !== undefined ? { browseChannels: strArr('browseChannels') } : {}),
    ...(qStart !== undefined || qEnd !== undefined
      ? { quietHours: [clampInt(qStart ?? 23, 0, 23, 23), clampInt(qEnd ?? 7, 0, 23, 7)] as const }
      : {}),
    ...(rawActions !== undefined
      ? {
          customHeartbeatActions: rawActions.flatMap((entry, idx) => {
            if (!isRecord(entry)) return []
            const name = typeof entry['name'] === 'string' ? entry['name'].trim() : ''
            const prompt = typeof entry['prompt'] === 'string' ? entry['prompt'].trim() : ''
            if (!name || !prompt) return []
            const id =
              typeof entry['id'] === 'string' && entry['id'].trim()
                ? entry['id'].trim()
                : `hb_${Date.now().toString(36)}_${idx}`
            const objectKind = typeof entry['objectKind'] === 'string' ? entry['objectKind'] : undefined
            return [
              {
                id,
                name: name.slice(0, 24),
                prompt: prompt.slice(0, 240),
                enabled: entry['enabled'] !== false,
                ...(isObjectKind(objectKind) ? { objectKind } : {})
              }
            ]
          })
        }
      : {})
  }
}

const VALID_OBJECT_KINDS = new Set([
  'calendar',
  'computer',
  'phone',
  'diary',
  'bookshelf',
  'album',
  'easel',
  'microphone',
  'window',
  'door',
  'furniture',
  'custom'
])

function isObjectKind(
  val: string | undefined
): val is NonNullable<NonNullable<WorldSettings['customHeartbeatActions']>[number]['objectKind']> {
  return typeof val === 'string' && VALID_OBJECT_KINDS.has(val)
}

function clampInt(val: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback
  return Math.max(min, Math.min(max, Math.round(val)))
}

/**
 * Builds the real Cordis `@chatluna/schema` document for the Settings dialog,
 * rendered natively by `@chatluna/ui-schema-form` (`<SchemaForm>`).
 */
export function buildWorldSettingsSchema(
  availableTools: readonly AvailableToolSummary[],
  boundChannels: readonly BoundChannelSummary[]
): SchemaDocument {
  const toolChoices = availableTools.map((t) => Schema.const(t.name).description(t.name))
  const channelChoices = boundChannels.map((c) =>
    Schema.const(c.conversationKey).description(`${c.label} (${c.presetId})`)
  )

  const modelsSection = Schema.object({
    model: Schema.string().role('model').default('@chat'),
    simModel: Schema.string().role('model'),
    smallModel: Schema.string().role('model').default('@small'),
    mode: Schema.union(['hybrid', 'autonomous', 'deterministic']).default('hybrid'),
    defaultObjectMode: Schema.union(['simulator', 'tool', 'device', 'rule', 'disabled']).default('simulator')
  }).i18n({
    zh: {
      $label: '模型与驱动',
      model: { $label: '规划模型', $desc: '每日日程与自主决策' },
      simModel: { $label: '模拟模型', $desc: '对象交互推演，留空回退小模型' },
      smallModel: { $label: '轻量模型', $desc: '微场景与单段日程重生成' },
      mode: {
        $label: '后台模式',
        $desc: '每日日程默认用规划模型',
        $inner: ['hybrid · 混合', 'autonomous · 自主心跳', 'deterministic · 轻量后台']
      },
      defaultObjectMode: {
        $label: '默认对象驱动',
        $desc: '可在单件家具检查器覆写',
        $inner: ['simulator · 模型模拟', 'tool · 注册工具', 'device · 设备驱动', 'rule · 规则模板', 'disabled · 停用']
      }
    },
    en: {
      $label: 'Models & Drivers',
      model: { $label: 'Planner Model', $desc: 'Daily schedules & autonomous decisions' },
      simModel: { $label: 'Simulator Model', $desc: 'Stateful object simulation (fallback: small model)' },
      smallModel: { $label: 'Small Model', $desc: 'Micro-scenes & single-block regen' },
      mode: { $label: 'Background Mode', $desc: 'Daily schedules always prefer planner model' },
      defaultObjectMode: { $label: 'Default Object Driver', $desc: 'Overridable per object in Inspector' }
    }
  })

  const envSection = Schema.object({
    weatherLocation: Schema.string(),
    weatherSource: Schema.union(['auto', 'direct', 'virtual']).default('auto'),
    wakeGraceMinutes: Schema.natural().min(5).max(60).default(15),
    quietHoursStart: Schema.natural().min(0).max(23).default(23),
    quietHoursEnd: Schema.natural().min(0).max(23).default(7),
    idleFreezeDays: Schema.natural().min(1).max(30).default(3),
    dailyLlmBudgetPerResident: Schema.natural().min(1).max(50).default(6)
  }).i18n({
    zh: {
      $label: '天气与作息',
      weatherLocation: { $label: '天气地区', $desc: '城市名，留空用虚拟天气' },
      weatherSource: {
        $label: '天气源',
        $inner: ['auto · 搜索 + 模型', 'direct · 直查 wttr.in', 'virtual · 虚拟']
      },
      wakeGraceMinutes: { $label: '唤醒窗口 (min)', $desc: '睡眠被叫醒后的清醒接话时长' },
      quietHoursStart: { $label: '静音开始 (h)', $desc: '24h 制' },
      quietHoursEnd: { $label: '静音结束 (h)', $desc: '24h 制' },
      idleFreezeDays: { $label: '空闲冻结 (d)', $desc: '无对话超期暂停后台 LLM' },
      dailyLlmBudgetPerResident: { $label: '日预算上限', $desc: '单居民每日心跳次数' }
    },
    en: {
      $label: 'Weather & Sleep',
      weatherLocation: { $label: 'Location', $desc: 'City name; empty = virtual weather' },
      weatherSource: { $label: 'Weather Source' },
      wakeGraceMinutes: { $label: 'Wake Grace (min)', $desc: 'Awake follow-up window when woken mid-sleep' },
      quietHoursStart: { $label: 'Quiet Start (h)' },
      quietHoursEnd: { $label: 'Quiet End (h)' },
      idleFreezeDays: { $label: 'Idle Freeze (d)', $desc: 'Pause background LLM after idle days' },
      dailyLlmBudgetPerResident: { $label: 'Daily LLM Cap', $desc: 'Per-resident autonomous budget' }
    }
  })

  const heartbeatSection = Schema.object({
    autonomousIntervalMin: Schema.natural().min(10).max(240).default(45),
    allowAutonomousGroupBrowse: Schema.boolean().default(true),
    allowAutonomousDelivery: Schema.boolean().default(true),
    allowAutonomousSearch: Schema.boolean().default(true),
    allowAutonomousDraw: Schema.boolean().default(false),
    allowDreams: Schema.boolean().default(true),
    allowIllness: Schema.boolean().default(true),
    allowGossip: Schema.boolean().default(true),
    allowIncidents: Schema.boolean().default(true),
    allowGroupObserver: Schema.boolean().default(true),
    antiRepetitionWindowDays: Schema.natural().min(1).max(14).default(4),
    calendarLeadDays: Schema.natural().min(1).max(14).default(5),
    proactiveCooldownMin: Schema.natural().min(10).max(1440).default(120),
    allowProactiveShare: Schema.boolean().default(false),
    allowedAutonomousTools: (toolChoices.length > 0
      ? Schema.array(Schema.union(toolChoices)).role('select')
      : Schema.array(Schema.string())
    ).default([]),
    browseChannels: (channelChoices.length > 0
      ? Schema.array(Schema.union(channelChoices)).role('select')
      : Schema.array(Schema.string())
    ).default([]),
    customHeartbeatActions: Schema.array(
      Schema.object({
        name: Schema.string().required(),
        objectKind: Schema.union(['', 'phone', 'computer', 'diary', 'bookshelf', 'album', 'door']).default(''),
        prompt: Schema.string().role('textarea').required(),
        enabled: Schema.boolean().default(true)
      }).i18n({
        zh: {
          name: { $label: '名称' },
          objectKind: {
            $label: '关联物件',
            $inner: ['无', 'phone', 'computer', 'diary', 'bookshelf', 'album', 'door']
          },
          prompt: { $label: '指令' },
          enabled: { $label: '启用' }
        },
        en: {
          name: { $label: 'Name' },
          objectKind: { $label: 'Object Kind' },
          prompt: { $label: 'Prompt' },
          enabled: { $label: 'Enabled' }
        }
      })
    ).default([])
  }).i18n({
    zh: {
      $label: '心跳、工具与群聊',
      autonomousIntervalMin: { $label: '心跳间隔 (min)', $desc: '最短冷却周期' },
      allowAutonomousGroupBrowse: { $label: '群聊潜水', $desc: '只读浏览绑定群聊动态' },
      allowAutonomousDelivery: { $label: '自主外卖', $desc: '餐段饥饿时自动下单' },
      allowAutonomousSearch: { $label: '自主搜索', $desc: '允许联网查好奇话题' },
      allowAutonomousDraw: { $label: '自主涂鸦', $desc: '允许记录画架草稿' },
      allowDreams: { $label: '清晨梦境' },
      allowIllness: { $label: '淋雨着凉', $desc: '雨天没带伞出门可能感冒几天' },
      allowGossip: { $label: '室友闲聊传话', $desc: '见面时转述彼此的外出见闻、梦境与画作' },
      allowIncidents: { $label: '家里的突发小事', $desc: '偶尔停电停水、断网，或邻居送点心、小猫来做客' },
      allowGroupObserver: { $label: '群聊观察器' },
      antiRepetitionWindowDays: { $label: '翻篇窗口 (d)' },
      calendarLeadDays: { $label: '日历预告 (d)' },
      proactiveCooldownMin: { $label: '冒泡冷却 (min)' },
      allowProactiveShare: { $label: '主动冒泡', $desc: '高重要度事件主动发消息' },
      allowedAutonomousTools: { $label: '探索工具范围', $desc: '留空 = 仅只读工具；会改动数据的工具需点名' },
      browseChannels: { $label: '潜水频道', $desc: '留空 = 全部绑定频道' },
      customHeartbeatActions: { $label: '自定义心跳', $desc: '自定义自主行动与提示词' }
    },
    en: {
      $label: 'Heartbeat, Tools & Groups',
      autonomousIntervalMin: { $label: 'Interval (min)', $desc: 'Minimum cooldown' },
      allowAutonomousGroupBrowse: { $label: 'Group Lurk', $desc: 'Read-only browse across bound channels' },
      allowAutonomousDelivery: { $label: 'Auto Delivery', $desc: 'Order takeout when hungry' },
      allowAutonomousSearch: { $label: 'Auto Search', $desc: 'Search curiosity topics' },
      allowAutonomousDraw: { $label: 'Auto Sketch', $desc: 'Record easel sketches' },
      allowDreams: { $label: 'Morning Dreams' },
      allowIllness: { $label: 'Colds', $desc: 'Rainy outings without an umbrella can end in a cold' },
      allowGossip: { $label: 'Roommate News', $desc: 'Residents retell each other’s outings, dreams and drawings' },
      allowIncidents: {
        $label: 'Home Mishaps',
        $desc: 'Now and then a power cut, a visiting cat or a neighbour’s treats'
      },
      allowGroupObserver: { $label: 'Group Observer' },
      antiRepetitionWindowDays: { $label: 'Novelty Window (d)' },
      calendarLeadDays: { $label: 'Calendar Lead (d)' },
      proactiveCooldownMin: { $label: 'Outreach Cooldown (min)' },
      allowProactiveShare: { $label: 'Proactive Share', $desc: 'Wake chat on high-salience events' },
      allowedAutonomousTools: { $label: 'Explorable Tools', $desc: 'Empty = read-only tools; list others by name' },
      browseChannels: { $label: 'Lurk Channels', $desc: 'Empty = all bound channels' },
      customHeartbeatActions: { $label: 'Custom Heartbeats', $desc: 'Custom autonomous actions & prompts' }
    }
  })

  return schemaDocument(Schema.intersect([modelsSection, envSection, heartbeatSection]))
}
