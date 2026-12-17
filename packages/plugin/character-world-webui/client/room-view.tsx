import * as React from 'react'
import { useNavigate } from 'react-router'
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldLabel,
  Input
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import {
  IconBed,
  IconBooks,
  IconCalendar,
  IconCloudRain,
  IconDeviceLaptop,
  IconDoor,
  IconExternalLink,
  IconGift,
  IconMicrophone,
  IconMoonStars,
  IconNotebook,
  IconPalette,
  IconPlayerPlay,
  IconPlus,
  IconRefresh,
  IconSofa,
  IconSparkles,
  IconSun,
  IconToolsKitchen2,
  IconWind,
  IconWindow
} from '@tabler/icons-react'
import type { WorldObject } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'

const AMBIENCE_BG: Record<'morning' | 'afternoon' | 'evening' | 'night', string> = {
  morning: 'from-amber-100/80 via-orange-50/70 to-sky-100/70 dark:from-amber-950/40 dark:via-stone-900 dark:to-sky-950/40',
  afternoon: 'from-sky-100/75 via-emerald-50/60 to-amber-50/70 dark:from-sky-950/40 dark:via-stone-900 dark:to-emerald-950/30',
  evening: 'from-orange-200/75 via-rose-100/65 to-indigo-100/75 dark:from-orange-950/45 dark:via-rose-950/35 dark:to-indigo-950/50',
  night: 'from-indigo-950/90 via-slate-900/90 to-amber-950/50 text-slate-100'
}

function ObjectIcon({ name, className }: { readonly name: string; readonly className?: string }) {
  const cls = cn('size-4', className)
  switch (name) {
    case 'bed':
      return <IconBed className={cls} />
    case 'device-laptop':
      return <IconDeviceLaptop className={cls} />
    case 'calendar':
      return <IconCalendar className={cls} />
    case 'notebook':
      return <IconNotebook className={cls} />
    case 'books':
      return <IconBooks className={cls} />
    case 'palette':
      return <IconPalette className={cls} />
    case 'microphone':
      return <IconMicrophone className={cls} />
    case 'window':
      return <IconWindow className={cls} />
    case 'door':
      return <IconDoor className={cls} />
    case 'sofa':
      return <IconSofa className={cls} />
    case 'tools-kitchen-2':
      return <IconToolsKitchen2 className={cls} />
    default:
      return <IconSparkles className={cls} />
  }
}

function WeatherIcon({ weather }: { readonly weather: string }) {
  if (weather === 'rainy') return <IconCloudRain className="size-4 text-sky-500" />
  if (weather === 'starry') return <IconMoonStars className="size-4 text-indigo-400" />
  if (weather === 'breezy') return <IconWind className="size-4 text-teal-500" />
  return <IconSun className="size-4 text-amber-500" />
}

interface RoomViewProps {
  readonly state: CharacterWorldWebuiState
  readonly onRebuild: () => void
}

