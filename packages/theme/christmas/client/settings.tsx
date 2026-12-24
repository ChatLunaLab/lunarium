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
import { isChristmasThemeId } from '../src/themes'
import { CHRISTMAS_PREF_KEY, DEFAULT_CHRISTMAS_PREFS, type MascotSize, parseChristmasPrefs } from './preferences'

export function ChristmasAppearanceSettings(): React.ReactElement | null {
  const ctx = useRootContext()
  const { resolved } = useStore(ctx.theme.state)
  const t = useTranslate('themeChristmas')
  const [prefs, setPrefs] = useStored(CHRISTMAS_PREF_KEY, parseChristmasPrefs)

  if (!isChristmasThemeId(resolved.id)) return null

  const sizeLabel =
    prefs.size === 'sm' ? t('festive.sizeSm') : prefs.size === 'lg' ? t('festive.sizeLg') : t('festive.sizeMd')

  return (
    <>
      <SettingRow
        title={t('festive.snow')}
        description={t('festive.snowDescription')}
        control={
          <Switch checked={prefs.showSnow} onCheckedChange={(checked) => setPrefs({ ...prefs, showSnow: checked })} />
        }
      />

      <SettingRow
        title={t('festive.garland')}
        description={t('festive.garlandDescription')}
        control={
          <Switch
            checked={prefs.showGarland}
            onCheckedChange={(checked) => setPrefs({ ...prefs, showGarland: checked })}
          />
        }
      />

      <SettingRow
        title={t('festive.controls')}
        description={t('festive.controlsDescription')}
        control={
          <Switch
            checked={prefs.festiveControls}
            onCheckedChange={(checked) => setPrefs({ ...prefs, festiveControls: checked })}
          />
        }
      />

      <SettingRow
        title={t('festive.mascot')}
        description={t('festive.mascotDescription')}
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
            title={t('festive.size')}
            description={t('festive.sizeDescription')}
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
                    <SelectItem value="sm">{t('festive.sizeSm')}</SelectItem>
                    <SelectItem value="md">{t('festive.sizeMd')}</SelectItem>
                    <SelectItem value="lg">{t('festive.sizeLg')}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            }
          />

          <SettingRow
            title={t('festive.opacity')}
            description={t('festive.opacityDescription')}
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
            title={t('festive.customUrl')}
            description={t('festive.customUrlDescription')}
            control={
              <div className="flex w-72 max-w-full items-center gap-2">
                <Input
                  value={prefs.customUrl}
                  placeholder={t('festive.customUrlPlaceholder')}
                  onChange={(event) => setPrefs({ ...prefs, customUrl: event.target.value })}
                />
                {prefs.customUrl !== DEFAULT_CHRISTMAS_PREFS.customUrl && (
                  <Button variant="outline" size="sm" onClick={() => setPrefs({ ...prefs, customUrl: '' })}>
                    {t('festive.reset')}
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
