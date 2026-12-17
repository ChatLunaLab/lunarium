import * as React from 'react'
import { useNavigate } from 'react-router'
import {
  Badge,
  Button,
  cn,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Facts,
  Section,
  Separator,
  Spinner
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import {
  IconChevronDown,
  IconExternalLink,
  IconGift,
  IconSparkles,
  IconTrash,
  IconX
} from '@tabler/icons-react'
import type { WorldNeedKey, WorldObject, WorldScheduleBlock } from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from '../src/types'
import { ObjectIcon } from './icons'

export type InspectorTarget =
  | { readonly kind: 'resident'; readonly presetId: string }
  | { readonly kind: 'object'; readonly objectId: string }
  | { readonly kind: 'room'; readonly roomId: string }
  | { readonly kind: 'block'; readonly presetId: string; readonly block: WorldScheduleBlock }

const NEED_KEYS: readonly WorldNeedKey[] = ['energy', 'mood', 'social', 'curiosity', 'creativity', 'comfort']

export interface WorldInspectorProps {
  readonly state: CharacterWorldWebuiState
  readonly target: InspectorTarget
  readonly onReset: () => void
  readonly onOpenGift: (presetId: string) => void
  readonly onSelectObject: (obj: WorldObject) => void
}

/**
 * Persistent right-side inspector (matches schedule-webui / Linear / Apple Home master-detail split).
 * Shows human-legible presence first; raw needs/telemetry tucked cleanly into a collapsible Facts table.
 */
export function WorldInspector({
  state,
  target,
  onReset,
  onOpenGift,
  onSelectObject
}: WorldInspectorProps) {
  const t = useTranslate('character-world')
  const navigate = useNavigate()
  const { snapshot } = state
  const [busy, setBusy] = React.useState(false)
  const [telemetryOpen, setTelemetryOpen] = React.useState(false)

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

  const handleTriggerAutonomous = async (presetId: string) => {
    setBusy(true)
    try {
      const res = await callAction('character-world.autonomous.trigger', { presetId })
      if (res.ran) toast.success(`已执行自主行动：${res.action}`)
      else toast.info(`未触发：${res.reason ?? 'idle'}`)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteItem = async (itemId: string) => {
    try {
      await callAction('character-world.item.delete', { itemId })
      toast.success('已移除物品')
    } catch (error) {
      toast.error(apiErrorMessage(error))
    }
  }

  // 1. Smart Object Inspector
  if (target.kind === 'object') {
    const obj = snapshot.objects.find((o) => o.id === target.objectId)
    if (!obj) return null
    const room = snapshot.rooms.find((r) => r.id === obj.roomId)
    const items = snapshot.items
      .filter(
        (i) =>
          i.objectId === obj.id ||
          (obj.pluginKind === 'computer' && i.kind === 'bookmark') ||
          ((obj.pluginKind === 'album' || obj.pluginKind === 'easel') && (i.kind === 'artwork' || i.kind === 'postcard')) ||
          (obj.pluginKind === 'diary' && i.kind === 'note')
      )
      .slice(0, 8)
    const events = snapshot.events
      .filter(
        (e) =>
          e.objectId === obj.id ||
          (obj.pluginKind === 'calendar' && (e.kind === 'schedule' || e.kind === 'plan'))
      )
      .slice(0, 8)

    return (
      <div className="space-y-4 rounded-(--card-radius) border bg-card p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <ObjectIcon name={obj.icon} className="size-4 text-muted-foreground" />
            <h3 className="text-sm font-medium">{obj.name}</h3>
          </div>
          <Button variant="ghost" size="icon-xs" onClick={onReset} aria-label="关闭检查器">
            <IconX />
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">{obj.description}</p>

        <Facts
          rows={[
            room ? { label: '所在房间', value: room.name } : false,
            { label: '实体类型', value: obj.pluginKind },
            obj.pluginId ? { label: '关联插件', value: <span className="font-mono text-xs">{obj.pluginId}</span> } : false
          ]}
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
              让 {res.displayName} 使用
            </Button>
          ))}
          {obj.uiRoute && (
            <Button size="xs" variant="ghost" onClick={() => void navigate(obj.uiRoute!)}>
              <IconExternalLink />
              打开插件页
            </Button>
          )}
        </div>

        {items.length > 0 && (
          <>
            <Separator />
            <Section title={`关联物品与书签（${items.length}）`}>
              <div className="divide-y rounded-lg border">
                {items.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-2 px-2.5 py-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{item.name}</div>
                      <div className="line-clamp-2 text-muted-foreground">{item.description}</div>
                    </div>
                    <Button variant="ghost" size="icon-xs" onClick={() => handleDeleteItem(item.id)}>
                      <IconTrash />
                    </Button>
                  </div>
                ))}
              </div>
            </Section>
          </>
        )}

        <Separator />
        <Section title={`近期记录（${events.length}）`}>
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

  // 2. Room Inspector
  if (target.kind === 'room') {
    const room = snapshot.rooms.find((r) => r.id === target.roomId)
    if (!room) return null
    const objects = snapshot.objects.filter((o) => o.roomId === room.id)
    const items = snapshot.items.filter((i) => i.roomId === room.id)
    const occupants = snapshot.residents.filter((r) => r.currentRoomId === room.id)

    return (
      <div className="space-y-4 rounded-(--card-radius) border bg-card p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-medium">{room.name}</h3>
          <Button variant="ghost" size="icon-xs" onClick={onReset} aria-label="返回角色概览">
            <IconX />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{room.description}</p>
        <Facts
          rows={[
            { label: '归属', value: room.ownerPresetId ?? '公共空间' },
            { label: '当前在场', value: occupants.length > 0 ? occupants.map((o) => o.displayName).join('、') : '无人' },
            { label: '物件数量', value: `${objects.length} 件家具 · ${items.length} 件小物` }
          ]}
        />
        <Separator />
        <Section title="房间物件">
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
                <span className="text-muted-foreground">{obj.pluginKind}</span>
              </button>
            ))}
          </div>
        </Section>
      </div>
    )
  }

  // 3. Schedule Block Inspector
  if (target.kind === 'block') {
    const { block } = target
    return (
      <div className="space-y-4 rounded-(--card-radius) border bg-card p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-medium">{block.activity}</h3>
          <Button variant="ghost" size="icon-xs" onClick={onReset} aria-label="返回角色概览">
            <IconX />
          </Button>
        </div>
        <Facts
          rows={[
            { label: '时段', value: <span className="font-mono tabular-nums">{block.start} – {block.end}</span> },
            { label: '类型', value: block.kind },
            { label: '心情基线', value: block.mood },
            block.detail ? { label: '备注', value: block.detail } : false
          ]}
        />
      </div>
    )
  }

  // 4. Default: Calm Resident Presence Inspector (human-legible first, raw telemetry collapsible)
  const resident = snapshot.residents.find((r) => r.presetId === target.presetId) ?? snapshot.residents[0]
  if (!resident) return null
  const room = snapshot.rooms.find((r) => r.id === resident.currentRoomId)
  const pending = resident.pendingShares.filter((s) => !s.sharedAt)
  const items = snapshot.items.filter((i) => i.ownerPresetId === resident.presetId).slice(0, 6)

  return (
    <div className="space-y-4 rounded-(--card-radius) border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-full bg-primary/15 text-sm font-medium text-primary">
            {resident.displayName.slice(0, 1)}
          </span>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{resident.displayName}</div>
            <div className="truncate text-xs text-muted-foreground">
              {room?.name ?? '房间'} · {resident.activity}
            </div>
          </div>
        </div>
        <Badge variant="secondary">{resident.mood}</Badge>
      </div>

      {resident.activityDetail && (
        <p className="text-xs text-muted-foreground">{resident.activityDetail}</p>
      )}

      <div className="flex flex-wrap gap-1.5">
        <Button size="xs" variant="outline" onClick={() => onOpenGift(resident.presetId)}>
          <IconGift />
          放置小物
        </Button>
        {state.hasLlm && (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => handleTriggerAutonomous(resident.presetId)}
          >
            {busy ? <Spinner /> : <IconSparkles />}
            自主行动一次
          </Button>
        )}
      </div>

      {pending.length > 0 && (
        <>
          <Separator />
          <Section title="待聊天分享的见闻">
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
          <Section title={`房间小物（${items.length}）`}>
            <div className="divide-y rounded-lg border">
              {items.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                  <span className="truncate font-medium">{item.name}</span>
                  <span className="shrink-0 text-muted-foreground">{item.kind}</span>
                </div>
              ))}
            </div>
          </Section>
        </>
      )}

      {/* Raw numeric telemetry & thoughts tucked cleanly into collapsible Facts */}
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
          <span>状态指标与心境</span>
          <IconChevronDown className={cn('size-3.5 transition-transform', telemetryOpen && 'rotate-180')} />
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-3 pt-3">
          <Facts
            rows={NEED_KEYS.map((key) => ({
              label: t(`needs.${key}`),
              value: <span className="font-mono tabular-nums">{Math.round(resident.needs[key])} / 100</span>
            }))}
          />
          {resident.thoughts.length > 0 && (
            <div className="space-y-1 text-xs text-muted-foreground">
              {resident.thoughts.slice(0, 4).map((thought) => (
                <div key={thought.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">{thought.label}</span>
                  <span className="font-mono tabular-nums">
                    {thought.valence >= 0 ? `+${thought.valence}` : thought.valence}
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
