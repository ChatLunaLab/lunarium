# chatluna-plugin-character-world

Multi-character living world simulation service for ChatLuna v2:

- **3-tier hybrid simulation**:
  - `deterministic`: zero-token Utility AI + Smart Objects + categorized thoughts + lazy offline catch-up.
  - `hybrid`: deterministic world + 1× daily LLM schedule planning + co-living neighbor micro-scenes (auto-freezes LLM after idle days).
  - `autonomous`: preset-coupled background heartbeat with read-only curiosity web search, diary/notes, easel sketches, memory reflections, outing keepsakes, quiet hours, and daily budget caps.
- **Plugin Spatialization**: automatically maps `draw` (Photo Album / Easel), `speak` (Microphone), `web_search` (Computer), `memory` (Bookshelf), and `schedule` (Calendar) onto physical room objects.
- **Seamless Character Engine Integration**: overrides static rhythm via priority `order`, supplies expire-to-baseline `mood`/`doing`, registers `<plan>` & `world_*` tools, and injects compact `<world>` + recent world logs into `<turn>`.
