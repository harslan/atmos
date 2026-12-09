import type { PerceivedMaps, ScenePreset } from "./types";

const W = 1280;
const H = 720;

interface CanvasQuad {
  photo: HTMLCanvasElement;
  depth: HTMLCanvasElement;
  normals: HTMLCanvasElement;
  weather: HTMLCanvasElement;
  pCtx: CanvasRenderingContext2D;
  dCtx: CanvasRenderingContext2D;
  nCtx: CanvasRenderingContext2D;
  wCtx: CanvasRenderingContext2D;
}

function createCanvasQuad(width = W, height = H): CanvasQuad {
  const mk = () => {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    return c;
  };
  const photo = mk();
  const depth = mk();
  const normals = mk();
  const weather = mk();
  const pCtx = photo.getContext("2d")!;
  const dCtx = depth.getContext("2d")!;
  const nCtx = normals.getContext("2d")!;
  const wCtx = weather.getContext("2d")!;

  dCtx.fillStyle = "rgb(8, 8, 8)";
  dCtx.fillRect(0, 0, width, height);

  nCtx.fillStyle = normalColor(0, 0, 1);
  nCtx.fillRect(0, 0, width, height);

  wCtx.fillStyle = "rgb(12, 0, 255)";
  wCtx.fillRect(0, 0, width, height);

  return { photo, depth, normals, weather, pCtx, dCtx, nCtx, wCtx };
}

function normalColor(nx: number, ny: number, nz: number): string {
  const len = Math.hypot(nx, ny, nz) || 1;
  const x = nx / len;
  const y = ny / len;
  const z = nz / len;
  const r = Math.round(((1 - x) * 0.5) * 255);
  const g = Math.round(((1 + y) * 0.5) * 255);
  const b = Math.round(((1 + z) * 0.5) * 255);
  return `rgb(${r},${g},${b})`;
}

function depthGray(d01: number): string {
  const v = Math.max(0, Math.min(255, Math.round(d01 * 255)));
  return `rgb(${v},${v},${v})`;
}

