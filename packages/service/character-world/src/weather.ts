import type { Context } from 'cordis'
import type {} from '@chatluna/ai-runtime'
import type {} from '@chatluna/core'
import type {} from '@chatluna/tool'
import { loggerOf } from '@chatluna/utils'
import { Schema } from '@chatluna/schema'
import { isRecord } from '@chatluna/utils/object'
import { formatClock, weatherLabelFor } from './needs'
import type { WeatherKind, WeatherSourceMode } from './types'

const WeatherExtractSchema = Schema.object({
  weather: Schema.enum(['sunny', 'cloudy', 'rainy', 'breezy', 'starry']).description(
    'Normalized weather kind matching current time of day (use starry instead of sunny at night)'
  ),
  temperatureC: Schema.number().optional().description('Current temperature in Celsius if available'),
  summary: Schema.string().description('Concise Chinese weather line, e.g. "多云微凉，体感偏冷" (<= 20 chars)')
})

interface WeatherExtractResult {
  weather: WeatherKind
  temperatureC?: number
  summary: string
}

export interface WeatherLookupResult {
  readonly weather: WeatherKind
  readonly detail: string
  readonly source: 'llm_search' | 'direct'
}

/**
 * Resolves real-world weather for a configured location:
 * - `auto`: prefers registered `web_search` tool + LLM extraction, falling back to direct `wttr.in` HTTP lookup.
 * - `direct`: queries `wttr.in` directly with 0 LLM tokens.
 */
export async function fetchLocationWeather(
  ctx: Context,
  location: string,
  options: { source?: WeatherSourceMode; model?: string; now?: number } = {}
): Promise<WeatherLookupResult | undefined> {
  const city = location.trim()
  if (!city) return undefined
  const mode = options.source ?? 'auto'
  if (mode === 'virtual') return undefined

  const now = options.now ?? Date.now()
  const hour = new Date(now).getHours()
  const isNight = hour >= 20 || hour < 6

  if (mode === 'auto') {
    const viaSearch = await fetchViaLlmSearch(ctx, city, options.model, now, isNight)
    if (viaSearch) return viaSearch
  }

  return fetchDirectWttr(ctx, city, isNight)
}

async function fetchViaLlmSearch(
  ctx: Context,
  city: string,
  model: string | undefined,
  now: number,
  isNight: boolean
): Promise<WeatherLookupResult | undefined> {
  const tools = ctx.get('tools')
  const extract = ctx.get('chatluna:extract')
  if (!tools || !extract) return undefined
  if (!tools.list().some((t) => t.name === 'web_search')) return undefined

  let snippet = ''
  try {
    const res = await tools.execute({
      name: 'web_search',
      args: { query: `${city} 今日实时天气 温度`, limit: 3 },
      signal: AbortSignal.timeout(12_000)
    })
    if (!res.ok) return undefined
    snippet = (typeof res.value === 'string' ? res.value : JSON.stringify(res.value)).slice(0, 900)
  } catch (error) {
    loggerOf(ctx).debug('Weather web_search failed for %s: %s', city, String(error))
    return undefined
  }
  if (!snippet.trim()) return undefined

  try {
    const parsed = await extract<WeatherExtractResult>(WeatherExtractSchema, {
      prompt: [
        `Location: ${city} | Local clock: ${formatClock(now)} (${isNight ? 'nighttime' : 'daytime'})`,
        `Search results:\n${snippet}`,
        'Extract current real weather kind, temperature in Celsius (if present), and a concise natural Simplified Chinese phrase (<= 18 chars). Do not mention sun at night.'
      ].join('\n'),
      system: 'Extract concise real-time weather facts from search snippets.',
      model: model || '@small'
    })
    const normalizedWeather: WeatherKind = isNight && parsed.weather === 'sunny' ? 'starry' : parsed.weather
    const tempPart = Number.isFinite(parsed.temperatureC) ? ` ${Math.round(parsed.temperatureC!)}°C` : ''
    const summary = parsed.summary.trim() || weatherLabelFor(normalizedWeather, hourOf(now))
    return {
      weather: normalizedWeather,
      detail: `${city}${tempPart} · ${summary}`,
      source: 'llm_search'
    }
  } catch (error) {
    loggerOf(ctx).debug('Weather LLM extract failed for %s: %s', city, String(error))
    return undefined
  }
}

async function fetchDirectWttr(ctx: Context, city: string, isNight: boolean): Promise<WeatherLookupResult | undefined> {
  try {
    const url = `https://wttr.in/${encodeURIComponent(city)}?format=j1&lang=zh`
    const response = await fetch(url, {
      headers: { 'user-agent': 'chatluna-character-world/1.0' },
      signal: AbortSignal.timeout(6000)
    })
    if (!response.ok) return undefined
    const body: unknown = await response.json()
    if (!isRecord(body) || !Array.isArray(body['current_condition'])) return undefined
    const cond = body['current_condition'][0]
    if (!isRecord(cond)) return undefined

    const tempC = typeof cond['temp_C'] === 'string' ? cond['temp_C'].trim() : ''
    const code = Number(cond['weatherCode'] ?? 0)
    const zhList = Array.isArray(cond['lang_zh']) ? cond['lang_zh'] : []
    const zhEntry = zhList[0]
    const zhDesc = isRecord(zhEntry) && typeof zhEntry['value'] === 'string' ? zhEntry['value'].trim() : ''
    const enList = Array.isArray(cond['weatherDesc']) ? cond['weatherDesc'] : []
    const enEntry = enList[0]
    const enDesc = isRecord(enEntry) && typeof enEntry['value'] === 'string' ? enEntry['value'].trim() : ''

    const weather = mapWttrCode(code, isNight)
    const desc = zhDesc || enDesc || weatherLabelFor(weather, isNight ? 22 : 12)
    const tempPart = tempC ? ` ${tempC}°C` : ''
    return {
      weather,
      detail: `${city}${tempPart} · ${desc}`,
      source: 'direct'
    }
  } catch (error) {
    loggerOf(ctx).debug('Direct weather fetch failed for %s: %s', city, String(error))
    return undefined
  }
}

function mapWttrCode(code: number, isNight: boolean): WeatherKind {
  if (code === 113) return isNight ? 'starry' : 'sunny'
  if (code === 116 || code === 119 || code === 122 || code === 143 || code === 248 || code === 260) return 'cloudy'
  if (code >= 176) return 'rainy'
  return isNight ? 'starry' : 'breezy'
}

function hourOf(now: number): number {
  return new Date(now).getHours()
}
