# FactoryTwin

[Deutsche Version](README.md)

## Summary

FactoryTwin is a browser-based application for layout planning and discrete-event material flow simulation of an automotive pre-assembly area (demo: cockpit pre-assembly from an OEM perspective). A hall layout is edited on a 1 m grid, the supply of the assembly line by kanban and tugger train runs reproducibly in accelerated time, and key figures such as output, lead time and line stoppage caused by missing parts are shown live. The project is a **digital model** (no coupling to real data, see section “Classification”); all scenario data is synthetic.

**Status:** Milestone M1 (MVP) completed. What follows only in M2 to M5 is marked in the section “Scope”.

## Demonstration

![Simulation run at 1000x speed: tugger train on the loop, station states, stoppage banner and KPIs](docs/img/simulation.png)

More views: [layout editor](docs/img/editor.png), [results at end of run](docs/img/ergebnis.png). The screenshots show the German user interface.

> GIF of the 5-minute demonstration: follows in milestone M5 (US-503).

## Problem statement and objectives

In the pre-assembly of an automotive plant, the output of a takted line depends on every part being at the point of use in time. If a part is missing, the line stops. Whether a supply concept of supermarket, tugger train and kanban loops is sufficient can only be judged roughly with static calculations, because variant mix, processing times and the schedule interact.

Objectives:

- Plan layout and supply principle together and understand the effects on the model.
- Check the planning calculation (demand, containers, kanban cards, tugger train utilisation) against the simulation.
- Disclose every model assumption and validate the simulation model against analytical reference cases.

## Scope

### Implemented in M1 (US-101 to US-115)

- **Layout editor:** place, move, rotate and delete stations, line racks, supermarket, buffers, empties area and staging areas on a 1 m grid; draw traffic ways; undo/redo; keyboard operation via the object list.
- **Rule check:** collisions, objects outside the hall, blocked traffic ways and access points not connected to a way are marked; starting with violations is blocked. The width check according to ASR A1.8 follows with US-207 (M2).
- **Way graph:** an axis-parallel traffic way network becomes a graph (one-way, vehicle release); shortest paths by Dijkstra.
- **Takted assembly line:** synchronous mode (stoppage causes missing part and takt overrun) and asynchronous mode with buffers and blocking; stochastic processing times.
- **Material demand:** part master and bill of materials per station; consumption at the start of processing; line racks with capacity.
- **Supply:** kanban loops (trigger `onEmpty` or `onFirstPick`), tugger train on a schedule with stops, return of empties, picking in the supermarket (in M1 replenished without limit).
- **Simulation run:** simulation core in a web worker; speed 1x to 1000x, pause, single step, run to end; deterministic for a given seed.
- **Display:** plan view with PixiJS, interpolated tugger train movement, station states with colour and symbol, line rack fill level, stoppage banner.
- **KPIs:** output, lead time, WIP, line stoppage by cause, missing-part events, tugger train utilisation, tour time, load factor, distance, Little's law check; each with unit, reference period and definition.
- **Scenarios:** JSON import and export with schema validation (Zod) and error report, autosave in the browser, demo scenario `scenarios/demo-cockpit.json`.
- **User interface** in two languages (German, English).
- **Validation** against analytical reference cases (section “Validation”).

### Planned (not yet implemented)

| Milestone | Content                                                                                                                                                |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M2        | Goods receipt, warehouse, forklifts, reorder-point control, blocking on ways, failures (MTBF/MTTR), shift model, staffing, width check of traffic ways |
| M3        | Dashboard, replications in a worker pool, A/B comparison with common random numbers, heatmap, from-to matrix, CSV export, isometric view (US-309)      |
| M4        | Missions with budget and restrictions; optional data import                                                                                            |
| M5        | Final demo scenario, GIF, complete the English interface, smoke test                                                                                   |

Details and prioritisation: [docs/backlog.md](docs/backlog.md) (German).

## Technical background

**Discrete-event simulation (DES).** The system state changes only at discrete points in time (events). The simulation clock jumps to the next event. FactoryTwin keeps events in a queue ordered by (time, priority, insertion order), so simultaneous events are processed deterministically. Random numbers come from a seedable generator with a separate stream per random source.

**Control principles and terms.**

