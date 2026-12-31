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
- **Log retention**: routine events (activities, meals, deliveries, schedules, wake-ups, plans, offline summaries, hearsay, health) are deleted after 30 days. Diaries, sketches, gifts, discoveries, and encounters are kept.

## Daily condition

- **Outfits**: picked each day from the resident's wardrobe (or a built-in seasonal list) by season, weather and occasion. `world_outfit` changes today's outfit or edits the wardrobe.
- **Sleep debt**: judged per whole day against the usual sleep window. Two hours or more drains energy faster and makes naps likelier.
- **Colds**: a rainy outing without an umbrella (an item named 伞 or tagged `umbrella`) can end in a cold. It lasts up to 40 hours, less with sleep. Turn off with `allowIllness`.
- **Pantry**: cooking and snacks chosen by the simulation use up the kitchen; an outing restocks it when it runs low. Using the kitchen from chat or the WebUI does not consume anything.
- **Life phases**: `world_phase` records stretches such as an exam week or a trip. Plans follow them from the next generated day on.
- **Doing things together**: `world_invite` puts a plan on both schedules or on neither. The other resident declines when busy, asleep, upset or barely acquainted.
- **Quarrels**: tired or unhappy residents fall out more easily. They make up with time, or right away when one gives the other a present.
- **Hearsay**: residents retell each other's outings, dreams and drawings. Diaries, searches, group chat and gifts from users are never passed on. Turn off with `allowGossip`.
- **Weekly recap**: written once per finished week, by one small-model call outside deterministic mode, otherwise from plain counts. Its conclusions feed the next week's planning.
- **Skills**: practising cooking, drawing, writing, music or studying (one practice a day) slowly builds a skill from "刚上手" to "行家". Doing what one is good at lifts mood a little and is shown to planning and chat.
- **Pocket money**: residents get 25 coins a day (a long absence pays for at most three days). Takeout costs 18; each resident saves for one wish and buys it on the first outing they can afford it. `world_wish` lets them pick it, the WebUI lets you set it.
- **Promises**: `world_promise` remembers a promise made in a chat, with an optional day. It is only ever shown again in that same conversation, and is dropped once settled or a week past due.
- **Missing you**: after two quiet days a resident gets one passing thought that nobody has talked to them; it is cleared by the next chat.
- **Shared home**: the common room slowly gets messy and the person on duty tidies it when free (doing someone else's turn counts as theirs). A potted plant grows while watered, wilts when dry, and yields an item once grown. Fridge notes (`world_home`, or the common room panel in the WebUI) are read once by whoever they are meant for. Saturdays can bring a get-together. A day may have a small incident (power cut, water cut, no network, a visiting cat or a neighbour's treats); turn it off with `allowIncidents`.
- **Friendship**: affinity rises slower the closer two people already are and drifts back towards 45 when they stop seeing each other.
- **For other plugins**: `ctx.chatluna.character_world.lifeContext(presetId)` returns activity, room, outfit, health, phases, skills, coins, wish, any incident, weather and current/next plan without calling a model.
