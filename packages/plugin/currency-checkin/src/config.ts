import Schema from 'schemastery'

function label<S, T>(schema: Schema<S, T>, text: string): Schema<S, T> {
  return schema.extra('label' as never, text as never)
}

export interface Config {
  currency: string
  minReward: number
  maxReward: number
  streakBonus: number
  maxStreakBonus: number
  timezone: string
}

export const Config: Schema<Config> = Schema.object({
  currency: label(Schema.string().role('dynamic', { name: 'currency' }).default(''), '发放币种').description(
    '留空则使用默认货币。'
  ),
  minReward: label(Schema.natural().min(1).default(10), '最低奖励').description(
    '每次签到最少获得多少。'
  ),
  maxReward: label(Schema.natural().min(1).default(50), '最高奖励').description(
    '每次签到最多获得多少，和最低奖励填一样就是固定金额。'
  ),
  streakBonus: label(Schema.natural().default(2), '连续签到加成').description(
    '每多连续签到 1 天额外多给多少，填 0 表示不加成。'
  ),
  maxStreakBonus: label(Schema.natural().default(20), '连续加成上限').description(
    '连续签到的额外奖励最多叠加到多少。'
  ),
  timezone: label(Schema.string().default('Asia/Shanghai'), '重置时区').description(
    '按哪个时区的 0 点刷新每日签到，例如 Asia/Shanghai。'
  )
})
