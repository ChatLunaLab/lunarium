import * as React from 'react'
import { Badge, cn, useNow } from '@chatluna/ui-kit'
import { useTranslate } from '@chatluna/ui-client/client'
import type { WorldObject, WorldRoom } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'
import { ObjectIcon, WeatherIcon } from './icons'

export interface RoomViewProps {
  readonly state: CharacterWorldWebuiState
  readonly selectedObjectId?: string
  readonly selectedRoomId?: string
  readonly onSelectObject: (obj: WorldObject) => void
  readonly onSelectRoom: (room: WorldRoom) => void
  readonly onSelectResident: (presetId: string) => void
}

/**
 * Tactile Minimalist Architectural 2D Floorplan (Japanese madori × Apple Home):
 * crisp vector walls, quarter-circle door arcs, double-line window mullions,
 * whisper-subtle circadian wash, and clean interactive spatial nodes.
 */
export function RoomView({
  state,
  selectedObjectId,
  selectedRoomId,
  onSelectObject,
  onSelectRoom,
  onSelectResident
}: RoomViewProps) {
  const t = useTranslate('character-world')
  const { snapshot } = state
  const world = snapshot.world!
  const now = useNow(true)
  const clock = new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  const circadianOverlay: Record<typeof snapshot.timeOfDay, string> = {
    morning: 'bg-foreground/[0.01]',
    afternoon: 'bg-transparent',
    evening: 'bg-status-warning/[0.04]',
    night: 'bg-foreground/[0.06] dark:bg-black/25'
  }

  const outingResidents = snapshot.residents.filter((r) => r.activityKind === 'outing')

  return (
    <div className="space-y-4">
      {/* Architectural Drafting Stage */}
      <div className="relative overflow-hidden rounded-(--card-radius) border bg-card">
        {/* Top quiet architectural status strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">{world.name}</span>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground">
              {snapshot.rooms.length} 房间 · {snapshot.residents.length} 居民
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono tabular-nums text-muted-foreground">
            <WeatherIcon weather={world.weather} />
            <span>{t(`weather.${world.weather}`)}</span>
            <span>·</span>
            <span>{clock}</span>
          </div>
        </div>

        {/* Madori Architectural Floorplan Grid */}
        <div className="relative p-4">
          <div
            className={cn(
              'pointer-events-none absolute inset-0 transition-colors duration-500',
              circadianOverlay[snapshot.timeOfDay]
            )}
          />

          <div
            className="relative grid gap-3 sm:grid-cols-2"
            style={{
              backgroundImage:
                'radial-gradient(circle at 1px 1px, color-mix(in oklab, var(--foreground) 7%, transparent) 1px, transparent 0)',
              backgroundSize: '20px 20px'
            }}
          >
            {snapshot.rooms.map((room) => {
              const roomObjects = snapshot.objects.filter((o) => o.roomId === room.id)
              const residentsHere = snapshot.residents.filter(
                (r) => r.currentRoomId === room.id && r.activityKind !== 'outing'
              )
              const isSelected = selectedRoomId === room.id
              const occupiedAtNight = snapshot.timeOfDay === 'night' && residentsHere.length > 0

              return (
                <div
                  key={room.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectRoom(room)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onSelectRoom(room)
                    }
                  }}
                  className={cn(
                    'group relative h-60 cursor-pointer overflow-hidden rounded-lg border-[1.5px] bg-background/95 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isSelected ? 'border-primary/70 bg-accent/20' : 'border-foreground/20 hover:border-foreground/35'
                  )}
                >
                  {/* Vector Architectural Blueprint Overlay (window mullions + quarter-circle door arc) */}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 200 120"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 size-full text-foreground/20"
                  >
                    {/* Bottom wall double-line window mullion */}
                    <line x1="72" y1="118.5" x2="128" y2="118.5" stroke="currentColor" strokeWidth="2" />
                    <line x1="72" y1="115.5" x2="128" y2="115.5" stroke="currentColor" strokeWidth="0.8" />
                    {/* Left wall quarter-circle door swing arc */}
                    <path
                      d="M 1 56 L 15 56 A 14 14 0 0 1 1 70"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="0.9"
                      strokeDasharray="2.5 2"
                    />
                    {/* Subtle drafting crosshairs */}
                    <line x1="0" y1="60" x2="200" y2="60" stroke="currentColor" strokeWidth="0.3" strokeOpacity="0.3" />
                    <line x1="100" y1="0" x2="100" y2="120" stroke="currentColor" strokeWidth="0.3" strokeOpacity="0.3" />
                  </svg>

                  {/* Soft warm lamp wash only when room is occupied at night */}
                  {occupiedAtNight && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,color-mix(in_oklab,var(--status-warning)_12%,transparent),transparent_70%)]"
                    />
                  )}

                  {/* Corner Architectural Micro-Label */}
                  <div className="pointer-events-none absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-medium tracking-wide text-muted-foreground">
                      {room.name}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground/75">
                      {room.ownerPresetId ?? 'COMMON'}
                    </span>
                  </div>

                  {/* Clickable Smart Objects */}
                  {roomObjects.map((obj) => {
                    const active = selectedObjectId === obj.id
                    return (
                      <button
                        key={obj.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onSelectObject(obj)
                        }}
                        style={{
                          left: `${Math.max(14, Math.min(86, obj.pos.x))}%`,
                          top: `${Math.max(24, Math.min(78, obj.pos.y))}%`
                        }}
                        title={`${obj.name} — ${obj.description}`}
                        className={cn(
                          'absolute -translate-x-1/2 -translate-y-1/2 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors',
                          active
                            ? 'z-20 border-primary bg-primary text-primary-foreground'
                            : 'z-10 border-border bg-card/95 text-foreground hover:border-foreground/30 hover:bg-muted/60'
                        )}
                      >
                        <ObjectIcon name={obj.icon} className="size-3.5" />
                        <span className="max-w-20 truncate">{obj.name}</span>
                        {obj.badgeCount > 0 && (
                          <span
                            className={cn(
                              'size-1.5 rounded-full',
                              active ? 'bg-primary-foreground' : 'bg-status-info'
                            )}
                          />
                        )}
                      </button>
                    )
                  })}

                  {/* Residents Present in Room */}
                  {residentsHere.length > 0 && (
                    <div className="absolute right-2.5 bottom-2.5 left-2.5 flex flex-wrap gap-1.5">
                      {residentsHere.map((res) => (
                        <button
                          key={res.presetId}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            onSelectResident(res.presetId)
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full border bg-card/95 py-0.5 pr-2.5 pl-1 text-xs transition-colors hover:bg-muted"
                        >
                          <span className="flex size-5 items-center justify-center rounded-full bg-primary/15 text-[11px] font-medium text-primary">
                            {res.displayName.slice(0, 1)}
                          </span>
                          <span className="font-medium text-foreground">{res.displayName}</span>
                          <span className="max-w-28 truncate text-muted-foreground">{res.activity}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* Exterior Porch Strip for Residents Currently Out */}
          {outingResidents.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs">
              <span className="font-medium text-muted-foreground">外出中</span>
              {outingResidents.map((res) => (
                <button
                  key={res.presetId}
                  type="button"
                  onClick={() => onSelectResident(res.presetId)}
                  className="inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-0.5 text-xs hover:bg-muted"
                >
                  <span className="size-1.5 rounded-full bg-status-info" />
                  <span className="font-medium">{res.displayName}</span>
                  <span className="text-muted-foreground">{res.activity}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Co-Living Relations Summary Strip (only when >= 2 residents) */}
      {snapshot.relations.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3.5 py-2.5 text-xs">
          <span className="font-medium text-muted-foreground">邻里关系</span>
          {snapshot.relations.map((rel) => {
            const a = snapshot.residents.find((r) => r.presetId === rel.presetA)
            const b = snapshot.residents.find((r) => r.presetId === rel.presetB)
            return (
              <Badge key={rel.id} variant="outline" className="gap-1.5 font-normal">
                <span>
                  {a?.displayName ?? rel.presetA} · {b?.displayName ?? rel.presetB}
                </span>
                <span className="text-muted-foreground">{rel.label}</span>
              </Badge>
            )
          })}
        </div>
      )}
    </div>
  )
}
