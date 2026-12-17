import * as React from 'react'
import {
  Badge,
  Button,
  Checkbox,
  cn,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  Switch
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import {
  IconBuildingCommunity,
  IconCheck,
  IconHome,
  IconPlus,
  IconSparkles,
  IconTrash
} from '@tabler/icons-react'
import type { WorldDraft, WorldMode, WorldTemplate } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'

interface WizardProps {
  readonly state: CharacterWorldWebuiState
  readonly onCommitted?: () => void
  readonly onCancel?: () => void
}

export function WorldWizard({ state, onCommitted, onCancel }: WizardProps) {
  const t = useTranslate('character-world')
  const [template, setTemplate] = React.useState<WorldTemplate>('shared_apartment')
  const [mode, setMode] = React.useState<WorldMode>('hybrid')
  const [worldName, setWorldName] = React.useState('')
  const [customPrompt, setCustomPrompt] = React.useState('')
  const [useLlm, setUseLlm] = React.useState(state.hasLlm)
  const [selectedIds, setSelectedIds] = React.useState<string[]>(() =>
    state.presets.slice(0, 4).map((p) => p.id)
  )
  const [draft, setDraft] = React.useState<WorldDraft | undefined>(undefined)
  const [busy, setBusy] = React.useState(false)
  const [newRoomName, setNewRoomName] = React.useState('')
  const [newItemName, setNewItemName] = React.useState('')
  const [newItemOwner, setNewItemOwner] = React.useState('')

  const togglePreset = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const handleGenerate = async () => {
    setBusy(true)
    try {
      const generated = await callAction('character-world.draft.generate', {
        template,
        presetIds: selectedIds,
        mode,
        useLlm: useLlm && state.hasLlm,
        worldName: worldName.trim() || undefined,
        customPrompt: customPrompt.trim() || undefined
      })
      setDraft(generated)
      setNewItemOwner(generated.residents[0]?.presetId ?? '')
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleCommit = async () => {
    if (!draft) return
    setBusy(true)
    try {
      await callAction('character-world.draft.commit', { draft })
      toast.success(t('wizard.commitBtn'))
      onCommitted?.()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  if (draft) {
    return (
      <div className="mx-auto max-w-4xl space-y-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{t('wizard.stepReview')}</h2>
            <p className="text-sm text-muted-foreground">
              {draft.usedLlm ? '已通过 LLM 按预设生成草稿，你可以自由修改每一项后再确认落地。' : '已按零 Token 预设模板生成草稿，你可以自由修改后再确认落地。'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => setDraft(undefined)} disabled={busy}>
              {t('wizard.backBtn')}
            </Button>
            <Button onClick={handleCommit} disabled={busy}>
              <IconCheck className="mr-1.5 size-4" />
              {busy ? t('wizard.committing') : t('wizard.commitBtn')}
            </Button>
          </div>
        </div>

        {/* World Basics */}
        <div className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-2">
          <Field>
            <FieldLabel>{t('wizard.worldName')}</FieldLabel>
            <Input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel>{t('wizard.modeLabel')}</FieldLabel>
            <div className="flex flex-wrap gap-1.5">
              {(['deterministic', 'hybrid', 'autonomous'] as const).map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant={draft.settings.mode === m ? 'default' : 'outline'}
                  onClick={() => setDraft({ ...draft, settings: { ...draft.settings, mode: m } })}
                >
                  {t(`modes.${m}`)}
                </Button>
              ))}
            </div>
          </Field>
          <div className="md:col-span-2">
            <Field>
              <FieldLabel>世界氛围描述</FieldLabel>
              <Input
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />
            </Field>
          </div>
        </div>

        {/* Rooms & Furniture editor */}
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">{t('wizard.editRooms')} ({draft.rooms.length})</h3>
            <div className="flex items-center gap-2">
              <Input
                className="h-8 w-44"
                placeholder="新房间名称（如：露台/影音室）"
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!newRoomName.trim()}
                onClick={() => {
                  const id = `room_${Math.random().toString(36).slice(2, 9)}`
                  setDraft({
                    ...draft,
                    rooms: [
                      ...draft.rooms,
                      {
                        id,
                        worldId: draft.id,
                        name: newRoomName.trim(),
                        kind: 'custom',
                        description: '自定义添置的空间',
                        theme: 'warm-wood',
                        tags: ['custom', 'cozy'],
                        connectedRoomIds: draft.rooms[0] ? [draft.rooms[0].id] : [],
                        layout: { x: 4 + (draft.rooms.length % 3) * 32, y: 98, w: 30, h: 36 },
                        ambience: { lighting: 'warm' }
                      }
                    ]
                  })
                  setNewRoomName('')
                }}
              >
                <IconPlus className="mr-1 size-3.5" />
                {t('wizard.addRoom')}
              </Button>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {draft.rooms.map((room) => {
              const roomObjects = draft.objects.filter((obj) => obj.roomId === room.id)
              return (
                <div key={room.id} className="space-y-2 rounded-lg border bg-background/60 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <Input
                      className="h-8 font-medium"
                      value={room.name}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          rooms: draft.rooms.map((r) => (r.id === room.id ? { ...r, name: e.target.value } : r))
                        })
                      }
                    />
                    {room.ownerPresetId ? (
                      <Badge variant="secondary">{room.ownerPresetId}</Badge>
                    ) : (
                      <Badge variant="outline">公共区</Badge>
                    )}
                    {!room.ownerPresetId && draft.rooms.length > 2 && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            rooms: draft.rooms.filter((r) => r.id !== room.id),
                            objects: draft.objects.filter((o) => o.roomId !== room.id)
                          })
                        }
                      >
                        <IconTrash className="size-3.5" />
                      </Button>
                    )}
                  </div>
                  <Input
                    className="h-7 text-xs text-muted-foreground"
                    value={room.description}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        rooms: draft.rooms.map((r) => (r.id === room.id ? { ...r, description: e.target.value } : r))
                      })
                    }
                  />
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {roomObjects.map((obj) => (
                      <Badge key={obj.id} variant="outline" className="gap-1 text-xs">
                        <span>{obj.name}</span>
                        <button
                          type="button"
                          className="ml-0.5 opacity-60 hover:opacity-100"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              objects: draft.objects.filter((o) => o.id !== obj.id)
                            })
                          }
                        >
                          ×
                        </button>
                      </Badge>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Personal items editor */}
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">{t('wizard.editItems')} ({draft.items.length})</h3>
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="h-8 rounded-md border bg-background px-2 text-xs"
                value={newItemOwner}
                onChange={(e) => setNewItemOwner(e.target.value)}
              >
                {draft.residents.map((res) => (
                  <option key={res.presetId} value={res.presetId}>
                    {res.displayName}
                  </option>
                ))}
              </select>
              <Input
                className="h-8 w-44"
                placeholder="新增私物名称（如：黑胶唱片）"
                value={newItemName}
                onChange={(e) => setNewItemName(e.target.value)}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!newItemName.trim()}
                onClick={() => {
                  const owner = draft.residents.find((r) => r.presetId === newItemOwner) ?? draft.residents[0]
                  if (!owner) return
                  setDraft({
                    ...draft,
                    items: [
                      ...draft.items,
                      {
                        id: `item_${Math.random().toString(36).slice(2, 9)}`,
                        worldId: draft.id,
                        ownerPresetId: owner.presetId,
                        roomId: owner.homeRoomId,
                        name: newItemName.trim(),
                        kind: 'personal',
                        description: `${owner.displayName}珍藏的房间小物`,
                        tags: ['cozy', 'personal'],
                        lureWeights: { cozy: 1.3 },
                        createdAt: Date.now()
                      }
                    ]
                  })
                  setNewItemName('')
                }}
              >
                <IconPlus className="mr-1 size-3.5" />
                {t('wizard.addItem')}
              </Button>
            </div>
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {draft.items.map((item) => {
              const owner = draft.residents.find((r) => r.presetId === item.ownerPresetId)
              return (
                <div key={item.id} className="flex items-start justify-between gap-2 rounded-lg border bg-background/60 p-2.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{item.name}</span>
                      {owner && <Badge variant="secondary" className="text-[11px]">{owner.displayName}</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">{item.description}</p>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 shrink-0 text-muted-foreground"
                    onClick={() => setDraft({ ...draft, items: draft.items.filter((i) => i.id !== item.id) })}
                  >
                    <IconTrash className="size-3.5" />
                  </Button>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 py-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">{t('wizard.title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('wizard.desc')}</p>
        </div>
        {onCancel && (
          <Button variant="ghost" size="sm" onClick={onCancel}>
            返回世界
          </Button>
        )}
      </div>

      {/* Template Picker */}
      <div className="space-y-2">
        <div className="text-sm font-medium">{t('wizard.templateLabel')}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              { id: 'shared_apartment', icon: IconHome },
              { id: 'neighborhood', icon: IconBuildingCommunity }
            ] as const
          ).map(({ id, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTemplate(id)}
              className={cn(
                'flex items-start gap-3 rounded-xl border p-4 text-left transition-colors',
                template === id ? 'border-primary bg-primary/5' : 'bg-card hover:bg-muted/50'
              )}
            >
              <Icon className="mt-0.5 size-5 shrink-0 text-primary" />
              <div className="space-y-1">
                <div className="font-medium">{t(`templates.${id}`)}</div>
                <div className="text-xs text-muted-foreground">{t(`templates.${id}_desc`)}</div>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Simulation Mode */}
      <div className="space-y-2">
        <div className="text-sm font-medium">{t('wizard.modeLabel')}</div>
        <div className="grid gap-2 sm:grid-cols-3">
          {(['deterministic', 'hybrid', 'autonomous'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={cn(
                'rounded-lg border px-3 py-2.5 text-left text-xs transition-colors',
                mode === m ? 'border-primary bg-primary/5 font-medium text-foreground' : 'bg-card text-muted-foreground hover:bg-muted/50'
              )}
            >
              {t(`modes.${m}`)}
            </button>
          ))}
        </div>
      </div>

      {/* Resident Presets */}
      <div className="space-y-2 rounded-xl border bg-card p-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">{t('wizard.selectPresets')}</span>
          <Badge variant="outline">{selectedIds.length} 位已选</Badge>
        </div>
        {state.presets.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('wizard.noPresetsHint')}</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {state.presets.map((preset) => {
              const checked = selectedIds.includes(preset.id)
              return (
                <label
                  key={preset.id}
                  className={cn(
                    'flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition-colors',
                    checked ? 'border-primary/60 bg-primary/5' : 'bg-background/50 hover:bg-muted/40'
                  )}
                >
                  <Checkbox checked={checked} onCheckedChange={() => togglePreset(preset.id)} className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{preset.name}</div>
                    <div className="line-clamp-1 text-xs text-muted-foreground">
                      {preset.description || preset.interests.join(' · ') || preset.id}
                    </div>
                  </div>
                </label>
              )
            })}
          </div>
        )}
      </div>

      {/* World name & LLM toggle */}
      <div className="space-y-4 rounded-xl border bg-card p-4">
        <Field>
          <FieldLabel>{t('wizard.worldName')}</FieldLabel>
          <Input
            placeholder={t('wizard.worldNamePlaceholder')}
            value={worldName}
            onChange={(e) => setWorldName(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel>{t('wizard.customPrompt')}</FieldLabel>
          <Input
            placeholder={t('wizard.customPromptPlaceholder')}
            value={customPrompt}
            onChange={(e) => setCustomPrompt(e.target.value)}
          />
        </Field>
        <div className="flex items-center justify-between gap-4 pt-1">
          <div>
            <div className="text-sm font-medium">LLM 定制生成</div>
            <FieldDescription>{t('wizard.useLlm')}</FieldDescription>
          </div>
          <Switch checked={useLlm && state.hasLlm} disabled={!state.hasLlm} onCheckedChange={setUseLlm} />
        </div>
      </div>

      <div className="flex justify-end">
        <Button size="lg" onClick={handleGenerate} disabled={busy}>
          <IconSparkles className="mr-1.5 size-4" />
          {busy ? t('wizard.generating') : t('wizard.generateBtn')}
        </Button>
      </div>
    </div>
  )
}
