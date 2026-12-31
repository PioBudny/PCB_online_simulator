// The fast path of the Pico 2's processor. Copied by build.sh into rp2350sim's internal/m33. CPU.Step looks each
// instruction up through the caches and checks of the whole chip, which a program that never sleeps repeats 75 million
// times a second. RunPlain reads instructions straight from flash and RAM, does the common ones that touch only
// registers and memory here, and hands all the others to the interpreter of rp2350sim, which it follows bit by bit.
package m33

import "unsafe"

// Memory is what a program can read (RAM: also write) with no side effects. Code tells whether a store at this offset
// of RAM hits instructions that were run from there.
type Memory struct {
	Flash, RAM         unsafe.Pointer
	FlashSize, RAMSize uint32
	Code               func(off, size uint32) bool
}

const (
	flashBase = 0x10000000
	ramBase   = 0x20000000
)

func at8(p unsafe.Pointer, off uint32) *uint8   { return (*uint8)(unsafe.Add(p, off)) }
func at16(p unsafe.Pointer, off uint32) *uint16 { return (*uint16)(unsafe.Add(p, off)) }
func at32(p unsafe.Pointer, off uint32) *uint32 { return (*uint32)(unsafe.Add(p, off)) }

// Kinds of memory access that an instruction asks for: its size in bytes, and what else.
const (
	accSize  = 7
	accStore = 8
	accSign  = 16
)

// regAccess: the 16-bit loads and stores with two registers.
var regAccess = [8]uint32{4 | accStore, 2 | accStore, 1 | accStore, 1 | accSign, 4, 2, 1, 2 | accSign}

// limit is the lowest address the stack pointer may get (0: no limit).
func (c *CPU) limit() uint32 {
	if c.IPSR == 0 && c.CONTROL&2 != 0 {
		return c.PSPLIM
	}
	return c.MSPLIM
}

