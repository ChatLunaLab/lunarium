import {
  Badge,
  Button,
  ButtonLabel,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FilterChips,
  Input,
  SearchBox,
  SettingRow,
  Skeleton,
  Textarea
} from '@chatluna/ui-kit'
import { CatalogItem, CatalogItems, CatalogSection } from '@chatluna/ui-catalog'
import { apiErrorMessage, callAction, toast, useLive, useTranslate } from '@chatluna/ui-client/client'
import {
  IconCheck,
  IconEdit,
  IconPackage,
  IconPlus,
  IconRefresh,
  IconShoppingBag,
  IconTrash
} from '@tabler/icons-react'
import * as React from 'react'
import type { Product } from 'chatluna-plugin-currency-topup'
import type { CurrencyMetaView, CurrencyTopupOrderView } from '../src'
import { currencyLabel, formatTime, stickyToolbarClass } from './common'

function formatFiat(minor: number | undefined, fiat: string): string {
  if (minor === undefined) return '-'
  const major = (minor / 100).toFixed(2).replace(/\.00$/, '')
  return `${major} ${fiat}`
}

export function TopupTab({ meta }: { meta?: CurrencyMetaView }) {
  const t = useTranslate('currency')
  const [statusFilter, setStatusFilter] = React.useState<
    'all' | 'pending' | 'paid' | 'credited' | 'expired' | 'rejected'
  >('all')
  const [accountQuery, setAccountQuery] = React.useState('')

  const { data: orders, status } = useLive('currency.topup.orders', {
    ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
    ...(accountQuery.trim() ? { account: accountQuery.trim() } : {}),
    limit: 50,
    offset: 0
  })

  const [editingSku, setEditingSku] = React.useState<{ original?: string; sku: string; product: Product }>()
  const [priceYuan, setPriceYuan] = React.useState('10')
  const [productBusy, setProductBusy] = React.useState(false)

  const [resolving, setResolving] = React.useState<CurrencyTopupOrderView>()
  const [resolveAccount, setResolveAccount] = React.useState('')
  const [resolveAmount, setResolveAmount] = React.useState('')
  const [resolveCurrency, setResolveCurrency] = React.useState('')
  const [resolveNote, setResolveNote] = React.useState('')
  const [resolveBusy, setResolveBusy] = React.useState(false)

  const products = Object.entries(meta?.products ?? {})

  function openNewProduct() {
    setEditingSku({
      sku: '',
      product: {
        title: '',
        fiat: 'CNY',
        price: 1000,
        grant: {
          currency: meta?.defaultCurrency ?? 'default',
          amount: 100
        }
      }
    })
    setPriceYuan('10')
  }

  function openEditProduct(sku: string, product: Product) {
    setEditingSku({
      original: sku,
      sku,
      product: { ...product, grant: { ...product.grant } }
    })
    setPriceYuan(String(product.price / 100))
  }

  async function saveProduct() {
    if (!editingSku) return
    const sku = editingSku.sku.trim()
    const title = editingSku.product.title.trim()
    const yuan = Number(priceYuan)
    const price = Math.round(yuan * 100)
    if (!sku || !title || !Number.isSafeInteger(price) || price <= 0) return

    const nextProducts: Record<string, Product> = { ...(meta?.products ?? {}) }
    if (editingSku.original && editingSku.original !== sku) {
      delete nextProducts[editingSku.original]
    }
    nextProducts[sku] = {
      ...editingSku.product,
      title,
      price,
      fiat: editingSku.product.fiat.trim() || 'CNY',
      grant: {
        currency: editingSku.product.grant.currency.trim() || meta?.defaultCurrency || 'default',
        amount: editingSku.product.grant.amount,
        ...(editingSku.product.grant.scope?.trim() ? { scope: editingSku.product.grant.scope.trim() } : {})
      }
    }

    setProductBusy(true)
    try {
      await callAction('currency.topup.products.save', { products: nextProducts })
      toast.success(t('topup.productSaved'))
      setEditingSku(undefined)
    } catch (error) {
      toast.error(t('common.saveFailed'), { description: apiErrorMessage(error) })
    } finally {
      setProductBusy(false)
    }
  }

  async function deleteProduct(sku: string) {
    const nextProducts: Record<string, Product> = { ...(meta?.products ?? {}) }
    delete nextProducts[sku]
    try {
      await callAction('currency.topup.products.save', { products: nextProducts })
      toast.success(t('topup.productDeleted'))
    } catch (error) {
      toast.error(t('common.actionFailed'), { description: apiErrorMessage(error) })
    }
  }

  async function retryOrder(orderId: string) {
    try {
      await callAction('currency.topup.retry', { orderId })
      toast.success(t('topup.retrySuccess'))
    } catch (error) {
      toast.error(t('common.actionFailed'), { description: apiErrorMessage(error) })
    }
  }

  function openResolve(order: CurrencyTopupOrderView) {
    setResolving(order)
    setResolveAccount(order.account ?? '')
    setResolveAmount(order.grantAmount !== undefined ? String(order.grantAmount) : '')
    setResolveCurrency(order.grantCurrency ?? meta?.defaultCurrency ?? 'default')
    setResolveNote('')
  }

  async function submitResolve() {
    if (!resolving) return
    const acc = resolveAccount.trim()
    const amt = Number(resolveAmount)
    if (!acc || !Number.isSafeInteger(amt) || amt <= 0) return
    setResolveBusy(true)
    try {
      await callAction('currency.topup.resolve', {
        orderId: resolving.id,
        account: acc,
        grantAmount: amt,
        grantCurrency: resolveCurrency.trim() || undefined,
        note: resolveNote.trim() || undefined
      })
      toast.success(t('topup.resolveSuccess'))
      setResolving(undefined)
    } catch (error) {
      toast.error(t('common.actionFailed'), { description: apiErrorMessage(error) })
    } finally {
      setResolveBusy(false)
    }
  }

  function orderStatusLabel(s: CurrencyTopupOrderView['status']): string {
    if (s === 'pending') return t('topup.statusPending')
    if (s === 'paid') return t('topup.statusPaid')
    if (s === 'credited') return t('topup.statusCredited')
    if (s === 'expired') return t('topup.statusExpired')
    return t('topup.statusRejected')
  }

  return (
    <div>
      <div className={stickyToolbarClass}>
        <SearchBox
          value={accountQuery}
          onChange={setAccountQuery}
          placeholder={t('entries.searchPlaceholder')}
          clearLabel={t('common.cancel')}
          className="w-60 max-w-full"
        />
        <FilterChips
          label={t('topup.ordersTitle')}
          value={statusFilter}
          onChange={(v) => setStatusFilter(v as typeof statusFilter)}
          options={[
            { value: 'all', label: t('topup.statusAll') },
            { value: 'credited', label: t('topup.statusCredited') },
            { value: 'paid', label: t('topup.statusPaid') },
            { value: 'pending', label: t('topup.statusPending') },
            { value: 'rejected', label: t('topup.statusRejected') }
          ]}
        />
        {meta?.canManage ? (
          <Button size="sm" variant="outline" className="ml-auto" onClick={openNewProduct}>
            <IconPlus className="size-4" />
            {t('topup.addProduct')}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-col gap-6 pb-8">
        <CatalogSection
          icon={IconPackage}
          title={t('topup.productsTitle')}
          open={true}
          onOpenChange={() => {}}
          labels={{ collapse: '', expand: '' }}
        >
          {products.length === 0 ? (
            <EmptyState title={t('topup.emptyProducts')} />
          ) : (
            <CatalogItems view="card">
              {products.map(([sku, product]) => (
                <CatalogItem
                  key={sku}
                  view="card"
                  icon={IconShoppingBag}
                  title={product.title}
                  description={sku}
                  badges={
                    <>
                      <Badge variant="secondary" className="tabular-nums">
                        {formatFiat(product.price, product.fiat)}
                      </Badge>
                      <Badge variant="outline" className="tabular-nums">
                        +{product.grant.amount} {currencyLabel(meta, product.grant.currency)}
                      </Badge>
                    </>
                  }
                  actions={
                    meta?.canManage ? (
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="ghost" onClick={() => openEditProduct(sku, product)}>
                          <IconEdit className="size-4" />
                          <ButtonLabel>{t('common.edit')}</ButtonLabel>
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void deleteProduct(sku)}>
                          <IconTrash className="size-4 text-muted-foreground" />
                        </Button>
                      </div>
                    ) : undefined
                  }
                />
              ))}
            </CatalogItems>
          )}
        </CatalogSection>

        <CatalogSection
          icon={IconShoppingBag}
          title={t('topup.ordersTitle')}
          open={true}
          onOpenChange={() => {}}
          labels={{ collapse: '', expand: '' }}
        >
          {status === 'loading' && !orders ? (
            <div className="space-y-2.5">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : (orders?.rows.length ?? 0) === 0 ? (
            <EmptyState title={t('topup.emptyOrders')} />
          ) : (
            <CatalogItems view="list">
              {orders!.rows.map((order) => (
                <CatalogItem
                  key={order.id}
                  view="list"
                  icon={IconShoppingBag}
                  title={`${order.account ?? '未绑定用户'} · ${order.sku ?? order.provider}`}
                  description={order.note || undefined}
                  meta={
                    <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                      <span>{formatTime(order.createdAt)}</span>
                      <span>· {formatFiat(order.paid ?? order.price, order.fiat)}</span>
                    </span>
                  }
                  badges={
                    <>
                      {order.grantAmount !== undefined ? (
                        <Badge variant="secondary" className="tabular-nums">
                          +{order.grantAmount} {currencyLabel(meta, order.grantCurrency ?? meta?.defaultCurrency ?? '')}
                        </Badge>
                      ) : null}
                      <Badge variant={order.status === 'credited' ? 'secondary' : 'outline'}>
                        {orderStatusLabel(order.status)}
                      </Badge>
                    </>
                  }
                  actions={
                    meta?.canManage ? (
                      <div className="flex items-center gap-1">
                        {order.status === 'paid' ? (
                          <Button size="sm" variant="outline" onClick={() => void retryOrder(order.id)}>
                            <IconRefresh className="size-4" />
                            <ButtonLabel>{t('topup.retry')}</ButtonLabel>
                          </Button>
                        ) : null}
                        {order.status === 'rejected' || order.status === 'paid' ? (
                          <Button size="sm" variant="outline" onClick={() => openResolve(order)}>
                            <IconCheck className="size-4" />
                            <ButtonLabel>{t('topup.resolve')}</ButtonLabel>
                          </Button>
                        ) : null}
                      </div>
                    ) : undefined
                  }
                />
              ))}
            </CatalogItems>
          )}
        </CatalogSection>
      </div>

      <Dialog
        open={editingSku !== undefined}
        onOpenChange={(next) => {
          if (!next) setEditingSku(undefined)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingSku?.original ? t('topup.editProduct') : t('topup.addProduct')}</DialogTitle>
          </DialogHeader>
          {editingSku ? (
            <div className="space-y-3 py-1">
              <SettingRow title={t('topup.sku')}>
                <Input
                  className="w-48 font-mono"
                  placeholder={t('topup.skuPlaceholder')}
                  value={editingSku.sku}
                  onChange={(e) => setEditingSku({ ...editingSku, sku: e.target.value })}
                />
              </SettingRow>
              <SettingRow title={t('topup.productTitle')}>
                <Input
                  className="w-48"
                  placeholder={t('topup.productTitlePlaceholder')}
                  value={editingSku.product.title}
                  onChange={(e) =>
                    setEditingSku({ ...editingSku, product: { ...editingSku.product, title: e.target.value } })
                  }
                />
              </SettingRow>
              <SettingRow title={t('topup.priceYuan')} description={t('topup.priceCentHint')}>
                <Input
                  type="number"
                  min={0.01}
                  step={0.01}
                  className="w-48 tabular-nums"
                  value={priceYuan}
                  onChange={(e) => setPriceYuan(e.target.value)}
                />
              </SettingRow>
              <SettingRow title={t('topup.fiat')}>
                <Input
                  className="w-48 font-mono"
                  value={editingSku.product.fiat}
                  onChange={(e) =>
                    setEditingSku({ ...editingSku, product: { ...editingSku.product, fiat: e.target.value } })
                  }
                />
              </SettingRow>
              <SettingRow title={t('topup.grantCurrency')}>
                <Input
                  className="w-48 font-mono"
                  value={editingSku.product.grant.currency}
                  onChange={(e) =>
                    setEditingSku({
                      ...editingSku,
                      product: {
                        ...editingSku.product,
                        grant: { ...editingSku.product.grant, currency: e.target.value }
                      }
                    })
                  }
                />
              </SettingRow>
              <SettingRow title={t('topup.grantAmount')}>
                <Input
                  type="number"
                  min={1}
                  className="w-48 tabular-nums"
                  value={editingSku.product.grant.amount}
                  onChange={(e) =>
                    setEditingSku({
                      ...editingSku,
                      product: {
                        ...editingSku.product,
                        grant: { ...editingSku.product.grant, amount: Number(e.target.value) || 0 }
                      }
                    })
                  }
                />
              </SettingRow>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingSku(undefined)}>
              {t('common.cancel')}
            </Button>
            <Button disabled={productBusy} onClick={() => void saveProduct()}>
              {t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={resolving !== undefined}
        onOpenChange={(next) => {
          if (!next) setResolving(undefined)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('topup.resolveTitle')}</DialogTitle>
            <DialogDescription>{t('topup.resolveDesc')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <SettingRow title={t('common.account')}>
              <Input
                className="w-52 font-mono"
                placeholder={t('common.accountPlaceholder')}
                value={resolveAccount}
                onChange={(e) => setResolveAccount(e.target.value)}
              />
            </SettingRow>
            <SettingRow title={t('topup.grantCurrency')}>
              <Input
                className="w-52 font-mono"
                value={resolveCurrency}
                onChange={(e) => setResolveCurrency(e.target.value)}
              />
            </SettingRow>
            <SettingRow title={t('topup.grantAmount')}>
              <Input
                type="number"
                min={1}
                className="w-52 tabular-nums"
                value={resolveAmount}
                onChange={(e) => setResolveAmount(e.target.value)}
              />
            </SettingRow>
            <div className="space-y-1.5">
              <div className="text-sm font-medium">{t('topup.orderNote')}</div>
              <Textarea rows={2} value={resolveNote} onChange={(e) => setResolveNote(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResolving(undefined)}>
              {t('common.cancel')}
            </Button>
            <Button disabled={resolveBusy} onClick={() => void submitResolve()}>
              {t('common.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
