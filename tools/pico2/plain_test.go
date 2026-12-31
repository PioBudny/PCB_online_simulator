// RunPlain against the interpreter it stands in for (Step), one random instruction at a time: registers, flags, IT
// state and memory. To run it: put plain.go and this file into rp2350sim's internal/m33, then
// `go test -run Plain ./internal/m33`.
package m33

import (
	"encoding/binary"
	"math/rand"
	"testing"
	"unsafe"
)

type flatBus struct{ flash, ram []byte }

func (b *flatBus) at(a uint32, n uint32) []byte {
	if o := a - flashBase; o < uint32(len(b.flash))-n {
		return b.flash[o:]
	}
	if o := a - ramBase; o < uint32(len(b.ram))-n {
		return b.ram[o:]
	}
	return make([]byte, 4)
}
func (b *flatBus) Read8(a uint32) uint8   { return b.at(a, 1)[0] }
func (b *flatBus) Read16(a uint32) uint16 { return binary.LittleEndian.Uint16(b.at(a, 2)) }
func (b *flatBus) Read32(a uint32) uint32 { return binary.LittleEndian.Uint32(b.at(a, 4)) }
func (b *flatBus) Write8(a uint32, v uint8) {
	if a >= ramBase {
		b.at(a, 1)[0] = v
	}
}
func (b *flatBus) Write16(a uint32, v uint16) {
	if a >= ramBase {
		binary.LittleEndian.PutUint16(b.at(a, 2), v)
	}
}
func (b *flatBus) Write32(a uint32, v uint32) {
	if a >= ramBase {
		binary.LittleEndian.PutUint32(b.at(a, 4), v)
	}
}

func TestPlain(t *testing.T) {
	r := rand.New(rand.NewSource(1))
	value := func() uint32 {
		k := r.Uint32()
		return []uint32{ramBase + 0x400 + k&0x7FC, flashBase + 0x400 + k&0x7FF, k & 63, 0x7FFFFFFF + k&3, -(k & 3), k}[r.Intn(6)]
	}
	flash, first := make([]byte, 4096), make([]byte, 4096)
	r.Read(flash)
	r.Read(first)
	bad := 0
	for k := 0; k < 500_000 && bad < 10; k++ {
		hw, hw2 := uint16(r.Uint32()), uint16(r.Uint32())
		if k&1 != 0 {
			hw |= 0xE800
		}
		if hw&0xEC00 == 0xEC00 && hw&0xFE00 != 0xEE00 && hw < 0xF000 || hw&0xFE00 == 0xEE00 {
			continue // (coprocessors: always the interpreter's)
		}
		if (hw&0xFFF0 == 0xF3B0 || hw == 0xF3AF || hw == 0xF3EF) && hw2&0x9000 == 0x9000 {
			continue // (a far BL that Step takes for a barrier or MRS)
		}
		if hw&0xFF00 == 0xFB00 && (hw&15 == 15 || hw2&15 == 15) || hw&0xFE80 == 0xF800 && hw2&15 == 15 || hw&0xFFF0 == 0xE8D0 && hw2&15 == 15 {
			continue // (PC as a number to count with: undefined, compilers never write it)
		}
		var start [16]uint32
		for i := range start {
			start[i] = value()
		}
		start[13] = ramBase + 0x800 + r.Uint32()&0x3FC
		start[15] = flashBase + 0x200
		binary.LittleEndian.PutUint16(flash[0x200:], hw)
		binary.LittleEndian.PutUint16(flash[0x202:], hw2)
		flags, it := r.Uint32()&0xF0000000, uint8(0)
		if r.Intn(4) == 0 && hw>>8 != 0xBF { // (no IT inside IT)
			it = uint8(r.Intn(14))<<4 | 8
		}
		lim := uint32(0)
		if r.Intn(4) == 0 {
			lim = start[13] - 16
		}
		run := func(plain bool) (*CPU, []byte) {
			bus := &flatBus{flash, append([]byte(nil), first...)}
			c := &CPU{Bus: bus, R: start, MSP: start[13], APSR: flags, itstate: it, MSPLIM: lim, stackLimitSet: lim != 0}
			if plain {
				m := &Memory{unsafe.Pointer(&flash[0]), unsafe.Pointer(&bus.ram[0]), 4096, 4096, func(_, _ uint32) bool { return false }}
				var cycles uint64
				stop := false
				c.RunPlain(m, &cycles, 1, &stop)
			} else {
				c.Step()
			}
			return c, bus.ram
		}
		a, ramA := run(true)
		b, ramB := run(false)
		if a.R != b.R || a.APSR != b.APSR || a.itstate != b.itstate || a.Halted != b.Halted || a.MSP != b.MSP || string(ramA) != string(ramB) {
			bad++
			t.Errorf("%04x %04x it %02x flags %08x\n%08x\n%08x %08x %v\n%08x %08x %v", hw, hw2, it, flags, start, a.R, a.APSR, a.Halted, b.R, b.APSR, b.Halted)
		}
	}
}
