import type { Context } from 'cordis'
import type {} from '@chatluna/schedule'
import type {} from '@chatluna/chat'
import { logicalDayKey } from './needs'
import type {
  CalendarDayOverview,
  CalendarEntryKind,
  CalendarMonthView,
  CalendarOccurrence,
  CalendarRecurrence,
  CalendarScheduleJobSummary,
  WorldCalendarEntry,
  WorldEvent,
  WorldScheduleRecord
} from './types'

interface BuiltinHolidaySpec {
  readonly id: string
  readonly mmdd: string
  readonly title: string
  readonly description: string
  readonly tags: readonly string[]
}

export const BUILTIN_HOLIDAYS: readonly BuiltinHolidaySpec[] = [
  {
    id: 'builtin_new_year',
    mmdd: '01-01',
    title: '元旦',
    description: '新年的第一天，适合写下愿望与小计划',
    tags: ['holiday', 'celebration']
  },
  {
    id: 'builtin_valentine',
    mmdd: '02-14',
    title: '情人节',
    description: '空气里飘着甜味与心意交换的日子',
    tags: ['holiday', 'gift', 'sweet']
  },
  {
    id: 'builtin_spring_equinox',
    mmdd: '03-20',
    title: '春分',
    description: '昼夜均分，适合去外面吹吹春风',
    tags: ['season', 'outing']
  },
  {
    id: 'builtin_april_fools',
    mmdd: '04-01',
    title: '愚人节',
    description: '适合无伤大雅的小玩笑和反转脑洞',
    tags: ['holiday', 'playful']
  },
  {
    id: 'builtin_labor_day',
    mmdd: '05-01',
    title: '劳动节',
    description: '适合出门放风或认真做一顿大餐',
    tags: ['holiday', 'outing']
  },
  {
    id: 'builtin_children_day',
    mmdd: '06-01',
    title: '儿童节',
    description: '允许自己光明正大地幼稚一整天',
    tags: ['holiday', 'playful', 'sweet']
  },
  {
    id: 'builtin_summer_solstice',
    mmdd: '06-21',
    title: '夏至',
    description: '白昼最长的一天，适合冰饮和晚风',
    tags: ['season', 'summer']
  },
  {
    id: 'builtin_autumn_equinox',
    mmdd: '09-23',
    title: '秋分',
    description: '天高云淡，适合散步和泡热茶',
    tags: ['season', 'tea']
  },
  {
    id: 'builtin_national_day',
    mmdd: '10-01',
    title: '国庆长假',
    description: '难得的长假氛围，适合逛展、旅行或宅家补番',
    tags: ['holiday', 'outing']
  },
  {
    id: 'builtin_halloween',
    mmdd: '10-31',
    title: '万圣夜',
    description: '南瓜灯、怪谈故事与糖果的夜晚',
    tags: ['holiday', 'creative', 'playful']
  },
  {
    id: 'builtin_winter_solstice',
    mmdd: '12-22',
    title: '冬至',
    description: '夜最长的一天，记得吃饺子或汤圆',
    tags: ['season', 'food']
  },
  {
    id: 'builtin_christmas_eve',
    mmdd: '12-24',
    title: '平安夜',
    description: '交换礼物、听冬日歌单与热红酒的夜晚',
    tags: ['holiday', 'gift', 'cozy']
  },
  {
    id: 'builtin_christmas',
    mmdd: '12-25',
    title: '圣诞节',
    description: '拆礼物、做甜点和互相道贺的温暖节日',
    tags: ['holiday', 'gift', 'celebration']
  },
  {
    id: 'builtin_new_year_eve',
    mmdd: '12-31',
    title: '跨年夜',
    description: '回顾这一年的点滴，一起等零点钟声',
    tags: ['holiday', 'reflection', 'celebration']
  }
]

export function formatDayKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function parseDayKey(day: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.trim())
  if (!m) return undefined
  const year = Number(m[1])
  const month = Number(m[2]) - 1
  const date = Number(m[3])
  const dt = new Date(year, month, date, 12, 0, 0, 0)
  if (dt.getFullYear() !== year || dt.getMonth() !== month || dt.getDate() !== date) return undefined
  return dt
}

export function addDaysToKey(day: string, delta: number): string {
  const dt = parseDayKey(day)
  if (!dt) throw new Error('Invalid calendar day')
  dt.setDate(dt.getDate() + delta)
  return formatDayKey(dt)
}

