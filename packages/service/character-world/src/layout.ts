import type { WallSide, WorldObjectPos } from './types'

export const ROOM_GRID = { cols: 8, rows: 6 } as const

/** `near:<specKey>` keeps an item next to another item of that spec. */
export type LayoutZone = 'wall' | 'corner' | 'center' | `near:${string}`

export type LayoutHint =
  | { readonly mount: 'wall'; readonly side: WallSide; readonly w: number }
  | { readonly mount: 'floor'; readonly w: number; readonly d: number; readonly zone?: LayoutZone }

export type LayoutItem = { readonly id: string; readonly key: string } & LayoutHint

interface Rect {
  readonly c: number
  readonly r: number
  readonly w: number
  readonly d: number
}

const { cols: COLS, rows: ROWS } = ROOM_GRID

/**
 * Deterministically arranges one room on a {@link ROOM_GRID}: wall items take wall segments (door first), floor items
 * keep the doorway clear and leave every item a free cell reachable from the door. Items that cannot fit strictly are
 * placed with relaxed rules instead of being dropped.
 */
export function layoutRoom(seed: string, items: readonly LayoutItem[]): Map<string, WorldObjectPos> {
  const random = mulberry32(hashSeed(seed))
  const out = new Map<string, WorldObjectPos>()

  const entry = placeWallItems(items, random, out) ?? { c: 0, r: Math.floor(ROWS / 2) }
  const placed: { item: LayoutItem; rect: Rect }[] = []

  const floorItems = items
    .filter((item): item is LayoutItem & { mount: 'floor' } => item.mount === 'floor')
    .sort((a, b) => Number(isNear(a)) - Number(isNear(b)) || b.w * b.d - a.w * a.d)

  for (const item of floorItems) {
    const rect = chooseRect(item, entry, placed, random)
    placed.push({ item, rect })
    out.set(item.id, {
      x: round(((rect.c + rect.w / 2) / COLS) * 100),
      y: round(((rect.r + rect.d / 2) / ROWS) * 100),
      w: rect.w,
      d: rect.d
    })
  }
  return out
}

function placeWallItems(items: readonly LayoutItem[], random: () => number, out: Map<string, WorldObjectPos>) {
  const used: Record<WallSide, boolean[]> = { north: Array(COLS).fill(false), west: Array(ROWS).fill(false) }
  const wallItems = items
    .filter((item): item is LayoutItem & { mount: 'wall' } => item.mount === 'wall')
    .sort((a, b) => Number(b.key === 'door') - Number(a.key === 'door') || b.w - a.w)
  let entry: { c: number; r: number } | undefined

  for (const item of wallItems) {
    const sides: WallSide[] = item.side === 'north' ? ['north', 'west'] : ['west', 'north']
    const slot = sides.flatMap((side) => wallSlots(side, item, used[side], random)).at(0)
    const side = slot?.side ?? item.side
    const start = slot?.start ?? 0
    used[side].fill(true, start, start + item.w)
    if (item.key === 'door') entry = side === 'north' ? { c: start, r: 0 } : { c: 0, r: start }
    const along = round(((start + item.w / 2) / (side === 'north' ? COLS : ROWS)) * 100)
    out.set(
      item.id,
      side === 'north'
        ? { x: along, y: 0, w: item.w, d: 0, wall: side }
        : { x: 0, y: along, w: item.w, d: 0, wall: side }
    )
  }
  return entry
}

function wallSlots(
  side: WallSide,
  item: LayoutItem & { mount: 'wall' },
  used: readonly boolean[],
  random: () => number
) {
  const starts = Array.from({ length: used.length - item.w + 1 }, (_, start) => start)
    // corner slot 0 is shared by both walls; the doorway keeps it free
    .filter((start) => start > 0 && used.slice(start, start + item.w).every((taken) => !taken))
  const middle = Math.floor((used.length - item.w) / 2)
  const ordered =
    item.key === 'door' ? starts.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle)) : shuffle(starts, random)
  return ordered.map((start) => ({ side, start }))
}

