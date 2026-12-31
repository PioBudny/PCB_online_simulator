// Drawing on graphic displays: lines, shapes, bitmaps, text in the 5 x 7 font. Written for this simulator with the
// function names of the Adafruit GFX library (without its extra fonts, buttons and canvases).
#pragma once
#include <Arduino.h>
#include <Print.h>

static const uint8_t gfxFont[] PROGMEM = {  // characters 0x20-0x7F, five columns each, the top dot in bit 0
  0x00,0x00,0x00,0x00,0x00, 0x00,0x00,0x5f,0x00,0x00, 0x00,0x07,0x00,0x07,0x00, 0x14,0x7f,0x14,0x7f,0x14, 0x24,0x2a,0x7f,0x2a,0x12, 0x23,0x13,0x08,0x64,0x62, 0x36,0x49,0x56,0x20,0x50, 0x00,0x05,0x03,0x00,0x00,
  0x00,0x1c,0x22,0x41,0x00, 0x00,0x41,0x22,0x1c,0x00, 0x14,0x08,0x3e,0x08,0x14, 0x08,0x08,0x3e,0x08,0x08, 0x00,0x50,0x30,0x00,0x00, 0x08,0x08,0x08,0x08,0x08, 0x00,0x60,0x60,0x00,0x00, 0x20,0x10,0x08,0x04,0x02,
  0x3e,0x51,0x49,0x45,0x3e, 0x00,0x42,0x7f,0x40,0x00, 0x42,0x61,0x51,0x49,0x46, 0x21,0x41,0x45,0x4b,0x31, 0x18,0x14,0x12,0x7f,0x10, 0x27,0x45,0x45,0x45,0x39, 0x3c,0x4a,0x49,0x49,0x30, 0x01,0x71,0x09,0x05,0x03,
  0x36,0x49,0x49,0x49,0x36, 0x06,0x49,0x49,0x29,0x1e, 0x00,0x36,0x36,0x00,0x00, 0x00,0x56,0x36,0x00,0x00, 0x08,0x14,0x22,0x41,0x00, 0x14,0x14,0x14,0x14,0x14, 0x00,0x41,0x22,0x14,0x08, 0x02,0x01,0x51,0x09,0x06,
  0x32,0x49,0x79,0x41,0x3e, 0x7e,0x11,0x11,0x11,0x7e, 0x7f,0x49,0x49,0x49,0x36, 0x3e,0x41,0x41,0x41,0x22, 0x7f,0x41,0x41,0x22,0x1c, 0x7f,0x49,0x49,0x49,0x41, 0x7f,0x09,0x09,0x09,0x01, 0x3e,0x41,0x49,0x49,0x7a,
  0x7f,0x08,0x08,0x08,0x7f, 0x00,0x41,0x7f,0x41,0x00, 0x20,0x40,0x41,0x3f,0x01, 0x7f,0x08,0x14,0x22,0x41, 0x7f,0x40,0x40,0x40,0x40, 0x7f,0x02,0x0c,0x02,0x7f, 0x7f,0x04,0x08,0x10,0x7f, 0x3e,0x41,0x41,0x41,0x3e,
  0x7f,0x09,0x09,0x09,0x06, 0x3e,0x41,0x51,0x21,0x5e, 0x7f,0x09,0x19,0x29,0x46, 0x46,0x49,0x49,0x49,0x31, 0x01,0x01,0x7f,0x01,0x01, 0x3f,0x40,0x40,0x40,0x3f, 0x1f,0x20,0x40,0x20,0x1f, 0x3f,0x40,0x38,0x40,0x3f,
  0x63,0x14,0x08,0x14,0x63, 0x07,0x08,0x70,0x08,0x07, 0x61,0x51,0x49,0x45,0x43, 0x00,0x7f,0x41,0x41,0x00, 0x15,0x16,0x7c,0x16,0x15, 0x00,0x41,0x41,0x7f,0x00, 0x04,0x02,0x01,0x02,0x04, 0x40,0x40,0x40,0x40,0x40,
  0x00,0x01,0x02,0x04,0x00, 0x20,0x54,0x54,0x54,0x78, 0x7f,0x48,0x44,0x44,0x38, 0x38,0x44,0x44,0x44,0x20, 0x38,0x44,0x44,0x48,0x7f, 0x38,0x54,0x54,0x54,0x18, 0x08,0x7e,0x09,0x01,0x02, 0x0c,0x52,0x52,0x52,0x3e,
  0x7f,0x08,0x04,0x04,0x78, 0x00,0x44,0x7d,0x40,0x00, 0x20,0x40,0x44,0x3d,0x00, 0x7f,0x10,0x28,0x44,0x00, 0x00,0x41,0x7f,0x40,0x00, 0x7c,0x04,0x18,0x04,0x78, 0x7c,0x08,0x04,0x04,0x78, 0x38,0x44,0x44,0x44,0x38,
  0x7c,0x14,0x14,0x14,0x08, 0x08,0x14,0x14,0x18,0x7c, 0x7c,0x08,0x04,0x04,0x08, 0x48,0x54,0x54,0x54,0x20, 0x04,0x3f,0x44,0x40,0x20, 0x3c,0x40,0x40,0x20,0x7c, 0x1c,0x20,0x40,0x20,0x1c, 0x3c,0x40,0x30,0x40,0x3c,
  0x44,0x28,0x10,0x28,0x44, 0x0c,0x50,0x50,0x50,0x3c, 0x44,0x64,0x54,0x4c,0x44, 0x00,0x08,0x36,0x41,0x00, 0x00,0x00,0x7f,0x00,0x00, 0x00,0x41,0x36,0x08,0x00, 0x08,0x08,0x2a,0x1c,0x08, 0x08,0x1c,0x2a,0x08,0x08,
};

