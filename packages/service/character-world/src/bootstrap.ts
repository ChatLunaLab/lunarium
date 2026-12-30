import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import { Schema } from '@chatluna/schema'
import { CHARACTER_KIND, isCharacterPreset } from '@chatluna/character'
import type {} from '@chatluna/ai-runtime'
import type {} from '@chatluna/core'
import type {} from '@chatluna/preset'
import { loggerOf } from '@chatluna/utils'
import { defaultNeeds, defaultSleepInfo, logicalDayKey } from './needs'
import { arrangeObjects, instantiateObject } from './objects'
import {
  DEFAULT_WORLD_SETTINGS,
  type PresetSummary,
  type ResidentPersonaProfile,
  type WorldCharacter,
  type WorldDraft,
  type WorldItem,
  type WorldMode,
  type WorldObject,
  type WorldRelation,
  type WorldRoom,
  type WorldSettings,
  type WorldTemplate
} from './types'

const AVATAR_PALETTE = ['#e07a5f', '#3d7ea6', '#81b29a', '#c97b84', '#d4a373', '#7f6a93', '#4ea8de', '#e5989b']

/** Sleep and takeout need a bed and a phone in every bedroom; the rest is the resident's taste. */
const BEDROOM_ESSENTIALS = ['bed', 'phone']
const BEDROOM_OPTIONALS = ['computer', 'diary', 'bookshelf', 'easel', 'microphone', 'window']

const LlmWorldDraftSchema = Schema.object({
  worldName: Schema.string().description('Cozy, evocative name for the home or neighborhood'),
  worldDescription: Schema.string().description('Short atmosphere summary (1-2 sentences)'),
  commonRooms: Schema.array(
    Schema.object({
      name: Schema.string(),
      description: Schema.string(),
      theme: Schema.string()
    })
  ).description('1-2 shared spaces such as living room, kitchen, or neighborhood plaza'),
  residents: Schema.array(
    Schema.object({
      presetId: Schema.string(),
      roomName: Schema.string(),
      roomDescription: Schema.string(),
      roomTheme: Schema.string(),
      traits: Schema.array(Schema.string()),
      voiceHint: Schema.string(),
      customRoutines: Schema.array(Schema.string()),
      outingDestinations: Schema.array(Schema.string()),
      curiosityTopics: Schema.array(Schema.string()),
      personalItems: Schema.array(
        Schema.object({
          name: Schema.string(),
          description: Schema.string(),
          tags: Schema.array(Schema.string())
        })
      ),
      furniture: Schema.array(Schema.string()).description(
        `Optional bedroom furniture keys fitting this character, chosen from: ${BEDROOM_OPTIONALS.join(', ')}`
      ),
      extraObject: Schema.object({
        name: Schema.string(),
        description: Schema.string()
      })
    })
  ),
  initialRelations: Schema.array(
    Schema.object({
      presetA: Schema.string(),
      presetB: Schema.string(),
      label: Schema.string(),
      affinity: Schema.number()
    })
  )
})

interface LlmWorldDraftResult {
  worldName: string
  worldDescription: string
  commonRooms: { name: string; description: string; theme: string }[]
  residents: {
    presetId: string
    roomName: string
    roomDescription: string
    roomTheme: string
    traits: string[]
    voiceHint: string
    customRoutines: string[]
    outingDestinations: string[]
    curiosityTopics: string[]
    personalItems: { name: string; description: string; tags: string[] }[]
    furniture?: string[]
    extraObject?: { name: string; description: string }
  }[]
  initialRelations: { presetA: string; presetB: string; label: string; affinity: number }[]
}

export function collectCharacterPresets(ctx: Context, existingResidentIds: ReadonlySet<string>): PresetSummary[] {
  const presets = ctx.get('chatluna:presets')
  if (!presets) return []
  const records = presets.list()
  const out: PresetSummary[] = []
  for (const record of records) {
    if (record.kind !== CHARACTER_KIND || !isCharacterPreset(record.data)) continue
    const data = record.data
    out.push({
      id: record.id,
      name: data.name || record.id,
      description: data.description ?? '',
      persona: data.persona,
      style: data.style,
      interests: [...data.interests],
      sleepWindow: data.rhythm?.sleep,
      busyWindows: [...(data.rhythm?.busy ?? [])],
      residentInWorld: existingResidentIds.has(record.id)
    })
  }
  return out
}

