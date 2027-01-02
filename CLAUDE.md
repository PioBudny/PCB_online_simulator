# PCB – notes for coding agents

Circuit board simulator in the browser: Svelte 5 + TypeScript + Vite, Brownout (SPICE-like engine), three.js (3D), avr8js /
rp2040js (microcontrollers). It began as a copy of the breadboard simulator `electronics_page`, whose parts and engine it shares;
that repository is never changed from here. Code and comments are in English.
The interface is in English, Polish, German, French, Spanish and Italian: write a new text in English as `tr('…')` or
`` tr`… ${x}` ``, and add its line to every file of `src/lib/lang/` (`pl`, `de`, `fr`, `es`, `it`; texts of tables, such
as part names, need only those lines). The `i18n` test lists missing ones.

## Save tokens
- Read only the files the task needs. Every source file starts with a comment that says what it holds: `head -3` first.
- Never read `package-lock.json`, `public/firmware/*`, `public/kicad/*`, `src/lib/arduino-examples.ts`, `src/lib/examples-data.json`,
  `scripts/examples/circuits.json`, `src/lib/lang/*`, `src/lib/parts/pcb-*.ts` (generated) or `samples/` unless the task is about them.
- Big files: search them (`grep -n`) and read the part you need: `src/lib/scene3d.ts` (3D), `src/App.svelte`,
  `src/components/Board.svelte` (2D), `src/lib/pcb/tool.svelte.ts`, `e2e/app.spec.ts`.
- Run only the tests of the changed area (below). The full suite runs in CI.

## Commands
- `npm run check` – types (svelte-check), `npx vitest run src/lib/<file>.test.ts` – one unit test file,
  `npm run build`, then `npx playwright test e2e/<file>.spec.ts -g "<title>" --trace off` – some browser tests (on :4173).
- CI (`.github/workflows`): check, all unit tests, all e2e tests. WebGL there is software: 3D frames are slow.

## Things to know
- `Doc = { pcb, sch }`: the board and the schematic are separate circuits, each simulated on its own.
- Places are in pitches (2.54 mm), y down; rules in mm (`mm()`, `toMm()`), rounded with `snap`.
- Nets are physical (what the copper touches); `Pcb.nets` holds only which pads are meant to be joined.
- `pcb/router.ts` only plans (`Plan`); `apply` puts a plan on the board. Selection ids: a part or wire id, `t:<track or via>`,
  `z:<area>`, `board`, `n:<part.pin>` (a net).
- `Copper` of a board is kept until the circuit changes: do not work it out again in a frame.

