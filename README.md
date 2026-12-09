# Atmos

**Turn any sunny photograph into a real-time 60 FPS rain, snow, and shallow-water hydrology simulation** powered by Google DeepMind's **Nano Banana 3** (`gemini-nano-banana-3`) and WebGL2.

Built with Next.js 15 (App Router), TypeScript, Tailwind CSS, and `@google/genai`.

---

## How It Works

### 1. Three-Pass Neural Perception (`/api/perceive`)
Given a single sunny photograph, Atmos runs **3 parallel `interactions.create` passes** on `gemini-nano-banana-3` (`apiVersion: "v1beta"`, `thinking_level: "high"`, lossless 1K PNG output) to extract 1:1 pixel-aligned physics maps:

1. **Metric Depth Map** — linear grayscale distance (`white = near`, `black = far`) for depth-sorted precipitation occlusion and atmospheric mist.
2. **Camera-Space Surface Normals** — RGB-encoded unit normals (`R = (1-nx)/2`, `G = (1+ny)/2`, `B = (1+nz)/2`) capturing exact 3D slopes, curbs, stair treads vs. risers, and recessed basins.
3. **Weather-Physics Material Map (Custom RGB Contract)**:
   - **`R` — Permeability / Drainage**: Impermeable asphalt, stone, concrete, and glass (`< 20`) retain reflective puddles; soil, grass, and foliage (`~160`) absorb water; storm drains and grates (`255`) rapidly evacuate runoff.
   - **`G` — Wind Flexibility**: Rigid buildings, walls, and streets (`0`) stay rock-solid while foliage, tree canopies, grass, and hanging banners (`> 200`) sway dynamically in wind gusts.
   - **`B` — Open-Sky Exposure**: Sky-exposed surfaces (`255`) collect rainfall and snowfall while sheltered patios, undersides of awnings, and covered walkways (`0`) stay bone-dry and clear of snow.

### 2. Real-Time 60 FPS WebGL2 Physics Engine (`src/lib/weather-engine.ts`)
- **Shallow-Water Hydrology (`256×160` simulation grid)**: Advects water downhill along decoded surface normals `(nx, ny, nz)` with open-boundary outflow, depth-jump shelter barriers, permeable drainage, and storm-drain evacuation.
- **Full-Resolution WebGL2 Rendering**:
  - **Wet-Surface Darkening & Specular Sheen**: Physically darkened wet stone/concrete and view-dependent sheen contrasting sharply against dry sheltered zones.
  - **Fresnel Puddle Reflections & Ripples**: Mirror-like reflections of the scene above flat/concave impermeable basins with animated raindrop ripples.
  - **Interactive Pour Water**: Click and drag directly on the canvas to inject live water streams that cascade down true 3D slopes.
  - **Normal-Driven Snow Accumulation & Melt-to-Runoff**: Crisp snowpack pillows strictly on upward-facing (`ny > 0.45`), sky-exposed (`B > 128`) surfaces while vertical walls and risers remain clear; one-click **Melt Snow** converts snowpack into downhill runoff.
  - **UV Wind Sway**: Multi-harmonic GPU UV displacement driven by `Wind` and `Wind Flexibility (G)`.
  - **X-Ray Layer Switcher**: Inspect `Live Weather`, `Permeability (R)`, `Wind Flex (G)`, `Open-Sky (B)`, `Depth`, and `Normals` live at 60 FPS, plus **Clean Capture Mode (`H`)**.

---

## Quickstart

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Zero-Key Mock Mode (Default)
Atmos works immediately out of the box with **zero API key** via 3 procedurally generated 1280×720 scenes (**Cafe Street**, **Hillside Stairs**, and **Glass Courtyard**) plus a client-side mock map estimator for custom uploaded photos.

### Live Nano Banana 3 API Mode
To run real neural perception on any uploaded sunny photograph:

1. Create a `.env.local` file in the project root:
   ```bash
   GEMINI_API_KEY=your_gemini_api_key_here
   ```
   *(Alternatively, switch to **Live NB3 API** in the top bar and paste your key into the optional key popover.)*
2. Upload any sunny photograph or click **Perceive** to extract real depth, normal, and weather-physics maps from `gemini-nano-banana-3`.

---

## Project Structure

```text
src/
├── app/
│   ├── api/perceive/route.ts   # Parallel Nano Banana 3 (interactions.create) API route
│   ├── globals.css             # Dark-mode studio styling
│   ├── layout.tsx              # Root layout & metadata
│   └── page.tsx                # Full-bleed Atmos studio UI & X-Ray controls
└── lib/
    ├── mock-presets.ts         # 3 procedural 1280×720 scenes + client mock estimator
    ├── types.ts                # Shared TypeScript interfaces
    └── weather-engine.ts       # 60 FPS shallow-water hydrology, snow & WebGL2 engine
```
