import * as React from 'react'
import { useRootContext, useStore } from '@chatluna/ui-client/client'
import { useStored } from '@chatluna/ui-storage'
import { isMurasameThemeId } from '../src/themes'
import murasameArtwork from './assets/murasame.webp'
import { isSafeImageUrl, MASCOT_WIDTH, MURASAME_PREF_KEY, parseMurasamePrefs } from './preferences'

export function MurasameOverlay(): React.ReactElement | null {
  const ctx = useRootContext()
  const { resolved } = useStore(ctx.theme.state)
  const [prefs] = useStored(MURASAME_PREF_KEY, parseMurasamePrefs)
  const [dodging, setDodging] = React.useState(false)
  const active = isMurasameThemeId(resolved.id) && prefs.showMascot
  const width = MASCOT_WIDTH[prefs.size]

  React.useEffect(() => {
    if (!active || typeof window === 'undefined') {
      setDodging(false)
      return
    }
    const onPointerMove = (event: PointerEvent) => {
      const margin = 28
      const hitX = event.clientX >= window.innerWidth - width - margin
      const hitY = event.clientY >= window.innerHeight - width * 1.15 - margin
      setDodging((prev) => (prev === (hitX && hitY) ? prev : hitX && hitY))
    }
    const onPointerLeave = () => setDodging(false)
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerleave', onPointerLeave, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerleave', onPointerLeave)
    }
  }, [active, width])

  if (!active) return null

  const src = isSafeImageUrl(prefs.customUrl) ? prefs.customUrl.trim() : murasameArtwork

  return (
    <div
      aria-hidden="true"
      data-slot="theme-murasame-mascot"
      data-dodging={dodging ? 'true' : undefined}
      className="chatluna-murasame-mascot"
      style={{ width, opacity: prefs.opacity }}
    >
      <img src={src} alt="" draggable={false} decoding="async" className="block h-auto w-full object-contain" />
    </div>
  )
}
