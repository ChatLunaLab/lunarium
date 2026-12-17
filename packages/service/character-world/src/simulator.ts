import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import { Schema } from '@chatluna/schema'
import type {} from '@chatluna/core'
import type { WorldStore } from './database'
import {
  applyNeedEffects,
  createRng,
  decayNeeds,
  deriveMoodLabel,
  hashSeed,
  inHourWindow,
  logicalDayKey,
  NEED_KEYS,
  needUrgency,
  upsertThought
} from './needs'
import type { ScheduleManager } from './schedule'
import type {
  PendingShare,
  WeatherKind,
  WorldAffordance,
  WorldCharacter,
  WorldItem,
  WorldObject,
  WorldRecord,
  WorldRelation,
  WorldRoom
} from './types'

const WEATHERS: readonly WeatherKind[] = ['sunny', 'cloudy', 'rainy', 'breezy', 'starry']
const WEATHER_LABEL: Record<WeatherKind, string> = {
  sunny: '晴朗微暖',
  cloudy: '多云柔和',
  rainy: '细雨淅沥',
  breezy: '微风轻拂',
  starry: '星夜清朗'
}

const MAX_CATCHUP_HOURS = 48
const CATCHUP_STEP_MIN = 30
const HYSTERESIS_BONUS = 0.2
const SOCIAL_COOLDOWN_MS = 90 * 60_000

const MicroSceneSchema = Schema.object({
  title: Schema.string().description('Short scene title (<= 18 chars)'),
  dialogue: Schema.array(
    Schema.object({
      speaker: Schema.string(),
      line: Schema.string()
    })
  ).description('2-4 brief, natural in-character lines'),
  summaryForA: Schema.string(),
  summaryForB: Schema.string(),
  affinityDelta: Schema.number().description('-3 to +6'),
  sharedMemory: Schema.string().default('')
})

interface MicroSceneResult {
  title: string
  dialogue: { speaker: string; line: string }[]
  summaryForA: string
  summaryForB: string
  affinityDelta: number
  sharedMemory?: string
}

export class WorldSimulator {
  private dailySocialScenes = 0
  private dailySocialDay = ''

  constructor(
    private readonly ctx: Context,
    private readonly store: WorldStore,
    private readonly schedules: ScheduleManager
  ) {}

  /** Lazy milestone catch-up + live single tick. Deterministic PRNG guarantees zero token burn while catching up. */
  async tickWorld(now = Date.now(), options: { allowSocialLlm?: boolean } = {}): Promise<number> {
    const world = this.store.world
    if (!world) return 0

    // Rotate ambient weather every ~4 hours deterministically
    if (now - world.weatherUpdatedAt >= 4 * 3_600_000) {
      const rng = createRng(hashSeed(world.id, Math.floor(now / (4 * 3_600_000)), 'weather'))
      const hour = new Date(now).getHours()
      const pool: readonly WeatherKind[] = hour >= 20 || hour < 5 ? ['starry', 'rainy', 'breezy', 'cloudy'] : WEATHERS
      const nextWeather = pool[Math.floor(rng() * pool.length)] ?? 'sunny'
      await this.store.saveWorld({ ...world, weather: nextWeather, weatherUpdatedAt: now, updatedAt: now })
    }

    const activeWorld = this.store.world!
    const day = logicalDayKey(now, activeWorld.settings.dayStartHour)
    if (this.dailySocialDay !== day) {
      this.dailySocialDay = day
      this.dailySocialScenes = 0
    }

    let advancedCount = 0
    const residents = [...this.store.characters.values()]
    for (const resident of residents) {
      await this.schedules.ensureToday(activeWorld, resident, now)
      const deltaMs = Math.max(0, now - resident.lastTickAt)
      if (deltaMs > CATCHUP_STEP_MIN * 60_000 * 2) {
        await this.catchUpResident(activeWorld, resident, now)
        advancedCount += 1
      } else {
        await this.stepResident(activeWorld, resident, now, Math.max(1, deltaMs / 60_000), false)
        advancedCount += 1
      }
    }

    // Co-living social encounters (shared room or visit)
    const updatedResidents = [...this.store.characters.values()]
    await this.simulateCoLivingInteractions(activeWorld, updatedResidents, now, options.allowSocialLlm ?? true)

    return advancedCount
  }

