import * as React from 'react'
import {
  Badge,
  Button,
  Checkbox,
  cn,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Field,
  FieldDescription,
  FieldGroup,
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
  SettingRow,
  Spinner,
  Switch
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconArrowLeft, IconCheck, IconChevronDown, IconPlus, IconSparkles, IconTrash, IconX } from '@tabler/icons-react'
import type { WorldDraft, WorldMode, WorldTemplate } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'
import { ObjectIcon } from './icons'
import { WorldModelField } from './model-field'

const MODES: readonly WorldMode[] = ['hybrid', 'deterministic', 'autonomous']
const TEMPLATES: readonly WorldTemplate[] = ['shared_apartment', 'neighborhood']

interface WizardProps {
  readonly state: CharacterWorldWebuiState
  readonly onCommitted?: () => void
  readonly onCancel?: () => void
}

export function WorldWizard({ state, onCommitted, onCancel }: WizardProps) {
  const t = useTranslate('character-world')
  const [selectedIds, setSelectedIds] = React.useState<string[]>(() => state.presets.slice(0, 3).map((p) => p.id))
  const [model, setModel] = React.useState<string | undefined>('@chat')
  const [mode, setMode] = React.useState<WorldMode>('hybrid')
  const [template, setTemplate] = React.useState<WorldTemplate>('shared_apartment')
  const [worldName, setWorldName] = React.useState('')
  const [customPrompt, setCustomPrompt] = React.useState('')
  const [useLlm, setUseLlm] = React.useState(state.hasLlm)
  const [moreOpen, setMoreOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<WorldDraft | undefined>(undefined)
  const [busy, setBusy] = React.useState(false)

  const llmAvailable = state.hasLlm && mode !== 'deterministic'
  const modeOptions = MODES.map((value) => ({ value, label: t(`modes.${value}`) }))
  const templateOptions = TEMPLATES.map((value) => ({ value, label: t(`templates.${value}`) }))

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
        model: model || '@chat',
        useLlm: useLlm && llmAvailable,
        worldName: worldName.trim() || undefined,
        customPrompt: customPrompt.trim() || undefined
      })
      setDraft(generated)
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
      toast.success(t('wizard.committed'))
      onCommitted?.()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  if (draft) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <DraftEditor draft={draft} onChange={setDraft} />
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
          <Button variant="ghost" size="sm" onClick={() => setDraft(undefined)} disabled={busy}>
            <IconArrowLeft />
            {t('wizard.backBtn')}
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleGenerate} disabled={busy}>
              <IconSparkles />
              {t('wizard.regenerate')}
            </Button>
            <Button size="sm" onClick={handleCommit} disabled={busy}>
              {busy ? <Spinner /> : <IconCheck />}
              {t('wizard.commitBtn')}
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <Section title={t('wizard.stepSetup')}>
        <FieldGroup>
          <Field>
            <div className="flex items-center justify-between">
              <FieldLabel>{t('wizard.selectPresets')}</FieldLabel>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">{selectedIds.length}</span>
            </div>
            {state.presets.length === 0 ? (
              <FieldDescription>{t('wizard.noPresetsHint')}</FieldDescription>
            ) : (
              <div className="max-h-64 divide-y overflow-y-auto rounded-(--card-radius) border bg-card">
                {state.presets.map((preset) => {
                  const checked = selectedIds.includes(preset.id)
                  return (
                    <label
                      key={preset.id}
                      className={cn(
                        'flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors hover:bg-muted/40',
                        checked && 'bg-muted/30'
                      )}
                    >
                      <Checkbox checked={checked} onCheckedChange={() => togglePreset(preset.id)} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{preset.name}</div>
                        {(preset.description || preset.interests.length > 0) && (
                          <div className="truncate text-xs text-muted-foreground">
                            {preset.description || preset.interests.join(' · ')}
                          </div>
                        )}
                      </div>
                    </label>
                  )
                })}
              </div>
            )}
          </Field>

          <Field>
            <FieldLabel>{t('wizard.modeLabel')}</FieldLabel>
            <Select
              items={modeOptions}
              value={mode}
              onValueChange={(next) => {
                const picked = MODES.find((item) => item === next)
                if (picked) setMode(picked)
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {modeOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      <OptionText>{opt.label}</OptionText>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel>{t('wizard.modelLabel')}</FieldLabel>
            <WorldModelField value={model} onChange={setModel} placeholder="@chat" offerRoles />
            <FieldDescription>{t('wizard.modelHint')}</FieldDescription>
          </Field>
        </FieldGroup>

        <SettingRow
          className="border-t"
          title={t('wizard.useLlmTitle')}
          description={t('wizard.useLlm')}
          control={
            <Switch checked={useLlm && llmAvailable} disabled={!llmAvailable} onCheckedChange={setUseLlm} />
          }
        />
      </Section>

      <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
        <CollapsibleTrigger
          render={
            <button
              type="button"
              className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            />
          }
        >
          <IconChevronDown className={cn('size-3.5 transition-transform', !moreOpen && '-rotate-90')} />
          {t('wizard.more')}
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-4">
          <FieldGroup>
            <Field>
              <FieldLabel>{t('wizard.templateLabel')}</FieldLabel>
              <Select
                items={templateOptions}
                value={template}
                onValueChange={(next) => {
                  const picked = TEMPLATES.find((item) => item === next)
                  if (picked) setTemplate(picked)
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {templateOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        <OptionText>{opt.label}</OptionText>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldDescription>{t(`templates.${template}_desc`)}</FieldDescription>
            </Field>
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
          </FieldGroup>
        </CollapsibleContent>
      </Collapsible>

      <div className="flex items-center justify-between gap-2 border-t pt-4">
        {onCancel ? (
          <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
            <IconArrowLeft />
            {t('page.cancel')}
          </Button>
        ) : (
          <span />
        )}
        <Button size="sm" onClick={handleGenerate} disabled={busy}>
          {busy ? <Spinner /> : <IconSparkles />}
          {busy ? t('wizard.generating') : t('wizard.generateBtn')}
        </Button>
      </div>
    </div>
  )
}

function DraftEditor({ draft, onChange }: { draft: WorldDraft; onChange: (draft: WorldDraft) => void }) {
  const t = useTranslate('character-world')
  const [newItemName, setNewItemName] = React.useState('')
  const ownerName = (presetId?: string) =>
    draft.residents.find((r) => r.presetId === presetId)?.displayName ?? t('inspector.commonSpace')

  const addItem = () => {
    const owner = draft.residents[0]
    const name = newItemName.trim()
    if (!owner || !name) return
    onChange({
      ...draft,
      items: [
        ...draft.items,
        {
          id: `item_${Math.random().toString(36).slice(2, 9)}`,
          worldId: draft.id,
          ownerPresetId: owner.presetId,
          roomId: owner.homeRoomId,
          name,
          kind: 'personal',
          description: t('wizard.itemDefaultDescription', { name: owner.displayName }),
          tags: ['cozy', 'personal'],
          lureWeights: { cozy: 1.3 },
          createdAt: Date.now()
        }
      ]
    })
    setNewItemName('')
  }

  return (
    <>
      <Section
        title={t('wizard.stepReview')}
        actions={
          <Badge variant="secondary">{draft.usedLlm ? t('wizard.usedLlm') : t('wizard.usedTemplate')}</Badge>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel>{t('wizard.worldName')}</FieldLabel>
            <Input value={draft.name} onChange={(e) => onChange({ ...draft, name: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel>{t('wizard.description')}</FieldLabel>
            <Input value={draft.description} onChange={(e) => onChange({ ...draft, description: e.target.value })} />
          </Field>
        </FieldGroup>
      </Section>

      <Section title={`${t('wizard.editRooms')} · ${draft.rooms.length}`}>
        <div className="divide-y rounded-(--card-radius) border bg-card">
          {draft.rooms.map((room) => (
            <div key={room.id} className="space-y-2 px-4 py-3">
              <div className="flex items-center gap-2">
                <Input
                  className="h-8 max-w-60 font-medium"
                  aria-label={t('wizard.roomName')}
                  value={room.name}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      rooms: draft.rooms.map((r) => (r.id === room.id ? { ...r, name: e.target.value } : r))
                    })
                  }
                />
                <span className="text-xs text-muted-foreground">{ownerName(room.ownerPresetId)}</span>
                {!room.ownerPresetId && draft.rooms.length > 1 && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="ml-auto"
                    aria-label={t('wizard.removeRoom')}
                    onClick={() =>
                      onChange({
                        ...draft,
                        rooms: draft.rooms.filter((r) => r.id !== room.id),
                        objects: draft.objects.filter((o) => o.roomId !== room.id)
                      })
                    }
                  >
                    <IconTrash />
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {draft.objects
                  .filter((o) => o.roomId === room.id)
                  .map((obj) => (
                    <span
                      key={obj.id}
                      className="inline-flex items-center gap-1 rounded-md border bg-muted/30 px-2 py-0.5 text-xs"
                    >
                      <ObjectIcon name={obj.icon} className="size-3 text-muted-foreground" />
                      {obj.name}
                      <button
                        type="button"
                        aria-label={t('wizard.removeObject')}
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() => onChange({ ...draft, objects: draft.objects.filter((o) => o.id !== obj.id) })}
                      >
                        <IconX className="size-3" />
                      </button>
                    </span>
                  ))}
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title={`${t('wizard.editItems')} · ${draft.items.length}`}>
        <div className="divide-y rounded-(--card-radius) border bg-card">
          {draft.items.map((item) => (
            <div key={item.id} className="flex items-center gap-3 px-4 py-2 text-xs">
              <div className="min-w-0 flex-1">
                <div>
                  <span className="font-medium">{item.name}</span>
                  <span className="ml-2 text-muted-foreground">{ownerName(item.ownerPresetId)}</span>
                </div>
                <p className="truncate text-muted-foreground">{item.description}</p>
              </div>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t('inspector.removeItem')}
                onClick={() => onChange({ ...draft, items: draft.items.filter((i) => i.id !== item.id) })}
              >
                <IconTrash />
              </Button>
            </div>
          ))}
          <form
            className="flex items-center gap-2 px-4 py-2"
            onSubmit={(e) => {
              e.preventDefault()
              addItem()
            }}
          >
            <Input
              className="h-7 text-xs"
              placeholder={t('wizard.itemPlaceholder')}
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
            />
            <Button type="submit" size="xs" variant="outline" disabled={!newItemName.trim()}>
              <IconPlus />
              {t('wizard.addItem')}
            </Button>
          </form>
        </div>
      </Section>
    </>
  )
}
