import flake1 from './assets/flake-1.webp'
import flake2 from './assets/flake-2.webp'
import flake3 from './assets/flake-3.webp'
import garland from './assets/garland.webp'
import hat from './assets/hat.webp'
import holly from './assets/holly.webp'
import lightsA from './assets/lights-a.webp'
import lightsB from './assets/lights-b.webp'
import snowcap from './assets/snowcap.webp'

const ARTWORK = {
  'flake-1': flake1,
  'flake-2': flake2,
  'flake-3': flake3,
  garland,
  hat,
  holly,
  'lights-a': lightsA,
  'lights-b': lightsB,
  snowcap
}

/** Bundled sprite URLs as custom properties, kept out of `styles.ts` so the stylesheet stays importable without a bundler. */
export const CHRISTMAS_ARTWORK_CSS = `@layer chatluna-theme {
  :root[data-theme^='theme.christmas.'] {
${Object.entries(ARTWORK)
  .map(([name, url]) => `    --xmas-${name}: url("${url}");`)
  .join('\n')}
  }
}`
