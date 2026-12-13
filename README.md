# Lunarium

[![GitHub](https://img.shields.io/badge/GitHub-ChatLunaLab%2Flunarium-181717?style=flat-square&logo=github)](https://github.com/ChatLunaLab/lunarium)
[![License](https://img.shields.io/github/license/ChatLunaLab/lunarium?style=flat-square)](./LICENSE)

Official plugins, platform adapters, and services monorepo for [ChatLuna](https://github.com/ChatLunaLab/chatluna).

> Looking for standalone libraries and build tooling (`patchbay`, `qface`, `path-guard`, `yakumo-rolldown`)? See the sister repository [ChatLunaLab/lunaria](https://github.com/ChatLunaLab/lunaria).

## Packages

### Adapters (`packages/adapter/*`)

| Package | Version | License | Description |
| --- | --- | --- | --- |
| [`chatluna-plugin-adapter-clawbot`](./packages/adapter/clawbot) | [![npm](https://img.shields.io/npm/v/chatluna-plugin-adapter-clawbot?style=flat-square)](https://www.npmjs.com/package/chatluna-plugin-adapter-clawbot) | AGPL-3.0 | Satori adapter for ClawBot over the iLink HTTP API |

### Services (`packages/service/*`)

| Package | Version | License | Description |
| --- | --- | --- | --- |
| [`chatluna-plugin-puppeteer`](./packages/service/puppeteer) | [![npm](https://img.shields.io/npm/v/chatluna-plugin-puppeteer?style=flat-square)](https://www.npmjs.com/package/chatluna-plugin-puppeteer) | MIT | Puppeteer browser, HTML, SVG, and Canvas services for ChatLuna |

### Plugins (`packages/plugin/*`)

| Package | Version | License | Description |
| --- | --- | --- | --- |
| [`chatluna-plugin-market-info`](./packages/plugin/market-info) | [![npm](https://img.shields.io/npm/v/chatluna-plugin-market-info?style=flat-square)](https://www.npmjs.com/package/chatluna-plugin-market-info) | MIT | Query ChatLuna plugin market information and subscribe to updates |

## Directory Structure

Packages are organized by category under `packages/<category>/<name>`:

- `packages/adapter/*` — Chat platform adapters
- `packages/service/*` — Shared runtime services (browser rendering, TTS, etc.)
- `packages/plugin/*` — Feature plugins and commands
- `packages/provider/*` — Model and media providers (reserved)
- `packages/tool/*` — Agent tools and utilities (reserved)

## Development

```sh
yarn install
yarn typecheck && yarn lint && yarn build
```

## License

Unless otherwise noted in an individual package's `package.json`, packages in this repository are licensed under [MIT](./LICENSE).