// RunPlain runs instructions, two cycles each, while *cycles is below end and *stop is false, until the core sleeps or
// has an interrupt to take, or its next instruction is in neither flash nor RAM.
func (c *CPU) RunPlain(m *Memory, cycles *uint64, end uint64, stop *bool) {
	if c.MPUActive || c.faults != nil || c.TracePC != nil || c.IRQPending {
		return
	}
	flash, ram, flashSize, ramSize := m.Flash, m.RAM, m.FlashSize, m.RAMSize
	pc, it := c.R[15], c.itstate
	// N is the sign of n, Z is z == 0.
	n, z := c.APSR&flagN, ^c.APSR&flagZ
	cy, v := c.APSR&flagC != 0, c.APSR&flagV != 0
	limit := c.limit()
	done := uint64(0)

	for *cycles < end && !*stop {
		code, off := flash, pc-flashBase
		if off >= flashSize-2 {
			code, off = ram, pc-ramBase
			if off >= ramSize-2 {
				break
			}
		}
		hw := *at16(code, off)
		wide := hw >= 0xE800
		var hw2 uint16
		next := pc + 2
		if wide {
			hw2 = *at16(code, off+2)
			next = pc + 4
		}
		*cycles += 2
		done++

		flags := true
		itNow := it
		if it != 0 {
			yes := plainCond(it>>4, n, z, cy, v)
			if it&7 == 0 {
				it = 0
			} else {
				it = it&0xE0 | it<<1&0x1F
			}
			if !yes {
				pc = next
				continue
			}
			flags = false
		}

		// What the instruction leaves to the end of the loop: a result for the flags, a memory access, or all of it.
		slow := false
		acc, addr, rt := uint32(0), uint32(0), uint32(hw)&7

		if !wide {
			switch hw >> 11 {
			case 0x00: // LSL (immediate)
				by, x := uint32(hw>>6)&31, c.R[hw>>3&7]
				r := x << by
				if flags {
					if by != 0 {
						cy = x>>(32-by)&1 != 0
					}
					n, z = r, r
				}
				c.R[rt] = r
			case 0x01, 0x02: // LSR, ASR (immediate)
				by, x := uint32(hw>>6)&31, c.R[hw>>3&7]
				if by == 0 {
					by = 32
				}
				r := uint32(uint64(x) >> by)
				if hw>>11 == 2 {
					r = uint32(int64(int32(x)) >> by)
				}
				if flags {
					cy = x>>(by-1)&1 != 0
					n, z = r, r
				}
				c.R[rt] = r
			case 0x03: // ADD, SUB (register, 3 bits)
				x, y := c.R[hw>>3&7], uint32(hw>>6)&7
				if hw&0x400 == 0 {
					y = c.R[y]
				}
				var r uint32
				if hw&0x200 != 0 {
					r = x - y
					if flags {
						cy, v = x >= y, int32((x^y)&(x^r)) < 0
					}
				} else {
					r = x + y
					if flags {
						cy, v = r < x, int32((x^r)&(y^r)) < 0
					}
				}
				if flags {
					n, z = r, r
				}
				c.R[rt] = r
			case 0x04: // MOV (8 bits)
				r := uint32(hw & 255)
				if flags {
					n, z = r, r
				}
				c.R[hw>>8&7] = r
			case 0x05: // CMP (8 bits)
				x, y := c.R[hw>>8&7], uint32(hw&255)
				r := x - y
				cy, v = x >= y, int32((x^y)&(x^r)) < 0
				n, z = r, r
			case 0x06: // ADD (8 bits)
				x, y := c.R[hw>>8&7], uint32(hw&255)
				r := x + y
				if flags {
					cy, v = r < x, int32((x^r)&(y^r)) < 0
					n, z = r, r
				}
				c.R[hw>>8&7] = r
			case 0x07: // SUB (8 bits)
				x, y := c.R[hw>>8&7], uint32(hw&255)
				r := x - y
				if flags {
					cy, v = x >= y, int32((x^y)&(x^r)) < 0
					n, z = r, r
				}
				c.R[hw>>8&7] = r
			case 0x08:
				if hw&0x400 != 0 { // ADD, CMP, MOV with any register; BX, BLX
					from, to := uint32(hw>>3)&15, uint32(hw>>4)&8|uint32(hw)&7
					y := c.R[from]
					if from == 15 {
						y = pc + 4
					}
					switch hw >> 8 & 3 {
					case 0:
						if to == 13 || to == 15 {
							slow = true
						} else {
							c.R[to] += y
						}
					case 1:
						if to == 15 {
							slow = true
							break
						}
						x := c.R[to]
						r := x - y
						cy, v = x >= y, int32((x^y)&(x^r)) < 0
						n, z = r, r
					case 2:
						if to == 13 {
							slow = true
						} else if to != 15 {
							c.R[to] = y
						} else if y >= 0xFF000000 {
							slow = true
						} else {
							next = y &^ 1
						}
					case 3:
						if y >= 0xFF000000 { // (the end of an interrupt)
							slow = true
							break
						}
						if hw&0x80 != 0 {
							c.R[14] = next | 1
						}
						next = y &^ 1
					}
					break
				}
				x, y := c.R[rt], c.R[hw>>3&7]
				var r uint32
				switch hw >> 6 & 15 {
				case 0:
					r = x & y
				case 1:
					r = x ^ y
				case 8: // TST
					n, z = x&y, x&y
					goto next
				case 9: // RSB
					r = -y
					if flags {
						cy, v = y == 0, y == 1<<31
					}
				case 10: // CMP
					r = x - y
					cy, v = x >= y, int32((x^y)&(x^r)) < 0
					n, z = r, r
					goto next
				case 12:
					r = x | y
				case 13:
					r = x * y
				case 14:
					r = x &^ y
				case 15:
					r = ^y
				default: // shifts by a register, ADC, SBC, CMN
					slow = true
				}
				if !slow {
					if flags {
						n, z = r, r
					}
					c.R[rt] = r
				}
			case 0x09: // LDR (literal)
				acc, addr, rt = 4, (pc+4)&^3+uint32(hw&255)<<2, uint32(hw>>8)&7
			case 0x0A, 0x0B: // load, store (register)
				addr = c.R[hw>>3&7] + c.R[hw>>6&7]
				acc = regAccess[hw>>9&7]
			case 0x0C:
				acc, addr = 4|accStore, c.R[hw>>3&7]+uint32(hw>>4)&0x7C
			case 0x0D:
				acc, addr = 4, c.R[hw>>3&7]+uint32(hw>>4)&0x7C
			case 0x0E:
				acc, addr = 1|accStore, c.R[hw>>3&7]+uint32(hw>>6)&31
			case 0x0F:
				acc, addr = 1, c.R[hw>>3&7]+uint32(hw>>6)&31
			case 0x10:
				acc, addr = 2|accStore, c.R[hw>>3&7]+uint32(hw>>5)&0x3E
			case 0x11:
				acc, addr = 2, c.R[hw>>3&7]+uint32(hw>>5)&0x3E
			case 0x12:
				acc, addr, rt = 4|accStore, c.R[13]+uint32(hw&255)<<2, uint32(hw>>8)&7
			case 0x13:
				acc, addr, rt = 4, c.R[13]+uint32(hw&255)<<2, uint32(hw>>8)&7
			case 0x14:
				c.R[hw>>8&7] = (pc+4)&^3 + uint32(hw&255)<<2
			case 0x15:
				c.R[hw>>8&7] = c.R[13] + uint32(hw&255)<<2
			case 0x16, 0x17:
				switch hw >> 8 & 15 {
				case 0x0: // ADD, SUB SP
					imm := uint32(hw&0x7F) << 2
					if hw&0x80 == 0 {
						c.R[13] += imm
					} else if c.R[13]-imm < limit {
						slow = true
					} else {
						c.R[13] -= imm
					}
				case 0x1, 0x3, 0x9, 0xB: // CBZ, CBNZ
					if (c.R[rt] != 0) == (hw&0x800 != 0) {
						next = pc + 4 + (uint32(hw>>9&1)<<6 | uint32(hw>>3&31)<<1)
					}
				case 0x2: // SXTH, SXTB, UXTH, UXTB
					x := c.R[hw>>3&7]
					switch hw >> 6 & 3 {
					case 0:
						x = uint32(int32(int16(x)))
					case 1:
						x = uint32(int32(int8(x)))
					case 2:
						x &= 0xFFFF
					case 3:
						x &= 0xFF
					}
					c.R[rt] = x
				case 0x4, 0x5: // PUSH
					list := uint32(hw&0xFF) | uint32(hw&0x100)<<6
					slow = !c.plainPush(m, list, limit)
				case 0xC, 0xD: // POP
					to, ok := c.plainPop(m, uint32(hw&0xFF)|uint32(hw&0x100)<<7)
					if !ok {
						slow = true
					} else if hw&0x100 != 0 {
						next = to
					}
				case 0xF: // IT
					if hw&15 != 0 && hw&0xF0 != 0xF0 {
						it = uint8(hw)
					} else {
						slow = true
					}
				default:
					slow = true
				}
			case 0x1A, 0x1B: // B (condition)
				cond := uint8(hw >> 8 & 15)
				if cond >= 14 {
					slow = true
				} else if plainCond(cond, n, z, cy, v) {
					next = pc + 4 + uint32(int32(int8(hw)))<<1
				}
			case 0x1C: // B
				next = pc + 4 + uint32(int32(int16(hw<<5))>>4)
			default: // STM, LDM
				slow = true
			}
		} else {
			switch {
			case hw&0xF800 == 0xF000 && hw2&0x9000 == 0x9000: // B.W, BL
				s := uint32(hw>>10) & 1
				i1, i2 := ^(uint32(hw2>>13)^s)&1, ^(uint32(hw2>>11)^s)&1
				to := s<<24 | i1<<23 | i2<<22 | uint32(hw&0x3FF)<<12 | uint32(hw2&0x7FF)<<1
				to = uint32(int32(to<<7) >> 7)
				if hw2&0x4000 != 0 {
					c.R[14] = next | 1
				}
				next += to
			case hw&0xF800 == 0xF000 && hw2&0xD000 == 0x8000 && hw&0x380 != 0x380: // B.W (condition)
				if plainCond(uint8(hw>>6&15), n, z, cy, v) {
					to := uint32(hw>>10&1)<<20 | uint32(hw2>>11&1)<<19 | uint32(hw2>>13&1)<<18 | uint32(hw&0x3F)<<12 | uint32(hw2&0x7FF)<<1
					next += uint32(int32(to<<11) >> 11)
				}
			case hw&0xFE00 == 0xF800: // load, store
				rn := uint32(hw) & 15
				rt = uint32(hw2 >> 12)
				acc = 1 << (hw >> 5 & 3) & accSize
				if hw&0x10 == 0 {
					acc |= accStore
				} else if hw&0x100 != 0 {
					acc |= accSign
				}
				if hw == 0xF85F && rt == 15 { // LDR PC (literal): a jump to anywhere
					off := (pc+4)&^3 - uint32(hw2&0xFFF) - flashBase
					if off >= flashSize-3 || *at32(flash, off) >= 0xFF000000 {
						slow = true
					} else {
						next = *at32(flash, off) &^ 1
					}
					acc = 0
					break
				}
				if acc&accSize == 0 || rt == 15 || rt == 13 || hw&0x110 == 0x100 || acc == 4|accSign || rn == 15 && acc&accStore != 0 {
					slow = true
					break
				}
				switch {
				case rn == 15:
					addr = (pc + 4) &^ 3
					if hw&0x80 != 0 {
						addr += uint32(hw2 & 0xFFF)
					} else {
						addr -= uint32(hw2 & 0xFFF)
					}
				case hw&0x80 != 0:
					addr = c.R[rn] + uint32(hw2&0xFFF)
				case hw2&0xFC0 == 0:
					addr = c.R[rn] + c.R[hw2&15]<<(hw2>>4&3)
				case hw2&0xF00 == 0xC00:
					addr = c.R[rn] - uint32(hw2&0xFF)
				case hw2&0x900 != 0x900 || rn == 13 || rn == rt || c.R[rn]-ramBase-256 >= ramSize-512:
					slow = true
				default: // with a change of the base register, before or after
					by := uint32(hw2 & 0xFF)
					if hw2&0x200 == 0 {
						by = -by
					}
					addr = c.R[rn]
					if hw2&0x400 != 0 {
						addr += by
					}
					if acc&accStore != 0 && (c.monitorValid || m.Code(addr-ramBase, 4)) {
						slow = true
					} else {
						c.R[rn] += by
					}
				}
			case hw&0xFE40 == 0xE840 && hw&0x100 != 0: // LDRD, STRD
				rn, rt2 := uint32(hw)&15, uint32(hw2>>8)&15
				rt = uint32(hw2 >> 12)
				by := uint32(hw2&0xFF) << 2
				if hw&0x80 == 0 {
					by = -by
				}
				off := c.R[rn] + by - ramBase
				if hw&0x20 != 0 || rn == 15 || rt >= 13 || rt2 >= 13 || off >= ramSize-7 || hw&0x10 == 0 && (c.monitorValid || m.Code(off, 8)) {
					slow = true
				} else if hw&0x10 != 0 {
					c.R[rt], c.R[rt2] = *at32(ram, off), *at32(ram, off+4)
				} else {
					*at32(ram, off), *at32(ram, off+4) = c.R[rt], c.R[rt2]
				}
			case hw&0xFFF0 == 0xE8D0 && hw2&0xFFE0 == 0xF000: // TBB, TBH (tables in flash)
				rn, by := uint32(hw)&15, c.R[hw2&15]
				base := c.R[rn]
				if rn == 15 {
					base = pc + 4
				}
				if hw2&0x10 != 0 {
					by <<= 1
				}
				if off := base + by - flashBase; off >= flashSize-1 {
					slow = true
				} else if hw2&0x10 != 0 {
					next += uint32(*at16(flash, off)) * 2
				} else {
					next += uint32(*at8(flash, off)) * 2
				}
			case hw&0xFFF0 == 0xF3C0 && hw2&0x8000 == 0: // UBFX
				rn, rd := uint32(hw)&15, uint32(hw2>>8)&15
				if rn >= 13 || rd >= 13 {
					slow = true
					break
				}
				low, size := uint32(hw2>>10&0x1C|hw2>>6&3), uint32(hw2&31)+1
				c.R[rd] = uint32(uint64(c.R[rn]>>low) & (1<<size - 1))
			case hw&0xFFF0 == 0xFB00 && hw2&0xE0 == 0: // MUL, MLA, MLS
				rn, rm, ra, rd := uint32(hw)&15, uint32(hw2)&15, uint32(hw2>>12), uint32(hw2>>8)&15
				r := c.R[rn] * c.R[rm]
				if hw2&0x10 != 0 {
					r = -r
				}
				if rd >= 13 || hw2&0xF010 == 0xF010 {
					slow = true
					break
				}
				if ra != 15 {
					r += c.R[ra]
				}
				c.R[rd] = r
			case hw&0xFFF0 == 0xFBB0 && hw2&0xF0F0 == 0xF0F0: // UDIV
				rd, y := uint32(hw2>>8)&15, c.R[hw2&15]
				if rd >= 13 || y == 0 {
					slow = true
					break
				}
				c.R[rd] = c.R[hw&15] / y
			case hw == 0xE92D && hw2&0xA000 == 0:
				slow = !c.plainPush(m, uint32(hw2), limit)
			case hw == 0xE8BD && hw2&0x2000 == 0:
				to, ok := c.plainPop(m, uint32(hw2))
				if !ok {
					slow = true
				} else if hw2&0x8000 != 0 {
					next = to
				}
			case hw&0xFB70 == 0xF240 && hw2&0x8000 == 0: // MOVW, MOVT
				rd := hw2 >> 8 & 15
				if rd >= 13 {
					slow = true
					break
				}
				imm := uint32(hw&15)<<12 | uint32(hw>>10&1)<<11 | uint32(hw2>>12&7)<<8 | uint32(hw2&0xFF)
				if hw&0x80 != 0 {
					c.R[rd] = c.R[rd]&0xFFFF | imm<<16
				} else {
					c.R[rd] = imm
				}
			case hw&0xFA00 == 0xF000 && hw2&0x8000 == 0 || hw&0xFE00 == 0xEA00: // data processing
				rn, rd := uint32(hw)&15, uint32(hw2>>8)&15
				if rn == 13 || rd == 13 || hw&0xFE00 == 0xEA00 && (hw2&15 == 13 || hw2&15 == 15) {
					slow = true
					break
				}
				var y uint32
				carry := cy
				if hw&0xFE00 == 0xEA00 { // a register, shifted
					x, by := c.R[hw2&15], uint32(hw2>>10&0x1C|hw2>>6&3)
					switch {
					case by == 0 && hw2&0x30 == 0:
						y = x
					case hw2&0x30 == 0:
						y, carry = x<<by, x>>(32-by)&1 != 0
					case by == 0 || hw2&0x30 == 0x30:
						slow = true
					case hw2&0x30 == 0x10:
						y, carry = x>>by, x>>(by-1)&1 != 0
					default:
						y, carry = uint32(int32(x)>>by), x>>(by-1)&1 != 0
					}
				} else { // eight bits, repeated or shifted
					imm, k := uint32(hw2&0xFF), uint32(hw>>10&1)<<4|uint32(hw2>>11&14)|uint32(hw2>>7&1)
					switch {
					case k < 2:
						y = imm
					case k < 4:
						y = imm | imm<<16
					case k < 6:
						y = imm<<8 | imm<<24
					case k < 8:
						y = imm * 0x01010101
					default:
						y = (imm | 0x80) << (32 - k)
						carry = int32(y) < 0
					}
				}
				if slow {
					break
				}
				x, set := c.R[rn], hw&0x10 != 0
				var r uint32
				switch hw >> 5 & 15 {
				case 0: // AND, TST
					r = x & y
				case 1:
					r = x &^ y
				case 2: // ORR, MOV
					if rn == 15 {
						x = 0
					}
					r = x | y
				case 3: // ORN, MVN
					if rn == 15 {
						x = 0
					}
					r = x | ^y
				case 4: // EOR, TEQ
					r = x ^ y
				case 8: // ADD, CMN
					r = x + y
					if set {
						carry, v = r < x, int32((x^r)&(y^r)) < 0
					}
				case 13: // SUB, CMP
					r = x - y
					if set {
						carry, v = x >= y, int32((x^y)&(x^r)) < 0
					}
				case 14: // RSB
					r = y - x
					if set {
						carry, v = y >= x, int32((y^x)&(y^r)) < 0
					}
				default:
					slow = true
				}
				if op := hw >> 5 & 15; slow || rn == 15 && op != 2 && op != 3 || rd == 15 && (!set || op != 0 && op != 4 && op != 8 && op != 13) {
					slow = true
					break
				}
				if set {
					cy = carry
					n, z = r, r
				}
				if rd != 15 {
					c.R[rd] = r
				}
			default:
				slow = true
			}
		}

		if acc != 0 && !slow {
			if off := addr - ramBase; off < ramSize-3 {
				switch acc {
				case 4:
					c.R[rt&15] = *at32(ram, off)
				case 1:
					c.R[rt&15] = uint32(*at8(ram, off))
				case 2:
					c.R[rt&15] = uint32(*at16(ram, off))
				case 1 | accSign:
					c.R[rt&15] = uint32(int32(int8(*at8(ram, off))))
				case 2 | accSign:
					c.R[rt&15] = uint32(int32(int16(*at16(ram, off))))
				default:
					if c.monitorValid || m.Code(off, acc&accSize) {
						slow = true
						break
					}
					switch acc & accSize {
					case 4:
						*at32(ram, off) = c.R[rt&15]
					case 2:
						*at16(ram, off) = uint16(c.R[rt&15])
					default:
						*at8(ram, off) = uint8(c.R[rt&15])
					}
				}
			} else if off := addr - flashBase; off < flashSize-3 && acc&accStore == 0 {
				switch acc {
				case 4:
					c.R[rt&15] = *at32(flash, off)
				case 1:
					c.R[rt&15] = uint32(*at8(flash, off))
				case 2:
					c.R[rt&15] = uint32(*at16(flash, off))
				case 1 | accSign:
					c.R[rt&15] = uint32(int32(int8(*at8(flash, off))))
				default:
					c.R[rt&15] = uint32(int32(int16(*at16(flash, off))))
				}
			} else {
				slow = true
			}
		}

		if slow {
			// The interpreter's turn, as in Step.
			apsr := c.APSR &^ (flagN | flagZ | flagC | flagV)
			if int32(n) < 0 {
				apsr |= flagN
			}
			if z == 0 {
				apsr |= flagZ
			}
			if cy {
				apsr |= flagC
			}
			if v {
				apsr |= flagV
			}
			c.APSR = apsr
			c.R[15], c.curPC, c.itstate, c.exceptionBack = pc, pc, itNow, false
			c.syncSP()
			if wide {
				c.exec32(pc, hw, hw2)
			} else {
				c.R[15] = next
				c.itNoFlags = itNow != 0
				c.exec16(pc, hw)
				c.itNoFlags = false
			}
			c.syncSP()
			if itNow != 0 && !c.exceptionBack {
				c.advanceIT()
			}
			n, z = c.APSR&flagN, ^c.APSR&flagZ
			cy, v = c.APSR&flagC != 0, c.APSR&flagV != 0
			pc, it, limit = c.R[15], c.itstate, c.limit()
			if c.Sleeping || c.Parked || c.Halted || c.IRQPending || c.MPUActive {
				break
			}
			continue
		}
	next:
		pc = next
	}

	c.APSR &^= flagN | flagZ | flagC | flagV
	if int32(n) < 0 {
		c.APSR |= flagN
	}
	if z == 0 {
		c.APSR |= flagZ
	}
	if cy {
		c.APSR |= flagC
	}
	if v {
		c.APSR |= flagV
	}
	c.R[15], c.itstate = pc, it
	c.syncSP()
	c.Cycles += done
}

