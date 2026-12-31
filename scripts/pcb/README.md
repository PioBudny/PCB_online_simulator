# Board data from design files

`src/lib/parts/pcb-pico.ts` and `pcb-nano.ts` hold the top side of the Raspberry Pi Pico and the Arduino Nano (copper,
pads, vias, holes, silkscreen, the place of each part), drawn by `src/lib/parts/pcb.ts`. They are generated here:

1. Nano: `python3 eagle.py NanoV3.3.brd nano.json` reads Arduino's Eagle board (A000005 CAD files, CC BY-SA 4.0).
   Pico: Raspberry Pi's `RPI-PICO-R3a-PUBLIC.brd` is a Cadence Allegro binary. It was read with KiCad's Allegro
   importer (`pcbnew/pcb_io/allegro`, GPL, not included here) built with a small program that prints one line per
   item: `S`/`A` lines and arcs, `V` vias, `P` placed pads, `T` texts, `H`/`K` copper areas and their voids
   (`pico.txt`).
2. `python3 common.py pico pico.txt pico-c.json` or `python3 common.py nano nano.json nano-c.json`: one common
   form in part units (2.54 mm pitches, x along the pin rows, y down, the first pin of the bottom row at 0, 0).
3. Pico 2: `pico2.py` does it all from Raspberry Pi's 3D model
   (https://pip.raspberrypi.com/categories/1005-raspberry-pi-pico-2, "Pico 2 - 3D STEP", MIT licence); see its header.
4. `python3 emit.py pico-c.json PICO_PCB "<header comment>" > ../../src/lib/parts/pcb-pico.ts` (likewise the Nano).

The Pico 2's copper is in `pcb-pico2-copper.ts`: Raspberry Pi publishes no layout, but the Pico 2 C of project piCo
(https://github.com/sabogalc/project-piCo, WTFPL) was routed over photos of the board. The TinyFPGA BX's
(`pcb-tinyfpga.ts`) comes from its own design files (https://github.com/tinyfpga/TinyFPGA-BX, CERN OHL v1.2). Both are
KiCad boards read by `kicad.py` (needs shapely):
`python3 kicad.py "Pico 2 C.kicad_pcb" 174.58 95.61 180 PICO2_COPPER "<header>" -0.539,-7.634,19.539,0.634` and
`python3 kicad.py TinyFPGA-BX.kicad_pcb 143.516 97.799 270 TINYFPGA_COPPER "<header>"`.

The NUCLEO-G0B1RE (`pcb-nucleo.ts`) has a format of its own: pads, silkscreen and outline. ST's user manual UM2324 has them as vector drawings (Figure 3; hole positions from the
mechanical drawing, Figure 5): `pdftocairo -svg -f 12 -l 12 um2324.pdf p12.svg`, then `python3 nucleo.py p12.svg >
../../src/lib/parts/pcb-nucleo.ts` (needs shapely). The parts on the board are placed by hand on its pads in `nucleo.ts`;
which ones are fitted follows the photo on the manual's first page.

Its tracks (`pcb-nucleo-tracks.ts`) are not ST's: the connections are those of the schematic (MB1360-G0B1RE-C02), the
ways are found by the autorouter `src/lib/parts/route.ts`, run by `nucleo-tracks.ts` (see its header). The same router
draws the small modules' tracks while the app runs (`src/lib/parts/copper.ts`), as nobody publishes their layouts.
