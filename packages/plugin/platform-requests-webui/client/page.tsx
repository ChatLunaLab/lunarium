import * as React from 'react'
import { useNavigate, useParams } from 'react-router'
import {
  Alert,
  AlertDescription,
  Badge,
  PageHeader,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger
} from '@chatluna/ui-kit'
import { useLive, useTranslate } from '@chatluna/ui-client/client'
import { PendingTab } from './pending'
import { RulesTab } from './rules'

type RequestsTab = 'pending' | 'rules'
const TABS: readonly RequestsTab[] = ['pending', 'rules']

export function PlatformRequestsPage() {
  const t = useTranslate('platform-requests')
  const { tab } = useParams()
  const navigate = useNavigate()
  const live = useLive('platform-requests.state')

  const activeTab: RequestsTab = TABS.find((item) => item === tab) ?? 'pending'

  if (live.data === undefined) {
    return (
      <div className="space-y-3 p-(--page-gutter)">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-48 w-full" />
      </div>
    )
  }

  if (!live.data.canView) {
    return (
      <div className="p-(--page-gutter)">
        <Alert variant="destructive">
          <AlertDescription>{t('common.noPermission')}</AlertDescription>
        </Alert>
      </div>
    )
  }

  const snapshot = live.data

  return (
    <Tabs
      value={activeTab}
      onValueChange={(next) => {
        void navigate(next === 'pending' ? '/platform-requests' : `/platform-requests/${next}`, { replace: true })
      }}
      className="flex h-full min-h-0 flex-col gap-0"
    >
      <div className="flex shrink-0 flex-col gap-4 border-b bg-glass-page px-(--page-gutter) pt-(--page-gutter) pb-3">
        <PageHeader title={t('title')} description={t('subtitle')} />
        <TabsList>
          <TabsTrigger value="pending" className="gap-1.5">
            {t('tabs.pending')}
            {snapshot.pending.length > 0 && <Badge variant="secondary">{snapshot.pending.length}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="rules">{t('tabs.rules')}</TabsTrigger>
        </TabsList>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-(--page-gutter) py-4">
        <div className="mx-auto max-w-5xl space-y-4">
          {!snapshot.hasDatabase && activeTab === 'rules' && (
            <Alert>
              <AlertDescription>{t('common.noDatabase')}</AlertDescription>
            </Alert>
          )}
          <TabsContent value="pending" className="mt-0">
            <PendingTab snapshot={snapshot} />
          </TabsContent>
          <TabsContent value="rules" className="mt-0">
            <RulesTab snapshot={snapshot} />
          </TabsContent>
        </div>
      </div>
    </Tabs>
  )
}
