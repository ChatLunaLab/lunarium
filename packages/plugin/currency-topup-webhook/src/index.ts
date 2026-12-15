import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Context } from 'cordis'
import Schema from 'schemastery'
import {
  type Checkout,
  type Order,
  type Receipt,
  TopupError,
  type TopupProvider,
  type TopupRequest
} from 'chatluna-plugin-currency-topup'

const MINUTE = 60_000

function label<S, T>(schema: Schema<S, T>, text: string): Schema<S, T> {
  return schema.extra('label' as never, text as never)
}

export interface Config {
  name: string
  secret: string
  tolerance: number
  trustGrant: boolean
  checkoutUrl?: string
}

export const Config: Schema<Config> = Schema.object({
  name: label(Schema.string().default('webhook'), '渠道名称').description('渠道名与路由段；多个实例需要不同的名字。'),
  secret: label(Schema.string().role('secret').required(), '签名密钥').description('用于 HMAC-SHA256 验签的共享密钥。'),
  tolerance: label(Schema.natural().default(5 * MINUTE), '时间戳容差').description('允许的客户端时间戳偏差（毫秒）。'),
  trustGrant: label(Schema.boolean().default(false), '允许直传发放额').description(
    '是否接受请求体直接携带 grant 替代 sku。'
  ),
  checkoutUrl: label(Schema.string(), '收银台链接模板').description(
    '下单收银台 URL 模板，支持 {order}、{sku}、{account}、{price}、{fiat} 占位符。'
  )
})

interface WebhookBody {
  id: string
  order?: string
  account?: string
  sku?: string
  grant?: {
    currency: string
    amount: number
    scope?: string
  }
  fiat: string
  paid: number
}

const GrantSchema = Schema.object({
  currency: Schema.string().min(1).required(),
  amount: Schema.natural().min(1).required(),
  scope: Schema.string()
})

const WebhookBodySchema: Schema<Omit<WebhookBody, 'grant'> & { grant?: unknown }> = Schema.object({
  id: Schema.string().min(1).required(),
  order: Schema.string().min(1),
  account: Schema.string().min(1),
  sku: Schema.string().min(1),
  grant: Schema.any(),
  fiat: Schema.string().min(1).required(),
  paid: Schema.natural().min(1).required()
})

export function signWebhook(secret: string, timestamp: string | number, rawBody: string | Buffer): string {
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody
  const digest = createHmac('sha256', secret).update(`${String(timestamp)}.${bodyStr}`).digest('hex')
  return `sha256=${digest}`
}

function safeCompare(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(actual, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

function renderCheckoutUrl(template: string, order: Order): string {
  const vars: Record<string, string> = {
    order: order.id,
    sku: order.sku ?? '',
    account: order.account ?? '',
    price: order.price !== undefined ? String(order.price) : '',
    fiat: order.fiat
  }
  return template.replace(/\{(order|sku|account|price|fiat)\}/g, (_, key: string) =>
    encodeURIComponent(vars[key] ?? '')
  )
}

export function createWebhookProvider(config: Config): TopupProvider {
  const provider: TopupProvider = {
    name: config.name,

    async receive(request: TopupRequest): Promise<Receipt> {
      const tsRaw = request.headers['x-chatluna-timestamp']
      const sigRaw = request.headers['x-chatluna-signature']
      if (!tsRaw) {
        throw new TopupError(401, 'Missing X-ChatLuna-Timestamp header')
      }
      if (!sigRaw) {
        throw new TopupError(401, 'Missing X-ChatLuna-Signature header')
      }

      const tsSec = Number(tsRaw)
      if (!Number.isFinite(tsSec) || tsSec <= 0) {
        throw new TopupError(401, 'Invalid X-ChatLuna-Timestamp header')
      }
      const skewMs = Math.abs(Date.now() - tsSec * 1000)
      if (skewMs > config.tolerance) {
        throw new TopupError(401, `Timestamp outside tolerance (${Math.round(skewMs / 1000)}s skew)`)
      }

      const rawText = request.body.toString('utf8')
      const expectedSig = signWebhook(config.secret, tsRaw, rawText)
      if (!safeCompare(expectedSig, sigRaw)) {
        throw new TopupError(401, 'Invalid X-ChatLuna-Signature')
      }

      let parsed: unknown
      try {
        parsed = JSON.parse(rawText)
      } catch {
        throw new TopupError(400, 'Invalid JSON body')
      }

      let body: WebhookBody
      try {
        const { grant: rawGrant, ...rest } = WebhookBodySchema(
          parsed as Omit<WebhookBody, 'grant'> & { grant?: unknown }
        )
        const grant =
          rawGrant !== undefined ? GrantSchema(rawGrant as NonNullable<WebhookBody['grant']>) : undefined
        body = {
          ...rest,
          ...(grant ? { grant } : {})
        }
      } catch (error) {
        throw new TopupError(400, `Invalid payload schema: ${error instanceof Error ? error.message : String(error)}`)
      }

      if (!body.order && !body.account) {
        throw new TopupError(400, 'Either order or account must be provided')
      }

      if (!body.sku && !body.order) {
        if (!body.grant) {
          throw new TopupError(400, 'Either sku or grant must be provided')
        }
        if (!config.trustGrant) {
          throw new TopupError(400, 'Direct grant is disabled (trustGrant is false)')
        }
      }

      if (body.grant && !body.sku && !config.trustGrant) {
        throw new TopupError(400, 'Direct grant is disabled (trustGrant is false)')
      }

      return {
        externalId: body.id,
        ...(body.order ? { order: body.order } : {}),
        ...(body.account ? { account: body.account } : {}),
        ...(body.sku ? { sku: body.sku } : {}),
        ...(body.grant && config.trustGrant ? { grant: body.grant } : {}),
        fiat: body.fiat,
        paid: body.paid,
        payload: parsed
      }
    },

    ...(config.checkoutUrl
      ? {
          async checkout(order: Order): Promise<Checkout> {
            return { url: renderCheckoutUrl(config.checkoutUrl!, order) }
          }
        }
      : {})
  }

  return provider
}

export const name = 'chatluna-currency-topup-webhook'
export const inject = ['chatluna_currency_topup']

export function apply(ctx: Context, config: Config): void {
  const dispose = ctx.chatluna_currency_topup.provider(createWebhookProvider(config))
  ctx.effect(() => dispose)
}
