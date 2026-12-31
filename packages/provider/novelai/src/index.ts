import type { Context } from 'cordis'
import { Http } from '@cordisjs/http'
import { type ModelInfo, splitApiKeys } from '@chatluna/ai'
import type {} from '@chatluna/ai-runtime'
import { httpOverrideOf, KeyPool, resolveApiKey } from '@chatluna/provider-registry'
import { Schema } from '@chatluna/schema'
import { ProviderId } from '@chatluna/symbol'
import { Config as FormConfig, type Config as FormValues } from './config'
import { modelInfos } from './models'
import { createProvider } from './provider'

export { type CharacterPrompt, RequestOptions } from './config'
export { MODELS } from './models'

export const name = 'chatluna-plugin-provider-novelai'
export const inject = ['ai', 'std:http']

export interface Config extends FormValues {
  id: string
  http?: Http.Config
}

/** The provider driver writes `id` and `http` next to the form's own fields. */
export const Config: Schema<Config> = Schema.intersect([
  FormConfig,
  Schema.object({ id: Schema.string().default('novelai').hidden(), http: Http.Config }).hidden()
])

/** Lists models for an unsaved draft. The key is checked by the running provider's `probe`, which has the HTTP client. */
export function discover(): ModelInfo[] {
  return modelInfos()
}

export function apply(ctx: Context, config: Config) {
  const keys = splitApiKeys(resolveApiKey(ctx, config.apiKey, name))
  const pool = new KeyPool(keys, config.keyLabels)
  const { http } = httpOverrideOf(config.http)
  ctx.ai.provide(ProviderId(config.id), createProvider(ctx, config.id, config, pool, http))
}