export interface GenerateDraftInput {
  readonly template: WorldTemplate
  readonly presetIds: readonly string[]
  readonly mode?: WorldMode
  readonly useLlm?: boolean
  readonly worldName?: string
  readonly model?: string
  readonly customPrompt?: string
}

export async function generateWorldDraft(
  ctx: Context,
  input: GenerateDraftInput,
  presets: readonly PresetSummary[],
  defaults: Partial<WorldSettings> = {}
): Promise<WorldDraft> {
  const selected = selectPresets(presets, input.presetIds)
  const worldId = `world_${randomUUID().slice(0, 8)}`
  const now = Date.now()
  const settings: WorldSettings = {
    ...DEFAULT_WORLD_SETTINGS,
    ...defaults,
    mode: input.mode ?? defaults.mode ?? DEFAULT_WORLD_SETTINGS.mode,
    model: input.model ?? defaults.model,
    customPrompt: input.customPrompt ?? defaults.customPrompt
  }

  let llmData: LlmWorldDraftResult | undefined
  let usedLlm = false
  if (input.useLlm !== false && selected.length > 0) {
    llmData = await tryGenerateWithLlm(ctx, input.template, selected, settings)
    usedLlm = llmData !== undefined
  }

  const worldName =
    input.worldName?.trim() ||
    llmData?.worldName?.trim() ||
    (input.template === 'neighborhood' ? '微光社区' : '星光合租屋')
  const worldDescription =
    llmData?.worldDescription?.trim() ||
    (input.template === 'neighborhood'
      ? '几间相邻的小屋围着街角广场与咖啡角，大家各自生活、也随时串门。'
      : '阳光透进客厅的一间温馨合租公寓，每个人有自己的房间，也共享茶几与厨房。')

  const rooms: WorldRoom[] = []
  const objects: WorldObject[] = []
  const residents: WorldCharacter[] = []
  const items: WorldItem[] = []

  // 1. Common rooms (living room / plaza + kitchen/cafe)
  const commonLayout = buildCommonRooms(worldId, input.template, llmData?.commonRooms)
  rooms.push(...commonLayout.rooms)
  objects.push(...commonLayout.objects)
  const hubRoomId = commonLayout.rooms[0]!.id

  // 2. Per-resident private rooms, spatialized furniture, personal items & profiles
  selected.forEach((preset, idx) => {
    const llmResident = llmData?.residents.find((item) => item.presetId === preset.id)
    const built = buildResidentEntities({
      worldId,
      preset,
      index: idx,
      total: selected.length,
      template: input.template,
      hubRoomId,
      dayStartHour: settings.dayStartHour,
      now,
      llmResident
    })
    rooms.push(built.room)
    objects.push(...built.objects)
    residents.push(built.character)
    items.push(...built.items)
  })

  // Connect hub room back to all private rooms and common rooms
  const allIds = rooms.map((r) => r.id)
  const connectedRooms = rooms.map((room) => {
    if (room.id === hubRoomId) {
      return { ...room, connectedRoomIds: allIds.filter((id) => id !== hubRoomId) }
    }
    const base = new Set([hubRoomId, ...room.connectedRoomIds])
    base.delete(room.id)
    return { ...room, connectedRoomIds: [...base] }
  })

  // 3. Initial pairwise co-living relations
  const relations = buildInitialRelations(worldId, selected, llmData?.initialRelations, now)

  return {
    id: worldId,
    name: worldName,
    description: worldDescription,
    template: input.template,
    usedLlm,
    settings,
    rooms: connectedRooms,
    objects,
    residents,
    items,
    relations
  }
}

