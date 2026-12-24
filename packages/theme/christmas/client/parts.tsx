import { type SidebarItemViewProps, type ThemePart, type ThemeParts } from '@chatluna/ui-kit'
import { useStored } from '@chatluna/ui-storage'
import { CHRISTMAS_PREF_KEY, parseChristmasPrefs } from './preferences'

const ChristmasSidebarItem: ThemePart<SidebarItemViewProps> = ({ Stock, active, collapsed, trailing, ...props }) => {
  const [prefs] = useStored(CHRISTMAS_PREF_KEY, parseChristmasPrefs)
  const festiveTrailing =
    prefs.festiveControls && active && !collapsed && trailing === undefined ? (
      <span aria-hidden="true" className="chatluna-xmas-holly" />
    ) : (
      trailing
    )
  return <Stock {...props} active={active} collapsed={collapsed} trailing={festiveTrailing} />
}

export const CHRISTMAS_PARTS: ThemeParts = {
  sidebarItem: ChristmasSidebarItem
}
