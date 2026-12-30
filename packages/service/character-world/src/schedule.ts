import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type {} from '@chatluna/ai-runtime'
import { loggerOf } from '@chatluna/utils'
import { Schema } from '@chatluna/schema'
import type {} from '@chatluna/core'
import { parseWindow } from '@chatluna/character'
import type { WorldStore } from './database'
import { createRng, hashSeed, logicalDayKey, parseClockMinutes } from './needs'
import type {
  ActivityKind,
  WorldCharacter,
  WorldPendingPlan,
  WorldRecord,
  WorldScheduleBlock,
  WorldScheduleRecord
} from './types'

const DailyScheduleSchema = Schema.object({
  blocks: Schema.array(
    Schema.object({
      start: Schema.string().description('HH:mm'),
      end: Schema.string().description('HH:mm'),
      kind: Schema.enum(['sleep', 'busy', 'free', 'outing']),
      activity: Schema.string(),
      mood: Schema.string(),
      detail: Schema.string().default('')
    })
  )
})

interface LlmScheduleResult {
  blocks: {
    start: string
    end: string
    kind: ActivityKind
    activity: string
    mood: string
    detail?: string
  }[]
}

const SingleBlockSchema = Schema.object({
  activity: Schema.string().description('New activity for this time slot (<= 20 chars)'),
  kind: Schema.enum(['sleep', 'busy', 'free', 'outing']),
  mood: Schema.string().description('Expected mood (<= 12 chars)'),
  detail: Schema.string().default('').description('Optional short flavor detail (<= 60 chars)')
})

interface LlmSingleBlockResult {
  activity: string
  kind: ActivityKind
  mood: string
  detail?: string
}

const NOCTURNAL_KEYWORDS = ['赏月', '观星', '夜景', '熬夜', '宵夜', '失眠', '夜跑', '星空']
const MAX_DAILY_PLAN_CHANGES = 10
const RETRY_COOLDOWN_MS = 30 * 60_000

export class ScheduleManager {
  private readonly inFlight = new Map<string, Promise<WorldScheduleRecord>>()
  private readonly failedAt = new Map<string, number>()

  constructor(
    private readonly ctx: Context,
    private readonly store: WorldStore
  ) {}

  async ensureToday(
    world: WorldRecord,
    char: WorldCharacter,
    now = Date.now(),
    forceLlm = false
  ): Promise<WorldScheduleRecord> {
    const day = logicalDayKey(now, world.settings.dayStartHour)
    const key = this.store.scheduleKey(world.id, char.presetId, day)
    const existing = this.store.schedules.get(key)
    if (existing && !forceLlm) {
      if (existing.source !== 'fallback') return existing
      const lastFail = this.failedAt.get(key) ?? 0
      if (now - lastFail < RETRY_COOLDOWN_MS) return existing
    }

    const running = this.inFlight.get(key)
    if (running) return running

    const task = this.buildSchedule(world, char, day, now, forceLlm).finally(() => {
      this.inFlight.delete(key)
    })
    this.inFlight.set(key, task)
    return task
  }

  activeBlockOf(
    record: WorldScheduleRecord | undefined,
    dayStartHour: number,
    now: number
  ): { current: WorldScheduleBlock; next?: WorldScheduleBlock; since: number; until: number } | undefined {
    if (!record || record.blocks.length === 0) return undefined
    const date = new Date(now)
    const nowMin = date.getHours() * 60 + date.getMinutes()
    const originMin = dayStartHour * 60
    const relNow = (nowMin - originMin + 1440) % 1440

    const dayAnchor = new Date(now)
    if (date.getHours() < dayStartHour) dayAnchor.setDate(dayAnchor.getDate() - 1)
    dayAnchor.setHours(dayStartHour, 0, 0, 0)
    const anchorMs = dayAnchor.getTime()

    for (let i = 0; i < record.blocks.length; i += 1) {
      const block = record.blocks[i]!
      const startMin = parseClockMinutes(block.start)
      const endMin = parseClockMinutes(block.end)
      if (startMin === undefined || endMin === undefined) continue
      const relStart = (startMin - originMin + 1440) % 1440
      let relEnd = (endMin - originMin + 1440) % 1440
      if (relEnd <= relStart) relEnd += 1440
      if (relNow >= relStart && relNow < relEnd) {
        return {
          current: block,
          next: record.blocks[(i + 1) % record.blocks.length],
          since: anchorMs + relStart * 60_000,
          until: anchorMs + relEnd * 60_000
        }
      }
    }
    const first = record.blocks[0]!
    return {
      current: first,
      next: record.blocks[1],
      since: anchorMs,
      until: anchorMs + 2 * 3_600_000
    }
  }

