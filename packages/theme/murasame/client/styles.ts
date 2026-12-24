export const MURASAME_CSS = `@layer chatluna-theme {
  :root[data-theme^='theme.murasame.'] [data-slot='chat-composer']:focus-within {
    border-color: color-mix(in oklab, var(--primary) 42%, var(--border));
    box-shadow: 0 0 0 2px color-mix(in oklab, var(--primary) 12%, transparent);
  }

  .chatluna-murasame-mascot {
    position: fixed;
    right: 14px;
    bottom: 4px;
    z-index: 32;
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
    transition: opacity 220ms ease, transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
    transform-origin: bottom right;
    filter: drop-shadow(0 8px 20px rgb(0 0 0 / 0.14));
  }

  :root.dark .chatluna-murasame-mascot {
    filter: drop-shadow(0 10px 24px rgb(0 0 0 / 0.45));
  }

  .chatluna-murasame-mascot[data-dodging='true'] {
    opacity: 0.16 !important;
    transform: translateY(8px) scale(0.97);
  }

  @media (max-width: 767px) {
    .chatluna-murasame-mascot {
      display: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .chatluna-murasame-mascot {
      transition: none;
    }
  }
}`
