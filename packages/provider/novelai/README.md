# chatluna-plugin-provider-novelai

NovelAI image generation for ChatLuna. The provider only serves the `draw` modality, so its models can be picked for the drawing role and never appear among chat models.

## Setup

Install the package, then add **NovelAI** on the WebUI model adapters page and paste a Persistent Token (`pst-...`). Several tokens, separated by commas, are tried in order.

```yaml
- id: chatluna-provider-novelai
  name: chatluna-plugin-provider-novelai
  config:
    id: novelai
    apiKey: pst-...
```

Then use an address such as `novelai:nai-diffusion-5-full`.

## Models

| Model                                                   | References                       |
| ------------------------------------------------------- | -------------------------------- |
| `nai-diffusion-5-full`, `nai-diffusion-5-curated`       | none                             |
| `nai-diffusion-5-full-medium` (14 steps, fixed sampler) | none                             |
| `nai-diffusion-4-5-full`, `nai-diffusion-4-5-curated`   | vibe transfer, precise reference |
| `nai-diffusion-4-full`, `nai-diffusion-4-curated`       | vibe transfer                    |

`size` takes `WIDTHxHEIGHT`, a ratio (`2:3`) or `portrait` / `landscape` / `square`, and is fitted to NovelAI's multiples of 64. `n` draws one image after another, because an account can only draw one at a time.

## Per-request options

`providerOptions.novelai` overrides the configured defaults for one call: `negativePrompt`, `steps`, `scale`, `sampler`, `noiseSchedule`, `cfgRescale`, `ucPreset`, `qualityToggle`, `transparent`, `referenceMode`, `referenceStrength`, `referenceFidelity`, and `characters` (`[{ prompt, negativePrompt?, position? }]`, position `A1` to `E5` or `x,y`).

These options, and the top-level `negativePrompt` and `seed`, reach the provider through `ctx.ai.draw(address)` bindings. The options of the higher-level draw helper need [ChatLunaLab/v2#765](https://github.com/ChatLunaLab/v2/pull/765).

## Notes

- Vibe transfer encodes each new reference image with a separate, paid request. Encodings are kept per model and API address in `provider-novelai/vibes` under the ChatLuna data directory (the 500 most recently used), so reusing an image is free. Delete that folder to clear them.
- Saving a provider registered as `novelai` checks its tokens without spending Anlas. Fetching models before the first save, and saving under another registration name, list the built-in models without that check; a bad token then shows up on the first drawing. Testing a model only checks that it can be created; it does not draw.
- A `429` means the account is already drawing. It is not retried on the same token.

The request format follows the MIT-licensed NovelAI connector of [media-luna](https://github.com/yabo083/media-luna/tree/feat/connector-novelai).
