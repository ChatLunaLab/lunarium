import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type {} from '@chatluna/ai-runtime'
import { loggerOf } from '@chatluna/utils'
import { Schema } from '@chatluna/schema'
import type {} from '@chatluna/core'
import type { WorldStore } from './database'
import { addDaysToKey, listOccurrencesInRange } from './calendar'
import {
  applyNeedEffects,
  createRng,
  decayNeeds,
  defaultSleepInfo,
  deriveMoodLabel,
  hashSeed,
  inHourWindow,
  logicalDayKey,
  mealWindowLabel,
  mealWindowOf,
  NEED_KEYS,
  needUrgency,
  normalizeNeeds,
  normalizeSleepInfo,
  upsertThought,
  weatherLabelFor
} from './needs'
import { dayContextFor, pickVariedDish, pickVariedOutingArtifact, synthesizeDream } from './novelty'
import { appendPendingShare } from './recall'
import type { ScheduleManager } from './schedule'
import { fetchLocationWeather } from './weather'
import type {
  ResidentSleepInfo,
  WeatherKind,
  WorldAffordance,
  WorldCharacter,
  WorldDeliveryOrder,
  WorldItem,
  WorldObject,
  WorldRecord,
  WorldRelation,
  WorldRoom
} from './types'

const DAY_WEATHERS: readonly WeatherKind[] = ['sunny', 'cloudy', 'rainy', 'breezy']
const NIGHT_WEATHERS: readonly WeatherKind[] = ['starry', 'cloudy', 'rainy', 'breezy']