  /** Apply a live `<plan>` or tool schedule adjustment for today or tomorrow. */
  async applyPlan(
    world: WorldRecord,
    char: WorldCharacter,
    input: {
      at: string
      activity: string
      kind?: ActivityKind
      mood?: string
      source: string
    },
    now = Date.now()
  ): Promise<{ ok: boolean; message: string; record?: WorldScheduleRecord }> {
    const today = logicalDayKey(now, world.settings.dayStartHour)
    const record = await this.ensureToday(world, char, now)
    if (record.changes.length >= MAX_DAILY_PLAN_CHANGES) {
      return { ok: false, message: `今天日程已调整达到上限（${MAX_DAILY_PLAN_CHANGES} 次）。` }
    }

    const trimmedAt = input.at.trim()
    const isTomorrow = /^tomorrow\s+/i.test(trimmedAt)
    const rangeText = trimmedAt.replace(/^tomorrow\s+/i, '').trim()
    const match = /^(\d{1,2}:\d{2})\s*[-~–]\s*(\d{1,2}:\d{2})$/.exec(rangeText)
    if (!match) {
      return { ok: false, message: `时间格式需要为 HH:mm-HH:mm（或 tomorrow HH:mm-HH:mm），收到：${input.at}` }
    }
    const start = normalizeClock(match[1]!)
    const end = normalizeClock(match[2]!)
    if (!start || !end) {
      return { ok: false, message: `无效时间段：${rangeText}` }
    }
    const kind: ActivityKind = input.kind ?? 'free'
    const activity = input.activity.trim().slice(0, 24)
    const mood = input.mood?.trim().slice(0, 20)

    if (isTomorrow) {
      const tomorrow = logicalDayKey(now + 24 * 3_600_000, world.settings.dayStartHour)
      const pendingEntry: WorldPendingPlan = {
        day: tomorrow,
        start,
        end,
        kind,
        activity,
        ...(mood ? { mood } : {}),
        source: input.source
      }
      const updated: WorldScheduleRecord = {
        ...record,
        pending: [...record.pending, pendingEntry],
        changes: [
          ...record.changes,
          { at: now, source: input.source, summary: `约定明天 ${start}-${end}：${activity}` }
        ]
      }
      await this.store.saveSchedule(updated)
      return { ok: true, message: `已记下明天 ${start}-${end} 的安排：${activity}`, record: updated }
    }

    const originMin = world.settings.dayStartHour * 60
    const nowDate = new Date(now)
    const relNow = (nowDate.getHours() * 60 + nowDate.getMinutes() - originMin + 1440) % 1440
    const relStart = (parseClockMinutes(start)! - originMin + 1440) % 1440
    let relEnd = (parseClockMinutes(end)! - originMin + 1440) % 1440
    if (relEnd <= relStart) relEnd += 1440
    if (relEnd <= relNow) {
      return { ok: false, message: '只能调整当前或之后的时段，不能修改已经过去的时间。' }
    }

    const nextBlocks = spliceScheduleBlock(record.blocks, originMin, {
      start,
      end,
      kind,
      activity,
      mood: mood || char.mood || '平静',
      roomId: char.currentRoomId
    })
    const updated: WorldScheduleRecord = {
      ...record,
      blocks: nextBlocks,
      changes: [
        ...record.changes,
        { at: now, source: input.source, summary: `调整 ${start}-${end} 为「${activity}」(${kind})` }
      ]
    }
    await this.store.saveSchedule(updated)
    await this.store.appendEvent({
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId: char.presetId,
      roomId: char.currentRoomId,
      kind: 'plan',
      title: `日程调整：${activity}`,
      content: `${char.displayName}将 ${start}-${end} 的安排改为「${activity}」。`,
      summary: `${start}-${end} 改为「${activity}」`,
      day: today,
      createdAt: now
    })
    return { ok: true, message: `已调整今天 ${start}-${end} 的安排为：${activity}`, record: updated }
  }

