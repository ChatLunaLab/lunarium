# Agent Note: Character World WebUI Redesign

Status: implemented

## Problem

The character-world WebUI (timeline, room, world builder) drifted from the house WebUI style. The page scrolled as
one unit with a sticky inspector, header actions competed for attention, raw ids and enums leaked into the UI, and
some locale keys were missing. The room view was a CSS grid of cards with fixed percentage positions, so furniture
overlapped and residents floated free of what they were doing.

The UI also exposed data bugs:
- Takeout rendered as `undefined` because persisted orders were never validated.
- A resident could be "asleep but eating" because an autonomous run saved a character snapshot taken before its
  slow LLM call, overwriting ticks that happened meanwhile.
- A resident's room and object could disagree after an autonomous action or when starting to eat a delivery.

## Decision

### Data consistency

- `WorldStore.load()` drops an `activeDelivery` without a dish, with an unknown status, or without a finite
  `arrivesAt` (`isValidDelivery` in `database.ts`).
- `AutonomousRunner.runForResident` re-reads the character from the store after the LLM decision. It aborts with
  `sleeping` if the resident fell asleep meanwhile, and moves `currentRoomId` to the target object's room together
  with `currentObjectId`.
- `defineWorldTables` extends the models synchronously from `ctx.get('model')` instead of inside a nested
  `ctx.inject(['model'])` child, which mounted after the constructor's first `WorldStore.load()` and made it fail with
  `cannot resolve table "chatluna_world"`.
- `instantiateObject` throws on an unknown spec key instead of silently placing the first built-in spec, so
  `character-world.object.add` with a bad key fails visibly.
- When a delivery moves from arrived to eating, the simulator releases the previous object and seats the resident on
  furniture in the eating room.

### Page skeleton

- `client/page.tsx` follows the house tabbed layout: a fixed `bg-glass-page` header (`PageHeader` + `TabsList`),
  then a content pane and an inspector `aside` (`lg:w-88`) that scroll independently. The inspector is a flat pane
  instead of nested cards.
- Header actions are the resident switcher, a settings icon button with a tooltip, and one primary
  "Skip 30 min" button. Takeout and gifts open from the inspector instead of the header.
- Dialog, toast, and placeholder strings live under `page.*` and `delivery.*` in `client/locales/{zh,en}.yml`. The
  quick-dish presets stay in code because they are order content sent to the server.

### Timeline

- `client/timeline-view.tsx` shows one status badge per resident by priority: asleep, then groggy, then takeout.
- A 24-hour overview strip starts at `dayStartHour`, marks the current time, and jumps to a block when clicked. The
  list scrolls the current block into view, and the current block's rail turns primary instead of showing an
  English `NOW` label.
- "Adjust schedule" and "Regenerate" live in the schedule `Section` actions. Block kinds, log layers, and the
  previously missing `timeline.events` / `timeline.applyPlan` keys are now locale strings.

### Inspector

- In `client/inspector.tsx`, the resident pane header reads "mood · room · activity". Energy, hunger, and mood bars
  appear once; the collapsible holds only the remaining needs and thoughts. Takeout is a single status row, and every
  action is an `xs` outline button.
- Driver modes, activity kinds, object kinds, and item kinds render through `driverModes.*`, `kinds.*`,
  `objectKinds.*`, and `itemKinds.*`. The room owner shows the resident's display name instead of the preset id.
  Naked `void` calls are gone.

### Room view

- `client/room-view.tsx` shows the room owner's display name (or "shared space") instead of the raw
  `ownerPresetId ?? 'COMMON'`. The door shows the takeout indicator only when its own `deliveryWaiting` state is set,
  instead of whenever any resident has an arrived order.
- The weather fallback, resident status, and the takeout shorthand all come from locales.
- Each room card draws an isometric SVG scene (`client/iso-room.tsx`) instead of a grid of object buttons. The floor
  and the north and west walls use the service's 8×6 grid. Floor objects are extruded boxes from `pos.x/y/w/d`, sorted
  back to front, and wall objects are panels at their wall segment. Residents are avatar tokens at their current
  object, and night dims the scene with a warm glow while someone is awake. Objects and residents stay focusable buttons
  with tooltips, and the resident chips below the scene remain the text list. Objects saved before the solver render
  as 1×1 boxes at their old center.

### Wizard

- `client/wizard.tsx` is a single centered column (`max-w-3xl`) in two steps instead of two side-by-side cards. The
  setup step lists residents, mode, and the planning model, then a visible "Generate with the model" `SettingRow`;
  template, name, and extra notes sit in a collapsible. The review step is a `DraftEditor` with labelled name and
  description fields, rooms, and items. A bottom action bar holds back/cancel, regenerate, and commit.
- Room and item owners show the resident's display name (or "shared space") instead of the raw preset id. Mode and
  template selects narrow their value with `find` over constant lists. All strings come from `wizard.*`.

### Room layout solver

- Every `BUILTIN_OBJECT_SPECS` entry carries a `layout: LayoutHint`: either a wall mount (`side`, `w`) or a floor
  footprint (`w`, `d`, optional `zone` of `wall`, `corner`, `center`, or `near:<specKey>`).
- `layoutRoom(seed, items)` in `src/layout.ts` arranges one room on an 8×6 `ROOM_GRID` with a seeded PRNG, so the same
  room id always yields the same layout. The door takes the middle of its wall first, and other wall items take free
  segments while slot 0 stays free as the shared corner. Floor items are placed largest first and `near:` items last.
  Each candidate is scored by its zone, and a placement must not cover the doorway cell and must keep every placed
  item adjacent to a cell reachable from the door. When nothing satisfies those rules, it falls back to any free
  rectangle and then to the least-overlapping one, so items are never dropped.
- `WorldObject.pos` is now a `WorldObjectPos`: the center in room percent plus optional `w`/`d` footprint cells and
  `wall`. The json column needs no migration, and older objects without a footprint keep working.
- Objects persist the `specKey` they were created from. `arrangeObjects(seed, objects)` in `objects.ts` feeds each
  object's spec hint (or a 1×1 floor fallback for adapter and legacy objects) to `layoutRoom`. Bootstrap arranges every
  generated room by room id. `regenerateRoom` re-arranges with a fresh seed, and `addObject` re-arranges the room
  including the new object, so the object add action no longer accepts `pos`. Bedrooms get no door object, because
  deliveries and outings resolve the first `door` in the world.
- The LLM world draft lets each resident pick `furniture` keys from `BEDROOM_OPTIONALS` in `bootstrap.ts`. Unknown
  keys are ignored, and an empty pick keeps every optional piece. `BEDROOM_ESSENTIALS` (bed and phone) are always placed
  because sleep and takeout depend on them. The model chooses which pieces exist; positions stay with the solver.

## Alternatives considered

- Validating deliveries in the WebUI only: this hides the corrupt record but leaves it to break prompts and ticks.
- Locking a character during the autonomous LLM call: this needs a lock across tick and action paths. Re-reading
  before the write is enough because the write is a single upsert.

## Consequences

- Corrupt orders from older worlds disappear on the next load instead of rendering as `undefined`.
- An autonomous action that resolves after the resident fell asleep is discarded and does not count toward the daily
  LLM budget.
