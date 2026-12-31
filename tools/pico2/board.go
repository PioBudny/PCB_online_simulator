// The Pico 2 for the breadboard simulator: rp2350sim's chip behind a few functions that JavaScript calls (built to
// WebAssembly by build.sh; the other side is src/lib/rp2350.ts). One module instance is one board.
package main

import (
	"unsafe"

	"github.com/akhenakh/rp2350sim/internal/rp2350"
)

const (
	pins      = 30
	maxEvents = 4096
	bufSize   = 1 << 16
)

var (
	chip *rp2350.Chip
	// Shared with JavaScript: flash pages and serial input come in, serial output, pin states and pin changes go out.
	buf    [bufSize]byte
	drive  [pins]byte
	events [maxEvents * 2]uint32 // pin | state<<8, cycles since the step began
	count  uint32
	start  uint64
	serial []byte
	input  []byte
	// Pins with I2C modules on them, a bit each.
	watched uint32
	// When to call due (cycles since power-on, 0: never), and the time that pin changes made in it have.
	alarmAt uint64
	stamp   uint64
)

// The page's side of the I2C buses (src/lib/rp2350.ts). wire is called when the program changes what a watched pin
// does, and calls level back with the levels the lines then have; the others are the chip's own controllers.
//
//go:wasmimport env wire
func wire(pin, drive uint32)

//go:wasmimport env i2cStart
func i2cStart(bus, address uint32) uint32

//go:wasmimport env i2cWrite
func i2cWrite(bus, b uint32) uint32

//go:wasmimport env i2cRead
func i2cRead(bus uint32) uint32

//go:wasmimport env i2cStop
func i2cStop(bus uint32)

// due tells the page that the time it asked for has come.
//
//go:wasmimport env due
func due()

// The serial controllers: a frame to send (with the registers SSPCR0 and SSPCR1 and half a clock period in ticks of CLK_PERI), a
// byte to send, a pin given to one of them. The page answers with spiDone, uartDone and serialOut.
//
//go:wasmimport env spiStart
func spiStart(id, frame, cr0, cr1, half uint32)

//go:wasmimport env uartStart
func uartStart(id, b uint32)

//go:wasmimport env route
func route(pin uint32)

// bridge stands for every module on one controller's bus: the page knows which addresses answer.
type bridge struct {
	bus     uint32
	address uint8
}

func (d *bridge) SetAddress(a uint8)    { d.address = a }
func (d *bridge) AckAddress() bool      { return i2cStart(d.bus, uint32(d.address)) != 0 }
func (d *bridge) BeginTransaction()     {}
func (d *bridge) EndTransaction()       { i2cStop(d.bus) }
func (d *bridge) Write(b byte)          { i2cWrite(d.bus, uint32(b)) }
func (d *bridge) WriteAck(b byte) bool  { return i2cWrite(d.bus, uint32(b)) != 0 }
func (d *bridge) Read() byte            { return byte(i2cRead(d.bus)) }
func (d *bridge) ReadAck() (byte, bool) { return byte(i2cRead(d.bus)), true }

func changed(pin int, _ bool) {
	if pin >= pins {
		return
	}
	d := chip.Pins.Drive(pin)
	if d == drive[pin] {
		return
	}
	drive[pin] = d
	if watched&(1<<uint(pin)) != 0 {
		wire(uint32(pin), uint32(d))
	}
	if count < maxEvents {
		events[2*count] = uint32(pin) | uint32(d)<<8
		at := chip.Cycles
		if stamp > start {
			at = stamp
		}
		events[2*count+1] = uint32(at - start)
		count++
	}
}

//go:wasmexport create
func create() {
	chip = rp2350.New()
	chip.AddIOQSPI()
	chip.SetUSBCDC(func(b []byte) { serial = append(serial, b...) })
	chip.Pins.OnChange = changed
	chip.Pins.OnOE = func(pin int) { changed(pin, false) }
	chip.SPIStart = func(id int, frame, cr0, cr1, half uint32) { spiStart(uint32(id), frame, cr0, cr1, half) }
	chip.UARTStart = func(id int, b byte) { uartStart(uint32(id), uint32(b)) }
	chip.OnRoute = func(pin int) { route(uint32(pin)) }
	for bus := range 2 {
		d := &bridge{bus: uint32(bus)}
		for a := range 128 {
			chip.AttachI2C(bus, uint8(a), d)
		}
	}
	// The temperature sensor at 27 °C.
	chip.SetADC(4, 876)
}