  /** Surgically regenerate a single schedule block without replacing the rest of the day. */
  async regenerateBlock(
    world: WorldRecord,
    char: WorldCharacter,
    blockIndex: number,
    options: { forceLlm?: boolean; now?: number } = {}
  ): Promise<{ ok: boolean; message: string; record?: WorldScheduleRecord }> {
    const now = options.now ?? Date.now()
    const record = await this.ensureToday(world, char, now)
    const target = record.blocks[blockIndex]
    if (!target) return { ok: false, message: '未找到指定日程时段' }

    const startMin = parseClockMinutes(target.start) ?? 600
    const startHour = Math.floor(startMin / 60)
    const isNight = startHour >= 21 || startHour < 6
    let nextBlock: WorldScheduleBlock | undefined

    const extract = this.ctx.get('chatluna:extract')
    const allowLlm = options.forceLlm !== false && world.settings.mode !== 'deterministic' && extract !== undefined
    if (allowLlm && extract) {
      const prompt = [
        `Regenerate ONE schedule slot (${target.start}-${target.end}, ${isNight ? 'night' : 'daytime'}) for "${char.displayName}" in "${world.name}".`,
        `Previous slot was: [${target.kind}] ${target.activity} (${target.mood}). Give a fresh, distinct alternative!`,
        `Traits: ${char.personaProfile.traits.join(', ') || 'cozy'} | Interests: ${char.personaProfile.interests.join(', ') || 'daily life'}`,
        `Surrounding schedule:\n${record.blocks.map((b, i) => `${i === blockIndex ? '>>>' : '   '} ${b.start}-${b.end} [${b.kind}] ${b.activity}`).join('\n')}`,
        'Respect time-of-day realism (no moon-watching in daytime, no sunbathing at night, meals around meal times). Write concise Simplified Chinese.'
      ].join('\n')
      try {
        const res = await extract<LlmSingleBlockResult>(SingleBlockSchema, {
          prompt,
          system: 'Generate one fresh, realistic daily schedule block in Simplified Chinese.',
          model: world.settings.smallModel || world.settings.model || '@chat'
        })
        nextBlock = {
          ...target,
          kind: res.kind,
          activity: res.activity.trim().slice(0, 20) || target.activity,
          mood: res.mood.trim().slice(0, 12) || target.mood,
          ...(res.detail?.trim() ? { detail: res.detail.trim().slice(0, 60) } : {})
        }
      } catch (error) {
        loggerOf(this.ctx).warn('Single-block regeneration failed for %s: %s', char.presetId, String(error))
      }
    }

    if (!nextBlock) {
      const rng = createRng(hashSeed(world.id, char.presetId, blockIndex, now))
      const candidates = pickSlotAlternatives(char, startHour, target.activity)
      const picked = candidates[Math.floor(rng() * candidates.length)]!
      nextBlock = {
        ...target,
        kind: picked.kind,
        activity: picked.activity,
        mood: picked.mood,
        detail: picked.detail
      }
    }

    const nextBlocks = record.blocks.map((block, idx) => (idx === blockIndex ? nextBlock : block))
    const updated: WorldScheduleRecord = {
      ...record,
      blocks: nextBlocks,
      changes: [
        ...record.changes,
        {
          at: now,
          source: 'regenerate-block',
          summary: `重生成 ${target.start}-${target.end} →「${nextBlock.activity}」`,
          previous: target.activity
        }
      ]
    }
    await this.store.saveSchedule(updated)
    return { ok: true, message: `已重生成 ${target.start}-${target.end}：${nextBlock.activity}`, record: updated }
  }

