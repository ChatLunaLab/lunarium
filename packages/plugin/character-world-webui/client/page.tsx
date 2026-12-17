import * as React from 'react'
import { useNavigate, useParams } from 'react-router'
import {
  Button,
  ButtonLabel,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionText,
  PageHeader,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useLive, useTranslate } from '@chatluna/ui-client/client'
import { IconGift, IconPlayerPlay, IconSettings } from '@tabler/icons-react'
import type { WorldObject } from 'chatluna-plugin-character-world'
import { type InspectorTarget, WorldInspector } from './inspector'
import { RoomView } from './room-view'
import { WorldSettingsSheet } from './settings-sheet'
import { ScheduleView } from './timeline-view'
import { WorldWizard } from './wizard'

type WorldTab = 'schedule' | 'room'
const TABS: readonly WorldTab[] = ['schedule', 'room']

export function CharacterWorldPage() {
  const t = useTranslate('character-world')
  const { tab } = useParams()
  const navigate = useNavigate()
  const live = useLive('character-world.state')
  const [rebuilding, setRebuilding] = React.useState(false)
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [selectedPresetId, setSelectedPresetId] = React.useState<string>('')
  const [inspector, setInspector] = React.useState<InspectorTarget | undefined>(undefined)
  const [selectedBlockIdx, setSelectedBlockIdx] = React.useState<number | undefined>(undefined)
  const [busy, setBusy] = React.useState(false)

  // Gift modal (only for explicit user creation)
  const [giftOpen, setGiftOpen] = React.useState(false)
  const [giftTarget, setGiftTarget] = React.useState('')
  const [giftName, setGiftName] = React.useState('')
  const [giftDesc, setGiftDesc] = React.useState('')
  const [giftTags, setGiftTags] = React.useState('tea, cozy')

  const activeTab: WorldTab = TABS.find((item) => item === tab) ?? 'schedule'
  const state = live.data
  const residents = state?.snapshot.residents ?? []

  React.useEffect(() => {
    if (!selectedPresetId && residents.length > 0) {
      setSelectedPresetId(residents[0]!.presetId)
    }
  }, [residents, selectedPresetId])

  if (state === undefined) {
    return (
      <div className="flex min-h-full flex-col gap-5 p-(--page-gutter)">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  if (!state.snapshot.world || rebuilding) {
    return (
      <div className="flex min-h-full flex-col gap-5 p-(--page-gutter)">
        <PageHeader title={t('title')} description={t('subtitle')} />
        <WorldWizard
          state={state}
          onCommitted={() => setRebuilding(false)}
          onCancel={state.snapshot.world ? () => setRebuilding(false) : undefined}
        />
      </div>
    )
  }

  const activePresetId = selectedPresetId || residents[0]?.presetId || ''
  const residentOptions = residents.map((r) => ({ value: r.presetId, label: r.displayName }))
  const effectiveInspector: InspectorTarget = inspector ?? { kind: 'resident', presetId: activePresetId }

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
    setInspector({ kind: 'object', objectId: obj.id })
    if (obj.badgeCount > 0) {
      await callAction('character-world.object.clearBadge', { objectId: obj.id }).catch(() => {})
    }
  }

  const handleOpenGift = (presetId: string) => {
    setGiftTarget(presetId || activePresetId)
    setGiftOpen(true)
  }

  const handleGiftSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!giftTarget || !giftName.trim()) return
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
      toast.success(`已放入「${giftName.trim()}」`)
      setGiftName('')
      setGiftDesc('')
      setGiftOpen(false)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Tabs
      value={activeTab}
      onValueChange={(next) => {
        void navigate(next === 'schedule' ? '/world' : `/world/${next}`, { replace: true })
      }}
      className="flex min-h-full flex-col gap-5 p-(--page-gutter)"
    >
      {/* Native Sticky Glass PageHeader (matches tool-webui / character-webui) */}
      <PageHeader
        title={state.snapshot.world.name}
        actions={
          <>
            {residents.length > 1 && (
              <Select
                items={residentOptions}
                value={activePresetId}
                onValueChange={(next) => {
                  if (!next) return
                  setSelectedPresetId(next)
                  setSelectedBlockIdx(undefined)
                  setInspector({ kind: 'resident', presetId: next })
                }}
              >
                <SelectTrigger size="sm" className="min-w-28 max-w-44" aria-label="切换居民">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {residentOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        <OptionText>{opt.label}</OptionText>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
            <Button variant="outline" size="sm" onClick={handleTick} disabled={busy}>
              {busy ? <Spinner /> : <IconPlayerPlay />}
              <ButtonLabel>{t('room.tickBtn')}</ButtonLabel>
            </Button>
            <Button variant="outline" size="sm" onClick={() => handleOpenGift(activePresetId)}>
              <IconGift />
              <ButtonLabel>{t('room.giftBtn')}</ButtonLabel>
            </Button>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="世界设置"
                    onClick={() => setSettingsOpen(true)}
                  />
                }
              >
                <IconSettings />
              </TooltipTrigger>
              <TooltipContent>世界与日程设置</TooltipContent>
            </Tooltip>
          </>
        }
      >
        <div className="border-b">
          <TabsList variant="line">
            <TabsTrigger value="schedule">{t('tabs.timeline')}</TabsTrigger>
            <TabsTrigger value="room">{t('tabs.room')}</TabsTrigger>
          </TabsList>
        </div>
      </PageHeader>

      {/* Master-Detail Split Workspace */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start">
        <div className="min-w-0">
          <TabsContent value="schedule" className="mt-0">
            <ScheduleView
              state={state}
              presetId={activePresetId}
              selectedBlockIndex={selectedBlockIdx}
              onSelectBlock={(idx) => {
                setSelectedBlockIdx(idx)
                const schedule = state.snapshot.schedules
                  .filter((s) => s.presetId === activePresetId)
                  .sort((a, b) => b.day.localeCompare(a.day))[0]
                const block = idx !== undefined ? schedule?.blocks[idx] : undefined
                setInspector(
                  block ? { kind: 'block', presetId: activePresetId, block } : { kind: 'resident', presetId: activePresetId }
                )
              }}
            />
          </TabsContent>

          <TabsContent value="room" className="mt-0">
            <RoomView
              state={state}
              selectedObjectId={inspector?.kind === 'object' ? inspector.objectId : undefined}
              selectedRoomId={inspector?.kind === 'room' ? inspector.roomId : undefined}
              onSelectObject={(obj) => void handleOpenObject(obj)}
              onSelectRoom={(room) => setInspector({ kind: 'room', roomId: room.id })}
              onSelectResident={(presetId) => {
                setSelectedPresetId(presetId)
                setInspector({ kind: 'resident', presetId })
              }}
            />
          </TabsContent>
        </div>

        {/* Sticky Contextual Right-Side Inspector */}
        <aside className="lg:sticky lg:top-[calc(var(--page-header-height,5rem)+1rem)]">
          <WorldInspector
            state={state}
            target={effectiveInspector}
            onReset={() => {
              setSelectedBlockIdx(undefined)
              setInspector({ kind: 'resident', presetId: activePresetId })
            }}
            onOpenGift={handleOpenGift}
            onSelectObject={(obj) => void handleOpenObject(obj)}
          />
        </aside>
      </div>

      {/* Right-Side Settings Sheet */}
      <WorldSettingsSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        state={state}
        onRebuild={() => setRebuilding(true)}
      />

      {/* Place / Gift Item Dialog */}
      <Dialog open={giftOpen} onOpenChange={setGiftOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('room.giftDialogTitle')}</DialogTitle>
            <DialogDescription>{t('room.giftHint')}</DialogDescription>
          </DialogHeader>
          <form id="world-gift-form" onSubmit={handleGiftSubmit}>
            <FieldGroup>
              <Field>
                <FieldLabel>{t('room.giftTarget')}</FieldLabel>
                <Select
                  items={residentOptions}
                  value={giftTarget}
                  onValueChange={(next) => next && setGiftTarget(next)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {residentOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          <OptionText>{opt.label}</OptionText>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="gift-name">{t('room.giftName')}</FieldLabel>
                <Input
                  id="gift-name"
                  placeholder="例如：茉莉花茶包 / 胶片相机"
                  value={giftName}
                  onChange={(e) => setGiftName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="gift-desc">{t('room.giftDesc')}</FieldLabel>
                <Input
                  id="gift-desc"
                  placeholder="附上一句小说明"
                  value={giftDesc}
                  onChange={(e) => setGiftDesc(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="gift-tags">{t('room.giftTags')}</FieldLabel>
                <Input id="gift-tags" value={giftTags} onChange={(e) => setGiftTags(e.target.value)} />
              </Field>
            </FieldGroup>
          </form>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
            <Button type="submit" form="world-gift-form" disabled={busy || !giftName.trim()}>
              {busy && <Spinner />}
              {t('room.giftSubmit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}