function chooseRect(
  item: LayoutItem & { mount: 'floor' },
  entry: { c: number; r: number },
  placed: readonly { item: LayoutItem; rect: Rect }[],
  random: () => number
): Rect {
  const candidates = floorCandidates(item)
    .map((rect) => ({ rect, score: zoneScore(item, rect, placed) + random() * 0.5 }))
    .sort((a, b) => b.score - a.score)
    .map((candidate) => candidate.rect)
  const blocked = occupancy(placed.map((entry) => entry.rect))
  blocked[entry.r * COLS + entry.c] = true

  const free = candidates.filter((rect) => cellsOf(rect).every((cell) => !blocked[cell]))
  const reachable = free.find((rect) => allReachable(entry, [...placed.map((p) => p.rect), rect]))
  if (reachable) return reachable
  if (free[0]) return free[0]
  return candidates.reduce((best, rect) => (overlap(rect, blocked) < overlap(best, blocked) ? rect : best))
}

function floorCandidates(item: { w: number; d: number }): Rect[] {
  const shapes =
    item.w === item.d
      ? [[item.w, item.d]]
      : [
          [item.w, item.d],
          [item.d, item.w]
        ]
  return shapes.flatMap(([w, d]) =>
    Array.from({ length: Math.max(0, ROWS - d! + 1) }, (_, r) =>
      Array.from({ length: Math.max(0, COLS - w! + 1) }, (_, c) => ({ c, r, w: w!, d: d! }))
    ).flat()
  )
}

function zoneScore(
  item: LayoutItem & { mount: 'floor' },
  rect: Rect,
  placed: readonly { item: LayoutItem; rect: Rect }[]
) {
  const walls = Number(rect.r === 0) + Number(rect.c === 0) + Number(rect.c + rect.w === COLS)
  if (item.zone === 'wall') return walls > 0 ? 3 : 0
  if (item.zone === 'corner') return walls >= 2 ? 4 : walls
  if (item.zone === 'center') {
    return -Math.abs(rect.c + rect.w / 2 - COLS / 2) - Math.abs(rect.r + rect.d / 2 - ROWS / 2)
  }
  if (!item.zone) return 0
  const key = item.zone.slice('near:'.length)
  const target = placed.find((entry) => entry.item.key === key)
  return target ? -gap(rect, target.rect) * 2 : 0
}

function allReachable(entry: { c: number; r: number }, rects: readonly Rect[]) {
  const blocked = occupancy(rects)
  const seen = new Set([entry.r * COLS + entry.c])
  const queue = [entry.r * COLS + entry.c]
  for (let cell = queue.shift(); cell !== undefined; cell = queue.shift()) {
    for (const next of neighbors(cell)) {
      if (blocked[next] || seen.has(next)) continue
      seen.add(next)
      queue.push(next)
    }
  }
  return rects.every((rect) => cellsOf(rect).some((cell) => neighbors(cell).some((next) => seen.has(next))))
}

function neighbors(cell: number) {
  const c = cell % COLS
  const r = Math.floor(cell / COLS)
  return [
    c > 0 ? cell - 1 : -1,
    c < COLS - 1 ? cell + 1 : -1,
    r > 0 ? cell - COLS : -1,
    r < ROWS - 1 ? cell + COLS : -1
  ].filter((next) => next >= 0)
}

function occupancy(rects: readonly Rect[]) {
  const blocked: boolean[] = Array(COLS * ROWS).fill(false)
  for (const cell of rects.flatMap(cellsOf)) blocked[cell] = true
  return blocked
}

function cellsOf(rect: Rect) {
  return Array.from({ length: rect.d }, (_, dr) =>
    Array.from({ length: rect.w }, (_, dc) => (rect.r + dr) * COLS + rect.c + dc)
  ).flat()
}

function overlap(rect: Rect, blocked: readonly boolean[]) {
  return cellsOf(rect).filter((cell) => blocked[cell]).length
}

function gap(a: Rect, b: Rect) {
  const dx = Math.max(0, b.c - (a.c + a.w), a.c - (b.c + b.w))
  const dy = Math.max(0, b.r - (a.r + a.d), a.r - (b.r + b.d))
  return dx + dy
}

function isNear(item: LayoutItem & { mount: 'floor' }) {
  return item.zone?.startsWith('near:') ?? false
}

function shuffle<T>(values: T[], random: () => number) {
  for (let i = values.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1))
    ;[values[i], values[j]] = [values[j]!, values[i]!]
  }
  return values
}

function round(value: number) {
  return Math.round(value * 100) / 100
}

function hashSeed(seed: string) {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function mulberry32(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
