import type { ThemeDefinition } from '@chatluna/ui-client/client'

export const CHRISTMAS_LIGHT_THEME_ID = 'theme.christmas.light'
export const CHRISTMAS_DARK_THEME_ID = 'theme.christmas.dark'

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

/** Warm snow-paper light palette with evergreen pine primary, holly crimson accents, and champagne gold rings. */
export const CHRISTMAS_LIGHT_THEME: ThemeDefinition = {
  id: CHRISTMAS_LIGHT_THEME_ID,
  label: { en: 'Christmas', zh: '圣诞节' },
  colorScheme: 'light',
  extends: 'chatluna.light',
  glass: true,
  tokens: {
    ...SHARED_ALIASES,
    '--background': '#fdfbf7',
    '--foreground': '#1e1b18',
    '--card': '#fffdf9',
    '--popover': '#fffdf9',
    '--primary': '#1d6b4a',
    '--primary-foreground': '#ffffff',
    '--secondary': '#f2ece1',
    '--muted': '#f4efe6',
    '--muted-foreground': '#685e53',
    '--accent': '#eae4d6',
    '--destructive': '#b92b2b',
    '--destructive-solid': '#a92424',
    '--destructive-foreground': '#ffffff',
    '--border': 'color-mix(in oklab, var(--foreground) 9%, transparent)',
    '--input': 'color-mix(in oklab, var(--foreground) 14%, transparent)',
    '--ring': '#c4933f',
    '--control-radius': '0.625rem',
    '--card-radius': '1.125rem',
    '--button-hover-mix': '14%',
    '--button-active-mix': '18%',
    '--sidebar': '#f5f0e6',
    '--sidebar-accent': '#e9e1d2',
    '--sidebar-border': 'color-mix(in oklab, var(--foreground) 8%, transparent)',
    '--chart-1': '#1d6b4a',
    '--chart-2': '#b92b2b',
    '--chart-3': '#c4933f',
    '--chart-4': '#4d8b70',
    '--chart-5': '#8c5a3c',
    '--status-info': '#386c8c',
    '--status-success': '#1d6b4a',
    '--status-warning': '#b37a24',
    '--glass-ambient': '#cfe4d6',
    '--glass-sidebar-opacity': '58%',
    '--glass-blur': '12px',
    '--glass-saturate': '135%'
  }
}

/** Silent-Night deep evergreen charcoal dark palette with luminous pine-mint primary and warm fireside crimson-gold glow. */
export const CHRISTMAS_DARK_THEME: ThemeDefinition = {
  id: CHRISTMAS_DARK_THEME_ID,
  label: { en: 'Christmas', zh: '圣诞节' },
  colorScheme: 'dark',
  extends: 'chatluna.dark',
  glass: true,
  tokens: {
    ...SHARED_ALIASES,
    '--background': '#0f1512',
    '--foreground': '#f2ece1',
    '--card': '#151e1a',
    '--popover': '#1b2621',
    '--primary': '#6cc99b',
    '--primary-foreground': '#0c2016',
    '--secondary': '#1c2722',
    '--muted': '#1a241f',
    '--muted-foreground': '#a59d90',
    '--accent': '#223029',
    '--destructive': '#eb6e6e',
    '--destructive-solid': '#b53434',
    '--destructive-foreground': '#fff5f5',
    '--border': 'rgb(255 244 224 / 0.095)',
    '--input': 'rgb(255 244 224 / 0.15)',
    '--ring': '#e8c26d',
    '--control-radius': '0.625rem',
    '--card-radius': '1.125rem',
    '--sidebar': '#121a16',
    '--sidebar-accent': '#1e2c25',
    '--sidebar-border': 'rgb(255 244 224 / 0.085)',
    '--chart-1': '#6cc99b',
    '--chart-2': '#e36464',
    '--chart-3': '#e8c26d',
    '--chart-4': '#8ab8d6',
    '--chart-5': '#d49a6a',
    '--status-info': '#8ab8d6',
    '--status-success': '#6cc99b',
    '--status-warning': '#e8c26d',
    '--glass-ambient': '#3e2529',
    '--glass-sidebar-opacity': '56%',
    '--glass-blur': '14px',
    '--glass-saturate': '140%'
  }
}

export const CHRISTMAS_THEMES: readonly ThemeDefinition[] = [CHRISTMAS_LIGHT_THEME, CHRISTMAS_DARK_THEME]

export function isChristmasThemeId(id: string): boolean {
  return id === CHRISTMAS_LIGHT_THEME_ID || id === CHRISTMAS_DARK_THEME_ID
}