export function RoomView({ state, onRebuild }: RoomViewProps) {
  const t = useTranslate('character-world')
  const navigate = useNavigate()
  const { snapshot } = state
  const world = snapshot.world!

  const [selectedObj, setSelectedObj] = React.useState<WorldObject | undefined>(undefined)
  const [selectedRoomId, setSelectedRoomId] = React.useState<string>(snapshot.rooms[0]?.id ?? '')
  const [giftOpen, setGiftOpen] = React.useState(false)
  const [addObjOpen, setAddObjOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)

  // Gift form state
  const [giftTarget, setGiftTarget] = React.useState(snapshot.residents[0]?.presetId ?? '')
  const [giftName, setGiftName] = React.useState('')
  const [giftDesc, setGiftDesc] = React.useState('')
  const [giftTags, setGiftTags] = React.useState('tea, cozy')

  // Add object form state
  const [addRoomId, setAddRoomId] = React.useState(snapshot.rooms[0]?.id ?? '')
  const [addSpecKey, setAddSpecKey] = React.useState(state.objectSpecs[0]?.key ?? 'sofa')
  const [addObjName, setAddObjName] = React.useState('')

  const activeObj = selectedObj
    ? snapshot.objects.find((o) => o.id === selectedObj.id) ?? selectedObj
    : undefined

  const handleTick = async () => {
    setBusy(true)
    try {
      await callAction('character-world.tick', { allowAutonomous: false })
      toast.success('已推演一次世界时间')
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleOpenObject = async (obj: WorldObject) => {
    setSelectedObj(obj)
    setSelectedRoomId(obj.roomId)
    if (obj.badgeCount > 0) {
      await callAction('character-world.object.clearBadge', { objectId: obj.id }).catch(() => {})
    }
  }

  const handleUseObject = async (presetId: string, obj: WorldObject) => {
    setBusy(true)
    try {
      const res = await callAction('character-world.object.interact', {
        presetId,
        roomId: obj.roomId,
        objectId: obj.id
      })
      toast.success(res.message)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleGiftSubmit = async () => {
    if (!giftName.trim() || !giftTarget) return
    setBusy(true)
    try {
      await callAction('character-world.item.gift', {
        presetId: giftTarget,
        name: giftName.trim(),
        description: giftDesc.trim() || undefined,
        tags: giftTags
          .split(/[,，\s]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      })
      toast.success(`已将「${giftName.trim()}」放进房间`)
      setGiftName('')
      setGiftDesc('')
      setGiftOpen(false)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleAddObjectSubmit = async () => {
    if (!addRoomId || !addSpecKey) return
    setBusy(true)
    try {
      await callAction('character-world.object.add', {
        roomId: addRoomId,
        specKey: addSpecKey,
        name: addObjName.trim() || undefined,
        pos: {
          x: 20 + Math.round(Math.random() * 60),
          y: 25 + Math.round(Math.random() * 55)
        }
      })
      toast.success('已添置新家具')
      setAddObjName('')
      setAddObjOpen(false)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const drawerEvents = activeObj
    ? snapshot.events.filter((e) => e.objectId === activeObj.id || (activeObj.pluginKind === 'calendar' && (e.kind === 'schedule' || e.kind === 'plan'))).slice(0, 12)
    : []
  const drawerItems = activeObj
    ? snapshot.items.filter(
        (i) =>
          i.objectId === activeObj.id ||
          (activeObj.pluginKind === 'computer' && i.kind === 'bookmark') ||
          ((activeObj.pluginKind === 'album' || activeObj.pluginKind === 'easel') && (i.kind === 'artwork' || i.kind === 'postcard')) ||
          (activeObj.pluginKind === 'diary' && i.kind === 'note')
      ).slice(0, 12)
    : []

  const isNight = snapshot.timeOfDay === 'night'

  return (
    <div className="space-y-4 py-4">
      {/* World Atmosphere Banner & Action Bar */}
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-gradient-to-r p-4 shadow-xs',
          AMBIENCE_BG[snapshot.timeOfDay]
        )}
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{world.name}</h2>
            <Badge variant={isNight ? 'secondary' : 'outline'} className="gap-1">
              <WeatherIcon weather={world.weather} />
              {t(`timeOfDay.${snapshot.timeOfDay}`)} · {t(`weather.${world.weather}`)}
            </Badge>
            <Badge variant="secondary">{t(`modes.${world.settings.mode}`)}</Badge>
          </div>
          <p className={cn('text-xs', isNight ? 'text-slate-300' : 'text-muted-foreground')}>
            {world.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={handleTick} disabled={busy}>
            <IconPlayerPlay className="mr-1 size-3.5" />
            {t('room.tickBtn')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setGiftOpen(true)}>
            <IconGift className="mr-1 size-3.5" />
            {t('room.giftBtn')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setAddObjOpen(true)}>
            <IconPlus className="mr-1 size-3.5" />
            {t('room.addObjectBtn')}
          </Button>
          <Button size="sm" variant="outline" onClick={onRebuild}>
            <IconRefresh className="mr-1 size-3.5" />
            {t('room.rebuildBtn')}
          </Button>
        </div>
      </div>

      {/* 2D Interactive Floorplan Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {snapshot.rooms.map((room) => {
          const roomObjects = snapshot.objects.filter((o) => o.roomId === room.id)
          const residentsHere = snapshot.residents.filter((r) => r.currentRoomId === room.id)
          const roomItems = snapshot.items.filter((i) => i.roomId === room.id)
          const isFocused = selectedRoomId === room.id

          return (
            <div
              key={room.id}
              onClick={() => setSelectedRoomId(room.id)}
              className={cn(
                'relative overflow-hidden rounded-2xl border bg-card transition-all',
                isFocused ? 'ring-2 ring-primary/40' : 'hover:border-primary/40'
              )}
            >
              {/* Room Header */}
              <div className="flex items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{room.name}</span>
                    {room.ownerPresetId ? (
                      <Badge variant="secondary" className="text-[11px]">{room.ownerPresetId}</Badge>
                    ) : (
                      <Badge variant="outline" className="text-[11px]">公共区</Badge>
                    )}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{room.description}</p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {roomObjects.length} {t('room.objectsCount')}
                </span>
              </div>

              {/* Stylized 2D Interactive Room Canvas */}
              <div
                className={cn(
                  'relative h-64 w-full select-none bg-gradient-to-br p-3',
                  isNight
                    ? 'from-slate-900 via-slate-900/95 to-indigo-950/90'
                    : room.ownerPresetId
                      ? 'from-amber-50/60 via-background to-orange-50/40 dark:from-stone-900 dark:to-stone-950'
                      : 'from-emerald-50/50 via-background to-sky-50/40 dark:from-slate-900 dark:to-stone-950'
                )}
                style={{
                  backgroundImage:
                    'radial-gradient(circle at 1px 1px, color-mix(in oklab, currentColor 8%, transparent) 1px, transparent 0)',
                  backgroundSize: '20px 20px'
                }}
              >
                {/* Decorative window glow when daytime / warm lamp glow at night */}
                <div
                  className={cn(
                    'pointer-events-none absolute inset-x-10 bottom-0 h-16 rounded-t-full blur-2xl',
                    isNight ? 'bg-amber-400/15' : 'bg-amber-300/20'
                  )}
                />

                {/* Clickable Smart Objects */}
                {roomObjects.map((obj) => {
                  const isActiveObj = activeObj?.id === obj.id
                  return (
                    <button
                      key={obj.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleOpenObject(obj)
                      }}
                      style={{
                        left: `${Math.max(12, Math.min(88, obj.pos.x))}%`,
                        top: `${Math.max(16, Math.min(84, obj.pos.y))}%`
                      }}
                      title={`${obj.name} — ${obj.description}`}
                      className={cn(
                        'group absolute -translate-x-1/2 -translate-y-1/2 rounded-xl border px-2.5 py-1.5 text-xs shadow-xs backdrop-blur-xs transition-all hover:z-20 hover:scale-105',
                        isActiveObj
                          ? 'z-20 border-primary bg-primary text-primary-foreground shadow-md'
                          : isNight
                            ? 'border-slate-700 bg-slate-800/90 text-slate-100 hover:border-amber-400/60'
                            : 'border-border/80 bg-background/90 text-foreground hover:border-primary/60'
                      )}
                    >
                      <span className="flex items-center gap-1.5 whitespace-nowrap">
                        <ObjectIcon name={obj.icon} className="size-3.5 shrink-0" />
                        <span className="max-w-24 truncate font-medium">{obj.name}</span>
                      </span>
                      {obj.badgeCount > 0 && (
                        <span className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-rose-500 text-[10px] font-bold text-white shadow-xs">
                          {obj.badgeCount}
                        </span>
                      )}
                    </button>
                  )
                })}

                {/* Live Residents Present in Room */}
                {residentsHere.length > 0 && (
                  <div className="pointer-events-none absolute right-2.5 bottom-2.5 left-2.5 flex flex-wrap gap-2">
                    {residentsHere.map((res) => (
                      <div
                        key={res.presetId}
                        className="flex items-center gap-2 rounded-full border bg-background/95 px-3 py-1 text-xs shadow-sm backdrop-blur-xs dark:bg-card/95"
                      >
                        <span
                          className="flex size-5 items-center justify-center rounded-full text-[11px] font-bold text-white"
                          style={{ backgroundColor: res.avatarColor }}
                        >
                          {res.displayName.slice(0, 1)}
                        </span>
                        <span className="font-medium text-foreground">{res.displayName}</span>
                        <span className="text-muted-foreground">· {res.activity}</span>
                        <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                          {res.mood}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Room Items Strip */}
              {roomItems.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-t bg-muted/20 px-3 py-2 text-xs">
                  <span className="text-muted-foreground">小物：</span>
                  {roomItems.slice(0, 6).map((item) => (
                    <Badge key={item.id} variant="outline" className="text-[11px]" title={item.description}>
                      {item.kind === 'gift' ? '🎁 ' : item.kind === 'bookmark' ? '🔖 ' : item.kind === 'postcard' ? '📮 ' : ''}
                      {item.name}
                    </Badge>
                  ))}
                  {roomItems.length > 6 && (
                    <span className="text-[11px] text-muted-foreground">+{roomItems.length - 6}</span>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Spatial Plugin Object Inspector Dialog */}
      <Dialog open={activeObj !== undefined} onOpenChange={(open) => !open && setSelectedObj(undefined)}>
        <DialogContent className="max-h-[82vh] max-w-xl overflow-y-auto">
          {activeObj && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <ObjectIcon name={activeObj.icon} className="size-5 text-primary" />
                  <span>{activeObj.name}</span>
                  <Badge variant="secondary" className="text-xs">{activeObj.pluginKind}</Badge>
                </DialogTitle>
                <DialogDescription>{activeObj.description}</DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  {activeObj.pluginId && <Badge variant="outline">绑定插件：{activeObj.pluginId}</Badge>}
                  {activeObj.uiRoute && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSelectedObj(undefined)
                        void navigate(activeObj.uiRoute!)
                      }}
                    >
                      <IconExternalLink className="mr-1 size-3.5" />
                      {t('room.openPluginPage')}
                    </Button>
                  )}
                </div>

                {/* Trigger resident interaction */}
                <div className="space-y-1.5 rounded-lg border bg-muted/30 p-3">
                  <div className="text-xs font-medium text-muted-foreground">{t('room.useNow')}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {snapshot.residents.map((res) => (
                      <Button
                        key={res.presetId}
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => handleUseObject(res.presetId, activeObj)}
                      >
                        让 {res.displayName} 来用
                      </Button>
                    ))}
                  </div>
                </div>

                {/* Attached Items / Bookmarks / Artworks / Notes */}
                {drawerItems.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-sm font-medium">{t('room.attachedItems')}</div>
                    <div className="space-y-2">
                      {drawerItems.map((item) => (
                        <div key={item.id} className="rounded-lg border p-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">{item.name}</span>
                            <Badge variant="outline" className="text-[10px]">{item.kind}</Badge>
                          </div>
                          <p className="mt-1 text-muted-foreground">{item.description}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Attached Event Logs */}
                <div className="space-y-2">
                  <div className="text-sm font-medium">{t('room.attachedLogs')}</div>
                  {drawerEvents.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{t('room.noRecords')}</p>
                  ) : (
                    <div className="space-y-2">
                      {drawerEvents.map((evt) => (
                        <div key={evt.id} className="rounded-lg border bg-background/60 p-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">{evt.title}</span>
                            <span className="text-[11px] text-muted-foreground">
                              {new Date(evt.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{evt.content}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Gift / Place Item Dialog */}
      <Dialog open={giftOpen} onOpenChange={setGiftOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('room.giftDialogTitle')}</DialogTitle>
            <DialogDescription>{t('room.giftHint')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Field>
              <FieldLabel>{t('room.giftTarget')}</FieldLabel>
              <select
                className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                value={giftTarget}
                onChange={(e) => setGiftTarget(e.target.value)}
              >
                {snapshot.residents.map((res) => (
                  <option key={res.presetId} value={res.presetId}>
                    {res.displayName}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel>{t('room.giftName')}</FieldLabel>
              <Input
                placeholder="例如：茉莉花茶包 / 胶片相机 / 手绘明信片"
                value={giftName}
                onChange={(e) => setGiftName(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>{t('room.giftDesc')}</FieldLabel>
              <Input
                placeholder="附上一句小说明"
                value={giftDesc}
                onChange={(e) => setGiftDesc(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>{t('room.giftTags')}</FieldLabel>
              <Input value={giftTags} onChange={(e) => setGiftTags(e.target.value)} />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGiftOpen(false)}>取消</Button>
            <Button onClick={handleGiftSubmit} disabled={busy || !giftName.trim()}>
              {t('room.giftSubmit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Furniture / Object Dialog */}
      <Dialog open={addObjOpen} onOpenChange={setAddObjOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('room.addObjectBtn')}</DialogTitle>
            <DialogDescription>给房间添置新的互动家具或插件实体。</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Field>
              <FieldLabel>目标房间</FieldLabel>
              <select
                className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                value={addRoomId}
                onChange={(e) => setAddRoomId(e.target.value)}
              >
                {snapshot.rooms.map((room) => (
                  <option key={room.id} value={room.id}>{room.name}</option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel>家具类型</FieldLabel>
              <select
                className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                value={addSpecKey}
                onChange={(e) => setAddSpecKey(e.target.value)}
              >
                {state.objectSpecs.map((spec) => (
                  <option key={spec.key} value={spec.key}>
                    {spec.name} ({spec.pluginKind})
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel>自定义名称（可选）</FieldLabel>
              <Input
                placeholder="留空使用默认名称"
                value={addObjName}
                onChange={(e) => setAddObjName(e.target.value)}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddObjOpen(false)}>取消</Button>
            <Button onClick={handleAddObjectSubmit} disabled={busy}>添置</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
