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

## How it is built

TypeScript, Vite, Three.js and the Web Audio API. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Audio, images and video a visitor loads stay in their browser. Nothing is uploaded.
This is a simulation: it does not connect to real lighting or audio hardware.
