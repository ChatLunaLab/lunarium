import type { Dict } from 'cosmokit'
import Schema from 'schemastery'
import type { Product } from './types'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

function label<S, T>(schema: Schema<S, T>, text: string): Schema<S, T> {
  return schema.extra('label' as never, text as never)
}

export interface Config {
  path: string
  provider: string
  products: Dict<Product>
  orderTtl: number
  reconcileInterval: number
}

export const ProductSchema: Schema<Product> = Schema.object({
  title: label(Schema.string().required(), '商品名称').description('商品显示名称。'),
  fiat: label(Schema.string().default('CNY'), '法币代码').description('ISO 4217 代码，如 CNY、USD。'),
  price: label(Schema.natural().required(), '价格（最小单位）').description('最小货币单位，如人民币分。'),
  grant: label(
    Schema.object({
      currency: label(Schema.string().required(), '发放币种').description('具体货币名（不能是货币组）。'),
      amount: label(Schema.natural().required(), '发放数量').description('正整数。'),
      scope: label(Schema.string(), '发放作用域').description('留空为全局作用域。')
    }).required(),
    '发放内容'
  )
})

export const Config: Schema<Config> = Schema.object({
  path: label(Schema.string().default('/currency/topup'), '回调路径前缀').description('公开 webhook 回调路径前缀。'),
  provider: label(Schema.string().default('webhook'), '默认充值渠道').description('topup 指令默认使用的渠道名。'),
  products: label(Schema.dict(ProductSchema).default({}), '商品目录').description('可购买的商品目录（键为 SKU）。'),
  orderTtl: label(Schema.natural().default(2 * HOUR), '订单过期时间').description('待支付订单过期时间（毫秒）。'),
  reconcileInterval: label(Schema.natural().default(5 * MINUTE), '对账重试间隔').description(
    '已支付未入账订单对账重试间隔（毫秒）。'
  )
})
