import type { Context } from 'cordis'
import type {} from '@cordisjs/plugin-database'

export function extendDatabase(ctx: Context): void {
  ctx.model.extend(
    'chatluna_currency_balance',
    {
      account: 'string(128)',
      scope: 'string(128)',
      currency: 'string(64)',
      value: 'unsigned(8)',
      updatedAt: 'timestamp'
    },
    {
      primary: ['account', 'scope', 'currency'],
      indexes: [['scope', 'currency'], ['account']]
    }
  )

  ctx.model.extend(
    'chatluna_currency_entry',
    {
      id: 'string(64)',
      key: { type: 'string', length: 191, nullable: true },
      ref: { type: 'string', length: 64, nullable: true },
      account: 'string(128)',
      scope: 'string(128)',
      currency: 'string(64)',
      amount: 'integer(8)',
      status: 'string(16)',
      source: 'string(128)',
      reason: { type: 'text', nullable: true },
      boot: 'string(64)',
      detached: 'boolean',
      expiresAt: { type: 'timestamp', nullable: true },
      createdAt: 'timestamp',
      closedAt: { type: 'timestamp', nullable: true }
    },
    {
      primary: 'id',
      unique: ['key'],
      indexes: [
        ['status', 'boot'],
        ['status', 'expiresAt'],
        ['account', 'createdAt'],
        ['source', 'createdAt'],
        ['ref']
      ]
    }
  )
}