export function diffDaysBetween(fromDay: string, toDay: string): number {
  const a = parseDayKey(fromDay)
  const b = parseDayKey(toDay)
  if (!a || !b) throw new Error('Invalid calendar range')
  return Math.round((b.getTime() - a.getTime()) / 86_400_000)
}

export function parsePlanDateSpec(
  raw: string,
  todayKey: string
): { readonly day: string; readonly timeSpec: string; readonly explicitFuture: boolean } {
  const trimmed = raw.trim()
  const iso = /^(\d{4}-\d{2}-\d{2})(?:\s+(.*))?$/.exec(trimmed)
  if (iso && parseDayKey(iso[1]!)) {
    return { day: iso[1]!, timeSpec: (iso[2] ?? '').trim(), explicitFuture: iso[1]! !== todayKey }
  }
  const mmdd = /^(\d{1,2})-(\d{1,2})(?:\s+(.*))?$/.exec(trimmed)
  if (mmdd) {
    const year = Number(todayKey.slice(0, 4))
    const mm = String(Number(mmdd[1])).padStart(2, '0')
    const dd = String(Number(mmdd[2])).padStart(2, '0')
    let candidate = `${year}-${mm}-${dd}`
    if (parseDayKey(candidate)) {
      if (candidate < todayKey) candidate = `${year + 1}-${mm}-${dd}`
      return { day: candidate, timeSpec: (mmdd[3] ?? '').trim(), explicitFuture: candidate !== todayKey }
    }
  }
  const plusDays = /^(?:\+(\d+)d|(\d+)\s*天后)(?:\s+(.*))?$/i.exec(trimmed)
  if (plusDays) {
    const offset = Math.max(0, Math.min(365, Number(plusDays[1] ?? plusDays[2] ?? 0)))
    return {
      day: addDaysToKey(todayKey, offset),
      timeSpec: (plusDays[3] ?? '').trim(),
      explicitFuture: offset > 0
    }
  }
  if (/^(?:day\s+after\s+tomorrow|后天)(?=\s|\d|$)/i.test(trimmed)) {
    return {
      day: addDaysToKey(todayKey, 2),
      timeSpec: trimmed.replace(/^(?:day\s+after\s+tomorrow|后天)\s*/i, '').trim(),
      explicitFuture: true
    }
  }
  if (/^(?:tomorrow|明天)(?=\s|\d|$)/i.test(trimmed)) {
    return {
      day: addDaysToKey(todayKey, 1),
      timeSpec: trimmed.replace(/^(?:tomorrow|明天)\s*/i, '').trim(),
      explicitFuture: true
    }
  }
  if (/^(?:today|今天)(?=\s|\d|$)/i.test(trimmed)) {
    return {
      day: todayKey,
      timeSpec: trimmed.replace(/^(?:today|今天)\s*/i, '').trim(),
      explicitFuture: false
    }
  }
  return { day: todayKey, timeSpec: trimmed, explicitFuture: false }
}

export function normalizeCalendarDate(raw: string, fallbackDay: string): string {
  const trimmed = raw.trim()
  if (parseDayKey(trimmed)) return trimmed
  const mmdd = /^(\d{1,2})-(\d{1,2})$/.exec(trimmed)
  if (mmdd) {
    const date = `${String(Number(mmdd[1])).padStart(2, '0')}-${String(Number(mmdd[2])).padStart(2, '0')}`
    if (parseDayKey(`2000-${date}`)) return date
  }
  if (/^(?:-\d+d|\d+\s*天前)$/i.test(trimmed)) throw new Error('Invalid calendar date')
  if (/^(?:today|tomorrow|day\s+after\s+tomorrow|今天|明天|后天|\+\d+d|\d+\s*天后)$/i.test(trimmed))
    return parsePlanDateSpec(trimmed, fallbackDay).day
  throw new Error('Invalid calendar date')
}

export function entryMatchesDay(entry: WorldCalendarEntry, targetDay: string): boolean {
  if (entry.completed && entry.recurrence === 'none') return false
  const target = parseDayKey(targetDay)
  if (!target) return false
  const rawDate = entry.date.trim()
  if (rawDate.length === 10 && targetDay < rawDate) return false

  if (entry.recurrence === 'none') {
    return rawDate === targetDay
  }
  if (entry.recurrence === 'yearly') {
    const mmdd = rawDate.length === 5 ? rawDate : rawDate.slice(5, 10)
    return targetDay.slice(5, 10) === mmdd
  }
  if (entry.recurrence === 'monthly') {
    const dayNum = rawDate.length === 5 ? Number(rawDate.slice(3, 5)) : Number(rawDate.slice(8, 10))
    return target.getDate() === dayNum
  }
  if (entry.recurrence === 'weekly') {
    const anchor = parseDayKey(rawDate)
    if (!anchor) return false
    return anchor.getDay() === target.getDay() && targetDay >= rawDate
  }
  return false
}

