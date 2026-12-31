`micropython-rpi-pico-v1.29.0.uf2`: MicroPython v1.29.0 for the Raspberry Pi Pico (RP2040), the official build from
https://micropython.org/download/RPI_PICO/ (file `RPI_PICO-20260824-v1.29.0.uf2`). 
`micropython-rpi-pico2-v1.29.0.uf2`: MicroPython v1.29.0 for the Raspberry Pi Pico 2 (RP2350, Arm cores), the official
build from https://micropython.org/download/RPI_PICO2/.
`micropython-nucleo-g0b1re-v1.29.0.hex`: MicroPython v1.29.0 for the ST NUCLEO-G0B1RE (STM32G0B1RE), the official build
from https://micropython.org/download/NUCLEO_G0B1RE/ (file `NUCLEO_G0B1RE-20260824-v1.29.0.hex`).

`rp2350.wasm`: the emulator of the Pico 2's chip (RP2350), built by `tools/pico2/build.sh` from rp2350sim
(https://github.com/akhenakh/rp2350sim, commit 1587281), changed by the files in `tools/pico2`. rp2350sim is under the
Apache License 2.0 (`rp2350-LICENSE.txt`). The file also holds parts of the Go library and of TinyGo's runtime, both
under the BSD 3-clause licence (`rp2350-BSD.txt`).

MicroPython is released under the
MIT licence, Copyright (c) 2013-2026 Damien P. George and contributors (https://github.com/micropython/micropython).
