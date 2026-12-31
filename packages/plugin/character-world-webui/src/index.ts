import type { Context } from 'cordis'
import Schema from 'schemastery'
import { ApiError } from '@chatluna/server'
import type {} from '@chatluna/ai-runtime'
import type {} from '@chatluna/core'
import type {} from '@chatluna/ui-server'
import {
  BUILTIN_OBJECT_SPECS,
  DEFAULT_WORLD_SETTINGS,
  type WorldDraft,
  type WorldObjectBinding,
  type WorldRoom
} from 'chatluna-plugin-character-world'
import { buildWorldSettingsSchema, formValueToSettingsPatch, settingsToFormValue } from './schema'
import type { CharacterWorldWebuiState } from './types'

export * from './types'

export const name = 'chatluna-character-world-webui'
export const inject = ['chatluna:character_world', 'chatluna:webui']

const GenerateDraftSchema = Schema.object({
  template: Schema.union([Schema.const('shared_apartment' as const), Schema.const('neighborhood' as const)]).default(
    'shared_apartment'
  ),
  presetIds: Schema.array(Schema.string()).default([]),
  mode: Schema.union([
    Schema.const('deterministic' as const),
    Schema.const('hybrid' as const),
    Schema.const('autonomous' as const)
  ]).optional(),
  useLlm: Schema.boolean().default(true),
  model: Schema.string().optional(),
  worldName: Schema.string().optional(),
  customPrompt: Schema.string().optional()
})

const PlanApplySchema = Schema.object({
  presetId: Schema.string().min(1).required(),
  at: Schema.string().min(1).required(),
  activity: Schema.string().min(1).required(),
  kind: Schema.union([
    Schema.const('free' as const),
    Schema.const('busy' as const),
    Schema.const('sleep' as const),
    Schema.const('outing' as const)
  ]).default('free'),
  mood: Schema.string().optional()
})

const ObjectBindingSchema = Schema.object({
  mode: Schema.union([
    Schema.const('device' as const),
    Schema.const('tool' as const),
    Schema.const('simulator' as const),
    Schema.const('rule' as const),
    Schema.const('disabled' as const)
  ]).required(),
  driverId: Schema.string().optional(),
  toolName: Schema.string().optional(),
  simModel: Schema.string().optional(),
  simPrompt: Schema.string().optional(),
  fallbackMode: Schema.union([
    Schema.const('simulator' as const),
    Schema.const('rule' as const),
    Schema.const('disabled' as const)
  ]).optional()
})

const ObjectInteractSchema = Schema.object({
  presetId: Schema.string().min(1).required(),
  roomId: Schema.string().min(1).required(),
  objectId: Schema.string().optional(),
  note: Schema.string().optional(),
  forceWake: Schema.boolean().optional()
})

const ObjectAddSchema = Schema.object({
  roomId: Schema.string().min(1).required(),
  specKey: Schema.string().min(1).required(),
  name: Schema.string().optional(),
  description: Schema.string().optional(),
  binding: ObjectBindingSchema.optional()
})

const ObjectConfigureSchema = Schema.object({
  objectId: Schema.string().min(1).required(),
  name: Schema.string().optional(),
  description: Schema.string().optional(),
  binding: ObjectBindingSchema.optional()
})

const DeliveryOrderSchema = Schema.object({
  presetId: Schema.string().min(1).required(),
  dish: Schema.string().min(1).required(),
  shop: Schema.string().optional(),
  note: Schema.string().optional(),
  etaMin: Schema.number().optional(),
  wakeIfAsleep: Schema.boolean().optional()
})

const GiftItemSchema = Schema.object({
  presetId: Schema.string().min(1).required(),
  name: Schema.string().min(1).required(),
  description: Schema.string().optional(),
  roomId: Schema.string().optional(),
  objectId: Schema.string().optional(),
  tags: Schema.array(Schema.string()).optional()
})

export const CalendarEntrySchema = Schema.object({
  presetId: Schema.string().min(1).optional(),
  title: Schema.string().min(1).max(160).optional(),
  description: Schema.string().max(2000).optional(),
  date: Schema.string().min(1).optional(),
  kind: Schema.union(['holiday', 'birthday', 'anniversary', 'plan', 'reminder', 'milestone'] as const).optional(),
  recurrence: Schema.union(['none', 'yearly', 'monthly', 'weekly'] as const).optional(),
  time: Schema.string().optional(),
  endTime: Schema.string().optional(),
  completed: Schema.boolean().optional(),
  tags: Schema.array(Schema.string().max(40)).max(16).optional()
})