  /** Directly edit a single schedule block from WebUI. */
  async updateBlock(
    world: WorldRecord,
    char: WorldCharacter,
    blockIndex: number,
    patch: { activity?: string; kind?: ActivityKind; mood?: string; detail?: string },
    now = Date.now()
  ): Promise<{ ok: boolean; message: string; record?: WorldScheduleRecord }> {
    const record = await this.ensureToday(world, char, now)
    const target = record.blocks[blockIndex]
    if (!target) return { ok: false, message: '未找到指定日程时段' }

    const nextBlock: WorldScheduleBlock = {
      ...target,
      kind: patch.kind ?? target.kind,
      activity: patch.activity?.trim().slice(0, 24) || target.activity,
      mood: patch.mood?.trim().slice(0, 16) || target.mood,
      detail: patch.detail !== undefined ? patch.detail.trim().slice(0, 80) : target.detail
    }
    const nextBlocks = record.blocks.map((block, idx) => (idx === blockIndex ? nextBlock : block))
    const updated: WorldScheduleRecord = {
      ...record,
      blocks: nextBlocks,
      changes: [
        ...record.changes,
        {
          at: now,
          source: 'webui-edit',
          summary: `编辑 ${target.start}-${target.end} →「${nextBlock.activity}」`,
          previous: target.activity
        }
      ]
    }
    await this.store.saveSchedule(updated)
    return { ok: true, message: `已更新 ${target.start}-${target.end}：${nextBlock.activity}`, record: updated }
  }

  private async buildSchedule(
    world: WorldRecord,
    char: WorldCharacter,
    day: string,
    now: number,
    forceLlm: boolean
  ): Promise<WorldScheduleRecord> {
    const key = this.store.scheduleKey(world.id, char.presetId, day)
    const yesterdayDay = logicalDayKey(now - 24 * 3_600_000, world.settings.dayStartHour)
    const yesterday = this.store.schedules.get(this.store.scheduleKey(world.id, char.presetId, yesterdayDay))
    const pendingToday = (yesterday?.pending ?? []).filter((item) => item.day === day)

    // Always prefer LLM for daily schedule planning when a model is available (respecting idle-day anti-burn gate).
    // Background simulation ticks still follow `world.settings.mode` (`deterministic` / `hybrid` / `autonomous`).
    const idleDays = (now - char.lastChatAt) / (24 * 3_600_000)
    const allowLlm =
      forceLlm || (idleDays <= world.settings.idleFreezeDays && this.ctx.get('chatluna:extract') !== undefined)

    let blocks: WorldScheduleBlock[] | undefined
    let source: WorldScheduleRecord['source'] = 'deterministic'

    if (allowLlm) {
      const llmBlocks = await this.generateWithLlm(world, char, day, yesterday, pendingToday)
      if (llmBlocks && validateBlocks(llmBlocks, world.settings.dayStartHour)) {
        blocks = llmBlocks
        source = 'generated'
        this.failedAt.delete(key)
      } else {
        this.failedAt.set(key, now)
        source = 'fallback'
      }
    }

    if (!blocks) {
      blocks = generateDeterministicBlocks(world, char, day, pendingToday)
    }

    const record: WorldScheduleRecord = {
      id: key,
      worldId: world.id,
      presetId: char.presetId,
      day,
      blocks,
      changes: [],
      pending: [],
      source,
      generatedAt: now
    }
    await this.store.saveSchedule(record)

    // Keep last 7 days of schedules
    const keepDays: string[] = []
    for (let offset = 0; offset < 7; offset += 1) {
      keepDays.push(logicalDayKey(now - offset * 24 * 3_600_000, world.settings.dayStartHour))
    }
    await this.store.pruneOldSchedules(keepDays)

    await this.store.appendEvent({
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId: char.presetId,
      roomId: char.homeRoomId,
      kind: 'schedule',
      title: `${day} 每日日程已生成`,
      content: blocks.map((b) => `${b.start}-${b.end} [${b.kind}] ${b.activity}（${b.mood}）`).join('\n'),
      summary: `${blocks.length} 段日常安排（${source === 'generated' ? '模型规划' : '确定性作息'}）`,
      day,
      createdAt: now
    })
    return record
  }