const MAX_CATCHUP_HOURS = 48
const CATCHUP_STEP_MIN = 30
const HYSTERESIS_BONUS = 0.35
const ROOM_SWITCH_PENALTY = 0.22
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
  async tickWorld(
    now = Date.now(),
    options: { allowSocialLlm?: boolean; forceStep?: boolean; excludeCurrentAffordance?: boolean } = {}
  ): Promise<number> {
    const world = this.store.world
    if (!world) return 0

    // Refresh weather every ~3 hours (real location weather if configured, else day/night virtual rotation)
    const hour = new Date(now).getHours()
    const isNight = hour >= 20 || hour < 6
    const hasLocation = Boolean(world.settings.weatherLocation?.trim()) && world.settings.weatherSource !== 'virtual'
    const weatherNeedsNightFix =
      !hasLocation && ((isNight && world.weather === 'sunny') || (!isNight && world.weather === 'starry'))
    if (weatherNeedsNightFix || now - world.weatherUpdatedAt >= 3 * 3_600_000) {
      if (hasLocation) {
        const fetched = await fetchLocationWeather(this.ctx, world.settings.weatherLocation!, {
          source: world.settings.weatherSource,
          model: world.settings.smallModel || world.settings.model,
          now
        })
        if (fetched) {
          await this.store.saveWorld({
            ...(this.store.world ?? world),
            weather: fetched.weather,
            weatherDetail: fetched.detail,
            weatherUpdatedAt: now,
            updatedAt: now
          })
        } else {
          await this.store.saveWorld({ ...(this.store.world ?? world), weatherUpdatedAt: now, updatedAt: now })
        }
      } else {
        const rng = createRng(hashSeed(world.id, Math.floor(now / (3 * 3_600_000)), 'weather'))
        const pool = isNight ? NIGHT_WEATHERS : DAY_WEATHERS
        const nextWeather = pool[Math.floor(rng() * pool.length)] ?? (isNight ? 'starry' : 'sunny')
        await this.store.saveWorld({
          ...world,
          weather: nextWeather,
          weatherDetail: undefined,
          weatherUpdatedAt: now,
          updatedAt: now
        })
      }
    }

    const activeWorld = this.store.world!
    const day = logicalDayKey(now, activeWorld.settings.dayStartHour)
    if (this.dailySocialDay !== day) {
      this.dailySocialDay = day
      // Counted back from the log so a restart does not hand out a fresh allowance.
      this.dailySocialScenes = this.store.events.filter(
        (evt) => evt.day === day && evt.meta?.['scene'] === 'llm'
      ).length
      await this.store.pruneOldEvents(now)
    }

    let advancedCount = 0
    for (const presetId of [...this.store.characters.keys()]) {
      const planned = this.store.characters.get(presetId)
      if (!planned) continue
      await this.schedules.ensureToday(activeWorld, planned, now)
      // Planning may have waited on a model; carry on from the resident as they are now.
      const resident = this.store.characters.get(presetId)
      if (!resident) continue
      const deltaMs = Math.max(0, now - resident.lastTickAt)
      if (!options.forceStep && deltaMs > CATCHUP_STEP_MIN * 60_000 * 2) {
        await this.store.batch(() => this.catchUpResident(activeWorld, resident, now))
        advancedCount += 1
      } else {
        await this.store.batch(() =>
          this.stepResident(activeWorld, resident, now, Math.max(1, deltaMs / 60_000), false, options)
        )
        advancedCount += 1
      }
    }

    // Co-living social encounters (only among awake, non-outing residents)
    await this.simulateCoLivingInteractions(activeWorld, now, options.allowSocialLlm ?? true)

    return advancedCount
  }

  /** Reconcile one resident immediately (used after schedule regeneration, reroll, or bootstrap). */
  async stepSingleResident(
    world: WorldRecord,
    resident: WorldCharacter,
    now: number,
    options: { forceStep?: boolean; excludeCurrentAffordance?: boolean; elapsedMin?: number } = {}
  ): Promise<WorldCharacter> {
    const elapsedMin = options.elapsedMin ?? Math.max(1, (now - resident.lastTickAt) / 60_000)
    return this.store.batch(() => this.stepResident(world, resident, now, elapsedMin, false, options))
  }

  private async catchUpResident(world: WorldRecord, initial: WorldCharacter, now: number): Promise<void> {
    const cappedStart = Math.max(initial.lastTickAt, now - MAX_CATCHUP_HOURS * 3_600_000)
    let current = initial
    const highlights: string[] = []
    for (let cursor = cappedStart + CATCHUP_STEP_MIN * 60_000; cursor <= now; cursor += CATCHUP_STEP_MIN * 60_000) {
      const beforeAct = current.activity
      current = await this.stepResident(world, current, cursor, CATCHUP_STEP_MIN, true)
      if (current.activity !== beforeAct && current.activityKind !== 'sleep' && highlights.length < 4) {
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
    rawChar: WorldCharacter,
    now: number,
    elapsedMin: number,
    silentCatchUp: boolean,
    options: { forceStep?: boolean; excludeCurrentAffordance?: boolean } = {}
  ): Promise<WorldCharacter> {
    const hour = new Date(now).getHours()
    const day = logicalDayKey(now, world.settings.dayStartHour)
    let sleep = normalizeSleepInfo(rawChar.sleep)
    let char: WorldCharacter = {
      ...rawChar,
      needs: normalizeNeeds(rawChar.needs),
      sleep
    }

    const schedule = this.schedules.recordAt(world, char, now)
    const blockInfo = this.schedules.activeBlockOf(schedule, world.settings.dayStartHour, now)
    const inSleepBlock = blockInfo?.current.kind === 'sleep'

    // 1. Decay/recover needs smoothly according to actual sleep vs awake state
    let needs = decayNeeds(char.needs, elapsedMin, hour, sleep.state === 'asleep' ? 'sleep' : char.activityKind)
    char = { ...char, needs }

    // 2. Progress any active food delivery first (even while asleep, courier still arrives at front door)
    const deliveryResult = await this.progressDelivery(world, char, now, day, silentCatchUp, options.forceStep === true)
    char = deliveryResult.char
    needs = char.needs
    if (deliveryResult.handledTurn) {
      return char
    }

    // 3. HARD SLEEP GATE — sleeping characters NEVER wander or use other furniture
    if (inSleepBlock) {
      // If temporarily woken up (`groggy`), honor the wake-up grace window before falling back asleep
      if (sleep.state === 'groggy') {
        const graceUntil = sleep.awakeUntil ?? sleep.inertiaUntil ?? 0
        if (now < graceUntil && !options.forceStep) {
          const mood = deriveMoodLabel(needs, char.thoughts, now, sleep)
          const next: WorldCharacter = { ...char, mood, lastTickAt: now }
          await this.store.saveCharacter(next)
          return next
        }
        // Grace period elapsed -> go back to sleep peacefully
        return this.enterSleepLock(
          world,
          char,
          blockInfo,
          now,
          day,
          silentCatchUp,
          '聊完/安静下来后又迷糊着重新睡了过去。'
        )
      }

      if (sleep.state === 'asleep') {
        // Already sleeping: stay anchored to own bedroom bed until naturalWakeAt
        const bed = this.findOwnBed(char)
        const expectedUntil = blockInfo?.until ?? sleep.naturalWakeAt ?? now + 60 * 60_000
        const nextSleep: ResidentSleepInfo = { ...sleep, naturalWakeAt: expectedUntil }
        const next: WorldCharacter = {
          ...char,
          currentRoomId: char.homeRoomId,
          currentObjectId: bed?.id ?? char.currentObjectId,
          activity: blockInfo?.current.activity || '睡觉',
          activityKind: 'sleep',
          activityUntil: expectedUntil,
          mood: deriveMoodLabel(needs, char.thoughts, now, nextSleep),
          sleep: nextSleep,
          lastTickAt: now
        }
        await this.store.saveCharacter(next)
        return next
      }

      // Just entered sleep window -> move cleanly to own bed and engage hard sleep lock
      return this.enterSleepLock(world, char, blockInfo, now, day, silentCatchUp)
    }

    // 4. Left sleep block -> natural wake-up!
    if (sleep.state === 'asleep' || (sleep.state === 'groggy' && now >= (sleep.inertiaUntil ?? 0))) {
      const wasAsleep = sleep.state === 'asleep'
      const sleptMs = sleep.asleepSince ? Math.max(0, now - sleep.asleepSince) : 0
      sleep = defaultSleepInfo()
      char = { ...char, sleep, activityKind: 'free' }
      if (wasAsleep && !silentCatchUp) {
        let thoughts = char.thoughts
        let pendingShares = char.pendingShares
        let lastDream = char.lastDream

        // Nightly dream synthesis after >= 3 hours of uninterrupted sleep
        if (world.settings.allowDreams !== false && sleptMs >= 3 * 3_600_000 && char.lastDream?.day !== day) {
          const recentEvents = this.store.events
            .filter(
              (evt) =>
                (evt.presetId === char.presetId || evt.partnerPresetId === char.presetId) &&
                evt.kind !== 'schedule' &&
                now - evt.createdAt <= 36 * 3_600_000
            )
            .slice(0, 12)
          const dream = synthesizeDream(char, recentEvents, day, now)
          lastDream = dream
          thoughts = upsertThought(
            thoughts,
            {
              id: `th_${randomUUID().slice(0, 6)}`,
              category: 'dream',
              label: `清晨还记得那个梦：${dream.title}`.slice(0, 32),
              valence: 6,
              createdAt: now,
              expiresAt: now + 6 * 3_600_000,
              source: 'dream'
            },
            now
          )
          pendingShares = appendPendingShare(pendingShares, {
            id: `share_${randomUUID().slice(0, 6)}`,
            summary: `昨晚做了个奇怪又温暖的梦「${dream.title}」：${dream.content.slice(0, 60)}`,
            salience: 0.58,
            createdAt: now
          })
          await this.store.appendEvent({
            id: `evt_${randomUUID().slice(0, 8)}`,
            worldId: world.id,
            presetId: char.presetId,
            roomId: char.homeRoomId,
            kind: 'dream',
            title: `晨间梦境：${dream.title}`,
            content: dream.content,
            summary: `醒来时还记得昨晚的梦「${dream.title}」`,
            day,
            createdAt: now
          })
        }

        // Morning calendar check for today's holidays / birthdays / anniversaries
        const todayOccasions = listOccurrencesInRange({
          worldId: world.id,
          entries: [...this.store.calendarEntries.values()].filter((e) => e.worldId === world.id),
          schedules: [...this.store.schedules.values()].filter((s) => s.worldId === world.id),
          todayKey: day,
          fromDay: day,
          toDay: day,
          presetId: char.presetId
        })
        if (todayOccasions.length > 0) {
          const top = todayOccasions[0]!
          thoughts = upsertThought(
            thoughts,
            {
              id: `th_${randomUUID().slice(0, 6)}`,
              category: 'calendar',
              label: `今天是${top.title}`.slice(0, 30),
              valence: 11,
              createdAt: now,
              expiresAt: now + 14 * 3_600_000,
              source: 'calendar'
            },
            now
          )
          pendingShares = appendPendingShare(pendingShares, {
            id: `share_${randomUUID().slice(0, 6)}`,
            summary: `翻日历发现今天是「${top.title}」${top.description ? `（${top.description}）` : ''}`,
            salience: 0.68,
            createdAt: now
          })
          const alreadyLogged = this.store.events.some(
            (evt) =>
              evt.day === day &&
              evt.presetId === char.presetId &&
              evt.kind === 'calendar' &&
              evt.title.includes(top.title)
          )
          if (!alreadyLogged) {
            await this.store.appendEvent({
              id: `evt_${randomUUID().slice(0, 8)}`,
              worldId: world.id,
              presetId: char.presetId,
              roomId: char.homeRoomId,
              kind: 'calendar',
              title: `日历提醒：今天是${top.title}`,
              content: `${char.displayName}醒来翻了一眼日历，发现今天是「${top.title}」${top.description ? `——${top.description}` : ''}。`,
              summary: `今天是「${top.title}」`,
              day,
              createdAt: now
            })
          }
        }

        char = { ...char, thoughts, pendingShares, lastDream }

        await this.store.appendEvent({
          id: `evt_${randomUUID().slice(0, 8)}`,
          worldId: world.id,
          presetId: char.presetId,
          roomId: char.homeRoomId,
          kind: 'wakeup',
          title: `${char.displayName}自然睡醒了`,
          content: `${char.displayName}伸了个懒腰从床上爬起来，窗外正值${weatherLabelFor(world.weather, hour)}。`,
          summary: '自然睡醒，准备开始新的一天',
          day,
          createdAt: now
        })
      }
    }

    // 5. Dwell time check (unless forceStep or current activity finished)
    const shouldSwitch = options.forceStep === true || now >= char.activityUntil || char.activityKind === 'sleep'
    if (!shouldSwitch) {
      const mood = deriveMoodLabel(needs, char.thoughts, now, sleep)
      const next: WorldCharacter = { ...char, needs, mood, sleep, lastTickAt: now }
      await this.store.saveCharacter(next)
      return next
    }

    // 6. Schedule-guided Utility AI (Awake only!)
    const choice = this.selectBestAffordance(
      world,
      char,
      needs,
      blockInfo?.current,
      now,
      options.excludeCurrentAffordance === true ? char.recentAffordanceIds[0] : undefined
    )
    const rng = createRng(hashSeed(world.id, char.presetId, Math.floor(now / 60_000), options.forceStep ? now : 'act'))

    if (!choice) {
      const fallbackMood = deriveMoodLabel(needs, char.thoughts, now, sleep)
      const fallback: WorldCharacter = {
        ...char,
        needs,
        sleep,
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

    // Apply modest immediate effect (scaled gently so needs don't snap to 100 in 1 second)
    needs = applyNeedEffects(needs, affordance.needEffects, Math.min(25, durationMin * 0.6))
    const dayCtx = dayContextFor(world, now)
    await this.touchObject(world, obj, char, affordance, now)

    const roomItems = [...this.store.items.values()].filter(
      (item) => item.roomId === room.id || item.ownerPresetId === char.presetId
    )
    const favoredItem = roomItems.find((item) => item.tags.some((t) => affordance.tags.includes(t))) ?? roomItems[0]

    // Autonomous takeout ordering when utility AI picks `order_takeout`
    let activeDelivery = char.activeDelivery
    if (affordance.id === 'order_takeout' && !activeDelivery && world.settings.allowAutonomousDelivery !== false) {
      const recentDishes = this.store.events
        .filter((evt) => evt.presetId === char.presetId && (evt.kind === 'delivery' || evt.kind === 'meal'))
        .slice(0, 8)
        .map((evt) => evt.title)
      const varied = pickVariedDish({
        mealWindow: mealWindowOf(hour) ?? 'late_snack',
        season: dayCtx.season,
        weather: world.weather,
        recentDishNames: recentDishes,
        seed: hashSeed(world.id, char.presetId, now, 'dish')
      })
      const etaMin = 20 + Math.floor(rng() * 15)
      activeDelivery = {
        id: `ord_${randomUUID().slice(0, 6)}`,
        dish: varied.dish,
        shop: varied.shop,
        orderedBy: 'resident',
        status: 'ordered',
        orderedAt: now,
        arrivesAt: now + etaMin * 60_000,
        hungerRestore: varied.hungerRestore
      }
      if (!silentCatchUp) {
        await this.store.appendEvent({
          id: `evt_${randomUUID().slice(0, 8)}`,
          worldId: world.id,
          presetId: char.presetId,
          roomId: room.id,
          objectId: obj.id,
          kind: 'delivery',
          title: `点了外卖：${varied.dish}`,
          content: `${char.displayName}在手机上从「${varied.shop}」点了份「${varied.dish}」，预计 ${etaMin} 分钟送到门口。`,
          summary: `点了份「${varied.dish}」外卖（约 ${etaMin} 分钟达）`,
          day,
          createdAt: now
        })
      }
    }

    const activityTitle =
      affordance.id === 'order_takeout' && activeDelivery
        ? `等外卖：${activeDelivery.dish}`
        : blockInfo && blockInfo.current.kind === 'busy'
          ? blockInfo.current.activity
          : affordance.label
    const activityKind = affordance.activityKind === 'sleep' ? 'free' : affordance.activityKind

    let thoughts = char.thoughts
    let pendingShares = char.pendingShares
    let detail = renderTemplate(
      affordance.templateLogs[Math.floor(rng() * Math.max(1, affordance.templateLogs.length))] ??
        '{name}在{room}使用{object}。',
      {
        name: char.displayName,
        room: room.name,
        object: obj.name,
        weather: weatherLabelFor(world.weather, hour),
        item: favoredItem?.name ?? '小物件'
      }
    )

    if (affordance.id === 'cook_meal' || affordance.id === 'make_snack') {
      const mealName = mealWindowLabel(mealWindowOf(hour))
      thoughts = upsertThought(
        thoughts,
        {
          id: `th_${randomUUID().slice(0, 6)}`,
          category: 'food',
          label: `吃了顿舒服的${mealName}`,
          valence: 9,
          createdAt: now,
          expiresAt: now + 6 * 3_600_000,
          source: 'meal'
        },
        now
      )
    }

    // Travel-Frog style outing discovery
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

    const mood = deriveMoodLabel(needs, thoughts, now, sleep)
    const recentAffordanceIds = [affordance.id, ...char.recentAffordanceIds.filter((id) => id !== affordance.id)].slice(
      0,
      6
    )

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
      sleep,
      activeDelivery,
      thoughts,
      recentAffordanceIds,
      pendingShares,
      lastTickAt: now
    }
    await this.store.saveCharacter(updated)

    if (!silentCatchUp && affordance.id !== 'order_takeout') {
      const evtKind =
        affordance.activityKind === 'outing'
          ? 'discovery'
          : affordance.id === 'cook_meal' || affordance.id === 'make_snack'
            ? 'meal'
            : 'activity'
      await this.store.appendEvent({
        id: `evt_${randomUUID().slice(0, 8)}`,
        worldId: world.id,
        presetId: char.presetId,
        roomId: room.id,
        objectId: obj.id,
        kind: evtKind,
        title: `${char.displayName} · ${activityTitle}`,
        content: detail,
        summary: `在${room.name}${activityTitle}`,
        day,
        createdAt: now
      })
    }
    return updated
  }

  private async enterSleepLock(
    world: WorldRecord,
    char: WorldCharacter,
    blockInfo: { current: { activity: string }; until: number } | undefined,
    now: number,
    day: string,
    silentCatchUp: boolean,
    customDetail?: string
  ): Promise<WorldCharacter> {
    const bed = this.findOwnBed(char)
    if (bed) await this.touchObject(world, bed, char, undefined, now)

    const prevSleep = normalizeSleepInfo(char.sleep)
    const nextSleep: ResidentSleepInfo = {
      state: 'asleep',
      asleepSince: prevSleep.asleepSince ?? now,
      naturalWakeAt: blockInfo?.until ?? now + 6 * 3_600_000,
      grumpiness: 0,
      disturbedCount: prevSleep.disturbedCount
    }
    const hour = new Date(now).getHours()
    const weatherText = weatherLabelFor(world.weather, hour)
    const detail = customDetail ?? `${char.displayName}关掉灯窝进床铺里安稳地睡着了，窗外正值${weatherText}。`
    const updated: WorldCharacter = {
      ...char,
      currentRoomId: char.homeRoomId,
      currentObjectId: bed?.id,
      activity: blockInfo?.current.activity || '睡觉',
      activityDetail: detail,
      activityKind: 'sleep',
      activityStartedAt: now,
      activityUntil: nextSleep.naturalWakeAt!,
      mood: deriveMoodLabel(char.needs, char.thoughts, now, nextSleep),
      sleep: nextSleep,
      lastTickAt: now
    }
    await this.store.saveCharacter(updated)

    if (!silentCatchUp) {
      await this.store.appendEvent({
        id: `evt_${randomUUID().slice(0, 8)}`,
        worldId: world.id,
        presetId: char.presetId,
        roomId: char.homeRoomId,
        objectId: bed?.id,
        kind: 'activity',
        title: `${char.displayName} · 睡觉`,
        content: detail,
        summary: '盖好被子睡着了',
        day,
        createdAt: now
      })
    }
    return updated
  }

  private async progressDelivery(
    world: WorldRecord,
    char: WorldCharacter,
    now: number,
    day: string,
    silentCatchUp: boolean,
    forceStep: boolean
  ): Promise<{ char: WorldCharacter; handledTurn: boolean }> {
    const order = char.activeDelivery
    if (!order) return { char, handledTurn: false }

    const sleep = normalizeSleepInfo(char.sleep)
    const doorObj = [...this.store.objects.values()].find((o) => o.pluginKind === 'door')

    // ordered -> arrived
    if (order.status === 'ordered' && now >= order.arrivesAt) {
      const arrivedOrder: WorldDeliveryOrder = {
        ...order,
        status: 'arrived',
        arrivedAt: now
      }
      if (doorObj) {
        await this.store.saveObject({
          ...doorObj,
          badgeCount: doorObj.badgeCount + 1,
          state: { ...doorObj.state, deliveryWaiting: true, deliveryDish: order.dish }
        })
      }
      if (!silentCatchUp) {
        await this.store.appendEvent({
          id: `evt_${randomUUID().slice(0, 8)}`,
          worldId: world.id,
          presetId: char.presetId,
          roomId: doorObj?.roomId ?? char.currentRoomId,
          objectId: doorObj?.id,
          kind: 'delivery',
          title: `外卖已送达：${order.dish}`,
          content: `骑手把「${order.dish}」放在了门口${order.note ? `（留言：${order.note}）` : ''}。`,
          summary: `外卖「${order.dish}」送到门口了`,
          day,
          createdAt: now
        })
      }
      char = { ...char, activeDelivery: arrivedOrder }
      // If asleep, leave at door without waking!
      if (sleep.state === 'asleep') {
        await this.store.saveCharacter(char)
        return { char, handledTurn: false }
      }
    }

    const currentOrder = char.activeDelivery
    if (!currentOrder) return { char, handledTurn: false }

    // arrived -> eating (only when awake)
    if (currentOrder.status === 'arrived' && sleep.state !== 'asleep') {
      const eatingOrder: WorldDeliveryOrder = {
        ...currentOrder,
        status: 'eating',
        startedEatingAt: now
      }
      if (doorObj) {
        await this.store.saveObject({
          ...doorObj,
          badgeCount: Math.max(0, doorObj.badgeCount - 1),
          state: { ...doorObj.state, deliveryWaiting: false }
        })
      }
      const eatingRoom =
        [...this.store.rooms.values()].find((r) => r.kind === 'common' || r.kind === 'kitchen') ??
        this.store.rooms.get(char.homeRoomId)
      const eatingSpot = [...this.store.objects.values()].find(
        (o) => o.roomId === eatingRoom?.id && o.pluginKind === 'furniture'
      )
      const detail = `${char.displayName}去门口取了「${currentOrder.dish}」${currentOrder.orderedBy === 'user' ? '（你点的外卖！）' : ''}，正在津津有味地开吃。`
      const updated: WorldCharacter = {
        ...char,
        currentRoomId: eatingRoom?.id ?? char.currentRoomId,
        currentObjectId: eatingSpot?.id,
        activity: `吃外卖：${currentOrder.dish}`.slice(0, 24),
        activityDetail: detail,
        activityKind: 'free',
        activityStartedAt: now,
        activityUntil: now + 20 * 60_000,
        activeDelivery: eatingOrder,
        lastTickAt: now
      }
      await this.store.saveCharacter(updated)
      if (!silentCatchUp) {
        await this.store.appendEvent({
          id: `evt_${randomUUID().slice(0, 8)}`,
          worldId: world.id,
          presetId: char.presetId,
          roomId: updated.currentRoomId,
          kind: 'meal',
          title: `开吃外卖：${currentOrder.dish}`,
          content: detail,
          summary: `取了外卖「${currentOrder.dish}」开吃`,
          day,
          createdAt: now
        })
      }
      return { char: updated, handledTurn: true }
    }

    // eating -> completed
    if (currentOrder.status === 'eating' && (forceStep || now >= (currentOrder.startedEatingAt ?? now) + 18 * 60_000)) {
      const needs = applyNeedEffects(
        char.needs,
        { hunger: currentOrder.hungerRestore, mood: currentOrder.orderedBy === 'user' ? 18 : 12, comfort: 12 },
        30
      )
      const thoughts = upsertThought(
        char.thoughts,
        {
          id: `th_${randomUUID().slice(0, 6)}`,
          category: 'food',
          label:
            currentOrder.orderedBy === 'user'
              ? `吃了你点的「${currentOrder.dish}」，超幸福`
              : `吃到了「${currentOrder.dish}」，心满意足`,
          valence: currentOrder.orderedBy === 'user' ? 15 : 10,
          createdAt: now,
          expiresAt: now + 8 * 3_600_000,
          source: 'delivery'
        },
        now
      )
      const pendingShares = appendPendingShare(char.pendingShares, {
        id: `share_${randomUUID().slice(0, 6)}`,
        summary:
          currentOrder.orderedBy === 'user'
            ? `刚把你点的「${currentOrder.dish}」吃光了，好好吃！`
            : `刚点了一份「${currentOrder.dish}」外卖，吃得超满足`,
        salience: currentOrder.orderedBy === 'user' ? 0.78 : 0.45,
        createdAt: now
      })
      const updated: WorldCharacter = {
        ...char,
        needs,
        thoughts,
        pendingShares,
        activeDelivery: undefined,
        mood: deriveMoodLabel(needs, thoughts, now, sleep),
        activityUntil: now,
        lastTickAt: now
      }
      await this.store.saveCharacter(updated)
      return { char: updated, handledTurn: false }
    }

    return { char, handledTurn: false }
  }

  private findOwnBed(char: WorldCharacter): WorldObject | undefined {
    const homeObjects = [...this.store.objects.values()].filter((o) => o.roomId === char.homeRoomId)
    return (
      homeObjects.find((o) => o.icon === 'bed' || o.affordances.some((a) => a.activityKind === 'sleep')) ??
      homeObjects[0]
    )
  }

  private selectBestAffordance(
    world: WorldRecord,
    char: WorldCharacter,
    needs: WorldCharacter['needs'],
    block: { kind: WorldCharacter['activityKind']; activity: string } | undefined,
    now: number,
    excludeAffordanceId?: string
  ): { room: WorldRoom; obj: WorldObject; affordance: WorldAffordance } | undefined {
    const hour = new Date(now).getHours()
    const dayCtx = dayContextFor(world, now)
    const themeTags = new Set(dayCtx.theme.tags.map((t) => t.toLowerCase()))
    const mealWin = mealWindowOf(hour)
    const blockTags = inferBlockIntentTags(block?.activity)
    const rng = createRng(hashSeed(world.id, char.presetId, Math.floor(now / 60_000), excludeAffordanceId ?? 'score'))

    const recentWindowMs = Math.max(1, world.settings.antiRepetitionWindowDays ?? 4) * 86_400_000
    const recentTitles = new Set(
      this.store.events
        .filter(
          (evt) => evt.presetId === char.presetId && evt.kind === 'activity' && now - evt.createdAt <= recentWindowMs
        )
        .slice(0, 16)
        .map((evt) => evt.title)
    )

    const lureMap = new Map<string, number>()
    for (const item of this.store.items.values()) {
      if (
        item.ownerPresetId === char.presetId ||
        item.roomId === char.currentRoomId ||
        item.roomId === char.homeRoomId
      ) {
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
      if (obj.binding?.mode === 'disabled') continue
      const room = this.store.rooms.get(obj.roomId)
      if (!room) continue
      const isOthersPrivate = room.ownerPresetId !== undefined && room.ownerPresetId !== char.presetId
      if (isOthersPrivate && needs.social > 55) continue
      const occupied = this.store.occupantsOf(obj.id).filter((id) => id !== char.presetId).length
      if (occupied >= obj.maxUsers) continue

      for (const affordance of obj.affordances) {
        if (affordance.id === excludeAffordanceId) continue
        if (affordance.activityKind === 'sleep') continue // Sleep is exclusively governed by Hard Sleep Lock
        if (affordance.mode === 'llm_only' && world.settings.mode === 'deterministic') continue
        if (affordance.timeWindow && !inHourWindow(hour, affordance.timeWindow)) continue
        if (
          affordance.id === 'order_takeout' &&
          (char.activeDelivery || world.settings.allowAutonomousDelivery === false)
        ) {
          continue
        }

        let score = 0.25
        // 1. Need urgency satisfaction via Dave Mark response curves
        for (const key of NEED_KEYS) {
          const effect = affordance.needEffects[key]
          if (effect && effect > 0) {
            score += needUrgency(needs[key]) * (effect / 25) * 1.4
          }
        }
        // 2. Circadian meal window & hunger boost (prevents random 3 AM cooking, prioritizes meals when hungry)
        const isFoodAffordance = affordance.tags.includes('food') || affordance.tags.includes('meal')
        if (isFoodAffordance) {
          if (mealWin && needs.hunger < 72) score += 0.55 + needUrgency(needs.hunger) * 0.8
          else if (needs.hunger < 38) score += 0.9
          else score -= 0.45 // Don't obsessively eat when full!
        }
        // 3. Schedule kind, daily theme & block-title alignment
        if (block && affordance.activityKind === block.kind) score += 0.4
        let themeBoosted = false
        for (const tag of affordance.tags) {
          const lower = tag.toLowerCase()
          if (blockTags.has(lower)) score += 0.5
          if (interestTokens.has(lower)) score += 0.2
          if (!themeBoosted && themeTags.has(lower)) {
            score += 0.32
            themeBoosted = true
          }
          const lure = lureMap.get(lower)
          if (lure && lure > 1) score *= Math.min(1.5, lure)
        }
        // 4. Co-living gravity
        if (!room.ownerPresetId && needs.social < 65) {
          const othersHere = [...this.store.characters.values()].filter(
            (other) =>
              other.presetId !== char.presetId &&
              other.currentRoomId === room.id &&
              normalizeSleepInfo(other.sleep).state !== 'asleep'
          ).length
          if (othersHere > 0) score += 0.35
        }
        // 5. Stronger IAUS hysteresis & room-switch cost (prevents furniture ping-pong)
        if (char.currentObjectId === obj.id) score += HYSTERESIS_BONUS
        if (char.currentRoomId !== room.id) score -= ROOM_SWITCH_PENALTY
        // 6. Multi-day recency decay to keep every day non-repetitive
        const recentIndex = char.recentAffordanceIds.indexOf(affordance.id)
        if (recentIndex !== -1) {
          score -= Math.max(0.12, 0.42 - recentIndex * 0.06)
        }
        if (recentTitles.has(`${char.displayName} · ${affordance.label}`)) {
          score -= 0.14
        }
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
    const dayCtx = dayContextFor(world, now)
    const existingNames = [...this.store.items.values()]
      .filter((it) => it.ownerPresetId === char.presetId)
      .map((it) => it.name)
    const picked = pickVariedOutingArtifact({
      season: dayCtx.season,
      weather: world.weather,
      existingItemNames: existingNames,
      seed: hashSeed(world.id, char.presetId, now, 'artifact')
    })
    const item: WorldItem = {
      id: `item_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      ownerPresetId: char.presetId,
      roomId: char.homeRoomId,
      objectId: obj.id,
      name: picked.name,
      kind: picked.kind,
      description: favoredItem
        ? `带着「${favoredItem.name}」去${dest}散步时意外收获的小物：${picked.description}`
        : `在${dest}逛街时带回来的小纪念：${picked.description}`,
      tags: [...picked.tags],
      lureWeights: { [picked.tags[0]!]: 1.25 },
      createdAt: now
    }
    await this.store.saveItem(item)
    return {
      item,
      note: `顺手带回了一件「${item.name}」放在${room.name}。`
    }
  }

  private async simulateCoLivingInteractions(world: WorldRecord, now: number, allowSocialLlm: boolean): Promise<void> {
    const ids = [...this.store.characters.keys()]
    if (ids.length < 2) return
    const day = logicalDayKey(now, world.settings.dayStartHour)
    const dayCtx = dayContextFor(world, now)
    const todayOccasions = listOccurrencesInRange({
      worldId: world.id,
      entries: [...this.store.calendarEntries.values()].filter((e) => e.worldId === world.id),
      schedules: [...this.store.schedules.values()].filter((s) => s.worldId === world.id),
      todayKey: day,
      fromDay: day,
      toDay: day
    })

    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const a = this.store.characters.get(ids[i]!)
        const b = this.store.characters.get(ids[j]!)
        if (!a || !b || !canSocialize(a) || !canSocialize(b)) continue

        const relKey = this.store.relationKey(world.id, a.presetId, b.presetId)
        const existing = this.store.relations.get(relKey)
        if (existing && now - existing.lastInteractionAt < SOCIAL_COOLDOWN_MS) continue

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
          this.ctx.get('chatluna:extract') !== undefined

        let scene: MicroSceneResult | undefined
        if (canRunLlm) {
          this.dailySocialScenes += 1
          scene = await this.runMicroScene(
            world,
            a,
            b,
            room,
            existing,
            now,
            dayCtx.theme.label,
            todayOccasions[0]?.title
          )
          const [nowA, nowB] = [this.store.characters.get(a.presetId), this.store.characters.get(b.presetId)]
          if (!nowA || !nowB || !canSocialize(nowA) || !canSocialize(nowB)) continue
        }

        const fallbackRitual = buildCoLivingRitual(a, b, room, rng, dayCtx.theme.label, todayOccasions[0]?.title, [
          ...this.store.items.values()
        ])
        const title = scene?.title ?? fallbackRitual.title
        const content = scene ? scene.dialogue.map((d) => `${d.speaker}：${d.line}`).join('\n') : fallbackRitual.content
        const summaryA = scene?.summaryForA ?? fallbackRitual.summaryA
        const summaryB = scene?.summaryForB ?? fallbackRitual.summaryB
        const delta = Math.max(-3, Math.min(6, Math.round(scene?.affinityDelta ?? 2)))

        const [first, second] = [a.presetId, b.presetId].sort()
        const prevAffinity = existing?.affinity ?? 55
        const nextAffinity = Math.max(0, Math.min(100, prevAffinity + delta))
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
            : (existing?.sharedMemories ?? [])
        }
        await this.store.saveRelation(nextRel)

        await this.recordSocialOutcome(a.presetId, b.presetId, room, summaryA, delta, now)
        await this.recordSocialOutcome(b.presetId, a.presetId, room, summaryB, delta, now)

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
          createdAt: now,
          meta: { partnerSummary: summaryB, scene: canRunLlm ? 'llm' : 'template' }
        })

        // Emit relationship milestone event when crossing key affinity tiers
        if ((prevAffinity < 70 && nextAffinity >= 70) || (prevAffinity < 85 && nextAffinity >= 85)) {
          await this.store.appendEvent({
            id: `evt_${randomUUID().slice(0, 8)}`,
            worldId: world.id,
            presetId: a.presetId,
            partnerPresetId: b.presetId,
            roomId: room.id,
            kind: 'milestone',
            title: `${a.displayName}与${b.displayName}关系升温：${nextRel.label}`,
            content: `经过多次同居日常与相处，${a.displayName}和${b.displayName}的关系达到了「${nextRel.label}」（亲密度 ${nextAffinity}）。`,
            summary: `与${b.displayName}的关系迈入「${nextRel.label}」`,
            day,
            createdAt: now
          })
        }
      }
    }
  }

  private async recordSocialOutcome(
    selfId: string,
    partnerId: string,
    room: WorldRoom,
    summary: string,
    delta: number,
    now: number
  ): Promise<void> {
    const self = this.store.characters.get(selfId)
    if (!self) return
    const needs = applyNeedEffects(self.needs, { social: 18, mood: delta >= 0 ? 10 : -4 }, 30)
    const thoughts = upsertThought(
      self.thoughts,
      {
        id: `th_${randomUUID().slice(0, 6)}`,
        category: 'social',
        label: summary.slice(0, 32),
        valence: delta >= 0 ? 9 : -4,
        createdAt: now,
        expiresAt: now + 8 * 3_600_000,
        source: partnerId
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
      currentObjectId: self.currentRoomId === room.id ? self.currentObjectId : undefined,
      needs,
      thoughts,
      mood: deriveMoodLabel(needs, thoughts, now, self.sleep),
      pendingShares
    })
  }

  private async runMicroScene(
    world: WorldRecord,
    a: WorldCharacter,
    b: WorldCharacter,
    room: WorldRoom,
    relation: WorldRelation | undefined,
    now: number,
    themeLabel?: string,
    occasionTitle?: string
  ): Promise<MicroSceneResult | undefined> {
    const extract = this.ctx.get('chatluna:extract')
    if (!extract) return undefined
    const hour = new Date(now).getHours()
    const prompt = [
      `Write a brief cozy co-living micro-scene (2-4 short lines) between two roommates/neighbors meeting in "${room.name}" of "${world.name}".`,
      `Weather & time: ${weatherLabelFor(world.weather, hour)} (${hour}:00)${themeLabel ? ` | Today's vibe: ${themeLabel}` : ''}${occasionTitle ? ` | Today's occasion: ${occasionTitle}` : ''}`,
      `Character A: ${a.displayName} (traits: ${a.personaProfile.traits.join(', ')}; voice: ${a.personaProfile.voiceHint}; doing: ${a.activity}; mood: ${a.mood})`,
      `Character B: ${b.displayName} (traits: ${b.personaProfile.traits.join(', ')}; voice: ${b.personaProfile.voiceHint}; doing: ${b.activity}; mood: ${b.mood})`,
      `Relationship: ${relation?.label ?? '室友'} (affinity ${relation?.affinity ?? 55}/100)`,
      'Keep each line short, natural, faithful to each character’s voice, and grounded in the room.'
    ].join('\n')
    try {
      return await extract<MicroSceneResult>(MicroSceneSchema, {
        prompt,
        system: 'You write short, charming 2-4 line slice-of-life encounters between co-living AI characters.',
        model: world.settings.smallModel || world.settings.model || '@small'
      })
    } catch (error) {
      loggerOf(this.ctx).debug('Social micro-scene skipped due to LLM error: %s', String(error))
      return undefined
    }
  }

  private async touchObject(
    world: WorldRecord,
    obj: WorldObject,
    char: WorldCharacter,
    affordance: WorldAffordance | undefined,
    now: number
  ): Promise<void> {
    const patch: WorldObject['state'] = {}
    const hour = new Date(now).getHours()
    if (obj.pluginKind === 'bookshelf') {
      const prev = typeof obj.state['readingPage'] === 'number' ? obj.state['readingPage'] : 14
      patch['readingPage'] = prev >= 240 ? 10 : prev + 14
      if (!obj.state['currentBook']) {
        patch['currentBook'] = `${char.personaProfile.interests[0] ?? '生活'}笔记`
      }
    } else if (obj.pluginKind === 'easel') {
      const prev = typeof obj.state['canvasProgress'] === 'number' ? obj.state['canvasProgress'] : 15
      patch['canvasProgress'] = prev >= 100 ? 15 : Math.min(100, prev + 20)
      patch['currentCanvas'] = obj.state['currentCanvas'] || `${weatherLabelFor(world.weather, hour)}速写`
    } else if (affordance?.tags.includes('food')) {
      patch['brewing'] = affordance.label
    } else if (obj.pluginKind === 'window') {
      patch['blindsOpen'] = hour >= 6 && hour < 22
    } else if (obj.pluginKind === 'calendar') {
      const day = logicalDayKey(now, world.settings.dayStartHour)
      const upcoming = listOccurrencesInRange({
        worldId: world.id,
        entries: [...this.store.calendarEntries.values()].filter((e) => e.worldId === world.id),
        schedules: [...this.store.schedules.values()].filter((s) => s.worldId === world.id),
        todayKey: day,
        fromDay: day,
        toDay: addDaysToKey(day, world.settings.calendarLeadDays ?? 5),
        presetId: char.presetId
      })
      if (upcoming.length > 0) {
        patch['upcomingCalendar'] = upcoming
          .slice(0, 3)
          .map((o) => `${o.daysAway === 0 ? '今天' : `${o.daysAway}天后`}·${o.title}`)
          .join(' / ')
      }
    }
    await this.store.saveObject({
      ...obj,
      lastUsedAt: now,
      lastUsedBy: char.presetId,
      state: Object.keys(patch).length > 0 ? { ...obj.state, ...patch } : obj.state
    })
  }
}

function buildCoLivingRitual(
  a: WorldCharacter,
  b: WorldCharacter,
  room: WorldRoom,
  rng: () => number,
  themeLabel: string,
  occasionTitle: string | undefined,
  items: readonly WorldItem[]
): { title: string; content: string; summaryA: string; summaryB: string } {
  if (occasionTitle) {
    return {
      title: `${a.displayName}和${b.displayName}一起过${occasionTitle}`.slice(0, 24),
      content: `${a.displayName}和${b.displayName}在${room.name}凑到一块儿聊起今天的「${occasionTitle}」，顺手分了点小零食互相道贺。`,
      summaryA: `在${room.name}和${b.displayName}一起小小庆祝了${occasionTitle}`,
      summaryB: `和${a.displayName}在${room.name}分享了${occasionTitle}的小点心`
    }
  }
  const keepsake = items.find((it) => it.ownerPresetId === a.presetId || it.ownerPresetId === b.presetId)
  const sharedInterest =
    [...a.personaProfile.interests, ...b.personaProfile.interests].slice(0, 2).join('和') || '日常趣事'
  const variants = [
    {
      title: `${a.displayName}与${b.displayName}的${room.name}茶话会`.slice(0, 24),
      content: `${a.displayName}和${b.displayName}在${room.name}各泡了杯热饮，沿着今天「${themeLabel}」的气氛聊起了${sharedInterest}。`,
      summaryA: `在${room.name}和${b.displayName}边喝茶边聊${sharedInterest}`,
      summaryB: `和${a.displayName}在${room.name}慢悠悠地闲聊了一会儿`
    },
    ...(keepsake
      ? [
          {
            title: `分享小物「${keepsake.name}」`.slice(0, 24),
            content: `${a.displayName}和${b.displayName}在${room.name}凑近端详着「${keepsake.name}」，讨论起它背后的小故事。`,
            summaryA: `在${room.name}和${b.displayName}一起聊起了「${keepsake.name}」`,
            summaryB: `在${room.name}听${a.displayName}讲起「${keepsake.name}」的由来`
          }
        ]
      : []),
    {
      title: `${room.name}里的并肩专注时刻`.slice(0, 24),
      content: `${a.displayName}和${b.displayName}待在${room.name}各自忙活手头的事，偶尔抬头搭两句话，气氛很舒服。`,
      summaryA: `在${room.name}和${b.displayName}安安静静地各忙各的`,
      summaryB: `和${a.displayName}待在${room.name}互相作伴`
    },
    {
      title: `${a.displayName}拉${b.displayName}拼小点心`.slice(0, 24),
      content: `${a.displayName}和${b.displayName}在${room.name}翻了翻零食库存，顺便讨论晚上吃什么好。`,
      summaryA: `在${room.name}和${b.displayName}一起分了零食并商量晚饭`,
      summaryB: `和${a.displayName}在${room.name}边吃点心边挑菜单`
    }
  ]
  return variants[Math.floor(rng() * variants.length)]!
}

function canSocialize(char: WorldCharacter): boolean {
  return (
    normalizeSleepInfo(char.sleep).state !== 'asleep' && char.activityKind !== 'sleep' && char.activityKind !== 'outing'
  )
}

function inferBlockIntentTags(activity: string | undefined): Set<string> {
  const tags = new Set<string>()
  if (!activity) return tags
  if (/饭|餐|食|点心|茶|咖啡|布丁|甜|吃|外卖|宵夜/.test(activity)) tags.add('food').add('meal')
  if (/书|读|学|工作|代码|事务|笔记|写/.test(activity)) tags.add('study').add('work').add('reading')
  if (/画|涂鸦|速写|创作/.test(activity)) tags.add('art').add('draw')
  if (/出门|散步|巡礼|逛|街|公园/.test(activity)) tags.add('outing').add('walk')
  if (/歌|音乐|音游|听/.test(activity)) tags.add('music')
  if (/日记|手账/.test(activity)) tags.add('diary')
  if (/手机|群|聊/.test(activity)) tags.add('phone').add('social')
  if (/午休|小憩|打盹/.test(activity)) tags.add('nap').add('rest')
  return tags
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
