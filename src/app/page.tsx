"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CloudLightning,
  CloudRain,
  Droplets,
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  Layers,
  RotateCcw,
  Snowflake,
  Sparkles,
  Upload,
  Wind,
} from "lucide-react";
import { estimateMockMapsFromPhoto, getMockPresets } from "@/lib/mock-presets";
import type {
  PerceptionSource,
  ScenePreset,
  TelemetryStats,
  WeatherMode,
  XRayLayer,
} from "@/lib/types";
import { WeatherEngine } from "@/lib/weather-engine";

const XRAY_LAYERS: Array<{ id: XRayLayer; label: string; short: string; legend: string }> = [
  {
    id: "live",
    label: "Live Weather",
    short: "Live Weather",
    legend: "Real-time 60 FPS hydrology, snowpack & wind sway",
  },
  {
    id: "permeability",
    label: "Permeability (R)",
    short: "Permeability (R)",
    legend: "Navy: Impermeable (<20) • Green/Amber: Soil (~160) • Cyan: Storm Drain (255)",
  },
  {
    id: "windFlex",
    label: "Wind Flex (G)",
    short: "Wind Flex (G)",
    legend: "Dark: Rigid Stone/Walls (0) • Neon Green: Flexible Foliage & Fabric (>200)",
  },
  {
    id: "openSky",
    label: "Open-Sky (B)",
    short: "Open-Sky (B)",
    legend: "Cyan: Open Sky (255) • Crimson: Sheltered Dry Zone under Awnings/Roofs (0)",
  },
  {
    id: "depth",
    label: "Depth",
    short: "Depth",
    legend: "Metric Depth Map — Bright White: Near • Deep Indigo/Black: Far",
  },
  {
    id: "normals",
    label: "Normals",
    short: "Normals",
    legend: "Camera-Space Surface Normals — Green-Up: Horizontal • Blue: Vertical",
  },
];

