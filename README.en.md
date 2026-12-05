# FactoryTwin

[Deutsche Version](README.md) · **[Live demo in the browser](https://ahmedinsamir43-lab.github.io/factorytwin/)** (GitHub Pages, no installation required)

## Summary

FactoryTwin is a browser-based application for layout planning and discrete-event material flow simulation of an automotive pre-assembly area (demo: cockpit pre-assembly from an OEM perspective). A hall layout is edited on a 1 m grid, the supply of the assembly line by kanban and tugger train runs reproducibly in accelerated time, and key figures such as output, lead time and line stoppage caused by missing parts are shown live. The project is a **digital model** (no coupling to real data, see section “Classification”); all scenario data is synthetic.

**Status:** Milestones M1 to M6 implemented: simulation core and editor (M1), material handling equipment, warehouse, failures, shifts and staffing (M2), analysis with replications and variant comparison (M3), missions and master data import (M4), documentation, demo and smoke test (M5), final work with the simplified delivery call-off (M6). All six milestones have been approved and merged into `main`, as have the follow-up changes to M6 (pull requests #9 to #12). All stories above the cut line are implemented; the validation status is “passed” with no open findings (run 24). Every state on `main` is published automatically as the live demo.

## Demonstration

![Demonstration in 29 s: run at 1000x speed with a missing-part stoppage at ST-040, traffic analysis (passages, spaghetti diagram), analysis of the run and start of the mission “Eliminate missing parts at the airbag”](docs/img/demo.gif)

More views: [simulation run](docs/img/simulation.png), [layout editor](docs/img/editor.png), [results at end of run](docs/img/ergebnis.png). The screenshots and the GIF show the German user interface; the English interface is available via the language switch. The GIF can be reproduced with `RECORD_DEMO=1 npx playwright test demo-recording` (`e2e/demo-recording.spec.ts`).

**Five-minute demonstration** (script in [docs/backlog.md](docs/backlog.md), German); the “Introduction” button guides through the same steps:

1. Load the demo “Cockpit pre-assembly (OEM)”; explain goods receipt, warehouse, supermarket, the line with seven takt stations and the tugger train loop.
2. Start the simulation at accelerated speed; at ST-040 the line regularly stops because of the airbag LL (81-5001-L).
3. Start the mission “Eliminate missing parts at the airbag”; increase the number of cards of the kanban loop in the planning parameters and check it (10 replications, paired comparison with the baseline).
4. “Analysis” tab: replication experiment and A/B variant comparison with confidence intervals.
5. After the run: traffic analysis (passages, spaghetti diagram), from-to matrix and Little's law check; validation report and classification as a digital model.

## Problem statement and objectives

In the pre-assembly of an automotive plant, the output of a takted line depends on every part being at the point of use in time. If a part is missing, the line stops. Whether a supply concept of supermarket, tugger train and kanban loops is sufficient can only be judged roughly with static calculations, because variant mix, processing times and the schedule interact.

Objectives:

- Plan layout and supply principle together and understand the effects on the model.
- Check the planning calculation (demand, containers, kanban cards, tugger train utilisation) against the simulation.
- Disclose every model assumption and validate the simulation model against analytical reference cases.

## Scope

### Implemented in M1 (US-101 to US-115)

- **Layout editor:** place, move, rotate and delete stations, line racks, supermarket, buffers, empties area and staging areas on a 1 m grid; draw traffic ways; undo/redo; keyboard operation via the object list.
- **Rule check:** collisions, objects outside the hall, blocked traffic ways and access points not connected to a way are marked; starting with violations is blocked. The width check according to ASR A1.8 has been implemented since US-207 (M2).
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

### Implemented in M2 (US-201 to US-213)

- **Goods receipt and warehouse:** truck time windows with delay, docks with per-truck overhead, unloading into a goods-receipt zone, put-away into a warehouse with capacity in storage locations; call-off by consumption (A-30, A-31, A-35).
- **Transport pool:** forklifts and automated guided vehicles (AGV) in one order queue with priority classes (line before supermarket before put-away), dispatch to the nearest free vehicle and permitted job kinds per vehicle type ([ADR-0011](docs/adr/0011-transportpool-mit-vorrangklassen-und-auftragsarten.md), German).
- **Reorder-point control (s, Q):** for GLT staging areas and supermarket replenishment from the warehouse; empties in a combined trip; return of empties to shipping (A-36, A-53).
- **JIS (just-in-sequence):** wiring harness from the supplier with sequence chain, sequence racks, swaps, wrong parts and emergency supply ([ADR-0012](docs/adr/0012-jis-sequenzmodell.md), German).
- **Traffic control:** segment reservation per directed edge, waiting times, deadlock detection and resolution by re-planning ([ADR-0013](docs/adr/0013-deadlock-aufloesung-durch-umplanung.md), German).
- **Failures:** MTBF/MTTR for stations and vehicles with interruption and resumption; planned disruption events (supplier delay, vehicle and station outage).
- **Shift model and staffing:** shift calendar with breaks, night work, extra and cancelled shifts; staff per role and shift bound to stations, vehicles and jobs; KPIs per shift, staff utilisation and staff costs ([ADR-0009](docs/adr/0009-schicht-und-personalmodell.md), [ADR-0014](docs/adr/0014-betriebszeit-als-bezugsgroesse.md), German).
- **Rule check:** width check based on ASR A1.8 and reachability per vehicle kind (A-46).
- **Demo scenario v1** (`scenarios/demo-cockpit.json`) with all M2 sub-models; reference scenario v0 (`scenarios/reference/`) for regression.

### Implemented in M3 (US-301 to US-310)

The analysis is on the “Analysis” tab (next to “Layout”). All analyses run in the browser; they do not affect the simulation core (event log and KPIs stay bit-identical, checked in validation runs 13 to 20a).

- **KPI dashboard** (US-301, ECharts): stock curves, stacked state shares per resource, stoppage Pareto chart and coverage per part number at the line rack; each with legend, unit and time reference (A-59 to A-61).
- **Replication experiment** (US-302): several replications with discarded warm-up in a worker pool, progress display, mean and 95 % confidence interval (Student t) per KPI; the number of replications and the warm-up are adjustable (A-62).
- **Variant comparison** (US-303): variant A is held fixed, variant B is the current state. Both run with common random numbers (CRN); for each KPI the difference B − A is shown with a paired confidence interval and marked “significant” or “no difference demonstrated”, supplemented by stock KPIs (A-63, A-64).
- **Traffic analysis** (US-304): heatmap of passages or waiting time per way section and hour, and traffic flow by vehicle kind (spaghetti diagram as an aggregation per vehicle kind), can be shown and hidden (A-65).
- **From-to matrix** (US-305): transport relations in load carriers (LT), transport units (TE) and trips with transport effort (LT·m or TE·m), consistent with the location counters (A-66).
- **Sankey diagram** (US-308): quantity flows between area types including empties, derived from the same matrix (A-70).
- **Welch card** (US-307): graphical check of the warm-up period from moving averages over several replications for output, work in process and the stocks of the kanban loops (A-69).
- **CSV export** (US-306): single run, experiment summary and values per replication; delimiter and decimal separator selectable; metadata with scenario hash, seed and replications (A-67).
- **Isometric view** (US-309): switch between plan view and isometric view above the canvas; objects as boxes with type-dependent height (A-68), vehicles and states as in the plan view. Editing is only possible in the plan view ([ADR-0016](docs/adr/0016-isometrische-ansicht.md), German).
- **Colour scheme** (US-310): system, light or dark in the header, choice stored in the browser; canvas and charts switch without reloading; contrasts checked against WCAG 2.1 AA ([ADR-0015](docs/adr/0015-farbschema-hell-dunkel.md), German).

**Usage (short):** start the simulation on the “Layout” tab, then evaluate the run on the “Analysis” tab. For the replication experiment, set the number of replications (at least 5 recommended) and the warm-up period and start the experiment; intervals, the Welch card and the summary CSV refer to this experiment. For the variant comparison, hold the starting variant, change the scenario and start the comparison. Confidence intervals apply to each KPI individually (no correction for multiple comparisons).

### Implemented in M4 (US-402, US-403, US-404, US-406)

- **Missions** (US-402, US-403): four tasks on the demo scenario (missing parts, logistics costs, stock at the point of use, tugger train outage) with targets, restrictions (vehicles, staff, shift plan, fixed objects), investment budget and score with breakdown (A-72, A-74, A-75, A-78). A mission counts as fulfilled only when the lower bound of the paired confidence interval reaches the target (A-73). Planning levers in the editor: number of cards per kanban loop, tugger train cycle, vehicles and base staffing (A-71). Restrictions block violating changes in the editor ([ADR-0017](docs/adr/0017-missionsmodell.md), German).
- **Master data import** (US-404): part master and bill of materials from CSV or JSON with column mapping, error report per row and adoption as an undoable step; before adoption the dialog shows the effect (new, changed, unchanged, removed); an unclosed quotation mark in the CSV is reported with its row; blocked in missions (A-76, [ADR-0018](docs/adr/0018-stammdatenimport.md), German).
- **Guided introduction** (US-406): five steps along the demonstration, non-modal and skippable (A-77).
- The mission values are tied to the demo scenario; changes to the demo require recalibration (tests in `src/game/missions.test.ts`).

### Implemented in M5 (US-501 to US-505)

- Bilingual README, final validation report with date and commit hash, demo GIF along the script, English user interface with consistent terminology, Playwright smoke test (load demo, run to end, output > 0) in CI.

### Implemented in M6 (final work, US-405)

- **Simplified delivery call-off** (US-405, Could): reads a delimited text file _modelled on_ the record types of the VDA 4905 delivery call-off (511, 512, 513/514, 519); this is **not a standard-compliant VDA 4905 reader**. The call-off quantities are mapped onto the existing delivery time windows (no supplier model) and take effect per part number up to its last call-off date; a quantity of 0 extends the effect. If a delivery with a call-off quantity falls into off-shift time, the quantity arrives with the next delivery of the same time window within the shift (carry-over, H-40). The dialog shows notes on the mapping and offers an effect-neutral sample file; an active call-off is flagged in the menu, in the KPIs (with the end of its effect as a calendar date) and in the CSV export (metadata field `call_off`); adoption is undoable and blocked in missions (A-80, [ADR-0019](docs/adr/0019-lieferabruf-vda4905-vereinfacht.md), German).
- **Call-off KPIs** (H-41, only with an active call-off): `inbound.trucksCancelledCallOff` counts time-window occurrences within the shift that do not run because the call-off empties their load; `inbound.callOffCarriedUnits` sums the load units carried over from off-shift time.
- **Little's law check for buffers** (V-9, H-39): point of use and supermarket output piece-exact flow KPIs (mean stock, departure rate, sojourn time, Little deviation). The user interface rates the Little deviation only over full calendar weeks and after the end of the run, otherwise “not rated”; threshold 5 % (A-79).

**Importing a delivery call-off (quick guide).** Menu item “Import delivery call-off …” in the header:

1. Download the sample file or choose your own file. The delimiter is semicolon, tab or comma; quantities in pieces.

   ```text
   511;LAB-1;LIEF-4711;2026-12-04
   512;81-3001
   513;261207;8;261208;8;261209;0
   519
   ```

   Record 511 holds the call-off number, supplier number and call-off date, record 512 the part number (optionally with unloading point), record 513 up to five pairs of date and quantity (514 continues), record 519 closes the file. Dates may be given as `YYYY-MM-DD`, VDA short date `YYMMDD` or `DD.MM.YYYY` (e.g. from a German spreadsheet), optionally with a time `HH:MM`.

2. Check the reference date: the Monday of simulation week 1. It is preset to the Monday of the week of the earliest date.
3. Check the mapping: the dialog shows how many part numbers can be mapped, the load units per part number and the end of the call-off's effect. Deviations appear as grouped notes with quantity (unknown part number, no responsible time window, backlog before simulation start, moved to an earlier time window). If the run ends before the last call-off date, the dialog states how many delivery lines the run covers.
4. Apply and start the simulation. Adoption is an editing step (undo) and can be removed again in the dialog.

Not implemented are the Could stories below the cut line. Details and prioritisation: [docs/backlog.md](docs/backlog.md) (German).

## Technical background

**Discrete-event simulation (DES).** The system state changes only at discrete points in time (events). The simulation clock jumps to the next event. FactoryTwin keeps events in a queue ordered by (time, priority, insertion order), so simultaneous events are processed deterministically. Random numbers come from a seedable generator with a separate stream per random source.

**Control principles and terms.**

- _Takt_: fixed time after which a synchronously takted line advances. If stations are not finished or a part is missing, a _line stoppage_ occurs.
- _Supermarket_: intermediate store where parts are picked for the line.
- _Kanban_: pull control by cards. When a container at the point of use is empty, the card is released and triggers replenishment. The number of cards determines the coverage of the loop.
- _Tugger train_: vehicle with trailers that serves stops on a schedule, delivers full containers and takes empties back.
- _Small load carrier (KLT)_ (VDA container) and _large load carrier (GLT)_: container classes.
- _Reorder-point control (s, Q)_: if the inventory position (full load carriers plus open orders) falls below the reorder point s, Q load carriers are requested from the warehouse (A-53).
- _JIS_ (just-in-sequence delivery): the supplier delivers variant-specific parts in the sequence of the assembly line on sequence racks; the call-off is made per unit with a fixed lead time (ADR-0012).
- _Operating time_: calendar time without breaks and off-shift time; takt, schedule, failure clocks and utilisation refer to it (ADR-0014).
- _Delivery call-off_ (Lieferabruf): the customer's demand message to the supplier with part numbers, delivery dates and quantities over a planning horizon; in the German automotive industry transmitted as EDI according to VDA 4905 and refined by the just-in-time call-off according to VDA 4915. FactoryTwin maps it onto the delivery time windows in simplified form (ADR-0019).

**Kanban sizing.** The number of cards in the demo scenario follows K = max(2; ⌈(D · T_WBZ + SB) / C⌉ + 1) with demand D, replenishment lead time T_WBZ, fill quantity C and a variance-based safety stock SB; the term +1 is the partly consumed container. Derivation and rationale: [ADR-0010](docs/adr/0010-kanban-dimensionierung.md) (German).

**Replications and comparison.** Stochastic KPIs are estimated over independent replications with a discarded warm-up period and reported with a 95 % confidence interval based on Student's t. In the variant comparison, replication r of both variants uses the same random number streams (common random numbers, CRN); the paired interval of the difference is therefore narrower for small changes. The warm-up period can be checked graphically by the Welch procedure (Law 2015, section 9.5.1).

**KPIs** (definitions in the user interface): output (units/h), lead time, WIP, line stoppage by cause, missing-part events, utilisation and tour time of the tugger train, load factor, distance; since M2 additionally utilisation of forklifts and AGV (separately), goods receipt (waiting time, dwell time at the dock), warehouse fill level, empties stock, JIS sequence errors, waiting times and deadlocks on the ways, stoppage share, staff utilisation, output per staff hour and staff costs; since M6 piece-exact flow KPIs for point of use and supermarket and, with an active delivery call-off, the cancelled trips and the carried-over load units. Lead time counts from release into the line (A-54). The Little's law check compares the measured inventory with the product of arrival rate and lead time. The evaluation period is half-open: [end of warm-up, end of run).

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
| `src/render`       | PixiJS scene, projection (plan/isometric), colour palette, interpolation of vehicle movement           |
| `src/ui`           | React components (editor, run controls, KPIs, dashboard, analysis cards with ECharts)                  |
| `src/i18n`         | German and English texts                                                                               |
| `src/game`         | Missions, restrictions, budget and score                                                               |
| `src/io`           | Load and save scenarios, CSV export, scenario hash, master data import, delivery call-off reader       |
| `tests/validation` | Validation tests against analytical reference cases                                                    |

Dependency rule: `src/sim` imports neither React nor PixiJS nor DOM APIs (enforced by ESLint). The core can therefore be tested without a browser ([ADR-0001](docs/adr/0001-simulationskern-im-web-worker.md)).

**Technologies:** TypeScript (strict), Vite, React, PixiJS, ECharts (charts), Zustand with Immer, Zod, Vitest and fast-check. A purely client-side application, no backend.

Further documents (all in German):

| Document                                         | Content                                                        |
| ------------------------------------------------ | -------------------------------------------------------------- |
| [docs/architektur.md](docs/architektur.md)       | Building blocks, runtime view, simulation core, routing, risks |
| [docs/datenmodell.md](docs/datenmodell.md)       | Scenario schema, runtime entities, KPI definitions             |
| [docs/backlog.md](docs/backlog.md)               | User stories, prioritisation, schedule, demo script            |
| [docs/projektplan.md](docs/projektplan.md)       | Project plan and final status                                  |
| [docs/demo-szenario.md](docs/demo-szenario.md)   | Synthetic data set with planning calculation and results v0    |
| [docs/modellannahmen.md](docs/modellannahmen.md) | Default parameters and assumptions with source and status      |
| [docs/validierung.md](docs/validierung.md)       | Validation report                                              |
| [docs/adr/](docs/adr/)                           | Architecture decisions (ADR-0001 to ADR-0019)                  |
| [docs/quellen.md](docs/quellen.md)               | Literature, standards, guidelines                              |

## Validation

The simulation core and the factory model are checked against analytical reference cases: M/M/1, Little's law, D/D/1, deterministic flow line, tugger train tour time, kanban card formula, conservation laws per part number, reproducibility and causality. Stochastic cases pass if the analytical value lies within the 95 % confidence interval of at least 10 replications. M2 added reference cases for forklift and AGV travel times, dock processes, reorder-point triggering, segment reservation, deadlock resolution, failures, shift calendar, staff costs, JIS sequence fidelity and conservation of empty load carriers (runs 6 to 12). M3 added runs 13 to 20a: non-interference and exactness of the time series, stoppage Pareto chart, replication experiment in the worker pool, paired interval under common random numbers, traffic analysis, transport journal of the from-to matrix, station utilisation, and Welch series and stock sums. Run 21 (final check after M4, code `a93bc82`) repeated all reference cases, since the core under `src/sim/` remained unchanged in M4, and additionally checked the replacement of the disruption events by the mission and the CRN pairing of the mission comparison (`tests/validation/mission-disruptions-crn.test.ts`). Each run with changes to the core found findings (V-10 to V-29); all are fixed and confirmed in follow-up runs, and run 21 found no new findings. Run 22 (M6, code `4e8cf49`) fixed V-9: line side and supermarket now output piece-exact flow KPIs (`stockPcsMean`, `departedPcsPerH`, `sojournMeanMin`, `littleDeviation`, `flowIdentityError`); Little's law lies within the 95 % confidence interval for both areas if the evaluation window covers full calendar weeks, and the identity ∫N dt = Σ sojourn times holds to 10⁻¹³. Run 23 checked the delivery call-off per part number (US-405): non-interference without a call-off (identical event hash in 42 comparison runs), mapping onto the time-window occurrences and the warehouse balance per part number; the finding V-30 (reordering of a part number that appears only in the call-off when calling off by consumption) is fixed and re-checked. Run 24 confirmed the carry-over from off-shift time (H-40) and the call-off KPIs (H-41), including conservation of call-off quantities (Σ call-off lines = delivered directly + delivered with carry-over + carry-over at end of run) over 1,824 arrivals. The status after run 24 is “passed”; all findings of class V (up to V-30) are fixed and confirmed. Only notes without effect on correctness remain open: H-28, H-29, H-31, H-33 and H-35 to H-37 (list in `docs/validierung.md`). The test suite comprises 121 test files with 1,014 tests plus three browser tests (Playwright).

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
- Goods receipt, warehouse, forklifts, AGV, failures, shift model, staffing and JIS are part of the model since M2. Their parameters are assumptions and not calibrated to a real plant (`docs/modellannahmen.md`). The AGV is a catalogue type in the demo scenario but not in the fleet; there is no AGV fleet management (A-51).
- GLT empties are returned to shipping (A-36); KLT empties leave the system when dropped at the supermarket station (A-24). Empty racks of the JIS supplier leave the system at the dock (A-47).
- Vehicles stop at access points beside the way; oncoming traffic on narrow ways and following within one edge are simplified, so waiting times tend to be underestimated (A-34). No deadlocks occur in the demo layout; the resolution is validated on synthetic layouts (ADR-0013).
- Persons are not simulated; relief workers, multi-skilling and walking routes of pickers are missing (A-12, A-45).
- Synchronous line without relief workers and without working into the following station (A-03).
- Analysis (M3): confidence intervals apply to each KPI individually, without correction for multiple comparisons; “no difference demonstrated” is not proof of equivalence (A-62, A-63). The warm-up period is not determined automatically; the Welch card is a visual check (A-69). Variant A is lost when the page is reloaded (A-63). Heatmap, traffic flow, from-to matrix and Sankey diagram evaluate a single run, not the mean over replications (A-65, A-66). The from-to matrix uses the shortest path, not the distance actually driven, and adds KLT and GLT without weighting (A-66).
- Isometric view: display only, with flat heights per object kind (A-68); overlapping footprints can be hidden incorrectly, and vehicles are not hidden by boxes. The frame rate was measured only in a headless browser with software rendering; a measurement on target hardware is outstanding (ADR-0016).
- The demo scenario settles more slowly from the full initial stock of the supermarket bins than the line; the 3.5 h warm-up is just before the read-off end (≈ 4 h, A-69). Recalibration was dispensed with because the missions are calibrated to the KPIs of the demo scenario (A-75).
- `littleDeviation` per area (line side, supermarket) is dominated by the boundary term of order W/T in a short evaluation window (demo, 24 h: supermarket −2.1 %, W ≈ 6.5–8 h) and is meaningful only over full calendar weeks (H-39, A-79); the user interface therefore rates only full calendar weeks.
- Delivery call-off (US-405): simplified format without fixed field lengths, without cumulative quantities, backlogs and releases; dates are treated as arrival dates (no supplier model, no transport time). The effect applies per part number, not per supplier or unloading point. Call-off quantities outside a shift arrive with the next delivery of the same time window within the shift, not necessarily at the next shift start (H-40); the fixed load of an occurrence outside the shift, by contrast, still lapses (A-44). Combined loads are not limited by a truck load capacity, and there is no adjustment to the target stock after the end of the call-off (A-80, ADR-0019).
- Notes without effect on correctness (e.g. station utilisation only as a mean over all stations, H-28) are listed in section “Validation”.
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

```bash
npm run test:e2e
```

The smoke test (`e2e/smoke.spec.ts`) builds the application, starts `vite preview` and checks in the browser: load demo, run to end, output greater than zero; the analysis opens without errors; a delivery call-off is imported, applied and simulated. It requires a Chromium browser for Playwright (`npx playwright install chromium`).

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