  private async catchUpResident(world: WorldRecord, initial: WorldCharacter, now: number): Promise<void> {
    const cappedStart = Math.max(initial.lastTickAt, now - MAX_CATCHUP_HOURS * 3_600_000)
    let current = initial
    const highlights: string[] = []
    for (let cursor = cappedStart + CATCHUP_STEP_MIN * 60_000; cursor <= now; cursor += CATCHUP_STEP_MIN * 60_000) {
      const beforeAct = current.activity
      current = await this.stepResident(world, current, cursor, CATCHUP_STEP_MIN, true)
      if (current.activity !== beforeAct && highlights.length < 4) {
        highlights.push(current.activity)
      }
    }
    if (current.lastTickAt < now) {
      current = await this.stepResident(world, current, now, Math.max(1, (now - current.lastTickAt) / 60_000), false)
    }
    if (highlights.length > 0) {
      const day = logicalDayKey(now, world.settings.dayStartHour)
      const summary = `离开期间：${highlights.join(' → ')}`
      await this.store.appendEvent({
        id: `evt_${randomUUID().slice(0, 8)}`,
        worldId: world.id,
        presetId: current.presetId,
        roomId: current.currentRoomId,
        kind: 'offline_summary',
        title: `${current.displayName}的离线生活摘要`,
        content: summary,
        summary,
        day,
        createdAt: now
      })
    }
  }

