import * as React from 'react'
import { cn } from '@chatluna/ui-kit'
import type { Translate } from '@chatluna/ui-client/client'
import { IconMoped } from '@tabler/icons-react'
import type { WorldCharacter, WorldObject, WorldRoom } from 'chatluna-plugin-character-world'
import { ObjectIcon } from './icons'

/** Mirrors `ROOM_GRID` in the service; positions arrive as percent of this grid. */
const COLS = 8
const ROWS = 6
const TILE = 16
const WALL = 44

type Point = readonly [c: number, r: number, z?: number]

const FLOOR_LOOKS: Partial<Record<WorldRoom['kind'], string>> = {
  bedroom: '#d8c09c',
  kitchen: '#e2ddd3',
  yard: '#b7cf98',
  common: '#d4c3a8'
}

const FLOOR_LOOKS_DEFAULT = '#d6cbb8'

const BOX_LOOKS: Record<string, { readonly h: number; readonly color: string }> = {
  bed: { h: 7, color: '#aebbdc' },
  computer: { h: 13, color: '#a7876a' },
  phone: { h: 2, color: '#5b6573' },
  diary: { h: 3, color: '#d98f8f' },
  bookshelf: { h: 28, color: '#9c7356' },
  easel: { h: 20, color: '#d9b26f' },
  album: { h: 20, color: '#d9b26f' },
  microphone: { h: 9, color: '#7d8796' },
  sofa: { h: 9, color: '#c99a86' },
  kitchen_counter: { h: 13, color: '#e9e2d4' }
}

const BOX_LOOKS_DEFAULT = { h: 9, color: '#b6a58f' }

interface WallLook {
  readonly z: readonly [number, number]
  readonly color: string
}

const WALL_LOOKS: Record<string, WallLook> = {
  door: { z: [0, 32], color: '#a47c5b' },
  window: { z: [14, 34], color: '#bcdcf2' },
  calendar: { z: [18, 30], color: '#f4efe4' }
}

const WALL_LOOKS_DEFAULT: WallLook = { z: [12, 30], color: '#cbbfae' }

export interface IsoRoomProps {
  readonly room: WorldRoom
  readonly objects: readonly WorldObject[]
  readonly residents: readonly WorldCharacter[]
  readonly isNight: boolean
  readonly selectedObjectId?: string
  readonly onSelectObject: (obj: WorldObject) => void
  readonly onSelectResident: (presetId: string) => void
  readonly t: Translate
}

export function IsoRoom({
  room,
  objects,
  residents,
  isNight,
  selectedObjectId,
  onSelectObject,
  onSelectResident,
  t
}: IsoRoomProps) {
  const glowId = React.useId()
  const floorItems = objects
    .filter((obj) => !obj.pos.wall)
    .map((obj) => ({ obj, box: footprint(obj) }))
    .sort((a, b) => a.box.c + a.box.r + (a.box.w + a.box.d) / 2 - (b.box.c + b.box.r + (b.box.w + b.box.d) / 2))
  const awake = residents.some((r) => r.sleep?.state !== 'asleep' && r.activityKind !== 'sleep')
  const grid = [
    ...Array.from({ length: COLS - 1 }, (_, i) => `M${iso([i + 1, 0])}L${iso([i + 1, ROWS])}`),
    ...Array.from({ length: ROWS - 1 }, (_, i) => `M${iso([0, i + 1])}L${iso([COLS, i + 1])}`)
  ].join('')

  return (
    <svg
      viewBox={`${-ROWS * TILE - 4} ${-WALL - 8} ${(COLS + ROWS) * TILE + 8} ${WALL + ((COLS + ROWS) * TILE) / 2 + 14}`}
      className="h-auto w-full select-none"
    >
      <polygon points={poly([0, 0], [0, ROWS], [0, ROWS, WALL], [0, 0, WALL])} className="fill-muted stroke-border" />
      <polygon points={poly([0, 0], [COLS, 0], [COLS, 0, WALL], [0, 0, WALL])} className="fill-card stroke-border" />
      <polygon
        points={poly([0, 0], [COLS, 0], [COLS, ROWS], [0, ROWS])}
        fill={FLOOR_LOOKS[room.kind] ?? FLOOR_LOOKS_DEFAULT}
        fillOpacity={0.7}
        className="stroke-foreground/20"
      />
      <path d={grid} className="stroke-foreground/[0.07]" strokeWidth={0.5} />

      {objects
        .filter((obj) => obj.pos.wall)
        .map((obj) => (
          <WallItem
            key={obj.id}
            obj={obj}
            isNight={isNight}
            active={selectedObjectId === obj.id}
            onSelect={onSelectObject}
            t={t}
          />
        ))}
      {floorItems.map(({ obj, box }) => (
        <FloorItem key={obj.id} obj={obj} box={box} active={selectedObjectId === obj.id} onSelect={onSelectObject} />
      ))}
      {residents.map((resident, index) => (
        <Resident
          key={resident.presetId}
          resident={resident}
          at={residentAnchor(resident, objects, index)}
          onSelect={onSelectResident}
          t={t}
        />
      ))}

      {isNight && (
        <rect
          x={-ROWS * TILE - 4}
          y={-WALL - 8}
          width={(COLS + ROWS) * TILE + 8}
          height={WALL + ((COLS + ROWS) * TILE) / 2 + 14}
          className="pointer-events-none fill-black/20"
        />
      )}
      {isNight && awake && (
        <>
          <defs>
            <radialGradient id={glowId}>
              <stop offset="0%" style={{ stopColor: 'var(--status-warning)', stopOpacity: 0.35 }} />
              <stop offset="100%" style={{ stopColor: 'var(--status-warning)', stopOpacity: 0 }} />
            </radialGradient>
          </defs>
          <ellipse
            cx={isoXY([COLS / 2, ROWS / 2])[0]}
            cy={isoXY([COLS / 2, ROWS / 2])[1] - 10}
            rx={90}
            ry={55}
            fill={`url(#${glowId})`}
            className="pointer-events-none"
          />
        </>
      )}
    </svg>
  )
}

