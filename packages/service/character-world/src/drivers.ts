import type { Context, Disposable } from 'cordis'
import type {} from '@chatluna/ai-runtime'
import type {} from '@chatluna/chat'
import type {} from '@chatluna/core'
import type {} from '@chatluna/memory'
import type { JsonValue } from '@chatluna/protocol'
import type {} from '@chatluna/session'
import type { ToolEffect } from '@chatluna/tool'
import { loggerOf } from '@chatluna/utils'
import { Schema } from '@chatluna/schema'
import { isRecord } from '@chatluna/utils/object'
import { formatClock, weatherLabelFor } from './needs'
import type {
  ObjectDriverContext,
  ObjectDriverMode,
  ObjectObservation,
  ObjectPluginKind,
  WorldObject,
  WorldObjectDriver,
  WorldRecord
} from './types'

export interface AvailableToolSummary {
  readonly name: string
  readonly description: string
  /** What the tool declares it does; unset when it declares nothing. */
  readonly effect?: ToolEffect
}

export interface RegisteredDriverSummary {
  readonly id: string
  readonly mode: ObjectDriverMode
  readonly label: string
  readonly description: string
  readonly supportedKinds?: readonly ObjectPluginKind[]
}

export interface BoundChannelSummary {
  readonly conversationKey: string
  readonly presetId: string
  readonly label: string
}

export interface GroupDigest {
  readonly conversationKey: string
  readonly label: string
  readonly snippets: readonly string[]
}

const SimulatedInteractionSchema = Schema.object({
  summary: Schema.string().description('One short Chinese sentence (<= 30 chars) summarizing what happened'),
  observation: Schema.string().description(
    'Concrete, vivid 1-3 sentence observation of what is seen/shown/felt (e.g. exact tabs/apps on screen, dishes in fridge, page in diary). Stay strictly grounded in time of day and prior state.'
  ),
  activeAppOrFocus: Schema.string()
    .default('')
    .description('Short state label such as active app/window, dish name, or book title'),
  screenOrStateSummary: Schema.string()
    .default('')
    .description('Persistent 1-line summary of the object state after this interaction'),
  thoughtLabel: Schema.string().default('').description('Optional short character thought (<= 24 chars)'),
  thoughtValence: Schema.number().default(4).description('-10 to +12 mood impact'),
  shareSummary: Schema.string().default('').description('Optional casual 1-line note worth mentioning in chat later')
})

interface SimulatedInteractionResult {
  summary: string
  observation: string
  activeAppOrFocus?: string
  screenOrStateSummary?: string
  thoughtLabel?: string
  thoughtValence?: number
  shareSummary?: string
}

/**
 * Unified pluggable execution layer for interactive objects.
 * Supports external real-device drivers (future `computer_use`, browser, IoT),
 * live registered ChatLuna tools, dedicated World-Simulator LLM, and deterministic rules.
 */
export class ObjectDriverRegistry {
  private readonly externalDrivers = new Map<string, WorldObjectDriver>()

  constructor(private readonly ctx: Context) {}

  register(driver: WorldObjectDriver): Disposable {
    return this.ctx.effect(() => {
      this.externalDrivers.set(driver.id, driver)
      return () => {
        if (this.externalDrivers.get(driver.id) === driver) {
          this.externalDrivers.delete(driver.id)
        }
      }
    }, `character-world:driver:${driver.id}`)
  }

  listDrivers(): readonly RegisteredDriverSummary[] {
    const builtins: RegisteredDriverSummary[] = [
      {
        id: 'builtin:tool',
        mode: 'tool',
        label: '真实注册工具',
        description: '调用已安装的 ChatLuna 工具（如 web_search、draw 等）并返回真实结果'
      },
      {
        id: 'builtin:simulator',
        mode: 'simulator',
        label: '世界模拟模型',
        description: '由独立模拟模型持续推演并维护对象状态（屏幕内容、冰箱食材、书页等）'
      },
      {
        id: 'builtin:rule',
        mode: 'rule',
        label: '轻量规则模板',
        description: '零 Token 确定性状态描述，适合床、沙发、飘窗等日常家具'
      }
    ]
    const external: RegisteredDriverSummary[] = [...this.externalDrivers.values()].map((d) => ({
      id: d.id,
      mode: d.mode,
      label: d.label,
      description: d.description,
      supportedKinds: d.supportedKinds
    }))
    return [...external, ...builtins]
  }

