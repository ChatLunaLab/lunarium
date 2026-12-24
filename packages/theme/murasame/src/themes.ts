import type { ThemeDefinition } from '@chatluna/ui-client/client'

export const MURASAME_LIGHT_THEME_ID = 'theme.murasame.light'
export const MURASAME_DARK_THEME_ID = 'theme.murasame.dark'

const SHARED_ALIASES: Readonly<Record<string, string>> = {
  '--card-foreground': 'var(--foreground)',
  '--popover-foreground': 'var(--foreground)',
  '--secondary-foreground': 'var(--foreground)',
  '--accent-foreground': 'var(--foreground)',
  '--sidebar-foreground': 'var(--foreground)',
  '--sidebar-accent-foreground': 'var(--foreground)',
  '--sidebar-primary': 'var(--primary)',
  '--sidebar-primary-foreground': 'var(--primary-foreground)',
  '--sidebar-ring': 'var(--ring)',
  '--glass-border': 'var(--sidebar-border)'
}

/** Clean white stock surfaces with Murasame's signature emerald-mint accent and subtle crimson details. */
export const MURASAME_LIGHT_THEME: ThemeDefinition = {
  id: MURASAME_LIGHT_THEME_ID,
  label: { en: 'Murasame', zh: '丛雨' },
  colorScheme: 'light',
  extends: 'chatluna.light',
  glass: true,
  tokens: {
    ...SHARED_ALIASES,
    '--background': '#ffffff',
    '--foreground': '#0d0d0d',
    '--card': '#ffffff',
    '--popover': '#ffffff',
    '--primary': '#2e7d52',
    '--primary-foreground': '#ffffff',
    '--secondary': '#f3f3f3',
    '--muted': '#f3f3f3',
    '--muted-foreground': '#5d5d5d',
    '--accent': '#eef7f1',
    '--destructive': '#c93a46',
    '--destructive-solid': '#b82e3a',
    '--destructive-foreground': '#ffffff',
    '--border': 'color-mix(in oklab, var(--foreground) 7.5%, transparent)',
    '--input': 'color-mix(in oklab, var(--foreground) 12%, transparent)',
    '--ring': '#4ca372',
    '--button-hover-mix': '14%',
    '--button-active-mix': '18%',
    '--sidebar': '#f9f9f9',
    '--sidebar-accent': '#e9f4ed',
    '--sidebar-border': 'color-mix(in oklab, var(--foreground) 7%, transparent)',
    '--chart-1': '#2e7d52',
    '--chart-2': '#b83a4b',
    '--chart-3': '#5ab07d',
    '--chart-4': '#d9a441',
    '--chart-5': '#6e6280',
    '--status-info': '#3b6ea5',
    '--status-success': '#2e7d52',
    '--status-warning': '#a46414',
    '--glass-ambient': '#c3ebd0',
    '--glass-sidebar-opacity': '58%',
    '--glass-blur': '12px',
    '--glass-saturate': '135%'
  }
}

/** Clean dark stock surfaces with Murasame's bright mint-jade accent and soft ruby highlights. */
export const MURASAME_DARK_THEME: ThemeDefinition = {
  id: MURASAME_DARK_THEME_ID,
  label: { en: 'Murasame', zh: '丛雨' },
  colorScheme: 'dark',
  extends: 'chatluna.dark',
  glass: true,
  tokens: {
    ...SHARED_ALIASES,
    '--background': '#0f0f0f',
    '--foreground': '#ececec',
    '--card': '#171717',
    '--popover': '#212121',
    '--primary': '#8adca4',
    '--primary-foreground': '#0e2416',
    '--secondary': '#212121',
    '--muted': '#212121',
    '--muted-foreground': '#a3a3a3',
    '--accent': '#1c2b21',
    '--destructive': '#f07b86',
    '--destructive-solid': '#b83846',
    '--destructive-foreground': '#fff5f6',
    '--border': 'rgb(255 255 255 / 0.085)',
    '--input': 'rgb(255 255 255 / 0.14)',
    '--ring': '#8adca4',
    '--sidebar': '#171717',
    '--sidebar-accent': '#1b2a20',
    '--sidebar-border': 'rgb(255 255 255 / 0.08)',
    '--chart-1': '#8adca4',
    '--chart-2': '#eb7a85',
    '--chart-3': '#5ec484',
    '--chart-4': '#e6be6c',
    '--chart-5': '#a495bd',
    '--status-info': '#8cbce6',
    '--status-success': '#8adca4',
    '--status-warning': '#efb85c',
    '--glass-ambient': '#27593a',
    '--glass-sidebar-opacity': '56%',
    '--glass-blur': '14px',
    '--glass-saturate': '140%'
  }
}

export const MURASAME_THEMES: readonly ThemeDefinition[] = [MURASAME_LIGHT_THEME, MURASAME_DARK_THEME]

export function isMurasameThemeId(id: string): boolean {
  return id === MURASAME_LIGHT_THEME_ID || id === MURASAME_DARK_THEME_ID
}
