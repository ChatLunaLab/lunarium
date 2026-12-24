import type { ThemeDefinition } from '@chatluna/ui-client/client'

export const GEMINI_LIGHT_THEME_ID = 'theme.gemini.light'
export const GEMINI_DARK_THEME_ID = 'theme.gemini.dark'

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

/** Clean white stock surfaces with Gemini's starlight blue-violet primary accent. */
export const GEMINI_LIGHT_THEME: ThemeDefinition = {
  id: GEMINI_LIGHT_THEME_ID,
  label: { en: 'Gemini', zh: '极其猫' },
  colorScheme: 'light',
  extends: 'chatluna.light',
  glass: true,
  tokens: {
    ...SHARED_ALIASES,
    '--background': '#ffffff',
    '--foreground': '#0d0d0d',
    '--card': '#ffffff',
    '--popover': '#ffffff',
    '--primary': '#5b60dc',
    '--primary-foreground': '#ffffff',
    '--secondary': '#f3f3f3',
    '--muted': '#f3f3f3',
    '--muted-foreground': '#5d5d5d',
    '--accent': '#f1f0ff',
    '--destructive': '#d4342c',
    '--destructive-solid': '#c52a25',
    '--destructive-foreground': '#ffffff',
    '--border': 'color-mix(in oklab, var(--foreground) 7.5%, transparent)',
    '--input': 'color-mix(in oklab, var(--foreground) 12%, transparent)',
    '--ring': '#8580f0',
    '--button-hover-mix': '14%',
    '--button-active-mix': '18%',
    '--sidebar': '#f9f9f9',
    '--sidebar-accent': '#ecebff',
    '--sidebar-border': 'color-mix(in oklab, var(--foreground) 7%, transparent)',
    '--chart-1': '#5b60dc',
    '--chart-2': '#8e6ce8',
    '--chart-3': '#5ca8f5',
    '--chart-4': '#e26ea5',
    '--chart-5': '#d9a441',
    '--status-info': '#4f73e8',
    '--status-success': '#2f7d4f',
    '--status-warning': '#a46414',
    '--glass-ambient': '#d4cffc',
    '--glass-sidebar-opacity': '58%',
    '--glass-blur': '12px',
    '--glass-saturate': '135%'
  }
}

/** Clean dark stock surfaces with Gemini's luminous periwinkle-violet accent. */
export const GEMINI_DARK_THEME: ThemeDefinition = {
  id: GEMINI_DARK_THEME_ID,
  label: { en: 'Gemini', zh: '极其猫' },
  colorScheme: 'dark',
  extends: 'chatluna.dark',
  glass: true,
  tokens: {
    ...SHARED_ALIASES,
    '--background': '#0f0f0f',
    '--foreground': '#ececec',
    '--card': '#171717',
    '--popover': '#212121',
    '--primary': '#9fa8ff',
    '--primary-foreground': '#12142b',
    '--secondary': '#212121',
    '--muted': '#212121',
    '--muted-foreground': '#a3a3a3',
    '--accent': '#212036',
    '--destructive': '#ff6f66',
    '--destructive-solid': '#c53832',
    '--destructive-foreground': '#fff5f5',
    '--border': 'rgb(255 255 255 / 0.085)',
    '--input': 'rgb(255 255 255 / 0.14)',
    '--ring': '#b4a6ff',
    '--sidebar': '#171717',
    '--sidebar-accent': '#1d1c30',
    '--sidebar-border': 'rgb(255 255 255 / 0.08)',
    '--chart-1': '#9fa8ff',
    '--chart-2': '#c2a6ff',
    '--chart-3': '#7dc8f7',
    '--chart-4': '#f28db8',
    '--chart-5': '#f5cf6e',
    '--status-info': '#9fa8ff',
    '--status-success': '#6ecf96',
    '--status-warning': '#efb85c',
    '--glass-ambient': '#3a3470',
    '--glass-sidebar-opacity': '56%',
    '--glass-blur': '14px',
    '--glass-saturate': '140%'
  }
}

export const GEMINI_THEMES: readonly ThemeDefinition[] = [GEMINI_LIGHT_THEME, GEMINI_DARK_THEME]

export function isGeminiThemeId(id: string): boolean {
  return id === GEMINI_LIGHT_THEME_ID || id === GEMINI_DARK_THEME_ID
}