function FloorItem({
  obj,
  box,
  active,
  onSelect
}: {
  readonly obj: WorldObject
  readonly box: Box
  readonly active: boolean
  readonly onSelect: (obj: WorldObject) => void
}) {
  const look = BOX_LOOKS[obj.specKey ?? obj.pluginKind] ?? BOX_LOOKS_DEFAULT
  const { c, r, w, d } = box
  const h = look.h
  const [x, y] = isoXY([c + w / 2, r + d / 2, h])
  const edge = cn(active ? 'stroke-primary' : 'stroke-foreground/30')

  return (
    <g {...activate(() => onSelect(obj))} aria-label={obj.name} className={objectClass(obj)}>
      <title>{`${obj.name} — ${obj.description}`}</title>
      <polygon
        points={poly([c, r + d], [c + w, r + d], [c + w, r + d, h], [c, r + d, h])}
        style={{ fill: `color-mix(in oklab, ${look.color} 82%, black)` }}
        className={edge}
        strokeWidth={0.5}
      />
      <polygon
        points={poly([c + w, r], [c + w, r + d], [c + w, r + d, h], [c + w, r, h])}
        style={{ fill: `color-mix(in oklab, ${look.color} 68%, black)` }}
        className={edge}
        strokeWidth={0.5}
      />
      <polygon
        points={poly([c, r, h], [c + w, r, h], [c + w, r + d, h], [c, r + d, h])}
        fill={look.color}
        className={edge}
        strokeWidth={active ? 1.4 : 0.5}
      />
      <ItemIcon obj={obj} x={x} y={y - 3} />
    </g>
  )
}

function WallItem({
  obj,
  isNight,
  active,
  onSelect,
  t
}: {
  readonly obj: WorldObject
  readonly isNight: boolean
  readonly active: boolean
  readonly onSelect: (obj: WorldObject) => void
  readonly t: Translate
}) {
  const key = obj.specKey ?? obj.pluginKind
  const look = WALL_LOOKS[key] ?? WALL_LOOKS_DEFAULT
  const [z0, z1] = look.z
  const w = obj.pos.w ?? 1
  const north = obj.pos.wall === 'north'
  const along = north ? (obj.pos.x / 100) * COLS : (obj.pos.y / 100) * ROWS
  const [a, b] = [along - w / 2 + 0.15, along + w / 2 - 0.15]
  const at = (s: number, z: number): Point => (north ? [s, 0, z] : [0, s, z])
  const [x, y] = isoXY(at(along, (z0 + z1) / 2))
  const fill = key === 'window' && isNight ? '#2d3d61' : look.color

  return (
    <g {...activate(() => onSelect(obj))} aria-label={obj.name} className={objectClass(obj)}>
      <title>{`${obj.name} — ${obj.description}`}</title>
      <polygon
        points={poly(at(a, z0), at(b, z0), at(b, z1), at(a, z1))}
        fill={fill}
        className={active ? 'stroke-primary' : 'stroke-foreground/35'}
        strokeWidth={active ? 1.4 : 0.6}
      />
      <ItemIcon obj={obj} x={x} y={y + 5} />
      {obj.state['deliveryWaiting'] === true && (
        <svg x={x - 6} y={y - 22} width={12} height={12} className="text-status-warning">
          <IconMoped className="size-full" title={t('room.deliveryAtDoor')} />
        </svg>
      )}
    </g>
  )
}