func plainCond(cond uint8, n, z uint32, cy, v bool) bool {
	yes := true
	switch cond >> 1 {
	case 0:
		yes = z == 0
	case 1:
		yes = cy
	case 2:
		yes = int32(n) < 0
	case 3:
		yes = v
	case 4:
		yes = cy && z != 0
	case 5:
		yes = int32(n) < 0 == v
	case 6:
		yes = z != 0 && int32(n) < 0 == v
	default:
		return true
	}
	return yes != (cond&1 != 0)
}

// plainPush stores the registers in list below the stack pointer; false: the interpreter has to.
func (c *CPU) plainPush(m *Memory, list, limit uint32) bool {
	size := uint32(popcount(list)) * 4
	to := c.R[13] - size
	off := to - ramBase
	if to < limit || off >= m.RAMSize || m.RAMSize-off < size || c.monitorValid || m.Code(off, size) {
		return false
	}
	for i := range 16 {
		if list&(1<<i) != 0 {
			*at32(m.RAM, off) = c.R[i]
			off += 4
		}
	}
	c.R[13] = to
	return true
}

// plainPop loads the registers in list from the stack; `to` is where PC goes, if it is one of them.
func (c *CPU) plainPop(m *Memory, list uint32) (to uint32, ok bool) {
	size := uint32(popcount(list)) * 4
	off := c.R[13] - ramBase
	if size == 0 || off >= m.RAMSize || m.RAMSize-off < size {
		return 0, false
	}
	if list&(1<<15) != 0 {
		if to = *at32(m.RAM, off+size-4); to >= 0xFF000000 { // (the end of an interrupt)
			return 0, false
		}
		to &^= 1
	}
	for i := range 15 {
		if list&(1<<i) != 0 {
			c.R[i] = *at32(m.RAM, off)
			off += 4
		}
	}
	c.R[13] += size
	return to, true
}
