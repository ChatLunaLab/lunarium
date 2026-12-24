import * as React from 'react'
import { useRootContext, useStore } from '@chatluna/ui-client/client'
import { useStored } from '@chatluna/ui-storage'
import { isGeminiThemeId } from '../src/themes'
import geminiArtwork from './assets/gemini.webp'
import { GEMINI_PREF_KEY, isSafeImageUrl, MASCOT_WIDTH, parseGeminiPrefs } from './preferences'

export function GeminiOverlay(): React.ReactElement | null {
  const ctx = useRootContext()
  const { resolved } = useStore(ctx.theme.state)
  const [prefs] = useStored(GEMINI_PREF_KEY, parseGeminiPrefs)
  const [dodging, setDodging] = React.useState(false)
  const themeActive = isGeminiThemeId(resolved.id)
  const mascotActive = themeActive && prefs.showMascot
  const width = MASCOT_WIDTH[prefs.size]

  React.useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    if (themeActive && !prefs.starlightGlow) root.dataset['geminiGlow'] = 'off'
    else delete root.dataset['geminiGlow']
    return () => {
      delete root.dataset['geminiGlow']
    }
  }, [themeActive, prefs.starlightGlow])

  React.useEffect(() => {
    if (!mascotActive || typeof window === 'undefined') {
      setDodging(false)
      return
    }
    const onPointerMove = (event: PointerEvent) => {
      const margin = 28
      const hitX = event.clientX >= window.innerWidth - width - margin
      const hitY = event.clientY >= window.innerHeight - width * 1.2 - margin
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

  if (!mascotActive) return null

  const src = isSafeImageUrl(prefs.customUrl) ? prefs.customUrl.trim() : geminiArtwork

  return (
    <div
      aria-hidden="true"
      data-slot="theme-gemini-mascot"
      data-dodging={dodging ? 'true' : undefined}
      className="chatluna-gemini-mascot"
      style={{ width, opacity: prefs.opacity }}
    >
      <img src={src} alt="" draggable={false} decoding="async" className="block h-auto w-full object-contain" />
    </div>
  )
}
