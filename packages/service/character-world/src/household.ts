import { randomUUID } from 'node:crypto'
import { diffDaysBetween, parseDayKey } from './calendar'
import type { WorldStore } from './database'
import { pantryOf, pantryState, weekKeyOf } from './life'
import {
  applyNeedEffects,
  createRng,
  deriveMoodLabel,
  hashSeed,
  logicalDayKey,
  normalizeSleepInfo,
  upsertThought
} from './needs'
import { affinityAfter, driftApart, relationLabelOf } from './personal'
import { appendPendingShare } from './recall'
import type { ScheduleManager } from './schedule'
import type {
  WorldAffordance,
  WorldCharacter,
  WorldEvent,
  WorldHousehold,
  WorldIncident,
  WorldNeedKey,
  WorldNote,
  WorldObject,
  WorldPlant,
  WorldRecord,
  WorldRoom
} from './types'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

export const MESSY_BELOW = 35
const TIDINESS_PER_DAY = 14
const TIDINESS_PER_CHORE = 45
const MOISTURE_PER_DAY = 30
const THIRSTY_BELOW = 40
const GROWTH_PER_DAY = 10
export const MAX_NOTES = 12
const NOTE_TTL_MS = 7 * DAY_MS
const INCIDENT_CHANCE = 0.2

const PLANTS = [
  { name: '薄荷', harvest: '一小束新鲜薄荷', tags: ['tea', 'food'] },
  { name: '小番茄', harvest: '一碗自家种的小番茄', tags: ['food', 'snack'] },
  { name: '迷你玫瑰', harvest: '一枝压干的玫瑰', tags: ['art', 'cozy'] },
  { name: '风信子', harvest: '风信子的押花卡片', tags: ['art', 'window'] }
] as const

interface IncidentSpec {
  readonly kind: WorldIncident['kind']
  readonly label: string
  readonly content: string
  readonly hours: number
  readonly needs: Partial<Record<WorldNeedKey, number>>
}

const INCIDENTS: readonly IncidentSpec[] = [
  {
    kind: 'power',
    label: '停电了',
    content: '屋里忽然暗下来，电脑和灶台都用不了了。',
    hours: 2,
    needs: { comfort: -6 }
  },
  {
    kind: 'water',
    label: '停水了',
    content: '拧开水龙头什么也没有，暂时没法做饭和打扫。',
    hours: 3,
    needs: { comfort: -5 }
  },
  { kind: 'network', label: '断网了', content: '网络突然断开，电脑和手机都连不上。', hours: 2, needs: { mood: -4 } },
  {
    kind: 'cat',
    label: '楼下的小猫来做客',
    content: '一只小猫溜达进来，在沙发上团成了一团。',
    hours: 2,
    needs: { mood: 12 }
  },
  {
    kind: 'treat',
    label: '邻居送来一盒点心',
    content: '邻居敲门送来刚烤好的点心，冰箱里多了些吃的。',
    hours: 1,
    needs: { mood: 8 }
  }
]

const GATHERINGS = [
  { title: '火锅夜', content: '围着热气腾腾的锅抢最后一片肉', servings: 4 },
  { title: '电影夜', content: '挤在沙发上看了部老电影，边看边吐槽', servings: 0 },
  { title: '桌游夜', content: '玩了几局桌游，输的人负责洗杯子', servings: 0 },
  { title: '点心茶会', content: '摆开点心和热茶，聊了聊这一周', servings: 2 }
] as const

export function householdOf(world: WorldRecord | undefined): WorldHousehold {
  return world?.household ?? { tidiness: 80, notes: [] }
}

/** The incident still going on, if any. */
export function activeIncident(world: WorldRecord | undefined, now: number): WorldIncident | undefined {
  const incident = world?.household?.incident
  return incident && incident.since <= now && now < incident.until ? incident : undefined
}

/** Whether an outage keeps this piece of furniture from being used that way. */
export function blockedBy(incident: WorldIncident | undefined, obj: WorldObject, affordance: WorldAffordance): boolean {
  if (!incident) return false
  const cooking = affordance.id === 'cook_meal' || affordance.id === 'make_snack'
  switch (incident.kind) {
    case 'power':
      return cooking || obj.pluginKind === 'computer' || obj.pluginKind === 'microphone'
    case 'water':
      return cooking
    case 'network':
      return obj.pluginKind === 'computer' || obj.pluginKind === 'phone'
    default:
      return false
  }
}

