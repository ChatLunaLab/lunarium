import type { Context } from 'cordis'
import type {} from 'koishi'
import type { CurrencyTopupService } from '../service'

function formatFiat(price: number, fiat: string): string {
  const major = (price / 100).toFixed(2)
  return `${major} ${fiat}`
}

export function applyCommands(ctx: Context, topup: CurrencyTopupService): void {
  ctx
    .command('chatluna.currency.topup [sku:string]', '创建充值订单或查看可购买商品')
    .action(async ({ session }, sku) => {
      if (!session) return
      const uid = (session as unknown as { user?: { id?: string | number } }).user?.id
      if (uid === undefined || uid === null || uid === '') {
        return session.text('currency-topup.no-user')
      }

      const products = topup.getProducts()
      if (!sku) {
        const entries = Object.entries(products)
        if (entries.length === 0) return session.text('currency-topup.empty-products')
        const lines = entries.map(
          ([key, product]) =>
            `- ${key}: ${product.title} (${formatFiat(product.price, product.fiat)} → ${product.grant.amount} ${ctx.chatluna_currency.displayName(product.grant.currency)})`
        )
        return `${session.text('currency-topup.list-header')}\n${lines.join('\n')}`
      }

      try {
        const { order, checkout } = await topup.create(`user:${String(uid)}`, sku)
        const parts = [session.text('currency-topup.created', { order: order.id })]
        if (checkout?.text) parts.push(checkout.text)
        if (checkout?.url) parts.push(checkout.url)
        return parts.join('\n')
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    })
}
