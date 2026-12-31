import {
  IconAlarm,
  IconBed,
  IconBooks,
  IconCalendar,
  IconCloud,
  IconCloudRain,
  IconCompass,
  IconDeviceLaptop,
  IconDeviceMobile,
  IconDoor,
  IconGift,
  IconHome,
  IconMessageCircle,
  IconMicrophone,
  IconMoonStars,
  IconMoped,
  IconNotebook,
  IconPalette,
  IconSearch,
  IconSofa,
  IconSparkles,
  IconSun,
  IconToolsKitchen2,
  IconUsers,
  IconWind,
  IconWindow
} from '@tabler/icons-react'
import { cn } from '@chatluna/ui-kit'

export function ObjectIcon({ name, className }: { readonly name: string; readonly className?: string }) {
  const cls = cn('size-4 shrink-0', className)
  switch (name) {
    case 'bed':
      return <IconBed className={cls} />
    case 'device-laptop':
      return <IconDeviceLaptop className={cls} />
    case 'device-mobile':
      return <IconDeviceMobile className={cls} />
    case 'calendar':
      return <IconCalendar className={cls} />
    case 'notebook':
      return <IconNotebook className={cls} />
    case 'books':
      return <IconBooks className={cls} />
    case 'palette':
      return <IconPalette className={cls} />
    case 'microphone':
      return <IconMicrophone className={cls} />
    case 'window':
      return <IconWindow className={cls} />
    case 'door':
      return <IconDoor className={cls} />
    case 'sofa':
      return <IconSofa className={cls} />
    case 'tools-kitchen-2':
      return <IconToolsKitchen2 className={cls} />
    default:
      return <IconSparkles className={cls} />
  }
}

export function WeatherIcon({
  weather,
  isNight,
  className
}: {
  readonly weather: string
  readonly isNight?: boolean
  readonly className?: string
}) {
  const cls = cn('size-3.5 shrink-0 text-muted-foreground', className)
  switch (weather) {
    case 'rainy':
      return <IconCloudRain className={cls} />
    case 'starry':
      return <IconMoonStars className={cls} />
    case 'breezy':
      return <IconWind className={cls} />
    case 'cloudy':
      return <IconCloud className={cls} />
    default:
      return isNight ? <IconMoonStars className={cls} /> : <IconSun className={cls} />
  }
}

export function EventKindIcon({ kind, className }: { readonly kind: string; readonly className?: string }) {
  const cls = cn('size-3.5 shrink-0 text-muted-foreground', className)
  switch (kind) {
    case 'schedule':
    case 'plan':
      return <IconCalendar className={cls} />
    case 'search':
      return <IconSearch className={cls} />
    case 'diary':
    case 'recap':
      return <IconNotebook className={cls} />
    case 'draw':
      return <IconPalette className={cls} />
    case 'social':
    case 'visit':
    case 'hearsay':
      return <IconUsers className={cls} />
    case 'group_lurk':
      return <IconMessageCircle className={cls} />
    case 'meal':
    case 'gathering':
      return <IconToolsKitchen2 className={cls} />
    case 'delivery':
      return <IconMoped className={cls} />
    case 'wakeup':
      return <IconAlarm className={cls} />
    case 'custom_heartbeat':
      return <IconSparkles className={cls} />
    case 'discovery':
      return <IconCompass className={cls} />
    case 'gift':
    case 'wish':
      return <IconGift className={cls} />
    case 'memory':
      return <IconBooks className={cls} />
    case 'voice':
      return <IconMicrophone className={cls} />
    case 'chore':
    case 'garden':
      return <IconSparkles className={cls} />
    default:
      return <IconHome className={cls} />
  }
}