export function growPlant(plant: WorldPlant, days: number): WorldPlant {
  let { growth, moisture } = plant
  for (let i = 0; i < Math.min(14, days); i += 1) {
    growth = Math.max(0, Math.min(100, growth + (moisture >= 20 ? GROWTH_PER_DAY : -6)))
    moisture = Math.max(0, moisture - MOISTURE_PER_DAY)
  }
  return { ...plant, growth, moisture }
}

/** Whoever comes after the last one on duty, so nobody is skipped when people move in or out. */
export function nextOnDuty(presetIds: readonly string[], last: string | undefined): string | undefined {
  const order = [...presetIds].sort()
  return order.find((id) => last !== undefined && id > last) ?? order[0]
}

/** At most one a day, at an hour fixed by the day itself, so restarting never rolls again. */
export function incidentFor(worldId: string, day: string): { spec: IncidentSpec; hour: number } | undefined {
  const rng = createRng(hashSeed(worldId, day, 'incident'))
  if (rng() >= INCIDENT_CHANCE) return undefined
  return { hour: 10 + Math.floor(rng() * 10), spec: INCIDENTS[Math.floor(rng() * INCIDENTS.length)]! }
}

/** Everything the residents share: chores, the plant, notes, incidents and the weekly get-together. */
export class HouseholdKeeper {
  constructor(
    private readonly store: WorldStore,
    private readonly schedules: ScheduleManager
  ) {}

  /** Before residents act: closes the previous day and lets an incident begin. */
  async open(now: number): Promise<void> {
    const world = this.store.world
    if (!world) return
    const day = logicalDayKey(now, world.settings.dayStartHour)
    const home = householdOf(world)
    if (home.settledDay !== day) await this.settle(world, home, day, now)
    await this.beginIncident(day, now)
  }

  /** After residents acted: whoever is free at home looks after it. */
  async run(now: number): Promise<void> {
    const world = this.store.world
    if (!world) return
    await this.gather(world, now)
    await this.readNotes(now)
    await this.askForGroceries(now)
    const hour = new Date(now).getHours()
    if (hour < 9 || hour >= 21) return
    const duty = householdOf(this.store.world).duty
    const onDuty = duty && !duty.done ? this.store.characters.get(duty.presetId) : undefined
    if (onDuty && !onDuty.life?.illness && this.isFree(world, onDuty, now)) await this.tidy(onDuty.presetId, now)
    if ((householdOf(this.store.world).plant?.moisture ?? 100) < THIRSTY_BELOW) {
      const carer = [...this.store.characters.values()].find((char) => this.isFree(world, char, now))
      if (carer) await this.water(carer.presetId, now)
    }
  }

  /** Cleans up the common room; doing someone else's turn counts as their turn. */
  async tidy(presetId: string, now: number): Promise<{ ok: boolean; message: string }> {
    const char = this.store.characters.get(presetId)
    if (!char || !isUpAtHome(char)) return { ok: false, message: '现在没法打扫' }
    if (activeIncident(this.store.world, now)?.kind === 'water') return { ok: false, message: '停水了，等来水再打扫' }
    const home = householdOf(this.store.world)
    if (home.tidiness >= 95) return { ok: false, message: '家里已经很干净了' }
    const covered = home.duty && !home.duty.done && home.duty.presetId !== presetId ? home.duty.presetId : undefined
    await this.save({
      tidiness: Math.min(100, home.tidiness + TIDINESS_PER_CHORE),
      duty: home.duty && { ...home.duty, done: true }
    })
    const room = this.commonRoom()
    const coveredName = covered && this.store.characters.get(covered)?.displayName
    await this.act(char, `打扫${room?.name ?? '公共区域'}`, room, { comfort: 10, energy: -6 }, now)
    await this.log(
      char,
      'chore',
      '打扫了公共区域',
      `${char.displayName}${coveredName ? `替${coveredName}` : ''}把桌面、地板和水槽都收拾干净了。`,
      now,
      room
    )
    return { ok: true, message: coveredName ? `替${coveredName}打扫好了` : '打扫好了' }
  }

