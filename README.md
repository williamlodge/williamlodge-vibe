# VIBE by William Lodge

**You Control the Room.** An interactive lighting desk, mirror ball, DJ booth and LED wall that runs in the browser. Built from decades of live production experience.

Intended home: https://vibe.williamlodge.com

## Run it

```bash
npm install
npm run dev      # local development
npm run build    # type-check and build static files into dist/
```

`dist/` is plain static files. Copy it to any web server; no server code or database is needed.

## What is in it

- **Quick Play:** pick a vibe, start the music, change colours, hold FOG. A show in seconds.
- **DJ:** two decks, mixer, crossfader, waveforms, sync, loops and hot cues. Seven built-in demo tracks, or load your own files.
- **Production:** fixture programmer, DMX view, mirror ball, atmosphere, LED media server, music-reactive mapping, cue stack, show files.
- BLACKOUT and FX OFF are always on screen. Flashing is limited by default and reduced-motion settings are respected.

Keyboard: Space GO, B blackout, X effects off, F presentation, 1/2/3 modes, C camera, G fog, M music, D diagnostics, ? help.

## Deploying

See [docs/DEPLOY.md](docs/DEPLOY.md). It includes a backup step and a rollback.

## How it is built

TypeScript, Vite, Three.js and the Web Audio API. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Audio, images and video a visitor loads stay in their browser. Nothing is uploaded.
This is a simulation: it does not connect to real lighting or audio hardware.
