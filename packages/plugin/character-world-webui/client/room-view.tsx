import * as React from 'react'
import { Badge, cn, useNow } from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconMoon, IconRefresh } from '@tabler/icons-react'
import type { WorldObject, WorldRoom } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'
import { WeatherIcon } from './icons'
import { IsoRoom, residentStatus } from './iso-room'

export interface RoomViewProps {
  readonly state: CharacterWorldWebuiState
  readonly selectedObjectId?: string
  readonly selectedRoomId?: string
  readonly onSelectObject: (obj: WorldObject) => void
  readonly onSelectRoom: (room: WorldRoom) => void
  readonly onSelectResident: (presetId: string) => void
}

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
  const nowDate = new Date(now)
  const hour = nowDate.getHours()
  const isNight = hour >= 20 || hour < 6
  const clock = nowDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const weatherText =
    world.weatherDetail || t(`weather.${isNight && world.weather === 'sunny' ? 'starry' : world.weather}`)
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

  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-(--card-radius) border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">{world.name}</span>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground">
              {t('room.summary', { rooms: snapshot.rooms.length, residents: snapshot.residents.length })}
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono tabular-nums text-muted-foreground">
            <WeatherIcon weather={world.weather} isNight={isNight} />
            <span>{weatherText}</span>
            {world.settings.weatherLocation && world.settings.weatherSource !== 'virtual' && (
              <button
                type="button"
                disabled={refreshingWeather}
                onClick={handleRefreshWeather}
                aria-label={t('room.refreshWeather', { location: world.settings.weatherLocation })}
                title={t('room.refreshWeather', { location: world.settings.weatherLocation })}
                className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
              >
                <IconRefresh className={cn('size-3', refreshingWeather && 'animate-spin')} />
              </button>
            )}
            <span>·</span>
            <span>{clock}</span>
          </div>
        </div>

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
              const awakeHere = residentsHere.filter((r) => r.sleep?.state !== 'asleep' && r.activityKind !== 'sleep')
              const allSleepingHere = residentsHere.length > 0 && awakeHere.length === 0
              const isSelected = selectedRoomId === room.id
              const moonlitSleepRoom = isNight && allSleepingHere
              const owner = snapshot.residents.find((r) => r.presetId === room.ownerPresetId)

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
                    'group relative flex min-h-60 cursor-pointer flex-col justify-between overflow-hidden rounded-lg border-[1.5px] bg-background/95 p-3 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isSelected ? 'border-primary/70 bg-accent/15' : 'border-foreground/18 hover:border-foreground/35',
                    moonlitSleepRoom && 'bg-muted/60 dark:bg-background/70'
                  )}
                >
                  <div className="relative z-10 flex items-center justify-between gap-2 pb-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-foreground">{room.name}</span>
                      {allSleepingHere && (
                        <Badge
                          variant="outline"
                          className="h-4 gap-0.5 px-1.5 text-[10px] font-normal text-muted-foreground"
                        >
                          <IconMoon className="size-2.5" />
                          {t('timeline.asleep')}
                        </Badge>
                      )}
                    </div>
                    <span className="shrink-0 truncate text-[10px] text-muted-foreground/75">
                      {owner?.displayName ?? t('inspector.commonSpace')}
                    </span>
                  </div>

                  <IsoRoom
                    room={room}
                    objects={roomObjects}
                    residents={residentsHere}
                    isNight={isNight}
                    selectedObjectId={selectedObjectId}
                    onSelectObject={onSelectObject}
                    onSelectResident={onSelectResident}
                    t={t}
                  />

                  {residentsHere.length > 0 && (
                    <div className="relative z-10 mt-2 flex flex-wrap gap-1.5 border-t border-border/50 pt-2">
                      {residentsHere.map((res) => {
                        const delivery = res.activeDelivery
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
                            <span className="truncate text-muted-foreground">{residentStatus(t, res)}</span>
                            {delivery && (
                              <span className="shrink-0 font-mono text-[10px] text-status-warning">
                                {t(`room.deliveryShort_${delivery.status}`, {
                                  eta: Math.max(1, Math.round((delivery.arrivesAt - now) / 60_000))
                                })}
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

          {outingResidents.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs">
              <span className="font-medium text-muted-foreground">{t('room.outing')}</span>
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

      {snapshot.relations.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3.5 py-2.5 text-xs">
          <span className="font-medium text-muted-foreground">{t('residents.relationsTitle')}</span>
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
