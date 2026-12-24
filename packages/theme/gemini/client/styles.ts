export const GEMINI_CSS = `@layer chatluna-theme {
  :root[data-theme='theme.gemini.light']:not([data-gemini-glow='off']) [data-control='button'][data-variant='default'] {
    background-image: linear-gradient(135deg, #4f73e8 0%, #6862e3 54%, #8b6ce8 100%);
  }

  :root[data-theme='theme.gemini.dark']:not([data-gemini-glow='off']) [data-control='button'][data-variant='default'] {
    background-image: linear-gradient(135deg, #8db2ff 0%, #a59eff 55%, #c4a7ff 100%);
  }

  :root[data-theme^='theme.gemini.']:not([data-gemini-glow='off']) [data-slot='chat-composer']:focus-within {
    border-color: color-mix(in oklab, var(--primary) 48%, var(--border));
    box-shadow: 0 0 0 2px color-mix(in oklab, var(--primary) 16%, transparent);
  }

  .chatluna-gemini-mascot {
    position: fixed;
    right: 14px;
    bottom: 8px;
    z-index: 32;
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
    transition: opacity 220ms ease, transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
    transform-origin: bottom right;
    filter: drop-shadow(0 8px 20px rgb(91 96 220 / 0.18));
  }

  :root.dark .chatluna-gemini-mascot {
    filter: drop-shadow(0 10px 26px rgb(159 168 255 / 0.24));
  }

  .chatluna-gemini-mascot[data-dodging='true'] {
    opacity: 0.16 !important;
    transform: translateY(8px) scale(0.97);
  }

  @media (max-width: 767px) {
    .chatluna-gemini-mascot {
      display: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .chatluna-gemini-mascot {
      transition: none;
    }
  }
}`
