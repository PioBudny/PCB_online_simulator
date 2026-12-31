// Files on a microSD card (FAT16, in the main folder, names of 8.3 characters). Written for this simulator with the function
// names of the Arduino SD library.
#pragma once
#include <Arduino.h>
#include <SPI.h>
#include <string.h>

#define FILE_READ 0x01
#define FILE_WRITE 0x03
#ifndef SS
#define SS 10
#endif

namespace sd_ {
/** One block of the card, shared by all files, and which one it is. */
inline uint8_t buf[512];
inline uint32_t block = 0xFFFFFFFF, fat, root, data;
inline uint16_t fatSize, rootSize, clusters;
inline uint8_t cs, perCluster, copies;
inline bool dirty = false, big = false;

inline uint8_t command(uint8_t c, uint32_t arg) {
  digitalWrite(cs, HIGH); SPI.transfer(0xFF);
  digitalWrite(cs, LOW); SPI.transfer(0xFF);
  SPI.transfer(0x40 | c);
  for (int8_t s = 24; s >= 0; s -= 8) SPI.transfer(arg >> s);
  SPI.transfer(c == 0 ? 0x95 : c == 8 ? 0x87 : 0x01);
  uint8_t r = 0xFF;
  for (uint8_t k = 0; k < 10 && (r = SPI.transfer(0xFF)) & 0x80; k++) {}
  return r;
}
inline void release() { digitalWrite(cs, HIGH); SPI.transfer(0xFF); }
inline bool flush() {
  if (!dirty) return true;
  dirty = false;
  bool ok = command(24, big ? block : block << 9) == 0;
  if (ok) {
    SPI.transfer(0xFE);
    for (uint16_t k = 0; k < 512; k++) SPI.transfer(buf[k]);
    SPI.transfer(0xFF); SPI.transfer(0xFF);
    ok = (SPI.transfer(0xFF) & 0x1F) == 5;
    for (unsigned long t = millis(); SPI.transfer(0xFF) != 0xFF && millis() - t < 500;) {}
  }
  release();
  return ok;
}
inline bool load(uint32_t b) {
  if (b == block) return true;
  if (!flush()) return false;
  block = 0xFFFFFFFF;
  bool ok = command(17, big ? b : b << 9) == 0;
  uint8_t t = 0xFF;
  for (unsigned long from = millis(); ok && (t = SPI.transfer(0xFF)) == 0xFF && millis() - from < 300;) {}
  ok = ok && t == 0xFE;
  if (ok) {
    for (uint16_t k = 0; k < 512; k++) buf[k] = SPI.transfer(0xFF);
    SPI.transfer(0xFF); SPI.transfer(0xFF);
    block = b;
  }
  release();
  return ok;
}
inline uint16_t get16(uint16_t at) { return buf[at] | (uint16_t)buf[at + 1] << 8; }
inline uint32_t get32(uint16_t at) { return get16(at) | (uint32_t)get16(at + 2) << 16; }
inline void put16(uint16_t at, uint16_t v) { buf[at] = v; buf[at + 1] = v >> 8; dirty = true; }
inline uint16_t next(uint16_t c) { return load(fat + (c >> 8)) ? get16((c & 255) * 2) : 0xFFFF; }
inline void link(uint16_t c, uint16_t v) { for (uint8_t k = 0; k < copies; k++) if (load(fat + (uint32_t)k * fatSize + (c >> 8))) put16((c & 255) * 2, v); }
/** A free cluster, taken as the last one of a file; 0: the card is full. */
inline uint16_t take() {
  for (uint16_t c = 2; c < clusters + 2; c++) if (next(c) == 0) { link(c, 0xFFFF); return c; }
  return 0;
}
/** "hello.txt" as it is kept: "HELLO   TXT". */
inline bool shortName(const char *s, char *out) {
  if (*s == '/') s++;
  memset(out, ' ', 11);
  uint8_t k = 0, end = 8;
  for (; *s; s++) {
    if (*s == '/') return false;
    if (*s == '.' && end == 8) { k = 8; end = 11; continue; }
    if (k >= end) return false;
    out[k++] = toupper(*s);
  }
  return out[0] != ' ';
}
/** The entry of a name in the main folder (or a free one): its number, -1: none. */
inline int16_t find(const char *name, bool spare = false) {
  int16_t gap = -1;
  for (uint16_t e = 0; e < rootSize; e++) {
    if (!load(root + (e >> 4))) return -1;
    const uint8_t *p = buf + (e & 15) * 32;
    if ((*p == 0 || *p == 0xE5) && gap < 0) gap = e;
    if (*p == 0) break;
    if (!(p[11] & 0x08) && !memcmp(p, name, 11)) return spare ? -1 : e;
  }
  return spare ? gap : -1;
}
}  // namespace sd_

