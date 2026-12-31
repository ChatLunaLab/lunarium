import * as React from 'react'
import { useNavigate } from 'react-router'
import {
  Button,
  cn,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Facts,
  Field,
  FieldLabel,
  Input,
  OptionText,
  Section,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Spinner,
  useNow
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import {
  IconAlarm,
  IconChevronDown,
  IconDice5,
  IconExternalLink,
  IconEye,
  IconGift,
  IconMoon,
  IconMoped,
  IconRefresh,
  IconSparkles,
  IconTrash,
  IconX
} from '@tabler/icons-react'
import type {
  ActivityKind,
  ObjectDriverMode,
  WorldNeedKey,
  WorldNote,
  WorldObject,
  WorldScheduleBlock
} from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'
import { ObjectIcon } from './icons'

function HomeNotes({
  notes,
  busy,
  onRemove
}: {
  readonly notes: readonly WorldNote[]
  readonly busy: boolean
  readonly onRemove: (id: string) => void
}) {
  const t = useTranslate('character-world')
  if (notes.length === 0) return <p className="text-xs text-muted-foreground">{t('inspector.noNotes')}</p>
  return (
    <div className="divide-y rounded-lg border">
      {notes.slice(0, 6).map((note) => (
        <div key={note.id} className="flex items-start justify-between gap-2 px-2.5 py-1.5 text-xs">
          <span className="leading-relaxed">{note.text}</span>
          <Button
            variant="ghost"
            size="icon-xs"
            disabled={busy}
            onClick={() => onRemove(note.id)}
            aria-label={t('inspector.remove')}
          >
            <IconX />
          </Button>
        </div>
      ))}
    </div>
  )
}

export type InspectorTarget =
  | { readonly kind: 'resident'; readonly presetId: string }
  | { readonly kind: 'object'; readonly objectId: string }
  | { readonly kind: 'room'; readonly roomId: string }
  | {
      readonly kind: 'block'
      readonly presetId: string
      readonly blockIndex: number
      readonly block: WorldScheduleBlock
    }

const NEED_KEYS: readonly WorldNeedKey[] = ['energy', 'hunger', 'mood', 'social', 'curiosity', 'creativity', 'comfort']

const VITAL_KEYS = ['energy', 'hunger', 'mood'] as const
const VITAL_TONE: Record<(typeof VITAL_KEYS)[number], string> = {
  energy: 'bg-status-info',
  hunger: 'bg-status-warning',
  mood: 'bg-status-success'
}
const DRIVER_MODES: readonly ObjectDriverMode[] = ['simulator', 'tool', 'device', 'rule', 'disabled']
const BLOCK_KINDS: readonly ActivityKind[] = ['free', 'busy', 'outing', 'sleep']
const STATE_PREVIEW_KEYS = ['screenSummary', 'fridgeSummary', 'currentCanvas', 'lastEntry'] as const

export interface WorldInspectorProps {
  readonly state: CharacterWorldWebuiState
  readonly target: InspectorTarget
  readonly onReset: () => void
  readonly onOpenGift: (presetId: string) => void
  readonly onOpenDelivery: (presetId: string) => void
  readonly onSelectObject: (obj: WorldObject) => void
}

function VitalBar({ label, value, tone }: { readonly label: string; readonly value: number; readonly tone: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)))
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono tabular-nums text-foreground">{pct}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full rounded-full transition-all', tone)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export function WorldInspector({
  state,
  target,
  onReset,
  onOpenGift,
  onOpenDelivery,
  onSelectObject
}: WorldInspectorProps) {
  const t = useTranslate('character-world')
  const navigate = useNavigate()
  const { snapshot } = state
  const now = useNow(true)
  const [busy, setBusy] = React.useState(false)
  const [telemetryOpen, setTelemetryOpen] = React.useState(false)

  const [interactNote, setInteractNote] = React.useState('')
  const handlePinNote = async (text: string) => {
    if (!text.trim()) return
    setBusy(true)
    try {
      await callAction('character-world.home.note', { from: 'user', text })
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  const handleRemoveNote = async (id: string) => {
    setBusy(true)
    try {
      await callAction('character-world.home.note.remove', { id })
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  const [lastObs, setLastObs] = React.useState<string>('')
  const [sleepConfirmFor, setSleepConfirmFor] = React.useState<{ presetId: string; obj: WorldObject } | undefined>()

  const currentObject = target.kind === 'object' ? snapshot.objects.find((o) => o.id === target.objectId) : undefined
  const [objMode, setObjMode] = React.useState<ObjectDriverMode>('simulator')
  const [objTool, setObjTool] = React.useState<string>('')
  const [objDriver, setObjDriver] = React.useState<string>('')
  const [objSimPrompt, setObjSimPrompt] = React.useState<string>('')

  React.useEffect(() => {
    if (!currentObject) return
    setObjMode(currentObject.binding?.mode ?? snapshot.world?.settings.defaultObjectMode ?? 'simulator')
    setObjTool(currentObject.binding?.toolName ?? currentObject.toolNames?.[0] ?? '')
    setObjDriver(currentObject.binding?.driverId ?? '')
    setObjSimPrompt(currentObject.binding?.simPrompt ?? '')
    setLastObs('')
    setSleepConfirmFor(undefined)
  }, [currentObject?.id])

  const [blockActivity, setBlockActivity] = React.useState('')
  const [blockKind, setBlockKind] = React.useState<ActivityKind>('free')
  const [blockMood, setBlockMood] = React.useState('')
  const [blockDetail, setBlockDetail] = React.useState('')

  React.useEffect(() => {
    if (target.kind !== 'block') return
    setBlockActivity(target.block.activity)
    setBlockKind(target.block.kind)
    setBlockMood(target.block.mood)
    setBlockDetail(target.block.detail ?? '')
  }, [target.kind === 'block' ? `${target.presetId}:${target.blockIndex}:${target.block.activity}` : ''])

  const driverModeOptions = DRIVER_MODES.map((value) => ({ value, label: t(`driverModes.${value}`) }))
  const kindOptions = BLOCK_KINDS.map((value) => ({ value, label: t(`kinds.${value}`) }))

  const handleUseObject = async (presetId: string, obj: WorldObject, forceWake = false) => {
    setBusy(true)
    setSleepConfirmFor(undefined)
    try {
      const res = await callAction('character-world.object.interact', {
        presetId,
        roomId: obj.roomId,
        objectId: obj.id,
        note: interactNote.trim() || undefined,
        forceWake
      })
      if (res.blockedBySleep) {
        setSleepConfirmFor({ presetId, obj })
        toast.info(res.message)
      } else if (res.ok) {
        setLastObs(res.observation ?? res.message)
        setInteractNote('')
        toast.success(
          res.driverLabel ? `[${res.driverLabel}] ${t('inspector.interactDone')}` : t('inspector.interactDone')
        )
      } else {
        setLastObs(res.observation ?? res.message)
        toast.error(res.message)
      }
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleInspectObject = async (presetId: string, obj: WorldObject) => {
    setBusy(true)
    try {
      const obs = await callAction('character-world.object.inspect', { presetId, objectId: obj.id })
      setLastObs(obs.observation)
      if (!obs.ok) toast.info(obs.summary)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleSaveObjectBinding = async (obj: WorldObject) => {
    setBusy(true)
    try {
      await callAction('character-world.object.configure', {
        objectId: obj.id,
        binding: {
          mode: objMode,
          toolName: objMode === 'tool' ? objTool || undefined : undefined,
          driverId: objMode === 'device' ? objDriver || undefined : undefined,
          simPrompt: objMode === 'simulator' ? objSimPrompt.trim() || undefined : undefined,
          fallbackMode: objMode === 'device' ? 'disabled' : 'rule'
        }
      })
      toast.success(t('inspector.bindingSaved', { name: obj.name }))
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteObject = async (obj: WorldObject) => {
    setBusy(true)
    try {
      await callAction('character-world.object.delete', { objectId: obj.id })
      toast.success(t('inspector.objectRemoved', { name: obj.name }))
      onReset()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleTriggerAutonomous = async (presetId: string) => {
    setBusy(true)
    try {
      const res = await callAction('character-world.autonomous.trigger', { presetId })
      if (res.ran) toast.success(t('inspector.autonomousRan', { action: res.action }))
      else if (res.reason === 'sleeping') toast.info(t('inspector.autonomousSleeping'))
      else toast.info(t('inspector.autonomousSkipped', { reason: res.reason ?? 'idle' }))
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleWakeUp = async (presetId: string, style: 'gentle' | 'abrupt') => {
    setBusy(true)
    try {
      const res = await callAction('character-world.resident.wakeUp', { presetId, style })
      toast.success(t('inspector.wokeUp', { message: res.message, level: res.grumpiness }))
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleSleepBack = async (presetId: string) => {
    setBusy(true)
    try {
      const res = await callAction('character-world.resident.sleep', { presetId })
      toast.success(res.message)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleReroll = async (presetId: string) => {
    setBusy(true)
    try {
      const res = await callAction('character-world.resident.rerollActivity', { presetId })
      if (res.ok) toast.success(res.message)
      else toast.info(res.message)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteItem = async (itemId: string) => {
    try {
      await callAction('character-world.item.delete', { itemId })
      toast.success(t('inspector.itemRemoved'))
    } catch (error) {
      toast.error(apiErrorMessage(error))
    }
  }

  if (target.kind === 'object') {
    if (!currentObject) return null
    const obj = currentObject
    const room = snapshot.rooms.find((r) => r.id === obj.roomId)
    const primaryResident = snapshot.residents[0]
    const externalDrivers = state.drivers.filter((d) => d.mode === 'device')
    const toolOptions = state.availableTools.map((tool) => ({
      value: tool.name,
      label: tool.name
    }))
    const driverOptions = externalDrivers.map((d) => ({ value: d.id, label: d.label }))
    const statePreview = STATE_PREVIEW_KEYS.map((key) => obj.state[key]).find(
      (value): value is string => typeof value === 'string' && value.length > 0
    )

    const items = snapshot.items
      .filter(
        (i) =>
          i.objectId === obj.id ||
          (obj.pluginKind === 'computer' && i.kind === 'bookmark') ||
          ((obj.pluginKind === 'album' || obj.pluginKind === 'easel') &&
            (i.kind === 'artwork' || i.kind === 'postcard')) ||
          (obj.pluginKind === 'diary' && i.kind === 'note')
      )
      .slice(0, 6)
    const events = snapshot.events
      .filter(
        (e) => e.objectId === obj.id || (obj.pluginKind === 'calendar' && (e.kind === 'schedule' || e.kind === 'plan'))
      )
      .slice(0, 6)

    return (
      <div className="space-y-4 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <ObjectIcon name={obj.icon} className="size-4 text-muted-foreground" />
            <h3 className="text-sm font-medium">{obj.name}</h3>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={busy}
              onClick={() => handleDeleteObject(obj)}
              aria-label={t('inspector.removeObject')}
              title={t('inspector.removeObject')}
            >
              <IconTrash />
            </Button>
            <Button variant="ghost" size="icon-xs" onClick={onReset} aria-label={t('inspector.close')}>
              <IconX />
            </Button>
          </div>
        </div>

        <p className="text-xs text-muted-foreground">{obj.description}</p>

        {(statePreview || lastObs) && (
          <div className="rounded-md border bg-muted/35 px-3 py-2 text-xs leading-relaxed text-foreground">
            <div className="mb-1 text-[11px] font-medium text-muted-foreground">{t('inspector.observation')}</div>
            <div>{lastObs || statePreview}</div>
          </div>
        )}

        <div className="space-y-2">
          <Input
            value={interactNote}
            onChange={(e) => setInteractNote(e.target.value)}
            placeholder={t('inspector.interactPlaceholder')}
            className="h-8 text-xs"
          />
          <div className="flex flex-wrap gap-1.5">
            {snapshot.residents.map((res) => (
              <Button
                key={res.presetId}
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => handleUseObject(res.presetId, obj)}
              >
                {t('inspector.interactAs', { name: res.displayName })}
              </Button>
            ))}
            {primaryResident && (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => handleInspectObject(primaryResident.presetId, obj)}
              >
                <IconEye />
                {t('inspector.inspect')}
              </Button>
            )}
            {obj.uiRoute && (
              <Button size="xs" variant="ghost" onClick={() => navigate(obj.uiRoute!)}>
                <IconExternalLink />
                {t('room.openPluginPage')}
              </Button>
            )}
          </div>
        </div>

        {sleepConfirmFor && (
          <div className="space-y-2 rounded-md border border-status-warning/40 bg-status-warning/8 p-2.5 text-xs">
            <p className="text-foreground">{t('inspector.sleepGuard')}</p>
            <div className="flex gap-1.5">
              <Button
                size="xs"
                variant="default"
                disabled={busy}
                onClick={() => handleUseObject(sleepConfirmFor.presetId, sleepConfirmFor.obj, true)}
              >
                {t('inspector.wakeAndUse')}
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setSleepConfirmFor(undefined)}>
                {t('inspector.letSleep')}
              </Button>
            </div>
          </div>
        )}

        <Separator />

        <Section title={t('inspector.driverSection')}>
          <div className="space-y-2.5">
            <Field>
              <FieldLabel className="text-xs">{t('inspector.driverMode')}</FieldLabel>
              <Select
                items={driverModeOptions}
                value={objMode}
                onValueChange={(next) => {
                  const mode = DRIVER_MODES.find((item) => item === next)
                  if (mode) setObjMode(mode)
                }}
              >
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {driverModeOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        <OptionText>{opt.label}</OptionText>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            {objMode === 'tool' && (
              <Field>
                <FieldLabel className="text-xs">{t('inspector.toolLabel', { count: toolOptions.length })}</FieldLabel>
                {toolOptions.length > 0 ? (
                  <Select
                    items={toolOptions}
                    value={objTool}
                    onValueChange={(next) => {
                      if (next) setObjTool(next)
                    }}
                  >
                    <SelectTrigger size="sm" className="w-full">
                      <SelectValue placeholder={t('inspector.toolPlaceholder')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {toolOptions.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            <OptionText>{opt.label}</OptionText>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="text-xs text-muted-foreground">{t('inspector.noTools')}</p>
                )}
              </Field>
            )}

            {objMode === 'device' && (
              <Field>
                <FieldLabel className="text-xs">{t('inspector.deviceLabel')}</FieldLabel>
                {driverOptions.length > 0 ? (
                  <Select
                    items={driverOptions}
                    value={objDriver}
                    onValueChange={(next) => {
                      if (next) setObjDriver(next)
                    }}
                  >
                    <SelectTrigger size="sm" className="w-full">
                      <SelectValue placeholder={t('inspector.devicePlaceholder')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {driverOptions.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            <OptionText>{opt.label}</OptionText>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="text-xs text-muted-foreground">{t('inspector.noDevices')}</p>
                )}
              </Field>
            )}

            {objMode === 'simulator' && (
              <Field>
                <FieldLabel className="text-xs">{t('inspector.simPrompt')}</FieldLabel>
                <Input
                  value={objSimPrompt}
                  onChange={(e) => setObjSimPrompt(e.target.value)}
                  placeholder={t('inspector.simPromptPlaceholder')}
                  className="h-8 text-xs"
                />
              </Field>
            )}

            <Button size="xs" variant="outline" disabled={busy} onClick={() => handleSaveObjectBinding(obj)}>
              {t('inspector.saveBinding')}
            </Button>
          </div>
        </Section>

        <Facts
          rows={[
            room ? { label: t('inspector.room'), value: room.name } : false,
            { label: t('inspector.objectKind'), value: t(`objectKinds.${obj.pluginKind}`) },
            obj.pluginId
              ? { label: t('inspector.plugin'), value: <span className="font-mono text-xs">{obj.pluginId}</span> }
              : false
          ]}
        />

        {items.length > 0 && (
          <>
            <Separator />
            <Section title={`${t('room.attachedItems')} (${items.length})`}>
              <div className="divide-y rounded-lg border">
                {items.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-2 px-2.5 py-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{item.name}</div>
                      <div className="line-clamp-2 text-muted-foreground">{item.description}</div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t('inspector.removeItem')}
                      onClick={() => handleDeleteItem(item.id)}
                    >
                      <IconTrash />
                    </Button>
                  </div>
                ))}
              </div>
            </Section>
          </>
        )}

        <Separator />
        <Section title={`${t('room.attachedLogs')} (${events.length})`}>
          {events.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('room.noRecords')}</p>
          ) : (
            <div className="divide-y text-xs">
              {events.map((evt) => (
                <div key={evt.id} className="py-2 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{evt.title}</span>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {new Date(evt.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="mt-0.5 text-muted-foreground">{evt.content}</p>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    )
  }

  if (target.kind === 'room') {
    const room = snapshot.rooms.find((r) => r.id === target.roomId)
    if (!room) return null
    const objects = snapshot.objects.filter((o) => o.roomId === room.id)
    const items = snapshot.items.filter((i) => i.roomId === room.id)
    const occupants = snapshot.residents.filter((r) => r.currentRoomId === room.id)
    const owner = snapshot.residents.find((r) => r.presetId === room.ownerPresetId)
    const home = snapshot.world?.household
    const shared = !room.ownerPresetId && room.kind === 'common' && home !== undefined
    const freeId = snapshot.residents.find((r) => r.activityKind === 'free')?.presetId
    const homeRows = [
      { label: t('inspector.tidiness'), value: `${home?.tidiness ?? 100}%` },
      {
        label: t('inspector.plant'),
        value: home?.plant
          ? t('inspector.plantValue', {
              name: home.plant.name,
              growth: home.plant.growth,
              moisture: home.plant.moisture
            })
          : t('inspector.noPlant')
      },
      {
        label: t('inspector.onDuty'),
        value: home?.duty
          ? `${snapshot.residents.find((r) => r.presetId === home.duty?.presetId)?.displayName ?? home.duty.presetId}${home.duty.done ? ' ✓' : ''}`
          : '—'
      },
      ...(home?.incident && home.incident.until > snapshot.now
        ? [{ label: t('inspector.incident'), value: home.incident.label }]
        : [])
    ]
    const runHome = async (action: 'character-world.home.tidy' | 'character-world.home.water') => {
      if (!freeId) return
      setBusy(true)
      try {
        const res = await callAction(action, { presetId: freeId })
        if (res.ok) toast.success(res.message)
        else toast.info(res.message)
      } catch (error) {
        toast.error(apiErrorMessage(error))
      } finally {
        setBusy(false)
      }
    }

    const handleRegenRoom = async () => {
      setBusy(true)
      try {
        const res = await callAction('character-world.room.regenerate', { roomId: room.id })
        toast.success(res.message)
      } catch (error) {
        toast.error(apiErrorMessage(error))
      } finally {
        setBusy(false)
      }
    }

    return (
      <div className="space-y-4 p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-medium">{room.name}</h3>
          <Button variant="ghost" size="icon-xs" onClick={onReset} aria-label={t('inspector.close')}>
            <IconX />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{room.description}</p>
        <Facts
          rows={[
            { label: t('inspector.owner'), value: owner?.displayName ?? t('inspector.commonSpace') },
            {
              label: t('room.residentsHere'),
              value: occupants.length > 0 ? occupants.map((o) => o.displayName).join(', ') : t('inspector.nobody')
            },
            {
              label: t('inspector.contents'),
              value: t('inspector.contentsValue', { objects: objects.length, items: items.length })
            }
          ]}
        />
        {shared && (
          <>
            <Section title={t('inspector.houses')}>
              <Facts rows={homeRows} />
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy || !freeId}
                  onClick={() => runHome('character-world.home.tidy')}
                >
                  {t('inspector.tidy')}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy || !freeId}
                  onClick={() => runHome('character-world.home.water')}
                >
                  {t('inspector.water')}
                </Button>
              </div>
              <Section title={t('inspector.fridgeNotes')}>
                <HomeNotes notes={home.notes} busy={busy} onRemove={handleRemoveNote} />
                <Input
                  defaultValue=""
                  placeholder={t('inspector.noteText')}
                  className="h-8 text-xs"
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return
                    const text = e.currentTarget.value
                    e.currentTarget.value = ''
                    handlePinNote(text)
                  }}
                  onBlur={(e) => {
                    if (!e.currentTarget.value.trim()) return
                    const text = e.currentTarget.value
                    e.currentTarget.value = ''
                    handlePinNote(text)
                  }}
                />
              </Section>
            </Section>
            <Separator />
          </>
        )}
        <Button size="xs" variant="outline" disabled={busy} onClick={handleRegenRoom}>
          {busy ? <Spinner /> : <IconRefresh />}
          {t('inspector.regenRoom')}
        </Button>
        <Separator />
        <Section title={t('inspector.roomObjects')}>
          <div className="divide-y rounded-lg border">
            {objects.map((obj) => (
              <button
                key={obj.id}
                type="button"
                onClick={() => onSelectObject(obj)}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted/40"
              >
                <span className="flex items-center gap-2 font-medium">
                  <ObjectIcon name={obj.icon} className="size-3.5 text-muted-foreground" />
                  {obj.name}
                </span>
                <span className="text-muted-foreground">{t(`driverModes.${obj.binding?.mode ?? 'rule'}`)}</span>
              </button>
            ))}
          </div>
        </Section>
      </div>
    )
  }

  if (target.kind === 'block') {
    const { block, presetId, blockIndex } = target

    const handleSaveBlock = async () => {
      setBusy(true)
      try {
        const res = await callAction('character-world.schedule.updateBlock', {
          presetId,
          blockIndex,
          activity: blockActivity,
          kind: blockKind,
          mood: blockMood,
          detail: blockDetail
        })
        if (res.ok) toast.success(res.message)
        else toast.error(res.message)
      } catch (error) {
        toast.error(apiErrorMessage(error))
      } finally {
        setBusy(false)
      }
    }

    const handleRegenBlock = async () => {
      setBusy(true)
      try {
        const res = await callAction('character-world.schedule.regenerateBlock', {
          presetId,
          blockIndex,
          forceLlm: state.hasLlm
        })
        if (res.ok) toast.success(res.message)
        else toast.error(res.message)
      } catch (error) {
        toast.error(apiErrorMessage(error))
      } finally {
        setBusy(false)
      }
    }

    return (
      <div className="space-y-4 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-medium">{t('inspector.blockTitle')}</h3>
            <p className="font-mono text-xs tabular-nums text-muted-foreground">
              {block.start} – {block.end}
            </p>
          </div>
          <Button variant="ghost" size="icon-xs" onClick={onReset} aria-label={t('inspector.close')}>
            <IconX />
          </Button>
        </div>

        <div className="space-y-2.5">
          <Field>
            <FieldLabel className="text-xs">{t('timeline.planActivity')}</FieldLabel>
            <Input value={blockActivity} onChange={(e) => setBlockActivity(e.target.value)} className="h-8 text-xs" />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field>
              <FieldLabel className="text-xs">{t('timeline.planKind')}</FieldLabel>
              <Select
                items={kindOptions}
                value={blockKind}
                onValueChange={(next) => {
                  const kind = BLOCK_KINDS.find((item) => item === next)
                  if (kind) setBlockKind(kind)
                }}
              >
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {kindOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        <OptionText>{opt.label}</OptionText>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel className="text-xs">{t('inspector.blockMood')}</FieldLabel>
              <Input value={blockMood} onChange={(e) => setBlockMood(e.target.value)} className="h-8 text-xs" />
            </Field>
          </div>
          <Field>
            <FieldLabel className="text-xs">{t('inspector.blockDetail')}</FieldLabel>
            <Input value={blockDetail} onChange={(e) => setBlockDetail(e.target.value)} className="h-8 text-xs" />
          </Field>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" disabled={busy} onClick={handleSaveBlock}>
            {busy && <Spinner />}
            {t('inspector.saveBlock')}
          </Button>
          <Button size="xs" variant="outline" disabled={busy} onClick={handleRegenBlock}>
            <IconRefresh />
            {t('inspector.regenBlock')}
          </Button>
        </div>
      </div>
    )
  }

  const resident = snapshot.residents.find((r) => r.presetId === target.presetId) ?? snapshot.residents[0]
  if (!resident) return null
  const room = snapshot.rooms.find((r) => r.id === resident.currentRoomId)
  const pending = resident.pendingShares.filter((s) => !s.sharedAt)
  const items = snapshot.items.filter((i) => i.ownerPresetId === resident.presetId).slice(0, 6)
  const isAsleep = resident.sleep?.state === 'asleep'
  const isGroggy = resident.sleep?.state === 'groggy'
  const delivery = resident.activeDelivery
  const life = resident.life
  const today = snapshot.dayContext?.day ?? ''
  const phases = (life?.phases ?? []).filter((phase) => phase.toDay >= today)
  const upsetWith = snapshot.relations
    .filter((rel) => rel.conflict && (rel.presetA === resident.presetId || rel.presetB === resident.presetId))
    .map((rel) => {
      const otherId = rel.presetA === resident.presetId ? rel.presetB : rel.presetA
      return snapshot.residents.find((r) => r.presetId === otherId)?.displayName ?? otherId
    })
  const conditions = [
    ...(life?.outfit ? [{ label: t('inspector.outfit'), value: life.outfit.label }] : []),
    ...(life?.illness
      ? [{ label: t('inspector.health'), value: `${life.illness.label} · ${life.illness.cause}` }]
      : []),
    ...((life?.sleepDebtMin ?? 0) >= 120
      ? [
          {
            label: t('inspector.sleepDebt'),
            value: t('inspector.sleepDebtValue', { hours: (life!.sleepDebtMin! / 60).toFixed(1) })
          }
        ]
      : []),
    ...phases.map((phase) => ({
      label: t('inspector.phase'),
      value: `${phase.title} · ${phase.fromDay.slice(5)} – ${phase.toDay.slice(5)}`
    })),
    ...(life?.coins !== undefined ? [{ label: t('inspector.coins'), value: String(life.coins) }] : []),
    ...(life?.wish
      ? [
          {
            label: t('inspector.savingFor'),
            value: `${life.wish.name}（${Math.max(0, life.wish.price - (life.coins ?? 0))}）`
          }
        ]
      : []),
    ...(life?.skills && Object.keys(life.skills).length > 0
      ? [
          {
            label: t('inspector.skills'),
            value: Object.entries(life.skills)
              .filter(([, days]) => days >= 3)
              .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
              .map(([id]) => t(`inspector.skillNames.${id}`))
              .join('、')
          }
        ]
      : []),
    ...(upsetWith.length > 0 ? [{ label: t('inspector.upsetWith'), value: upsetWith.join('、') }] : [])
  ]
  const otherNeeds = NEED_KEYS.filter((key) => !VITAL_KEYS.some((vital) => vital === key))

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-medium text-primary">
          {resident.displayName.slice(0, 1)}
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{resident.displayName}</div>
          <div className="truncate text-xs text-muted-foreground">
            {[resident.mood, room?.name, resident.activity].filter(Boolean).join(' · ')}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {VITAL_KEYS.map((key) => (
          <VitalBar key={key} label={t(`needs.${key}`)} value={resident.needs[key]} tone={VITAL_TONE[key]} />
        ))}
      </div>

      {delivery && (
        <div className="flex items-center gap-2 text-xs">
          <IconMoped className="size-3.5 shrink-0 text-status-warning" />
          <span className="truncate">
            {t(`inspector.delivery_${delivery.status}`, {
              dish: delivery.dish,
              eta: Math.max(1, Math.round((delivery.arrivesAt - now) / 60_000))
            })}
          </span>
        </div>
      )}

      {resident.activityDetail && (
        <p className="text-xs leading-relaxed text-muted-foreground">{resident.activityDetail}</p>
      )}

      {conditions.length > 0 && <Facts rows={conditions} />}

      <div className="flex flex-wrap gap-1.5">
        {isAsleep && (
          <>
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => handleWakeUp(resident.presetId, 'gentle')}
            >
              <IconAlarm />
              {t('inspector.wakeGentle')}
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => handleWakeUp(resident.presetId, 'abrupt')}
            >
              {t('inspector.wakeAbrupt')}
            </Button>
          </>
        )}
        {isGroggy && (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => handleSleepBack(resident.presetId)}>
            <IconMoon />
            {t('inspector.sleepBack')}
          </Button>
        )}
        {!isAsleep && (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => handleReroll(resident.presetId)}>
            <IconDice5 />
            {t('inspector.reroll')}
          </Button>
        )}
        {!isAsleep && state.hasLlm && (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => handleTriggerAutonomous(resident.presetId)}
          >
            <IconSparkles />
            {t('inspector.autonomous')}
          </Button>
        )}
        <Button size="xs" variant="outline" onClick={() => onOpenDelivery(resident.presetId)}>
          <IconMoped />
          {t('inspector.orderDelivery')}
        </Button>
        <Button size="xs" variant="outline" onClick={() => onOpenGift(resident.presetId)}>
          <IconGift />
          {t('inspector.gift')}
        </Button>
      </div>

      {pending.length > 0 && (
        <>
          <Separator />
          <Section title={t('residents.pendingShares')}>
            <ul className="space-y-1.5 text-xs text-muted-foreground">
              {pending.slice(0, 4).map((share) => (
                <li key={share.id} className="leading-relaxed">
                  {share.summary}
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}

      {items.length > 0 && (
        <>
          <Separator />
          <Section title={`${t('inspector.items')} (${items.length})`}>
            <div className="divide-y rounded-lg border">
              {items.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                  <span className="truncate font-medium">{item.name}</span>
                  <span className="shrink-0 text-muted-foreground">{t(`itemKinds.${item.kind}`)}</span>
                </div>
              ))}
            </div>
          </Section>
        </>
      )}

      <Separator />
      <Collapsible open={telemetryOpen} onOpenChange={setTelemetryOpen}>
        <CollapsibleTrigger
          render={
            <button
              type="button"
              className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            />
          }
        >
          <span>{t('inspector.moreNeeds')}</span>
          <IconChevronDown className={cn('size-3.5 transition-transform', telemetryOpen && 'rotate-180')} />
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-3 space-y-3">
          <Facts
            rows={otherNeeds.map((key) => ({
              label: t(`needs.${key}`),
              value: <span className="font-mono tabular-nums">{Math.round(resident.needs[key])}%</span>
            }))}
          />
          {resident.thoughts.length > 0 && (
            <div className="space-y-1 text-xs text-muted-foreground">
              <div className="font-medium text-foreground">{t('inspector.thoughts')}</div>
              {resident.thoughts.slice(0, 4).map((th) => (
                <div key={th.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">{th.label}</span>
                  <span className="shrink-0 font-mono tabular-nums">
                    {th.valence >= 0 ? `+${th.valence}` : th.valence}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