//go:wasmexport buffer
func buffer() uint32 { return uint32(uintptr(unsafe.Pointer(&buf[0]))) }

//go:wasmexport drives
func drives() uint32 { return uint32(uintptr(unsafe.Pointer(&drive[0]))) }

//go:wasmexport pinEvents
func pinEvents() uint32 { return uint32(uintptr(unsafe.Pointer(&events[0]))) }

// flash copies n bytes of the buffer to an offset in flash.
//
//go:wasmexport flash
func flash(at, n uint32) { copy(chip.Flash[at:], buf[:n]) }

//go:wasmexport boot
func boot() { chip.Boot() }

func main() {}

// step runs the chip for a number of clock cycles (150 MHz) and returns how many pin changes there were.
//
//go:wasmexport step
func step(cycles uint32) uint32 {
	count = 0
	start = chip.Cycles
	left := uint64(cycles)
	for left > 0 {
		n := left
		if len(input) > 0 {
			// A packet of serial input each time the firmware is ready for one. Always a short packet (under 64
			// bytes): the firmware waits for more after a full one, which the emulated USB does not carry over.
			if chip.USBCDCReady() {
				k := min(63, len(input))
				chip.SendUSBCDC(input[:k])
				input = input[k:]
			}
			n = min(n, 3000)
		}
		if alarmAt != 0 {
			if chip.Cycles >= alarmAt {
				alarmAt = 0
				due()
				stamp = 0
				continue
			}
			n = min(n, alarmAt-chip.Cycles)
		}
		done := chip.Run(n)
		if done == 0 && alarmAt == 0 {
			break
		}
		left -= min(done, left)
	}
	for p := range drive {
		changed(p, false)
	}
	return count
}

// send queues n bytes of the buffer as serial input.
//
//go:wasmexport send
func send(n uint32) { input = append(input, buf[:n]...) }

// receive moves serial output to the buffer and returns its length.
//
//go:wasmexport receive
func receive() uint32 {
	n := copy(buf[:], serial)
	serial = serial[:copy(serial, serial[n:])]
	return uint32(n)
}

//go:wasmexport level
func level(pin, high uint32) { chip.Pins.SetExternal(int(pin), high != 0) }

//go:wasmexport analog
func analog(channel, counts uint32) { chip.SetADC(int(channel), uint16(counts)) }

// watch sets the pins (a bit each) whose changes the page hears of at once.
//
//go:wasmexport watch
func watch(mask uint32) { watched = mask }

// clock is the time since power-on in cycles.
//
//go:wasmexport clock
func clock() float64 { return float64(chip.Cycles) }

// alarm asks for a call of due at a time (0: none).
//
//go:wasmexport alarm
func alarm(at float64) {
	alarmAt = uint64(at)
	chip.Yield = true
}

// serialOut puts a level on a pin of a serial controller; at is the time (0: now).
//
//go:wasmexport serialOut
func serialOut(pin, high uint32, at float64) {
	stamp = uint64(at)
	chip.Pins.SerialOut(int(pin), high != 0)
	stamp = 0
}

// periph is the clock of the serial controllers (CLK_PERI) in Hz, from its source and divider.
//
//go:wasmexport periph
func periph() uint32 {
	ctrl, _ := chip.PeekRegister(0x40010048)
	div, _ := chip.PeekRegister(0x4001004c)
	hz := uint32(150_000_000)
	switch ctrl >> 5 & 7 {
	case 2:
		hz = 48_000_000
	case 4:
		hz = 12_000_000
	}
	return hz / max(1, div>>16&3)
}

//go:wasmexport read
func read(pin uint32) uint32 {
	if chip.Pins.PadInput(int(pin)) {
		return 1
	}
	return 0
}

//go:wasmexport spiDone
func spiDone(id, frame uint32) { chip.SPIDone(int(id), frame) }

//go:wasmexport uartDone
func uartDone(id uint32) { chip.UARTDone(int(id)) }

//go:wasmexport uartGot
func uartGot(id, b uint32) { chip.SendUART(int(id), []byte{byte(b)}) }

// uartSetup is one of a UART's registers: line control, divider (whole, part), control.
//
//go:wasmexport uartSetup
func uartSetup(id, k uint32) uint32 { return chip.UARTSetup(int(id))[k] }

// function is the peripheral a pin is given to (FUNCSEL; 3 = I2C).
//
//go:wasmexport function
func function(pin uint32) uint32 { return uint32(chip.Pins.Func[pin]) }