function weatherRGB(perm: number, flex: number, sky: number): string {
  const r = Math.max(0, Math.min(255, Math.round(perm)));
  const g = Math.max(0, Math.min(255, Math.round(flex)));
  const b = Math.max(0, Math.min(255, Math.round(sky)));
  return `rgb(${r},${g},${b})`;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function fillPoly(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  fill: string | CanvasGradient
) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function addSubtleStoneGrain(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rand: () => number,
  count: number,
  alpha = 0.08
) {
  ctx.save();
  for (let i = 0; i < count; i++) {
    const px = x + rand() * w;
    const py = y + rand() * h;
    const sz = 1 + rand() * 3;
    ctx.fillStyle =
      rand() > 0.5
        ? `rgba(255,248,235,${alpha})`
        : `rgba(30,22,15,${alpha})`;
    ctx.fillRect(px, py, sz, sz);
  }
  ctx.restore();
}

function drawSunnySky(
  pCtx: CanvasRenderingContext2D,
  horizonY: number,
  warm = true
) {
  const skyGrad = pCtx.createLinearGradient(0, 0, 0, horizonY);
  if (warm) {
    skyGrad.addColorStop(0, "#1c67b2");
    skyGrad.addColorStop(0.55, "#5aa5e4");
    skyGrad.addColorStop(1, "#e2f0fc");
  } else {
    skyGrad.addColorStop(0, "#195aa2");
    skyGrad.addColorStop(0.6, "#66b0e8");
    skyGrad.addColorStop(1, "#e8f3fd");
  }
  pCtx.fillStyle = skyGrad;
  pCtx.fillRect(0, 0, W, horizonY);

  const sunGlow = pCtx.createRadialGradient(1040, 82, 12, 1040, 82, 260);
  sunGlow.addColorStop(0, "rgba(255, 252, 232, 0.96)");
  sunGlow.addColorStop(0.32, "rgba(255, 240, 195, 0.44)");
  sunGlow.addColorStop(1, "rgba(255, 240, 195, 0)");
  pCtx.fillStyle = sunGlow;
  pCtx.fillRect(720, 0, 560, horizonY);

  pCtx.save();
  pCtx.fillStyle = "rgba(255,255,255,0.48)";
  const clouds = [
    [220, 74, 120, 24],
    [300, 68, 85, 20],
    [680, 102, 135, 22],
    [765, 95, 90, 18],
  ];
  for (const [cx, cy, rx, ry] of clouds) {
    pCtx.beginPath();
    pCtx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    pCtx.fill();
  }
  pCtx.restore();
}

function drawLeafCluster(
  quad: CanvasQuad,
  cx: number,
  cy: number,
  radius: number,
  depth01: number,
  maxFlex: number,
  rand: () => number,
  palette: [string, string, string, string],
  skyExposure = 255
) {
  const { pCtx, dCtx, nCtx, wCtx } = quad;
  // Back shadow foliage pass first for realistic 3D depth
  const count = Math.round(radius * 2.2);
  for (let i = 0; i < count; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = Math.sqrt(rand()) * radius;
    const lx = cx + Math.cos(angle) * dist * 1.16;
    const ly = cy + Math.sin(angle) * dist * 0.86;
    const lr = 6 + rand() * 11;

    const heightRatio = Math.max(0.25, Math.min(1, (cy + radius - ly) / (radius * 2)));
    const flexVal = Math.round(maxFlex * (0.68 + 0.32 * heightRatio));

    const lit = (lx - cx) * 0.45 - (ly - cy) * 0.75 + (rand() - 0.5) * radius * 0.25;
    const colIdx =
      lit > radius * 0.28
        ? 0
        : lit > 0
          ? 1
          : lit > -radius * 0.25
            ? 2
            : 3;
    pCtx.fillStyle = palette[colIdx];
    pCtx.beginPath();
    pCtx.ellipse(lx, ly, lr, lr * 0.68, rand() * Math.PI, 0, Math.PI * 2);
    pCtx.fill();

    dCtx.fillStyle = depthGray(depth01 + (1 - dist / (radius + 1)) * 0.06);
    dCtx.beginPath();
    dCtx.arc(lx, ly, lr * 0.92, 0, Math.PI * 2);
    dCtx.fill();

    const nx = ((lx - cx) / (radius + 1)) * 0.68;
    const ny = (-(ly - cy) / (radius + 1)) * 0.72 + 0.35;
    nCtx.fillStyle = normalColor(nx, ny, 0.66);
    nCtx.beginPath();
    nCtx.arc(lx, ly, lr * 0.92, 0, Math.PI * 2);
    nCtx.fill();

    wCtx.fillStyle = weatherRGB(145, flexVal, skyExposure);
    wCtx.beginPath();
    wCtx.arc(lx, ly, lr * 0.96, 0, Math.PI * 2);
    wCtx.fill();
  }
}

/* ============================================================================
 * PRESET 1: Cobblestone Street & Cafe Awning (1280 x 720)
 * ============================================================================ */
function buildCobblestoneCafe(): ScenePreset {
  const q = createCanvasQuad();
  const { pCtx, dCtx, nCtx, wCtx } = q;
  const rand = seededRand(4211);

  drawSunnySky(pCtx, 345, true);

  // Distant sunlit European townhouse across street (x: 650..1280, y: 105..440)
  const bgWall = pCtx.createLinearGradient(650, 105, 1280, 440);
  bgWall.addColorStop(0, "#ebd0a7");
  bgWall.addColorStop(1, "#cca074");
  pCtx.fillStyle = bgWall;
  pCtx.fillRect(650, 108, 630, 332);
  addSubtleStoneGrain(pCtx, 650, 108, 630, 332, rand, 600, 0.06);

  dCtx.fillStyle = depthGray(0.24);
  dCtx.fillRect(650, 108, 630, 332);
  nCtx.fillStyle = normalColor(-0.18, 0.02, 0.98);
  nCtx.fillRect(650, 108, 630, 332);
  wCtx.fillStyle = weatherRGB(14, 0, 255);
  wCtx.fillRect(650, 108, 630, 332);

  // Terracotta barrel-tile roof on distant building (catches snow!)
  fillPoly(pCtx, [[644, 112], [1280, 112], [1280, 68], [670, 68]], "#b85337");
  pCtx.strokeStyle = "rgba(70, 24, 12, 0.25)";
  pCtx.lineWidth = 2;
  for (let rx = 668; rx < 1280; rx += 18) {
    pCtx.beginPath();
    pCtx.moveTo(rx, 68);
    pCtx.lineTo(rx - 12, 112);
    pCtx.stroke();
  }
  fillPoly(dCtx, [[644, 112], [1280, 112], [1280, 68], [670, 68]], depthGray(0.25));
  fillPoly(nCtx, [[644, 112], [1280, 112], [1280, 68], [670, 68]], normalColor(0, 0.80, 0.60));
  fillPoly(wCtx, [[644, 112], [1280, 112], [1280, 68], [670, 68]], weatherRGB(16, 0, 255));

  // Distant windows & wooden shutters
  for (let i = 0; i < 4; i++) {
    const wx = 720 + i * 134;
    const wy = 165;
    pCtx.fillStyle = "#2b3d4f";
    pCtx.fillRect(wx, wy, 56, 88);
    pCtx.fillStyle = "#7ba4cb";
    pCtx.fillRect(wx + 5, wy + 5, 21, 36);
    pCtx.fillRect(wx + 30, wy + 5, 21, 36);
    pCtx.fillRect(wx + 5, wy + 46, 21, 36);
    pCtx.fillRect(wx + 30, wy + 46, 21, 36);
    // Louvered sage shutters
    pCtx.fillStyle = "#486852";
    pCtx.fillRect(wx - 20, wy, 18, 88);
    pCtx.fillRect(wx + 58, wy, 18, 88);
    // Stone window sill (upward facing)
    pCtx.fillStyle = "#eee0c9";
    pCtx.fillRect(wx - 6, wy + 88, 68, 10);
    nCtx.fillStyle = normalColor(0, 0.88, 0.47);
    nCtx.fillRect(wx - 6, wy + 88, 68, 10);
  }

  // Right stone courtyard garden wall (x: 910..1280, y: 310..452)
  const wallG = pCtx.createLinearGradient(910, 310, 910, 452);
  wallG.addColorStop(0, "#d4bfa0");
  wallG.addColorStop(1, "#ad9575");
  pCtx.fillStyle = wallG;
  pCtx.fillRect(910, 315, 370, 137);
  addSubtleStoneGrain(pCtx, 910, 315, 370, 137, rand, 350, 0.08);
  // Wall top coping ledge (upward facing)
  pCtx.fillStyle = "#eadcc4";
  pCtx.fillRect(904, 302, 376, 16);
  dCtx.fillStyle = depthGray(0.42);
  dCtx.fillRect(904, 302, 376, 150);
  nCtx.fillStyle = normalColor(-0.30, 0.0, 0.95);
  nCtx.fillRect(910, 318, 370, 134);
  nCtx.fillStyle = normalColor(0, 0.92, 0.39);
  nCtx.fillRect(904, 302, 376, 16);
  wCtx.fillStyle = weatherRGB(15, 0, 255);
  wCtx.fillRect(904, 302, 376, 150);

  // ---- LEFT CAFE BUILDING FACADE (x: 0..665, y: 38..490) ----
  const cafeGrad = pCtx.createLinearGradient(0, 38, 665, 490);
  cafeGrad.addColorStop(0, "#f2d7aa");
  cafeGrad.addColorStop(0.55, "#deaa72");
  cafeGrad.addColorStop(1, "#c2844c");
  pCtx.fillStyle = cafeGrad;
  pCtx.fillRect(0, 42, 665, 450);
  addSubtleStoneGrain(pCtx, 0, 42, 665, 450, rand, 900, 0.07);

  // Architectural rusticated masonry horizontal lines
  pCtx.strokeStyle = "rgba(110, 68, 32, 0.14)";
  pCtx.lineWidth = 1.5;
  for (let y = 78; y < 480; y += 34) {
    pCtx.beginPath();
    pCtx.moveTo(0, y);
    pCtx.lineTo(665, y);
    pCtx.stroke();
  }

  const cafeD = dCtx.createLinearGradient(0, 0, 665, 0);
  cafeD.addColorStop(0, depthGray(0.68));
  cafeD.addColorStop(1, depthGray(0.45));
  dCtx.fillStyle = cafeD;
  dCtx.fillRect(0, 42, 665, 450);
  nCtx.fillStyle = normalColor(0.24, 0.0, 0.97);
  nCtx.fillRect(0, 42, 665, 450);
  wCtx.fillStyle = weatherRGB(14, 0, 255);
  wCtx.fillRect(0, 42, 665, 450);

  // Upper Stone Cornice Ledge on Cafe (catches snow!)
  pCtx.fillStyle = "#f4e6cc";
  pCtx.fillRect(0, 30, 675, 18);
  pCtx.fillStyle = "#b08458";
  pCtx.fillRect(0, 48, 675, 8);
  nCtx.fillStyle = normalColor(0.08, 0.92, 0.38);
  nCtx.fillRect(0, 30, 675, 18);
  wCtx.fillStyle = weatherRGB(14, 0, 255);
  wCtx.fillRect(0, 30, 675, 18);

  // Cafe Signboard ("CAFÉ ATMOS")
  pCtx.fillStyle = "#1d2936";
  pCtx.fillRect(118, 146, 438, 52);
  pCtx.strokeStyle = "#e8c27e";
  pCtx.lineWidth = 2.5;
  pCtx.strokeRect(123, 151, 428, 42);
  pCtx.fillStyle = "#fae7bc";
  pCtx.font = "bold 26px Georgia, serif";
  pCtx.textAlign = "center";
  pCtx.fillText("CAFÉ  ATMOS", 337, 181);

  // Warm interior French doors/windows tucked beneath awning
  for (let i = 0; i < 3; i++) {
    const wx = 128 + i * 144;
    const wy = 318;
    const winGrad = pCtx.createLinearGradient(wx, wy, wx, wy + 158);
    winGrad.addColorStop(0, "#311c10");
    winGrad.addColorStop(0.5, "#8f5624");
    winGrad.addColorStop(1, "#dc9e47");
    pCtx.fillStyle = winGrad;
    pCtx.fillRect(wx, wy, 114, 162);
    pCtx.strokeStyle = "#3a2113";
    pCtx.lineWidth = 6;
    pCtx.strokeRect(wx, wy, 114, 162);
    // Muntins
    pCtx.lineWidth = 2.5;
    pCtx.beginPath();
    pCtx.moveTo(wx + 57, wy);
    pCtx.lineTo(wx + 57, wy + 162);
    pCtx.moveTo(wx, wy + 82);
    pCtx.lineTo(wx + 114, wy + 82);
    pCtx.stroke();

    const lamp = pCtx.createRadialGradient(wx + 57, wy + 44, 2, wx + 57, wy + 44, 46);
    lamp.addColorStop(0, "rgba(255,246,208,0.95)");
    lamp.addColorStop(1, "rgba(255,190,90,0)");
    pCtx.fillStyle = lamp;
    pCtx.fillRect(wx, wy, 114, 105);

    // Sheltered windows under awning: B = 0!
    wCtx.fillStyle = weatherRGB(10, 0, 0);
    wCtx.fillRect(wx - 4, wy, 122, 166);
  }

  // ---- STREET & SIDEWALK GEOMETRY (y: 432..720) ----
  const gDepth = dCtx.createLinearGradient(0, 432, 0, H);
  gDepth.addColorStop(0, depthGray(0.32));
  gDepth.addColorStop(0.55, depthGray(0.68));
  gDepth.addColorStop(1, depthGray(0.98));
  dCtx.fillStyle = gDepth;
  dCtx.fillRect(0, 432, W, H - 432);

  // Sidewalk Patio Slab on left
  const sidewalkPts: Array<[number, number]> = [
    [0, 480],
    [665, 436],
    [704, 468],
    [618, 608],
    [0, 646],
  ];
  const swGrad = pCtx.createLinearGradient(0, 450, 620, 630);
  swGrad.addColorStop(0, "#dfcfb9");
  swGrad.addColorStop(1, "#c1ae95");
  fillPoly(pCtx, sidewalkPts, swGrad);

  // Crisp sidewalk paving stone joints
  pCtx.save();
  pCtx.beginPath();
  pCtx.moveTo(sidewalkPts[0][0], sidewalkPts[0][1]);
  for (let i = 1; i < sidewalkPts.length; i++) pCtx.lineTo(sidewalkPts[i][0], sidewalkPts[i][1]);
  pCtx.closePath();
  pCtx.clip();
  pCtx.strokeStyle = "rgba(85, 68, 48, 0.24)";
  pCtx.lineWidth = 1.5;
  for (let sx = 60; sx < 700; sx += 78) {
    pCtx.beginPath();
    pCtx.moveTo(sx, 435);
    pCtx.lineTo(sx - 45, 650);
    pCtx.stroke();
  }
  for (let sy = 472; sy < 645; sy += 42) {
    pCtx.beginPath();
    pCtx.moveTo(0, sy + 14);
    pCtx.lineTo(710, sy - 22);
    pCtx.stroke();
  }
  pCtx.restore();

  // Sidewalk gently slopes right toward the street gutter (ny = 0.87 so rainwater sheds cleanly)
  fillPoly(nCtx, sidewalkPts, normalColor(0.32, 0.87, 0.37));
  fillPoly(wCtx, sidewalkPts, weatherRGB(15, 0, 255));

  // ---- COBBLESTONE ROAD (Right & Foreground) ----
  const roadPts: Array<[number, number]> = [
    [665, 436],
    [1280, 432],
    [1280, 720],
    [0, 720],
    [0, 646],
    [618, 608],
    [704, 468],
  ];
  const roadGrad = pCtx.createLinearGradient(640, 432, 1020, 720);
  roadGrad.addColorStop(0, "#8d857d");
  roadGrad.addColorStop(0.5, "#746d66");
  roadGrad.addColorStop(1, "#5c5650");
  fillPoly(pCtx, roadPts, roadGrad);

  // Rich high-contrast cobblestone blocks with mortar & top sun bevels
  pCtx.save();
  pCtx.beginPath();
  pCtx.moveTo(roadPts[0][0], roadPts[0][1]);
  for (let i = 1; i < roadPts.length; i++) pCtx.lineTo(roadPts[i][0], roadPts[i][1]);
  pCtx.closePath();
  pCtx.clip();

  for (let row = 0; row < 30; row++) {
    const t = row / 29;
    const y = 434 + t * t * 290;
    const h = 5.5 + t * 15.5;
    const w = 16 + t * 38;
    const offset = (row % 2) * (w * 0.5);
    for (let x = -w; x < W + w; x += w + 2.5) {
      const shade = 104 + Math.floor(rand() * 44) - Math.floor(t * 14);
      const warmShift = Math.floor(rand() * 18) - 4;
      // Dark mortar gap background already visible between blocks
      pCtx.fillStyle = `rgb(${shade + warmShift}, ${shade + 4}, ${shade - 4})`;
      pCtx.fillRect(x + offset, y, w - 2.5, h - 2);
      // Sunlit top bevel
      pCtx.fillStyle = "rgba(255,244,226,0.22)";
      pCtx.fillRect(x + offset, y, w - 2.5, 1.8);
      // Lower stone shadow lip
      pCtx.fillStyle = "rgba(25,20,16,0.28)";
      pCtx.fillRect(x + offset, y + h - 3.5, w - 2.5, 1.6);
    }
  }
  pCtx.restore();

  // Cobblestone road slopes cleanly down-left toward the curb gutter (ny = 0.85 -> thin glistening wet film!)
  fillPoly(nCtx, roadPts, normalColor(-0.32, 0.85, 0.42));
  fillPoly(wCtx, roadPts, weatherRGB(14, 0, 255));

  // ---- LOCALIZED ORGANIC COBBLESTONE PUDDLE BASIN on right-center street ----
  // Multi-harmonic organic radius wobble creates a natural worn-stone puddle contour (not a geometric oval!)
  const basinCx = 960;
  const basinCy = 608;
  const basinRx = 185;
  const basinRy = 66;
  {
    const x0 = Math.floor(basinCx - basinRx);
    const y0 = Math.floor(basinCy - basinRy);
    const bw = Math.ceil(basinRx * 2);
    const bh = Math.ceil(basinRy * 2);
    const img = nCtx.getImageData(x0, y0, bw, bh);
    const d = img.data;
    for (let py = 0; py < bh; py++) {
      for (let px = 0; px < bw; px++) {
        const dx = (px - basinRx) / basinRx;
        const dy = (py - basinRy) / basinRy;
        const ang = Math.atan2(dy, dx);
        // Organic multi-lobe contour modulation
        const wobble =
          1.0 +
          0.16 * Math.sin(ang * 2.0 + 0.6) +
          0.11 * Math.cos(ang * 3.0 - 0.9) +
          0.07 * Math.sin(ang * 5.0 + 1.4);
        const r = Math.hypot(dx, dy) / wobble;
        if (r < 1.0) {
          const idx = (py * bw + px) * 4;
          let nx = 0;
          let ny = 0.99;
          let nz = 0.14;
          if (r > 0.56) {
            const k = ((r - 0.56) / 0.44) * 0.46;
            nx = -dx * k;
            ny = 0.90 - k * 0.16;
            nz = 0.12 - dy * k * 0.62;
          }
          const len = Math.hypot(nx, ny, nz) || 1;
          d[idx] = Math.round(((1 - nx / len) * 0.5) * 255);
          d[idx + 1] = Math.round(((1 + ny / len) * 0.5) * 255);
          d[idx + 2] = Math.round(((1 + nz / len) * 0.5) * 255);
          d[idx + 3] = 255;
        }
      }
    }
    nCtx.putImageData(img, x0, y0);
  }

  // ---- STONE CURB, GUTTER CHANNEL & CAST-IRON STORM DRAIN GRATE ----
  const gutterPts: Array<[number, number]> = [
    [676, 444],
    [720, 444],
    [652, 650],
    [588, 650],
  ];
  fillPoly(pCtx, gutterPts, "#59534d");
  // Gutter channels water briskly down toward the grate
  fillPoly(nCtx, gutterPts, normalColor(-0.12, 0.80, 0.59));

  // Crisp granite curbstone lip
  pCtx.strokeStyle = "#e7dac6";
  pCtx.lineWidth = 6;
  pCtx.beginPath();
  pCtx.moveTo(676, 444);
  pCtx.lineTo(614, 608);
  pCtx.lineTo(0, 646);
  pCtx.stroke();

  // Cast-iron Storm Drain Grate (R = 255 -> instant drainage!)
  const drainPts: Array<[number, number]> = [
    [606, 594],
    [670, 594],
    [655, 642],
    [586, 642],
  ];
  fillPoly(pCtx, drainPts, "#1c2024");
  pCtx.strokeStyle = "#525860";
  pCtx.lineWidth = 3.5;
  for (let i = 0; i < 6; i++) {
    const t = (i + 0.5) / 6;
    pCtx.beginPath();
    pCtx.moveTo(606 + t * 64, 596);
    pCtx.lineTo(586 + t * 69, 640);
    pCtx.stroke();
  }
  // Slightly wider intake apron on weather map so gutter stream drains cleanly into grate
  const drainIntakePts: Array<[number, number]> = [
    [598, 588],
    [678, 588],
    [664, 652],
    [576, 652],
  ];
  fillPoly(wCtx, drainIntakePts, weatherRGB(255, 0, 255));
  fillPoly(nCtx, drainIntakePts, normalColor(0, 0.95, 0.31));

  // ---- SHELTERED DRY PATIO UNDER CAFE AWNING (B = 0!) ----
  const shelterPts: Array<[number, number]> = [
    [56, 480],
    [612, 444],
    [565, 596],
    [34, 624],
  ];
  // Warm inviting sunlit shadow beneath the awning
  fillPoly(pCtx, shelterPts, "rgba(42, 26, 14, 0.18)");
  // STRICT B = 0 sheltered dry zone!
  fillPoly(wCtx, shelterPts, weatherRGB(14, 0, 0));

  // Parisian Bistro Tables & Wrought-Iron Chairs inside the dry sheltered patio
  for (const [tx, ty] of [[228, 524], [422, 508]]) {
    // Ground contact shadow
    pCtx.fillStyle = "rgba(22,14,8,0.26)";
    pCtx.beginPath();
    pCtx.ellipse(tx, ty + 44, 48, 13, 0, 0, Math.PI * 2);
    pCtx.fill();

    // Two café chairs flanking table
    for (const side of [-1, 1]) {
      const cx = tx + side * 46;
      const cy = ty + 16;
      pCtx.strokeStyle = "#222428";
      pCtx.lineWidth = 2.8;
      // Legs & curved backrest
      pCtx.beginPath();
      pCtx.moveTo(cx - 10, cy + 24);
      pCtx.lineTo(cx - 6, cy + 4);
      pCtx.lineTo(cx + 8, cy + 4);
      pCtx.lineTo(cx + 12, cy + 24);
      pCtx.stroke();
      pCtx.fillStyle = "#7c3024";
      pCtx.beginPath();
      pCtx.ellipse(cx, cy + 2, 14, 5, 0, 0, Math.PI * 2);
      pCtx.fill();
      pCtx.beginPath();
      pCtx.arc(cx + side * 10, cy - 10, 12, 0, Math.PI * 2);
      pCtx.stroke();
    }

    // Cast-iron table pedestal
    pCtx.strokeStyle = "#1f2226";
    pCtx.lineWidth = 5;
    pCtx.beginPath();
    pCtx.moveTo(tx, ty + 4);
    pCtx.lineTo(tx, ty + 42);
    pCtx.stroke();

    // Cream marble bistro tabletop with brass rim
    pCtx.fillStyle = "#f7f1e5";
    pCtx.beginPath();
    pCtx.ellipse(tx, ty, 44, 14, 0, 0, Math.PI * 2);
    pCtx.fill();
    pCtx.strokeStyle = "#c4a46a";
    pCtx.lineWidth = 2.5;
    pCtx.stroke();

    // Espresso cup accent on table
    pCtx.fillStyle = "#ffffff";
    pCtx.fillRect(tx - 10, ty - 7, 9, 8);
    pCtx.fillStyle = "#4b2c1a";
    pCtx.fillRect(tx - 9, ty - 7, 7, 2);

    // Table stays sheltered (B=0)
    wCtx.fillStyle = weatherRGB(12, 0, 0);
    wCtx.beginPath();
    wCtx.ellipse(tx, ty, 46, 16, 0, 0, Math.PI * 2);
    wCtx.fill();
  }

  // ---- STRIPED CAFE AWNING (x: 28..618, y: 214..326) ----
  const awningTop: Array<[number, number]> = [
    [60, 216],
    [612, 212],
    [580, 312],
    [26, 326],
  ];
  pCtx.save();
  pCtx.beginPath();
  pCtx.moveTo(awningTop[0][0], awningTop[0][1]);
  for (let i = 1; i < awningTop.length; i++) pCtx.lineTo(awningTop[i][0], awningTop[i][1]);
  pCtx.closePath();
  pCtx.clip();
  const stripes = 14;
  for (let s = 0; s < stripes; s++) {
    const t0 = s / stripes;
    const t1 = (s + 1) / stripes;
    const x0Top = 60 + t0 * (612 - 60);
    const x1Top = 60 + t1 * (612 - 60);
    const x0Bot = 26 + t0 * (580 - 26);
    const x1Bot = 26 + t1 * (580 - 26);
    fillPoly(
      pCtx,
      [[x0Top, 210], [x1Top, 210], [x1Bot, 328], [x0Bot, 328]],
      s % 2 === 0 ? "#b8282f" : "#f8f0e2"
    );
  }
  // Subtle sunlit sheen gradient across awning canvas
  const awnSheen = pCtx.createLinearGradient(0, 210, 0, 328);
  awnSheen.addColorStop(0, "rgba(255,255,255,0.16)");
  awnSheen.addColorStop(1, "rgba(0,0,0,0.14)");
  pCtx.fillStyle = awnSheen;
  pCtx.fillRect(20, 210, 600, 120);
  pCtx.restore();

  // Scalloped fabric valance (flexible in wind!)
  for (let s = 0; s < 14; s++) {
    const t0 = s / 14;
    const vx = 26 + t0 * (580 - 26);
    const vy = 326 - t0 * 14;
    pCtx.fillStyle = s % 2 === 0 ? "#951c22" : "#e5dac6";
    pCtx.beginPath();
    pCtx.arc(vx + 20, vy + 2, 20, 0, Math.PI);
    pCtx.fill();
    wCtx.fillStyle = weatherRGB(30, 175, 255);
    wCtx.beginPath();
    wCtx.arc(vx + 20, vy + 2, 20, 0, Math.PI);
    wCtx.fill();
  }

  fillPoly(dCtx, awningTop, depthGray(0.76));
  fillPoly(nCtx, awningTop, normalColor(0.16, 0.72, 0.67));
  fillPoly(wCtx, awningTop, weatherRGB(22, 65, 255));

  // ---- SWAYING POTTED OLIVE TREES & OVERHANGING GARDEN TREE (G = 230..245) ----
  // Left terracotta potted olive tree
  fillPoly(pCtx, [[38, 534], [108, 534], [98, 598], [48, 598]], "#b85c3a");
  fillPoly(dCtx, [[38, 534], [108, 534], [98, 598], [48, 598]], depthGray(0.80));
  fillPoly(wCtx, [[38, 534], [108, 534], [98, 598], [48, 598]], weatherRGB(15, 0, 255));
  pCtx.fillStyle = "#593e2a";
  pCtx.fillRect(66, 462, 13, 74);
  wCtx.fillStyle = weatherRGB(90, 45, 255);
  wCtx.fillRect(66, 462, 13, 74);
  drawLeafCluster(q, 72, 420, 72, 0.83, 236, rand, ["#82ad5e", "#5d8842", "#3e652c", "#26421b"]);

  // Center-right potted cafe tree near gutter
  fillPoly(pCtx, [[562, 492], [618, 492], [610, 542], [570, 542]], "#ab5232");
  fillPoly(dCtx, [[562, 492], [618, 492], [610, 542], [570, 542]], depthGray(0.68));
  fillPoly(wCtx, [[562, 492], [618, 492], [610, 542], [570, 542]], weatherRGB(15, 0, 255));
  pCtx.fillStyle = "#593e2a";
  pCtx.fillRect(584, 422, 12, 72);
  wCtx.fillStyle = weatherRGB(90, 50, 255);
  wCtx.fillRect(584, 422, 12, 72);
  drawLeafCluster(q, 590, 386, 62, 0.72, 232, rand, ["#84b260", "#5f8c44", "#40682d", "#28451c"]);

  // Lush overhanging sunlit tree over right garden wall
  pCtx.fillStyle = "#523927";
  pCtx.fillRect(1135, 190, 30, 128);
  wCtx.fillStyle = weatherRGB(90, 55, 255);
  wCtx.fillRect(1135, 190, 30, 128);
  drawLeafCluster(q, 1130, 186, 132, 0.56, 242, rand, ["#90be5d", "#669841", "#416d2b", "#264819"]);
  drawLeafCluster(q, 1012, 238, 88, 0.54, 238, rand, ["#96c462", "#6b9d44", "#46732f", "#2a4c1c"]);

  return {
    id: "cobblestone-cafe",
    name: "Cobblestone Street & Cafe Awning",
    shortName: "Cafe Street",
    description:
      "Sloped stone street draining to a cast-iron storm grate, bone-dry sheltered patio under the striped awning (B=0), localized cobblestone puddle basin, and swaying olive trees (G=236).",
    photoPng: q.photo.toDataURL("image/png"),
    depthPng: q.depth.toDataURL("image/png"),
    normalsPng: q.normals.toDataURL("image/png"),
    weatherPng: q.weather.toDataURL("image/png"),
    width: W,
    height: H,
  };
}

/* ============================================================================
 * PRESET 2: Hillside Park & Stone Stairs (1280 x 720)
 * ============================================================================ */
function buildHillsideStairs(): ScenePreset {
  const q = createCanvasQuad();
  const { pCtx, dCtx, nCtx, wCtx } = q;
  const rand = seededRand(8827);

  drawSunnySky(pCtx, 280, false);

  const ridgePts: Array<[number, number]> = [
    [0, 286],
    [175, 198],
    [400, 244],
    [640, 180],
    [888, 228],
    [1112, 185],
    [1280, 234],
    [1280, 302],
    [0, 302],
  ];
  fillPoly(pCtx, ridgePts, "#7ba3c4");
  fillPoly(dCtx, ridgePts, depthGray(0.14));
  fillPoly(nCtx, ridgePts, normalColor(0, 0.35, 0.93));
  fillPoly(wCtx, ridgePts, weatherRGB(150, 0, 255));

  const hillDepth = dCtx.createLinearGradient(0, 252, 0, H);
  hillDepth.addColorStop(0, depthGray(0.26));
  hillDepth.addColorStop(0.55, depthGray(0.64));
  hillDepth.addColorStop(1, depthGray(0.98));
  dCtx.fillStyle = hillDepth;
  dCtx.fillRect(0, 252, W, H - 252);

  // Permeable grassy banks angling inward toward stairs
  const leftGrass: Array<[number, number]> = [
    [0, 252],
    [544, 252],
    [388, 628],
    [0, 656],
  ];
  const lgGrad = pCtx.createLinearGradient(0, 252, 520, 628);
  lgGrad.addColorStop(0, "#7cb24e");
  lgGrad.addColorStop(0.55, "#5c9236");
  lgGrad.addColorStop(1, "#447227");
  fillPoly(pCtx, leftGrass, lgGrad);
  fillPoly(nCtx, leftGrass, normalColor(0.46, 0.77, 0.44));
  fillPoly(wCtx, leftGrass, weatherRGB(178, 120, 255));

  const rightGrass: Array<[number, number]> = [
    [736, 252],
    [1280, 252],
    [1280, 656],
    [892, 628],
  ];
  const rgGrad = pCtx.createLinearGradient(1280, 252, 760, 628);
  rgGrad.addColorStop(0, "#85ba54");
  rgGrad.addColorStop(0.55, "#61983a");
  rgGrad.addColorStop(1, "#49792b");
  fillPoly(pCtx, rightGrass, rgGrad);
  fillPoly(nCtx, rightGrass, normalColor(-0.46, 0.77, 0.44));
  fillPoly(wCtx, rightGrass, weatherRGB(178, 120, 255));

  pCtx.save();
  for (let i = 0; i < 850; i++) {
    const isLeft = i % 2 === 0;
    const gx = isLeft ? rand() * 470 : 810 + rand() * 470;
    const gy = 268 + rand() * 365;
    pCtx.strokeStyle = rand() > 0.5 ? "rgba(176,222,114,0.44)" : "rgba(48,86,28,0.42)";
    pCtx.lineWidth = 1.6;
    pCtx.beginPath();
    pCtx.moveTo(gx, gy);
    pCtx.lineTo(gx + (rand() - 0.5) * 9, gy - 8 - rand() * 9);
    pCtx.stroke();
  }
  pCtx.restore();

  // Bottom Stone Landing Plaza with a central flat puddle depression at the foot of the stairs
  const plazaPts: Array<[number, number]> = [
    [0, 646],
    [388, 618],
    [892, 618],
    [1280, 646],
    [1280, 720],
    [0, 720],
  ];
  const pzGrad = pCtx.createLinearGradient(0, 618, 0, 720);
  pzGrad.addColorStop(0, "#bab4a8");
  pzGrad.addColorStop(1, "#969085");
  fillPoly(pCtx, plazaPts, pzGrad);
  pCtx.strokeStyle = "rgba(65,60,55,0.28)";
  pCtx.lineWidth = 1.6;
  for (let x = 90; x < W; x += 116) {
    pCtx.beginPath();
    pCtx.moveTo(x, 620);
    pCtx.lineTo(x + (x - 640) * 0.24, 720);
    pCtx.stroke();
  }
  fillPoly(nCtx, plazaPts, normalColor(0, 0.88, 0.47));
  fillPoly(wCtx, plazaPts, weatherRGB(14, 0, 255));

  // Flat recessed landing pool directly at the foot of the staircase (ny = 0.99)
  nCtx.fillStyle = normalColor(0, 0.99, 0.14);
  nCtx.beginPath();
  nCtx.ellipse(640, 668, 225, 36, 0, 0, Math.PI * 2);
  nCtx.fill();

  // Monumental 11-step Stone Staircase
  const numSteps = 11;
  for (let i = 0; i < numSteps; i++) {
    const t0 = i / numSteps;
    const t1 = (i + 1) / numSteps;
    const yTop = 256 + Math.pow(t0, 1.32) * 364;
    const yBot = 256 + Math.pow(t1, 1.32) * 364;
    const stepH = yBot - yTop;
    const treadH = stepH * 0.54;

    const halfW0 = 96 + t0 * 156;
    const halfW1 = 96 + t1 * 156;
    const halfWMid = (halfW0 + halfW1) * 0.52;

    const treadPts: Array<[number, number]> = [
      [640 - halfW0, yTop],
      [640 + halfW0, yTop],
      [640 + halfWMid, yTop + treadH],
      [640 - halfWMid, yTop + treadH],
    ];
    const treadShade = Math.round(214 - t0 * 24);
    fillPoly(pCtx, treadPts, `rgb(${treadShade},${treadShade - 6},${treadShade - 14})`);
    fillPoly(nCtx, treadPts, normalColor(0, 0.84, 0.54));
    fillPoly(wCtx, treadPts, weatherRGB(16, 0, 255));

    const riserPts: Array<[number, number]> = [
      [640 - halfWMid, yTop + treadH],
      [640 + halfWMid, yTop + treadH],
      [640 + halfW1, yBot],
      [640 - halfW1, yBot],
    ];
    const riserShade = Math.round(140 - t0 * 22);
    fillPoly(pCtx, riserPts, `rgb(${riserShade},${riserShade - 5},${riserShade - 12})`);
    fillPoly(nCtx, riserPts, normalColor(0, 0.04, 0.99));
    fillPoly(wCtx, riserPts, weatherRGB(16, 0, 210));
  }

  // Carved Stone Balustrades
  const leftWallTop: Array<[number, number]> = [[522, 252], [548, 252], [400, 618], [352, 618]];
  const leftWallSide: Array<[number, number]> = [[522, 252], [352, 618], [352, 650], [522, 276]];
  fillPoly(pCtx, leftWallSide, "#9a9285");
  fillPoly(pCtx, leftWallTop, "#dcd5c8");
  fillPoly(nCtx, leftWallSide, normalColor(-0.85, 0.1, 0.52));
  fillPoly(nCtx, leftWallTop, normalColor(0, 0.88, 0.47));
  fillPoly(wCtx, leftWallSide, weatherRGB(15, 0, 255));
  fillPoly(wCtx, leftWallTop, weatherRGB(15, 0, 255));

  const rightWallTop: Array<[number, number]> = [[732, 252], [758, 252], [928, 618], [880, 618]];
  const rightWallSide: Array<[number, number]> = [[758, 252], [928, 618], [928, 650], [758, 276]];
  fillPoly(pCtx, rightWallSide, "#8f887c");
  fillPoly(pCtx, rightWallTop, "#dfd8cb");
  fillPoly(nCtx, rightWallSide, normalColor(0.85, 0.1, 0.52));
  fillPoly(nCtx, rightWallTop, normalColor(0, 0.88, 0.47));
  fillPoly(wCtx, rightWallSide, weatherRGB(15, 0, 255));
  fillPoly(wCtx, rightWallTop, weatherRGB(15, 0, 255));

  const drawPine = (bx: number, by: number, scale: number, depth01: number) => {
    pCtx.fillStyle = "rgba(22, 34, 18, 0.34)";
    pCtx.beginPath();
    pCtx.ellipse(bx, by + 10, 88 * scale, 24 * scale, 0, 0, Math.PI * 2);
    pCtx.fill();
    wCtx.fillStyle = weatherRGB(172, 50, 12);
    wCtx.beginPath();
    wCtx.ellipse(bx, by + 10, 82 * scale, 22 * scale, 0, 0, Math.PI * 2);
    wCtx.fill();

    const tw = 26 * scale;
    const th = 250 * scale;
    pCtx.fillStyle = "#593b27";
    pCtx.fillRect(bx - tw * 0.5, by - th, tw, th + 12);
    dCtx.fillStyle = depthGray(depth01);
    dCtx.fillRect(bx - tw * 0.5, by - th, tw, th + 12);
    wCtx.fillStyle = weatherRGB(100, 25, 180);
    wCtx.fillRect(bx - tw * 0.5, by - th, tw, th + 12);

    for (let tier = 0; tier < 5; tier++) {
      const ty = by - (74 + tier * 48) * scale;
      const tierW = (144 - tier * 20) * scale;
      const tierH = 66 * scale;
      const flex = Math.round(216 + tier * 8);

      const pts: Array<[number, number]> = [
        [bx, ty - tierH],
        [bx + tierW, ty + 16 * scale],
        [bx + tierW * 0.42, ty + 2 * scale],
        [bx, ty + 18 * scale],
        [bx - tierW * 0.42, ty + 2 * scale],
        [bx - tierW, ty + 16 * scale],
      ];
      const pineGrad = pCtx.createLinearGradient(bx - tierW, ty - tierH, bx + tierW, ty + 18);
      pineGrad.addColorStop(0, "#1d4528");
      pineGrad.addColorStop(0.55, "#2f6539");
      pineGrad.addColorStop(1, "#4c874a");
      fillPoly(pCtx, pts, pineGrad);
      fillPoly(dCtx, pts, depthGray(depth01 + 0.05));
      fillPoly(nCtx, pts, normalColor(0, 0.72, 0.69));
      fillPoly(wCtx, pts, weatherRGB(145, flex, 255));
    }
  };

  drawPine(150, 468, 1.18, 0.68);
  drawPine(342, 360, 0.82, 0.45);
  drawPine(1132, 476, 1.20, 0.72);
  drawPine(950, 350, 0.80, 0.44);

  return {
    id: "hillside-stairs",
    name: "Hillside Park & Stone Stairs",
    shortName: "Hillside Stairs",
    description:
      "Steep stone staircase where snow pillows strictly on treads and water cascades to the lower plaza pool, flanked by permeable grassy banks (R=178) and swaying pines (G=240).",
    photoPng: q.photo.toDataURL("image/png"),
    depthPng: q.depth.toDataURL("image/png"),
    normalsPng: q.normals.toDataURL("image/png"),
    weatherPng: q.weather.toDataURL("image/png"),
    width: W,
    height: H,
  };
}

/* ============================================================================
 * PRESET 3: Modern Glass Courtyard (1280 x 720)
 * ============================================================================ */
function buildGlassCourtyard(): ScenePreset {
  const q = createCanvasQuad();
  const { pCtx, dCtx, nCtx, wCtx } = q;
  const rand = seededRand(9903);

  drawSunnySky(pCtx, 260, false);

  // Background glass curtain-wall pavilion
  const glassGrad = pCtx.createLinearGradient(300, 88, 1280, 450);
  glassGrad.addColorStop(0, "#4c7ea8");
  glassGrad.addColorStop(0.45, "#82b6da");
  glassGrad.addColorStop(0.75, "#3a5a78");
  glassGrad.addColorStop(1, "#25374c");
  pCtx.fillStyle = glassGrad;
  pCtx.fillRect(300, 98, 980, 355);

  fillPoly(pCtx, [[425, 98], [650, 98], [488, 453], [338, 453]], "rgba(232,246,255,0.22)");
  fillPoly(pCtx, [[800, 98], [950, 98], [775, 453], [675, 453]], "rgba(255,255,255,0.16)");

  pCtx.strokeStyle = "#1b2430";
  pCtx.lineWidth = 4.5;
  for (let x = 300; x <= 1280; x += 122) {
    pCtx.beginPath();
    pCtx.moveTo(x, 98);
    pCtx.lineTo(x, 453);
    pCtx.stroke();
  }
  for (let y = 98; y <= 450; y += 88) {
    pCtx.beginPath();
    pCtx.moveTo(300, y);
    pCtx.lineTo(1280, y);
    pCtx.stroke();
  }

  pCtx.fillStyle = "#dde1e6";
  pCtx.fillRect(294, 80, 986, 20);
  dCtx.fillStyle = depthGray(0.32);
  dCtx.fillRect(294, 80, 986, 373);
  nCtx.fillStyle = normalColor(0, 0, 1);
  nCtx.fillRect(294, 100, 986, 353);
  nCtx.fillStyle = normalColor(0, 0.94, 0.34);
  nCtx.fillRect(294, 80, 986, 20);
  wCtx.fillStyle = weatherRGB(10, 0, 255);
  wCtx.fillRect(294, 80, 986, 373);

  // Architectural Concrete Plaza (gentle drainage grade ny = 0.87 so plaza stays wet & crisp!)
  const pDepth = dCtx.createLinearGradient(0, 444, 0, H);
  pDepth.addColorStop(0, depthGray(0.34));
  pDepth.addColorStop(0.55, depthGray(0.68));
  pDepth.addColorStop(1, depthGray(0.98));
  dCtx.fillStyle = pDepth;
  dCtx.fillRect(0, 444, W, H - 444);

  const plazaGrad = pCtx.createLinearGradient(0, 444, 0, H);
  plazaGrad.addColorStop(0, "#d2d6dc");
  plazaGrad.addColorStop(0.5, "#bbc1c8");
  plazaGrad.addColorStop(1, "#a4abb3");
  pCtx.fillStyle = plazaGrad;
  pCtx.fillRect(0, 444, W, H - 444);
  addSubtleStoneGrain(pCtx, 0, 444, W, H - 444, rand, 1200, 0.05);

  pCtx.strokeStyle = "rgba(60, 68, 78, 0.25)";
  pCtx.lineWidth = 1.6;
  for (let i = -3; i <= 8; i++) {
    pCtx.beginPath();
    pCtx.moveTo(275 + i * 118, 444);
    pCtx.lineTo(125 + i * 194, 720);
    pCtx.stroke();
  }
  for (const y of [478, 526, 590, 666]) {
    pCtx.beginPath();
    pCtx.moveTo(0, y);
    pCtx.lineTo(W, y);
    pCtx.stroke();
  }

  nCtx.fillStyle = normalColor(-0.08, 0.87, 0.48);
  nCtx.fillRect(0, 444, W, H - 444);
  wCtx.fillStyle = weatherRGB(12, 0, 255);
  wCtx.fillRect(0, 444, W, H - 444);

  // ---- CENTRAL RECESSED REFLECTING BASIN (Flat ny = 0.99 -> dramatic mirror puddle!) ----
  const outerRim: Array<[number, number]> = [
    [525, 520],
    [1030, 520],
    [1100, 672],
    [456, 672],
  ];
  const innerFloor: Array<[number, number]> = [
    [560, 540],
    [996, 540],
    [1048, 650],
    [508, 650],
  ];
  fillPoly(pCtx, outerRim, "#8f97a1");
  fillPoly(pCtx, innerFloor, "#77808c");
  pCtx.strokeStyle = "#565e69";
  pCtx.lineWidth = 2.2;
  pCtx.beginPath();
  pCtx.moveTo(innerFloor[0][0], innerFloor[0][1]);
  for (let i = 1; i < innerFloor.length; i++) pCtx.lineTo(innerFloor[i][0], innerFloor[i][1]);
  pCtx.closePath();
  pCtx.stroke();

  fillPoly(nCtx, [outerRim[0], innerFloor[0], innerFloor[3], outerRim[3]], normalColor(0.54, 0.76, 0.36));
  fillPoly(nCtx, [outerRim[1], outerRim[2], innerFloor[2], innerFloor[1]], normalColor(-0.54, 0.76, 0.36));
  fillPoly(nCtx, [outerRim[0], outerRim[1], innerFloor[1], innerFloor[0]], normalColor(0, 0.74, 0.67));
  fillPoly(nCtx, [innerFloor[3], innerFloor[2], outerRim[2], outerRim[3]], normalColor(0, 0.85, -0.52));
  fillPoly(nCtx, innerFloor, normalColor(0, 0.99, 0.14));
  fillPoly(wCtx, outerRim, weatherRGB(8, 0, 255));

  // Linear stainless drain slot (R = 255)
  const slotDrain: Array<[number, number]> = [
    [406, 456],
    [428, 456],
    [370, 670],
    [344, 670],
  ];
  fillPoly(pCtx, slotDrain, "#323840");
  fillPoly(wCtx, slotDrain, weatherRGB(255, 0, 255));

  // Cantilevered Covered Walkway (Sheltered B = 0 beneath!)
  const walkwayFloor: Array<[number, number]> = [
    [0, 448],
    [398, 448],
    [336, 664],
    [0, 664],
  ];
  fillPoly(pCtx, walkwayFloor, "rgba(22, 30, 42, 0.30)");
  fillPoly(wCtx, walkwayFloor, weatherRGB(12, 0, 0));

  fillPoly(pCtx, [[0, 196], [300, 196], [300, 448], [0, 448]], "#8e959e");
  fillPoly(dCtx, [[0, 196], [300, 196], [300, 448], [0, 448]], depthGray(0.45));
  fillPoly(nCtx, [[0, 196], [300, 196], [300, 448], [0, 448]], normalColor(0.35, 0, 0.94));
  fillPoly(wCtx, [[0, 196], [300, 196], [300, 448], [0, 448]], weatherRGB(12, 0, 0));

  const undersidePts: Array<[number, number]> = [
    [0, 212],
    [416, 212],
    [344, 254],
    [0, 254],
  ];
  fillPoly(pCtx, undersidePts, "#3e4650");
  fillPoly(dCtx, undersidePts, depthGray(0.68));
  fillPoly(nCtx, undersidePts, normalColor(0, -0.88, 0.47));
  fillPoly(wCtx, undersidePts, weatherRGB(12, 0, 0));

  for (const lx of [98, 218, 322]) {
    const glow = pCtx.createRadialGradient(lx, 232, 3, lx, 232, 32);
    glow.addColorStop(0, "rgba(255, 240, 200, 0.95)");
    glow.addColorStop(1, "rgba(255, 210, 140, 0)");
    pCtx.fillStyle = glow;
    pCtx.fillRect(lx - 32, 208, 64, 48);
  }

  for (const [cx, cy1, cy2, d01] of [
    [385, 224, 464, 0.56],
    [338, 240, 614, 0.78],
  ]) {
    pCtx.fillStyle = "#222933";
    pCtx.fillRect(cx - 8, cy1, 16, cy2 - cy1);
    dCtx.fillStyle = depthGray(d01);
    dCtx.fillRect(cx - 8, cy1, 16, cy2 - cy1);
    nCtx.fillStyle = normalColor(0.2, 0, 0.98);
    nCtx.fillRect(cx - 8, cy1, 16, cy2 - cy1);
    wCtx.fillStyle = weatherRGB(10, 0, 0);
    wCtx.fillRect(cx - 8, cy1, 16, cy2 - cy1);
  }

  const canopyTop: Array<[number, number]> = [
    [0, 170],
    [432, 170],
    [416, 212],
    [0, 212],
  ];
  fillPoly(pCtx, canopyTop, "#dfe3e9");
  fillPoly(dCtx, canopyTop, depthGray(0.72));
  fillPoly(nCtx, canopyTop, normalColor(0.05, 0.92, 0.39));
  fillPoly(wCtx, canopyTop, weatherRGB(12, 0, 255));

  // Bamboo planter & swaying exhibition banner
  pCtx.fillStyle = "#565e68";
  pCtx.fillRect(1068, 474, 202, 64);
  pCtx.fillStyle = "#6c7580";
  pCtx.fillRect(1062, 465, 214, 14);
  pCtx.fillStyle = "#4f3e2e";
  pCtx.fillRect(1078, 468, 184, 9);
  dCtx.fillStyle = depthGray(0.65);
  dCtx.fillRect(1062, 465, 214, 73);
  nCtx.fillStyle = normalColor(-0.2, 0.1, 0.97);
  nCtx.fillRect(1068, 479, 202, 59);
  nCtx.fillStyle = normalColor(0, 0.95, 0.3);
  nCtx.fillRect(1062, 465, 214, 14);
  wCtx.fillStyle = weatherRGB(14, 0, 255);
  wCtx.fillRect(1062, 465, 214, 73);
  wCtx.fillStyle = weatherRGB(175, 0, 255);
  wCtx.fillRect(1078, 468, 184, 9);

  for (let b = 0; b < 9; b++) {
    const bx = 1094 + b * 19 + (rand() - 0.5) * 7;
    const topY = 208 + rand() * 96;
    pCtx.strokeStyle = "#6f9a44";
    pCtx.lineWidth = 4.5;
    pCtx.beginPath();
    pCtx.moveTo(bx, 470);
    pCtx.quadraticCurveTo(bx + 10, (470 + topY) * 0.5, bx + 5, topY);
    pCtx.stroke();
    wCtx.strokeStyle = weatherRGB(120, 210, 255);
    wCtx.lineWidth = 7;
    wCtx.beginPath();
    wCtx.moveTo(bx, 470);
    pCtx.quadraticCurveTo(bx + 10, (470 + topY) * 0.5, bx + 5, topY);
    wCtx.stroke();
  }
  drawLeafCluster(q, 1165, 276, 108, 0.68, 242, rand, ["#8ec45d", "#639c41", "#3e7028", "#274a18"]);

  // Architectural exhibition banner (G = 244)
  pCtx.fillStyle = "#2c3440";
  pCtx.fillRect(932, 186, 6, 268);
  const bannerPts: Array<[number, number]> = [
    [938, 196],
    [1008, 196],
    [1008, 348],
    [938, 348],
  ];
  fillPoly(pCtx, bannerPts, "#0ea5e9");
  pCtx.fillStyle = "#f0f9ff";
  pCtx.font = "bold 16px sans-serif";
  pCtx.textAlign = "center";
  pCtx.fillText("ATMOS", 973, 252);
  pCtx.fillText("LAB", 973, 274);
  fillPoly(dCtx, bannerPts, depthGray(0.55));
  fillPoly(nCtx, bannerPts, normalColor(0, 0, 1));
  fillPoly(wCtx, bannerPts, weatherRGB(20, 244, 255));

  return {
    id: "glass-courtyard",
    name: "Modern Glass Courtyard",
    shortName: "Glass Courtyard",
    description:
      "Flat concrete plaza with a central recessed reflecting basin for mirror puddles, a bone-dry cantilevered walkway (B=0), and swaying bamboo & banner.",
    photoPng: q.photo.toDataURL("image/png"),
    depthPng: q.depth.toDataURL("image/png"),
    normalsPng: q.normals.toDataURL("image/png"),
    weatherPng: q.weather.toDataURL("image/png"),
    width: W,
    height: H,
  };
}

let cachedPresets: ScenePreset[] | null = null;

export function getMockPresets(): ScenePreset[] {
  if (typeof document === "undefined") return [];
  if (!cachedPresets) {
    cachedPresets = [
      buildCobblestoneCafe(),
      buildHillsideStairs(),
      buildGlassCourtyard(),
    ];
  }
  return cachedPresets;
}

export async function estimateMockMapsFromPhoto(
  photoDataUrl: string
): Promise<PerceivedMaps & { width: number; height: number; normalizedPhotoPng: string }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = photoDataUrl;
  });

  const maxW = 1280;
  const maxH = 720;
  const scale = Math.min(maxW / img.width, maxH / img.height, 1);
  const w = Math.max(256, Math.round(img.width * scale));
  const h = Math.max(160, Math.round(img.height * scale));

  const q = createCanvasQuad(w, h);
  q.pCtx.drawImage(img, 0, 0, w, h);

  const src = q.pCtx.getImageData(0, 0, w, h).data;
  const dImg = q.dCtx.createImageData(w, h);
  const nImg = q.nCtx.createImageData(w, h);
  const wImg = q.wCtx.createImageData(w, h);

  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    lum[i] = (0.299 * src[o] + 0.587 * src[o + 1] + 0.114 * src[o + 2]) / 255;
  }

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const o = idx * 4;
      const r = src[o];
      const g = src[o + 1];
      const b = src[o + 2];
      const l = lum[idx];

      const isSky = v < 0.52 && b > r + 12 && l > 0.48;
      const greenExcess = g - Math.max(r, b);
      const isFoliage = greenExcess > 8 && g > 50;
      const groundFactor = Math.max(0, Math.min(1, (v - 0.44) / 0.24));

      const depth01 = isSky ? 0.04 : Math.max(0.12, Math.min(0.98, v * 0.85 + 0.12 - l * 0.08));
      const dv = Math.round(depth01 * 255);
      dImg.data[o] = dv;
      dImg.data[o + 1] = dv;
      dImg.data[o + 2] = dv;
      dImg.data[o + 3] = 255;

      const gx = x > 0 && x < w - 1 ? lum[idx + 1] - lum[idx - 1] : 0;
      const gy = y > 0 && y < h - 1 ? lum[idx + w] - lum[idx - w] : 0;

      let nx = -gx * 1.4;
      let ny = isSky ? 0.0 : groundFactor * 0.88 + (isFoliage ? 0.35 : 0.05) - gy * 0.9;
      let nz = isSky ? 1.0 : Math.max(0.2, 1.0 - groundFactor * 0.58);
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      nImg.data[o] = Math.round(((1 - nx) * 0.5) * 255);
      nImg.data[o + 1] = Math.round(((1 + ny) * 0.5) * 255);
      nImg.data[o + 2] = Math.round(((1 + nz) * 0.5) * 255);
      nImg.data[o + 3] = 255;

      let perm = 14;
      if (isFoliage) {
        perm = 165;
      } else if (v > 0.55 && l < 0.14) {
        perm = 235;
      } else if (r > g + 18 && g > b + 10 && v > 0.5) {
        perm = 145;
      }

      let flex = 0;
      if (isFoliage) {
        flex = v < 0.62 ? 230 : 125;
      }

      let sky = 255;
      if (!isSky && v > 0.25 && v < 0.78 && l < 0.16 && !isFoliage) {
        sky = 18;
      }

      wImg.data[o] = perm;
      wImg.data[o + 1] = flex;
      wImg.data[o + 2] = sky;
      wImg.data[o + 3] = 255;
    }
  }

  q.dCtx.putImageData(dImg, 0, 0);
  q.nCtx.putImageData(nImg, 0, 0);
  q.wCtx.putImageData(wImg, 0, 0);

  return {
    normalizedPhotoPng: q.photo.toDataURL("image/png"),
    depthPng: q.depth.toDataURL("image/png"),
    normalsPng: q.normals.toDataURL("image/png"),
    weatherPng: q.weather.toDataURL("image/png"),
    width: w,
    height: h,
  };
}
