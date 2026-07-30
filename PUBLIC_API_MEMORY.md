# Romulus Public API Memory

Last audited: 2026-07-30  
Romulus: 3.2.0  
Script API: 3  
Language/runtime target: Java 11

This is the durable working memory for humans and AI models that write or review Romulus scripts.
It explains the intended architecture, safe patterns, domain choices, and failure semantics. It is
not a substitute for checking exact signatures.

Canonical references:

- [Hosted Romulus API guide](https://ethan07scape.github.io/Romulus-API/)
- [Hosted Romulus Public API Javadocs](https://ethan07scape.github.io/Romulus-API/api/)
- [Detailed bot API guide](BOT_API.md)
- [Public API coverage](API_COVERAGE.md)
- [Web walking guide](WEB_WALKING.md)
- [Repository README](../README.md)

Use the hosted Javadocs for exact class names, methods, parameters, return types, deprecations, and
version-specific additions. Use this memory for deciding how those pieces should be composed into a
reliable script. When code and prose disagree, the current source/Javadocs win and this file should
be updated.

## 1. Hard API boundary

Script code may import only `me.ethan.osrs.api...` plus Java/JDK types.

Do not import or reflect into:

- `me.ethan.osrs.agent`
- `me.ethan.osrs.client`
- `me.ethan.osrs.internal`
- `me.ethan.osrs.memory`
- `me.ethan.osrs.runtime`
- native snapshot, packet, dispatcher, binding, or process-memory types

Those are implementation details and are not a supported script ABI. Public Javadocs intentionally
hide construction seams that mention them, and the publishing workflow rejects leaked
implementation type names.

Scripts are trusted local JVM code, not a security sandbox. Keep dependencies small, avoid global
threads unless absolutely necessary, release owned resources in `onStop()`, and never block Swing,
the game client, or an event publisher thread.

## 2. The central mental model

There are two main entry points:

- `BotClient` is the live, session-scoped facade. Use it for current state, interactions, event
  services, navigation, definition lookup, input, and other mutations.
- `GameFrame` is an immutable, internally coherent view of one captured frame. Use one frame when a
  decision must combine actors, positions, collision, inventory, widgets, vars, and scene entities.

The most important rule is:

> Read a fresh frame, decide once, submit at most one interaction, then wait for or observe new
> state before deciding again.

Actors, items, widgets, scene objects, ground items, spells, projectiles, and graphics objects are
frame-scoped values. Do not save one and retry it several ticks later. Native interaction validation
will reject stale identity, item, frame, cycle, or component evidence, but a good script avoids
creating stale work in the first place.

Correct:

```java
GameFrame frame = client().snapshot();
frame.npcs().query(frame)
    .names("Banker")
    .reachable()
    .sortByDistance()
    .first()
    .ifPresent(banker -> banker.interact("Bank"));
```

Incorrect:

```java
// Do not retain this across loops and keep retrying it.
savedBanker = client().npcs().byName("Banker").orElse(null);
```

`client.snapshot()` is preferred when multiple facts must agree. Convenience methods such as
`client.inventory()`, `client.npcs()`, and `client.widgets()` return the latest domain view, but
several calls made across a frame publication boundary can refer to different frames.

## 3. Script lifecycle and structure

Every discoverable script has a `@ScriptManifest`. The current API version is the annotation
default, but production scripts should state it explicitly:

```java
@ScriptManifest(
    id = "example.safe.fisher",
    name = "Safe Fisher",
    author = "Example",
    version = "1.0.0",
    description = "Small state-driven example",
    category = "Fishing",
    apiVersion = ScriptApi.VERSION)
public final class SafeFisher extends TaskScript {
    @Override
    public void onStart(String... arguments) {
        idleDelay(50);
        provide(new HandleSafety(), new BankFood(), new Fish());
    }
}
```

Choose the smallest lifecycle that fits:

- `LoopScript`: implement one bounded `onLoop()` decision and return the next delay in
  milliseconds.
- `TaskScript`: register ordered `Task` objects. The highest-priority task whose `validate()`
  returns true executes. This is the preferred shape for safety, recovery, banking, travel, and
  work states.
- Event-driven additions: subscribe with `@Subscribe` or `client.events().subscribe(...)` for
  edges such as ticks, inventory changes, deaths, projectiles, graphics objects, widgets, dialogue,
  movement, vars, and navigation.

Task priorities should encode policy, not timing tricks. A useful order is:

1. Death/disconnect/PIN/manual-attention safety.
2. Emergency health/prayer/hazard handling.
3. Pending interaction/recovery.
4. Required restocking.
5. Travel.
6. Main activity.
7. Idle.

Each `validate()` must be cheap and side-effect free. Each `execute()` should do one bounded unit of
work and normally submit no more than one interaction.

Lifecycle methods:

- `onStart(String... arguments)`: parse configuration, register tasks/listeners, initialize state.
- `onPause()` / `onResume()`: suspend or restore script-owned state if necessary.
- `onStop()`: cancel script-owned handles/subscriptions and clear external resources.
- `context().isCancelled()` / `checkCancelled()`: cooperative cancellation.

Do not use `Thread.sleep()` for game coordination. Use tick waits, effect observations, events, or
the loop's returned delay.

## 4. Availability, completeness, and safe absence

An unavailable capture is not an empty game state.

Most capability-backed domains expose:

- `availability()`: an `Availability` with `isAvailable()`, `isUnavailable()`, `detail()`, and
  `requireAvailable()`.
- `available()`: convenience boolean on common domain facades.

Bounded collection domains also expose `complete()`. Completeness includes every relevant signal
for that domain:

| Domain | `complete()` means |
|---|---|
| `Players`, `Npcs` | actor rows and bounded actor strings were not truncated |
| `Widgets` | component rows and component strings were not truncated |
| `Dialogues` | its backing widget rows and strings were complete |
| `ItemContainerView` | the view is available; richer implementations strengthen this contract |
| `Inventory` | container is available, all occupied definitions exist, strings were not truncated |
| `LootingBag` | its backing inventory definitions and strings are complete |
| `SceneObjects` | rows, definitions, and definition strings are complete |
| `GroundItems` | rows, definitions, and definition strings are complete |
| `Projectiles` | projectile rows are complete |
| `GraphicsObjects` | graphics-object rows are complete |

Safe interpretation:

- A positive ID/index/tag/address match in an available partial capture is usable.
- A missing actor/entity/component is conclusive only when its collection is complete.
- A failed name or action lookup is conclusive only when strings and definitions are complete.
- Inventory ID and quantity reads remain useful when `definitionsComplete()` is false.
- Inventory name/action reads do not.
- `isEmpty()` on an unavailable container can look empty; check `available()` first.
- A widget-backed facade reporting `isOpen() == false` may mean closed or unavailable; check its
  `complete()` method before treating the negative state as conclusive.

Pattern:

```java
Npcs npcs = frame.npcs();
Optional<Npc> target = npcs.query().definitions(TARGET_ID).first();

if (target.isPresent()) {
    // Positive ID evidence is usable even if the collection is partial.
} else if (!npcs.complete()) {
    return; // Wait; do not infer despawn.
} else {
    // Absence is now conclusive for this frame.
}
```

Widget pattern:

```java
Widgets widgets = frame.widgets();
Optional<Widget> button =
    widgets.query().includeNested().visible().actions("Play").first();

if (!button.isPresent() && !widgets.complete()) {
    return; // Missing text/action may be a bounded-capture issue.
}
```

Native widget capture prioritizes rendering components when the hard component cap is reached.
That improves active-interface reliability, but `complete()` remains the authority for negative
conclusions.

Scene-object completeness does not mean every object is animated. Runtime animation is exposed
separately on each `TileObject`:

- `primaryAnimationId()` is the live sequence on its first native renderable.
- `secondaryAnimationId()` covers the second renderable used by wall/decorative objects.
- `animationId()` returns the first active sequence, preferring primary.
- `hasAnimation(id)` checks both slots without allocating.

An empty animation is ordinary and means that renderable is static, is not a native dynamic object,
or has no active sequence in that frame. It is not the same as
`object.definition().animationId()`, which is cache definition metadata.

## 5. Interaction result semantics

Most mutations return `CompletableFuture<ActionResult>`.

`ActionResult.ACCEPTED` means the request was accepted, not that the server effect happened.

- For low-level actor, item, widget, scene-object, and ground-item operations, accepted normally
  means the native atomic interaction program entered the queue.
- An idempotent high-level helper such as “open,” “activate,” or “set enabled” may also return
  accepted when the requested state is already satisfied and no packet was necessary.
- `accepted()` and `rejected()` are convenience methods. Neither replaces effect observation.

Common rejection meanings:

- `STALE_TARGET`: frame/cycle/identity evidence is no longer current; reacquire from a fresh frame.
- `SESSION_UNAVAILABLE`: no valid attached/logged-in session or required live service.
- `UNSUPPORTED_REVISION`: the active mapping does not support the requested capability.
- `BUSY`: another atomic action currently owns the submission path; wait and reassess.
- `TIMED_OUT`: a bounded submission/input path did not finish.
- `MOUSE_PATH_UNAVAILABLE`: the atomic interaction could not establish required mouse evidence.
- `ACTION_NOT_FOUND`: no matching live operation was captured.
- `AMBIGUOUS_ACTION`: more than one candidate matched; refine by ID/address/operation.
- `INVALID_ACTION`: input or state makes the request invalid.
- `CANCELLED`: the owner/session/script was cancelled.
- `FAILED`: unexpected failure; log bounded context and recover conservatively.

Never write:

```java
entity.interact("Use");
state = DONE; // Wrong: submission and server effect were never observed.
```

Prefer an effect-aware handle:

```java
int before = frame.inventory().quantity(FOOD_ID);
ActionHandle handle =
    client().actions().submit(() -> food.consume());

ActionObservation observation =
    handle.untilInventoryQuantityAtMost(FOOD_ID, before - 1, 3);
```

Available observations include:

- arbitrary frame predicate through `until(...)`
- inventory quantity at least/at most/equal
- local animation or a specific animation
- local idle
- exact tile or area
- widget visible/hidden
- varp/varbit value

An observation terminates as:

- `OBSERVED`
- `SUBMISSION_REJECTED`
- `TIMED_OUT`
- `CANCELLED`
- `FAILED`

Every observation has both a game-tick budget and a wall-clock safety ceiling. The default ceiling
is deliberately generous relative to a normal 600 ms game tick. For a legitimately long action:

```java
handle.until(
    "arrived after long transport",
    current -> current.localPlayer()
        .map(player -> DESTINATION.contains(player.position()))
        .orElse(false),
    40,
    Duration.ofSeconds(45));
```

`ActionObservationResult.elapsedTicks()` and `elapsedMillis()` help diagnostics distinguish normal
server delay from a stopped tick stream.

Do not call blocking `join()`/`get()` from an event callback, render callback, or client-facing
thread. In a loop/task, keep the observation as state and inspect `complete()` on later iterations,
or compose non-blocking completion logic. Blocking script-worker helpers are limited to the
documented `ScriptContext`/`TickWait` methods.

## 6. Waiting correctly

Use:

- `waitTick()` for one proven post-packet game tick.
- `waitTicks(count)` for a small number of consecutive game ticks.
- `waitUntil(condition, maxTicks)` for a condition checked before waiting and after each tick.
- `waitUntil(condition, maxTicks, Duration)` for an explicit wall-clock ceiling.
- specialized helpers for idle, animation, inventory quantity, dialogue, area, and tile.

Safety behavior:

- `waitTick()` has a ten-second wall-clock ceiling and throws if no tick arrives.
- `waitTick(Duration)` allows a task-specific ceiling.
- `waitUntil(...)` returns false if either its tick budget or wall-clock ceiling expires.
- cancellation and thread interruption still propagate.

Tick waits coordinate with the game. Millisecond loop delays only control how soon the script
worker asks again; they do not prove that the game advanced.

Avoid permanent latches such as:

```java
if (submitted) return 100; // Can remain true forever.
```

Instead, use an observation or store a bounded deadline. When it expires, clear the latch, reacquire
the target/state, and retry under a capped policy.

## 7. Coordinates, instances, and collision

`Position` is a loaded world tile `(x, y, plane)`. Entity interactions must use positions from the
current frame/entity. In instanced content, never submit a static template coordinate as the live
packet destination.

`Scene` provides:

- loaded scene base, size, plane, and frame sequence
- current collision maps
- `toLocal(...)` / `toWorld(...)`
- `isInstance()`
- `toTemplate(...)`
- `toLoaded(...)`, which can return multiple loaded occurrences of one template tile

Template coordinates are for recognizing layout. Loaded positions are for movement and
interaction.

`GameFrame` exposes:

- `hasSnapshot()`
- `hasExactWorldResponse()`
- `hasCollisionCapture()`
- `worldCaptureDetail()`
- `scene()`
- `reachability()`
- `queryScope()`

`FrameReachability` fails closed without a same-frame local player and collision map. It supports
reachability, path distance/path, interaction tiles, line of sight, and range-aware attack checks.

Doors and dynamic collision:

- Collision belongs to the current frame. Reacquire it after a door/object state change.
- Use current transformed object definitions/actions, not a remembered closed-door object.
- After submitting “Open,” observe the object/collision/path effect before continuing.
- Web walking already replans and owns door/transport recovery; do not run a second local walker
  against it.

## 8. Queries and selecting targets

Queries are immutable/fluent views over captured values.

Use a frame-scoped query when spatial reasoning matters:

```java
Npc target =
    frame.npcs().query(frame)
        .names("Guard")
        .attackable()
        .reachable()
        .sortByDistance()
        .first()
        .orElse(null);
```

Use plain `query()` when filtering does not need local origin/collision.

Good selection order:

1. Stable ID/definition/tag/address where known.
2. Required action/operation.
3. Visibility/rendering.
4. Plane/area/tile.
5. Reachability or line of sight.
6. Distance.
7. Explicit ambiguity handling.

Do not assume the first same-name object is usable. Morphs, duplicate widgets, instances, floors,
and unreachable scenery make name-only selection fragile.

Useful query families:

- actor: `PlayerQuery`, `NpcQuery`, shared actor status/spatial filters
- item: backpack, bank, and equipment queries
- scene: object, ground-item, projectile, graphics-object queries
- widget: roots/nested components, group/child/sub-ID, text, actions, items, bounds, render state
- definitions: item, NPC, and object catalogs
- magic: spell queries
- world: world filters and types

## 9. Actors and combat

Players and NPCs expose identity, position/area, animation, route, target, health/combat gauge,
hitsplats, overhead text/icons, actions/options, and frame provenance.

Important helpers:

- `appearsIdle()` is a same-frame heuristic: no action animation and no pending route.
- `inCombat()` and target relations use current actor state.
- `interactingWithMe()` resolves same-frame actor relationships.
- NPC `definitionId()` and active definition data are safer than name alone.
- Player/NPC collection `complete()` must be checked before concluding an actor disappeared.

`Combat` provides:

- hitpoints and low-health checks
- special energy/toggle
- auto-retaliate
- captured attack-style slot and semantic `AttackStyle`
- poison, venom, disease, stamina, antifire
- local target and attackers
- incoming/outgoing projectile helpers
- weapon-aware attack range
- line of sight and range checks
- melee/ranged/magic stand-tile selection
- attack and walk-to-stand helpers
- cannon facade

For high-level PvM:

- Recompute target, attack range, line of sight, and safe stand tiles from the same fresh frame.
- Use projectile/graphics timing instead of sleeps.
- Give emergency health/prayer/hazard tasks higher priority than attack tasks.
- Treat missing health, collision, projectile, or actor data as unavailable—not as safe.
- Never infer boss death from one absent partial actor frame; use `npcs.complete()`, death/animation
  evidence, or another authoritative mechanic.

## 10. Inventory, equipment, containers, and banking

Use:

- `client.inventory()` for the backpack.
- `client.containers()` for watched generic containers and aliases.
- `client.equipment()` for worn equipment.
- `client.bank()` for the open bank and bank actions.
- `client.lootingBag()`, `client.runePouch()`, and `client.quiver()` for specialized storage.
- `client.itemFamilies()` for dose/charge/note/placeholder/certificate families derived from
  revision definitions.

Inventory guidance:

- IDs and quantities are authoritative without item definitions.
- Names/actions require complete definitions and strings.
- Items retain exact slot and frame binding; reacquire after any inventory mutation.
- Use item helpers such as `consume()`, `drop()`, equipment/jewellery helpers, and named
  interactions rather than packet constants.
- Multi-drop/consume logic should submit one row per loop/tick and reassess.

Bank guidance:

- Check `bank.available()` before interpreting `isOpen()` or `isEmpty()`.
- `bank.inventory()` is the backpack rebound to the currently open bank-inventory interface.
- Use `DepositAmount`, `WithdrawAmount`, and `WithdrawMode`.
- X amounts use the client prompt asynchronously.
- After a deposit/withdraw submission, observe quantity or reassess on a new frame.
- `openNearest()` interacts with a current nearby banker/booth; global travel belongs to
  `webWalking().walkToNearestBank()`.

Account mode:

- `frame.account().type()` is empty until the account-type varbit is available.
- `canUseGrandExchange()` fails closed for unknown and all Ironman variants.
- `canUseBank()` fails closed for unknown and Ultimate Ironman.
- Never treat unknown as a normal account.

Loadouts:

```java
Loadout loadout =
    Loadout.builder("Safe trip")
        .inventory(ItemSelector.named("Shark").labeled("food"), 12)
        .equipment(EquipmentSlot.WEAPON, ItemSelector.ids(4151))
        .build();

RestockStep step = client().restocking().nextStep(loadout);
```

`Restocking` emits one `RestockStep` at a time. Execute it once, then reassess from the next frame.
`COMPLETE` and `UNAVAILABLE` are terminal for that assessment. It never silently uses the GE and
respects account bank eligibility.

For death-safe food policy:

1. If configured food is present and health is low, consume one and observe the quantity/health
   effect.
2. If food is absent, require an available inventory before concluding it is gone.
3. If banking is allowed, web-walk to a route-selected bank, open it, withdraw, close, then
   reassess.
4. If bank capture is available and complete enough to prove no configured food exists, stop.
5. For Ultimate Ironman or unknown account mode, do not attempt bank restocking.

## 11. Widgets, dialogue, tabs, input, and production

Widget identity is:

- combined group/child ID
- nested `subId`
- current frame/cycle binding

Use `includeNested()` when the target can be below the root layer:

```java
Optional<Widget> option =
    frame.widgets().query()
        .includeNested()
        .group(219)
        .visible()
        .textContains("Yes")
        .first();
```

Widgets expose parent/children/subcomponents, type, local/screen bounds, render/visibility state,
text, item data, operation names, and captured operation IDs.

Interaction choices:

- `interact()` for the primary captured option.
- `interact("Action")` for a named captured action.
- `interact(int)` for a captured operation.
- `interactKnown(int)` only as an explicit fixed-operation escape hatch.
- `interactSuboption`, `useOn`, `dragTo`, `resume`, and `closeModal` for their named semantics.

Singular address lookup fails closed on duplicates. Use `getAllCombined(...)` and
`addressAmbiguous(...)` for diagnostics.

Dialogue:

- Check `dialogues.available()` and `isOpen()`.
- `isBusy()` covers processing/non-actionable transition state.
- Use `canContinue()`, `hasOptions()`, `options()`, and `option(...)`.
- `advance(preferredOptions...)` is the basic one-step helper.
- `signature()` can detect whether the dialogue actually changed.
- Submit one continue/choice, then wait for a changed signature, closed dialogue, or next state.

Tabs, prompt input, production, shops, trade, GE, bank, dialogue, and deposit box expose both
`available()` and `complete()` because `isOpen() == false` alone cannot prove a UI is closed when
the backing widget capture is partial.

`EnterInput`:

- Detects number/text prompts.
- `submit(...)` returns an `ActionHandle`.
- `submitWhenOpen(...)` is bounded and event-driven.
- Do not type before `isOpen()` proves the prompt.

`Production`:

- Discovers current options and quantity controls from interface 270.
- Uses client-owned shortcuts/operations.
- Custom quantity waits asynchronously for the amount prompt.
- Submit one selection/quantity transition and reassess.

## 12. Magic, runes, and prayers

`client.magic()` exposes current spellbook, live spell widgets, the static spell metadata catalog,
castability, spellbook filters, autocast state, rune quantities, and casts on actors/widgets/scene
objects/ground items.

Important distinction:

- `SpellMetadata` / `SpellDefinition` describe known spell identity and requirements.
- `Spell` is a current frame-bound live widget that can submit a cast.
- A known spell is not necessarily visible, unlocked, or castable.

Prefer:

```java
SpellCastability castability = client().magic().castability("High Level Alchemy");
if (castability.canCast()) {
    client().magic().castOn("High Level Alchemy", itemWidget);
}
```

Rune quantity includes inventory, rune pouch, and proven infinite equipment sources. Missing
requirements fail closed.

Prayers:

- Read current state through `client.prayers().state()`.
- Check availability/unlock/points before activation.
- Use semantic activation/deactivation/quick-prayer helpers.
- Prayer flicking is tick-aware and returns `PrayerFlickResult`; do not reproduce it with
  millisecond sleeps.
- Protection swaps should be driven by current animation/projectile/mechanic evidence.

## 13. Local walking and global navigation

Use local `Walking` for destinations inside current coherent collision:

- `walkTo(Position)`
- `walkTo(Area)`
- `walkWithin(...)`
- `walkAdjacentTo(...)`
- planning/temporary hazard variants
- run state controls

Use `WebWalking` for global travel:

- `walkTo(Position, WebWalkOptions)`
- `walkTo(BankLocation, ...)`
- `walkToNearestBank(...)`
- `preview(...)`
- `previewNearestBank(...)`
- `active()`
- `cancel()`

Only one web route may own movement at once. Keep its `WebWalkHandle`, inspect its
`WebWalkSnapshot`, and consume its completion instead of repeatedly starting the same route.

`WebWalkOptions` controls:

- waypoint distance
- replan budget
- stall and transport timeouts
- allowed transport classes
- transport cost policy
- maximum Wilderness depth / avoid-Wilderness policy

Navigation supports walking, doors/objects, NPC transports, portable items/tablets, jewellery,
spells, networks, and special transports when their live requirements are proven. Requirements
include account/world membership, quests, skills, items, runes, equipment, var state, and current
capture availability.

Resource policy belongs in options. Do not hardcode “always use teleport” when the script needs to
preserve charges/runes or protect a Hardcore account from Wilderness routing.

Before expensive travel, use route preview when failure/fallback choice matters. For example,
route-select a bank by actual path cost rather than straight-line distance.

## 14. Worlds, hopping, and world policy

`client.worlds()` provides:

- current world ID/properties/types
- loaded/cached worlds
- `WorldQuery`
- asynchronous refresh
- `hopTo(int)` / `hopTo(World)`

World hopping is an asynchronous state transition. Do not submit a hop and immediately act on the
old frame. Wait for `WorldHopResult`, `GameStateChanged`, a new world ID, and logged-in readiness.

Use `WorldType`, membership, region, population, and script policy filters. Exclude dangerous or
incompatible world types explicitly for unattended scripts. Treat unknown current world
properties as unavailable.

## 15. Commerce and prices

Widget-backed commerce facades:

- `DepositBox`
- `Shop`
- `Trade`
- `GrandExchange`

All use captured nested interface items and operations. X quantities use prompt input. Always
reassess after one transition.

Grand Exchange:

- Check both `available()` and `isAvailableToAccount()` before interaction.
- Offer creation is a resumable `ExchangeStep` sequence.
- Do not use GE fallback for any Ironman variant.
- Price lookup does not imply GE eligibility.

`GEPrices` uses the OSRS Wiki real-time API through a process-shared non-blocking cache:

- cache reads do not wait for HTTP
- a miss schedules asynchronous refresh
- successful snapshots live for five minutes
- temporary network failures retain useful cached data
- `marketPrice()` prefers five-minute volume-weighted data
- `conservativePrice()` favors the sell side for liquidation

These prices are observed completed trades, not the unpublished live order book. Apply freshness,
spread, volume, and maximum-price policies before spending.

Trade safety:

- Inspect incoming/outgoing independently.
- Verify the other player and complete offer fingerprint before accepting.
- Re-verify on the confirmation screen.
- Treat incomplete widgets/strings as inconclusive.

## 16. Lifecycle and safety

`client.lifecycle()` classifies:

- login required/authenticator/logging in
- loading/starting
- connection lost
- world hopping
- logged-in ready
- dead
- bank PIN required
- nearby dismissible random event
- unavailable

Use it as a high-priority policy gate. A safe main task should not run unless lifecycle state and
the domains it needs are available.

For Hardcore-safe scripts:

- Stop or recover conservatively when health, local player, inventory, food, collision, or account
  mode is unavailable.
- Never cross a configured Wilderness limit.
- Keep emergency food/teleport/prayer logic above work tasks.
- If configured food is exhausted and no safe restock is provable, stop.
- Do not improvise alternate food, transport, or combat when configuration/evidence is ambiguous.
- Observe death/connection events and clear all pending action state after login/hop/death.

## 17. Events

The event bus publishes typed immutable events. Major groups include:

- lifecycle: render frame, game tick, client tick, game state
- actor: spawn/despawn/change, animation, target, hitsplat, death
- inventory: added/removed/quantity/container change
- scene: objects, ground items, projectiles, graphics objects
- widgets and dialogue
- skills, prayer, varps, varbits
- movement and navigation
- chat
- interaction/packet diagnostics

Use events for edges and a fresh frame for the resulting decision. Event payloads are snapshots, not
permission to retain an entity indefinitely.

Script loop work and subscribed script callbacks are serialized for the session. Keep callbacks
short. Never sleep or wait on a future inside a callback. Set bounded state and let the next loop or
task act.

Register explicit varbits before expecting varbit events:

```java
client().watchVarbit(VARBIT_ID);
```

Similarly, register non-default item containers before expecting their data/events. Clear watches
owned by the script during shutdown if they are no longer needed.

## 18. Paint and diagnostics

Implement `ScriptPaint` for native-rendered script HUD/overlays. Paint callbacks build a bounded
immutable command list; they do not call rendering code directly.

Use paint for:

- current task/state
- bounded timers and counters
- target/tile/path visualization
- availability/completeness warning
- last rejection/observation status

Do not make decisions or submit interactions from paint.

`Stopwatch` uses a monotonic clock and is suitable for script deadlines/statistics. Game
coordination still belongs to ticks/effects.

Every script receives a session-scoped `ScriptLogger`:

```java
diagnostics().debug(
    "Decision task=%s frame=%d fragments=%d",
    task, frame.frameSequence(), fragments);
diagnostics().warn("Interaction rejected result=%s", result);
```

Disabled levels avoid formatting. Prefer transition records, action outcomes, bounded retry counts,
and periodic unchanged-state heartbeats; never log every loop.

For a diagnostic run:

```text
--developer --native-perf
```

- `--developer` enables developer tools, DEBUG diagnostics, and bounded rolling file logs by
  default.
- `--no-file-logs` keeps developer diagnostics in-app and on the console only.
- `--file-logs` explicitly enables the same diagnostic profile on a non-developer launch.
- `--native-perf` enables low-rate native performance counters in memory.

The active log and its single backup are capped at 4 MiB apiece. Normal launches still produce no
file logs. Log state transitions, bounded retries, terminal failures, availability details, and
observation outcomes.

A useful failure record includes:

- script version/state/task
- Romulus revision and frame/client/server cycle
- local loaded position/plane
- target stable ID and captured action
- relevant domain `availability().detail()` and completeness flags
- submission result
- observation status, elapsed ticks, elapsed milliseconds
- bounded retry count and fallback chosen

Never log credentials, launcher tokens, session tokens, or account secrets.

## 19. Packages to prefer

| Concern | Public package |
|---|---|
| client, frame, capabilities, definitions | `me.ethan.osrs.api.game` |
| script lifecycle/tasks/waits | `me.ethan.osrs.api.script` |
| events | `me.ethan.osrs.api.event` and subpackages |
| positions/areas | `me.ethan.osrs.api.game.position` |
| players/NPC facades | `me.ethan.osrs.api.game.scene` |
| actor models/status/appearance | `me.ethan.osrs.api.game.scene.actor` and subpackages |
| scene objects/ground items/projectiles/effects | `me.ethan.osrs.api.game.scene.*` |
| queries | `me.ethan.osrs.api.query` and subpackages |
| widgets | `me.ethan.osrs.api.game.widget` |
| inventory/items/containers/equipment | `me.ethan.osrs.api.game.items.*` |
| bank | `me.ethan.osrs.api.game.bank` |
| loadouts/restocking | `me.ethan.osrs.api.game.loadout` |
| movement/collision/reachability | `me.ethan.osrs.api.game.movement` and `.reachability` |
| global navigation/transports | `me.ethan.osrs.api.game.navigation` and subpackages |
| dialogues/chat/input/tabs/production | their named `me.ethan.osrs.api.game.*` packages |
| combat/prayer/magic/runes | their named `me.ethan.osrs.api.game.*` packages |
| account/world/quests/house/Wilderness | their named `me.ethan.osrs.api.game.*` packages |
| GE/shop/trade/deposit | their named `me.ethan.osrs.api.game.*` packages |
| script paint | `me.ethan.osrs.api.paint` |
| stopwatch | `me.ethan.osrs.api.util` |

Avoid wildcard imports in generated production scripts. They hide package mistakes during API
migrations.

## 20. Common recipes

### Safe one-step NPC interaction

```java
GameFrame frame = client().snapshot();
Npcs npcs = frame.npcs();
Optional<Npc> npc =
    npcs.query(frame)
        .definitions(NPC_ID)
        .actions("Talk-to")
        .reachable()
        .sortByDistance()
        .first();

if (!npc.isPresent()) {
    if (!npcs.complete()) return 50;
    return 250; // Conclusive absence: choose travel/recovery in a separate state.
}

client().actions()
    .submit(() -> npc.get().interact("Talk-to"))
    .untilWidgetVisible(DIALOGUE_ROOT, 5);
return 50;
```

### Safe dialogue step

```java
Dialogues dialogue = client().dialogues();
if (!dialogue.available() || dialogue.isBusy()) return 50;
if (!dialogue.isOpen()) return 100;

String before = dialogue.signature();
CompletableFuture<ActionResult> submitted =
    dialogue.advance("Yes", "Continue");
// Store/observe; do not issue another choice until signature/open state changes.
```

### Safe inventory absence

```java
Inventory inventory = frame.inventory();
if (!inventory.available()) return 50;

Optional<Item> food = inventory.get("Shark");
if (!food.isPresent() && !inventory.complete()) {
    return 50; // Name evidence may be incomplete.
}
if (!food.isPresent()) {
    state = State.RESTOCK;
}
```

When the item ID is known, prefer `inventory.get(FOOD_ID)` and
`inventory.quantity(FOOD_ID)`.

### Safe dynamic-instance interaction

```java
Optional<TileObject> pool =
    frame.sceneObjects().query(frame)
        .names("Spirit pool")
        .actions("Use")
        .reachable()
        .sortByDistance()
        .first();

pool.ifPresent(object -> {
    Position loaded = object.position(); // Correct live coordinate for interaction.
    object.interact("Use");
});
```

Use `scene.toTemplate(loaded)` only to recognize which logical room/layout is loaded.

### Live animated scene-object selection

```java
Position origin = frame.localPlayer().map(Player::position).orElse(null);
if (origin == null) return;

Optional<TileObject> activePortal =
    frame.sceneObjects().query(frame)
        .ids(PORTAL_IDS)
        .results().stream()
        .filter(object -> object.hasAnimation(ACTIVE_PORTAL_ANIMATION))
        .min(Comparator.comparingDouble(
            object -> object.position().distanceTo(origin)));

activePortal.ifPresent(object -> object.interact("Enter"));
```

Use `hasAnimation` for current behavior such as an active portal or moving obstacle. Use
`definition().animationId()` only when the script intentionally needs the location type's static
cache definition.

### Safe world hop

```java
int currentWorld = client().worlds().currentId().orElse(-1);
client().worlds().query()
    .members()
    .regular()
    .excluding(currentWorld)
    .lowestPopulation()
    .first()
    .ifPresent(world -> client().worlds().hopTo(world));
```

The exact `WorldQuery` filters should be confirmed in Javadocs. Store the hop future/result and wait
for the new logged-in frame before resuming work.

## 21. Anti-patterns

Reject generated or reviewed code that:

- imports implementation packages
- caches a frame-bound entity and retries it later
- treats `ACCEPTED` as proof of effect
- sets a permanent “submitted” latch with no timeout/recovery
- uses `Thread.sleep()` to guess game state
- emits multiple unrelated interactions in one loop/tick
- treats unavailable as empty/false/zero
- infers despawn/closed/no-item from an incomplete collection
- uses name-only selection when a stable ID is available
- ignores nested widgets
- hardcodes fixed/resizable widget parent stones when semantic live operations exist
- uses template coordinates as loaded instance coordinates
- combines actors from one frame with collision/widgets from another
- starts a new web walk every loop
- opens the GE for unknown/Ironman account modes
- banks an Ultimate Ironman
- spends based on a stale/missing Wiki price
- blocks in event or paint callbacks
- logs every render frame or logs credentials/tokens

## 22. AI script-generation procedure

An AI generating or updating a Romulus script should do this in order:

1. Read this file.
2. Open the [hosted Javadocs](https://ethan07scape.github.io/Romulus-API/) for every class used.
3. Confirm the local `ScriptApi.VERSION` and the script manifest target.
4. Identify stable IDs/actions, loaded areas, safety rules, account restrictions, and acceptable
   fallbacks.
5. Choose `TaskScript` unless the script is genuinely a single small loop.
6. Write an explicit state model and priority order.
7. Define which domains must be available and which negative decisions require `complete()`.
8. Use one fresh `GameFrame` per compound decision.
9. Select targets with ID/action/area/reachability before distance.
10. Submit at most one interaction per step.
11. Attach an effect observation or bounded state deadline.
12. On timeout/rejection, clear pending state, reacquire, and apply a capped retry/fallback.
13. Make login/hop/death/disconnect clear all stale pending entity/action state.
14. Respect account mode, membership, Wilderness, resource, and Hardcore safety policy.
15. Add transition-level diagnostics without per-frame spam.
16. Compile against Java 11 and the current Romulus JAR.
17. Test pure state logic and API adapters before a live probe.
18. Use a short diagnostic live run only for behavior that cannot be proven offline.

Review checklist:

- Does every negative collection conclusion require availability/completeness?
- Does every interaction distinguish submission from effect?
- Can every pending state time out and recover?
- Are all entities reacquired after state changes?
- Are dynamic-instance coordinates loaded coordinates?
- Are widget searches nested where needed?
- Are banking/GE paths account-safe?
- Are movement and collision from the same frame?
- Can the script stop safely when required resources are gone?
- Will logs remain quiet during normal operation?

## 23. Maintaining this memory and Javadocs

After any public API change:

1. Update Javadocs on the changed public type/member.
2. Update this memory when semantics, recommended patterns, packages, or domain coverage changed.
3. Update `BOT_API.md` for longer examples or subsystem design.
4. Generate the public site locally:

```powershell
.\mvnw.cmd clean -Ppublic-api-docs javadoc:javadoc
```

5. Open `target/site/apidocs/index.html`.
6. Verify only `me.ethan.osrs.api` is presented and no implementation type names leak.
7. Run the full Maven test suite.
8. Push to `main`; the `Public API Javadocs` workflow publishes
   [Romulus-API](https://ethan07scape.github.io/Romulus-API/).

This memory should remain practical and conservative. Add new evidence and recipes when the API
gains capability. Do not claim a helper is reliable merely because a method exists; document its
availability, completeness, submission, and observed-effect contract.
