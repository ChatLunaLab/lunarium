import type { Context } from 'cordis'
import Schema from 'schemastery'
import { ApiError } from '@chatluna/server'
import type {} from '@chatluna/core'
import type {} from '@chatluna/ui-server'
import {
  BUILTIN_OBJECT_SPECS,
  type WorldDraft,
  type WorldRoom,
  type WorldSettings
} from 'chatluna-plugin-character-world'
import type { CharacterWorldWebuiState } from './types'

export * from './types'

export const name = 'chatluna-character-world-webui'
export const inject = ['chatluna_character_world', 'chatluna_webui']

const GenerateDraftSchema = Schema.object({
  template: Schema.union([
    Schema.const('shared_apartment' as const),
    Schema.const('neighborhood' as const)
  ]).default('shared_apartment'),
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

const ObjectInteractSchema = Schema.object({
  presetId: Schema.string().min(1).required(),
  roomId: Schema.string().min(1).required(),
  objectId: Schema.string().optional(),
  note: Schema.string().optional()
})

const ObjectAddSchema = Schema.object({
  roomId: Schema.string().min(1).required(),
  specKey: Schema.string().min(1).required(),
  name: Schema.string().optional(),
  description: Schema.string().optional(),
  pos: Schema.object({
    x: Schema.number(),
    y: Schema.number()
  }).optional()
})

const GiftItemSchema = Schema.object({
  presetId: Schema.string().min(1).required(),
  name: Schema.string().min(1).required(),
  description: Schema.string().optional(),
  roomId: Schema.string().optional(),
  objectId: Schema.string().optional(),
  tags: Schema.array(Schema.string()).optional()
})

export function apply(ctx: Context): void {
  const worldSvc = ctx.chatluna_character_world
  const webui = ctx.chatluna_webui

  webui.addEntry({
    baseUrl: import.meta.url,
    source: '../client/index.ts',
    bundle: '../dist/client.js'
  })

  webui.state('character-world.state', {
    refreshOn: ['chatluna-world/change'],
    async get(): Promise<CharacterWorldWebuiState> {
      await worldSvc.ready()
      return {
        snapshot: worldSvc.snapshot(),
        presets: worldSvc.listPresets(),
        hasDatabase: ctx.get('database') !== undefined,
        hasLlm: ctx.get('chatluna') !== undefined,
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

  webui.action(
    'character-world.draft.generate',
    { input: GenerateDraftSchema },
    async (input) => worldSvc.generateDraft(input)
  )

  webui.action(
    'character-world.draft.commit',
    { input: Schema.object({ draft: Schema.any().required() }) },
    async (input) => {
      const draft = input.draft as WorldDraft
      if (!draft || !Array.isArray(draft.rooms) || !Array.isArray(draft.residents)) {
        throw new ApiError('BAD_REQUEST', 'Invalid world draft payload')
      }
      return worldSvc.commitDraft(draft)
    }
  )

  webui.action(
    'character-world.tick',
    { input: Schema.object({ allowAutonomous: Schema.boolean().default(false) }) },
    async (input) => worldSvc.tick(Date.now(), { allowAutonomous: input.allowAutonomous })
  )

  webui.action(
    'character-world.autonomous.trigger',
    { input: Schema.object({ presetId: Schema.string().min(1).required() }) },
    async (input) => {
      const res = await worldSvc.triggerAutonomous(input.presetId)
      return { ran: res.ran, action: res.action, reason: res.reason }
    }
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
    'character-world.plan.apply',
    { input: PlanApplySchema },
    async (input) => {
      const res = await worldSvc.applyPlan(input.presetId, {
        at: input.at,
        activity: input.activity,
        kind: input.kind,
        mood: input.mood,
        source: 'webui'
      })
      return { ok: res.ok, message: res.message }
    }
  )

  webui.action(
    'character-world.object.interact',
    { input: ObjectInteractSchema },
    async (input) => worldSvc.interactWithObject(input)
  )

  webui.action(
    'character-world.object.clearBadge',
    { input: Schema.object({ objectId: Schema.string().min(1).required() }) },
    async (input) => {
      await worldSvc.clearObjectBadge(input.objectId)
      return { ok: true }
    }
  )

  webui.action(
    'character-world.object.add',
    { input: ObjectAddSchema },
    async (input) => worldSvc.addObject(input)
  )

  webui.action(
    'character-world.room.upsert',
    { input: Schema.any() },
    async (input) => {
      const room = input as Partial<WorldRoom> & { name?: string }
      if (!room?.name?.trim()) throw new ApiError('BAD_REQUEST', 'Room name is required')
      return worldSvc.upsertRoom({ ...room, name: room.name.trim() })
    }
  )

  webui.action(
    'character-world.item.gift',
    { input: GiftItemSchema },
    async (input) => worldSvc.giftItem(input)
  )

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

  webui.action(
    'character-world.settings.update',
    { input: Schema.any() },
    async (input) => worldSvc.updateSettings(input as Partial<WorldSettings>)
  )
}
