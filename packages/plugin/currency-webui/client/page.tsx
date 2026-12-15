import {
  Alert,
  AlertDescription,
  Button,
  PageHeader,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger
} from '@chatluna/ui-kit'
import { useLive, useTranslate } from '@chatluna/ui-client/client'
import { IconAdjustmentsHorizontal, IconPlus } from '@tabler/icons-react'
import * as React from 'react'
import { useNavigate, useParams } from 'react-router'
import { AccountsTab, AdjustBalanceDialog, type AdjustTarget } from './accounts'
import { EntriesTab } from './entries'
import { SettingsDialog } from './settings'
import { TopupTab } from './topup'

type CurrencyTab = 'accounts' | 'entries' | 'topup'

export function CurrencyPage() {
  const t = useTranslate('currency')
  const { tab } = useParams()
  const navigate = useNavigate()
  const { data: meta } = useLive('currency.meta')

  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [adjustTarget, setAdjustTarget] = React.useState<AdjustTarget>()
  const [historyAccount, setHistoryAccount] = React.useState<string>()

  const allowedTabs: CurrencyTab[] = meta?.topupEnabled
    ? ['accounts', 'entries', 'topup']
    : ['accounts', 'entries']

  const activeTab: CurrencyTab = allowedTabs.find((item) => item === tab) ?? 'accounts'

  if (meta && !meta.canView) {
    return (
      <div className="p-(--page-gutter)">
        <Alert variant="destructive">
          <AlertDescription>{t('common.noPermission')}</AlertDescription>
        </Alert>
      </div>
    )
  }

  return (
    <>
      <Tabs
        value={activeTab}
        onValueChange={(next) => {
          void navigate(next === 'accounts' ? '/currency' : `/currency/${next}`, { replace: true })
        }}
        className="flex h-full min-h-0 flex-col gap-0"
      >
        <div className="flex shrink-0 flex-col gap-5 border-b bg-glass-page px-(--page-gutter) pt-(--page-gutter) pb-3">
          <PageHeader
            title={t('title')}
            actions={
              meta?.canManage ? (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() =>
                      setAdjustTarget({
                        mode: 'grant',
                        currency: meta.defaultCurrency
                      })
                    }
                  >
                    <IconPlus className="size-4" />
                    {t('header.adjust')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setSettingsOpen(true)}>
                    <IconAdjustmentsHorizontal className="size-4" />
                    {t('header.settings')}
                  </Button>
                </div>
              ) : undefined
            }
          />
          <TabsList>
            <TabsTrigger value="accounts">{t('tabs.accounts')}</TabsTrigger>
            <TabsTrigger value="entries">{t('tabs.entries')}</TabsTrigger>
            {meta?.topupEnabled ? <TabsTrigger value="topup">{t('tabs.topup')}</TabsTrigger> : null}
          </TabsList>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-(--page-gutter)">
          <TabsContent value="accounts" className="mt-0">
            <AccountsTab
              meta={meta}
              onAdjust={setAdjustTarget}
              onViewHistory={(acc) => {
                setHistoryAccount(acc)
                void navigate('/currency/entries', { replace: true })
              }}
            />
          </TabsContent>
          <TabsContent value="entries" className="mt-0">
            <EntriesTab meta={meta} initialAccount={historyAccount} />
          </TabsContent>
          {meta?.topupEnabled ? (
            <TabsContent value="topup" className="mt-0">
              <TopupTab meta={meta} />
            </TabsContent>
          ) : null}
        </div>
      </Tabs>

      <AdjustBalanceDialog
        target={adjustTarget}
        meta={meta}
        onClose={() => setAdjustTarget(undefined)}
      />

      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} meta={meta} />
    </>
  )
}
