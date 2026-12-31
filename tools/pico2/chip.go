// What the breadboard simulator needs from the chip and rp2350sim keeps to itself. Copied by build.sh into
// rp2350sim's internal/rp2350.
package rp2350

import (
	"unsafe"

	"github.com/akhenakh/rp2350sim/internal/m33"
)

// AddIOQSPI adds the status register of the flash chip-select pin, which MicroPython waits on after it changes the
// flash clock: the pin is high whenever the program runs (OUTTOPAD, bit 9; INFROMPAD, bit 17).
func (c *Chip) AddIOQSPI() {
	b := newRegBlock(0x40030000, 0x1000)
	b.readFn = func(_ *Chip, off uint32) (uint32, bool) {
		if off == 0x18 {
			return 1<<9 | 1<<17, true
		}
		return 0, false
	}
	c.addRegBlock(b)
}

// Drive is what a pin does to the circuit: 0 input, 1 input with pull-up, 2 input with pull-down, 3 low, 4 high.
func (p *PinState) Drive(pin int) byte {
	switch {
	case p.outputEnabled(pin):
		if p.Level(pin) {
			return 4
		}
		return 3
	case p.isolated(pin):
		return 0
	case p.PullUp[pin] && !p.PullDown[pin]:
		return 1
	case p.PullDown[pin] && !p.PullUp[pin]:
		return 2
	}
	return 0
}

// runAwake runs core 0 while nothing else in the chip needs attention, up to n cycles, and returns how many it ran
// (0: something does, take single steps). Chip.Step looks at every peripheral on every cycle, which costs several
// times more than the instruction itself; here they are looked at once per stretch. A stretch ends where the next
// timer, PWM or SysTick event is due, when the program touches a peripheral or when the core goes to sleep.
func (c *Chip) runAwake(n uint64) uint64 {
	cpu := c.CPU0
	if coreIdle(cpu) || !coreIdle(c.CPU1) || c.Halted || c.Paused || c.Debug != nil || c.fused != nil || c.pstateSleep {
		return 0
	}
	if c.dma != nil && c.dma.busy() {
		return 0
	}
	for _, p := range c.pio {
		if p != nil && p.active|p.clocking|p.forced != 0 {
			return 0
		}
	}
	end, ok := c.burstBound(n)
	if !ok {
		return 0
	}
	from := c.Cycles
	c.touched = false
	// The last cycle is an ordinary step: events are handled before its instruction. An instruction takes two cycles,
	// about what loads, branches and the flash make of it on the real chip (rp2350sim counts one).
	for c.Cycles+2 < end && !c.touched {
		if c.memory == nil && c.partSize == 0 && !c.mpuAny {
			c.memory = &m33.Memory{Flash: unsafe.Pointer(&c.Flash[0]), RAM: unsafe.Pointer(&c.SRAM[0]), FlashSize: c.flashCS0Size(), RAMSize: SRAMSize, Code: c.sramCodeTouched}
		}
		if c.memory != nil && c.booted {
			c.core, c.writeCore, c.inCPU = 0, 0, true
			cpu.RunPlain(c.memory, &c.Cycles, end-2, &c.touched)
			c.writeCore, c.inCPU = -1, false
			if cpu.Sleeping || cpu.Parked || cpu.Halted || c.touched || c.Cycles+2 >= end {
				break
			}
		}
		c.Cycles += 2
		c.stepCore(cpu)
		if cpu.Sleeping || cpu.Parked || cpu.Halted || c.trapHit != nil {
			break
		}
	}
	if cpu.Halted {
		c.Halted = true
	}
	c.usbPoll = 7
	if c.Cycles == from {
		return 0
	}
	return c.Cycles - from
}

// runAsleep lets time pass while the program waits (time.sleep), up to n cycles: straight to the next event of a
// timer, SysTick, PWM slice or USB frame instead of one microsecond at a time.
func (c *Chip) runAsleep(n uint64) uint64 {
	if !coreIdle(c.CPU0) || !coreIdle(c.CPU1) || c.fused != nil || c.pstateSleep || c.pendingReset || c.nextPIOWake() != ^uint64(0) || !c.canIdleSkip() {
		return 0
	}
	if c.usb != nil {
		// Hand over what the program printed before it went to sleep.
		c.usb.pollTick = 64
		c.usb.tick(c)
		if !coreIdle(c.CPU0) {
			return 0
		}
	}
	skip := min(n, 1000*cyclesPerMicrosecond, c.ppb[0].cyclesUntilSysTick(c.Cycles), c.ppb[1].cyclesUntilSysTick(c.Cycles))
	if next := c.nextEventCycle(); next <= c.Cycles {
		return 0
	} else {
		skip = min(skip, next-c.Cycles)
	}
	if c.pwm != nil && c.pwm.busy() {
		skip = min(skip, c.pwm.nextPulseIn())
	}
	for i := range c.tmr {
		t := &c.tmr[i]
		if t.armed == 0 || t.paused() {
			continue
		}
		t.tick(c.Cycles)
		for a := range t.alarm {
			if t.armed&(1<<uint(a)) != 0 {
				us := uint64(t.alarm[a] - uint32(t.count))
				skip = min(skip, (c.Cycles/cyclesPerMicrosecond+us)*cyclesPerMicrosecond-c.Cycles)
			}
		}
	}
	if !coreIdle(c.CPU0) || skip < 2 {
		return 0
	}
	c.Cycles += skip
	// The microseconds in between bring nothing.
	if us := c.Cycles / cyclesPerMicrosecond; us > c.lastMicros+1 {
		c.lastMicros = us - 1
		c.nextMicros = us * cyclesPerMicrosecond
	}
	c.usbPoll = 7
	c.tickPeripherals()
	return skip
}

// fold makes one step of the counter pulses of a PWM slice up to its next event (an output edge or the end of the
// period): counting them one by one would take longer than the program. The slice keeps what unfold needs.
func (p *pwmBlock) fold(slice int) {
	s := &p.slices[slice]
	csr := p.block.regs[slice*pwmStride/4]
	if csr&pwmCSRCorrect != 0 || (csr>>4)&3 != 0 || s.phaseRetard || s.ctr >= s.top {
		return
	}
	k := s.top - s.ctr
	for _, cc := range [2]uint16{uint16(s.cc), uint16(s.cc >> 16)} {
		if s.ctr < cc {
			k = min(k, cc-1-s.ctr)
		}
	}
	if k == 0 {
		return
	}
	s.folded, s.foldPulse, s.foldPhase = k, s.nextPulse, s.fracPhase
	div := p.block.regs[slice*pwmStride/4+1]
	whole := uint64(div >> 4)
	if whole == 0 {
		whole = 256
	}
	sum := uint64(s.fracPhase) + uint64(k)*uint64(div&0xF)
	s.nextPulse += uint64(k)*whole + sum/16
	s.fracPhase = uint8(sum & 0xF)
	s.ctr += k
	p.block.regs[slice*pwmStride/4+2] = uint32(s.ctr)
}

// unfold puts the slices back where they are now, before a register is read or written.
func (p *pwmBlock) unfold() {
	for slice := range p.slices {
		s := &p.slices[slice]
		if s.folded == 0 {
			continue
		}
		s.ctr -= s.folded
		s.nextPulse, s.fracPhase, s.folded = s.foldPulse, s.foldPhase, 0
		div := p.block.regs[slice*pwmStride/4+1]
		for p.chip.Cycles >= s.nextPulse {
			s.ctr++
			s.nextPulse += uint64(pwmDividerPeriod(div, &s.fracPhase))
		}
		p.block.regs[slice*pwmStride/4+2] = uint32(s.ctr)
	}
}
