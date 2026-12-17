import * as React from 'react'
import {
  Badge,
  Button,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  Switch
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconHeartHandshake, IconSparkles, IconUserPlus } from '@tabler/icons-react'
import type { WorldMode, WorldNeedKey } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'

const NEED_LIST: readonly WorldNeedKey[] = ['energy', 'mood', 'social', 'curiosity', 'creativity', 'comfort']

export function ResidentsView({ state }: { readonly state: CharacterWorldWebuiState }) {
  const t = useTranslate('character-world')
  const { snapshot } = state
  const world = snapshot.world!
  const [busy, setBusy] = React.useState(false)

  // Editable settings synced with world.settings
  const [mode, setMode] = React.useState<WorldMode>(world.settings.mode)
  const [idleFreezeDays, setIdleFreezeDays] = React.useState(String(world.settings.idleFreezeDays))
  const [dailyBudget, setDailyBudget] = React.useState(String(world.settings.dailyLlmBudgetPerResident))
  const [allowSearch, setAllowSearch] = React.useState(world.settings.allowAutonomousSearch)
  const [allowProactive, setAllowProactive] = React.useState(world.settings.allowProactiveShare)

  React.useEffect(() => {
    setMode(world.settings.mode)
    setIdleFreezeDays(String(world.settings.idleFreezeDays))
    setDailyBudget(String(world.settings.dailyLlmBudgetPerResident))
    setAllowSearch(world.settings.allowAutonomousSearch)
    setAllowProactive(world.settings.allowProactiveShare)
  }, [world.settings])

  const availableToMoveIn = state.presets.filter((p) => !p.residentInWorld)

  const handleTriggerAutonomous = async (presetId: string) => {
    setBusy(true)
    try {
      const res = await callAction('character-world.autonomous.trigger', { presetId })
      if (res.ran) {
        toast.success(`已触发自主行动：${res.action}`)
      } else {
        toast.info(`未执行：${res.reason ?? 'idle'}`)
      }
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
      toast.success(`${res.displayName} 已搬进世界！`)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleSaveSettings = async () => {
    setBusy(true)
    try {
      await callAction('character-world.settings.update', {
        mode,
        idleFreezeDays: Math.max(1, Number(idleFreezeDays) || 3),
        dailyLlmBudgetPerResident: Math.max(1, Number(dailyBudget) || 6),
        allowAutonomousSearch: allowSearch,
        allowProactiveShare: allowProactive
      })
      toast.success('世界模拟配置已更新')
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6 py-4">
      {/* Residents Grid */}
      <div className="grid gap-4 md:grid-cols-2">
        {snapshot.residents.map((res) => {
          const room = snapshot.rooms.find((r) => r.id === res.currentRoomId)
          const pending = res.pendingShares.filter((s) => !s.sharedAt)
          return (
            <div key={res.presetId} className="space-y-3 rounded-xl border bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className="flex size-9 items-center justify-center rounded-full text-sm font-bold text-white"
                    style={{ backgroundColor: res.avatarColor }}
                  >
                    {res.displayName.slice(0, 1)}
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{res.displayName}</span>
                      <Badge variant="secondary">{res.mood}</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {room?.name ?? '房间'} · {res.activity}
                    </div>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !state.hasLlm}
                  onClick={() => handleTriggerAutonomous(res.presetId)}
                >
                  <IconSparkles className="mr-1 size-3.5" />
                  {t('residents.triggerAutonomous')}
                </Button>
              </div>

              {/* 6 Needs Bars */}
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-1">
                {NEED_LIST.map((key) => {
                  const val = Math.round(res.needs[key])
                  return (
                    <div key={key} className="space-y-0.5">
                      <div className="flex justify-between text-[11px] text-muted-foreground">
                        <span>{t(`needs.${key}`)}</span>
                        <span>{val}</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{ width: `${Math.max(4, Math.min(100, val))}%` }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Active Thoughts */}
              {res.thoughts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {res.thoughts.slice(0, 4).map((thought) => (
                    <Badge key={thought.id} variant="outline" className="text-[11px]">
                      {thought.valence >= 0 ? '✦ ' : '• '}
                      {thought.label}
                    </Badge>
                  ))}
                </div>
              )}

              {/* Pending Shares */}
              {pending.length > 0 && (
                <div className="rounded-lg border border-dashed bg-muted/30 p-2.5 text-xs">
                  <div className="font-medium text-muted-foreground">{t('residents.pendingShares')}</div>
                  <ul className="mt-1 space-y-0.5 text-foreground">
                    {pending.slice(0, 3).map((share) => (
                      <li key={share.id}>· {share.summary}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Move-in additional presets */}
      {availableToMoveIn.length > 0 && (
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex items-center gap-2 font-medium">
            <IconUserPlus className="size-4 text-primary" />
            <span>{t('residents.moveInTitle')}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {availableToMoveIn.map((preset) => (
              <Button
                key={preset.id}
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => handleMoveIn(preset.id)}
              >
                + {preset.name} ({t('residents.moveInBtn')})
              </Button>
            ))}
          </div>
        </div>
      )}

      {/* Co-Living Relations */}
      {snapshot.relations.length > 0 && (
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex items-center gap-2 font-medium">
            <IconHeartHandshake className="size-4 text-primary" />
            <span>{t('residents.relationsTitle')}</span>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {snapshot.relations.map((rel) => {
              const a = snapshot.residents.find((r) => r.presetId === rel.presetA)
              const b = snapshot.residents.find((r) => r.presetId === rel.presetB)
              return (
                <div key={rel.id} className="space-y-1.5 rounded-lg border bg-background/60 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">
                      {a?.displayName ?? rel.presetA} ↔ {b?.displayName ?? rel.presetB}
                    </span>
                    <Badge variant="secondary">{rel.label} · {Math.round(rel.affinity)}</Badge>
                  </div>
                  {rel.sharedMemories.length > 0 && (
                    <p className="text-muted-foreground">共同回忆：{rel.sharedMemories[0]}</p>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* World Simulation Settings */}
      <div className="space-y-4 rounded-xl border bg-card p-4">
        <div className="font-medium">{t('residents.settingsTitle')}</div>
        <div className="flex flex-wrap gap-2">
          {(['deterministic', 'hybrid', 'autonomous'] as const).map((m) => (
            <Button
              key={m}
              size="sm"
              variant={mode === m ? 'default' : 'outline'}
              onClick={() => setMode(m)}
            >
              {t(`modes.${m}`)}
            </Button>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel>{t('residents.idleFreezeDays')}</FieldLabel>
            <Input type="number" min={1} max={30} value={idleFreezeDays} onChange={(e) => setIdleFreezeDays(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel>{t('residents.dailyBudget')}</FieldLabel>
            <Input type="number" min={1} max={50} value={dailyBudget} onChange={(e) => setDailyBudget(e.target.value)} />
          </Field>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">{t('residents.allowSearch')}</div>
              <FieldDescription>在自由时间由角色偷偷调用只读 web_search 探索感兴趣的话题并留存书签。</FieldDescription>
            </div>
            <Switch checked={allowSearch} onCheckedChange={setAllowSearch} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">{t('residents.allowProactive')}</div>
              <FieldDescription>关闭时所有发现静默沉淀在房间家具里，等下次聊天时自然提起。</FieldDescription>
            </div>
            <Switch checked={allowProactive} onCheckedChange={setAllowProactive} />
          </div>
        </div>

        <div className="flex justify-end">
          <Button onClick={handleSaveSettings} disabled={busy}>
            {t('residents.saveSettings')}
          </Button>
        </div>
      </div>
    </div>
  )
}
