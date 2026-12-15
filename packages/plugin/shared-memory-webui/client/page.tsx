import * as React from 'react'
import { useNavigate, useParams } from 'react-router'
import {
  Alert,
  AlertDescription,
  PageHeader,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger
} from '@chatluna/ui-kit'
import { useLive, useTranslate } from '@chatluna/ui-client/client'
import { AdoptionTab } from './adoption'
import { BindingsTab } from './bindings'
import { GroupsTab } from './groups'

type SharedMemoryTab = 'groups' | 'bindings' | 'adoption'
const TABS: readonly SharedMemoryTab[] = ['groups', 'bindings', 'adoption']

export function SharedMemoryPage() {
  const t = useTranslate('shared-memory')
  const { tab } = useParams()
  const navigate = useNavigate()
  const live = useLive('shared-memory.state')

  const activeTab: SharedMemoryTab = TABS.find((item) => item === tab) ?? 'groups'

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
        void navigate(next === 'groups' ? '/shared-memory' : `/shared-memory/${next}`, { replace: true })
      }}
      className="flex h-full min-h-0 flex-col gap-0"
    >
      <div className="flex shrink-0 flex-col gap-4 border-b bg-glass-page px-(--page-gutter) pt-(--page-gutter) pb-3">
        <PageHeader title={t('title')} description={t('subtitle')} />
        <TabsList>
          <TabsTrigger value="groups">{t('tabs.groups')}</TabsTrigger>
          <TabsTrigger value="bindings">{t('tabs.bindings')}</TabsTrigger>
          <TabsTrigger value="adoption">{t('tabs.adoption')}</TabsTrigger>
        </TabsList>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-(--page-gutter) py-4">
        <div className="mx-auto max-w-5xl space-y-4">
          <Alert>
            <AlertDescription>{t('common.impactNotice')}</AlertDescription>
          </Alert>
          {!snapshot.hasDatabase && (
            <Alert>
              <AlertDescription>{t('common.noDatabase')}</AlertDescription>
            </Alert>
          )}

          <TabsContent value="groups" className="mt-0">
            <GroupsTab snapshot={snapshot} />
          </TabsContent>
          <TabsContent value="bindings" className="mt-0">
            <BindingsTab snapshot={snapshot} />
          </TabsContent>
          <TabsContent value="adoption" className="mt-0">
            <AdoptionTab snapshot={snapshot} />
          </TabsContent>
        </div>
      </div>
    </Tabs>
  )
}
