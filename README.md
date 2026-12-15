# [Lunarium](https://github.com/ChatLunaLab/lunarium)

A collection of official and community-maintained plugins, platform adapters, and services for [ChatLuna](https://github.com/ChatLunaLab/chatluna).

These packages are focused, self-contained extensions co-maintained by the ChatLuna team and community in a single monorepo for easier discovery and maintenance. Contributions and new plugins are welcome, and you can also use this repository as a reference when building your own ChatLuna adapters, services, or plugins.

## Packages

### Packs

- [Currency Pack (`chatluna-plugin-currency-pack`)](./packages/pack/currency) — Currency system pack: ledger, check-in, WebUI, and optional real-money top-ups

### Adapters

- [ClawBot (`chatluna-plugin-adapter-clawbot`)](./packages/adapter/clawbot) — Satori adapter for ClawBot over the iLink HTTP API

### Services

- [Currency (`chatluna-plugin-currency`)](./packages/service/currency) — Two-phase currency ledger, currency groups, scopes, atomic transfer/exchange, and per-command pricing
- [Currency Top-up (`chatluna-plugin-currency-topup`)](./packages/service/currency-topup) — Real-money top-up orders, provider registry, public webhook routing, and reconciliation
- [Puppeteer (`chatluna-plugin-puppeteer`)](./packages/service/puppeteer) — Browser, HTML, SVG, and Canvas rendering services

### Plugins

- [Currency Check-in (`chatluna-plugin-currency-checkin`)](./packages/plugin/currency-checkin) — Daily check-in rewards with random ranges, streak bonuses, and per-group scope
- [Currency Top-up: Signed Webhook (`chatluna-plugin-currency-topup-webhook`)](./packages/plugin/currency-topup-webhook) — Generic HMAC-SHA256 signed webhook top-up provider
- [Currency WebUI (`chatluna-plugin-currency-webui`)](./packages/plugin/currency-webui) — WebUI management console for currency balances, command pricing, ledger audit, and top-up orders
- [Market Info (`chatluna-plugin-market-info`)](./packages/plugin/market-info) — Query ChatLuna plugin market information and subscribe to updates

## History

Most packages here originated either from the [ChatLuna](https://github.com/ChatLunaLab/chatluna) core repository or from earlier standalone repositories (`chatluna-puppeteer`, `chatluna-market-info`). They were consolidated into Lunarium with their commit history preserved so users can install only the capabilities they need.

For shared libraries and build tooling, see [Lunaria](https://github.com/ChatLunaLab/lunaria).

## License

Unless otherwise specified in an individual package's `package.json`, packages in this repository are released under the [MIT](./LICENSE) license.

```
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
