/**
 * constants.js — 물리·수치 상수 및 차트 색상 토큰
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: CODATA 2018 — Boltzmann constant k_B = 8.617333262145e-5 eV/K
 */

export const CONSTANTS = {
  // 물리 상수
  BOLTZMANN_EV: 8.617333262145e-5, // eV/K (CODATA 2018)
  KELVIN_OFFSET: 273.15,

  // 통계/수치 상수
  MIN_SAMPLE_FOR_MLE: 3,
  MIN_FAILURES_FOR_MIXTURE: 5,
  MAX_SAMPLE_SEARCH: 100000,
  PLOT_POINTS: 300,

  // 의미론적 차트 색상
  CHART_COLORS: {
    reliability: '#16a34a', // R(t) — 초록: 생존
    failure: '#ef4444',     // F(t) — 빨강: 고장
    density: '#d97706',     // f(t) — 주황: 밀도
    hazard: '#7c3aed',      // h(t) — 보라: 위험률
    accent: '#1e3a8a',      // 기본 액센트
    ci: 'rgba(30, 58, 138, 0.14)',
  },
};