  private async generateWithLlm(
    world: WorldRecord,
    char: WorldCharacter,
    day: string,
    yesterday: WorldScheduleRecord | undefined,
    pendingToday: readonly WorldPendingPlan[]
  ): Promise<WorldScheduleBlock[] | undefined> {
    const extract = this.ctx.get('chatluna:extract')
    if (!extract) return undefined
    const neighbors = [...this.store.characters.values()]
      .filter((other) => other.presetId !== char.presetId)
      .map((other) => `${other.displayName}(${other.activity})`)
    const recentLogs = this.store.events
      .filter((evt) => evt.presetId === char.presetId)
      .slice(0, 5)
      .map((evt) => `- ${evt.summary}`)
    const dayStartText = `${String(world.settings.dayStartHour).padStart(2, '0')}:00`

    const prompt = [
      `Plan today's (${day}) daily schedule for character "${char.displayName}" living in "${world.name}".`,
      world.settings.customPrompt ? `User requirements: ${world.settings.customPrompt}` : '',
      pendingToday.length > 0
        ? `Must-honor commitments for today:\n${pendingToday.map((p) => `- ${p.start}-${p.end}: ${p.activity} (${p.kind})`).join('\n')}`
        : '',
      `Character traits: ${char.personaProfile.traits.join(', ') || 'cozy'}`,
      `Interests: ${char.personaProfile.interests.join(', ') || 'daily life'}`,
      `Reference sleep window: ${char.personaProfile.sleepWindow ?? '00:00-07:30'}`,
      `Reference busy windows: ${char.personaProfile.busyWindows.join(', ') || 'none'}`,
      `Weather today: ${world.weatherDetail || world.weather}`,
      neighbors.length > 0 ? `Co-living neighbors: ${neighbors.join(', ')}` : '',
      yesterday?.blocks.length
        ? `Yesterday's last block mood: ${yesterday.blocks[yesterday.blocks.length - 1]!.mood}; adjustments: ${yesterday.changes.map((c) => c.summary).join('; ') || 'none'}`
        : '',
      recentLogs.length > 0 ? `Recent life logs:\n${recentLogs.join('\n')}` : '',
      `Return 5-7 non-overlapping blocks covering the full 24 hours starting from ${dayStartText} to ${dayStartText} next day. Include at least one sleep block matching the sleep window, realistic meal times (breakfast/lunch/dinner), and strictly respect day vs night (no moon-watching/stargazing in daytime, no sunbathing at night). Keep activity <= 20 chars, mood <= 12 chars.`
    ]
      .filter(Boolean)
      .join('\n')

    try {
      const result = await extract<LlmScheduleResult>(DailyScheduleSchema, {
        prompt,
        system:
          'You create grounded, persona-faithful daily schedules for a living character world. Keep blocks continuous from dayStart to dayStart covering 24h with no gaps or overlaps.',
        model: world.settings.model || '@chat'
      })
      return result.blocks.map((block) => ({
        start: normalizeClock(block.start) ?? dayStartText,
        end: normalizeClock(block.end) ?? dayStartText,
        kind: block.kind,
        activity: block.activity.trim().slice(0, 20),
        mood: block.mood.trim().slice(0, 12),
        ...(block.detail?.trim() ? { detail: block.detail.trim().slice(0, 60) } : {})
      }))
    } catch (error) {
      loggerOf(this.ctx).warn('Daily schedule LLM generation failed for %s: %s', char.presetId, String(error))
      return undefined
    }
  }
}