const EventKindSchema = Schema.union([
  'activity',
  'visit',
  'social',
  'discovery',
  'diary',
  'draw',
  'search',
  'voice',
  'memory',
  'gift',
  'plan',
  'schedule',
  'offline_summary',
  'meal',
  'delivery',
  'wakeup',
  'group_lurk',
  'custom_heartbeat',
  'calendar',
  'dream',
  'gift_exchange',
  'schedule_fire',
  'channel_pulse',
  'milestone',
  'thread_progress',
  'hearsay',
  'health',
  'recap',
  'chore',
  'garden',
  'incident',
  'note',
  'gathering',
  'wish'
] as const)

export const TimelineQuerySchema = Schema.object({
  presetId: Schema.string().optional(),
  roomId: Schema.string().optional(),
  day: Schema.string().optional(),
  fromDay: Schema.string().optional(),
  toDay: Schema.string().optional(),
  search: Schema.string().max(200).optional(),
  kind: EventKindSchema.optional(),
  kinds: Schema.array(EventKindSchema).max(34).optional(),
  offset: Schema.natural().default(0),
  limit: Schema.natural().min(1).max(200).default(80)
})

export const ThreadSchema = Schema.object({
  id: Schema.string().optional(),
  title: Schema.string().min(1).max(80).optional(),
  kind: Schema.union(['reading', 'creative', 'curiosity', 'cooking', 'social', 'craft'] as const).optional(),
  status: Schema.union(['active', 'completed', 'paused'] as const).optional(),
  progress: Schema.number().min(0).max(100).optional(),
  lastStepNote: Schema.string().max(2000).optional()
})

const OutfitSchema = Schema.object({
  presetId: Schema.string().min(1).required(),
  label: Schema.string().min(1).max(60).required(),
  tags: Schema.array(Schema.string().max(24)).max(8).optional()
})