  private async stepResident(
    world: WorldRecord,
    char: WorldCharacter,
    now: number,
    elapsedMin: number,
    silentCatchUp: boolean
  ): Promise<WorldCharacter> {
    const hour = new Date(now).getHours()
    const day = logicalDayKey(now, world.settings.dayStartHour)
    let needs = decayNeeds(char.needs, elapsedMin, hour, char.activityKind)
    const schedule = this.store.schedules.get(this.store.scheduleKey(world.id, char.presetId, day))
    const blockInfo = this.schedules.activeBlockOf(schedule, world.settings.dayStartHour, now)

    // Respect current activity dwell time unless schedule block forces sleep or activity finished
    const forcedSleep = blockInfo?.current.kind === 'sleep' && char.activityKind !== 'sleep'
    const shouldSwitch = forcedSleep || now >= char.activityUntil

    if (!shouldSwitch) {
      const mood = deriveMoodLabel(needs, char.thoughts, now)
      const next: WorldCharacter = { ...char, needs, mood, lastTickAt: now }
      await this.store.saveCharacter(next)
      return next
    }

    // Release previous object reservation
    await this.releaseObject(char.currentObjectId, char.presetId)

    const choice = this.selectBestAffordance(world, char, needs, blockInfo?.current, now)
    const rng = createRng(hashSeed(world.id, char.presetId, Math.floor(now / 60_000), 'act'))

    if (!choice) {
      const fallbackMood = blockInfo?.current.mood ?? deriveMoodLabel(needs, char.thoughts, now)
      const fallback: WorldCharacter = {
        ...char,
        needs,
        mood: fallbackMood,
        activity: blockInfo?.current.activity ?? '安静发呆',
        activityKind: blockInfo?.current.kind ?? 'free',
        activityStartedAt: now,
        activityUntil: now + 30 * 60_000,
        lastTickAt: now
      }
      await this.store.saveCharacter(fallback)
      return fallback
    }

    const { room, obj, affordance } = choice
    const [minDur, maxDur] = affordance.durationRangeMin
    const durationMin = Math.round(minDur + rng() * Math.max(5, maxDur - minDur))
    needs = applyNeedEffects(needs, affordance.needEffects, durationMin)

    await this.reserveObject(obj, char.presetId, now)

    // Pick a lure-matching item if any is present in the room for flavor & discovery
    const roomItems = [...this.store.items.values()].filter(
      (item) => item.roomId === room.id || item.ownerPresetId === char.presetId
    )
    const favoredItem = roomItems.find((item) => item.tags.some((t) => affordance.tags.includes(t))) ?? roomItems[0]

    const activityTitle =
      blockInfo && (blockInfo.current.kind === 'sleep' || blockInfo.current.kind === 'busy')
        ? blockInfo.current.activity
        : affordance.label
    const activityKind = blockInfo?.current.kind === 'sleep' ? 'sleep' : affordance.activityKind

    let thoughts = char.thoughts
    let pendingShares = char.pendingShares
    let detail = renderTemplate(
      affordance.templateLogs[Math.floor(rng() * Math.max(1, affordance.templateLogs.length))] ??
        '{name}在{room}使用{object}。',
      {
        name: char.displayName,
        room: room.name,
        object: obj.name,
        weather: WEATHER_LABEL[world.weather],
        item: favoredItem?.name ?? '小物件'
      }
    )

    // Travel-Frog style outing discovery in Zero-LLM / Hybrid mode!
    if (affordance.activityKind === 'outing' && rng() < 0.45) {
      const discovery = await this.createOutingArtifact(world, char, room, obj, favoredItem, now, rng)
      detail = `${detail} ${discovery.note}`
      thoughts = upsertThought(
        thoughts,
        {
          id: `th_${randomUUID().slice(0, 6)}`,
          category: 'discovery',
          label: `出门带回了「${discovery.item.name}」`,
          valence: 12,
          createdAt: now,
          expiresAt: now + 12 * 3_600_000,
          source: 'outing'
        },
        now
      )
      pendingShares = appendPendingShare(pendingShares, {
        id: `share_${randomUUID().slice(0, 6)}`,
        summary: `刚刚出门逛街带回了一个小物件「${discovery.item.name}」`,
        salience: 0.72,
        createdAt: now
      })
    }

    const mood = deriveMoodLabel(needs, thoughts, now)
    const recentAffordanceIds = [
      affordance.id,
      ...char.recentAffordanceIds.filter((id) => id !== affordance.id)
    ].slice(0, 6)

    const updated: WorldCharacter = {
      ...char,
      currentRoomId: room.id,
      currentObjectId: obj.id,
      activity: activityTitle,
      activityDetail: detail,
      activityKind,
      activityStartedAt: now,
      activityUntil: Math.min(blockInfo?.until ?? now + durationMin * 60_000, now + durationMin * 60_000),
      mood,
      needs,
      thoughts,
      recentAffordanceIds,
      pendingShares,
      lastTickAt: now
    }
    await this.store.saveCharacter(updated)

    if (!silentCatchUp) {
      await this.store.appendEvent({
        id: `evt_${randomUUID().slice(0, 8)}`,
        worldId: world.id,
        presetId: char.presetId,
        roomId: room.id,
        objectId: obj.id,
        kind: affordance.activityKind === 'outing' ? 'discovery' : 'activity',
        title: `${char.displayName} · ${activityTitle}`,
        content: detail,
        summary: `在${room.name}${activityTitle}`,
        day,
        createdAt: now
      })
    }
    return updated
  }

