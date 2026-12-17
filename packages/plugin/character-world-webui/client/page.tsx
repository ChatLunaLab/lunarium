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
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useLive, useTranslate } from '@chatluna/ui-client/client'
import { IconPlayerTrackNext, IconSettings } from '@tabler/icons-react'
import type { WorldObject } from 'chatluna-plugin-character-world'
import { type InspectorTarget, WorldInspector } from './inspector'
import { RoomView } from './room-view'
import { WorldSettingsDialog } from './settings-sheet'
import { ScheduleView } from './timeline-view'
import { WorldWizard } from './wizard'

type WorldTab = 'schedule' | 'room'
const TABS: readonly WorldTab[] = ['schedule', 'room']

const QUICK_DISHES = [
  { dish: '日式豚骨拉面', shop: '街角拉面馆' },
  { dish: '焦糖布丁芭菲', shop: '云朵甜品屋' },
  { dish: '暖胃皮蛋瘦肉粥', shop: '巷口粥铺' },
  { dish: '麻辣烫配冰奶茶', shop: '夜色小食堂' },
  { dish: '烤芝士可颂与热拿铁', shop: '早安烘焙坊' }
] as const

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

  const [giftOpen, setGiftOpen] = React.useState(false)
  const [giftTarget, setGiftTarget] = React.useState('')
  const [giftName, setGiftName] = React.useState('')
  const [giftDesc, setGiftDesc] = React.useState('')
  const [giftTags, setGiftTags] = React.useState('tea, cozy')

  const [deliveryOpen, setDeliveryOpen] = React.useState(false)
  const [deliveryTarget, setDeliveryTarget] = React.useState('')
  const [deliveryDish, setDeliveryDish] = React.useState<string>(QUICK_DISHES[1].dish)
  const [deliveryShop, setDeliveryShop] = React.useState<string>(QUICK_DISHES[1].shop)
  const [deliveryNote, setDeliveryNote] = React.useState('')
  const [deliveryEta, setDeliveryEta] = React.useState(20)
  const [deliveryWake, setDeliveryWake] = React.useState(false)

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
        <PageHeader title={t('wizard.title')} description={t('wizard.desc')} />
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

  const handleAdvance = async () => {
    setBusy(true)
    try {
      await callAction('character-world.advance', { minutes: 30 })
      toast.success(t('page.advanced'))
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

  const handleOpenDelivery = (presetId: string) => {
    setDeliveryTarget(presetId || activePresetId)
    setDeliveryOpen(true)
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
      toast.success(t('page.giftPlaced', { name: giftName.trim() }))
      setGiftName('')
      setGiftDesc('')
      setGiftOpen(false)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleDeliverySubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!deliveryTarget || !deliveryDish.trim()) return
    setBusy(true)
    try {
      const res = await callAction('character-world.delivery.order', {
        presetId: deliveryTarget,
        dish: deliveryDish.trim(),
        shop: deliveryShop.trim() || undefined,
        note: deliveryNote.trim() || undefined,
        etaMin: deliveryEta,
        wakeIfAsleep: deliveryWake
      })
      if (res.ok) {
        toast.success(res.message)
        setDeliveryNote('')
        setDeliveryOpen(false)
      } else {
        toast.error(res.message)
      }
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const selectBlock = (idx: number | undefined) => {
    setSelectedBlockIdx(idx)
    const schedule = state.snapshot.schedules
      .filter((s) => s.presetId === activePresetId)
      .sort((a, b) => b.day.localeCompare(a.day))[0]
    const block = idx === undefined ? undefined : schedule?.blocks[idx]
    if (!block || idx === undefined) {
      setInspector({ kind: 'resident', presetId: activePresetId })
      return
    }
    setInspector({ kind: 'block', presetId: activePresetId, blockIndex: idx, block })
  }

  return (
    <Tabs
      value={activeTab}
      onValueChange={(next) => navigate(next === 'schedule' ? '/world' : `/world/${next}`, { replace: true })}
      className="h-full min-h-0 gap-0"
    >
      <div className="flex shrink-0 flex-col gap-5 border-b bg-glass-page px-(--page-gutter) pt-(--page-gutter) pb-3">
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
                  <SelectTrigger size="sm" className="min-w-28 max-w-44" aria-label={t('page.switchResident')}>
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
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={t('page.settings')}
                      onClick={() => setSettingsOpen(true)}
                    />
                  }
                >
                  <IconSettings />
                </TooltipTrigger>
                <TooltipContent>{t('page.settings')}</TooltipContent>
              </Tooltip>
              <Button size="sm" onClick={handleAdvance} disabled={busy}>
                {busy ? <Spinner /> : <IconPlayerTrackNext />}
                <ButtonLabel>{t('page.advance')}</ButtonLabel>
              </Button>
            </>
          }
        />
        <TabsList>
          <TabsTrigger value="schedule">{t('tabs.timeline')}</TabsTrigger>
          <TabsTrigger value="room">{t('tabs.room')}</TabsTrigger>
        </TabsList>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="p-(--page-gutter)">
            <TabsContent value="schedule">
              <ScheduleView
                state={state}
                presetId={activePresetId}
                selectedBlockIndex={selectedBlockIdx}
                onSelectBlock={selectBlock}
              />
            </TabsContent>
            <TabsContent value="room">
              <RoomView
                state={state}
                selectedObjectId={inspector?.kind === 'object' ? inspector.objectId : undefined}
                selectedRoomId={inspector?.kind === 'room' ? inspector.roomId : undefined}
                onSelectObject={handleOpenObject}
                onSelectRoom={(room) => setInspector({ kind: 'room', roomId: room.id })}
                onSelectResident={(presetId) => {
                  setSelectedPresetId(presetId)
                  setInspector({ kind: 'resident', presetId })
                }}
              />
            </TabsContent>
          </div>
        </div>

        <aside className="min-h-0 border-t lg:w-88 lg:shrink-0 lg:overflow-y-auto lg:border-t-0 lg:border-l">
          <WorldInspector
            state={state}
            target={effectiveInspector}
            onReset={() => {
              setSelectedBlockIdx(undefined)
              setInspector({ kind: 'resident', presetId: activePresetId })
            }}
            onOpenGift={handleOpenGift}
            onOpenDelivery={handleOpenDelivery}
            onSelectObject={handleOpenObject}
          />
        </aside>
      </div>

      <WorldSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        state={state}
        onRebuild={() => setRebuilding(true)}
      />

      <Dialog open={deliveryOpen} onOpenChange={setDeliveryOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('delivery.title')}</DialogTitle>
            <DialogDescription>{t('delivery.hint')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleDeliverySubmit} className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {QUICK_DISHES.map((preset) => (
                <button
                  key={preset.dish}
                  type="button"
                  onClick={() => {
                    setDeliveryDish(preset.dish)
                    setDeliveryShop(preset.shop)
                  }}
                  className={`rounded-md border px-2 py-1 text-xs transition-colors ${
                    deliveryDish === preset.dish
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {preset.dish}
                </button>
              ))}
            </div>

            <FieldGroup>
              {residents.length > 1 && (
                <Field>
                  <FieldLabel>{t('delivery.target')}</FieldLabel>
                  <Select
                    items={residentOptions}
                    value={deliveryTarget}
                    onValueChange={(next) => {
                      if (next) setDeliveryTarget(next)
                    }}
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
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field>
                  <FieldLabel>{t('delivery.dish')}</FieldLabel>
                  <Input
                    value={deliveryDish}
                    onChange={(e) => setDeliveryDish(e.target.value)}
                    placeholder={t('delivery.dishPlaceholder')}
                  />
                </Field>
                <Field>
                  <FieldLabel>{t('delivery.shop')}</FieldLabel>
                  <Input
                    value={deliveryShop}
                    onChange={(e) => setDeliveryShop(e.target.value)}
                    placeholder={t('delivery.shopPlaceholder')}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Field className="col-span-2">
                  <FieldLabel>{t('delivery.note')}</FieldLabel>
                  <Input
                    value={deliveryNote}
                    onChange={(e) => setDeliveryNote(e.target.value)}
                    placeholder={t('delivery.notePlaceholder')}
                  />
                </Field>
                <Field>
                  <FieldLabel>{t('delivery.eta')}</FieldLabel>
                  <Input
                    type="number"
                    min={5}
                    max={60}
                    value={deliveryEta}
                    onChange={(e) => setDeliveryEta(Number(e.target.value) || 20)}
                  />
                </Field>
              </div>
              <label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs">
                <span className="text-muted-foreground">{t('delivery.wake')}</span>
                <Switch checked={deliveryWake} onCheckedChange={setDeliveryWake} />
              </label>
            </FieldGroup>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>{t('page.cancel')}</DialogClose>
              <Button type="submit" disabled={busy || !deliveryDish.trim()}>
                {busy && <Spinner />}
                {t('delivery.submit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={giftOpen} onOpenChange={setGiftOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('room.giftDialogTitle')}</DialogTitle>
            <DialogDescription>{t('room.giftHint')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleGiftSubmit} className="space-y-4">
            <FieldGroup>
              {residents.length > 1 && (
                <Field>
                  <FieldLabel>{t('room.giftTarget')}</FieldLabel>
                  <Select
                    items={residentOptions}
                    value={giftTarget}
                    onValueChange={(next) => {
                      if (next) setGiftTarget(next)
                    }}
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
              )}
              <Field>
                <FieldLabel>{t('room.giftName')}</FieldLabel>
                <Input value={giftName} onChange={(e) => setGiftName(e.target.value)} placeholder={t('page.giftNamePlaceholder')} />
              </Field>
              <Field>
                <FieldLabel>{t('room.giftDesc')}</FieldLabel>
                <Input value={giftDesc} onChange={(e) => setGiftDesc(e.target.value)} placeholder={t('page.giftDescPlaceholder')} />
              </Field>
              <Field>
                <FieldLabel>{t('room.giftTags')}</FieldLabel>
                <Input value={giftTags} onChange={(e) => setGiftTags(e.target.value)} placeholder="tea, art, outing, reading" />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>{t('page.cancel')}</DialogClose>
              <Button type="submit" disabled={busy || !giftName.trim()}>
                {busy && <Spinner />}
                {t('room.giftSubmit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}