export function apply(ctx: Context): void {
  const worldSvc = ctx.chatluna.character_world
  const webui = ctx.chatluna.webui

  webui.addEntry({
    baseUrl: import.meta.url,
    source: '../client/index.ts',
    bundle: '../dist/client.js'
  })

  webui.state('character-world.state', {
    refreshOn: ['chatluna-world/change'],
    async get(): Promise<CharacterWorldWebuiState> {
      await worldSvc.ready()
      await worldSvc.listChannels()
      const snapshot = worldSvc.snapshot()
      const availableTools = worldSvc.listAvailableTools()
      const boundChannels = await worldSvc.listBoundChannels()
      const formVal = settingsToFormValue(snapshot.world?.settings ?? DEFAULT_WORLD_SETTINGS)
      return {
        snapshot,
        presets: worldSvc.listPresets(),
        hasDatabase: ctx.get('database') !== undefined,
        hasLlm: ctx.get('chatluna:extract') !== undefined,
        availableTools,
        drivers: worldSvc.listObjectDrivers(),
        boundChannels,
        settingsSchema: buildWorldSettingsSchema(availableTools, boundChannels),
        settingsValue: { ...formVal },
        objectSpecs: BUILTIN_OBJECT_SPECS.map((spec) => ({
          key: spec.key,
          name: spec.name,
          icon: spec.icon,
          description: spec.description,
          pluginKind: spec.pluginKind
        }))
      }
    }
  })

  webui.action('character-world.draft.generate', { input: GenerateDraftSchema }, async (input) =>
    worldSvc.generateDraft(input)
  )

  webui.action(
    'character-world.draft.commit',
    { input: Schema.object({ draft: Schema.any().required() }) },
    async (input) => {
      const draft: WorldDraft | undefined = input.draft
      if (!draft || !Array.isArray(draft.rooms) || !Array.isArray(draft.residents)) {
        throw new ApiError('BAD_REQUEST', 'Invalid world draft payload')
      }
      return worldSvc.commitDraft(draft)
    }
  )

  webui.action(
    'character-world.tick',
    {
      input: Schema.object({
        allowAutonomous: Schema.boolean().default(false),
        forceStep: Schema.boolean().optional()
      })
    },
    async (input) =>
      worldSvc.tick(Date.now(), {
        allowAutonomous: input.allowAutonomous,
        forceStep: input.forceStep
      })
  )

  webui.action(
    'character-world.advance',
    { input: Schema.object({ minutes: Schema.number().default(30) }) },
    async (input) => worldSvc.advanceTime(input.minutes)
  )

  webui.action(
    'character-world.autonomous.trigger',
    {
      input: Schema.object({
        presetId: Schema.string().min(1).required(),
        customActionId: Schema.string().optional()
      })
    },
    async (input) => {
      const res = await worldSvc.triggerAutonomous(input.presetId, {
        customActionId: input.customActionId
      })
      return { ran: res.ran, action: res.action, reason: res.reason }
    }
  )

  webui.action(
    'character-world.resident.wakeUp',
    {
      input: Schema.object({
        presetId: Schema.string().min(1).required(),
        style: Schema.union([
          Schema.const('gentle' as const),
          Schema.const('abrupt' as const),
          Schema.const('chat' as const),
          Schema.const('delivery' as const),
          Schema.const('natural' as const)
        ]).default('gentle'),
        message: Schema.string().optional()
      })
    },
    async (input) =>
      worldSvc.wakeUpResident(input.presetId, {
        style: input.style,
        message: input.message
      })
  )

  webui.action(
    'character-world.resident.sleep',
    { input: Schema.object({ presetId: Schema.string().min(1).required() }) },
    async (input) => worldSvc.sendBackToSleep(input.presetId)
  )

  webui.action(
    'character-world.resident.rerollActivity',
    { input: Schema.object({ presetId: Schema.string().min(1).required() }) },
    async (input) => {
      const res = await worldSvc.rerollActivity(input.presetId)
      return { ok: res.ok, message: res.message }
    }
  )

  webui.action('character-world.delivery.order', { input: DeliveryOrderSchema }, async (input) =>
    worldSvc.orderDelivery({ ...input, orderedBy: 'user' })
  )

  webui.action(
    'character-world.schedule.regenerate',
    {
      input: Schema.object({
        presetId: Schema.string().min(1).required(),
        forceLlm: Schema.boolean().default(true)
      })
    },
    async (input) => worldSvc.regenerateSchedule(input.presetId, input.forceLlm)
  )

  webui.action(
    'character-world.schedule.regenerateBlock',
    {
      input: Schema.object({
        presetId: Schema.string().min(1).required(),
        blockIndex: Schema.number().required(),
        forceLlm: Schema.boolean().default(true)
      })
    },
    async (input) => {
      const res = await worldSvc.regenerateScheduleBlock(input.presetId, input.blockIndex, input.forceLlm)
      return { ok: res.ok, message: res.message }
    }
  )

  webui.action(
    'character-world.schedule.updateBlock',
    {
      input: Schema.object({
        presetId: Schema.string().min(1).required(),
        blockIndex: Schema.number().required(),
        activity: Schema.string().optional(),
        kind: Schema.union([
          Schema.const('free' as const),
          Schema.const('busy' as const),
          Schema.const('sleep' as const),
          Schema.const('outing' as const)
        ]).optional(),
        mood: Schema.string().optional(),
        detail: Schema.string().optional()
      })
    },
    async (input) => {
      const res = await worldSvc.updateScheduleBlock(input.presetId, input.blockIndex, {
        activity: input.activity,
        kind: input.kind,
        mood: input.mood,
        detail: input.detail
      })
      return { ok: res.ok, message: res.message }
    }
  )

  webui.action('character-world.plan.apply', { input: PlanApplySchema }, async (input) => {
    const res = await worldSvc.applyPlan(input.presetId, {
      at: input.at,
      activity: input.activity,
      kind: input.kind,
      mood: input.mood,
      source: 'webui'
    })
    return { ok: res.ok, message: res.message }
  })

  webui.action(
    'character-world.object.inspect',
    {
      input: Schema.object({
        presetId: Schema.string().min(1).required(),
        objectId: Schema.string().min(1).required()
      })
    },
    async (input) => worldSvc.inspectObject(input.presetId, input.objectId)
  )

  webui.action('character-world.object.interact', { input: ObjectInteractSchema }, async (input) =>
    worldSvc.interactWithObject(input)
  )

  webui.action('character-world.object.configure', { input: ObjectConfigureSchema }, async (input) => {
    const binding: WorldObjectBinding | undefined = input.binding
    return worldSvc.configureObject(input.objectId, {
      name: input.name,
      description: input.description,
      binding
    })
  })

  webui.action(
    'character-world.object.delete',
    { input: Schema.object({ objectId: Schema.string().min(1).required() }) },
    async (input) => {
      await worldSvc.deleteObject(input.objectId)
      return { ok: true }
    }
  )

  webui.action(
    'character-world.object.clearBadge',
    { input: Schema.object({ objectId: Schema.string().min(1).required() }) },
    async (input) => {
      await worldSvc.clearObjectBadge(input.objectId)
      return { ok: true }
    }
  )

  webui.action('character-world.object.add', { input: ObjectAddSchema }, async (input) => worldSvc.addObject(input))

  webui.action('character-world.room.upsert', { input: Schema.any() }, async (input) => {
    const room: (Partial<WorldRoom> & { name?: string }) | undefined = input
    if (!room?.name?.trim()) throw new ApiError('BAD_REQUEST', 'Room name is required')
    return worldSvc.upsertRoom({ ...room, name: room.name.trim() })
  })

  webui.action(
    'character-world.room.regenerate',
    { input: Schema.object({ roomId: Schema.string().min(1).required() }) },
    async (input) => {
      const res = await worldSvc.regenerateRoom(input.roomId)
      return { ok: res.ok, message: res.message }
    }
  )

  webui.action('character-world.item.gift', { input: GiftItemSchema }, async (input) => worldSvc.giftItem(input))

  webui.action(
    'character-world.item.delete',
    { input: Schema.object({ itemId: Schema.string().min(1).required() }) },
    async (input) => {
      await worldSvc.deleteItem(input.itemId)
      return { ok: true }
    }
  )

  webui.action(
    'character-world.resident.moveIn',
    { input: Schema.object({ presetId: Schema.string().min(1).required() }) },
    async (input) => worldSvc.moveInPreset(input.presetId)
  )

  webui.action('character-world.settings.update', { input: Schema.any() }, async (input) => {
    const payload: Record<string, unknown> = input && typeof input === 'object' ? input : {}
    return worldSvc.updateSettings(formValueToSettingsPatch(payload))
  })

  webui.action(
    'character-world.calendar.list',
    { input: Schema.object({ presetId: Schema.string().optional() }) },
    async (input) => {
      await worldSvc.ready()
      return worldSvc.calendarEntries(input.presetId)
    }
  )
  webui.action(
    'character-world.calendar.month',
    { input: Schema.object({ presetId: Schema.string().optional(), month: Schema.string().optional() }) },
    async (input) => worldSvc.calendarMonth(input.month, input.presetId)
  )
  webui.action('character-world.calendar.create', { input: CalendarEntrySchema }, async (input) =>
    worldSvc.upsertCalendar(input)
  )
  webui.action(
    'character-world.calendar.update',
    { input: Schema.object({ id: Schema.string().min(1).required(), patch: CalendarEntrySchema.required() }) },
    async (input) => worldSvc.upsertCalendar({ ...input.patch, id: input.id })
  )
  webui.action(
    'character-world.calendar.delete',
    { input: Schema.object({ id: Schema.string().min(1).required() }) },
    async (input) => {
      await worldSvc.deleteCalendar(input.id)
      return { ok: true }
    }
  )
  webui.action(
    'character-world.channels.list',
    { input: Schema.object({ presetId: Schema.string().optional() }) },
    async (input) => worldSvc.listChannels(input.presetId)
  )
  webui.action(
    'character-world.channels.explore',
    {
      input: Schema.object({ presetId: Schema.string().min(1).required(), conversationKey: Schema.string().optional() })
    },
    async (input) => worldSvc.exploreGroups(input.presetId, input.conversationKey)
  )
  webui.action(
    'character-world.item.use',
    {
      input: Schema.object({ presetId: Schema.string().min(1).required(), itemId: Schema.string().min(1).required() })
    },
    async (input) => worldSvc.useItem(input.presetId, input.itemId)
  )
  webui.action(
    'character-world.item.transfer',
    {
      input: Schema.object({
        presetId: Schema.string().min(1).required(),
        recipientPresetId: Schema.string().min(1).required(),
        itemId: Schema.string().min(1).required()
      })
    },
    async (input) => worldSvc.transferItem(input.presetId, input.recipientPresetId, input.itemId)
  )
  webui.action('character-world.timeline.query', { input: TimelineQuerySchema }, async (input) => {
    await worldSvc.ready()
    return worldSvc.timeline(input)
  })
  webui.action(
    'character-world.analytics.get',
    { input: Schema.object({ windowDays: Schema.natural().min(1).max(30).default(7) }) },
    async (input) => {
      await worldSvc.ready()
      return worldSvc.analytics(Date.now(), input.windowDays)
    }
  )
  webui.action(
    'character-world.heartbeat.log',
    { input: Schema.object({ presetId: Schema.string().optional() }) },
    async (input) => {
      await worldSvc.ready()
      return worldSvc.heartbeatLog(input.presetId)
    }
  )
  webui.action(
    'character-world.resident.move',
    {
      input: Schema.object({
        presetId: Schema.string().min(1).required(),
        roomId: Schema.string().min(1).required(),
        note: Schema.string().max(200).optional()
      })
    },
    async (input) => worldSvc.moveResident(input.presetId, input.roomId, input.note)
  )
  webui.action(
    'character-world.resident.dream',
    { input: Schema.object({ presetId: Schema.string().min(1).required() }) },
    async (input) => worldSvc.dream(input.presetId)
  )
  webui.action(
    'character-world.thread.list',
    { input: Schema.object({ presetId: Schema.string().min(1).required() }) },
    async (input) => {
      await worldSvc.ready()
      return worldSvc.threads(input.presetId)
    }
  )
  webui.action(
    'character-world.thread.upsert',
    { input: Schema.object({ presetId: Schema.string().min(1).required(), thread: ThreadSchema.required() }) },
    async (input) => worldSvc.upsertThread(input.presetId, input.thread)
  )
  webui.action(
    'character-world.thread.progress',
    { input: Schema.object({ presetId: Schema.string().min(1).required() }) },
    async (input) => worldSvc.progressThread(input.presetId)
  )

  webui.action(
    'character-world.resident.life',
    { input: Schema.object({ presetId: Schema.string().min(1).required() }) },
    async (input) => {
      await worldSvc.ready()
      const context = worldSvc.lifeContext(input.presetId)
      if (!context) throw new ApiError('NOT_FOUND', 'Unknown resident')
      return context
    }
  )
  webui.action('character-world.outfit.wear', { input: OutfitSchema }, async (input) =>
    worldSvc.wearOutfit(input.presetId, input.label)
  )
  webui.action('character-world.wardrobe.save', { input: OutfitSchema }, async (input) =>
    worldSvc.saveWardrobe(input.presetId, input.label, input.tags)
  )
  webui.action('character-world.wardrobe.remove', { input: OutfitSchema }, async (input) =>
    worldSvc.removeFromWardrobe(input.presetId, input.label)
  )
  webui.action(
    'character-world.phase.start',
    {
      input: Schema.object({
        presetId: Schema.string().min(1).required(),
        title: Schema.string().min(1).max(20).required(),
        note: Schema.string().max(80).optional(),
        fromDay: Schema.string().optional(),
        toDay: Schema.string().min(1).required(),
        focus: Schema.union(['busy', 'free'] as const).default('free')
      })
    },
    async (input) => worldSvc.startPhase(input.presetId, input)
  )
  webui.action(
    'character-world.phase.end',
    { input: Schema.object({ presetId: Schema.string().min(1).required(), id: Schema.string().min(1).required() }) },
    async (input) => {
      await worldSvc.endPhase(input.presetId, input.id)
      return { ok: true }
    }
  )
  webui.action(
    'character-world.plan.together',
    {
      input: Schema.object({
        presetId: Schema.string().min(1).required(),
        recipientPresetId: Schema.string().min(1).required(),
        at: Schema.string().min(1).required(),
        activity: Schema.string().min(1).required(),
        kind: Schema.union(['free', 'outing'] as const).default('free')
      })
    },
    async (input) => worldSvc.planTogether(input.presetId, input.recipientPresetId, input)
  )

  webui.action(
    'character-world.home.tidy',
    { input: Schema.object({ presetId: Schema.string().min(1).required() }) },
    async (input) => worldSvc.tidyHome(input.presetId)
  )
  webui.action(
    'character-world.home.water',
    { input: Schema.object({ presetId: Schema.string().min(1).required() }) },
    async (input) => worldSvc.waterPlant(input.presetId)
  )
  webui.action(
    'character-world.home.note',
    {
      input: Schema.object({
        from: Schema.string().min(1).required(),
        to: Schema.string().optional(),
        text: Schema.string().min(1).max(120).required()
      })
    },
    async (input) => worldSvc.leaveNote(input)
  )
  webui.action(
    'character-world.home.note.remove',
    { input: Schema.object({ id: Schema.string().min(1).required() }) },
    async (input) => {
      await worldSvc.removeNote(input.id)
      return { ok: true }
    }
  )
  webui.action(
    'character-world.resident.wish',
    {
      input: Schema.object({
        presetId: Schema.string().min(1).required(),
        wish: Schema.object({
          name: Schema.string().min(1).max(40).required(),
          price: Schema.number().min(1).max(300).required(),
          tags: Schema.array(Schema.string().max(24)).max(6).optional()
        }).optional()
      })
    },
    async (input) => worldSvc.setWish(input.presetId, input.wish)
  )

  webui.action('character-world.weather.refresh', { input: Schema.object({}) }, async () => {
    const res = await worldSvc.refreshWeather()
    return { ok: res.ok, message: res.message }
  })
}