  private selectBestAffordance(
    world: WorldRecord,
    char: WorldCharacter,
    needs: WorldCharacter['needs'],
    block: { kind: WorldCharacter['activityKind']; activity: string } | undefined,
    now: number
  ): { room: WorldRoom; obj: WorldObject; affordance: WorldAffordance } | undefined {
    const hour = new Date(now).getHours()
    const rng = createRng(hashSeed(world.id, char.presetId, Math.floor(now / 60_000), 'score'))

    // Collect Travel-Frog lure weights from items in home/current room or owned by char
    const lureMap = new Map<string, number>()
    for (const item of this.store.items.values()) {
      if (item.ownerPresetId === char.presetId || item.roomId === char.currentRoomId || item.roomId === char.homeRoomId) {
        for (const [tag, weight] of Object.entries(item.lureWeights)) {
          lureMap.set(tag.toLowerCase(), Math.max(lureMap.get(tag.toLowerCase()) ?? 1, weight))
        }
      }
    }

    const interestTokens = new Set(
      [...char.personaProfile.interests, ...char.personaProfile.traits].map((s) => s.toLowerCase())
    )

    let best: { score: number; room: WorldRoom; obj: WorldObject; affordance: WorldAffordance } | undefined

    for (const obj of this.store.objects.values()) {
      const room = this.store.rooms.get(obj.roomId)
      if (!room) continue
      // Respect room ownership: prefer own room or common rooms; allow visiting neighbor rooms when social need is low
      const isOthersPrivate = room.ownerPresetId !== undefined && room.ownerPresetId !== char.presetId
      if (isOthersPrivate && needs.social > 55) continue
      // Check reservation capacity
      const occupied = obj.reservedBy.filter((id) => id !== char.presetId).length
      if (occupied >= obj.maxUsers) continue

      for (const affordance of obj.affordances) {
        if (affordance.mode === 'llm_only' && world.settings.mode === 'deterministic') continue
        if (affordance.timeWindow && !inHourWindow(hour, affordance.timeWindow)) continue

        // Hard alignment with sleep schedule block
        if (block?.kind === 'sleep' && affordance.activityKind !== 'sleep') continue
        if (block?.kind !== 'sleep' && affordance.activityKind === 'sleep' && needs.energy > 30) continue

        let score = 0.25
        // 1. Need urgency satisfaction via Dave Mark response curves
        for (const key of NEED_KEYS) {
          const effect = affordance.needEffects[key]
          if (effect && effect > 0) {
            score += needUrgency(needs[key]) * (effect / 25) * 1.4
          }
        }
        // 2. Schedule kind alignment
        if (block && affordance.activityKind === block.kind) score += 0.45
        // 3. Persona interest affinity & item lure multipliers
        for (const tag of affordance.tags) {
          const lower = tag.toLowerCase()
          if (interestTokens.has(lower)) score += 0.22
          const lure = lureMap.get(lower)
          if (lure && lure > 1) score *= Math.min(1.6, lure)
        }
        // 4. Co-living gravity: if another awake resident is in a common room and social need < 65, boost social pull
        if (!room.ownerPresetId && needs.social < 65) {
          const othersHere = [...this.store.characters.values()].filter(
            (other) => other.presetId !== char.presetId && other.currentRoomId === room.id && other.activityKind !== 'sleep'
          ).length
          if (othersHere > 0) score += 0.35
        }
        // 5. IAUS Hysteresis & room-switch cost
        if (char.currentObjectId === obj.id) score += HYSTERESIS_BONUS
        if (char.currentRoomId !== room.id) score -= 0.08
        // 6. Recency novelty decay (avoid repeating the exact same activity back-to-back)
        const recentIndex = char.recentAffordanceIds.indexOf(affordance.id)
        if (recentIndex !== -1) {
          score -= Math.max(0.1, 0.45 - recentIndex * 0.08)
        }
        // 7. Gentle deterministic jitter for organic variety
        score += rng() * 0.18

        if (!best || score > best.score) {
          best = { score, room, obj, affordance }
        }
      }
    }

    return best ? { room: best.room, obj: best.obj, affordance: best.affordance } : undefined
  }

