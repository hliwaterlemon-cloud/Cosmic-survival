export const QUALITY_PRESETS = {
  POTATO:  { nebulaSteps: 0,  asteroidLOD: 0.3, planetDetail: 0, ssr: false, shadowMapSize: 0 },
  LOW:     { nebulaSteps: 8,  asteroidLOD: 0.5, planetDetail: 1, ssr: false, shadowMapSize: 1024 },
  MEDIUM:  { nebulaSteps: 16, asteroidLOD: 0.75, planetDetail: 1, ssr: false, shadowMapSize: 2048 },
  ULTRA:   { nebulaSteps: 32, asteroidLOD: 1.0, planetDetail: 2, ssr: true,  shadowMapSize: 2048 },
  GODLIKE: { nebulaSteps: 64, asteroidLOD: 1.0, planetDetail: 3, ssr: true,  shadowMapSize: 4096 },
};

export function setQuality(level, renderer, scene) {
  renderer?.setQuality(level);
  scene?.setQuality(QUALITY_PRESETS[level]);
}