  async water(presetId: string, now: number): Promise<{ ok: boolean; message: string }> {
    const char = this.store.characters.get(presetId)
    const plant = householdOf(this.store.world).plant
    if (!char || !plant || !isUpAtHome(char)) return { ok: false, message: '现在没法浇水' }
    if (activeIncident(this.store.world, now)?.kind === 'water') return { ok: false, message: '停水了，浇不了花' }
    if (plant.moisture >= 80) return { ok: false, message: `${plant.name}的土还很湿，不用再浇了` }
    await this.save({ plant: { ...plant, moisture: 100, wateredBy: presetId } })
    await this.log(char, 'garden', `给${plant.name}浇了水`, `${char.displayName}给窗边的${plant.name}浇了水。`, now)
    return { ok: true, message: `给${plant.name}浇好水了` }
  }

  /** Puts a note on the fridge; without `to` it is for everyone at home. */
  async leaveNote(note: Pick<WorldNote, 'from' | 'to' | 'text' | 'topic'>, now: number): Promise<WorldNote> {
    const left: WorldNote = { ...note, id: `note_${randomUUID().slice(0, 8)}`, at: now, readBy: [] }
    await this.save({ notes: [left, ...householdOf(this.store.world).notes].slice(0, MAX_NOTES) })
    return left
  }

  async removeNote(id: string): Promise<boolean> {
    const { notes } = householdOf(this.store.world)
    const kept = notes.filter((note) => note.id !== id)
    if (kept.length === notes.length) return false
    await this.save({ notes: kept })
    return true
  }

  nameOf(from: string): string {
    return from === 'user' ? '你' : (this.store.characters.get(from)?.displayName ?? '以前的室友')
  }

  /** Always built on the latest record: settings and weather are saved to the same row. */
  private async save(patch: Partial<WorldHousehold>): Promise<void> {
    const world = this.store.world!
    await this.store.saveWorld({ ...world, household: { ...householdOf(world), ...patch } })
  }

  private async settle(world: WorldRecord, home: WorldHousehold, day: string, now: number): Promise<void> {
    const days = home.settledDay ? Math.max(0, diffDaysBetween(home.settledDay, day)) : 0
    const seed = hashSeed(world.id, day, 'plant')
    let plant = home.plant && growPlant(home.plant, days)
    if (plant && plant.growth >= 100) {
      await this.harvest(world, plant, now)
      plant = undefined
    }
    if (!plant) {
      const others = PLANTS.filter((spec) => spec.name !== home.plant?.name)
      plant = { name: others[seed % others.length]!.name, growth: 0, moisture: 70, plantedDay: day }
    }
    const dutyId = nextOnDuty([...this.store.characters.keys()], home.duty?.presetId)
    await this.save({
      settledDay: day,
      tidiness: Math.max(0, home.tidiness - days * TIDINESS_PER_DAY),
      duty: dutyId ? { presetId: dutyId, done: false } : undefined,
      plant,
      incident: home.incident && home.incident.until > now ? home.incident : undefined,
      notes: home.notes.filter((note) => now - note.at < NOTE_TTL_MS)
    })
    for (const relation of [...this.store.relations.values()]) {
      const affinity = driftApart(relation.affinity, relation.lastInteractionAt, now, days)
      if (affinity !== relation.affinity)
        await this.store.saveRelation({ ...relation, affinity, label: relationLabelOf(affinity) })
    }
  }

