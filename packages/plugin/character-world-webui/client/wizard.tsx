import * as React from 'react'
import {
  Badge,
  Button,
  Checkbox,
  cn,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  EmptyState,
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
  Spinner,
  Switch
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import {
  IconCheck,
  IconChevronDown,
  IconHome,
  IconPlus,
  IconSparkles,
  IconTrash,
  IconX
} from '@tabler/icons-react'
import type { WorldDraft, WorldMode, WorldTemplate } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'
import { ObjectIcon } from './icons'
import { WorldModelField } from './model-field'

interface WizardProps {
  readonly state: CharacterWorldWebuiState
  readonly onCommitted?: () => void
  readonly onCancel?: () => void
}

export function WorldWizard({ state, onCommitted, onCancel }: WizardProps) {
  const t = useTranslate('character-world')
  const [selectedIds, setSelectedIds] = React.useState<string[]>(() =>
    state.presets.slice(0, 3).map((p) => p.id)
  )
  const [model, setModel] = React.useState<string | undefined>('@chat')
  const [mode, setMode] = React.useState<WorldMode>('hybrid')
  const [template, setTemplate] = React.useState<WorldTemplate>('shared_apartment')
  const [worldName, setWorldName] = React.useState('')
  const [customPrompt, setCustomPrompt] = React.useState('')
  const [useLlm, setUseLlm] = React.useState(state.hasLlm)
  const [moreOpen, setMoreOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<WorldDraft | undefined>(undefined)
  const [busy, setBusy] = React.useState(false)
  const [newItemName, setNewItemName] = React.useState('')

  const togglePreset = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const modeOptions = [
    { value: 'hybrid' as const, label: t('modes.hybrid') },
    { value: 'deterministic' as const, label: t('modes.deterministic') },
    { value: 'autonomous' as const, label: t('modes.autonomous') }
  ]

  const templateOptions = [
    { value: 'shared_apartment' as const, label: t('templates.shared_apartment') },
    { value: 'neighborhood' as const, label: t('templates.neighborhood') }
  ]

  const handleGenerate = async () => {
    setBusy(true)
    try {
      const generated = await callAction('character-world.draft.generate', {
        template,
        presetIds: selectedIds,
        mode,
        model: model || '@chat',
        useLlm: useLlm && state.hasLlm && mode !== 'deterministic',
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
      toast.success(t('wizard.commitBtn'))
      onCommitted?.()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start">
      {/* Left Column: 3 essential decisions + collapsible advanced options */}
      <div className="space-y-6 rounded-(--card-radius) border bg-card p-5">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-medium">{t('wizard.title')}</h2>
            {onCancel && (
              <Button variant="ghost" size="xs" onClick={onCancel}>
                返回
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{t('wizard.desc')}</p>
        </div>

        <FieldGroup>
          {/* 1. Model Picker (Native ChatLuna ModelPicker) */}
          <Field>
            <FieldLabel>规划模型</FieldLabel>
            <WorldModelField
              value={model}
              onChange={setModel}
              placeholder="@chat"
              offerRoles
            />
            <FieldDescription>
              用于首次按预设生成日程与房间草稿，及每日日程规划；零 LLM 模式下仅按需用于初始化。
            </FieldDescription>
          </Field>

          {/* 2. Mode Select */}
          <Field>
            <FieldLabel>{t('wizard.modeLabel')}</FieldLabel>
            <Select
              items={modeOptions}
              value={mode}
              onValueChange={(next) => next && setMode(next)}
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

          {/* 3. Character Presets */}
          <Field>
            <div className="flex items-center justify-between">
              <FieldLabel>{t('wizard.selectPresets')}</FieldLabel>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {selectedIds.length}
              </span>
            </div>
            {state.presets.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('wizard.noPresetsHint')}</p>
            ) : (
              <div className="max-h-52 divide-y overflow-y-auto rounded-lg border bg-background/50">
                {state.presets.map((preset) => {
                  const checked = selectedIds.includes(preset.id)
                  return (
                    <label
                      key={preset.id}
                      className={cn(
                        'flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm transition-colors hover:bg-muted/40',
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
        </FieldGroup>

        {/* Progressive disclosure: advanced options */}
        <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
          <CollapsibleTrigger
            render={
              <button
                type="button"
                className="flex w-full items-center justify-between border-t pt-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              />
            }
          >
            <span>更多选项（布局、名称、补充提示）</span>
            <IconChevronDown className={cn('size-3.5 transition-transform', moreOpen && 'rotate-180')} />
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-4">
            <FieldGroup>
              <Field>
                <FieldLabel>{t('wizard.templateLabel')}</FieldLabel>
                <Select
                  items={templateOptions}
                  value={template}
                  onValueChange={(next) => next && setTemplate(next)}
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
              <label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
                <span className="text-xs text-muted-foreground">初始化时使用 LLM 生成房间与私物</span>
                <Switch
                  size="sm"
                  checked={useLlm && state.hasLlm && mode !== 'deterministic'}
                  disabled={!state.hasLlm || mode === 'deterministic'}
                  onCheckedChange={setUseLlm}
                />
              </label>
            </FieldGroup>
          </CollapsibleContent>
        </Collapsible>

        <div className="flex items-center justify-end gap-2 border-t pt-4">
          <Button onClick={handleGenerate} disabled={busy} className="w-full">
            {busy ? <Spinner /> : <IconSparkles />}
            {draft ? '重新生成草稿' : t('wizard.generateBtn')}
          </Button>
        </div>
      </div>

      {/* Right Column: Live Editable Draft Preview */}
      <div className="space-y-5 rounded-(--card-radius) border bg-card p-5">
        {!draft ? (
          <EmptyState
            title="生成前预览"
            hint="在左侧确认模型与入住角色后点击「生成世界草稿」，这里会列出房间、家具与角色私物供你微调后再正式落库。"
            actions={
              <Button variant="outline" size="sm" onClick={handleGenerate} disabled={busy}>
                <IconHome />
                立即生成预览
              </Button>
            }
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2">
                  <Input
                    className="h-8 max-w-64 font-medium"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                  <Badge variant="secondary">
                    {draft.usedLlm ? '模型生成' : '模板生成'}
                  </Badge>
                </div>
                <Input
                  className="h-7 text-xs text-muted-foreground"
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                />
              </div>
              <Button size="sm" onClick={handleCommit} disabled={busy}>
                {busy ? <Spinner /> : <IconCheck />}
                {t('wizard.commitBtn')}
              </Button>
            </div>

            <Section title={`${t('wizard.editRooms')}（${draft.rooms.length}）`}>
              <div className="divide-y rounded-lg border">
                {draft.rooms.map((room) => {
                  const objs = draft.objects.filter((o) => o.roomId === room.id)
                  return (
                    <div key={room.id} className="space-y-2 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <Input
                          className="h-7 max-w-52 text-sm font-medium"
                          value={room.name}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              rooms: draft.rooms.map((r) => (r.id === room.id ? { ...r, name: e.target.value } : r))
                            })
                          }
                        />
                        <div className="flex items-center gap-1.5">
                          <Badge variant={room.ownerPresetId ? 'secondary' : 'outline'}>
                            {room.ownerPresetId ?? '公共区'}
                          </Badge>
                          {!room.ownerPresetId && draft.rooms.length > 1 && (
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              onClick={() =>
                                setDraft({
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
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {objs.map((obj) => (
                          <span
                            key={obj.id}
                            className="inline-flex items-center gap-1 rounded-md border bg-muted/30 px-2 py-0.5 text-xs text-foreground"
                          >
                            <ObjectIcon name={obj.icon} className="size-3 text-muted-foreground" />
                            <span>{obj.name}</span>
                            <button
                              type="button"
                              aria-label="移除家具"
                              className="text-muted-foreground hover:text-foreground"
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  objects: draft.objects.filter((o) => o.id !== obj.id)
                                })
                              }
                            >
                              <IconX className="size-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            </Section>

            <Section
              title={`${t('wizard.editItems')}（${draft.items.length}）`}
              actions={
                <div className="flex items-center gap-1.5">
                  <Input
                    className="h-7 w-40 text-xs"
                    placeholder="添加房间小物…"
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                  />
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!newItemName.trim()}
                    onClick={() => {
                      const owner = draft.residents[0]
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
                            description: `${owner.displayName}的房间小物`,
                            tags: ['cozy', 'personal'],
                            lureWeights: { cozy: 1.3 },
                            createdAt: Date.now()
                          }
                        ]
                      })
                      setNewItemName('')
                    }}
                  >
                    <IconPlus />
                    添加
                  </Button>
                </div>
              }
            >
              <div className="divide-y rounded-lg border">
                {draft.items.map((item) => {
                  const owner = draft.residents.find((r) => r.presetId === item.ownerPresetId)
                  return (
                    <div key={item.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-foreground">{item.name}</span>
                        {owner && <span className="ml-2 text-muted-foreground">{owner.displayName}</span>}
                        <p className="truncate text-muted-foreground">{item.description}</p>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => setDraft({ ...draft, items: draft.items.filter((i) => i.id !== item.id) })}
                      >
                        <IconTrash />
                      </Button>
                    </div>
                  )
                })}
              </div>
            </Section>
          </>
        )}
      </div>
    </div>
  )
}
