import * as React from 'react'
import { useRootContext, useStore } from '@chatluna/ui-client/client'
import { useStored } from '@chatluna/ui-storage'
import { isChristmasThemeId } from '../src/themes'
import christmasArtwork from './assets/christmas.webp'
import { CHRISTMAS_PREF_KEY, isSafeImageUrl, MASCOT_WIDTH, parseChristmasPrefs } from './preferences'

const FLAKE_DEPTHS = [
  { size: 8, opacity: 0.45, duration: 15 },
  { size: 11, opacity: 0.6, duration: 11 },
  { size: 14, opacity: 0.8, duration: 8.5 }
]

// Deterministic three-depth snowfall so renders stay pure and animate on the compositor only.
const SNOWFLAKES = Array.from({ length: 26 }, (_, idx) => {
  const depth = FLAKE_DEPTHS[idx % 3]
  const duration = depth.duration + (idx % 4)
  return {
    id: idx,
    shape: (idx * 7) % 3,
    style: {
      width: depth.size,
      height: depth.size,
      '--flake-x': `${((idx * 37 + 11) % 96) + 2}%`,
      '--flake-duration': `${duration}s`,
      '--flake-delay': `${(-((idx * 1.7) % duration)).toFixed(1)}s`,
      '--flake-drift': `${(idx % 2 === 0 ? 1 : -1) * (12 + (idx % 4) * 6)}px`,
      '--flake-opacity': depth.opacity
    }
  }
})

function TopGarland(): React.ReactElement {
  return (
    <div aria-hidden="true" data-slot="theme-christmas-garland" className="chatluna-xmas-garland">
      <div data-phase="a" className="chatluna-xmas-lights" />
      <div data-phase="b" className="chatluna-xmas-lights" />
    </div>
  )
}

function SnowfallLayer(): React.ReactElement {
  return (
    <div aria-hidden="true" data-slot="theme-christmas-snow" className="chatluna-xmas-snow-layer">
      {SNOWFLAKES.map((flake) => (
        <span key={flake.id} data-shape={flake.shape} className="chatluna-xmas-flake" style={flake.style} />
      ))}
    </div>
  )
}

export function ChristmasOverlay(): React.ReactElement | null {
  const ctx = useRootContext()
  const { resolved } = useStore(ctx.theme.state)
  const [prefs] = useStored(CHRISTMAS_PREF_KEY, parseChristmasPrefs)
  const [dodging, setDodging] = React.useState(false)
  const themeActive = isChristmasThemeId(resolved.id)
  const mascotActive = themeActive && prefs.showMascot
  const width = MASCOT_WIDTH[prefs.size]

  React.useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    if (themeActive && !prefs.festiveControls) root.dataset['christmasControls'] = 'off'
    else delete root.dataset['christmasControls']
    return () => {
      delete root.dataset['christmasControls']
    }
  }, [themeActive, prefs.festiveControls])

  React.useEffect(() => {
    if (!mascotActive || typeof window === 'undefined') {
      setDodging(false)
      return
    }
    const onPointerMove = (event: PointerEvent) => {
      const margin = 28
      const hitX = event.clientX >= window.innerWidth - width - margin
      const hitY = event.clientY >= window.innerHeight - width - margin
      setDodging((prev) => (prev === (hitX && hitY) ? prev : hitX && hitY))
    }
    const onPointerLeave = () => setDodging(false)
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerleave', onPointerLeave, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerleave', onPointerLeave)
    }
  }, [mascotActive, width])

  if (!themeActive) return null

  const src = isSafeImageUrl(prefs.customUrl) ? prefs.customUrl.trim() : christmasArtwork

  return (
    <>
      {prefs.showGarland && <TopGarland />}
      {prefs.showSnow && <SnowfallLayer />}
      {mascotActive && (
        <div
          aria-hidden="true"
          data-slot="theme-christmas-mascot"
          data-dodging={dodging ? 'true' : undefined}
          className="chatluna-xmas-mascot"
          style={{ width, opacity: prefs.opacity }}
        >
          <img src={src} alt="" draggable={false} decoding="async" className="block h-auto w-full object-contain" />
        </div>
      )}
    </>
  )
}