  private async harvest(world: WorldRecord, plant: WorldPlant, now: number): Promise<void> {
    const carer = this.store.characters.get(plant.wateredBy ?? '') ?? [...this.store.characters.values()][0]
    const spec = PLANTS.find((item) => item.name === plant.name)
    if (!carer || !spec) return
    await this.store.saveItem({
      id: `item_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      ownerPresetId: carer.presetId,
      roomId: carer.homeRoomId,
      name: spec.harvest,
      kind: 'artifact',
      description: `家里那盆${plant.name}从 ${plant.plantedDay} 养到现在的收获`,
      tags: [...spec.tags],
      lureWeights: { [spec.tags[0]]: 1.2 },
      createdAt: now
    })
    const title = `${plant.name}养成了`
    await this.log(carer, 'milestone', title, `一直照看的${plant.name}长成了，收下了「${spec.harvest}」。`, now)
    await this.tell(carer.presetId, `家里养的${plant.name}终于长成了，收下了「${spec.harvest}」`, 0.7, now)
  }

  private async beginIncident(day: string, now: number): Promise<void> {
    const world = this.store.world!
    if (world.settings.allowIncidents === false || householdOf(world).incidentDay === day) return
    const planned = incidentFor(world.id, day)
    const hour = new Date(now).getHours()
    // Nobody was watching when its time came: it did not happen.
    if (!planned || hour < planned.hour || hour >= planned.hour + 2) return
    const witnesses = [...this.store.characters.values()].filter(isUpAtHome)
    const witness = witnesses[0]
    if (!witness) return
    const { spec } = planned
    const incident: WorldIncident = {
      kind: spec.kind,
      label: spec.label,
      since: now,
      until: now + spec.hours * HOUR_MS
    }
    await this.save({ incidentDay: day, incident })
    if (spec.kind === 'treat') await this.changePantry(3)
    for (const char of witnesses) {
      const obj = char.currentObjectId ? this.store.objects.get(char.currentObjectId) : undefined
      const interrupted = obj?.affordances.some(
        (affordance) => affordance.id === char.recentAffordanceIds[0] && blockedBy(incident, obj, affordance)
      )
      await this.store.saveCharacter({
        ...char,
        needs: applyNeedEffects(char.needs, spec.needs, 30),
        activityUntil: interrupted ? now : char.activityUntil
      })
      await this.tell(char.presetId, `家里${spec.label}`, 0.55, now)
    }
    await this.log(witness, 'incident', spec.label, spec.content, now)
  }

  /** Whoever passes the fridge reads every unread note meant for them, oldest first, once. */
  private async readNotes(now: number): Promise<void> {
    for (const char of [...this.store.characters.values()].filter(isUpAtHome)) {
      const { notes } = householdOf(this.store.world)
      const unread = notes
        .filter(
          (item) =>
            item.from !== char.presetId &&
            (!item.to || item.to === char.presetId) &&
            !item.readBy.includes(char.presetId)
        )
        .reverse()
      if (unread.length === 0) continue
      const ids = new Set(unread.map((item) => item.id))
      await this.save({
        notes: notes.map((item) => (ids.has(item.id) ? { ...item, readBy: [...item.readBy, char.presetId] } : item))
      })
      for (const note of unread) {
        const summary = `看到${this.nameOf(note.from)}贴在冰箱上的便签：${note.text}`
        await this.log(char, 'note', '看到冰箱上的便签', summary, now, undefined, summary)
        if (note.topic === undefined) await this.tell(char.presetId, summary, 0.5, now)
      }
    }
  }

  private async askForGroceries(now: number): Promise<void> {
    const kitchen = [...this.store.objects.values()].find((obj) => (pantryOf(obj) ?? Infinity) <= 2)
    const author = kitchen?.lastUsedBy && this.store.characters.get(kitchen.lastUsedBy)
    if (!author || !isUpAtHome(author) || this.store.characters.size < 2) return
    const asked = householdOf(this.store.world).notes.some(
      (note) => note.topic === 'pantry' && now - note.at < 2 * DAY_MS
    )
    if (!asked)
      await this.leaveNote({ from: author.presetId, text: '冰箱快空了，谁出门顺路带点菜回来～', topic: 'pantry' }, now)
  }

  /** Saturday evening, with whoever is free at home. */
  private async gather(world: WorldRecord, now: number): Promise<void> {
    const day = logicalDayKey(now, world.settings.dayStartHour)
    const week = weekKeyOf(day)
    const hour = new Date(now).getHours()
    if (householdOf(this.store.world).gatheringWeek === week || parseDayKey(day)?.getDay() !== 6) return
    if (hour < 19 || hour >= 22) return
    const guests = [...this.store.characters.values()].filter(
      (char) => !char.life?.illness && this.isFree(world, char, now)
    )
    const room = this.commonRoom()
    if (guests.length < 2 || !room) return
    const cooking = activeIncident(this.store.world, now)?.kind
    const kitchen = [...this.store.objects.values()].map(pantryOf).find((servings) => servings !== undefined) ?? 0
    const pool = GATHERINGS.filter(
      (item) => item.servings === 0 || (item.servings <= kitchen && cooking !== 'power' && cooking !== 'water')
    )
    const plan = pool[hashSeed(world.id, week, 'gathering') % pool.length]!
    await this.save({ gatheringWeek: week })
    if (plan.servings > 0) await this.changePantry(-plan.servings)

    for (const guest of guests) {
      const others = guests.filter((other) => other !== guest).map((other) => other.displayName)
      const summary = `和${others.join('、')}办了${plan.title}`
      await this.act(guest, plan.title, room, { social: 22, mood: 14, hunger: plan.servings * 6 }, now, 90)
      await this.tell(guest.presetId, summary, 0.7, now)
      await this.log(
        guest,
        'gathering',
        `${room.name}里的${plan.title}`,
        `${summary}，${plan.content}。`,
        now,
        room,
        summary
      )
    }
    for (const [index, a] of guests.entries()) {
      for (const b of guests.slice(index + 1)) {
        const relation = this.store.relations.get(this.store.relationKey(world.id, a.presetId, b.presetId))
        if (!relation || relation.conflict) continue
        const affinity = affinityAfter(relation.affinity, 5)
        await this.store.saveRelation({
          ...relation,
          affinity,
          label: relationLabelOf(affinity),
          lastInteractionAt: now
        })
      }
    }
  }

  private isFree(world: WorldRecord, char: WorldCharacter, now: number): boolean {
    if (!isUpAtHome(char) || char.activityKind !== 'free' || char.activeDelivery?.status === 'eating') return false
    const block = this.schedules.activeBlockOf(
      this.schedules.recordAt(world, char, now),
      world.settings.dayStartHour,
      now
    )
    return !block || (block.current.kind === 'free' && !block.current.companion)
  }

  private commonRoom(): WorldRoom | undefined {
    const shared = [...this.store.rooms.values()].filter((room) => !room.ownerPresetId)
    return shared.find((room) => room.kind === 'common') ?? shared[0]
  }

  private async changePantry(servings: number): Promise<void> {
    for (const obj of this.store.objects.values()) {
      const current = pantryOf(obj)
      if (current === undefined) continue
      await this.store.saveObject({ ...obj, state: { ...obj.state, ...pantryState(current + servings) } })
      return
    }
  }

  private async act(
    char: WorldCharacter,
    activity: string,
    room: WorldRoom | undefined,
    effects: Partial<Record<WorldNeedKey, number>>,
    now: number,
    minutes = 25
  ): Promise<void> {
    const needs = applyNeedEffects(char.needs, effects, 30)
    await this.store.saveCharacter({
      ...char,
      needs,
      mood: deriveMoodLabel(needs, char.thoughts, now, char.sleep),
      currentRoomId: room?.id ?? char.currentRoomId,
      currentObjectId: undefined,
      activity: activity.slice(0, 24),
      activityDetail: undefined,
      activityKind: 'free',
      activityStartedAt: now,
      activityUntil: now + minutes * 60_000
    })
  }

  private async tell(presetId: string, summary: string, salience: number, now: number): Promise<void> {
    const char = this.store.characters.get(presetId)
    if (!char) return
    const thoughts = upsertThought(
      char.thoughts,
      {
        id: `th_${randomUUID().slice(0, 6)}`,
        category: 'routine',
        label: summary.slice(0, 32),
        valence: 5,
        createdAt: now,
        expiresAt: now + 6 * HOUR_MS,
        source: 'household'
      },
      now
    )
    const share = { id: `share_${randomUUID().slice(0, 6)}`, summary, salience, createdAt: now }
    await this.store.saveCharacter({ ...char, thoughts, pendingShares: appendPendingShare(char.pendingShares, share) })
  }

  private async log(
    char: WorldCharacter,
    kind: WorldEvent['kind'],
    title: string,
    content: string,
    now: number,
    room?: WorldRoom,
    summary = title
  ): Promise<void> {
    const world = this.store.world!
    await this.store.appendEvent({
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId: char.presetId,
      roomId: room?.id ?? char.currentRoomId,
      kind,
      title,
      content,
      summary,
      day: logicalDayKey(now, world.settings.dayStartHour),
      createdAt: now
    })
  }
}

function isUpAtHome(char: WorldCharacter): boolean {
  return (
    normalizeSleepInfo(char.sleep).state === 'awake' && char.activityKind !== 'sleep' && char.activityKind !== 'outing'
  )
}