  private async createOutingArtifact(
    world: WorldRecord,
    char: WorldCharacter,
    room: WorldRoom,
    obj: WorldObject,
    favoredItem: WorldItem | undefined,
    now: number,
    rng: () => number
  ): Promise<{ item: WorldItem; note: string }> {
    const dest =
      char.personaProfile.outingDestinations[
        Math.floor(rng() * Math.max(1, char.personaProfile.outingDestinations.length))
      ] ?? '街角小店'
    const keepsakes = [
      { name: `${dest}的风景明信片`, kind: 'postcard' as const, tags: ['outing', 'photo', 'cozy'] },
      { name: '压干的银杏书签', kind: 'artifact' as const, tags: ['reading', 'quiet', 'books'] },
      { name: '限定风味手冲茶包', kind: 'artifact' as const, tags: ['tea', 'food', 'cozy'] },
      { name: '街角市集小徽章', kind: 'artifact' as const, tags: ['art', 'curiosity', 'outing'] }
    ]
    const picked = keepsakes[Math.floor(rng() * keepsakes.length)]!
    const item: WorldItem = {
      id: `item_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      ownerPresetId: char.presetId,
      roomId: char.homeRoomId,
      objectId: obj.id,
      name: picked.name,
      kind: picked.kind,
      description: favoredItem
        ? `带着「${favoredItem.name}」去${dest}散步时意外收获的小物。`
        : `在${dest}逛街时随手带回来的小纪念。`,
      tags: picked.tags,
      lureWeights: { [picked.tags[0]!]: 1.25 },
      createdAt: now
    }
    await this.store.saveItem(item)
    return {
      item,
      note: `顺手带回了一件「${item.name}」放在${room.name}。`
    }
  }

  private async simulateCoLivingInteractions(
    world: WorldRecord,
    residents: readonly WorldCharacter[],
    now: number,
    allowSocialLlm: boolean
  ): Promise<void> {
    if (residents.length < 2) return
    const day = logicalDayKey(now, world.settings.dayStartHour)

    for (let i = 0; i < residents.length; i += 1) {
      for (let j = i + 1; j < residents.length; j += 1) {
        const a = residents[i]!
        const b = residents[j]!
        if (a.activityKind === 'sleep' || b.activityKind === 'sleep') continue
        if (a.activityKind === 'outing' || b.activityKind === 'outing') continue

        const relKey = this.store.relationKey(world.id, a.presetId, b.presetId)
        const existing = this.store.relations.get(relKey)
        if (existing && now - existing.lastInteractionAt < SOCIAL_COOLDOWN_MS) continue

        // Trigger when in same room OR occasionally visit neighbor when social need is low
        const sameRoom = a.currentRoomId === b.currentRoomId
        const rng = createRng(hashSeed(world.id, relKey, Math.floor(now / (30 * 60_000)), 'social'))
        const visitChance = !sameRoom && (a.needs.social < 58 || b.needs.social < 58) && rng() < 0.25
        if (!sameRoom && !visitChance) continue

        const room = this.store.rooms.get(b.currentRoomId) ?? this.store.rooms.get(a.currentRoomId)
        if (!room) continue

        const idleDays = Math.min(now - a.lastChatAt, now - b.lastChatAt) / (24 * 3_600_000)
        const canRunLlm =
          allowSocialLlm &&
          world.settings.mode !== 'deterministic' &&
          idleDays <= world.settings.idleFreezeDays &&
          this.dailySocialScenes < world.settings.dailySocialSceneCap &&
          this.ctx.get('chatluna') !== undefined

        const scene = canRunLlm ? await this.runMicroScene(world, a, b, room, existing) : undefined
        if (scene) this.dailySocialScenes += 1

        const title = scene?.title ?? (sameRoom ? `${a.displayName}与${b.displayName}在${room.name}偶遇` : `${a.displayName}去${room.name}串门`)
        const content = scene
          ? scene.dialogue.map((d) => `${d.speaker}：${d.line}`).join('\n')
          : `${a.displayName}和${b.displayName}在${room.name}聊起各自的兴趣（${[...a.personaProfile.interests, ...b.personaProfile.interests].slice(0, 2).join('、') || '日常琐事'}），顺便一起喝了杯热饮。`
        const summaryA = scene?.summaryForA ?? `在${room.name}碰到${b.displayName}一起聊了会儿天`
        const summaryB = scene?.summaryForB ?? `在${room.name}和${a.displayName}愉快地闲聊了一阵`
        const delta = Math.max(-3, Math.min(6, Math.round(scene?.affinityDelta ?? 2)))

        const [first, second] = [a.presetId, b.presetId].sort()
        const nextAffinity = Math.max(0, Math.min(100, (existing?.affinity ?? 55) + delta))
        const nextRel: WorldRelation = {
          id: relKey,
          worldId: world.id,
          presetA: first!,
          presetB: second!,
          affinity: nextAffinity,
          label: relationLabelOf(nextAffinity),
          lastInteractionAt: now,
          sharedMemories: scene?.sharedMemory
            ? [scene.sharedMemory, ...(existing?.sharedMemories ?? [])].slice(0, 8)
            : existing?.sharedMemories ?? []
        }
        await this.store.saveRelation(nextRel)

        await this.recordSocialOutcome(a, b, room, summaryA, delta, now)
        await this.recordSocialOutcome(b, a, room, summaryB, delta, now)

        await this.store.appendEvent({
          id: `evt_${randomUUID().slice(0, 8)}`,
          worldId: world.id,
          presetId: a.presetId,
          partnerPresetId: b.presetId,
          roomId: room.id,
          kind: sameRoom ? 'social' : 'visit',
          title,
          content,
          summary: summaryA,
          day,
          createdAt: now
        })
      }
    }
  }

  private async recordSocialOutcome(
    self: WorldCharacter,
    partner: WorldCharacter,
    room: WorldRoom,
    summary: string,
    delta: number,
    now: number
  ): Promise<void> {
    const needs = applyNeedEffects(self.needs, { social: 20, mood: delta >= 0 ? 10 : -4 }, 30)
    const thoughts = upsertThought(
      self.thoughts,
      {
        id: `th_${randomUUID().slice(0, 6)}`,
        category: 'social',
        label: summary.slice(0, 32),
        valence: delta >= 0 ? 9 : -4,
        createdAt: now,
        expiresAt: now + 8 * 3_600_000,
        source: partner.presetId
      },
      now
    )
    const pendingShares = appendPendingShare(self.pendingShares, {
      id: `share_${randomUUID().slice(0, 6)}`,
      summary,
      salience: 0.6,
      createdAt: now
    })
    await this.store.saveCharacter({
      ...self,
      currentRoomId: room.id,
      needs,
      thoughts,
      mood: deriveMoodLabel(needs, thoughts, now),
      pendingShares
    })
  }

  private async runMicroScene(
    world: WorldRecord,
    a: WorldCharacter,
    b: WorldCharacter,
    room: WorldRoom,
    relation: WorldRelation | undefined
  ): Promise<MicroSceneResult | undefined> {
    const chatluna = this.ctx.get('chatluna')
    if (!chatluna) return undefined
    const prompt = [
      `Write a brief cozy co-living micro-scene (2-4 short lines) between two roommates/neighbors meeting in "${room.name}" of "${world.name}".`,
      `Weather: ${WEATHER_LABEL[world.weather]}`,
      `Character A: ${a.displayName} (traits: ${a.personaProfile.traits.join(', ')}; voice: ${a.personaProfile.voiceHint}; doing: ${a.activity}; mood: ${a.mood})`,
      `Character B: ${b.displayName} (traits: ${b.personaProfile.traits.join(', ')}; voice: ${b.personaProfile.voiceHint}; doing: ${b.activity}; mood: ${b.mood})`,
      `Relationship: ${relation?.label ?? '室友'} (affinity ${relation?.affinity ?? 55}/100)`,
      'Keep each line short, natural, faithful to each character’s voice, and grounded in the room.'
    ].join('\n')
    try {
      return await chatluna.extract<MicroSceneResult>(MicroSceneSchema, {
        prompt,
        system: 'You write short, charming 2-4 line slice-of-life encounters between co-living AI characters.',
        model: world.settings.smallModel || world.settings.model || '@small'
      })
    } catch (error) {
      this.ctx.logger.debug('Social micro-scene skipped due to LLM error: %s', String(error))
      return undefined
    }
  }

  private async reserveObject(obj: WorldObject, presetId: string, now: number): Promise<void> {
    const reserved = obj.reservedBy.includes(presetId) ? obj.reservedBy : [...obj.reservedBy, presetId]
    await this.store.saveObject({ ...obj, reservedBy: reserved, lastUsedAt: now, lastUsedBy: presetId })
  }

  private async releaseObject(objectId: string | undefined, presetId: string): Promise<void> {
    if (!objectId) return
    const obj = this.store.objects.get(objectId)
    if (!obj || !obj.reservedBy.includes(presetId)) return
    await this.store.saveObject({
      ...obj,
      reservedBy: obj.reservedBy.filter((id) => id !== presetId)
    })
  }
}

export function appendPendingShare(list: readonly PendingShare[], incoming: PendingShare): PendingShare[] {
  return [incoming, ...list].slice(0, 8)
}

function relationLabelOf(affinity: number): string {
  if (affinity >= 85) return '挚友'
  if (affinity >= 70) return '默契室友'
  if (affinity >= 50) return '熟悉伙伴'
  if (affinity >= 30) return '点头之交'
  return '略显生疏'
}

function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? '')
}
