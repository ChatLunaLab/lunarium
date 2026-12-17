import * as React from 'react'
import { useNavigate } from 'react-router'
import { Badge, Button } from '@chatluna/ui-kit'
import { useLive, useTranslate } from '@chatluna/ui-client/client'

export function WorldDashboardWidget() {
  const t = useTranslate('character-world')
  const navigate = useNavigate()
  const live = useLive('character-world.state')
  const snapshot = live.data?.snapshot

  if (!snapshot?.world) {
    return (
      <div className="flex h-full flex-col justify-between gap-3 p-3 text-xs text-muted-foreground">
        <p>{t('widget.empty')}</p>
        <Button size="sm" variant="outline" onClick={() => void navigate('/world')}>
          {t('widget.open')}
        </Button>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col justify-between gap-2 p-3">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium">{snapshot.world.name}</span>
          <Badge variant="secondary" className="text-[10px]">
            {t(`weather.${snapshot.world.weather}`)}
          </Badge>
        </div>
        <div className="space-y-1">
          {snapshot.residents.slice(0, 3).map((res) => {
            const room = snapshot.rooms.find((r) => r.id === res.currentRoomId)
            return (
              <div key={res.presetId} className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium">{res.displayName}</span>
                <span className="truncate text-muted-foreground">
                  {room?.name} · {res.activity}
                </span>
              </div>
            )
          })}
        </div>
      </div>
      <Button size="sm" variant="outline" onClick={() => void navigate('/world')}>
        {t('widget.open')}
      </Button>
    </div>
  )
}
