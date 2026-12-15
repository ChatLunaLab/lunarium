import type { Context } from 'cordis'
import type {} from '@cordisjs/plugin-database'

export function extendDatabase(ctx: Context): void {
  ctx.model.extend(
    'chatluna_currency_topup_order',
    {
      id: 'string(64)',
      provider: 'string(64)',
      externalId: { type: 'string', length: 191, nullable: true },
      account: { type: 'string', length: 128, nullable: true },
      sku: { type: 'string', length: 128, nullable: true },
      fiat: 'string(16)',
      price: { type: 'unsigned', length: 8, nullable: true },
      paid: { type: 'unsigned', length: 8, nullable: true },
      grantCurrency: { type: 'string', length: 64, nullable: true },
      grantScope: 'string(128)',
      grantAmount: { type: 'unsigned', length: 8, nullable: true },
      status: 'string(16)',
      entry: { type: 'string', length: 64, nullable: true },
      note: { type: 'text', nullable: true },
      payload: { type: 'text', nullable: true },
      createdAt: 'timestamp',
      paidAt: { type: 'timestamp', nullable: true },
      creditedAt: { type: 'timestamp', nullable: true }
    },
    {
      primary: 'id',
      unique: [['provider', 'externalId']],
      indexes: [
        ['status', 'createdAt'],
        ['account', 'createdAt'],
        ['provider', 'createdAt']
      ]
    }
  )
}
