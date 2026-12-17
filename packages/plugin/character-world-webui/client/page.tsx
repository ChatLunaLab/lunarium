import * as React from 'react'
import { useNavigate, useParams } from 'react-router'
import {
  PageHeader,
  ScrollArea,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger
} from '@chatluna/ui-kit'
import { useLive, useTranslate } from '@chatluna/ui-client/client'
import { ResidentsView } from './residents-view'
import { RoomView } from './room-view'
import { TimelineView } from './timeline-view'
import { WorldWizard } from './wizard'

type WorldTab = 'room' | 'timeline' | 'residents'
const TABS: readonly WorldTab[] = ['room', 'timeline', 'residents']

export function CharacterWorldPage() {
  const t = useTranslate('character-world')
  const { tab } = useParams()
  const navigate = useNavigate()
  const live = useLive('character-world.state')
  const [rebuilding, setRebuilding] = React.useState(false)

  const activeTab: WorldTab = TABS.find((item) => item === tab) ?? 'room'

  if (live.data === undefined) {
    return (
      <div className="space-y-4 p-(--page-gutter)">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  const state = live.data

  if (!state.snapshot.world || rebuilding) {
    return (
      <ScrollArea className="h-full">
        <div className="px-(--page-gutter) py-(--page-gutter)">
          <WorldWizard
            state={state}
            onCommitted={() => setRebuilding(false)}
            onCancel={state.snapshot.world ? () => setRebuilding(false) : undefined}
          />
        </div>
      </ScrollArea>
    )
  }

  return (
    <Tabs
      value={activeTab}
      onValueChange={(next) => {
        void navigate(next === 'room' ? '/world' : `/world/${next}`, { replace: true })
      }}
      className="h-full min-h-0 gap-0"
    >
      <div className="flex shrink-0 flex-col gap-4 border-b bg-glass-page px-(--page-gutter) pt-(--page-gutter) pb-3">
        <PageHeader title={t('title')} description={t('subtitle')} />
        <TabsList>
          <TabsTrigger value="room">{t('tabs.room')}</TabsTrigger>
          <TabsTrigger value="timeline">{t('tabs.timeline')}</TabsTrigger>
          <TabsTrigger value="residents">{t('tabs.residents')}</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="room" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-(--page-gutter) pb-(--page-gutter)">
            <RoomView state={state} onRebuild={() => setRebuilding(true)} />
          </div>
        </ScrollArea>
      </TabsContent>
      <TabsContent value="timeline" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-(--page-gutter) pb-(--page-gutter)">
            <TimelineView state={state} />
          </div>
        </ScrollArea>
      </TabsContent>
      <TabsContent value="residents" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-(--page-gutter) pb-(--page-gutter)">
            <ResidentsView state={state} />
          </div>
        </ScrollArea>
      </TabsContent>
    </Tabs>
  )
}