export function buildResidentForExistingWorld(params: {
  worldId: string
  preset: PresetSummary
  existingRooms: readonly WorldRoom[]
  existingResidents: readonly WorldCharacter[]
  template: WorldTemplate
  dayStartHour: number
  now: number
}): {
  room: WorldRoom
  objects: WorldObject[]
  character: WorldCharacter
  items: WorldItem[]
  relations: WorldRelation[]
} {
  const hubRoom = params.existingRooms.find((room) => !room.ownerPresetId) ?? params.existingRooms[0]
  const hubRoomId = hubRoom?.id ?? ''
  const built = buildResidentEntities({
    worldId: params.worldId,
    preset: params.preset,
    index: params.existingResidents.length,
    total: params.existingResidents.length + 1,
    template: params.template,
    hubRoomId,
    dayStartHour: params.dayStartHour,
    now: params.now
  })
  const relations: WorldRelation[] = params.existingResidents.map((other) => {
    const [a, b] = [params.preset.id, other.presetId].sort()
    return {
      id: `${params.worldId}:${a}:${b}`,
      worldId: params.worldId,
      presetA: a!,
      presetB: b!,
      affinity: 48,
      label: params.template === 'neighborhood' ? '新邻居' : '新室友',
      lastInteractionAt: params.now,
      sharedMemories: []
    }
  })
  return { ...built, relations }
}

function selectPresets(presets: readonly PresetSummary[], presetIds: readonly string[]): PresetSummary[] {
  if (presetIds.length === 0) {
    if (presets.length > 0) return presets.slice(0, 4)
    return [
      {
        id: 'default-companion',
        name: '小月',
        description: '喜欢喝热茶、逛书店和观察天气的日常伙伴。',
        persona: '温柔随和，对新鲜事物充满好奇，偶尔在窗边画画和写日记。',
        interests: ['阅读', '音乐', '茶饮', '插画'],
        sleepWindow: '00:00-08:00',
        busyWindows: [],
        residentInWorld: false
      }
    ]
  }
  const byId = new Map(presets.map((p) => [p.id, p]))
  return presetIds.map(
    (id) =>
      byId.get(id) ?? {
        id,
        name: id,
        description: '',
        persona: '',
        interests: [],
        busyWindows: [],
        residentInWorld: false
      }
  )
}

function buildCommonRooms(
  worldId: string,
  template: WorldTemplate,
  llmCommon?: readonly { name: string; description: string; theme: string }[]
): { rooms: WorldRoom[]; objects: WorldObject[] } {
  const isNeighborhood = template === 'neighborhood'
  const first = llmCommon?.[0]
  const second = llmCommon?.[1]

  const hubId = `room_${randomUUID().slice(0, 8)}`
  const kitchenId = `room_${randomUUID().slice(0, 8)}`

  const hubRoom: WorldRoom = {
    id: hubId,
    worldId,
    name: first?.name?.trim() || (isNeighborhood ? '街角花园广场' : '共享客厅'),
    kind: isNeighborhood ? 'yard' : 'common',
    description:
      first?.description?.trim() ||
      (isNeighborhood
        ? '摆着木质长椅与小茶桌的社区中庭，居民们常在这里偶遇闲聊。'
        : '采光很好的共享客厅，放着软沙发、茶几、挂历和通往外面的大门。'),
    theme: first?.theme?.trim() || (isNeighborhood ? 'garden' : 'warm-wood'),
    tags: isNeighborhood ? ['social', 'outdoor', 'breeze', 'chat'] : ['social', 'cozy', 'lounge', 'tea'],
    connectedRoomIds: [kitchenId],
    layout: { x: 4, y: 4, w: 56, h: 42 },
    ambience: { lighting: 'warm', soundscape: isNeighborhood ? 'birds-breeze' : 'lofi-room' }
  }

  const secondRoom: WorldRoom = {
    id: kitchenId,
    worldId,
    name: second?.name?.trim() || (isNeighborhood ? '街角咖啡与甜品铺' : '小厨房与茶水间'),
    kind: 'kitchen',
    description:
      second?.description?.trim() ||
      (isNeighborhood
        ? '飘着现磨咖啡与烤面包香气的小店，适合偶遇和补给点心。'
        : '塞满茶包、咖啡豆和小零食的共享小厨房。'),
    theme: second?.theme?.trim() || 'cafe-cream',
    tags: ['food', 'tea', 'coffee', 'snack', 'social'],
    connectedRoomIds: [hubId],
    layout: { x: 63, y: 4, w: 33, h: 42 },
    ambience: { lighting: 'bright', soundscape: 'kettle-soft' }
  }

  const objects: WorldObject[] = [
    ...arrangeObjects(hubId, [
      instantiateObject(worldId, hubId, 'sofa'),
      instantiateObject(worldId, hubId, 'calendar', { name: '社区日历板' }),
      instantiateObject(worldId, hubId, 'window', { name: isNeighborhood ? '晴雨风向标' : '大落地窗' }),
      instantiateObject(worldId, hubId, 'door', { name: isNeighborhood ? '社区路口' : '玄关大门' })
    ]),
    ...arrangeObjects(kitchenId, [instantiateObject(worldId, kitchenId, 'kitchen_counter')])
  ]

  return { rooms: [hubRoom, secondRoom], objects }
}

