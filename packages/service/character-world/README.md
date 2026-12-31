# chatluna-plugin-character-world

Multi-character living world simulation service for ChatLuna v2:

- **3-tier hybrid simulation**:
  - `deterministic`: zero-token Utility AI + Smart Objects + categorized thoughts + lazy offline catch-up.
  - `hybrid`: deterministic world + 1× daily LLM schedule planning + co-living neighbor micro-scenes (auto-freezes LLM after idle days).
  - `autonomous`: preset-coupled background heartbeat with read-only curiosity web search, diary/notes, easel sketches, memory reflections, outing keepsakes, quiet hours, and daily budget caps.
- **Plugin Spatialization**: automatically maps `draw` (Photo Album / Easel), `speak` (Microphone), `web_search` (Computer), `memory` (Bookshelf), and `schedule` (Calendar) onto physical room objects.
- **Seamless Character Engine Integration**: overrides static rhythm via priority `order`, supplies expire-to-baseline `mood`/`doing`, registers `<plan>` & `world_*` tools, and injects compact `<world>` + recent world logs into `<turn>`.

## Behavior worth knowing

- **Daily schedule**: generated from the weekday, persona, agreed plans, yesterday, weather, memories, and (unless group lurking is off) recent group chat. Small gaps and overlaps are repaired; a day with implausible sleep or large holes is rejected. Regenerating keeps agreed `<plan>` blocks and tomorrow's plans, and a failed attempt leaves the current schedule alone.
- **Autonomous tools**: with an empty tool list, a resident may only call tools that declare `effect: 'read'`. Tools that write, execute, or declare nothing must be listed by name. Actions that were not offered are refused.
- **World tools in chat**: `world_*` calls always act as the character that made them.
- **Costs**: a failed heartbeat uses up its slot and cooldown, and the daily encounter allowance survives restarts.
- **Log retention**: routine events (activities, meals, deliveries, schedules, wake-ups, plans, offline summaries) are deleted after 30 days. Diaries, sketches, gifts, discoveries, and encounters are kept.