export function builtinHolidayEntriesForWorld(worldId: string): WorldCalendarEntry[] {
  return BUILTIN_HOLIDAYS.map((h) => ({
    id: h.id,
    worldId,
    title: h.title,
    description: h.description,
    kind: 'holiday',
    date: h.mmdd,
    recurrence: 'yearly',
    tags: h.tags,
    source: 'builtin',
    createdAt: 0,
    updatedAt: 0
  }))
}

export function listOccurrencesInRange(input: {
  worldId: string
  entries: readonly WorldCalendarEntry[]
  schedules?: readonly WorldScheduleRecord[]
  todayKey: string
  fromDay: string
  toDay: string
  presetId?: string
  includeBuiltins?: boolean
}): CalendarOccurrence[] {
  const { worldId, entries, schedules = [], todayKey, fromDay, toDay, presetId, includeBuiltins = true } = input
  if (!parseDayKey(fromDay) || !parseDayKey(toDay) || fromDay > toDay) throw new Error('Invalid calendar range')
  const span = Math.min(90, diffDaysBetween(fromDay, toDay))
  const allEntries: WorldCalendarEntry[] = includeBuiltins
    ? [...builtinHolidayEntriesForWorld(worldId), ...entries]
    : [...entries]

  const out: CalendarOccurrence[] = []
  const seen = new Set<string>()

  for (let offset = 0; offset <= span; offset += 1) {
    const day = addDaysToKey(fromDay, offset)
    const daysAway = diffDaysBetween(todayKey, day)

    for (const entry of allEntries) {
      if (entry.worldId !== worldId) continue
      if (presetId && entry.presetId && entry.presetId !== presetId) continue
      if (!entryMatchesDay(entry, day)) continue
      const dedupeKey =
        entry.kind === 'plan'
          ? `plan:${entry.presetId}:${day}:${entry.time}:${entry.endTime}:${entry.title}`
          : `${entry.id}@${day}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      out.push({
        entryId: entry.id,
        title: entry.title,
        description: entry.description,
        kind: entry.kind,
        date: day,
        time: entry.time,
        endTime: entry.endTime,
        presetId: entry.presetId,
        source: entry.source,
        daysAway,
        recurring: entry.recurrence !== 'none'
      })
    }

    for (const rec of schedules) {
      if (rec.worldId !== worldId) continue
      if (presetId && rec.presetId !== presetId) continue
      for (const plan of rec.pending) {
        if (plan.day !== day) continue
        if (
          out.some(
            (occ) =>
              occ.kind === 'plan' &&
              occ.presetId === rec.presetId &&
              occ.date === plan.day &&
              occ.time === plan.start &&
              occ.endTime === plan.end &&
              occ.title === plan.activity
          )
        )
          continue
        const dedupeKey = `pending:${rec.presetId}:${plan.day}:${plan.start}:${plan.activity}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        out.push({
          entryId: dedupeKey,
          title: plan.activity,
          kind: 'plan',
          date: plan.day,
          time: plan.start,
          endTime: plan.end,
          presetId: rec.presetId,
          source: 'chat',
          daysAway,
          recurring: false
        })
      }
    }
  }

  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))
}

export async function listLiveScheduleJobs(ctx: Context, presetId?: string): Promise<CalendarScheduleJobSummary[]> {
  const schedule = ctx.get('chatluna:schedule')
  if (!schedule) return []
  const chat = ctx.get('chat')
  return schedule
    .list({ status: ['active', 'paused'] })
    .flatMap((job) => {
      const binding = job.target && chat?.binding(job.target.identity)
      const jobPreset = binding?.preset.preset
      if (presetId && jobPreset !== presetId) return []
      return [
        {
          id: job.id,
          label: (job.action.kind === 'wake' ? job.action.reason : job.action.prompt).slice(0, 80),
          kind: job.trigger.kind === 'cron' ? ('cron' as const) : ('once' as const),
          nextFireAt: job.next ?? (job.trigger.kind === 'at' ? job.trigger.at : undefined),
          target: job.conversationKey,
          presetId: jobPreset
        }
      ]
    })
    .sort((a, b) => (a.nextFireAt ?? Infinity) - (b.nextFireAt ?? Infinity))
}