function buildResidentEntities(params: {
  worldId: string
  preset: PresetSummary
  index: number
  total: number
  template: WorldTemplate
  hubRoomId: string
  dayStartHour: number
  now: number
  llmResident?: LlmWorldDraftResult['residents'][number]
}): {
  room: WorldRoom
  objects: WorldObject[]
  character: WorldCharacter
  items: WorldItem[]
} {
  const { worldId, preset, index, total, template, hubRoomId, dayStartHour, now, llmResident } = params
  const roomId = `room_${randomUUID().slice(0, 8)}`
  const cols = Math.max(1, Math.min(3, total))
  const col = index % cols
  const row = Math.floor(index / cols)
  const cellW = Math.floor(92 / cols) - 2
  const x = 4 + col * (cellW + 2)
  const y = 50 + row * 46

  const profile = derivePersonaProfile(preset, llmResident)
  const room: WorldRoom = {
    id: roomId,
    worldId,
    name:
      llmResident?.roomName?.trim() || (template === 'neighborhood' ? `${preset.name}的小屋` : `${preset.name}的房间`),
    kind: 'bedroom',
    description:
      llmResident?.roomDescription?.trim() ||
      `${preset.name}的专属空间，带着${profile.interests.slice(0, 2).join('与') || '温柔日常'}的气息。`,
    ownerPresetId: preset.id,
    theme: llmResident?.roomTheme?.trim() || (index % 2 === 0 ? 'cozy-amber' : 'mist-blue'),
    tags: [...new Set(['private', 'cozy', ...profile.interests.slice(0, 4)])],
    connectedRoomIds: hubRoomId ? [hubRoomId] : [],
    layout: { x, y, w: cellW, h: 42 },
    ambience: { lighting: 'warm', soundscape: 'soft-lofi' }
  }

  const extra = llmResident?.extraObject?.name
    ? [
        instantiateObject(worldId, roomId, 'sofa', {
          name: llmResident.extraObject.name,
          description: llmResident.extraObject.description,
          icon: 'sparkles'
        })
      ]
    : []
  const objects = arrangeObjects(roomId, [
    ...bedroomFurniture(llmResident?.furniture).map((key) => instantiateObject(worldId, roomId, key)),
    ...extra
  ])

  const items = buildInitialItems(worldId, preset, roomId, profile, now, llmResident?.personalItems)
  const character: WorldCharacter = {
    id: `char_${randomUUID().slice(0, 8)}`,
    worldId,
    presetId: preset.id,
    displayName: preset.name,
    avatarColor: AVATAR_PALETTE[index % AVATAR_PALETTE.length]!,
    homeRoomId: roomId,
    currentRoomId: roomId,
    currentObjectId: objects[1]?.id,
    activity: '整理新房间',
    activityDetail: '刚搬进这个世界，四处熟悉一下家具和角落。',
    activityKind: 'free',
    activityStartedAt: now,
    activityUntil: now + 30 * 60_000,
    mood: '期待',
    needs: defaultNeeds(),
    sleep: defaultSleepInfo(),
    thoughts: [
      {
        id: `th_${randomUUID().slice(0, 6)}`,
        category: 'routine',
        label: '刚安顿好房间，心情很新鲜',
        valence: 10,
        createdAt: now,
        expiresAt: now + 8 * 3_600_000,
        source: 'bootstrap'
      }
    ],
    personaProfile: profile,
    recentAffordanceIds: [],
    pendingShares: [],
    lastChatAt: now,
    lastTickAt: now,
    lastAutonomousAt: 0,
    dailyLlmCalls: 0,
    dailyLlmDay: logicalDayKey(now, dayStartHour)
  }

  return { room, objects, character, items }
}

