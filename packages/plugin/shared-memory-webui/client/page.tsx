import * as React from 'react'
import { useNavigate, useParams } from 'react-router'
import {
  Alert,
  AlertDescription,
  PageHeader,
  ScrollArea,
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

  return (
    <Tabs
      value={activeTab}
      onValueChange={(next) => {
        void navigate(next === 'groups' ? '/shared-memory' : `/shared-memory/${next}`, { replace: true })
      }}
      className="h-full min-h-0 gap-0"
    >
      <div className="flex shrink-0 flex-col gap-5 border-b bg-glass-page px-(--page-gutter) pt-(--page-gutter) pb-3">
        <PageHeader title={t('title')} />
        <TabsList>
          <TabsTrigger value="groups">{t('tabs.groups')}</TabsTrigger>
          <TabsTrigger value="bindings">{t('tabs.bindings')}</TabsTrigger>
          <TabsTrigger value="adoption">{t('tabs.adoption')}</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="groups" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-(--page-gutter) pb-(--page-gutter)">
            <GroupsTab snapshot={snapshot} />
          </div>
        </ScrollArea>
      </TabsContent>
      <TabsContent value="bindings" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-(--page-gutter) pb-(--page-gutter)">
            <BindingsTab snapshot={snapshot} />
          </div>
        </ScrollArea>
      </TabsContent>
      <TabsContent value="adoption" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-(--page-gutter) pb-(--page-gutter)">
            <AdoptionTab snapshot={snapshot} />
          </div>
        </ScrollArea>
      </TabsContent>
    </Tabs>
  )
}