class Adafruit_GFX : public Print {
 public:
  Adafruit_GFX(int16_t w, int16_t h) : WIDTH(w), HEIGHT(h), _width(w), _height(h) {}

  virtual void drawPixel(int16_t x, int16_t y, uint16_t color) = 0;
  virtual void invertDisplay(bool) {}
  virtual void drawFastVLine(int16_t x, int16_t y, int16_t h, uint16_t color) { for (; h > 0; h--) drawPixel(x, y++, color); }
  virtual void drawFastHLine(int16_t x, int16_t y, int16_t w, uint16_t color) { for (; w > 0; w--) drawPixel(x++, y, color); }
  virtual void fillRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t color) { for (; h > 0; h--) drawFastHLine(x, y++, w, color); }
  virtual void fillScreen(uint16_t color) { fillRect(0, 0, _width, _height, color); }

  void drawLine(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color) {
    int16_t dx = abs(x1 - x0), dy = -abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1, err = dx + dy;
    for (;;) {
      drawPixel(x0, y0, color);
      if (x0 == x1 && y0 == y1) return;
      int16_t e = 2 * err;
      if (e >= dy) { err += dy; x0 += sx; }
      if (e <= dx) { err += dx; y0 += sy; }
    }
  }
  void drawRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t color) {
    drawFastHLine(x, y, w, color);
    drawFastHLine(x, y + h - 1, w, color);
    drawFastVLine(x, y, h, color);
    drawFastVLine(x + w - 1, y, h, color);
  }
  void drawCircle(int16_t x, int16_t y, int16_t r, uint16_t color) { quarters(x, y, x, y, r, color, false); }
  void fillCircle(int16_t x, int16_t y, int16_t r, uint16_t color) { quarters(x, y, x, y, r, color, true); }
  void drawRoundRect(int16_t x, int16_t y, int16_t w, int16_t h, int16_t r, uint16_t color) {
    r = min(r, (int16_t)(min(w, h) / 2));
    drawFastHLine(x + r, y, w - 2 * r, color);
    drawFastHLine(x + r, y + h - 1, w - 2 * r, color);
    drawFastVLine(x, y + r, h - 2 * r, color);
    drawFastVLine(x + w - 1, y + r, h - 2 * r, color);
    quarters(x + r, y + r, x + w - r - 1, y + h - r - 1, r, color, false);
  }
  void fillRoundRect(int16_t x, int16_t y, int16_t w, int16_t h, int16_t r, uint16_t color) {
    r = min(r, (int16_t)(min(w, h) / 2));
    fillRect(x, y + r, w, h - 2 * r, color);
    quarters(x + r, y + r, x + w - r - 1, y + h - r - 1, r, color, true);
  }
  void drawTriangle(int16_t x0, int16_t y0, int16_t x1, int16_t y1, int16_t x2, int16_t y2, uint16_t color) {
    drawLine(x0, y0, x1, y1, color);
    drawLine(x1, y1, x2, y2, color);
    drawLine(x2, y2, x0, y0, color);
  }
  void fillTriangle(int16_t x0, int16_t y0, int16_t x1, int16_t y1, int16_t x2, int16_t y2, uint16_t color) {
    if (y0 > y1) { swap(x0, x1); swap(y0, y1); }
    if (y1 > y2) { swap(x1, x2); swap(y1, y2); }
    if (y0 > y1) { swap(x0, x1); swap(y0, y1); }
    for (int16_t y = y0; y <= y2; y++) {
      int16_t a = y2 == y0 ? x2 : x0 + (int32_t)(x2 - x0) * (y - y0) / (y2 - y0);
      int16_t b = y < y1 ? x0 + (int32_t)(x1 - x0) * (y - y0) / (y1 - y0) : y2 == y1 ? x1 : x1 + (int32_t)(x2 - x1) * (y - y1) / (y2 - y1);
      if (a > b) swap(a, b);
      drawFastHLine(a, y, b - a + 1, color);
      if (y == y0 && y0 == y1) drawFastHLine(min(x0, x1), y, abs(x1 - x0) + 1, color);
    }
  }
  /** A picture in program memory: rows of bytes, the leftmost dot in the highest bit. */
  void drawBitmap(int16_t x, int16_t y, const uint8_t bitmap[], int16_t w, int16_t h, uint16_t color) { bits(x, y, bitmap, w, h, color, color, true); }
  void drawBitmap(int16_t x, int16_t y, const uint8_t bitmap[], int16_t w, int16_t h, uint16_t color, uint16_t bg) { bits(x, y, bitmap, w, h, color, bg, true); }
  void drawBitmap(int16_t x, int16_t y, uint8_t *bitmap, int16_t w, int16_t h, uint16_t color) { bits(x, y, bitmap, w, h, color, color, false); }
  void drawBitmap(int16_t x, int16_t y, uint8_t *bitmap, int16_t w, int16_t h, uint16_t color, uint16_t bg) { bits(x, y, bitmap, w, h, color, bg, false); }

  void drawChar(int16_t x, int16_t y, unsigned char c, uint16_t color, uint16_t bg, uint8_t size) { drawChar(x, y, c, color, bg, size, size); }
  void drawChar(int16_t x, int16_t y, unsigned char c, uint16_t color, uint16_t bg, uint8_t sx, uint8_t sy) {
    for (uint8_t i = 0; i < 6; i++) {
      uint8_t line = i < 5 && c >= 0x20 && c < 0x80 ? pgm_read_byte(&gfxFont[(c - 0x20) * 5 + i]) : 0;
      for (uint8_t j = 0; j < 8; j++, line >>= 1) {
        if (!(line & 1) && bg == color) continue;
        uint16_t ink = line & 1 ? color : bg;
        if (sx == 1 && sy == 1) drawPixel(x + i, y + j, ink);
        else fillRect(x + i * sx, y + j * sy, sx, sy, ink);
      }
    }
  }
  virtual size_t write(uint8_t c) {
    if (c == '\n') { cursor_x = 0; cursor_y += textsize_y * 8; }
    else if (c != '\r') {
      if (wrap && cursor_x + textsize_x * 6 > _width) { cursor_x = 0; cursor_y += textsize_y * 8; }
      drawChar(cursor_x, cursor_y, c, textcolor, textbgcolor, textsize_x, textsize_y);
      cursor_x += textsize_x * 6;
    }
    return 1;
  }
  using Print::write;
  void setCursor(int16_t x, int16_t y) { cursor_x = x; cursor_y = y; }
  int16_t getCursorX() const { return cursor_x; }
  int16_t getCursorY() const { return cursor_y; }
  void setTextSize(uint8_t s) { setTextSize(s, s); }
  void setTextSize(uint8_t sx, uint8_t sy) { textsize_x = max(sx, (uint8_t)1); textsize_y = max(sy, (uint8_t)1); }
  void setTextColor(uint16_t c) { textcolor = textbgcolor = c; }
  void setTextColor(uint16_t c, uint16_t bg) { textcolor = c; textbgcolor = bg; }
  void setTextWrap(bool w) { wrap = w; }
  void cp437(bool = true) {}
  void getTextBounds(const char *s, int16_t x, int16_t y, int16_t *x1, int16_t *y1, uint16_t *w, uint16_t *h) {
    int16_t cx = x, wide = 0, rows = *s ? 1 : 0;
    for (; *s; s++) {
      if (*s == '\n') { cx = 0; rows++; continue; }
      if (*s == '\r') continue;
      if (wrap && cx + textsize_x * 6 > _width) { cx = 0; rows++; }
      cx += textsize_x * 6;
      if (rows > 1) x = 0;
      wide = max(wide, (int16_t)(cx - x));
    }
    *x1 = x; *y1 = y; *w = wide; *h = rows * textsize_y * 8;
  }
  void getTextBounds(const String &s, int16_t x, int16_t y, int16_t *x1, int16_t *y1, uint16_t *w, uint16_t *h) { getTextBounds(s.c_str(), x, y, x1, y1, w, h); }

  virtual void setRotation(uint8_t r) {
    rotation = r & 3;
    _width = rotation & 1 ? HEIGHT : WIDTH;
    _height = rotation & 1 ? WIDTH : HEIGHT;
  }
  uint8_t getRotation() const { return rotation; }
  int16_t width() const { return _width; }
  int16_t height() const { return _height; }

 protected:
  const int16_t WIDTH, HEIGHT;
  int16_t _width, _height, cursor_x = 0, cursor_y = 0;
  uint16_t textcolor = 0xFFFF, textbgcolor = 0xFFFF;
  uint8_t textsize_x = 1, textsize_y = 1, rotation = 0;
  bool wrap = true;

 private:
  static void swap(int16_t &a, int16_t &b) { int16_t t = a; a = b; b = t; }
  void bits(int16_t x, int16_t y, const uint8_t *p, int16_t w, int16_t h, uint16_t color, uint16_t bg, bool flash) {
    for (int16_t j = 0; j < h; j++)
      for (int16_t i = 0; i < w; i++) {
        const uint8_t *at = p + j * ((w + 7) / 8) + i / 8;
        bool on = (flash ? pgm_read_byte(at) : *at) & (0x80 >> (i & 7));
        if (on || bg != color) drawPixel(x + i, y + j, on ? color : bg);
      }
  }
  /** Four quarter circles around the corners (x0, y0) - (x1, y1): a circle when they are one point. */
  void quarters(int16_t x0, int16_t y0, int16_t x1, int16_t y1, int16_t r, uint16_t color, bool fill) {
    int16_t x = 0, y = r, f = 1 - r;
    while (x <= y) {
      if (fill) {
        drawFastHLine(x0 - y, y0 - x, x1 - x0 + 2 * y + 1, color);
        drawFastHLine(x0 - y, y1 + x, x1 - x0 + 2 * y + 1, color);
        drawFastHLine(x0 - x, y0 - y, x1 - x0 + 2 * x + 1, color);
        drawFastHLine(x0 - x, y1 + y, x1 - x0 + 2 * x + 1, color);
      } else {
        corners(x0, y0, x1, y1, x, y, color);
        corners(x0, y0, x1, y1, y, x, color);
      }
      x++;
      if (f < 0) f += 2 * x + 1;
      else { y--; f += 2 * (x - y) + 1; }
    }
  }
  void corners(int16_t x0, int16_t y0, int16_t x1, int16_t y1, int16_t x, int16_t y, uint16_t color) {
    drawPixel(x0 - x, y0 - y, color);
    drawPixel(x1 + x, y0 - y, color);
    drawPixel(x0 - x, y1 + y, color);
    drawPixel(x1 + x, y1 + y, color);
  }
};
