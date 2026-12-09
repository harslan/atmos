export type WeatherMode = "rain" | "snow" | "storm";

export type XRayLayer =
  | "live"
  | "permeability"
  | "windFlex"
  | "openSky"
  | "depth"
  | "normals";

export type PerceptionSource = "mock" | "live";

export interface PerceivedMaps {
  depthPng: string;
  normalsPng: string;
  weatherPng: string;
}

export interface ScenePreset extends PerceivedMaps {
  id: string;
  name: string;
  shortName: string;
  description: string;
  photoPng: string;
  width: number;
  height: number;
}

export interface SimulationConfig {
  mode: WeatherMode;
  intensity: number; // 0..1
  windStrength: number; // -1..1 or 0..1 (we use 0..1 where 0=calm, 1=gale)
  accumulation: number; // 0..1 target/rate multiplier
  layer: XRayLayer;
  pourActive: boolean;
}

export interface TelemetryStats {
  fps: number;
  wetCoverage: number; // 0..100 %
  puddleCoverage: number; // 0..100 %
  snowCoverage: number; // 0..100 %
  drainedVolume: number;
}