  listAvailableTools(): readonly AvailableToolSummary[] {
    const tools = this.ctx.get('tools')
    if (!tools) return []
    const listed = tools.list()
    return listed
      .filter((tool) => !tool.name.startsWith('world_'))
      .map((tool) => ({
        name: tool.name,
        description: tool.description ?? '',
        ...(tool.traits?.effect ? { effect: tool.traits.effect } : {})
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  resolveMode(obj: WorldObject, world: WorldRecord): ObjectDriverMode {
    if (obj.binding?.mode) return obj.binding.mode
    if (obj.pluginKind === 'furniture' || obj.pluginKind === 'window' || obj.pluginKind === 'calendar') {
      return 'rule'
    }
    // Prefer a matching external real-device driver if one is registered
    if (this.findExternalDriver(obj)) return 'device'
    return world.settings.defaultObjectMode ?? 'simulator'
  }

  async inspectObject(req: ObjectDriverContext): Promise<ObjectObservation> {
    const mode = this.resolveMode(req.object, req.world)
    if (mode === 'disabled') {
      return {
        ok: false,
        usedMode: 'disabled',
        driverLabel: '已停用',
        summary: `${req.object.name}当前已停用互动`,
        observation: `${req.object.name}当前处于停用状态，无法查看或操作。`
      }
    }

    if (mode === 'device') {
      const driver = this.findExternalDriver(req.object)
      if (driver && driver.availability(this.ctx, req.object, req.world).available) {
        return driver.inspect(this.ctx, req)
      }
      const fallback = req.object.binding?.fallbackMode
      if (fallback === 'simulator') return this.runSimulator(req, true)
      if (fallback === 'rule') return this.runRule(req, true)
      return {
        ok: false,
        usedMode: 'device',
        driverLabel: driver?.label ?? '未绑定真实设备',
        summary: `${req.object.name}尚未连接真实设备`,
        observation: `${req.object.name}目前设置为「真实设备驱动」，但尚未检测到已绑定的真实设备插件（如 computer_use）。可在世界面板中将它切换为「世界模拟模型」或「真实注册工具」。`
      }
    }

    if (mode === 'tool') {
      const toolName = this.resolveToolName(req.object)
      if (toolName && this.hasTool(toolName)) {
        const stateText = describeObjectState(req.object)
        return {
          ok: true,
          usedMode: 'tool',
          driverLabel: `真实工具 (${toolName})`,
          summary: `${req.object.name}已就绪（绑定工具 ${toolName}）`,
          observation: stateText
            ? `${req.object.name}已连接真实工具「${toolName}」。当前状态：${stateText}`
            : `${req.object.name}已连接真实工具「${toolName}」，可直接发起操作。`
        }
      }
      const fallback = req.object.binding?.fallbackMode ?? 'simulator'
      if (fallback === 'simulator') return this.runSimulator(req, true)
      if (fallback === 'rule') return this.runRule(req, true)
      return {
        ok: false,
        usedMode: 'tool',
        driverLabel: '工具未安装',
        summary: `${req.object.name}绑定的工具未安装`,
        observation: `${req.object.name}绑定的工具「${toolName ?? '未选择'}」当前不可用。`
      }
    }

    if (mode === 'simulator') {
      return this.runSimulator(req, true)
    }

    return this.runRule(req, true)
  }

  async interactObject(req: ObjectDriverContext): Promise<ObjectObservation> {
    const mode = this.resolveMode(req.object, req.world)
    if (mode === 'disabled') {
      return {
        ok: false,
        usedMode: 'disabled',
        driverLabel: '已停用',
        summary: `${req.object.name}当前已停用`,
        observation: `${req.object.name}当前设置为停用，不能进行互动。`
      }
    }

    if (mode === 'device') {
      const driver = this.findExternalDriver(req.object)
      if (driver && driver.availability(this.ctx, req.object, req.world).available) {
        return driver.interact(this.ctx, req)
      }
      const fallback = req.object.binding?.fallbackMode
      if (fallback === 'simulator') return this.runSimulator(req, false)
      if (fallback === 'rule') return this.runRule(req, false)
      return {
        ok: false,
        usedMode: 'device',
        driverLabel: driver?.label ?? '未绑定真实设备',
        summary: `${req.object.name}未连接真实设备`,
        observation: `${req.object.name}尚未绑定真实设备驱动（如 computer_use），暂时无法直接操控真实设备。可在房间检查器中切换为「世界模拟模型」或「真实注册工具」。`
      }
    }

    if (mode === 'tool') {
      const toolName = this.resolveToolName(req.object)
      if (toolName && this.hasTool(toolName)) {
        return this.runBoundTool(req, toolName)
      }
      const fallback = req.object.binding?.fallbackMode ?? 'simulator'
      if (fallback === 'simulator') return this.runSimulator(req, false)
      if (fallback === 'rule') return this.runRule(req, false)
      return {
        ok: false,
        usedMode: 'tool',
        driverLabel: '工具未安装',
        summary: `工具 ${toolName ?? ''} 不可用`,
        observation: `${req.object.name}绑定的工具「${toolName ?? '未指定'}」未安装或不可用。`
      }
    }

    if (mode === 'simulator') {
      return this.runSimulator(req, false)
    }

    return this.runRule(req, false)
  }

  /** Lists chat channels bound to character presets so users can choose which groups residents may browse. */
  async listBoundChannels(presetId?: string): Promise<readonly BoundChannelSummary[]> {
    const chat = this.ctx.get('chat')
    if (!chat) return []
    const results: BoundChannelSummary[] = []
    const seen = new Set<string>()
    try {
      for await (const place of chat.places({
        ns: 'chat.preset',
        where: (values) => (presetId ? values.preset === presetId : Boolean(values.preset))
      })) {
        const binding = chat.binding(place.identity)
        const key = binding.conversationKey
        if (!key || seen.has(key)) continue
        seen.add(key)
        const boundPreset = binding.preset.preset ?? presetId ?? ''
        const channelName = place.identity.channelId ?? place.identity.guildId ?? key
        results.push({
          conversationKey: key,
          presetId: boundPreset,
          label: `${place.identity.platform}:${formatChannelLabel(channelName)}`
        })
        if (results.length >= 40) break
      }
    } catch {
      return results
    }
    return results
  }

  /**
   * Read-only multi-group browser: inspects recent chat messages across channels bound to a preset
   * (or restricted to `allowedChannels`) via `ctx.sessions.view()`. Never writes to any session.
   */
  async readMultiGroupDigest(
    presetId: string,
    allowedChannels?: readonly string[],
    maxGroups = 3
  ): Promise<readonly GroupDigest[]> {
    const sessions = this.ctx.get('sessions')
    if (!sessions) return []
    const channels = await this.listBoundChannels(presetId)
    const allowSet = allowedChannels && allowedChannels.length > 0 ? new Set(allowedChannels) : undefined
    const candidates = channels.filter((ch) => !allowSet || allowSet.has(ch.conversationKey)).slice(0, maxGroups + 2)

    const digests: GroupDigest[] = []
    for (const ch of candidates) {
      if (digests.length >= maxGroups) break
      try {
        const view = await sessions.view(ch.conversationKey)
        if (!view) continue
        const entries = await view.read({ kind: 'message', last: 10 })
        const snippets: string[] = []
        for (const entry of entries) {
          if (entry.kind !== 'message') continue
          const extracted = extractReadableSnippets(entry.message)
          for (const line of extracted) {
            if (snippets.length < 8) snippets.push(line)
          }
        }
        if (snippets.length > 0) {
          digests.push({
            conversationKey: ch.conversationKey,
            label: ch.label,
            snippets
          })
        }
      } catch {
        continue
      }
    }
    return digests
  }

  async readMemorySnippets(presetId: string, limit: number): Promise<string[]> {
    const memory = this.ctx.get('chatluna:memory')
    if (!memory) return []
    try {
      const page = await memory.list({ presetId, limit })
      return page.items.map((item) => `- ${item.content.slice(0, 100)}`)
    } catch {
      return []
    }
  }

  private findExternalDriver(obj: WorldObject): WorldObjectDriver | undefined {
    const requestedId = obj.binding?.driverId
    if (requestedId) {
      const exact = this.externalDrivers.get(requestedId)
      if (exact) return exact
    }
    for (const driver of this.externalDrivers.values()) {
      if (!driver.supportedKinds || driver.supportedKinds.includes(obj.pluginKind)) {
        return driver
      }
    }
    return undefined
  }

  private resolveToolName(obj: WorldObject): string | undefined {
    if (obj.binding?.toolName) return obj.binding.toolName
    return obj.toolNames?.find((name) => this.hasTool(name)) ?? obj.toolNames?.[0]
  }

  private hasTool(name: string): boolean {
    const tools = this.ctx.get('tools')
    if (!tools) return false
    return tools.list().some((t) => t.name === name)
  }

  private async runBoundTool(req: ObjectDriverContext, toolName: string): Promise<ObjectObservation> {
    const tools = this.ctx.get('tools')
    if (!tools) return this.runRule(req, false)

    const intent = req.action?.trim() || `${req.resident.personaProfile.interests[0] ?? '今日新鲜事'}`
    const args: JsonValue = req.args ? toJsonValue(req.args) : buildToolArgs(toolName, intent)

    try {
      const result = await tools.execute({
        name: toolName,
        args,
        signal: AbortSignal.timeout(15_000)
      })
      if (!result.ok) {
        return {
          ok: false,
          usedMode: 'tool',
          driverLabel: `真实工具 (${toolName})`,
          summary: `调用 ${toolName} 未返回有效结果`,
          observation: `尝试通过${req.object.name}调用工具「${toolName}」，但没有拿到结果。`
        }
      }
      const rawText = stringifyToolValue(result.value).slice(0, 800)
      if (!rawText) {
        return {
          ok: false,
          usedMode: 'tool',
          driverLabel: `真实工具 (${toolName})`,
          summary: `调用 ${toolName} 返回为空`,
          observation: `通过${req.object.name}调用了工具「${toolName}」，返回内容为空。`
        }
      }

      const compact = rawText.replace(/\s+/g, ' ').slice(0, 260)
      return {
        ok: true,
        usedMode: 'tool',
        driverLabel: `真实工具 (${toolName})`,
        summary: `用${req.object.name}执行了 ${toolName}`,
        observation: `通过${req.object.name}（真实工具 ${toolName}）得到的结果：${compact}`,
        statePatch: {
          power: 'on',
          activeApp: toolName,
          screenSummary: `${toolName}：${compact.slice(0, 120)}`,
          lastUpdatedAt: req.now
        },
        artifacts: [{ kind: 'text', title: `${toolName} 输出`, content: rawText }]
      }
    } catch (error) {
      loggerOf(this.ctx).warn('Bound tool %s on object %s failed: %s', toolName, req.object.name, String(error))
      return this.runSimulator(req, false)
    }
  }

  private async runSimulator(req: ObjectDriverContext, readOnly: boolean): Promise<ObjectObservation> {
    const extract = this.ctx.get('chatluna:extract')
    if (!extract) return this.runRule(req, readOnly)

    const hour = new Date(req.now).getHours()
    const clock = formatClock(req.now)
    const weatherText = weatherLabelFor(req.world.weather, hour)
    const prevState = describeObjectState(req.object)
    const simModel =
      req.object.binding?.simModel ||
      req.world.settings.simModel ||
      req.world.settings.smallModel ||
      req.world.settings.model ||
      '@chat'

    const prompt = [
      `World: "${req.world.name}" | Time: ${clock} (${hour >= 20 || hour < 6 ? 'night' : 'day'}) | Outside weather: ${weatherText}`,
      `Room: "${req.room.name}" — ${req.room.description}`,
      `Object: "${req.object.name}" [${req.object.pluginKind}] — ${req.object.description}`,
      `Current persistent object state: ${prevState || 'standby / default'}`,
      `Resident: "${req.resident.displayName}" | Interests: ${req.resident.personaProfile.interests.join(', ') || 'daily life'} | Mood: ${req.resident.mood} | Current activity: ${req.resident.activity}`,
      req.object.binding?.simPrompt ? `Custom object guidance: ${req.object.binding.simPrompt}` : '',
      readOnly
        ? `Task: Describe specifically what is currently visible/present on or inside "${req.object.name}" right now (e.g. concrete tabs/windows/notes on screen, specific snacks/ingredients in fridge, sketch on easel). Be coherent with previous state and time of day (${clock}).`
        : `Task: The resident interacts with "${req.object.name}" with intent: "${req.action || '自然互动'}". Produce a concrete, grounded, stateful result (NEVER say "empty desktop" or just repeat the input!). Update what is now shown/active on the object so follow-up checks stay consistent.`,
      'Write all strings in natural Simplified Chinese.'
    ]
      .filter(Boolean)
      .join('\n')

    try {
      const res = await extract<SimulatedInteractionResult>(SimulatedInteractionSchema, {
        prompt,
        system:
          'You are a grounded virtual-home environment simulator. Maintain coherent, concrete object state across interactions and strictly respect the real clock time and weather.',
        model: simModel
      })
      const screenSummary = res.screenOrStateSummary?.trim() || res.observation.slice(0, 120)
      return {
        ok: true,
        usedMode: 'simulator',
        driverLabel: `世界模拟 (${simModel})`,
        summary: res.summary.trim() || `在${req.room.name}使用了${req.object.name}`,
        observation: res.observation.trim(),
        statePatch: {
          power: 'on',
          ...(res.activeAppOrFocus?.trim() ? { activeApp: res.activeAppOrFocus.trim() } : {}),
          screenSummary,
          lastUpdatedAt: req.now
        },
        ...(res.thoughtLabel?.trim()
          ? {
              thought: {
                category:
                  req.object.pluginKind === 'computer' || req.object.pluginKind === 'phone' ? 'discovery' : 'routine',
                label: res.thoughtLabel.trim().slice(0, 30),
                valence: Math.max(-10, Math.min(12, Math.round(res.thoughtValence ?? 4)))
              }
            }
          : {}),
        ...(res.shareSummary?.trim() ? { shareSummary: res.shareSummary.trim() } : {})
      }
    } catch (error) {
      loggerOf(this.ctx).warn('Simulator model failed for %s: %s', req.object.name, String(error))
      return this.runRule(req, readOnly)
    }
  }

  private runRule(req: ObjectDriverContext, readOnly: boolean): ObjectObservation {
    const hour = new Date(req.now).getHours()
    const weatherText = weatherLabelFor(req.world.weather, hour)
    const stateDesc = describeObjectState(req.object)
    const actionText = req.action?.trim()

    if (readOnly) {
      return {
        ok: true,
        usedMode: 'rule',
        driverLabel: '轻量规则',
        summary: `查看了${req.object.name}`,
        observation: stateDesc
          ? `${req.object.name}当前状态：${stateDesc}（窗外${weatherText}）。`
          : `${req.object.name}静静摆在${req.room.name}里，状态正常（窗外${weatherText}）。`
      }
    }

    const summary = actionText ? `在${req.room.name}${actionText}` : `在${req.room.name}使用了${req.object.name}`
    const observation = stateDesc
      ? `${req.resident.displayName}${summary}。当前对象状态：${stateDesc}。`
      : `${req.resident.displayName}${summary}，周围正值${weatherText}。`

    return {
      ok: true,
      usedMode: 'rule',
      driverLabel: '轻量规则',
      summary,
      observation,
      statePatch: {
        power: 'on',
        lastUpdatedAt: req.now
      }
    }
  }
}

export function describeObjectState(obj: WorldObject): string {
  const parts: string[] = []
  const screen = obj.state['screenSummary']
  if (typeof screen === 'string' && screen.trim()) parts.push(screen.trim())
  const activeApp = obj.state['activeApp']
  if (typeof activeApp === 'string' && activeApp.trim() && (!screen || !String(screen).includes(activeApp))) {
    parts.push(`当前：${activeApp.trim()}`)
  }
  const fridge = obj.state['fridgeSummary']
  if (typeof fridge === 'string' && fridge.trim()) parts.push(`冰箱里：${fridge.trim()}`)
  const canvas = obj.state['currentCanvas']
  if (typeof canvas === 'string' && canvas.trim()) parts.push(`画布：${canvas.trim()}`)
  const book = obj.state['currentBook']
  if (typeof book === 'string' && book.trim()) parts.push(`书签夹在：${book.trim()}`)
  const lastEntry = obj.state['lastEntry']
  if (typeof lastEntry === 'string' && lastEntry.trim()) parts.push(`最近一页：${lastEntry.trim()}`)
  return parts.join('；')
}

export function toJsonValue(value: unknown): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item))
  }
  if (isRecord(value)) {
    const out: { [key: string]: JsonValue } = {}
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) out[key] = toJsonValue(entry)
    }
    return out
  }
  return String(value)
}

