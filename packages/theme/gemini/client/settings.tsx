import * as React from 'react'
import { useRootContext, useStore, useTranslate } from '@chatluna/ui-client/client'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingRow,
  Slider,
  Switch
} from '@chatluna/ui-kit'
import { useStored } from '@chatluna/ui-storage'
import { isGeminiThemeId } from '../src/themes'
import { DEFAULT_GEMINI_PREFS, GEMINI_PREF_KEY, type MascotSize, parseGeminiPrefs } from './preferences'

export function GeminiAppearanceSettings(): React.ReactElement | null {
  const ctx = useRootContext()
  const { resolved } = useStore(ctx.theme.state)
  const t = useTranslate('themeGemini')
  const [prefs, setPrefs] = useStored(GEMINI_PREF_KEY, parseGeminiPrefs)

  if (!isGeminiThemeId(resolved.id)) return null

  const sizeLabel =
    prefs.size === 'sm' ? t('mascot.sizeSm') : prefs.size === 'lg' ? t('mascot.sizeLg') : t('mascot.sizeMd')

  return (
    <>
      <SettingRow
        title={t('mascot.glow')}
        description={t('mascot.glowDescription')}
        control={
          <Switch
            checked={prefs.starlightGlow}
            onCheckedChange={(checked) => setPrefs({ ...prefs, starlightGlow: checked })}
          />
        }
      />

      <SettingRow
        title={t('mascot.show')}
        description={t('mascot.showDescription')}
        control={
          <Switch
            checked={prefs.showMascot}
            onCheckedChange={(checked) => setPrefs({ ...prefs, showMascot: checked })}
          />
        }
      />

      {prefs.showMascot && (
        <>
          <SettingRow
            title={t('mascot.size')}
            description={t('mascot.sizeDescription')}
            control={
              <Select
                value={prefs.size}
                onValueChange={(value) => {
                  if (value === 'sm' || value === 'md' || value === 'lg') {
                    setPrefs({ ...prefs, size: value as MascotSize })
                  }
                }}
              >
                <SelectTrigger className="w-28 shrink-0">
                  <SelectValue>{sizeLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="sm">{t('mascot.sizeSm')}</SelectItem>
                    <SelectItem value="md">{t('mascot.sizeMd')}</SelectItem>
                    <SelectItem value="lg">{t('mascot.sizeLg')}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            }
          />

          <SettingRow
            title={t('mascot.opacity')}
            description={t('mascot.opacityDescription')}
            control={
              <div className="flex w-44 items-center gap-3">
                <Slider
                  min={20}
                  max={100}
                  step={5}
                  value={[Math.round(prefs.opacity * 100)]}
                  onValueChange={(next) => {
                    const first = Array.isArray(next) ? next[0] : next
                    if (typeof first === 'number' && Number.isFinite(first)) {
                      setPrefs({ ...prefs, opacity: Math.round(first) / 100 })
                    }
                  }}
                />
                <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">
                  {Math.round(prefs.opacity * 100)}%
                </span>
              </div>
            }
          />

          <SettingRow
            title={t('mascot.customUrl')}
            description={t('mascot.customUrlDescription')}
            control={
              <div className="flex w-72 max-w-full items-center gap-2">
                <Input
                  value={prefs.customUrl}
                  placeholder={t('mascot.customUrlPlaceholder')}
                  onChange={(event) => setPrefs({ ...prefs, customUrl: event.target.value })}
                />
                {prefs.customUrl !== DEFAULT_GEMINI_PREFS.customUrl && (
                  <Button variant="outline" size="sm" onClick={() => setPrefs({ ...prefs, customUrl: '' })}>
                    {t('mascot.reset')}
                  </Button>
                )}
              </div>
            }
          />
        </>
      )}
    </>
  )
}