function ItemIcon({ obj, x, y }: { readonly obj: WorldObject; readonly x: number; readonly y: number }) {
  return (
    <>
      <svg x={x - 4.5} y={y - 9} width={9} height={9} className="pointer-events-none text-foreground/75">
        <ObjectIcon name={obj.icon} className="size-full" />
      </svg>
      {obj.badgeCount > 0 && <circle cx={x + 5} cy={y - 9} r={1.8} className="fill-status-info" />}
    </>
  )
}

function Resident({
  resident,
  at,
  onSelect,
  t
}: {
  readonly resident: WorldCharacter
  readonly at: readonly [number, number]
  readonly onSelect: (presetId: string) => void
  readonly t: Translate
}) {
  const [x, y] = at
  const asleep = resident.sleep?.state === 'asleep'

  return (
    <g
      {...activate(() => onSelect(resident.presetId))}
      aria-label={`${resident.displayName} · ${residentStatus(t, resident)}`}
      className="cursor-pointer outline-none focus-visible:opacity-75"
    >
      <title>{`${resident.displayName} · ${residentStatus(t, resident)}`}</title>
      <ellipse cx={x} cy={y} rx={5} ry={2.4} className="fill-black/20" />
      <circle cx={x} cy={y - 7} r={5.5} fill={resident.avatarColor} className="stroke-background" strokeWidth={1} />
      <text x={x} y={y - 5} textAnchor="middle" fontSize={6.5} fontWeight={600} fill="white">
        {resident.displayName.slice(0, 1)}
      </text>
      {asleep && (
        <text x={x + 6} y={y - 13} fontSize={6} fontStyle="italic" className="fill-muted-foreground">
          z z
        </text>
      )}
    </g>
  )
}

export function residentStatus(t: Translate, resident: WorldCharacter) {
  if (resident.sleep?.state === 'asleep') return t('timeline.asleep')
  if (resident.sleep?.state === 'groggy') return t('timeline.groggy', { level: resident.sleep.grumpiness ?? 0 })
  return resident.activity
}

interface Box {
  readonly c: number
  readonly r: number
  readonly w: number
  readonly d: number
}

function footprint(obj: WorldObject): Box {
  const w = obj.pos.w ?? 1
  const d = obj.pos.d ?? 1
  return { c: (obj.pos.x / 100) * COLS - w / 2, r: (obj.pos.y / 100) * ROWS - d / 2, w, d }
}

function residentAnchor(resident: WorldCharacter, objects: readonly WorldObject[], index: number): [number, number] {
  const [x, y] = isoXY(residentSpot(objects.find((o) => o.id === resident.currentObjectId)))
  return [x + index * 7, y]
}

function residentSpot(obj: WorldObject | undefined): Point {
  if (!obj) return [COLS / 2, ROWS / 2 + 1]
  if (obj.pos.wall === 'north') return [(obj.pos.x / 100) * COLS, 0.7]
  if (obj.pos.wall === 'west') return [0.7, (obj.pos.y / 100) * ROWS]
  const box = footprint(obj)
  const h = (BOX_LOOKS[obj.specKey ?? obj.pluginKind] ?? BOX_LOOKS_DEFAULT).h
  return [box.c + box.w / 2, box.r + box.d / 2, Math.min(h, 12)]
}

function objectClass(obj: WorldObject) {
  return cn('cursor-pointer outline-none focus-visible:opacity-75', obj.binding?.mode === 'disabled' && 'opacity-45')
}

function activate(run: () => void) {
  return {
    role: 'button',
    tabIndex: 0,
    onClick: (event: React.MouseEvent) => {
      event.stopPropagation()
      run()
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.stopPropagation()
      run()
    }
  }
}

function isoXY([c, r, z = 0]: Point): [number, number] {
  return [(c - r) * TILE, ((c + r) * TILE) / 2 - z]
}

function iso(point: Point) {
  return isoXY(point).join(',')
}

function poly(...points: Point[]) {
  return points.map(iso).join(' ')
}