- _Takt_: fixed time after which a synchronously takted line advances. If stations are not finished or a part is missing, a _line stoppage_ occurs.
- _Supermarket_: intermediate store where parts are picked for the line.
- _Kanban_: pull control by cards. When a container at the point of use is empty, the card is released and triggers replenishment. The number of cards determines the coverage of the loop.
- _Tugger train_: vehicle with trailers that serves stops on a schedule, delivers full containers and takes empties back.
- _Small load carrier (KLT)_ (VDA container) and _large load carrier (GLT)_: container classes.
- Reorder-point control and JIS (just-in-sequence delivery) are planned for M2. In the demo scenario, the corresponding parts are placeholders that are available without limit in M1.

**Kanban sizing.** The number of cards in the demo scenario follows K = max(2; ⌈(D · T_WBZ + SB) / C⌉ + 1) with demand D, replenishment lead time T_WBZ, fill quantity C and a variance-based safety stock SB; the term +1 is the partly consumed container. Derivation and rationale: [ADR-0010](docs/adr/0010-kanban-dimensionierung.md) (German).

**KPIs** (definitions in the user interface): output (units/h), lead time, WIP, line stoppage by cause, missing-part events, utilisation and tour time of the tugger train, load factor, distance. The Little's law check compares the measured inventory with the product of arrival rate and lead time. The evaluation period is half-open: [end of warm-up, end of run).

## Architecture

```mermaid
flowchart TB
  subgraph Main["Main thread"]
    UI["ui/ – React"]
    RENDER["render/ – PixiJS plan view"]
    STORE["store/ – Zustand, Immer, undo/redo"]
  end
  subgraph Worker["Web worker"]
    WK["sim/worker – protocol, run control"]
    SIM["sim/ – core, factory model, routing, experiment"]
  end
  DOMAIN["domain/ – Zod schemas, way graph, rule check"]
  UI --> STORE
  UI --> RENDER
  RENDER --> STORE
  STORE -->|postMessage| WK
  WK --> SIM
  SIM --> DOMAIN
  STORE --> DOMAIN
```

| Module             | Purpose                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------ |
| `src/sim`          | Simulation core (clock, event queue, random numbers, statistics), factory model, routing, replications |
| `src/domain`       | Data contract (Zod), layout geometry, way graph, rule check                                            |
| `src/store`        | Application state, scenario history, worker client, persistence                                        |
| `src/render`       | PixiJS scene and interpolation of vehicle movement                                                     |
| `src/ui`           | React components (editor, run controls, KPIs)                                                          |
| `src/i18n`         | German and English texts                                                                               |
| `src/io`           | Load and save scenarios                                                                                |
| `tests/validation` | Validation tests against analytical reference cases                                                    |

Dependency rule: `src/sim` imports neither React nor PixiJS nor DOM APIs (enforced by ESLint). The core can therefore be tested without a browser ([ADR-0001](docs/adr/0001-simulationskern-im-web-worker.md)).

**Technologies:** TypeScript (strict), Vite, React, PixiJS, Zustand with Immer, Zod, Vitest and fast-check. A purely client-side application, no backend.

Further documents (all in German):

| Document                                         | Content                                                        |
| ------------------------------------------------ | -------------------------------------------------------------- |
| [docs/architektur.md](docs/architektur.md)       | Building blocks, runtime view, simulation core, routing, risks |
| [docs/datenmodell.md](docs/datenmodell.md)       | Scenario schema, runtime entities, KPI definitions             |
| [docs/backlog.md](docs/backlog.md)               | User stories M1 to M5, schedule, demo script                   |
| [docs/demo-szenario.md](docs/demo-szenario.md)   | Synthetic data set with planning calculation and results v0    |
| [docs/modellannahmen.md](docs/modellannahmen.md) | Default parameters and assumptions with source and status      |
| [docs/validierung.md](docs/validierung.md)       | Validation report                                              |
| [docs/adr/](docs/adr/)                           | Architecture decisions (ADR-0001 to ADR-0010)                  |
| [docs/quellen.md](docs/quellen.md)               | Literature, standards, guidelines                              |

## Validation

The simulation core and the factory model are checked against analytical reference cases: M/M/1, Little's law, D/D/1, deterministic flow line, tugger train tour time, kanban card formula, conservation laws per part number, reproducibility and causality. Stochastic cases pass if the analytical value lies within the 95 % confidence interval of at least 10 replications. Latest run (run 5): **passed**; V-9 remains open (counters for card and load carrier states and buffer KPIs are not yet output, so Little's law for buffers and supermarket can only be checked from M2).

