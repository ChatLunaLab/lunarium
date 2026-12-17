import * as React from 'react'
import { Badge, cn, useNow } from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast } from '@chatluna/ui-client/client'
import { IconMoon, IconMoped, IconRefresh, IconZzz } from '@tabler/icons-react'
import type { WeatherKind, WorldObject, WorldRoom } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'
import { ObjectIcon, WeatherIcon } from './icons'

function weatherLabelFor(weather: WeatherKind, hour: number): string {
  const isNight = hour >= 20 || hour < 6
  if (isNight) {
    if (weather === 'sunny' || weather === 'starry') return '晴朗夜空'
    if (weather === 'cloudy') return '多云夜色'
    if (weather === 'rainy') return '细雨夜色'
    return '微凉晚风'
  }
  if (weather === 'sunny') return hour < 10 ? '晨光微暖' : hour >= 17 ? '柔和落日' : '晴朗微暖'
  if (weather === 'starry') return '晴朗清爽'
  if (weather === 'cloudy') return '多云柔和'
  if (weather === 'rainy') return '细雨淅沥'
  return '微风轻拂'
}

export interface RoomViewProps {
  readonly state: CharacterWorldWebuiState
  readonly selectedObjectId?: string
  readonly selectedRoomId?: string
  readonly onSelectObject: (obj: WorldObject) => void
  readonly onSelectRoom: (room: WorldRoom) => void
  readonly onSelectResident: (presetId: string) => void
}

const MODE_BADGE: Record<string, string> = {
  device: '设备',
  tool: '工具',
  simulator: '模拟',
  disabled: '停用'
}

/**
 * Architectural 2D Floorplan (Japanese madori × Apple Home):
 * distinct room textures, true circadian lighting (dim moonlit when sleeping, warm lamp only when awake),
 * structured non-overlapping furniture tiles with active-resident anchoring and delivery indicators.
 */
