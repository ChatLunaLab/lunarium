import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  SettingRow,
  Switch
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconPlus, IconTrash, IconX } from '@tabler/icons-react'
import * as React from 'react'
import type { ScopeMode } from 'chatluna-plugin-currency'
import type { CurrencyMetaView } from '../src'

interface NamePair {
  id: number
  code: string
  label: string
}

export function SettingsDialog({
  open,
  onClose,
  meta
}: {
  open: boolean
  onClose(): void
  meta?: CurrencyMetaView
}) {
  const t = useTranslate('currency')
  const [defaultCurrency, setDefaultCurrency] = React.useState('default')
  const [pairs, setPairs] = React.useState<NamePair[]>([])
  const [scope, setScope] = React.useState<ScopeMode>('global')
  const [transferEnabled, setTransferEnabled] = React.useState(false)
  const [taxPercent, setTaxPercent] = React.useState('0')
  const [busy, setBusy] = React.useState(false)
  const nextId = React.useRef(1)

  React.useEffect(() => {
    if (!open || !meta) return
    setDefaultCurrency(meta.defaultCurrency || 'default')
    setPairs(
      Object.entries(meta.names ?? {}).map(([code, label]) => ({
        id: nextId.current++,
        code,
        label
      }))
    )
    setScope(meta.scope ?? 'global')
    setTransferEnabled(Boolean(meta.transfer?.enabled))
    const pct = Math.round((meta.transfer?.tax ?? 0) * 10000) / 100
    setTaxPercent(String(pct))
  }, [open, meta])

  async function save() {
    const trimmedDefault = defaultCurrency.trim()
    if (!trimmedDefault) return
    const pctNum = Number(taxPercent)
    const tax = Number.isFinite(pctNum) && pctNum >= 0 && pctNum < 100 ? pctNum / 100 : 0
    const names: Record<string, string> = {}
    for (const pair of pairs) {
      const k = pair.code.trim()
      const v = pair.label.trim()
      if (k && v) names[k] = v
    }
    setBusy(true)
    try {
      await callAction('currency.settings.save', {
        defaultCurrency: trimmedDefault,
        names,
        scope,
        transfer: {
          enabled: transferEnabled,
          tax
        }
      })
      toast.success(t('common.saved'))
      onClose()
    } catch (error) {
      toast.error(t('common.saveFailed'), { description: apiErrorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent showCloseButton={false} className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <div className="flex items-center gap-2 border-b py-3 pr-3 pl-4">
          <div className="min-w-0 flex-1">
            <DialogTitle>{t('settings.title')}</DialogTitle>
            <DialogDescription className="mt-0.5 text-xs">{t('settings.description')}</DialogDescription>
          </div>
          <Button size="sm" disabled={busy || !defaultCurrency.trim()} onClick={() => void save()}>
            {t('common.save')}
          </Button>
          <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label={t('common.cancel')} />}>
            <IconX className="size-4" />
          </DialogClose>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          <SettingRow title={t('settings.defaultCurrency')} description={t('settings.defaultCurrencyDesc')}>
            <Input
              className="w-40 font-mono"
              value={defaultCurrency}
              onChange={(e) => setDefaultCurrency(e.target.value)}
            />
          </SettingRow>

          <div className="space-y-2.5 border-t pt-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium">{t('settings.namesTitle')}</div>
                <div className="text-xs text-muted-foreground">{t('settings.namesDesc')}</div>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setPairs((prev) => [...prev, { id: nextId.current++, code: '', label: '' }])
                }
              >
                <IconPlus className="size-4" />
                {t('settings.addCurrency')}
              </Button>
            </div>
            {pairs.length > 0 ? (
              <div className="space-y-2">
                {pairs.map((pair) => (
                  <div key={pair.id} className="flex items-center gap-2">
                    <Input
                      className="w-36 font-mono"
                      placeholder={t('settings.codePlaceholder')}
                      value={pair.code}
                      onChange={(e) =>
                        setPairs((prev) =>
                          prev.map((item) => (item.id === pair.id ? { ...item, code: e.target.value } : item))
                        )
                      }
                    />
                    <Input
                      className="flex-1"
                      placeholder={t('settings.labelPlaceholder')}
                      value={pair.label}
                      onChange={(e) =>
                        setPairs((prev) =>
                          prev.map((item) => (item.id === pair.id ? { ...item, label: e.target.value } : item))
                        )
                      }
                    />
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('common.delete')}
                      onClick={() => setPairs((prev) => prev.filter((item) => item.id !== pair.id))}
                    >
                      <IconTrash className="size-4 text-muted-foreground" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className="space-y-2 border-t pt-4">
            <SettingRow title={t('settings.scopeTitle')} description={t('settings.scopeDesc')}>
              <select
                className="h-8 rounded-md border bg-background px-2.5 text-sm"
                value={scope}
                onChange={(e) => setScope(e.target.value === 'guild' ? 'guild' : 'global')}
              >
                <option value="global">{t('settings.scopeGlobal')}</option>
                <option value="guild">{t('settings.scopeGuild')}</option>
              </select>
            </SettingRow>
          </div>

          <div className="space-y-3 border-t pt-4">
            <SettingRow title={t('settings.transferTitle')} description={t('settings.transferDesc')}>
              <Switch checked={transferEnabled} onCheckedChange={setTransferEnabled} />
            </SettingRow>
            {transferEnabled ? (
              <SettingRow title={t('settings.transferTax')} description={t('settings.transferTaxDesc')}>
                <Input
                  type="number"
                  min={0}
                  max={99}
                  step={0.5}
                  className="w-28 tabular-nums"
                  value={taxPercent}
                  onChange={(e) => setTaxPercent(e.target.value)}
                />
              </SettingRow>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
