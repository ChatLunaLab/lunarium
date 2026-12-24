export const CHRISTMAS_CSS = `@layer chatluna-theme {
  :root[data-theme^='theme.christmas.']:not([data-christmas-controls='off']) [data-control='button'][data-variant='default']:not([data-size^='icon'], [data-size='xs']) {
    border-image: var(--xmas-snowcap) 33 21 0 21 / 11px 7px 0 7px / 4px 1px 0 1px round;
  }

  :root[data-theme^='theme.christmas.']:not([data-christmas-controls='off']) [data-product-logo] > span:first-child {
    position: relative;
  }

  :root[data-theme^='theme.christmas.']:not([data-christmas-controls='off']) [data-product-logo] > span:first-child::after {
    content: '';
    position: absolute;
    top: -19%;
    left: -8%;
    width: 60%;
    aspect-ratio: 93 / 64;
    background: var(--xmas-hat) center / contain no-repeat;
    /* Pivot on the brim centre so the brim stays tangent to the round mark. */
    transform-origin: 63.4% 73%;
    transform: rotate(-22deg);
    pointer-events: none;
  }

  .chatluna-xmas-holly {
    flex-shrink: 0;
    width: 18px;
    height: 16px;
    margin-left: auto;
    background: var(--xmas-holly) center / contain no-repeat;
  }

  .chatluna-xmas-garland {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    height: 26px;
    z-index: 34;
    pointer-events: none;
    overflow: hidden;
    user-select: none;
    -webkit-user-select: none;
  }

  /* Painted after the bulbs so their sockets tuck behind the needles. */
  .chatluna-xmas-garland::after {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--xmas-garland) repeat-x 0 -15px / auto 30px;
  }

  :root[data-desktop-platform='win32'] .chatluna-xmas-garland,
  :root[data-desktop-platform='linux'] .chatluna-xmas-garland {
    top: 36px;
  }

  :root[data-desktop-platform='darwin'] .chatluna-xmas-garland {
    left: 76px;
  }

  /* Keep the corner clear so the garland does not cover the Santa hat on the logo. */
  :root:not([data-christmas-controls='off'], [data-desktop-platform='darwin']) .chatluna-xmas-garland {
    mask-image: linear-gradient(to right, transparent 38px, #000 72px);
  }

  .chatluna-xmas-lights {
    position: absolute;
    top: 7px;
    left: 0;
    right: 0;
    height: 17px;
    background: repeat-x 0 0 / auto 17px;
    filter: drop-shadow(0 0 3px rgb(255 221 150 / 0.7));
    animation: chatluna-xmas-twinkle 2.6s ease-in-out infinite;
    will-change: opacity;
  }

  .chatluna-xmas-lights[data-phase='a'] {
    background-image: var(--xmas-lights-a);
  }

  .chatluna-xmas-lights[data-phase='b'] {
    background-image: var(--xmas-lights-b);
    animation-delay: -1.3s;
  }

  @keyframes chatluna-xmas-twinkle {
    0%,
    100% {
      opacity: 0.6;
    }
    50% {
      opacity: 1;
    }
  }

  .chatluna-xmas-snow-layer {
    position: fixed;
    inset: 0;
    z-index: 30;
    pointer-events: none;
    overflow: hidden;
    contain: strict;
    user-select: none;
    -webkit-user-select: none;
  }

  .chatluna-xmas-flake {
    position: absolute;
    top: -20px;
    left: var(--flake-x, 50%);
    background: center / contain no-repeat;
    opacity: var(--flake-opacity, 0.8);
    animation: chatluna-xmas-fall var(--flake-duration, 12s) linear var(--flake-delay, 0s) infinite;
    will-change: transform;
  }

  .chatluna-xmas-flake[data-shape='0'] {
    background-image: var(--xmas-flake-1);
  }

  .chatluna-xmas-flake[data-shape='1'] {
    background-image: var(--xmas-flake-2);
  }

  .chatluna-xmas-flake[data-shape='2'] {
    background-image: var(--xmas-flake-3);
  }

  @keyframes chatluna-xmas-fall {
    0% {
      transform: translate3d(0, -20px, 0) rotate(0deg);
    }
    50% {
      transform: translate3d(var(--flake-drift, 18px), 52vh, 0) rotate(90deg);
    }
    100% {
      transform: translate3d(0, 105vh, 0) rotate(180deg);
    }
  }

  .chatluna-xmas-mascot {
    position: fixed;
    right: 14px;
    bottom: 8px;
    z-index: 32;
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
    transition: opacity 220ms ease, transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
    transform-origin: bottom right;
    filter: drop-shadow(0 8px 22px rgb(0 0 0 / 0.16));
  }

  :root.dark .chatluna-xmas-mascot {
    filter: drop-shadow(0 10px 26px rgb(0 0 0 / 0.48));
  }

  .chatluna-xmas-mascot[data-dodging='true'] {
    opacity: 0.16 !important;
    transform: translateY(8px) scale(0.97);
  }

  @media (max-width: 767px) {
    .chatluna-xmas-mascot {
      display: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .chatluna-xmas-lights,
    .chatluna-xmas-flake {
      animation: none;
    }
    .chatluna-xmas-snow-layer {
      display: none;
    }
    .chatluna-xmas-mascot {
      transition: none;
    }
  }
}`