function bedroomFurniture(picked: readonly string[] = []) {
  const chosen = BEDROOM_OPTIONALS.filter((key) => picked.includes(key))
  return [...BEDROOM_ESSENTIALS, ...(chosen.length > 0 ? chosen : BEDROOM_OPTIONALS)]
}

function derivePersonaProfile(
  preset: PresetSummary,
  llm?: LlmWorldDraftResult['residents'][number]
): ResidentPersonaProfile {
  const interests = preset.interests.length > 0 ? preset.interests : extractKeywords(preset.persona, preset.description)
  const traits = llm?.traits?.length ? llm.traits.slice(0, 6) : interests.slice(0, 4)
  const curiosityTopics = llm?.curiosityTopics?.length
    ? llm.curiosityTopics.slice(0, 6)
    : interests.length > 0
      ? interests.map((topic) => `${topic}的最新趣事`)
      : ['温暖日常小物', '窗外天气与季节变化', '好听的轻音乐']
  const outingDestinations = llm?.outingDestinations?.length
    ? llm.outingDestinations.slice(0, 6)
    : ['街角旧书店', '河畔散步道', '社区烘焙坊', '晴空公园长椅']
  const customRoutines = llm?.customRoutines?.length
    ? llm.customRoutines.slice(0, 6)
    : ['早上泡杯热饮看看窗外', '午后翻翻书架或刷会儿新鲜事', '傍晚整理房间写两句日记']
  return {
    traits,
    interests,
    voiceHint: llm?.voiceHint?.trim() || preset.style?.slice(0, 120) || preset.description.slice(0, 120) || '自然亲切',
    customRoutines,
    outingDestinations,
    curiosityTopics,
    sleepWindow: preset.sleepWindow,
    busyWindows: preset.busyWindows
  }
}

function buildInitialItems(
  worldId: string,
  preset: PresetSummary,
  roomId: string,
  profile: ResidentPersonaProfile,
  now: number,
  llmItems?: readonly { name: string; description: string; tags: string[] }[]
): WorldItem[] {
  if (llmItems && llmItems.length > 0) {
    return llmItems.slice(0, 5).map((item) => ({
      id: `item_${randomUUID().slice(0, 8)}`,
      worldId,
      ownerPresetId: preset.id,
      roomId,
      name: item.name,
      kind: 'personal',
      description: item.description,
      tags: item.tags.slice(0, 4),
      lureWeights: Object.fromEntries(item.tags.slice(0, 3).map((tag) => [tag.toLowerCase(), 1.35])),
      createdAt: now
    }))
  }

  const base: { name: string; desc: string; tags: string[] }[] = [
    {
      name: `${preset.name}的常用马克杯`,
      desc: '手感温润的杯子，放在书桌边随时泡热饮。',
      tags: ['tea', 'cozy', 'quiet']
    },
    {
      name: '贴满贴纸的手账笔袋',
      desc: '装满彩笔和书签的小袋子，写日记和画草稿都会用到。',
      tags: ['diary', 'art', 'writing']
    }
  ]
  const interest = profile.interests[0]
  if (interest) {
    base.push({
      name: `关于「${interest}」的小收藏`,
      desc: `${preset.name}最喜欢摆在显眼处的心头好。`,
      tags: [interest, 'curiosity', 'outing']
    })
  }
  return base.map((entry) => ({
    id: `item_${randomUUID().slice(0, 8)}`,
    worldId,
    ownerPresetId: preset.id,
    roomId,
    name: entry.name,
    kind: 'personal',
    description: entry.desc,
    tags: entry.tags,
    lureWeights: Object.fromEntries(entry.tags.map((tag) => [tag.toLowerCase(), 1.3])),
    createdAt: now
  }))
}

