import * as React from 'react'
import {
  Button,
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Spinner,
  Switch
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconPlus, IconRefresh, IconUserPlus } from '@tabler/icons-react'
import type { WorldMode } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'
import { WorldModelField } from './model-field'

export interface WorldSettingsSheetProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly state: CharacterWorldWebuiState
  readonly onRebuild: () => void
}

/**
 * Right-side Settings Sheet (ChatLuna native SettingRow + ModelPicker + Select).
 * Keeps advanced simulation knobs out of the daily companion workspace.
 */
export function WorldSettingsSheet({ open, onOpenChange, state, onRebuild }: WorldSettingsSheetProps) {
  const t = useTranslate('character-world')
  const { snapshot } = state
  const world = snapshot.world!

  const [mode, setMode] = React.useState<WorldMode>(world.settings.mode)
  const [model, setModel] = React.useState<string | undefined>(world.settings.model || '@chat')
  const [smallModel, setSmallModel] = React.useState<string | undefined>(world.settings.smallModel || '@small')
  const [idleFreezeDays, setIdleFreezeDays] = React.useState(String(world.settings.idleFreezeDays))
  const [dailyBudget, setDailyBudget] = React.useState(String(world.settings.dailyLlmBudgetPerResident))
  const [allowSearch, setAllowSearch] = React.useState(world.settings.allowAutonomousSearch)
  const [allowProactive, setAllowProactive] = React.useState(world.settings.allowProactiveShare)
  const [busy, setBusy] = React.useState(false)

  // Add furniture quick fields
  const [addRoomId, setAddRoomId] = React.useState(snapshot.rooms[0]?.id ?? '')
  const [addSpecKey, setAddSpecKey] = React.useState(state.objectSpecs[0]?.key ?? 'sofa')

  React.useEffect(() => {
    setMode(world.settings.mode)
    setModel(world.settings.model || '@chat')
    setSmallModel(world.settings.smallModel || '@small')
    setIdleFreezeDays(String(world.settings.idleFreezeDays))
    setDailyBudget(String(world.settings.dailyLlmBudgetPerResident))
    setAllowSearch(world.settings.allowAutonomousSearch)
    setAllowProactive(world.settings.allowProactiveShare)
  }, [world.settings])

  const availableToMoveIn = state.presets.filter((p) => !p.residentInWorld)

  const modeOptions = [
    { value: 'hybrid' as const, label: t('modes.hybrid') },
    { value: 'deterministic' as const, label: t('modes.deterministic') },
    { value: 'autonomous' as const, label: t('modes.autonomous') }
  ]

  const roomOptions = snapshot.rooms.map((r) => ({ value: r.id, label: r.name }))
  const specOptions = state.objectSpecs.map((s) => ({ value: s.key, label: `${s.name} (${s.pluginKind})` }))

  const handleSave = async () => {
    setBusy(true)
    try {
      await callAction('character-world.settings.update', {
        mode,
        model: model || '@chat',
        smallModel: smallModel || '@small',
        idleFreezeDays: Math.max(1, Number(idleFreezeDays) || 3),
        dailyLlmBudgetPerResident: Math.max(1, Number(dailyBudget) || 6),
        allowAutonomousSearch: allowSearch,
        allowProactiveShare: allowProactive
      })
      toast.success('配置已保存')
      onOpenChange(false)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleMoveIn = async (presetId: string) => {
    setBusy(true)
    try {
      const res = await callAction('character-world.resident.moveIn', { presetId })
      toast.success(`${res.displayName} 已入住`)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleAddObject = async () => {
    if (!addRoomId || !addSpecKey) return
    setBusy(true)
    try {
      await callAction('character-world.object.add', {
        roomId: addRoomId,
        specKey: addSpecKey,
        pos: { x: 24 + Math.round(Math.random() * 52), y: 30 + Math.round(Math.random() * 44) }
      })
      toast.success('已添置家具')
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex flex-col gap-0 p-0 sm:max-w-lg">
        <SheetHeader className="border-b p-4 pr-12">
          <SheetTitle>世界与日程设置</SheetTitle>
          <SheetDescription>配置模拟模式、规划模型、预算上限、居民入住与房间物件。</SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
          <Section title="模型与模拟模式">
            <div className="divide-y">
              <SettingRow
                title="运行模式"
                description="零 LLM 模式不消耗 Token；自主模式按预算上限后台探索。"
                control={
                  <div className="w-52">
                    <Select
                      items={modeOptions}
                      value={mode}
                      onValueChange={(next) => next && setMode(next)}
                    >
                      <SelectTrigger size="sm" className="w-full">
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
                  </div>
                }
              />
              <SettingRow
                title="主规划模型"
                description="用于每日日程规划与自主生活行动。"
                control={
                  <div className="w-52">
                    <WorldModelField value={model} onChange={setModel} placeholder="@chat" offerRoles />
                  </div>
                }
              />
              <SettingRow
                title="轻量微场景模型"
                description="用于多角色同居串门短互动。"
                control={
                  <div className="w-52">
                    <WorldModelField value={smallModel} onChange={setSmallModel} placeholder="@small" offerRoles />
                  </div>
                }
              />
            </div>
          </Section>

          <Section title="预算与防空转">
            <div className="divide-y">
              <SettingRow
                title={t('residents.idleFreezeDays')}
                description="超过该天数无人聊天时自动切回零 Token 确定性模拟。"
                control={
                  <Input
                    type="number"
                    min={1}
                    max={30}
                    className="h-8 w-20 text-right font-mono tabular-nums"
                    value={idleFreezeDays}
                    onChange={(e) => setIdleFreezeDays(e.target.value)}
                  />
                }
              />
              <SettingRow
                title={t('residents.dailyBudget')}
                description="自主模式下每位角色每天最多触发的后台 LLM 次数。"
                control={
                  <Input
                    type="number"
                    min={1}
                    max={50}
                    className="h-8 w-20 text-right font-mono tabular-nums"
                    value={dailyBudget}
                    onChange={(e) => setDailyBudget(e.target.value)}
                  />
                }
              />
              <SettingRow
                title={t('residents.allowSearch')}
                description="允许自主模式下通过电脑调用只读搜索并留存书签。"
                control={<Switch checked={allowSearch} onCheckedChange={setAllowSearch} />}
              />
              <SettingRow
                title={t('residents.allowProactive')}
                description="默认静默沉淀到家具；开启后高权重事件可主动发消息。"
                control={<Switch checked={allowProactive} onCheckedChange={setAllowProactive} />}
              />
            </div>
          </Section>

          {availableToMoveIn.length > 0 && (
            <Section title={t('residents.moveInTitle')}>
              <div className="flex flex-wrap gap-1.5">
                {availableToMoveIn.map((preset) => (
                  <Button
                    key={preset.id}
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => handleMoveIn(preset.id)}
                  >
                    <IconUserPlus />
                    {preset.name}
                  </Button>
                ))}
              </div>
            </Section>
          )}

          <Section title="添置房间家具">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-32 flex-1">
                <Select
                  items={roomOptions}
                  value={addRoomId}
                  onValueChange={(next) => next && setAddRoomId(next)}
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
              </div>
              <div className="min-w-36 flex-1">
                <Select
                  items={specOptions}
                  value={addSpecKey}
                  onValueChange={(next) => next && setAddSpecKey(next)}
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
              <Button size="sm" variant="outline" disabled={busy} onClick={handleAddObject}>
                <IconPlus />
                添置
              </Button>
            </div>
          </Section>

          <Section title="重建世界">
            <SettingRow
              title="重新进入初始化向导"
              description="重新选择模板、模型与入住角色并生成新草稿。"
              control={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false)
                    onRebuild()
                  }}
                >
                  <IconRefresh />
                  重建向导
                </Button>
              }
            />
          </Section>
        </div>

        <SheetFooter className="flex-row justify-end gap-2 border-t p-4">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button size="sm" onClick={handleSave} disabled={busy}>
            {busy && <Spinner />}
            {t('residents.saveSettings')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
