import * as React from 'react'
import { useNavigate, useParams } from 'react-router'
import {
  Alert,
  AlertDescription,
  Badge,
  PageHeader,
  ScrollArea,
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
      <div className="space-y-4 p-(--page-gutter)">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-44 w-full" />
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
  const waiting = snapshot.pending.length

  return (
    <Tabs
      value={activeTab}
      onValueChange={(next) => {
        void navigate(next === 'pending' ? '/platform-requests' : `/platform-requests/${next}`, { replace: true })
      }}
      className="h-full min-h-0 gap-0"
    >
      <div className="flex shrink-0 flex-col gap-5 border-b bg-glass-page px-(--page-gutter) pt-(--page-gutter) pb-3">
        <PageHeader title={t('title')} />
        <TabsList>
          <TabsTrigger value="pending">
            {t('tabs.pending')}
            {waiting > 0 && <Badge className="ml-1.5 h-4 min-w-4 px-1 text-[11px]">{waiting}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="rules">{t('tabs.rules')}</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="pending" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-(--page-gutter) pb-(--page-gutter)">
            <PendingTab snapshot={snapshot} />
          </div>
        </ScrollArea>
      </TabsContent>
      <TabsContent value="rules" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-(--page-gutter) pb-(--page-gutter)">
            <RulesTab snapshot={snapshot} />
          </div>
        </ScrollArea>
      </TabsContent>
    </Tabs>
  )
}
