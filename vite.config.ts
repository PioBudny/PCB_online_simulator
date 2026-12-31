/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { compilerFiles, VERSION as AVR } from './tools/arduino/compiler-files.mjs';

/** Offline version: after the build, writes dist/sw.js (src/offline/sw.js with the list of every built file and a
 *  version made from their contents), so the browser keeps the whole site. */
function offline(): Plugin {
  let outDir = 'dist';
  return {
    name: 'offline',
    apply: 'build',
    configResolved: (c) => void (outDir = c.build.outDir),
    closeBundle() {
      const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
      const files = walk(outDir)
        .map((f) => relative(outDir, f).split('\\').join('/'))
        // The Arduino compiler (avr/) and the list of KiCad's libraries (kicad/) are big: they are kept once they are first used (see sw.js), not at install.
        .filter((f) => f !== 'sw.js' && f !== 'index.html' && !f.startsWith('avr/') && !f.startsWith('kicad/'))
        .sort();
      const hash = createHash('sha256');
      for (const f of [...files, 'index.html']) hash.update(f).update(readFileSync(join(outDir, f)));
      const list = ['./', ...files.map((f) => './' + f)];
      const sw = readFileSync('src/offline/sw.js', 'utf8')
        .replace('self.__FILES__', JSON.stringify(list))
        .replace('self.__VERSION__', JSON.stringify(hash.digest('hex').slice(0, 12)));
      writeFileSync(join(outDir, 'sw.js'), sw);
    },
  };
}

/** The Arduino compiler's files (tools/arduino/compiler-files.mjs), served under avr/<version>/ and written there by the
 *  build; the worker finds them by __AVR__ (src/lib/arduino/worker.ts). */
function arduinoCompiler(): Plugin {
  let files: Map<string, Uint8Array> | undefined;
  const get = () => (files ??= compilerFiles());
  return {
    name: 'arduino-compiler',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/avr\/[\w.-]+\/([\w.-]+)$/.exec(req.url?.split('?')[0] ?? '');
        const body = m && get().get(m[1]);
        if (!body) return next();
        res.setHeader('Content-Type', m[1].endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream');
        res.end(body);
      });
    },
    generateBundle() {
      for (const [name, source] of get()) this.emitFile({ type: 'asset', fileName: `avr/${AVR}/${name}`, source });
    },
  };
}

/** Blockly's icons (trash can, zoom, cursors), served from the site under blockly/ so the blocks also work offline. */
function blocklyMedia(): Plugin {
  const dir = 'node_modules/blockly/media';
  const names = readdirSync(dir).filter((f) => !f.endsWith('.mp3'));
  return {
    name: 'blockly-media',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = /\/blockly\/([\w.-]+)$/.exec(req.url?.split('?')[0] ?? '')?.[1];
        if (!name || !names.includes(name)) return next();
        if (name.endsWith('.svg')) res.setHeader('Content-Type', 'image/svg+xml');
        res.end(readFileSync(join(dir, name)));
      });
    },
    generateBundle() {
      for (const name of names) this.emitFile({ type: 'asset', fileName: `blockly/${name}`, source: readFileSync(join(dir, name)) });
    },
  };
}

export default defineConfig({
  plugins: [svelte(), arduinoCompiler(), blocklyMedia(), offline()],
  worker: { format: 'es' },
  define: { __AVR__: JSON.stringify(AVR) },
  base: './',
  test: { testTimeout: 20_000, include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'] },
});
