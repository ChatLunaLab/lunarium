# Agent Note: Illustrated Theme Decorations Instead of CSS Effects

Status: implemented

## Problem

The three WebUI theme packages (`packages/theme/christmas`, `gemini`, `murasame`) decorated stock controls with
generic CSS effects: a 2px primary-colored bar inset on the left of the rounded active sidebar item, diffuse colored
glow shadows on hovered buttons and the focused composer, and, in the Christmas theme, gold rings, gradient top lines
and hand-coded inline SVG ornaments on every card, button and input. The effects read as filler rather than as part of
each theme, repeated on every instance of a control, and clashed with the illustrated mascot each theme ships.

The Christmas theme also set `position: relative; overflow: hidden` on buttons from the `chatluna-theme` layer. That
layer outranks utilities, so it could override positioning utilities on a button.

## Decision

### All three themes

- The active sidebar item keeps the stock sliding highlight only. The `inset 2px 0 0 0 var(--primary)` rule is removed.
- Diffuse colored glow shadows on primary buttons and the composer are removed. The composer focus state is a tinted
  border plus a 2px ring.
- `gemini` keeps its blue-to-violet gradient fill on primary buttons under the existing `glow` preference; the
  setting is relabeled to describe a gradient rather than a glow.

### Christmas

- Decorations are bundled sprites drawn in the style of the kitten mascot (`client/assets/*.webp`): a tileable pine
  garland, two alternating bulb strips, three snowflakes, a holly sprig, a Santa hat and a snow cap. They were
  generated with the mascot as the style reference and keyed to transparency, so the package ships no third-party
  artwork.
- `client/artwork.ts` imports the sprites and exposes them as `--xmas-*` custom properties in `CHRISTMAS_ARTWORK_CSS`.
  `client/styles.ts` only references the properties, so it stays importable in Node tests without a bundler.
  `client/index.ts` registers both strings as one presentation stylesheet.
- Only singular elements are decorated, all under the `festiveControls` preference:
  - primary buttons (`default` variant, excluding icon and `xs` sizes) get a snow cap through `border-image` with an
    outset, which changes neither layout nor positioning;
  - the active, expanded sidebar item gets a holly sprig as its trailing element (`ThemeParts.sidebarItem`), unless
    the item already has a trailing element;
  - the product logo mark gets a Santa hat, pivoted on its brim centre so the brim stays tangent to the round mark.
    Outside the macOS desktop shell, where the garland already starts right of the window controls, a mask fades the
    garland out over the first 38px so it does not cover the hat.
- `ThemeParts` for `button`, `card` and `field` are removed, together with the shell-ambient, page-header, card and
  input overrides. The `--christmas-holly` and `--christmas-gold` tokens are removed because nothing reads them.
- The top garland is a repeating sprite with two bulb layers that cross-fade by opacity. Snowfall is 26 sprite flakes
  at three depths, animated with `transform` only. Both still respect `prefers-reduced-motion`.

## Alternatives considered

- Keeping the accent bar but restyling it (shorter, rounded): it still duplicates the stock highlight, which already
  marks the active item.
- Refining the inline SVG ornaments: hand-coded SVG cannot match the painted mascot, and per-card ornaments repeat
  dozens of times per page.
- Importing sprites directly in `styles.ts`: the tests load that module in Node, where `.webp` imports fail.
- Pseudo-element snow on buttons: needs `position: relative` in the theme layer, which outranks utilities.

## Consequences

- Cards, inputs, the page header and the shell background look identical to the stock theme; a theme's identity comes
  from its palette, mascot and a few illustrated details.
- The Christmas browser bundle grows by roughly 80 KB of sprites; the small ones are inlined as data URLs.
- New Christmas ornaments are added as a sprite plus one entry in `client/artwork.ts`.
- The snow cap geometry in `styles.ts` is tied to the `snowcap.webp` slice sizes (33px top, 21px sides); replacing the
  sprite requires updating the `border-image` slice values.
