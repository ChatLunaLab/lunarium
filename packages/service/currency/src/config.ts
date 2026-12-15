import type { Dict } from 'cosmokit'
import Schema from 'schemastery'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

function label<S, T>(schema: Schema<S, T>, text: string): Schema<S, T> {
  return schema.extra('label' as never, text as never)
}

export type ScopeMode = 'global' | 'guild'

export interface TransferConfig {
  enabled: boolean
  tax: number
}

export interface Config {
  defaultCurrency: string
  names: Dict<string>
  scope: ScopeMode
  taxAccount: string
  transfer: TransferConfig
  holdTimeout: number
  detachTtl: number
  sweepInterval: number
  retention: number
}

export const Config: Schema<Config> = Schema.object({
  defaultCurrency: label(Schema.string().default('default'), '默认货币').description(
    '默认使用的货币代码，比如 gold 或 default。'
  ),
  names: label(Schema.dict(Schema.string()).default({}), '货币名称').description(
    '给货币代码起个好懂的名字，比如 gold → 金币。'
  ),
  scope: label(
    Schema.union([
      Schema.const('global' as const).description('全局通用（所有群共用同一份余额）'),
      Schema.const('guild' as const).description('按群分开（每个群各自独立计算余额）')
    ]).default('global'),
    '余额范围'
  ).description('决定用户在不同群里是否共用同一份余额。'),
  transfer: label(
    Schema.object({
      enabled: label(Schema.boolean().default(false), '允许互相转账').description(
        '开启后，用户可以用指令给别人转钱。'
      ),
      tax: label(Schema.number().min(0).max(0.999999).default(0), '转账手续费').description(
        '按比例扣除的手续费，0 表示免费，比如 0.05 表示收 5%。'
      )
    }).default({ enabled: false, tax: 0 }),
    '用户转账'
  ),
  taxAccount: Schema.string().default('sys:tax').hidden(),
  holdTimeout: Schema.natural().default(10 * MINUTE).hidden(),
  detachTtl: Schema.natural().default(HOUR).hidden(),
  sweepInterval: Schema.natural().default(MINUTE).hidden(),
  retention: Schema.natural().default(90 * DAY).hidden()
})