export function generateDeterministicBlocks(
  world: WorldRecord,
  char: WorldCharacter,
  day: string,
  pendingToday: readonly WorldPendingPlan[]
): WorldScheduleBlock[] {
  const rng = createRng(hashSeed(world.id, char.presetId, day, 'schedule'))
  const sleep = char.personaProfile.sleepWindow ? parseWindow(char.personaProfile.sleepWindow) : undefined
  const wakeMin = sleep ? sleep.end : Math.max(world.settings.dayStartHour * 60, 7 * 60 + 30)
  const sleepMin = sleep ? sleep.start : 23 * 60 + 30
  const wakeClock = minutesToClock(wakeMin)
  const sleepClock = minutesToClock(sleepMin)

  const daytimeInterests = char.personaProfile.interests.filter(
    (item) => !NOCTURNAL_KEYWORDS.some((kw) => item.includes(kw))
  )
  const nocturnalInterests = char.personaProfile.interests.filter((item) =>
    NOCTURNAL_KEYWORDS.some((kw) => item.includes(kw))
  )
  const interest = daytimeInterests[Math.floor(rng() * Math.max(1, daytimeInterests.length))] ?? '看书听歌'
  const eveningInterest = nocturnalInterests[Math.floor(rng() * Math.max(1, nocturnalInterests.length))] ?? interest
  const outing =
    char.personaProfile.outingDestinations[
      Math.floor(rng() * Math.max(1, char.personaProfile.outingDestinations.length))
    ] ?? '附近散步'

  const originMin = world.settings.dayStartHour * 60
  const dayStartClock = minutesToClock(originMin)

  const raw: WorldScheduleBlock[] = []
  if (wakeClock !== dayStartClock) {
    raw.push({
      start: dayStartClock,
      end: wakeClock,
      kind: 'sleep',
      activity: '熟睡中',
      mood: '安稳'
    })
  }
  raw.push(
    {
      start: wakeClock,
      end: '10:00',
      kind: 'free',
      activity: '起床泡热饮',
      mood: '刚醒有点懒',
      detail: '拉开窗帘看看今天的天气'
    },
    {
      start: '10:00',
      end: '12:30',
      kind: char.personaProfile.busyWindows.length > 0 ? 'busy' : 'free',
      activity: `沉浸在${interest}`,
      mood: '专注',
      detail: char.personaProfile.customRoutines[0] ?? '整理桌子和手头的事'
    },
    {
      start: '12:30',
      end: '14:30',
      kind: 'free',
      activity: '午饭与午休',
      mood: '惬意'
    },
    {
      start: '14:30',
      end: '18:00',
      kind: rng() > 0.55 ? 'outing' : 'free',
      activity: rng() > 0.55 ? `去${outing}` : '屋里自由消遣',
      mood: '轻松',
      detail: '顺便看看室友在忙什么'
    },
    {
      start: '18:00',
      end: '21:30',
      kind: 'free',
      activity: '晚饭与晚间放松',
      mood: '开心'
    },
    {
      start: '21:30',
      end: sleepClock,
      kind: 'free',
      activity: nocturnalInterests.length > 0 ? `夜间${eveningInterest}与写日记` : '刷手机写日记准备睡',
      mood: '平静'
    }
  )
  if (sleepClock !== dayStartClock) {
    raw.push({
      start: sleepClock,
      end: dayStartClock,
      kind: 'sleep',
      activity: '睡觉',
      mood: '困倦'
    })
  }

  let result = raw
  for (const plan of pendingToday) {
    result = spliceScheduleBlock(result, originMin, {
      start: plan.start,
      end: plan.end,
      kind: plan.kind,
      activity: plan.activity,
      mood: plan.mood ?? '期待'
    })
  }
  return result
}