export function RoomView({
  state,
  selectedObjectId,
  selectedRoomId,
  onSelectObject,
  onSelectRoom,
  onSelectResident
}: RoomViewProps) {
  const { snapshot } = state
  const world = snapshot.world!
  const now = useNow(true)
  const nowDate = new Date(now)
  const hour = nowDate.getHours()
  const isNight = hour >= 20 || hour < 6
  const clock = nowDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const weatherText = world.weatherDetail || weatherLabelFor(world.weather, hour)
  const [refreshingWeather, setRefreshingWeather] = React.useState(false)

  const handleRefreshWeather = async () => {
    setRefreshingWeather(true)
    try {
      const res = await callAction('character-world.weather.refresh', {})
      if (res.ok) toast.success(res.message)
      else toast.info(res.message)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setRefreshingWeather(false)
    }
  }

  const circadianOverlay: Record<typeof snapshot.timeOfDay, string> = {
    morning: 'bg-foreground/[0.01]',
    afternoon: 'bg-transparent',
    evening: 'bg-status-warning/[0.035]',
    night: 'bg-foreground/[0.07] dark:bg-black/30'
  }

  const outingResidents = snapshot.residents.filter((r) => r.activityKind === 'outing')
  const anyDeliveryArrived = snapshot.residents.some((r) => r.activeDelivery?.status === 'arrived')

  return (
    <div className="space-y-4">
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
            <WeatherIcon weather={world.weather} isNight={isNight} />
            <span>{weatherText}</span>
            {world.settings.weatherLocation && world.settings.weatherSource !== 'virtual' && (
              <button
                type="button"
                disabled={refreshingWeather}
                onClick={() => void handleRefreshWeather()}
                title={`刷新「${world.settings.weatherLocation}」实况天气`}
                className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
              >
                <IconRefresh className={cn('size-3', refreshingWeather && 'animate-spin')} />
              </button>
            )}
            <span>·</span>
            <span>{clock}</span>
          </div>
        </div>

        {/* Floorplan Stage */}
        <div className="relative p-4">
          <div
            className={cn(
              'pointer-events-none absolute inset-0 transition-colors duration-500',
              circadianOverlay[snapshot.timeOfDay]
            )}
          />

          <div className="relative grid gap-3.5 sm:grid-cols-2">
            {snapshot.rooms.map((room) => {
              const roomObjects = snapshot.objects.filter((o) => o.roomId === room.id)
              const residentsHere = snapshot.residents.filter(
                (r) => r.currentRoomId === room.id && r.activityKind !== 'outing'
              )
              const awakeHere = residentsHere.filter(
                (r) => r.sleep?.state !== 'asleep' && r.activityKind !== 'sleep'
              )
              const allSleepingHere = residentsHere.length > 0 && awakeHere.length === 0
              const isSelected = selectedRoomId === room.id
              const warmLampAtNight = isNight && awakeHere.length > 0
              const moonlitSleepRoom = isNight && allSleepingHere

              const floorStyle: React.CSSProperties =
                room.kind === 'kitchen'
                  ? {
                      backgroundImage:
                        'linear-gradient(to right, color-mix(in oklab, var(--foreground) 4%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in oklab, var(--foreground) 4%, transparent) 1px, transparent 1px)',
                      backgroundSize: '18px 18px'
                    }
                  : room.kind === 'bedroom'
                    ? {
                        backgroundImage:
                          'repeating-linear-gradient(0deg, transparent, transparent 15px, color-mix(in oklab, var(--foreground) 3.5%, transparent) 16px)'
                      }
                    : {
                        backgroundImage:
                          'radial-gradient(circle at 1px 1px, color-mix(in oklab, var(--foreground) 6%, transparent) 1px, transparent 0)',
                        backgroundSize: '20px 20px'
                      }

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
                  style={floorStyle}
                  className={cn(
                    'group relative flex min-h-60 cursor-pointer flex-col justify-between overflow-hidden rounded-lg border-[1.5px] bg-background/95 p-3 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isSelected ? 'border-primary/70 bg-accent/15' : 'border-foreground/18 hover:border-foreground/35',
                    moonlitSleepRoom && 'bg-muted/60 dark:bg-background/70'
                  )}
                >
                  {/* Subtle vector architectural door arc & window mullion */}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 200 120"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 size-full text-foreground/15"
                  >
                    <line x1="68" y1="118.5" x2="132" y2="118.5" stroke="currentColor" strokeWidth="2" />
                    <line x1="68" y1="115.5" x2="132" y2="115.5" stroke="currentColor" strokeWidth="0.8" />
                    <path
                      d="M 1 54 L 14 54 A 13 13 0 0 1 1 67"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="0.9"
                      strokeDasharray="2.5 2"
                    />
                  </svg>

                  {/* Night warm lamp ONLY when awake residents are present */}
                  {warmLampAtNight && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,color-mix(in_oklab,var(--status-warning)_12%,transparent),transparent_72%)]"
                    />
                  )}

                  {/* Room header */}
                  <div className="relative z-10 flex items-center justify-between gap-2 pb-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-foreground">{room.name}</span>
                      {allSleepingHere && (
                        <Badge variant="outline" className="h-4 gap-0.5 px-1.5 text-[10px] font-normal text-muted-foreground">
                          <IconMoon className="size-2.5" />
                          熟睡中
                        </Badge>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground/75">
                      {room.ownerPresetId ?? 'COMMON'}
                    </span>
                  </div>

                  {/* Structured non-overlapping furniture tiles */}
                  <div className="relative z-10 grid grid-cols-2 gap-1.5 py-1">
                    {roomObjects.map((obj) => {
                      const active = selectedObjectId === obj.id
                      const usersHere = residentsHere.filter((r) => r.currentObjectId === obj.id)
                      const mode = obj.binding?.mode
                      const modeTag = mode && MODE_BADGE[mode] ? MODE_BADGE[mode] : undefined
                      const isDoorWithDelivery =
                        obj.pluginKind === 'door' && (obj.state['deliveryWaiting'] === true || anyDeliveryArrived)
                      const isDisabled = mode === 'disabled'

                      return (
                        <button
                          key={obj.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            onSelectObject(obj)
                          }}
                          title={`${obj.name} — ${obj.description}`}
                          className={cn(
                            'flex items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs transition-colors',
                            active
                              ? 'border-primary bg-primary text-primary-foreground'
                              : usersHere.length > 0
                                ? 'border-primary/50 bg-primary/5 text-foreground hover:bg-primary/10'
                                : 'border-border/80 bg-card/90 text-foreground hover:border-foreground/30 hover:bg-muted/50',
                            isDisabled && 'opacity-50'
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <ObjectIcon name={obj.icon} className="size-3.5" />
                            <span className="truncate">{obj.name}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1">
                            {isDoorWithDelivery && (
                              <IconMoped
                                className={cn('size-3.5', active ? 'text-primary-foreground' : 'text-status-warning')}
                                title="外卖已送达门口"
                              />
                            )}
                            {usersHere.map((u) => (
                              <span
                                key={u.presetId}
                                className={cn(
                                  'flex size-4 items-center justify-center rounded-full text-[10px] font-medium',
                                  active
                                    ? 'bg-primary-foreground/20 text-primary-foreground'
                                    : 'bg-primary/20 text-primary'
                                )}
                                title={`${u.displayName}正在这里：${u.activity}`}
                              >
                                {u.sleep?.state === 'asleep' ? (
                                  <IconZzz className="size-2.5" />
                                ) : (
                                  u.displayName.slice(0, 1)
                                )}
                              </span>
                            ))}
                            {!usersHere.length && modeTag && (
                              <span
                                className={cn(
                                  'text-[10px]',
                                  active ? 'text-primary-foreground/80' : 'text-muted-foreground/75'
                                )}
                              >
                                {modeTag}
                              </span>
                            )}
                            {obj.badgeCount > 0 && (
                              <span
                                className={cn(
                                  'size-1.5 rounded-full',
                                  active ? 'bg-primary-foreground' : 'bg-status-info'
                                )}
                              />
                            )}
                          </span>
                        </button>
                      )
                    })}
                  </div>

                  {/* Residents live presence bubbles in room */}
                  {residentsHere.length > 0 && (
                    <div className="relative z-10 mt-2 flex flex-wrap gap-1.5 border-t border-border/50 pt-2">
                      {residentsHere.map((res) => {
                        const isAsleep = res.sleep?.state === 'asleep'
                        const isGroggy = res.sleep?.state === 'groggy'
                        const delivery = res.activeDelivery
                        const etaMin =
                          delivery?.status === 'ordered'
                            ? Math.max(1, Math.round((delivery.arrivesAt - now) / 60_000))
                            : undefined

                        return (
                          <button
                            key={res.presetId}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onSelectResident(res.presetId)
                            }}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-full border bg-card/95 py-0.5 pr-2.5 pl-1 text-xs transition-colors hover:bg-muted"
                          >
                            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-medium text-primary">
                              {res.displayName.slice(0, 1)}
                            </span>
                            <span className="shrink-0 font-medium text-foreground">{res.displayName}</span>
                            <span className="truncate text-muted-foreground">
                              {isAsleep
                                ? 'Zzz 熟睡中'
                                : isGroggy
                                  ? `迷糊醒着${(res.sleep?.grumpiness ?? 0) >= 2 ? ' · 起床气' : ''}`
                                  : res.activity}
                            </span>
                            {delivery && (
                              <span className="shrink-0 font-mono text-[10px] text-status-warning">
                                {delivery.status === 'ordered'
                                  ? `外卖 ${etaMin}m`
                                  : delivery.status === 'arrived'
                                    ? '外卖到了'
                                    : '吃外卖中'}
                              </span>
                            )}
                          </button>
                        )
                      })}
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

      {/* Co-Living Relations Summary Strip */}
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