export default function AtmosStudioPage() {
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<WeatherEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [presets, setPresets] = useState<ScenePreset[]>([]);
  const [activeSceneId, setActiveSceneId] = useState<string>("cobblestone-cafe");
  const [customPhoto, setCustomPhoto] = useState<{
    name: string;
    dataUrl: string;
    mimeType: string;
  } | null>(null);

  // Perception mode
  const [perceptionSource, setPerceptionSource] = useState<PerceptionSource>("mock");
  const [apiKey, setApiKey] = useState<string>("");
  const [showKeyInput, setShowKeyInput] = useState<boolean>(false);
  const [isPerceiving, setIsPerceiving] = useState<boolean>(false);
  const [perceiveError, setPerceiveError] = useState<string | null>(null);
  const [activeMapsSource, setActiveMapsSource] = useState<"mock" | "live">("mock");

  // Simulation controls
  const [mode, setMode] = useState<WeatherMode>("rain");
  const [intensity, setIntensity] = useState<number>(0.72);
  const [windStrength, setWindStrength] = useState<number>(0.36);
  const [accumulation, setAccumulation] = useState<number>(0.70);
  const [layer, setLayer] = useState<XRayLayer>("live");
  const [pourActive, setPourActive] = useState<boolean>(true);
  const [isPouringNow, setIsPouringNow] = useState<boolean>(false);
  const [cleanCapture, setCleanCapture] = useState<boolean>(false);

  // Live telemetry
  const [telemetry, setTelemetry] = useState<TelemetryStats>({
    fps: 60,
    wetCoverage: 0,
    puddleCoverage: 0,
    snowCoverage: 0,
    drainedVolume: 0,
  });

  // Track currently displayed photo for "Run Live API on Current Scene"
  const currentPhotoRef = useRef<{ dataUrl: string; mimeType: string } | null>(null);

  // Initialize procedural mock presets & WebGL2/Canvas WeatherEngine
  useEffect(() => {
    const generated = getMockPresets();
    setPresets(generated);

    if (!glCanvasRef.current || !overlayCanvasRef.current) return;
    const engine = new WeatherEngine(
      glCanvasRef.current,
      overlayCanvasRef.current,
      (stats) => {
        setTelemetry(stats);
      }
    );
    engineRef.current = engine;

    if (generated.length > 0) {
      const first = generated[0];
      currentPhotoRef.current = { dataUrl: first.photoPng, mimeType: "image/png" };
      engine
        .loadScene({
          photoPng: first.photoPng,
          depthPng: first.depthPng,
          normalsPng: first.normalsPng,
          weatherPng: first.weatherPng,
        })
        .then(() => {
          engine.start();
        });
    }

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  // Push config changes to engine at 60 FPS without restarts
  useEffect(() => {
    engineRef.current?.updateConfig({
      mode,
      intensity,
      windStrength,
      accumulation,
      layer,
      pourActive,
    });
  }, [mode, intensity, windStrength, accumulation, layer, pourActive]);

  // Keyboard shortcut: 'H' toggles Clean Capture Mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "h" || e.key === "H") {
        setCleanCapture((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Run Live Nano Banana 3 perception on any photo dataUrl
  const perceiveWithLiveApi = useCallback(
    async (photoDataUrl: string, mimeType: string) => {
      setIsPerceiving(true);
      setPerceiveError(null);
      try {
        const res = await fetch("/api/perceive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageBase64: photoDataUrl,
            mimeType,
            apiKey: apiKey.trim() || undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || `Perception failed (${res.status})`);
        }
        await engineRef.current?.loadScene({
          photoPng: photoDataUrl,
          depthPng: data.depthPng,
          normalsPng: data.normalsPng,
          weatherPng: data.weatherPng,
        });
        engineRef.current?.start();
        setActiveMapsSource("live");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Live perception failed";
        setPerceiveError(msg);
      } finally {
        setIsPerceiving(false);
      }
    },
    [apiKey]
  );

  // Switch preset scene
  const handleSelectPreset = useCallback(
    async (preset: ScenePreset) => {
      setActiveSceneId(preset.id);
      setCustomPhoto(null);
      setPerceiveError(null);
      currentPhotoRef.current = { dataUrl: preset.photoPng, mimeType: "image/png" };

      if (perceptionSource === "live") {
        await perceiveWithLiveApi(preset.photoPng, "image/png");
      } else {
        await engineRef.current?.loadScene({
          photoPng: preset.photoPng,
          depthPng: preset.depthPng,
          normalsPng: preset.normalsPng,
          weatherPng: preset.weatherPng,
        });
        engineRef.current?.start();
        setActiveMapsSource("mock");
      }
    },
    [perceptionSource, perceiveWithLiveApi]
  );

  // Upload custom photograph
  const handleFileUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = "";
      setPerceiveError(null);

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const mimeType = file.type || "image/jpeg";
      setCustomPhoto({ name: file.name, dataUrl, mimeType });
      setActiveSceneId("custom");
      currentPhotoRef.current = { dataUrl, mimeType };

      if (perceptionSource === "live") {
        await perceiveWithLiveApi(dataUrl, mimeType);
      } else {
        setIsPerceiving(true);
        try {
          const est = await estimateMockMapsFromPhoto(dataUrl);
          await engineRef.current?.loadScene({
            photoPng: est.normalizedPhotoPng,
            depthPng: est.depthPng,
            normalsPng: est.normalsPng,
            weatherPng: est.weatherPng,
          });
          engineRef.current?.start();
          setActiveMapsSource("mock");
        } finally {
          setIsPerceiving(false);
        }
      }
    },
    [perceptionSource, perceiveWithLiveApi]
  );

  // Mode switcher with smart atmospheric defaults
  const handleSelectMode = (nextMode: WeatherMode) => {
    setMode(nextMode);
    if (nextMode === "storm") {
      setIntensity((prev) => Math.max(prev, 0.88));
      setWindStrength((prev) => Math.max(prev, 0.82));
    } else if (nextMode === "rain") {
      setWindStrength((prev) => (prev > 0.65 ? 0.32 : prev));
    } else if (nextMode === "snow") {
      setWindStrength((prev) => (prev > 0.65 ? 0.28 : prev));
    }
  };

  // Accurate pointer -> normalized image coordinates for Click-to-Pour Water
  const getNormalizedCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return { x: 0.5, y: 0.5 };
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pourActive || layer !== "live") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x, y } = getNormalizedCoords(e);
    setIsPouringNow(true);
    engineRef.current?.setPourPointer(true, x, y);
    engineRef.current?.pourBurst(x, y, 8, 0.45);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pourActive || !isPouringNow) return;
    const { x, y } = getNormalizedCoords(e);
    engineRef.current?.setPourPointer(true, x, y);
  };

  const handlePointerUp = () => {
    if (!isPouringNow) return;
    setIsPouringNow(false);
    engineRef.current?.setPourPointer(false);
  };

  const activeLayerMeta = useMemo(
    () => XRAY_LAYERS.find((l) => l.id === layer) ?? XRAY_LAYERS[0],
    [layer]
  );

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#06080d] text-slate-100 select-none">
      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileUpload}
        className="hidden"
      />

      {/* ================================================================
          CENTER STAGE (~88%–100% viewport): Full-Bleed Interactive Canvas
          ================================================================ */}
      <div className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(ellipse_at_center,_#0d1424_0%,_#05070c_78%)]">
        <div
          className={`relative flex h-full w-full items-center justify-center transition-all duration-300 ${
            cleanCapture ? "p-0" : "pt-[48px] pb-[52px] px-2"
          }`}
        >
          {/* Snug aspect-preserving stage container so overlays sit cleanly inside the photo corners */}
          <div className="relative inline-flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-black shadow-[0_24px_90px_rgba(0,0,0,0.85)]">
            <canvas
              ref={glCanvasRef}
              width={1280}
              height={720}
              className={`block w-auto h-auto max-w-[calc(100vw-16px)] object-contain ${
                cleanCapture ? "max-h-screen max-w-screen" : "max-h-[calc(100vh-100px)]"
              }`}
            />
            <canvas
              ref={overlayCanvasRef}
              width={1280}
              height={720}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={handlePointerUp}
              className={`absolute inset-0 h-full w-full touch-none ${
                pourActive && layer === "live"
                  ? "cursor-crosshair"
                  : "cursor-default"
              }`}
            />

            {/* Subtle active pour hint badge inside top-left of canvas */}
            {!cleanCapture && pourActive && layer === "live" && (
              <div className="pointer-events-none absolute top-3 left-3 hidden sm:flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-slate-950/65 px-2.5 py-1 text-[11px] font-medium text-sky-200 backdrop-blur-md">
                <Droplets className="h-3.5 w-3.5 text-sky-400" />
                <span>Click &amp; drag anywhere to pour water onto 3D slopes</span>
              </div>
            )}

            {/* Live Physics Telemetry Pill (top-right inside canvas) */}
            {!cleanCapture && (
              <div className="pointer-events-none absolute top-3 right-3 flex items-center gap-2.5 rounded-full border border-white/10 bg-slate-950/65 px-3 py-1 text-[11px] font-mono text-slate-300 backdrop-blur-md">
                <span className="flex items-center gap-1 text-emerald-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  {telemetry.fps} FPS
                </span>
                <span className="text-slate-600">|</span>
                <span>Wet {telemetry.wetCoverage}%</span>
                <span>Puddles {telemetry.puddleCoverage}%</span>
                {telemetry.snowCoverage > 0 && (
                  <span className="text-sky-200">Snow {telemetry.snowCoverage}%</span>
                )}
                <span className="text-slate-600">|</span>
                <span className="text-slate-400">
                  {activeMapsSource === "live" ? "NB3 Live" : "Mock"}
                </span>
              </div>
            )}

            {/* X-Ray Legend Overlay when inspecting any neural map */}
            {!cleanCapture && layer !== "live" && (
              <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-full border border-white/15 bg-slate-950/80 px-3.5 py-1.5 text-xs text-slate-200 backdrop-blur-md shadow-lg">
                <Layers className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                <span className="font-semibold text-white">{activeLayerMeta.label}:</span>
                <span className="text-slate-300">{activeLayerMeta.legend}</span>
              </div>
            )}

            {/* Nano Banana 3 Live Perception Progress Overlay */}
            {isPerceiving && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/80 backdrop-blur-md">
                <div className="flex flex-col items-center gap-3 rounded-2xl border border-sky-400/25 bg-slate-900/90 px-8 py-6 text-center shadow-2xl">
                  <div className="relative flex h-11 w-11 items-center justify-center">
                    <div className="absolute inset-0 rounded-full border-2 border-sky-400/30 border-t-sky-400 animate-spin" />
                    <Sparkles className="h-5 w-5 text-sky-300" />
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {perceptionSource === "live"
                      ? "Perceiving 3 Maps via Nano Banana 3…"
                      : "Estimating Physics Maps…"}
                  </div>
                  <div className="text-xs text-slate-400">
                    {perceptionSource === "live"
                      ? "Running parallel high-thinking passes: Metric Depth • Camera-Space Normals • Weather-Physics RGB"
                      : "Generating pixel-aligned depth, surface normals, and permeability layers"}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ================================================================
          TOP BAR: Presets, Upload, Mock/Live Toggle, X-Ray Layer Switcher
          ================================================================ */}
      {!cleanCapture && (
        <header className="fixed top-0 left-0 right-0 z-30 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#080c14]/85 px-3.5 py-2 backdrop-blur-xl">
          {/* Left: Brand + Preset Switcher + Custom Photo Upload */}
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex items-center gap-2 pr-2 border-r border-white/10 shrink-0">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 to-indigo-500 shadow-[0_0_18px_rgba(56,189,248,0.4)]">
                <CloudRain className="h-4 w-4 text-slate-950" />
              </div>
              <div className="leading-tight">
                <div className="text-xs font-bold tracking-wider text-white">ATMOS</div>
                <div className="text-[10px] text-slate-400 hidden xl:block">
                  Nano Banana 3 Hydrology
                </div>
              </div>
            </div>

            {/* Preset Switcher */}
            <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] p-0.5">
              {presets.map((p) => {
                const isActive = activeSceneId === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => handleSelectPreset(p)}
                    title={p.description}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                      isActive
                        ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40"
                        : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
                    }`}
                  >
                    {p.shortName}
                  </button>
                );
              })}
              {customPhoto && (
                <button
                  onClick={() => setActiveSceneId("custom")}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer max-w-[110px] truncate ${
                    activeSceneId === "custom"
                      ? "bg-violet-500/25 text-violet-200 ring-1 ring-violet-400/40"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                  title={customPhoto.name}
                >
                  {customPhoto.name}
                </button>
              )}
            </div>

            {/* Custom Photo Uploader */}
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.05] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/10 hover:border-white/25 cursor-pointer shrink-0"
              title="Upload any sunny photo"
            >
              <Upload className="h-3.5 w-3.5 text-sky-400" />
              <span className="hidden sm:inline">Upload</span>
            </button>
          </div>

          {/* Center: X-Ray Layer Switcher */}
          <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5 overflow-x-auto">
            {XRAY_LAYERS.map((item) => {
              const active = layer === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setLayer(item.id)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition cursor-pointer whitespace-nowrap ${
                    active
                      ? "bg-white/15 text-white shadow-sm ring-1 ring-white/20"
                      : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
                  }`}
                >
                  {item.short}
                </button>
              );
            })}
          </div>

          {/* Right: Mock Mode vs Live Nano Banana 3 API Toggle + Key Input */}
          <div className="relative flex items-center gap-1.5 shrink-0">
            <div className="flex items-center rounded-lg border border-white/10 bg-white/[0.03] p-0.5">
              <button
                onClick={() => {
                  setPerceptionSource("mock");
                  setPerceiveError(null);
                }}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                  perceptionSource === "mock"
                    ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/35"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Mock Mode
              </button>
              <button
                onClick={() => setPerceptionSource("live")}
                className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                  perceptionSource === "live"
                    ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Sparkles className="h-3 w-3" />
                <span>Live NB3 API</span>
              </button>
            </div>

            {perceptionSource === "live" && (
              <>
                <button
                  onClick={() => setShowKeyInput((v) => !v)}
                  className={`flex items-center justify-center rounded-lg border p-1.5 transition cursor-pointer ${
                    showKeyInput || apiKey
                      ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
                      : "border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10"
                  }`}
                  title="Optional Gemini API Key (falls back to server GEMINI_API_KEY)"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                </button>
                <button
                  disabled={isPerceiving}
                  onClick={() => {
                    if (currentPhotoRef.current) {
                      perceiveWithLiveApi(
                        currentPhotoRef.current.dataUrl,
                        currentPhotoRef.current.mimeType
                      );
                    }
                  }}
                  className="rounded-lg bg-amber-400 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 transition hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
                  title="Perceive current photograph with Nano Banana 3"
                >
                  Perceive
                </button>
              </>
            )}

            {/* API Key Popover */}
            {perceptionSource === "live" && showKeyInput && (
              <div className="absolute right-0 top-10 z-40 w-72 rounded-xl border border-white/15 bg-[#0c1220]/95 p-3 shadow-2xl backdrop-blur-xl">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-200">
                    Gemini API Key (Optional)
                  </span>
                  <span className="text-[10px] text-slate-400">
                    Uses .env.local if blank
                  </span>
                </div>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="AIza… (optional override)"
                  className="w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
              </div>
            )}
          </div>
        </header>
      )}

      {/* Error Toast if Live API fails */}
      {!cleanCapture && perceiveError && (
        <div className="fixed top-14 right-4 z-40 max-w-md rounded-xl border border-rose-500/35 bg-rose-950/90 px-3.5 py-2.5 text-xs text-rose-100 shadow-2xl backdrop-blur-md">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-semibold text-rose-200">Nano Banana 3 API Error</div>
              <div className="mt-0.5 text-rose-100/85">{perceiveError}</div>
            </div>
            <button
              onClick={() => setPerceiveError(null)}
              className="text-rose-300 hover:text-white cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* ================================================================
          BOTTOM CONTROL DOCK (pl-16 so Next.js dev badge never overlaps)
          ================================================================ */}
      {!cleanCapture && (
        <footer className="fixed bottom-0 left-0 right-0 z-30 border-t border-white/10 bg-[#080c14]/88 pl-16 pr-4 py-2 backdrop-blur-xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Weather Mode Toggles */}
            <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] p-0.5">
              <button
                onClick={() => handleSelectMode("rain")}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  mode === "rain"
                    ? "bg-sky-500/25 text-sky-100 ring-1 ring-sky-400/50"
                    : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
                }`}
              >
                <CloudRain className="h-3.5 w-3.5 text-sky-400" />
                <span>Rain</span>
              </button>
              <button
                onClick={() => handleSelectMode("snow")}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  mode === "snow"
                    ? "bg-indigo-400/25 text-white ring-1 ring-indigo-300/50"
                    : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
                }`}
              >
                <Snowflake className="h-3.5 w-3.5 text-indigo-300" />
                <span>Snow</span>
              </button>
              <button
                onClick={() => handleSelectMode("storm")}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  mode === "storm"
                    ? "bg-cyan-500/25 text-cyan-100 ring-1 ring-cyan-400/50"
                    : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
                }`}
              >
                <CloudLightning className="h-3.5 w-3.5 text-amber-300" />
                <span>Storm (Rain + Wind)</span>
              </button>
            </div>

            {/* Sliders: Intensity, Wind, Accumulation */}
            <div className="flex items-center gap-5 flex-1 justify-center max-w-xl min-w-[280px]">
              <label className="flex items-center gap-2 flex-1">
                <span className="text-[11px] font-medium text-slate-300 whitespace-nowrap">
                  Intensity
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={intensity}
                  onChange={(e) => setIntensity(parseFloat(e.target.value))}
                  className="atmos-slider w-full"
                />
                <span className="w-8 text-right font-mono text-[11px] text-slate-400">
                  {Math.round(intensity * 100)}%
                </span>
              </label>

              <label className="flex items-center gap-2 flex-1">
                <Wind className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span className="text-[11px] font-medium text-slate-300 whitespace-nowrap">
                  Wind
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={windStrength}
                  onChange={(e) => setWindStrength(parseFloat(e.target.value))}
                  className="atmos-slider w-full"
                />
                <span className="w-8 text-right font-mono text-[11px] text-slate-400">
                  {Math.round(windStrength * 100)}%
                </span>
              </label>

              <label className="flex items-center gap-2 flex-1">
                <span className="text-[11px] font-medium text-slate-300 whitespace-nowrap">
                  Accumulation
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={accumulation}
                  onChange={(e) => setAccumulation(parseFloat(e.target.value))}
                  className="atmos-slider w-full"
                />
                <span className="w-8 text-right font-mono text-[11px] text-slate-400">
                  {Math.round(accumulation * 100)}%
                </span>
              </label>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setPourActive((v) => !v)}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  pourActive
                    ? "border-sky-400/50 bg-sky-500/20 text-sky-100 shadow-[0_0_16px_rgba(56,189,248,0.22)]"
                    : "border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10"
                }`}
              >
                <Droplets className="h-3.5 w-3.5 text-sky-400" />
                <span>{pourActive ? "Pour Water (Active)" : "Pour Water"}</span>
              </button>

              {telemetry.snowCoverage > 0 && (
                <button
                  onClick={() => engineRef.current?.meltSnow()}
                  className="flex items-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 cursor-pointer"
                  title="Melt accumulated snowpack into live runoff water"
                >
                  <Flame className="h-3.5 w-3.5 text-amber-400" />
                  <span>Melt Snow</span>
                </button>
              )}

              <button
                onClick={() => engineRef.current?.resetDry()}
                className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/10 hover:text-white cursor-pointer"
                title="Clear all puddles, wetness, and snow"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Dry</span>
              </button>

              <button
                onClick={() => setCleanCapture(true)}
                className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/10 hover:text-white cursor-pointer"
                title="Hide all UI chrome for screen recording (Hotkey: H)"
              >
                <EyeOff className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Clean Capture (H)</span>
              </button>
            </div>
          </div>
        </footer>
      )}

      {/* Clean Capture Mode unobtrusive exit pill (hover-visible in top-right) */}
      {cleanCapture && (
        <button
          onClick={() => setCleanCapture(false)}
          className="fixed top-3 right-3 z-40 flex items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 text-[11px] font-medium text-white/75 opacity-20 transition hover:opacity-100 backdrop-blur-md cursor-pointer"
          title="Press H to restore studio controls"
        >
          <Eye className="h-3.5 w-3.5" />
          <span>Press H to exit Clean Capture</span>
        </button>
      )}
    </main>
  );
}