class File : public Stream {
 public:
  File() {}
  File(int16_t entry, uint8_t mode) : entry_(entry), mode_(mode) {
    sd_::load(sd_::root + (entry >> 4));
    const uint16_t at = (entry & 15) * 32;
    uint8_t k = 0;
    for (uint8_t i = 0; i < 11; i++) { char c = sd_::buf[at + i]; if (i == 8 && c != ' ') name_[k++] = '.'; if (c != ' ') name_[k++] = c; }
    folder_ = sd_::buf[at + 11] & 0x10;
    first_ = sd_::get16(at + 26); size_ = sd_::get32(at + 28);
    if (mode & 2) seek(size_);
  }
  operator bool() { return entry_ != -1; }
  const char *name() { return name_; }
  uint32_t size() { return size_; }
  uint32_t position() { return at_; }
  bool isDirectory() { return folder_ || entry_ == -2; }
  int available() override { uint32_t n = size_ - at_; return n > 32767 ? 32767 : n; }
  int peek() override { return at_ < size_ && load(false) ? sd_::buf[at_ & 511] : -1; }
  int read() override { int c = peek(); if (c >= 0) at_++; return c; }
  int read(void *to, uint16_t n) { uint16_t k = 0; for (int c; k < n && (c = read()) >= 0; k++) ((uint8_t *)to)[k] = c; return k; }
  size_t write(uint8_t c) override {
    if (!(mode_ & 2) || !load(true)) { setWriteError(); return 0; }
    sd_::buf[at_ & 511] = c;
    sd_::dirty = true;
    if (++at_ > size_) size_ = at_;
    return 1;
  }
  using Print::write;
  bool seek(uint32_t to) { if (to > size_) return false; at_ = to; cluster_ = 0; return true; }
  void flush() override {
    if (entry_ < 0 || !(mode_ & 2) || !sd_::load(sd_::root + (entry_ >> 4))) return;
    const uint16_t e = (entry_ & 15) * 32;
    sd_::put16(e + 26, first_); sd_::put16(e + 28, size_); sd_::put16(e + 30, size_ >> 16);
    sd_::flush();
  }
  void close() { flush(); entry_ = -1; }
  /** The next file of the main folder, from SD.open("/"). */
  File openNextFile(uint8_t mode = FILE_READ) {
    for (; entry_ == -2 && at_ < sd_::rootSize; at_++) {
      if (!sd_::load(sd_::root + (at_ >> 4))) break;
      const uint8_t *p = sd_::buf + (at_ & 15) * 32;
      if (*p == 0) break;
      if (*p != 0xE5 && !(p[11] & 0x08)) return File((int16_t)at_++, mode);
    }
    return File();
  }
  void rewindDirectory() { at_ = 0; }
  static File folder() { File f; f.entry_ = -2; f.name_[0] = '/'; return f; }