export async function buildCalendarMonthView(input: {
  ctx: Context
  worldId: string
  month?: string
  now: number
  dayStartHour: number
  entries: readonly WorldCalendarEntry[]
  schedules: readonly WorldScheduleRecord[]
  events: readonly WorldEvent[]
  presetId?: string
  leadDays?: number
}): Promise<CalendarMonthView> {
  const { ctx, worldId, now, dayStartHour, entries, schedules, events, presetId, leadDays = 5 } = input
  const todayKey = logicalDayKey(now, dayStartHour)
  const monthKey = input.month ?? todayKey.slice(0, 7)
  if (!parseDayKey(`${monthKey}-01`)) throw new Error('Invalid calendar month')
  const year = Number(monthKey.slice(0, 4))
  const monthIdx = Number(monthKey.slice(5, 7)) - 1
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate()
  const fromDay = `${monthKey}-01`
  const toDay = `${monthKey}-${String(daysInMonth).padStart(2, '0')}`

  const monthOccurrences = listOccurrencesInRange({
    worldId,
    entries,
    schedules,
    todayKey,
    fromDay,
    toDay,
    presetId
  })
  const upcoming = listOccurrencesInRange({
    worldId,
    entries,
    schedules,
    todayKey,
    fromDay: todayKey,
    toDay: addDaysToKey(todayKey, Math.max(1, Math.min(30, leadDays))),
    presetId
  })
  const scheduledJobs = await listLiveScheduleJobs(ctx, presetId)

  const days: CalendarDayOverview[] = []
  for (let d = 1; d <= daysInMonth; d += 1) {
    const day = `${monthKey}-${String(d).padStart(2, '0')}`
    const dt = new Date(year, monthIdx, d, 12, 0, 0, 0)
    const weekday = dt.getDay()
    const dayEvents = events.filter(
      (e) => e.day === day && (!presetId || e.presetId === presetId || e.partnerPresetId === presetId)
    )
    const daySchedules = schedules.filter((s) => s.day === day && (!presetId || s.presetId === presetId))
    const dayJobs = scheduledJobs.filter((j) => j.nextFireAt && logicalDayKey(j.nextFireAt, dayStartHour) === day)
    days.push({
      day,
      weekday,
      isWeekend: weekday === 0 || weekday === 6,
      isToday: day === todayKey,
      occasions: monthOccurrences.filter((o) => o.date === day),
      scheduleCount: daySchedules.reduce((acc, s) => acc + s.blocks.length, 0),
      diaryCount: dayEvents.filter((e) => e.kind === 'diary').length,
      eventCount: dayEvents.length,
      scheduledJobs: dayJobs
    })
  }

  return {
    month: monthKey,
    days,
    upcoming,
    scheduledJobs
  }
}

export function formatCalendarPromptContext(
  occasions: readonly CalendarOccurrence[],
  scheduledJobs: readonly CalendarScheduleJobSummary[] = []
): string {
  const lines: string[] = []
  for (const occ of occasions.slice(0, 6)) {
    const when =
      occ.daysAway === 0
        ? '今天'
        : occ.daysAway === 1
          ? '明天'
          : occ.daysAway === 2
            ? '后天'
            : `${occ.daysAway}天后 (${occ.date})`
    const time = occ.time ? ` ${occ.time}${occ.endTime ? `-${occ.endTime}` : ''}` : ''
    const desc = occ.description ? `（${occ.description}）` : ''
    lines.push(`- ${when}${time} [${occ.kind}] ${occ.title}${desc}`)
  }
  for (const job of scheduledJobs.slice(0, 3)) {
    const at = job.nextFireAt
      ? new Date(job.nextFireAt).toLocaleString('zh-CN', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        })
      : ''
    lines.push(`- 定时任务${at ? ` ${at}` : ''}：${job.label}`)
  }
  return lines.join('\n')
}

export function isValidCalendarKind(value: unknown): value is CalendarEntryKind {
  return (
    value === 'holiday' ||
    value === 'birthday' ||
    value === 'anniversary' ||
    value === 'plan' ||
    value === 'reminder' ||
    value === 'milestone'
  )
}

export function isValidRecurrence(value: unknown): value is CalendarRecurrence {
  return value === 'none' || value === 'yearly' || value === 'monthly' || value === 'weekly'
}