Results, findings and commit references: [docs/validierung.md](docs/validierung.md) (German). The simulation results of the demo scenario are in [docs/demo-szenario.md](docs/demo-szenario.md), section 10.

## Classification: digital model, shadow, twin

According to Kritzinger et al. (2018), the three terms differ in the degree of automatic data coupling between the real and the virtual object:

| Level          | Data flow real → virtual | Data flow virtual → real | FactoryTwin           |
| -------------- | ------------------------ | ------------------------ | --------------------- |
| Digital model  | manual                   | manual                   | **current state**     |
| Digital shadow | automatic                | manual                   | possible extension    |
| Digital twin   | automatic                | automatic                | outside project scope |

FactoryTwin is a **digital model**: all input data is entered manually (scenario file), and results do not feed back to a real system automatically. The “Twin” in the name is a working title and not a technical claim.

**Path to coupling** (not implemented; concept in [docs/architektur.md](docs/architektur.md), section 11): the core is prepared to receive external events (e.g. “container reported empty”, “vehicle position”, “station failure”) as the same event types as internal ones. An adapter interface `ExternalEventSource` is envisaged for this, so far only as a concept.

- **MQTT** can be connected directly from the browser via WebSockets.
- **OPC UA** cannot be used directly in the browser and requires a gateway (e.g. OPC UA to MQTT or to WebSocket).
- For a digital shadow, the core would additionally have to change from look-ahead calculation to real-time operation with state synchronisation. This is a deliberately documented limitation.

## Limitations

- All scenario data is **synthetic**; there is no coupling to real data and no validation against a real plant. The validation shows that the calculation is correct with respect to analytical cases, not that it matches a real facility.
- The demo line has 7 stations with condensed work content; real cockpit pre-assembly lines have considerably more (rule of thumb of the `logistik-reviewer`: 10 to 20).
- Vehicles travel at constant speed without acceleration, cornering slowdown and swept paths (A-02). Travel times tend to be underestimated.
- One stop per line rack, no expedited supply (special trips): a missing part waits for the next scheduled stop (A-18, A-23).
- In M1 the supermarket is replenished without limit; GLT parts and the wiring harness are placeholders (A-10, A-19). Goods receipt, warehouse, forklifts, failures, shift model and staffing are not yet part of the model; the corresponding values in `docs/modellannahmen.md` apply from M2.
- Empties leave the system when dropped at the supermarket station and are not returned to shipping (A-24).
- Synchronous line without relief workers and without working into the following station (A-03).
- Known open finding V-9 (see section “Validation”).
- All default parameters without a source have the status **assumption** (“Annahme”); references marked `[Quelle prüfen]` (source to be verified) still have to be checked against the original ([docs/modellannahmen.md](docs/modellannahmen.md)).

## Installation, start, tests

Prerequisite: Node.js ≥ 22.

```bash
npm ci
```

```bash
npm run dev
```

```bash
npm run check
```

`npm run check` runs the format check, lint, type check and tests with coverage. The tests comprise unit, property and validation tests (`tests/validation/`). `npm run build` creates the production build.

Note: install new dependencies with npm ≥ 11 (`npx npm@11 install …`). With npm 10.9, resolving the peer dependencies of Vitest 5 fails with an internal error; `npm ci` is not affected.

The project history is documented in the [CHANGELOG](CHANGELOG.md) (German). Licence: MIT.

## Role of the author and use of AI agents

> [Section to be added after approval by the author: role of the author (requirements, technical review, acceptance) and use of Claude Code and subagents]

Factual description of the subagents defined in the repository (`.claude/agents/`):

| Subagent            | Review task                                                                                                                                              |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sim-validator`     | Checks changes to the simulation core against analytical reference cases with confidence intervals; results in `docs/validierung.md`                     |
| `logistik-reviewer` | Assesses scenarios, default parameters, control principles and material handling models for logistical plausibility (realistic, borderline, unrealistic) |
| `ui-reviewer`       | Checks the user interface for demonstrability, terminology, accessibility and performance                                                                |
| `docs-writer`       | Maintains README, model assumptions, validation report, changelog and architecture decisions and reconciles them with code and scenarios                 |

The working rules for the implementation are in `CLAUDE.md`.