function buildToolArgs(toolName: string, intent: string): JsonValue {
  if (toolName.includes('search')) return { query: intent }
  if (toolName.includes('draw') || toolName.includes('image')) return { prompt: intent }
  if (toolName.includes('fetch') && /^https?:\/\//i.test(intent)) return { url: intent }
  return { query: intent, input: intent, prompt: intent }
}

function stringifyToolValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return ''
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function formatChannelLabel(key: string): string {
  const trimmed = key.replace(/^route:/, '')
  return trimmed.length > 26 ? `${trimmed.slice(0, 12)}…${trimmed.slice(-10)}` : trimmed
}

function extractReadableSnippets(message: unknown): string[] {
  if (!isRecord(message) || !Array.isArray(message['content'])) return []
  const out: string[] = []
  for (const part of message['content']) {
    if (!isRecord(part)) continue
    if (part['type'] === 'envelope' && Array.isArray(part['content'])) {
      const sender =
        isRecord(part['sender']) && typeof part['sender']['name'] === 'string' ? part['sender']['name'] : '群友'
      const text = part['content']
        .filter(
          (c): c is Record<string, unknown> => isRecord(c) && c['type'] === 'text' && typeof c['text'] === 'string'
        )
        .map((c) => String(c['text']).trim())
        .filter(Boolean)
        .join(' ')
      if (text) out.push(`${sender}: ${text.slice(0, 80)}`)
    } else if (part['type'] === 'text' && typeof part['text'] === 'string') {
      const text = part['text'].trim()
      if (text && !text.startsWith('<turn') && !text.startsWith('<notice')) {
        const cleaned = text.replace(/<[^>]+>/g, '').trim()
        if (cleaned) out.push(cleaned.slice(0, 80))
      }
    }
  }
  return out
}
