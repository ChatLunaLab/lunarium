import * as React from 'react'
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useConfirmClose, useLocale } from '@chatluna/ui-client/client'
import { SchemaForm } from '@chatluna/ui-schema-form/client'
import { IconCloud, IconPlus, IconRefresh, IconUserPlus, IconX } from '@tabler/icons-react'
import type { CharacterWorldWebuiState } from '../src/types'

export interface WorldSettingsDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly state: CharacterWorldWebuiState
  readonly onRebuild: () => void
}

/**
 * Permission-style Settings Dialog backed by real `@chatluna/schema` + `@chatluna/ui-schema-form`.
 */
export function WorldSettingsDialog({ open, onOpenChange, state, onRebuild }: WorldSettingsDialogProps) {
  const locale = useLocale().active
  const [tab, setTab] = React.useState<'schema' | 'space'>('schema')
  const [draft, setDraft] = React.useState<Record<string, unknown> | undefined>(undefined)
  const [busy, setBusy] = React.useState(false)

  // Space management
  const [addRoomId, setAddRoomId] = React.useState(state.snapshot.rooms[0]?.id ?? '')
  const [addSpecKey, setAddSpecKey] = React.useState(state.objectSpecs[0]?.key ?? 'phone')
  const [addObjName, setAddObjName] = React.useState('')

  React.useEffect(() => {
    if (open) setDraft(undefined)
  }, [open])

  const currentValue = draft ?? state.settingsValue
  const dirty = draft !== undefined && JSON.stringify(draft) !== JSON.stringify(state.settingsValue)
  const [close, confirmClose] = useConfirmClose(dirty, () => onOpenChange(false))

  const handleSave = async () => {
    if (!draft) return
    setBusy(true)
    try {
      await callAction('character-world.settings.update', draft)
      toast.success('已保存')
      setDraft(undefined)
      onOpenChange(false)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleRefreshWeather = async () => {
    setBusy(true)
    try {
      if (dirty && draft) {
        await callAction('character-world.settings.update', draft)
        setDraft(undefined)
      }
      const res = await callAction('character-world.weather.refresh', {})
      if (res.ok) toast.success(res.message)
      else toast.info(res.message)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleMoveIn = async (presetId: string) => {
    setBusy(true)
    try {
      await callAction('character-world.resident.moveIn', { presetId })
      toast.success(`已入住：${presetId}`)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleAddObject = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!addRoomId || !addSpecKey) return
    setBusy(true)
    try {
      await callAction('character-world.object.add', {
        roomId: addRoomId,
        specKey: addSpecKey,
        name: addObjName.trim() || undefined
      })
      toast.success('已添加物件')
      setAddObjName('')
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const availablePresets = state.presets.filter((p) => !p.residentInWorld)
  const roomOptions = state.snapshot.rooms.map((r) => ({ value: r.id, label: r.name }))
  const specOptions = state.objectSpecs.map((sp) => ({ value: sp.key, label: sp.name }))
  const hasWeatherLocation =
    typeof currentValue['weatherLocation'] === 'string' && currentValue['weatherLocation'].trim() !== ''

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        <div className="flex items-center gap-2 border-b py-3 pr-3 pl-4">
          <DialogTitle className="min-w-0 flex-1">世界设置</DialogTitle>
          {hasWeatherLocation && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void handleRefreshWeather()}>
              <IconCloud />
              刷新天气
            </Button>
          )}
          <Button size="sm" disabled={busy || !dirty} onClick={() => void handleSave()}>
            {busy && <Spinner />}
            保存
          </Button>
          <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="关闭" />}>
            <IconX />
          </DialogClose>
        </div>

        <Tabs
          value={tab}
          onValueChange={(next) => {
            if (next === 'schema' || next === 'space') setTab(next)
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="border-b px-4">
            <TabsList variant="line">
              <TabsTrigger value="schema">配置</TabsTrigger>
              <TabsTrigger value="space">居民与物件</TabsTrigger>
            </TabsList>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <TabsContent value="schema" className="mt-0">
              <SchemaForm
                schema={state.settingsSchema}
                formId="character-world:settings"
                locale={locale}
                value={currentValue}
                onChange={(next) => setDraft(next)}
              />
            </TabsContent>

            <TabsContent value="space" className="mt-0 space-y-5">
              {availablePresets.length > 0 && (
                <Section title="居民入住">
                  <div className="divide-y rounded-lg border">
                    {availablePresets.map((preset) => (
                      <div key={preset.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{preset.name}</div>
                          <div className="truncate font-mono text-muted-foreground">{preset.id}</div>
                        </div>
                        <Button size="xs" variant="outline" disabled={busy} onClick={() => void handleMoveIn(preset.id)}>
                          <IconUserPlus />
                          入住
                        </Button>
                      </div>
                    ))}
                  </div>
                </Section>
              )}

              <Section title="添加物件">
                <form onSubmit={handleAddObject} className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <Select
                      items={roomOptions}
                      value={addRoomId}
                      onValueChange={(next) => {
                        if (next) setAddRoomId(next)
                      }}
                    >
                      <SelectTrigger size="sm" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {roomOptions.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              <OptionText>{opt.label}</OptionText>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <Select
                      items={specOptions}
                      value={addSpecKey}
                      onValueChange={(next) => {
                        if (next) setAddSpecKey(next)
                      }}
                    >
                      <SelectTrigger size="sm" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {specOptions.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              <OptionText>{opt.label}</OptionText>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={addObjName}
                      onChange={(e) => setAddObjName(e.target.value)}
                      placeholder="自定义名称（可选）"
                      className="h-8 text-xs"
                    />
                    <Button type="submit" size="sm" variant="outline" disabled={busy}>
                      <IconPlus />
                      添加
                    </Button>
                  </div>
                </form>
              </Section>

              <Separator />

              <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed p-3 text-xs">
                <div>
                  <div className="font-medium text-foreground">重建世界</div>
                  <div className="text-muted-foreground">重新运行初始化向导并覆盖当前空间。</div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false)
                    onRebuild()
                  }}
                >
                  <IconRefresh />
                  重建
                </Button>
              </div>
            </TabsContent>
          </div>
        </Tabs>

        {confirmClose}
      </DialogContent>
    </Dialog>
  )
}