## Where things are
| Area | Code | Tests |
|---|---|---|
| Circuit data, designators, free places, swapped legs | `lib/circuit.ts`, `lib/place.ts`, `lib/editor.ts` (moving, copying), `lib/swap.ts` | `circuit`, `editor`, `place`, `swap` |
| Copies (Ctrl+C/V/D), names of parts, many parts at once, table of parts | `lib/clipboard.ts`, `rename.ts`, `bulk.ts`, `components/GroupPane.svelte`, `PartsTable.svelte`; corners of schematic wires: `Schematic.bends` in `schematic/route.ts` | `clipboard`, e2e `edit` |
| Marks printed on the board (pin 1, cathode, plus) | `lib/pcb/silk.ts` | `pcb/silk` |
| Unfinished programs kept in the browser | `lib/drafts.ts` | e2e `app.spec.ts` |
| Copper: data, nets and currents, geometry, areas | `lib/pcb/types.ts`, `copper.ts`, `geom.ts`, `zones.ts`, `ratsnest.ts` (missing connections), `layers.ts` | `pcb/copper` |
| Pads, holes, surface-mount cases, parts from above | `lib/pcb/footprints.ts`, `lib/pcb/topview.ts` | `parts`, e2e `app.spec.ts` (boxes) |
| Drawing and pushing tracks, autorouter, placement | `lib/pcb/search.ts`, `router.ts`, `autoroute.ts`, `autoplace.ts`; tools in hand `tool.svelte.ts` (`lasso`); a run laid anew for "Fix it": `layAgain` | `pcb/router`, `pcb/autoroute`, e2e `board` |
| Design rules, limits of classes, what is accepted | `lib/pcb/drc.ts`, texts `drc-text.ts`, fields `RULE_FIELDS` and `CHECKS` in `types.ts`; `components/RulesPane.svelte` | `pcb/drc`, `pcb/autoroute`, e2e `board`, `design` |
| Layer stack and materials, kinds of vias and own presets | `lib/pcb/stack.ts`, `viatypes.ts`, `components/StackDialog.svelte` | `pcb/stack`, e2e `design` |
| Teardrops (made from the copper, not kept) | `lib/pcb/teardrop.ts` | `pcb/teardrop`, e2e `design` |
| Grids of vias (area, copper area, pad) | `lib/pcb/viagrid.ts`; `tool.svelte.ts` | `pcb/viagrid`, e2e `design` |
| Outline, holes, cut-outs; texts; pads by hand (`PartInst.pads`) | `lib/pcb/edge.ts`, `strokes.ts`; `footprints.ts`, `components/BoardProps.svelte` | `pcb/shape`, `pcb/footprints`, e2e `design` |
| Schematic against board, carried over both ways (`transfer`, `carryBack`) | `lib/pcb/sync.ts`, `components/SyncDialog.svelte` | `pcb/sync`, e2e `design` |
| Differential pairs, lengths, impedance, EMC | `lib/pcb/pair.ts`, `length.ts`, `impedance.ts`, `emc.ts`, `components/ImpedanceDialog.svelte` | same names, e2e `design` |
| Maps of temperature and voltage drop, field lines | `lib/pcb/thermal.ts`, `drop.ts`, `field.ts`, `raster.ts`, `maps.svelte.ts`, `components/BoardMaps.svelte` | `pcb/maps`, `pcb/field`, e2e `design` |
| Rules of a class on each layer, rooms (areas with own rules), groups of equal length, settings of copper areas | data in `lib/pcb/types.ts` (`NetClass.on`, `Room`, `Match`, `Zone`), used by `copper.ts` (`spacing`), `search.ts`, `drc.ts`, `length.ts` | `pcb/rules`, e2e `design` |
| Units (mm, mil), typed places | `lib/units.svelte.ts` (`shown`, `len`, `typed`) | `units` |
| Netlist IPC-D-356A, IPC-2581 (valid against the official schema), assembly drawing as PDF | `lib/pcb/ipc356.ts`, `ipc2581.ts`, `assembly.ts`, names `netnames.ts` | `pcb/fab` |
| Ordering: numbers to buy by (`PartInst.buy`), versions of the board (`PartInst.out`, `Pcb.variant`), summary for the maker, clickable assembly page | `lib/bom.ts` (`setBuy`), `lib/pcb/order.ts`, `ibom.ts`, `components/PartsTable.svelte`, `FabDialog.svelte` | `pcb/fab`, e2e `order` |
| Gerber, drill, pos, parts list | `lib/pcb/fab.ts`, `lib/zip.ts`, `components/FabDialog.svelte` | `pcb/fab`, e2e `design` |
| Gerber and drill files read back, the viewer | `lib/pcb/gerber.ts`, `lib/zip.ts`, `components/GerberDialog.svelte` | `pcb/gerber`, e2e `design` |
| Import of KiCad schematics (sheets, buses, sources of the simulator) | `lib/boards/kicad-sch-in.ts`, `index.ts` (`openProject`: several files or a ZIP) | `boards/kicad-sch-in`, e2e `schematic-check` |
| Check of the schematic (forgotten pins, joined outputs), pins marked as not connected (`Schematic.nc`) | `lib/schematic/erc.ts` | `schematic/erc`, e2e `schematic-check` |
| Import of KiCad and Altium boards | `lib/boards/` (`kicad.ts`, `altium.ts` + `cfb.ts` → `raw.ts`, `match.ts`), `components/ImportDialog.svelte` | `boards/boards`, e2e `import` |
| Libraries: search, KiCad's and Altium's files, models for them | `lib/library.ts` (lists in `public/kicad`), `library-files.ts` (opened files), `library-part.ts`, `library-models.ts`, `boards/kicad-lib.ts`, `boards/altium-lib.ts`, `components/LibraryDialog.svelte` | `library-part`, `boards/boards`, e2e `library` |
| Own footprints, symbols and parts; editors | `lib/pcb/ownfp.ts`, `fpgen.ts`, `fpview.ts`, `lib/schematic/draw.ts`, `components/FootprintEditor.svelte`, `PartEditor.svelte` | `schematic/draw`, e2e `library` |
| Kinds of parts with their models (right-click in the list), changed pins | `lib/parts/families.ts`, `components/Pinout.svelte`, `lib/pcb/variants.ts` | `families`, `pcb/variants`, e2e `library` |
| Export to KiCad (board, `.kicad_pro`, own rules `.kicad_dru`, schematic, library of symbols and footprints) | `lib/boards/kicad-out.ts`, `kicad-sch.ts`, `kicad-list.ts`, `lib/schematic/shapes.ts` (`KICAD_OUT=<folder>` keeps the test's files) | `boards/kicad-out`, e2e `design` |
| Export to STEP (solids of the board and parts; `STEP_OUT=<folder>` keeps the test's files) | `lib/pcb/step.ts`, `components/StepDialog.svelte` | `pcb/step`, e2e `design` |
| 2D board / 3D board (tools and overlays in 3D: the 2D board's SVG laid on the 3D board, `lib/plate.ts`) | `components/Board.svelte`, `BoardTools.svelte` / `components/Board3D.svelte` + `lib/scene3d.ts`, `lib/pcb/paint.ts` (the made board), `lib/wires3d.ts` | e2e `board`, `view3d` |
| Schematic; sheets with blocks and ports (one list of parts, `Schematic.on` says where each is drawn) | `lib/schematic/*` (`sheets.ts`), `components/Schematic.svelte` | `schematic/*`, e2e `schematic` |
| Ready circuits (Circuits menu) | `lib/examples.ts`; made by `scripts/examples/make.test.ts` from `circuits.json` | `examples` |
| Lessons (Lessons menu: texts, checks of the steps, starting and finished projects) | `lib/lessons.ts`, `components/Lessons.svelte` | `lessons`, e2e `lessons` |
| Displays (LCD, OLED), I²C bus, libraries for programs | `lib/parts/display.ts`, `lib/displays.ts`, Waveshare OLEDs `lib/parts/oled-modules.ts` + `lib/oleds.ts`, `lib/i2c.ts`, `lib/engine/module.ts`, `lib/micropython.ts`, `tools/arduino/libraries` | `displays`, `oleds`, `arduino/compile` |
| Parts (one file per kind, registry in `lib/parts/index.ts`, shape in `types.ts`) | `lib/parts/*` (tables of real models: `discrete-models`, `opamp-models`, `logic-chips`; types made from them: `discretes`, `power`, `analog`, `analog-more`, `passive-more`) | `parts`, `ics`, `digital`, `families`, `logic-chips`, `real-parts`, `power-parts` |
| Simulation (Brownout), diagnostics | `lib/simulate.ts`, `lib/engine/*`, `lib/messages.ts` (needs the result), `lib/hints.ts` (wiring alone) | `simulate`, `outputs`, `messages`, `hints`, `engine/*` |
| Microcontrollers (Nano, Pico, Pico 2, STM32 Nucleo) | `lib/mcu.ts`, `lib/stm32.ts` (STM32 emulator), `lib/thumb.ts` and `tools/pico2/plain.go` (fast path of the plain instructions), `lib/rp2350.ts` + `tools/pico2` (RP2350 emulator, wasm), `lib/parts/mcu.ts`, `lib/parts/nucleo.ts` (boards drawn by `lib/parts/pcb.ts` from `scripts/pcb`), `components/ProgramPane.svelte` | `mcu`, `thumb`, `examples-mcu` |
| Programs of the boards: windows, docked tabs, the big Program view (`settings.view` 'code'; editor: CodeMirror) | `App.svelte` (`programs`, `slots`), `components/ProgramPane.svelte`, `HdlPane.svelte`, `ProgramButtons.svelte`, `CodeEditor.svelte`, `PinTable.svelte`, `lib/traceback.ts`; `settings.codeSch`: it works on the schematic's circuit, `shownView` | `traceback`, e2e `programs` |
| Panels of the big Program view (dockview), pieces moved into them, its button bar, Plot and States only preview | `components/Ide.svelte`, `lib/into.ts`, `components/ProgramBar.svelte`, `SerialPlot.svelte` + `lib/plot.ts`, `PinStates.svelte` | e2e `programs` |
| Debugger: steps, breakpoints, variables (Nano: DWARF; MicroPython: calls put into the program) | `lib/debug/*` (session: `session.svelte.ts`), `components/DebugPane.svelte`, `Sim.debug` | `debug/*`, e2e `programs` |
| Programs as files for real boards (HEX, UF2, BIN) | `lib/firmware.ts` | `firmware` |
| Tracks on boards: autorouter, copper of small modules | `lib/parts/route.ts`, `lib/parts/copper.ts`, `scripts/pcb` | `copper` |
| Servo, sensors; SPI, UART, 1-Wire on the pins | `lib/parts/sensor.ts`, `lib/sensors.ts`, `lib/pinlines.ts`, `lib/serialpins.ts`, `lib/nano.ts` | `buses` |
| Connectors (headers, SMA, BNC, USB…) with footprints of their own (`PartDef.feet`) | `lib/parts/connectors.ts`, `connectors-more.ts` | `parts/connectors` |
| Converters, half-bridge drivers, charger, CD4046 | `lib/parts/converters.ts`, `lib/parts/modules.ts`, `lib/engine/switcher.ts` | `converters` |
| Quartz crystal (a ready clock, no vibrations) | `lib/parts/crystal.ts`, `lib/crystal.ts` (used by `simulate.ts`, `messages.ts`, `hints.ts`) | `crystal` |
| I²C, SPI, RS-485, CAN chips, microSD | `lib/parts/bus-chips.ts`, `lib/busparts.ts`, `lib/sdimage.ts` | `bus-chips` (helpers: `lib/testbench.ts`) |
| Keypads, encoder, motors, TFT, WS2812B, MAX7219, scale, IR receiver and IR LED (`lib/parts/light.ts`) | `lib/parts/input-output.ts`, `lib/parts/drives.ts`, `lib/parts/desk.ts` (shared drawing), `lib/ioparts.ts` | `ioparts`, `irled` |
| FPGA board: compiler of VHDL and SystemVerilog, the board | `lib/hdl/` (`verilog.ts`, `vhdl.ts` → `ir.ts` → `codegen.ts`, pins `pins.ts`), `lib/fpga.ts`, `lib/parts/fpga.ts`, `components/HdlPane.svelte` | `hdl/*`, `fpga`, e2e `fpga` |
| Overlays, logic levels | `lib/overlays.ts`, `lib/levels.ts`, `components/Overlays.svelte` | `overlays`, `levels` |
| Scopes, logic analyzer; measured values, spectrum | `lib/scopes.ts`, `lib/measure.ts`, `components/Scope*.svelte`, `LogicPane.svelte` | `scopes`, `measure`, e2e `analysis` |
| Analyses window: Bode (`Sim.response`), sweeps, Monte Carlo | `lib/analysis.ts`, `components/AnalysisDialog.svelte`, `Plot.svelte` | `analysis`, e2e `analysis` |
| Imported parts, SPICE | `lib/partfile/*`, `lib/spice.ts` | `partfile/*`, `spice` |
| File examples in Help | `lib/file-formats.ts`, `components/FileFormats.svelte` | `file-formats`, e2e `import` |
| File menu (open, save, export, import, autosave), keyboard shortcuts | `lib/file-actions.svelte.ts`, `lib/shortcuts.ts` | e2e `import`, `history`, `dialog-keys`, `app.spec.ts` |
| Windows: Options, Help, Offline, import report | `components/*Dialog.svelte` (frame: `Dialog.svelte`) | e2e `app.spec.ts`, `offline`, `import` |
| Moving, snapping and tabs of pop-up windows; the flag picker | `lib/windows.ts`, `components/LangPicker.svelte` | e2e `windows`, `language` |
| Files, version history, link, settings, BOM, search | `lib/files.ts`, `lib/versions.ts`, `lib/share.ts`, `lib/settings.ts`, `lib/bom.ts`, `lib/catalog.ts` | same names, e2e `bom`, `catalog`, `import`, `history` |
| Language (6 of them) | `lib/i18n.ts` (`tr`), `lib/lang/*.ts` (texts: search, don't read), `lib/parts/names.ts` | `i18n`, e2e `language` |
| First steps on an empty board, Ctrl+K, zoom buttons, "Fix it" of problems | `components/Start.svelte`, `Palette.svelte`, `ZoomBox.svelte`, `lib/mend.ts` (`Msg.mend`) | `mend`, e2e `start` |
| Panels beside the board: Components, the docked Program window | `components/Dock.svelte`, `PartsPanel.svelte` | e2e `windows`, `phone` |
| Fingers (hold, pinch) on the views | `lib/touch.ts`; phone layout: `@media (max-width: 600px)` in the components | e2e `phone` |
| Menus, tool bar with drop-downs, panel of nets and parts, app wiring | `App.svelte`, `components/MenuBar.svelte`, `TopBar.svelte`, `Drop.svelte`, `Navigator.svelte` | e2e `app.spec.ts`, `board` |

Unit tests sit next to the code: `src/lib/<name>.test.ts`. End-to-end helpers: `e2e/helpers.ts`.

## 3D speed
Big boards are the heavy case. Two separate limits:
- Pixels: with software WebGL (no graphics card, as in CI) it draws about 3 frames a second (resolution, anti-aliasing,
  shadows). When frames are slow, `Scene3D.pace` draws a turning camera with fewer pixels and sharpens it when it stops.
  The time of `render()` says nothing about the card: a slow card shows only as a late next frame.
- The page's own work, which limits a computer with a graphics card: `Scene3D.update` runs about 30 times a second, so
  nothing there (or in `Sim.read`, `diagnose`) may be worked out again while the circuit stays the same. Draw calls
  cost mostly material switches: use `sharedMaterial`, and `ownMaterial` before changing one.
To measure the second without the first, draw a tiny picture (`scene3d.resize(32, 20)`) and profile.