 private:
  /** -1: closed, -2: the main folder (`at_` counts its entries). */
  int16_t entry_ = -1;
  uint8_t mode_ = 0;
  bool folder_ = false;
  char name_[13] = {0};
  uint16_t first_ = 0, cluster_ = 0, index_ = 0;
  uint32_t size_ = 0, at_ = 0;
  /** Loads the block at the position; `grow`: takes a new one at the end. */
  bool load(bool grow) {
    using namespace sd_;
    const uint32_t sector = at_ >> 9;
    const uint16_t want = sector / perCluster;
    if (!first_) { if (!grow || !(first_ = take())) return false; cluster_ = 0; }
    if (!cluster_ || want < index_) { cluster_ = first_; index_ = 0; }
    while (index_ < want) {
      uint16_t n = next(cluster_);
      if (n >= 0xFFF8 || n < 2) { if (!grow || !(n = take())) return false; link(cluster_, n); }
      cluster_ = n; index_++;
    }
    return sd_::load(data + (uint32_t)(cluster_ - 2) * perCluster + sector % perCluster);
  }
};

class SDClass {
 public:
  bool begin(uint8_t pin = SS) {
    using namespace sd_;
    cs = pin; block = 0xFFFFFFFF; dirty = false;
    pinMode(pin, OUTPUT); digitalWrite(pin, HIGH);
    SPI.begin(); SPI.beginTransaction(SPISettings(250000, MSBFIRST, SPI_MODE0));
    for (uint8_t k = 0; k < 10; k++) SPI.transfer(0xFF);
    uint8_t r = 0xFF;
    for (uint8_t k = 0; k < 10 && (r = command(0, 0)) != 1; k++) {}
    if (r != 1) { release(); return false; }
    command(8, 0x1AA);
    for (uint8_t k = 0; k < 4; k++) SPI.transfer(0xFF);
    for (unsigned long t = millis(); millis() - t < 1000; delay(1)) { command(55, 0); if ((r = command(41, 0x40000000)) == 0) break; }
    if (r) { release(); return false; }
    command(58, 0);
    big = SPI.transfer(0xFF) & 0x40;
    for (uint8_t k = 0; k < 3; k++) SPI.transfer(0xFF);
    release();
    SPI.beginTransaction(SPISettings(8000000, MSBFIRST, SPI_MODE0));
    uint32_t start = 0;
    if (!load(0)) return false;
    if (buf[0] != 0xEB && buf[0] != 0xE9) { start = get32(0x1C6); if (!load(start)) return false; }
    if (get16(11) != 512 || !get16(22)) return false;
    perCluster = buf[13]; copies = buf[16]; rootSize = get16(17); fatSize = get16(22);
    fat = start + get16(14);
    root = fat + (uint32_t)copies * fatSize;
    data = root + (rootSize >> 4);
    clusters = ((get16(19) ? get16(19) : get32(32)) - (data - start)) / perCluster;
    return true;
  }
  void end() { sd_::flush(); }
  File open(const char *path, uint8_t mode = FILE_READ) {
    using namespace sd_;
    if (!strcmp(path, "/")) return File::folder();
    char name[11];
    if (!shortName(path, name)) return File();
    int16_t e = find(name);
    if (e < 0 && (mode & 2) && (e = find(name, true)) >= 0 && load(root + (e >> 4))) {
      uint8_t *p = buf + (e & 15) * 32;
      memset(p, 0, 32); memcpy(p, name, 11);
      p[11] = 0x20; p[24] = 0x21;
      dirty = true;
      sd_::flush();
    }
    return e < 0 ? File() : File(e, mode);
  }
  File open(const String &path, uint8_t mode = FILE_READ) { return open(path.c_str(), mode); }
  bool exists(const char *path) { char n[11]; return sd_::shortName(path, n) && sd_::find(n) >= 0; }
  bool exists(const String &path) { return exists(path.c_str()); }
  bool remove(const char *path) {
    using namespace sd_;
    char n[11];
    int16_t e = shortName(path, n) ? find(n) : -1;
    if (e < 0) return false;
    uint16_t c = get16((e & 15) * 32 + 26);
    buf[(e & 15) * 32] = 0xE5;
    dirty = true;
    while (c >= 2 && c < 0xFFF8) { uint16_t after = next(c); link(c, 0); c = after; }
    return sd_::flush();
  }
  bool remove(const String &path) { return remove(path.c_str()); }
};
inline SDClass SD;
