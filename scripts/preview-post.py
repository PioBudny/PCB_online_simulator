# Preview as a claude.ai artifact: run from the repository root after `npm run build`. Removes files the artifact cannot hold and
# turns binary files into base64 text (read back in src/lib/mcu.ts and src/lib/arduino/worker.ts of this branch).
import os,base64
d='dist/'
for f in ['sw.js','manifest.webmanifest','icon-512.png','icon-maskable-512.png','blockly/handopen.cur','blockly/handclosed.cur','blockly/handdelete.cur']: os.path.exists(d+f) and os.remove(d+f)
for r,_,fs in os.walk(d):
  for f in fs:
    if f.endswith(('.z','.uf2','.hex','.wasm')):
      p=r+'/'+f; open(p+'.txt','wb').write(base64.b64encode(open(p,'rb').read())); os.remove(p)