function spliceScheduleBlock(
  blocks: readonly WorldScheduleBlock[],
  originMin: number,
  incoming: WorldScheduleBlock
): WorldScheduleBlock[] {
  const toRel = (clock: string) => {
    const m = parseClockMinutes(clock) ?? originMin
    return (m - originMin + 1440) % 1440
  }
  const incStart = toRel(incoming.start)
  let incEnd = toRel(incoming.end)
  if (incEnd <= incStart) incEnd += 1440

  const next: WorldScheduleBlock[] = []
  for (const block of blocks) {
    const bStart = toRel(block.start)
    let bEnd = toRel(block.end)
    if (bEnd <= bStart) bEnd += 1440
    if (bEnd <= incStart || bStart >= incEnd) {
      next.push(block)
      continue
    }
    if (bStart < incStart) {
      next.push({ ...block, end: incoming.start })
    }
    if (bEnd > incEnd) {
      next.push({ ...block, start: incoming.end })
    }
  }
  next.push(incoming)
  return next.sort((a, b) => toRel(a.start) - toRel(b.start))
}

function validateBlocks(blocks: readonly WorldScheduleBlock[], dayStartHour: number): boolean {
  if (blocks.length < 3 || blocks.length > 10) return false
  const originMin = dayStartHour * 60
  let total = 0
  for (const block of blocks) {
    const s = parseClockMinutes(block.start)
    const e = parseClockMinutes(block.end)
    if (s === undefined || e === undefined) return false
    const rs = (s - originMin + 1440) % 1440
    let re = (e - originMin + 1440) % 1440
    if (re <= rs) re += 1440
    if (re - rs < 15) return false
    total += re - rs
  }
  return Math.abs(total - 1440) <= 30
}

function normalizeClock(raw: string): string | undefined {
  const m = parseClockMinutes(raw)
  return m === undefined ? undefined : minutesToClock(m)
}

function pickSlotAlternatives(
  char: WorldCharacter,
  startHour: number,
  excludeActivity: string
): readonly { kind: ActivityKind; activity: string; mood: string; detail: string }[] {
  const isNight = startHour >= 21 || startHour < 6
  const interest =
    char.personaProfile.interests.find((i) => (isNight ? true : !NOCTURNAL_KEYWORDS.some((kw) => i.includes(kw)))) ??
    '喜欢的小爱好'
  const pool: { kind: ActivityKind; activity: string; mood: string; detail: string }[] = isNight
    ? [
        { kind: 'sleep', activity: '安稳睡觉', mood: '安稳', detail: '拉上窗帘早点休息' },
        { kind: 'free', activity: '窝被窝刷会儿手机', mood: '放松', detail: '看看群聊和今日动态' },
        { kind: 'free', activity: '写日记听轻音乐', mood: '平静', detail: '把今天的小事记下来' }
      ]
    : startHour >= 11 && startHour <= 14
      ? [
          { kind: 'free', activity: '点份外卖吃午饭', mood: '期待', detail: '挑一家口碑不错的小店' },
          { kind: 'free', activity: '小厨房做顿简餐', mood: '惬意', detail: '顺便泡杯热茶' },
          { kind: 'free', activity: '午饭后打个小盹', mood: '慵懒', detail: '补充一下午的精力' }
        ]
      : [
          { kind: 'free', activity: `折腾会儿${interest}`, mood: '投入', detail: '按自己的节奏慢慢玩' },
          { kind: 'outing', activity: '出门散步买小点心', mood: '轻快', detail: '顺路透透气' },
          { kind: 'free', activity: '看书听歌摸鱼', mood: '惬意', detail: '窝在房间里享受安静时光' },
          { kind: 'busy', activity: '专注处理手头事务', mood: '认真', detail: '把待办清理一遍' }
        ]
  const filtered = pool.filter((item) => item.activity !== excludeActivity)
  return filtered.length > 0 ? filtered : pool
}

function minutesToClock(totalMin: number): string {
  const norm = ((Math.round(totalMin) % 1440) + 1440) % 1440
  const h = Math.floor(norm / 60)
  const m = norm % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}