function buildInitialRelations(
  worldId: string,
  presets: readonly PresetSummary[],
  llmRelations: LlmWorldDraftResult['initialRelations'] | undefined,
  now: number
): WorldRelation[] {
  const out: WorldRelation[] = []
  for (let i = 0; i < presets.length; i += 1) {
    for (let j = i + 1; j < presets.length; j += 1) {
      const a = presets[i]!.id
      const b = presets[j]!.id
      const [first, second] = [a, b].sort()
      const matched = llmRelations?.find(
        (rel) => (rel.presetA === a && rel.presetB === b) || (rel.presetA === b && rel.presetB === a)
      )
      out.push({
        id: `${worldId}:${first}:${second}`,
        worldId,
        presetA: first!,
        presetB: second!,
        affinity: Math.max(20, Math.min(90, Math.round(matched?.affinity ?? 55))),
        label: matched?.label?.trim() || '合住伙伴',
        lastInteractionAt: now,
        sharedMemories: []
      })
    }
  }
  return out
}

function extractKeywords(persona: string, description: string): string[] {
  const text = `${description} ${persona}`
  const pairs: readonly [RegExp, string][] = [
    [/猫|狗|宠物|毛茸/i, '萌宠'],
    [/游戏|电竞|打本|steam/i, '游戏'],
    [/画|绘画|插画|美术|素描/i, '画画'],
    [/书|阅读|小说|文学|诗/i, '阅读'],
    [/歌|音乐|吉他|钢琴|唱/i, '音乐'],
    [/茶|咖啡|甜点|烘焙|厨|吃/i, '美食茶饮'],
    [/代码|程序|科技|电脑|AI/i, '科技'],
    [/动漫|二次元|番剧|cos/i, '动漫'],
    [/散步|旅行|摄影|风景|星/i, '漫步摄影']
  ]
  const found = pairs.filter(([re]) => re.test(text)).map(([, label]) => label)
  return found.length > 0 ? found.slice(0, 4) : ['日常', '阅读', '音乐']
}

async function tryGenerateWithLlm(
  ctx: Context,
  template: WorldTemplate,
  presets: readonly PresetSummary[],
  settings: WorldSettings
): Promise<LlmWorldDraftResult | undefined> {
  const extract = ctx.get('chatluna:extract')
  if (!extract) return undefined
  const presetBriefs = presets
    .map(
      (p) =>
        `- presetId: ${p.id}\n  name: ${p.name}\n  description: ${p.description}\n  interests: ${p.interests.join(', ') || 'none'}\n  sleep: ${p.sleepWindow ?? 'unspecified'}\n  persona: ${p.persona.slice(0, 500)}`
    )
    .join('\n')
  const prompt = [
    `Design a cozy persistent living world (${template === 'neighborhood' ? 'cozy neighborhood with adjacent homes & shared plaza' : 'shared apartment with common living area and private rooms'}) for the following character presets.`,
    settings.customPrompt ? `User world requirements: ${settings.customPrompt}` : '',
    'Keep every room, personal item, routine, curiosity topic, outing destination, and initial relationship deeply faithful to each character preset.',
    'Use Chinese if the presets are primarily Chinese; match their language naturally.',
    'Residents:',
    presetBriefs
  ]
    .filter(Boolean)
    .join('\n\n')
  try {
    const result = await extract<LlmWorldDraftResult>(LlmWorldDraftSchema, {
      prompt,
      system:
        'You are a world-builder for a Tomodachi Life / Lo-Fi companion life simulation. Return concise, grounded, cozy, character-faithful structured JSON.',
      model: settings.model || '@chat'
    })
    return result
  } catch (error) {
    loggerOf(ctx).warn('LLM world bootstrap failed, falling back to preset-aware template: %s', String(error))
    return undefined
  }
}
