/**
 * degradation-view.js — 열화 분석 탭 (일반 열화 + 가속열화 ADT)
 */

import {
  analyzeGeneral,
  analyzeADT,
  compareADTPathModels,
  analyzeDestructiveDegradation,
  compareDestructiveModels,
  predictDegradationPath,
} from '../../engines/degradation.js?v=405';
import { parseTabularText, parseNumericCell } from '../../core/parser.js?v=404';
import { explainDegradation, explainADT, explainDestructiveDegradation } from '../../insights/explainer.js?v=405';
import {
  escHtml,
  fmtNum,
  fmtInt,
  fmtCI,
  labelWithHelp,
  helpTooltip,
  downloadCSV,
  renderMetricStrip,
  renderInsightCard,
  renderAuditMeta,
  bindExpandGridToggle,
  renderConfidenceBar,
  bindConfidenceBar,
  formatLifeTranslation,
  getGridRowHeight,
  initSegmentTabs,
  renderKaTeX,
  formulaStep,
  renderInlineError,
  clearInlineError,
  bindCommonInteractions,
  openPasteModal,
  showToast,
  notifyDraftDirty,
  scrollToResultOnMobile,
  bindStaleResultGuard,
} from '../components.js?v=407';
import { Charts } from '../charts.js?v=407';

let _hot = null;
let _hotTab = null;

const GENERAL_SAMPLES = {
  linear: {
    label: '선형 마모 (증가형)',
    threshold: 100,
    direction: 'increasing',
    rows: [
      ['U1', 0, 10], ['U1', 200, 26], ['U1', 400, 43], ['U1', 600, 59], ['U1', 800, 76],
      ['U2', 0, 11], ['U2', 200, 24], ['U2', 400, 38], ['U2', 600, 51], ['U2', 800, 65],
      ['U3', 0, 9], ['U3', 200, 28], ['U3', 400, 48], ['U3', 600, 68], ['U3', 800, 86],
      ['U4', 0, 10], ['U4', 200, 22], ['U4', 400, 35], ['U4', 600, 49], ['U4', 800, 61],
    ],
  },
  lloyd: {
    label: 'Lloyd-Lipow 포화형 (증가형)',
    threshold: 100,
    direction: 'increasing',
    rows: [
      ['U1', 10, 72], ['U1', 20, 96], ['U1', 40, 108], ['U1', 80, 114], ['U1', 120, 116],
      ['U2', 10, 68], ['U2', 20, 94], ['U2', 40, 107], ['U2', 80, 113.5], ['U2', 120, 115.7],
      ['U3', 10, 64], ['U3', 20, 92], ['U3', 40, 106], ['U3', 80, 113], ['U3', 120, 115.3],
      ['U4', 10, 76], ['U4', 20, 98], ['U4', 40, 109], ['U4', 80, 114.5], ['U4', 120, 116.3],
    ],
  },
  battery: {
    label: '배터리 용량 열화 (감소형)',
    threshold: 80,
    direction: 'decreasing',
    rows: [
      ['B1', 0, 100], ['B1', 200, 96.4], ['B1', 400, 92.6], ['B1', 600, 88.9], ['B1', 800, 85.2],
      ['B2', 0, 100], ['B2', 200, 95.8], ['B2', 400, 91.5], ['B2', 600, 87.1], ['B2', 800, 82.9],
      ['B3', 0, 100], ['B3', 200, 96.9], ['B3', 400, 93.8], ['B3', 600, 90.6], ['B3', 800, 87.5],
      ['B4', 0, 100], ['B4', 200, 95.3], ['B4', 400, 90.7], ['B4', 600, 86.2], ['B4', 800, 81.6],
    ],
  },
};

function makeADTSample() {
  const K_B = 8.617333262145e-5;
  const rows = [];
  const specs = [
    ['L1', 85, 0.90], ['L2', 85, 1.00], ['L3', 85, 1.12],
    ['L4', 105, 0.92], ['L5', 105, 1.05], ['L6', 105, 1.08],
    ['L7', 125, 0.94], ['L8', 125, 1.00], ['L9', 125, 1.10],
  ];
  for (const [id, temp, mult] of specs) {
    const b = 5e5 * Math.exp(-0.6 / (K_B * (temp + 273.15))) * mult;
    for (const t of [0, 100, 200, 300, 400]) {
      rows.push([id, temp, t, parseFloat((10 + b * t).toFixed(3)), false]);
    }
  }
  return rows;
}

function makeADTSqrtSample() {
  const K_B = 8.617333262145e-5;
  const rows = [];
  const specs = [
    ['S1', 85, 0.92], ['S2', 85, 1.00], ['S3', 85, 1.08],
    ['S4', 105, 0.93], ['S5', 105, 1.02], ['S6', 105, 1.09],
    ['S7', 125, 0.94], ['S8', 125, 1.00], ['S9', 125, 1.10],
  ];
  for (const [id, temp, mult] of specs) {
    const bSqrt = Math.sqrt(5e5 * Math.exp(-0.6 / (K_B * (temp + 273.15)))) * mult;
    for (const t of [0, 100, 200, 300, 400]) {
      rows.push([id, temp, t, parseFloat((10 + bSqrt * Math.sqrt(t)).toFixed(3)), false]);
    }
  }
  return rows;
}

function makeADTIPLSample() {
  const rows = [];
  const specs = [
    ['V1', 10, 0.92], ['V2', 10, 1.00], ['V3', 10, 1.08],
    ['V4', 15, 0.94], ['V5', 15, 1.02], ['V6', 15, 1.09],
    ['V7', 20, 0.91], ['V8', 20, 0.99], ['V9', 20, 1.10],
  ];
  for (const [id, volt, mult] of specs) {
    const b = 1.2e-4 * Math.pow(volt, 2.2) * mult;
    for (const t of [0, 100, 200, 300, 400]) {
      rows.push([id, volt, t, parseFloat((10 + b * t).toFixed(3)), false]);
    }
  }
  return rows;
}

function makeADTPeckSample() {
  const K_B = 8.617333262145e-5;
  const rows = [];
  const specs = [
    ['P1', 65, 70, 0.92], ['P2', 65, 70, 1.00], ['P3', 65, 70, 1.08],
    ['P4', 65, 85, 0.93], ['P5', 65, 85, 1.02], ['P6', 65, 85, 1.09],
    ['P7', 85, 70, 0.94], ['P8', 85, 70, 1.01], ['P9', 85, 70, 1.07],
    ['P10', 85, 85, 0.91], ['P11', 85, 85, 1.00], ['P12', 85, 85, 1.10],
  ];
  for (const [id, temp, rh, mult] of specs) {
    const b = 1.5e2 * Math.exp(-0.7 / (K_B * (temp + 273.15))) * Math.pow(rh, 2.5) * mult;
    for (const t of [0, 100, 200, 300, 400]) {
      rows.push([id, temp, rh, t, parseFloat((10 + b * t).toFixed(3)), false]);
    }
  }
  return rows;
}

function makeADTArrPowerSample() {
  const K_B = 8.617333262145e-5;
  const rows = [];
  const specs = [
    ['G1', 85, 10, 0.92], ['G2', 85, 10, 1.00], ['G3', 85, 10, 1.08],
    ['G4', 85, 15, 0.93], ['G5', 85, 15, 1.01], ['G6', 85, 15, 1.09],
    ['G7', 125, 10, 0.94], ['G8', 125, 10, 1.02], ['G9', 125, 10, 1.07],
    ['G10', 125, 15, 0.91], ['G11', 125, 15, 1.00], ['G12', 125, 15, 1.10],
  ];
  for (const [id, temp, volt, mult] of specs) {
    const b = 8e4 * Math.exp(-0.65 / (K_B * (temp + 273.15))) * Math.pow(volt, 2.0) * mult;
    for (const t of [0, 100, 200, 300, 400]) {
      rows.push([id, temp, volt, t, parseFloat((10 + b * t).toFixed(3)), false]);
    }
  }
  return rows;
}

function makeADTGLL3Sample() {
  const K_B = 8.617333262145e-5;
  const C = 79.29112;
  const rows = [];
  let idx = 1;
  for (const temp of [65, 85]) {
    for (const rh of [70, 85]) {
      for (const volt of [10, 15]) {
        for (const mult of [0.94, 1.06]) {
          const id = `M${idx++}`;
          const b = C * Math.exp(-0.60 / (K_B * (temp + 273.15))) * Math.pow(rh, 2.0) * Math.pow(volt, 1.5) * mult;
          for (const t of [0, 100, 200, 300, 400]) {
            rows.push([id, temp, rh, volt, t, parseFloat((10 + b * t).toFixed(3)), false]);
          }
        }
      }
    }
  }
  return rows;
}

const ADT_PRESETS = {
  arrhenius: {
    label: 'Arrhenius (온도)',
    threshold: 50,
    pathModel: 'linear',
    stresses: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 25 }],
    makeRows: makeADTSample,
  },
  arrhenius_sqrt: {
    label: 'Arrhenius 확산 (√t)',
    threshold: 50,
    pathModel: 'sqrt',
    stresses: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 25 }],
    makeRows: makeADTSqrtSample,
  },
  ipl: {
    label: 'IPL (전압/전류)',
    threshold: 50,
    stresses: [{ name: '전압(V)', type: 'log', useVal: 5 }],
    makeRows: makeADTIPLSample,
  },
  peck: {
    label: 'Peck (온도+습도)',
    threshold: 50,
    stresses: [
      { name: '온도(°C)', type: 'reciprocal_k', useVal: 30 },
      { name: '습도(%RH)', type: 'log', useVal: 60 },
    ],
    makeRows: makeADTPeckSample,
  },
  arrhenius_power: {
    label: '복합 (온도+전압)',
    threshold: 50,
    stresses: [
      { name: '온도(°C)', type: 'reciprocal_k', useVal: 40 },
      { name: '전압(V)', type: 'log', useVal: 5 },
    ],
    makeRows: makeADTArrPowerSample,
  },
  gll: {
    label: 'GLL 3요인 (T+RH+V)',
    threshold: 50,
    stresses: [
      { name: '온도(°C)', type: 'reciprocal_k', useVal: 30 },
      { name: '습도(%RH)', type: 'log', useVal: 50 },
      { name: '전압(V)', type: 'log', useVal: 5 },
    ],
    makeRows: makeADTGLL3Sample,
  },
};

const DEST_NOISE = [0.4, -0.3, 0.2, -0.5, 0.1, -0.2, 0.3, -0.1, 0.5, -0.4, 0.0, 0.25];

function makeDestSingleSample() {
  const rows = [];
  let idx = 0;
  for (const t of [0, 250, 500, 750, 1000]) {
    for (let r = 0; r < 4; r++) {
      rows.push([t, parseFloat((100 - 0.035 * t + DEST_NOISE[idx++ % DEST_NOISE.length] * 3).toFixed(2)), false]);
    }
  }
  return rows;
}

function makeDestArrheniusSample() {
  const K_B = 8.617333262145e-5;
  const C = 3.147e6;
  const rows = [];
  let idx = 0;
  for (const temp of [85, 105, 125]) {
    const rate = C * Math.exp(-0.60 / (K_B * (temp + 273.15)));
    for (const t of [0, 200, 400, 600]) {
      for (let r = 0; r < 3; r++) {
        rows.push([temp, t, parseFloat((120 - rate * t + DEST_NOISE[idx++ % DEST_NOISE.length] * 4).toFixed(2)), false]);
      }
    }
  }
  return rows;
}

function makeDestIPLSample() {
  const C = 9.612e-5;
  const rows = [];
  let idx = 0;
  for (const v of [10, 15, 20]) {
    const rate = C * Math.pow(v, 2.2);
    for (const t of [0, 200, 400, 600]) {
      for (let r = 0; r < 3; r++) {
        rows.push([v, t, parseFloat((100 - rate * t + DEST_NOISE[idx++ % DEST_NOISE.length] * 3).toFixed(2)), false]);
      }
    }
  }
  return rows;
}

function makeDestPeckSample() {
  const K_B = 8.617333262145e-5;
  const C = 7.443e3;
  const rows = [];
  let idx = 0;
  for (const temp of [65, 85]) {
    for (const rh of [70, 85]) {
      const rate = C * Math.exp(-0.70 / (K_B * (temp + 273.15))) * Math.pow(rh, 2.5);
      for (const t of [0, 250, 500]) {
        for (let r = 0; r < 4; r++) {
          rows.push([temp, rh, t, parseFloat((100 - rate * t + DEST_NOISE[idx++ % DEST_NOISE.length] * 3).toFixed(2)), false]);
        }
      }
    }
  }
  return rows;
}

const DEST_PRESETS = {
  shear_arrhenius: {
    label: '솔더 볼 전단강도 (Arrhenius 감소형)',
    threshold: 70,
    direction: 'decreasing',
    pathModel: 'linear',
    stresses: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
    makeRows: makeDestArrheniusSample,
  },
  adhesion_single: {
    label: '접착제 박리강도 (단일 조건 감소형)',
    threshold: 60,
    direction: 'decreasing',
    pathModel: 'linear',
    stresses: [],
    makeRows: makeDestSingleSample,
  },
  insulation_ipl: {
    label: '절연파괴전압 (IPL 전압 감소형)',
    threshold: 60,
    direction: 'decreasing',
    pathModel: 'linear',
    stresses: [{ name: '전압(V)', type: 'log', useVal: 5 }],
    makeRows: makeDestIPLSample,
  },
  bond_peck: {
    label: '본딩 강도 (Peck 온도+습도 감소형)',
    threshold: 60,
    direction: 'decreasing',
    pathModel: 'linear',
    stresses: [
      { name: '온도(°C)', type: 'reciprocal_k', useVal: 30 },
      { name: '습도(%)', type: 'log', useVal: 50 },
    ],
    makeRows: makeDestPeckSample,
  },
};

const DIST_LABELS_DEG = {
  weibull: 'Weibull 2P',
  lognormal: 'Lognormal 2P',
  normal: 'Normal 2P',
  exponential: 'Exponential 1P',
  weibull3p: 'Weibull 3P',
};

const DEG_PATH_LABELS = {
  auto: '자동',
  linear: '선형(t)',
  sqrt: '확산(√t)',
  log: '로그(ln t)',
  power: '멱함수(tᵖ)',
  exponential: '지수(exp)',
  lloyd: 'Lloyd-Lipow',
  gompertz: 'Gompertz',
  log1p: '로그(ln(t+1))',
  log1p_time: '로그 시간가속',
};

function fmtDegPathLabel(k) {
  return DEG_PATH_LABELS[k] || k;
}

function fmtDegDistLabel(k) {
  return k === 'auto' ? '자동' : (DIST_LABELS_DEG[k] || k);
}

const localState = {
  subTab: 'general',
  sampleKey: 'linear',
  threshold: 100,
  direction: 'increasing',
  model: 'auto',
  dist: 'auto',
  bxPercent: 10,
  generalPane: 'paths',
  generalRows: GENERAL_SAMPLES.linear.rows.map(r => [...r, false]),
  useTemp: 25,
  adtPreset: 'arrhenius',
  adtStresses: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 25 }],
  adtBootstrap: true,
  adtConfidence: 95,
  adtThreshold: 50,
  adtDirection: 'increasing',
  adtPath: 'auto',
  adtDist: 'auto',
  adtBxPercent: 10,
  adtPane: 'charts',
  adtRows: makeADTSample(),
  destRowsByMode: {},
  destPreset: 'shear_arrhenius',
  destStresses: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
  destThreshold: 70,
  destDirection: 'decreasing',
  destPath: 'linear',
  destResponseDist: 'normal',
  destConfidence: 95,
  destShowBands: true,
  destShowThr: true,
  destPane: 'charts',
  destRows: makeDestArrheniusSample(),
  confidence: 95,
  isGeneralSample: true,
  isAdtSample: true,
  isDestSample: true,
};

function flushGrid() {
  if (!_hot || !_hotTab) return;
  try {
    const data = _hot.getData().map(r => r.slice());
    if (_hotTab === 'general') localState.generalRows = data;
    else if (_hotTab === 'adt') localState.adtRows = data;
    else if (_hotTab === 'destructive') localState.destRows = data;
  } catch {
    // 그리드 정리 중 오류 무시
  }
}

export function getSessionSnapshot() {
  flushGrid();
  const copiedDestMap = {};
  if (localState.destRowsByMode && typeof localState.destRowsByMode === 'object') {
    for (const [k, v] of Object.entries(localState.destRowsByMode)) {
      if (Array.isArray(v)) copiedDestMap[k] = v.filter(Array.isArray).map(r => r.slice());
      else if (v && typeof v === 'object') {
        copiedDestMap[k] = {
          ...v,
          rows: Array.isArray(v.rows) ? v.rows.filter(Array.isArray).map(r => r.slice()) : [],
          stresses: Array.isArray(v.stresses) ? v.stresses.map(s => ({ ...s })) : undefined,
        };
      }
    }
  }
  return {
    ...localState,
    destRowsByMode: copiedDestMap,
    adtStresses: (localState.adtStresses || []).map(s => ({ ...s })),
    destStresses: (localState.destStresses || []).map(s => ({ ...s })),
    generalRows: localState.generalRows.map(r => r.slice()),
    adtRows: localState.adtRows.map(r => r.slice()),
    destRows: localState.destRows.map(r => r.slice()),
  };
}

export function restoreSessionSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  const { generalRows, adtRows, destRows, adtStresses, destStresses, destRowsByMode, ...rest } = snap;
  Object.assign(localState, rest);
  const clampConf = (v, fb = 95) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 50 && n <= 99.9 ? n : fb;
  };
  if (!['general', 'adt', 'destructive'].includes(localState.subTab)) localState.subTab = 'general';
  if (!GENERAL_SAMPLES[localState.sampleKey]) localState.sampleKey = Object.keys(GENERAL_SAMPLES)[0];
  if (!['increasing', 'decreasing'].includes(localState.direction)) localState.direction = 'increasing';
  if (!['increasing', 'decreasing'].includes(localState.adtDirection)) localState.adtDirection = 'increasing';
  if (!['increasing', 'decreasing'].includes(localState.destDirection)) localState.destDirection = 'decreasing';
  if (!['auto', 'weibull', 'lognormal', 'normal', 'exponential', 'weibull3p'].includes(localState.dist)) localState.dist = 'auto';
  if (!['auto', 'weibull', 'lognormal', 'normal', 'exponential', 'weibull3p'].includes(localState.adtDist)) localState.adtDist = 'auto';
  if (!['auto', 'linear', 'exponential', 'sqrt'].includes(localState.adtPath)) localState.adtPath = 'auto';
  if (!['paths', 'models', 'formula'].includes(localState.generalPane)) localState.generalPane = 'paths';
  if (!['charts', 'diag', 'table'].includes(localState.adtPane)) localState.adtPane = 'charts';
  if (!['normal', 'lognormal'].includes(localState.destResponseDist)) localState.destResponseDist = 'normal';
  if (!ADT_PRESETS[localState.adtPreset]) localState.adtPreset = 'arrhenius';
  if (!DEST_PRESETS[localState.destPreset]) localState.destPreset = 'shear_arrhenius';
  localState.confidence = clampConf(localState.confidence, 95);
  localState.adtConfidence = clampConf(localState.adtConfidence, 95);
  localState.destConfidence = clampConf(localState.destConfidence, 95);
  const isStrictNum = (v) => v !== null && v !== '' && v !== undefined && typeof v !== 'boolean' && Number.isFinite(Number(v));
  localState.bxPercent = isStrictNum(localState.bxPercent) && Number(localState.bxPercent) > 0 && Number(localState.bxPercent) < 100 ? Number(localState.bxPercent) : 10;
  localState.adtBxPercent = isStrictNum(localState.adtBxPercent) && Number(localState.adtBxPercent) > 0 && Number(localState.adtBxPercent) < 100 ? Number(localState.adtBxPercent) : 10;
  localState.threshold = isStrictNum(localState.threshold) ? Number(localState.threshold) : GENERAL_SAMPLES[localState.sampleKey].threshold;
  localState.adtThreshold = isStrictNum(localState.adtThreshold) ? Number(localState.adtThreshold) : ADT_PRESETS[localState.adtPreset].threshold;
  localState.destThreshold = isStrictNum(localState.destThreshold) ? Number(localState.destThreshold) : DEST_PRESETS[localState.destPreset].threshold;
  if (!['charts', 'params', 'formula'].includes(localState.destPane)) localState.destPane = 'charts';
  if (destRowsByMode && typeof destRowsByMode === 'object' && !Array.isArray(destRowsByMode)) {
    const cleanMap = {};
    for (const [k, v] of Object.entries(destRowsByMode)) {
      if (Array.isArray(v)) cleanMap[k] = v.filter(Array.isArray).map(r => r.slice());
      else if (v && typeof v === 'object' && Array.isArray(v.rows)) {
        cleanMap[k] = {
          ...v,
          rows: v.rows.filter(Array.isArray).map(r => r.slice()),
          stresses: Array.isArray(v.stresses) ? v.stresses.map(s => ({ ...s })) : undefined,
        };
      }
    }
    localState.destRowsByMode = cleanMap;
  } else {
    localState.destRowsByMode = {};
  }
  if (Array.isArray(adtStresses) && adtStresses.length > 0) {
    localState.adtStresses = adtStresses.filter(s => s && typeof s === 'object').map(s => ({ ...s }));
  } else if (snap.useTemp !== null && snap.useTemp !== '' && Number.isFinite(Number(snap.useTemp))) {
    localState.adtStresses = [{ name: '온도(°C)', type: 'reciprocal_k', useVal: Number(snap.useTemp) }];
  }
  if (Array.isArray(destStresses)) {
    localState.destStresses = destStresses.filter(s => s && typeof s === 'object').map(s => ({ ...s }));
  }
  if (Array.isArray(generalRows) && generalRows.length > 0) {
    const clean = generalRows.filter(Array.isArray).map(r => r.slice());
    if (clean.length > 0) localState.generalRows = clean;
  }
  if (Array.isArray(adtRows) && adtRows.length > 0) {
    const clean = adtRows.filter(Array.isArray).map(r => r.slice());
    if (clean.length > 0) localState.adtRows = clean;
  }
  if (Array.isArray(destRows) && destRows.length > 0) {
    const clean = destRows.filter(Array.isArray).map(r => r.slice());
    if (clean.length > 0) localState.destRows = clean;
  }
}

export function mountDegradationView(container, ctx, subTab = null) {
  if (subTab === 'general' || subTab === 'adt' || subTab === 'destructive') localState.subTab = subTab;
  renderShell(container, ctx);
}

export function unmountDegradationView() {
  flushGrid();
  if (_hot) { _hot.destroy(); _hot = null; _hotTab = null; }
  Charts.destroyAll();
}

function renderShell(container, ctx) {
  flushGrid();
  if (_hot) { _hot.destroy(); _hot = null; _hotTab = null; }
  Charts.destroyAll();

  container.innerHTML = `
    <div class="sub-tabs">
      <button type="button" class="sub-tab-btn${localState.subTab === 'general' ? ' active' : ''}" data-sub="general">일반 열화 분석</button>
      <button type="button" class="sub-tab-btn${localState.subTab === 'adt' ? ' active' : ''}" data-sub="adt">가속 열화 분석 (ADT)</button>
      <button type="button" class="sub-tab-btn${localState.subTab === 'destructive' ? ' active' : ''}" data-sub="destructive">파괴 열화 (Destructive)</button>
    </div>
    <div id="deg-body"></div>
  `;
  container.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      flushGrid();
      localState.subTab = btn.dataset.sub;
      if (ctx.syncSubTab) ctx.syncSubTab('degradation', localState.subTab);
      renderShell(container, ctx);
    });
  });

  const body = container.querySelector('#deg-body');
  if (localState.subTab === 'general') renderGeneral(body, ctx);
  else if (localState.subTab === 'adt') renderADT(body, ctx);
  else renderDestructive(body, ctx);
}

function formatGeneralModelLatex(m) {
  if (!m) return '-';
  const signB = m.b >= 0 ? '+' : '-';
  const absB = Math.abs(m.b).toFixed(4);
  const aStr = m.a.toFixed(3);
  let eq;
  switch (m.model) {
    case 'linear':      eq = `D(t) = ${aStr} ${signB} ${absB}\\,t`; break;
    case 'sqrt':        eq = `D(t) = ${aStr} ${signB} ${absB}\\sqrt{t}`; break;
    case 'log':         eq = `D(t) = ${aStr} ${signB} ${absB}\\ln(t)`; break;
    case 'power':       eq = `D(t) = ${aStr} ${signB} ${absB}\\,t^{${(m.p ?? 1).toFixed(2)}}`; break;
    case 'exponential': eq = `D(t) = \\exp\\!\\left(${aStr} ${signB} ${absB}\\,t\\right)`; break;
    case 'lloyd':       eq = `D(t) = ${aStr} ${signB} \\frac{${absB}}{t}`; break;
    case 'gompertz':    eq = `D(t) = \\exp\\!\\left(${aStr} ${signB} ${absB}\\cdot ${(m.c ?? 1).toFixed(4)}^{t}\\right)`; break;
    default:            eq = `D(t) = ${aStr} ${signB} ${absB}\\,t`; break;
  }
  const meanR2 = m.meanR2 ?? m.r2;
  return `${eq}\\quad (\\text{통합 } R^2=${m.r2.toFixed(4)},\\; \\text{시료별 평균 } R^2=${meanR2.toFixed(4)})`;
}

function formatGeneralInverseLatex(m, threshold) {
  if (!m || !Number.isFinite(threshold)) return '-';
  const dfStr = Number.isInteger(threshold) ? String(threshold) : threshold.toFixed(3);
  switch (m.model) {
    case 'linear':      return `t_i = \\frac{${dfStr} - a_i}{b_i}`;
    case 'sqrt':        return `t_i = \\left(\\frac{${dfStr} - a_i}{b_i}\\right)^2`;
    case 'log':         return `t_i = \\exp\\!\\left(\\frac{${dfStr} - a_i}{b_i}\\right)`;
    case 'power':       return `t_i = \\left(\\frac{${dfStr} - a_i}{b_i}\\right)^{1/${(m.p ?? 1).toFixed(2)}}`;
    case 'exponential': return `t_i = \\frac{\\ln(${dfStr}) - a_i}{b_i}`;
    case 'lloyd':       return `t_i = \\frac{b_i}{${dfStr} - a_i}`;
    case 'gompertz':    return `t_i = \\frac{\\ln\\!\\left((\\ln(${dfStr}) - a_i)/b_i\\right)}{\\ln(${(m.c ?? 1).toFixed(4)})}`;
    default:            return `t_i = \\frac{${dfStr} - a_i}{b_i}`;
  }
}

function formatLifeDistLatex(distFit, bxPct, uShort) {
  if (!distFit || !distFit.params) return '\\text{유효한 가상 수명이 3건 이상일 때 수명 분포 모수 및 } B_p \\text{ 식이 표시됩니다.}';
  const p = distFit.params;
  const q = Math.max(1e-4, Math.min(0.9999, bxPct / 100));
  const unitTex = escHtml(uShort || 'h');
  const distName = distFit.distribution;
  if (distName === 'weibull') {
    return `\\begin{aligned} T &\\sim \\text{Weibull}(\\eta=${p.alpha.toFixed(1)},\\; \\beta=${p.beta.toFixed(3)}) \\\\ B_{${bxPct}} &= \\eta\\,\\left(-\\ln(1-${q})\\right)^{1/\\beta} \\;(\\text{${unitTex}}) \\end{aligned}`;
  }
  if (distName === 'weibull3p') {
    return `\\begin{aligned} T &\\sim \\text{Weibull 3P}(\\gamma=${(p.gamma || 0).toFixed(1)},\\; \\eta=${p.alpha.toFixed(1)},\\; \\beta=${p.beta.toFixed(3)}) \\\\ B_{${bxPct}} &= \\gamma + \\eta\\,\\left(-\\ln(1-${q})\\right)^{1/\\beta} \\;(\\text{${unitTex}}) \\end{aligned}`;
  }
  if (distName === 'lognormal') {
    return `\\begin{aligned} \\ln T &\\sim N(\\mu=${p.mu.toFixed(4)},\\; \\sigma=${p.sigma.toFixed(4)}) \\\\ B_{${bxPct}} &= \\exp\\!\\left(\\mu + z_{${q}}\\,\\sigma\\right) \\;(\\text{${unitTex}}) \\end{aligned}`;
  }
  if (distName === 'normal') {
    return `\\begin{aligned} T &\\sim N(\\mu=${p.mu.toFixed(1)},\\; \\sigma=${p.sigma.toFixed(1)}) \\\\ B_{${bxPct}} &= \\mu + z_{${q}}\\,\\sigma \\;(\\text{${unitTex}}) \\end{aligned}`;
  }
  if (distName === 'exponential') {
    return `\\begin{aligned} T &\\sim \\text{Exp}(\\lambda=${p.lambda.toExponential(3)}) \\\\ B_{${bxPct}} &= \\frac{-\\ln(1-${q})}{\\lambda} \\;(\\text{${unitTex}}) \\end{aligned}`;
  }
  return `B_{${bxPct}} = F^{-1}(${q})`;
}

function renderBxSelectorBar(prefix, bxPct) {
  const chips = [1, 5, 10, 50];
  return `<div class="conf-inline-bar">
    <span class="muted-text" style="font-size:0.78rem;white-space:nowrap">목표 B<sub>p</sub>:</span>
    <div class="btn-group-inline">
      ${chips.map(c => `<button type="button" class="btn btn-secondary btn-xs${Math.abs(bxPct - c) < 1e-6 ? ' active-preset' : ''}" data-bx-chip="${c}">B${c}</button>`).join('')}
    </div>
    <div class="input-with-unit" style="width:82px">
      <input type="number" inputmode="decimal" id="${prefix}-bx-inp" value="${bxPct}" min="0.1" max="99" step="any" style="height:30px;padding:0.2rem 1.7rem 0.2rem 0.45rem;font-size:0.8rem" aria-label="목표 Bp 백분율">
      <span class="input-unit" style="font-size:0.75rem;right:0.4rem">%</span>
    </div>
  </div>`;
}

function bindBxSelectorBar(scope, prefix, onChange) {
  const apply = (val) => {
    const n = parseFloat(val);
    if (!Number.isFinite(n) || n <= 0 || n >= 100) {
      showToast('목표 B_p (%) 값은 0 초과 100 미만이어야 합니다.');
      return;
    }
    onChange(Number(n.toFixed(2)));
  };
  scope.querySelectorAll(`[data-bx-chip]`).forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      apply(btn.dataset.bxChip);
    });
  });
  const inp = scope.querySelector(`#${prefix}-bx-inp`);
  if (inp) {
    inp.addEventListener('change', () => apply(inp.value));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); apply(inp.value); }
    });
  }
}

function renderQuantileTableHtml(distFit, targetBx, uShort, confPct, bootBxCI = null, bootB50CI = null) {
  if (!distFit?.bxLife) return '';
  const rows = [
    { key: 'B1', pct: 1, q: distFit.bxLife.B1 },
    { key: 'B5', pct: 5, q: distFit.bxLife.B5 },
    { key: 'B10', pct: 10, q: distFit.bxLife.B10 },
    { key: 'B50', pct: 50, q: distFit.bxLife.B50 },
  ].filter(r => r.q && Number.isFinite(r.q.estimate));
  if (targetBx && Number.isFinite(targetBx.estimate) && !rows.some(r => Math.abs(r.pct - targetBx.percent) < 1e-6)) {
    rows.push({ key: `B${targetBx.percent}`, pct: targetBx.percent, q: targetBx });
    rows.sort((a, b) => a.pct - b.pct);
  }
  const hasBoot = Boolean(bootBxCI && bootBxCI[0] !== null && bootBxCI[0] !== undefined);
  return `<div class="table-wrapper" style="margin-bottom:0.85rem">
    <table class="compact-ci-table">
      <thead><tr>
        <th>지표</th>
        <th>추정 수명 (${escHtml(uShort)})</th>
        <th>${confPct}% Fisher CI</th>
        ${hasBoot ? `<th>${confPct}% Bootstrap CI</th>` : ''}
      </tr></thead>
      <tbody>${rows.map(r => {
        const isSel = targetBx && Math.abs(r.pct - targetBx.percent) < 1e-6;
        const bTxt = hasBoot
          ? (isSel ? fmtCI(bootBxCI[0], bootBxCI[1], 0) : (r.pct === 50 && bootB50CI?.[0] !== null ? fmtCI(bootB50CI[0], bootB50CI[1], 0) : '—'))
          : '';
        return `<tr${isSel ? ' class="row-selected"' : ''}>
          <td class="nowrap-cell"><strong>${escHtml(r.key)}</strong>${isSel ? ' <span class="badge-sel">선택</span>' : ''}</td>
          <td class="nowrap-cell">${fmtInt(r.q.estimate)}</td>
          <td class="nowrap-cell">${r.q.lower !== null && Number.isFinite(r.q.lower) ? fmtCI(r.q.lower, r.q.upper, 0) : '—'}</td>
          ${hasBoot ? `<td class="nowrap-cell">${bTxt}</td>` : ''}
        </tr>`;
      }).join('')}</tbody>
    </table>
  </div>`;
}

function renderGeneral(body, ctx) {
  const unit = ctx.state.unit;
  const unitShort = unit === '시간' ? 'h' : unit;
  const sample = GENERAL_SAMPLES[localState.sampleKey];

  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.55rem">
        <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap">
          <h3 class="section-title" style="margin:0">일반 열화 데이터 입력</h3>
          <span class="sample-state-badge" id="deg-sample-badge" style="display:${localState.isGeneralSample ? 'inline-flex' : 'none'}">예제 샘플 적용 중</span>
        </div>
        <button type="button" class="btn btn-secondary btn-xs js-expand-grid">입력표 넓게 보기 ⤢</button>
      </div>
      <div class="grid-2">
        <div>${labelWithHelp('고장 임계값', '이 값에 도달하면 고장으로 판정합니다.', 'deg-thr')}<input type="number" data-allow-negative="1" id="deg-thr" value="${localState.threshold}" step="1"></div>
        <div>${labelWithHelp('변화 방향', '증가 열화(저항 증가 등) 또는 감소 열화(출력 저하 등)', 'deg-dir')}
          <select id="deg-dir">
            <option value="increasing"${localState.direction === 'increasing' ? ' selected' : ''}>증가 열화 (↑)</option>
            <option value="decreasing"${localState.direction === 'decreasing' ? ' selected' : ''}>감소 열화 (↓)</option>
          </select>
        </div>
      </div>

      <details class="adv-panel">
        <summary>모델 옵션 (<span id="deg-adv-sum">${escHtml(fmtDegPathLabel(localState.model))} · ${escHtml(fmtDegDistLabel(localState.dist))} · ${localState.confidence}%</span>)</summary>
        <div class="adv-panel-body">
          <div class="grid-2">
            <div>${labelWithHelp('경로 모델', '자동(R² 최고) 또는 특정 모델 선택', 'deg-mod')}
              <select id="deg-mod">
                <option value="auto"${localState.model === 'auto' ? ' selected' : ''}>자동 (공통 최적 AICc)</option>
                <option value="linear"${localState.model === 'linear' ? ' selected' : ''}>Linear</option>
                <option value="sqrt"${localState.model === 'sqrt' ? ' selected' : ''}>Square Root</option>
                <option value="log"${localState.model === 'log' ? ' selected' : ''}>Logarithmic</option>
                <option value="power"${localState.model === 'power' ? ' selected' : ''}>Power</option>
                <option value="exponential"${localState.model === 'exponential' ? ' selected' : ''}>Exponential</option>
                <option value="lloyd"${localState.model === 'lloyd' ? ' selected' : ''}>Lloyd-Lipow</option>
                <option value="gompertz"${localState.model === 'gompertz' ? ' selected' : ''}>Gompertz</option>
              </select>
            </div>
            <div>${labelWithHelp('추정 수명 분포', '가상 수명에 적합할 분포입니다. 자동 선택 시 AICc 최소 분포를 선정합니다.', 'deg-dist')}
              <select id="deg-dist">
                <option value="auto"${localState.dist === 'auto' ? ' selected' : ''}>자동 (최적 AICc)</option>
                <option value="weibull"${localState.dist === 'weibull' ? ' selected' : ''}>Weibull 2P</option>
                <option value="lognormal"${localState.dist === 'lognormal' ? ' selected' : ''}>Lognormal 2P</option>
                <option value="normal"${localState.dist === 'normal' ? ' selected' : ''}>Normal 2P</option>
                <option value="exponential"${localState.dist === 'exponential' ? ' selected' : ''}>Exponential 1P</option>
                <option value="weibull3p"${localState.dist === 'weibull3p' ? ' selected' : ''}>Weibull 3P</option>
              </select>
            </div>
          </div>
          <div class="muted-text" style="font-size:0.74rem;margin-top:0.45rem">※ 신뢰수준(현재 <span id="deg-conf-note">${localState.confidence}</span>%)은 우측 결과 상단 바에서 변경할 수 있습니다.</div>
        </div>
      </details>

      <div class="toolbar-compact">
        <select id="deg-sample-sel" class="toolbar-select" style="min-width:150px">
          ${Object.entries(GENERAL_SAMPLES).map(([k, s]) => `<option value="${k}"${k === localState.sampleKey ? ' selected' : ''}>${escHtml(s.label)}</option>`).join('')}
        </select>
        <button type="button" id="deg-load-sample" class="btn btn-secondary btn-xs">예제 불러오기</button>
        <button type="button" id="deg-clear-sheet" class="btn btn-secondary btn-xs">시트 비우기</button>
        <button type="button" id="deg-paste-top" class="btn btn-secondary btn-xs">엑셀 붙여넣기</button>
        <details class="compact-menu compact-menu-left">
          <summary class="btn btn-secondary btn-xs">가져오기 ▾</summary>
          <div class="menu-popover">
            <button type="button" id="deg-paste" class="menu-item">클립보드 붙여넣기</button>
            <label class="menu-item">Excel / CSV 파일<input type="file" id="deg-file" accept=".xlsx,.xls,.csv" style="display:none"></label>
            <button type="button" id="deg-csv-tpl" class="menu-item">샘플 양식(CSV) 다운로드</button>
          </div>
        </details>
        <div class="btn-group-inline">
          <button type="button" id="deg-add-row" class="btn btn-secondary btn-xs">행 +</button>
          <button type="button" id="deg-del-row" class="btn btn-secondary btn-xs">행 −</button>
        </div>
      </div>

      <div id="deg-hot" style="margin-top:0.7rem;max-width:100%;overflow:hidden"></div>
      <div id="deg-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="deg-run" class="btn btn-primary" style="width:100%;margin-top:1rem">열화 분석 실행</button>
    </div>
    <div id="deg-result" class="glass-card"></div>
  </div>`;

  let degStaleGuard = null;
  const initGrid = (rows) => {
    if (_hot) { _hot.destroy(); _hot = null; _hotTab = null; }
    const el = body.querySelector('#deg-hot');
    if (typeof window.Handsontable === 'undefined') return;
    const safeRows = Array.isArray(rows) && rows.length > 0 ? rows : [['', '', '', false]];
    const norm = safeRows.map(r => {
      const copy = r.slice();
      while (copy.length < 4) copy.push(copy.length === 3 ? false : '');
      if (typeof copy[3] !== 'boolean') copy[3] = copy[3] === true || copy[3] === 'true';
      return copy.slice(0, 4);
    });
    _hot = new window.Handsontable(el, {
      data: norm,
      colHeaders: ['시료ID', `시간 (${unitShort})`, '측정값', '제외'],
      colWidths: [64, 78, 86, 48],
      rowHeaders: true,
      rowHeights: getGridRowHeight(),
      height: 270,
      width: '100%',
      stretchH: 'all',
      minSpareRows: 0,
      licenseKey: 'non-commercial-and-evaluation',
      columns: [
        { type: 'text' },
        { type: 'numeric' },
        { type: 'numeric' },
        { type: 'checkbox' },
      ],
      cells(row, col) {
        if (this.instance.getDataAtCell(row, 3) === true && col !== 3) {
          return { className: 'excluded-cell' };
        }
        return {};
      },
      afterChange(changes, source) {
        if (source === 'loadData' || !changes) return;
        setGeneralSampleBadge(false);
        notifyDraftDirty();
        degStaleGuard?.markStale();
        if (changes.some(([, col]) => col === 3)) this.render();
      },
      afterCreateRow(index, amount, source) {
        if (source === 'loadData' || !_hot) return;
        localState.generalRows = _hot.getData().map(r => r.slice());
        setGeneralSampleBadge(false);
        notifyDraftDirty();
        degStaleGuard?.markStale();
      },
      afterRemoveRow(index, amount, physicalRows, source) {
        if (source === 'loadData' || !_hot) return;
        localState.generalRows = _hot.getData().map(r => r.slice());
        setGeneralSampleBadge(false);
        notifyDraftDirty();
        degStaleGuard?.markStale();
      },
    });
    _hotTab = 'general';
  };
  const setGeneralSampleBadge = (flag) => {
    localState.isGeneralSample = Boolean(flag);
    const b = body.querySelector('#deg-sample-badge');
    if (b) b.style.display = localState.isGeneralSample ? 'inline-flex' : 'none';
  };
  initGrid(localState.generalRows || sample.rows);
  bindExpandGridToggle(body, () => { if (_hot) _hot.render(); });

  const run = () => {
    const errEl = body.querySelector('#deg-err');
    clearInlineError(errEl);
    try {
      const thrV = parseFloat(body.querySelector('#deg-thr').value);
      if (!Number.isFinite(thrV)) throw new Error('유효한 고장 임계값(Threshold)을 입력하세요.');
      localState.threshold = thrV;
      localState.direction = body.querySelector('#deg-dir').value;
      localState.model = body.querySelector('#deg-mod').value;
      localState.dist = body.querySelector('#deg-dist').value;
      const degAdvPre = body.querySelector('#deg-adv-sum');
      if (degAdvPre) degAdvPre.textContent = `${fmtDegPathLabel(localState.model)} · ${fmtDegDistLabel(localState.dist)} · ${localState.confidence}%`;
      const degConfNote = body.querySelector('#deg-conf-note');
      if (degConfNote) degConfNote.textContent = String(localState.confidence);
      flushGrid();

      let excludedCount = 0;
      const rows = (localState.generalRows || sample.rows)
        .filter(r => {
          if (!r || r[0] === null || r[0] === undefined || String(r[0]).trim() === '' || r[1] === null || r[2] === null || r[1] === '' || r[2] === '') return false;
          if (r[3] === true || r[3] === 'true') { excludedCount++; return false; }
          return true;
        })
        .map(r => ({ id: String(r[0]), time: parseNumericCell(r[1]), value: parseNumericCell(r[2]) }))
        .filter(r => Number.isFinite(r.time) && Number.isFinite(r.value));
      if (excludedCount > 0) showToast(`제외 체크된 ${excludedCount}개 행을 건너뛰고 분석했습니다.`);

      const res = analyzeGeneral(rows, {
        threshold: localState.threshold,
        direction: localState.direction,
        selectedModel: localState.model,
        lifetimeDistModel: localState.dist,
        confidence: localState.confidence / 100,
        bxPercent: localState.bxPercent,
      });
      const insight = explainDegradation(res, unit);
      const bxPct = res.bxPercent ?? localState.bxPercent;
      const bxLabel = `B${bxPct}`;
      const bTarget = res.targetBx || res.lifetimeDist?.bxLife?.B10;
      const actualDistKey = res.selectedDist || res.lifetimeDist?.distribution || localState.dist;
      const actualDistLabel = DIST_LABELS_DEG[actualDistKey] || actualDistKey;
      const degConfPct = Number(Number(localState.confidence).toFixed(2));

      const degAdv = body.querySelector('#deg-adv-sum');
      if (degAdv) degAdv.textContent = `${fmtDegPathLabel(res.selectedCommonModel || localState.model)}${localState.model === 'auto' ? '(자동)' : ''} · ${actualDistLabel}${localState.dist === 'auto' ? '(자동)' : ''} · ${degConfPct}%`;

      const activeG = res.globalModels.find(m => m.selected) || res.globalModels[0];
      const degFormula =
        formulaStep('1. 선택 열화 경로 모델', formatGeneralModelLatex(activeG)) +
        formulaStep('2. 임계값 도달 가상 수명 역산식', formatGeneralInverseLatex(activeG, localState.threshold)) +
        formulaStep(`3. 추정 수명 분포 모수 및 ${bxLabel} 수명 산출식 (${actualDistLabel})`, formatLifeDistLatex(res.lifetimeDist, bxPct, unitShort));

      const activeDegPane = ['paths', 'models', 'formula'].includes(localState.generalPane) ? localState.generalPane : 'paths';
      const degDistCmp = Array.isArray(res.lifetimeDist?.comparison) ? res.lifetimeDist.comparison : [];

      const resEl = body.querySelector('#deg-result');
      resEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.55rem">
          ${renderBxSelectorBar('deg-res', bxPct)}
          ${renderConfidenceBar('deg-res', localState.confidence)}
        </div>
        ${renderMetricStrip([
          { label: '시료 / 추정 수', value: `${res.summary.nUnits} / ${res.summary.nLifetimesEstimated}` },
          { label: '중앙 수명 (B50)', value: Number.isFinite(res.summary.medianLifetime) ? `${fmtNum(res.summary.medianLifetime, 1)} ${unitShort}` : '—', tone: 'accent' },
          { label: `${bxLabel} 수명 (${actualDistLabel})`, value: bTarget ? `${fmtNum(bTarget.estimate, 1)} ${unitShort}` : '—', sub: bTarget ? `${bTarget.lower !== null && Number.isFinite(bTarget.lower) ? `CI ${fmtCI(bTarget.lower, bTarget.upper, 0)} · ` : ''}${formatLifeTranslation(bTarget.estimate, unit)}` : '', tone: 'success' },
          { label: '통합 R² (Pooled)', value: activeG ? activeG.r2.toFixed(4) : '—', sub: activeG ? `시료별 평균 ${(activeG.meanR2 ?? activeG.r2).toFixed(4)}` : '' },
        ])}
        ${renderInsightCard(insight, 'deg')}

        <div class="seg-tabs">
          <button type="button" class="seg-btn${activeDegPane === 'paths' ? ' active' : ''}" data-pane="paths">열화 경로 · 추정 F(t)</button>
          <button type="button" class="seg-btn${activeDegPane === 'models' ? ' active' : ''}" data-pane="models">모델 · 분포 진단 · 시료별 수명</button>
          <button type="button" class="seg-btn${activeDegPane === 'formula' ? ' active' : ''}" data-pane="formula">수식</button>
        </div>

        <div class="seg-pane${activeDegPane === 'paths' ? ' active' : ''}" data-pane="paths">
          <h4 class="chart-title">시료별 열화 경로 및 임계값 도달 예측</h4>
          <div class="chart-container" style="height:270px"><canvas id="deg-chart"></canvas></div>
          ${res.lifetimeDist?.plotData ? `
          <div style="margin-top:1rem">
            <h4 class="chart-title">추정 수명 분포 F(t) (${escHtml(actualDistLabel)})</h4>
            <div class="chart-container" style="height:230px"><canvas id="deg-cdf-chart"></canvas></div>
          </div>` : ''}
        </div>

        <div class="seg-pane${activeDegPane === 'models' ? ' active' : ''}" data-pane="models">
          <h4 class="chart-title">① 7개 열화 경로 모델 비교 (동일 로트 공통 적용 · 행 클릭으로 전환)</h4>
          <div class="table-wrapper" style="margin-bottom:0.9rem"><table class="compact-ci-table">
            <thead><tr><th>모델</th><th>절편 (a)</th><th>기울기 (b)</th><th>평균 R² (시료별)</th><th>평균 수정 R²</th></tr></thead>
            <tbody>${res.globalModels.map(m => {
              const active = m.model === (localState.model === 'auto' ? res.selectedCommonModel : localState.model);
              return `<tr class="js-deg-model${active ? ' row-selected' : ''}" data-model="${escHtml(m.model)}" style="cursor:pointer">
                <td><strong>${escHtml(m.label)}</strong>${m.best ? ' <span class="badge-star">최적</span>' : ''}${active ? ' <span class="badge-sel">선택</span>' : ''}</td>
                <td>${fmtNum(m.a, 3)}</td>
                <td>${fmtNum(m.b, 4)}</td>
                <td>${(m.meanR2 ?? m.r2).toFixed(4)}</td>
                <td><strong>${Number.isFinite(m.meanAdjR2 ?? m.adjR2) ? (m.meanAdjR2 ?? m.adjR2).toFixed(4) : '—'}</strong></td>
              </tr>`;
            }).join('')}</tbody>
          </table></div>
          ${Array.isArray(res.excludedModels) && res.excludedModels.length > 0
            ? `<div class="muted-text" style="font-size:0.75rem;margin:-0.55rem 0 0.85rem">※ 제외된 모델: ${res.excludedModels.map(em => `<strong>${escHtml(em.label)}</strong>(${escHtml(em.reason)})`).join(', ')}</div>`
            : ''}
          ${degDistCmp.length > 0 ? `
          <h4 class="chart-title">② 추정 수명 분포 적합도 비교 (${degDistCmp.length}개 분포 · 행 클릭으로 전환)</h4>
          <div class="table-wrapper" style="margin-bottom:0.75rem">
            <table class="compact-ci-table">
              <thead><tr><th>분포</th><th>AICc ↓</th><th>BIC</th><th>수정 AD</th></tr></thead>
              <tbody>${degDistCmp.map(c => {
                const isSel = c.dist === actualDistKey;
                return `<tr class="js-deg-pick-dist${isSel ? ' row-selected' : ''}" data-dist="${escHtml(c.dist)}" style="cursor:pointer">
                  <td class="nowrap-cell"><strong>${escHtml(DIST_LABELS_DEG[c.dist] || c.dist)}</strong>${c.best ? ' <span class="badge-star">최적</span>' : ''}${isSel ? ' <span class="badge-sel">선택</span>' : ''}</td>
                  <td class="nowrap-cell">${Number.isFinite(c.aic_c) ? c.aic_c.toFixed(2) : '—'}</td>
                  <td class="nowrap-cell">${Number.isFinite(c.bic) ? c.bic.toFixed(2) : '—'}</td>
                  <td class="nowrap-cell">${Number.isFinite(c.ad) ? c.ad.toFixed(4) : '—'}</td>
                </tr>`;
              }).join('')}</tbody>
            </table>
          </div>
          ${res.lifetimeDist?.probPlot ? `<div class="chart-container" style="height:240px;margin-bottom:0.9rem"><canvas id="deg-pseudo-prob"></canvas></div>` : ''}` : ''}
          ${res.lifetimeDist?.bxLife ? `
          <h4 class="chart-title">③ 핵심 수명 분위수 표 (B1 · B5 · B10 · B50)</h4>
          ${renderQuantileTableHtml(res.lifetimeDist, res.targetBx, unitShort, degConfPct)}` : ''}
          <h4 class="chart-title">④ 시료별 적합 결과 및 추정 수명 (공통 모델: ${escHtml(fmtDegPathLabel(res.selectedCommonModel || localState.model))})</h4>
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table class="compact-ci-table" data-export-table="degradation-general-units.csv">
              <thead><tr><th>시료</th><th>적용 모델</th><th>R²</th><th>추정 수명 (${escHtml(unit === '시간' ? 'h' : unit)})</th></tr></thead>
              <tbody>${res.units.map(u => `<tr>
                <td><strong>${escHtml(u.id)}</strong></td>
                <td>${escHtml(u.bestModel?.label || '—')}</td>
                <td>${u.bestModel ? u.bestModel.r2.toFixed(4) : '—'}</td>
                <td>${u.lifetime !== null ? fmtNum(u.lifetime, 1) : (u.status === 'already_failed' ? '초기 고장' : '미도달 (중단)')}</td>
              </tr>`).join('')}</tbody>
            </table>
          </div>
        </div>

        <div class="seg-pane${activeDegPane === 'formula' ? ' active' : ''}" data-pane="formula">
          <div class="formula-section">${degFormula}</div>
        </div>
        ${res.lifetimes.length >= 2 ? `
        <div style="margin-top:0.85rem;display:flex;justify-content:flex-end">
          <button type="button" id="deg-to-analysis" class="btn btn-secondary btn-sm">추정 수명을 수명 분석으로 보내기 →</button>
        </div>` : ''}
        ${renderAuditMeta([
          `제외 체크 행: ${excludedCount}건`,
          `공통 경로 모델: ${fmtDegPathLabel(res.selectedCommonModel || localState.model)}`,
          Array.isArray(res.excludedModels) && res.excludedModels.length > 0 ? `제외 모델: ${res.excludedModels.map(x => x.label).join(', ')}` : '7개 모델 전량 적합',
          `신뢰수준: ${degConfPct}% (${actualDistLabel})`,
        ])}
      `;
      bindBxSelectorBar(resEl, 'deg-res', (val) => {
        localState.bxPercent = val;
        run();
      });
      bindConfidenceBar(resEl, 'deg-res', (num) => {
        localState.confidence = num;
        run();
      });
      bindCommonInteractions(resEl);
      const drawDegPseudoProb = () => {
        if (res.lifetimeDist?.probPlot) {
          Charts.drawProbabilityPlot('deg-pseudo-prob', res.lifetimeDist.probPlot, actualDistLabel, unit, {
            plotData: res.lifetimeDist.plotData,
            showCI: true,
            confidence: res.confidence ?? (localState.confidence / 100),
          });
        }
      };
      initSegmentTabs(resEl, (paneId) => {
        localState.generalPane = paneId;
        if (paneId === 'paths') Charts.resizeAll();
        if (paneId === 'models') { drawDegPseudoProb(); Charts.resizeAll(); }
        if (paneId === 'formula') renderKaTeX(resEl);
      });
      if (activeDegPane === 'models') drawDegPseudoProb();
      if (activeDegPane === 'formula') renderKaTeX(resEl);
      resEl.querySelectorAll('.js-deg-pick-dist').forEach(tr => {
        tr.addEventListener('click', () => {
          const d = tr.dataset.dist;
          if (!d || d === localState.dist) return;
          localState.dist = d;
          const sel = body.querySelector('#deg-dist');
          if (sel) sel.value = d;
          run();
        });
      });
      resEl.querySelector('#deg-to-analysis')?.addEventListener('click', () => {
        const lifeRows = [
          ...res.lifetimes.map(t => [Number(t.toFixed(2)), 'F', 1, false]),
          ...res.rightCensored.filter(t => t > 0).map(t => [Number(t.toFixed(2)), 'C', 1, false]),
        ];
        ctx.navigateTo('analysis', 'input', { fromDegradation: { rows: lifeRows, sourceLabel: '일반 열화 분석' } });
      });
      const maxT = Math.max(...rows.map(d => d.time), ...res.lifetimes.filter(t => t < Math.max(...rows.map(d => d.time)) * 4)) * 1.15;
      Charts.drawDegradationPaths('deg-chart', res.units, localState.threshold, maxT, predictDegradationPath, unit);
      if (res.lifetimeDist?.plotData) {
        const pd = res.lifetimeDist.plotData;
        Charts.drawLifeCurve('deg-cdf-chart', { x: pd.x, y: pd.cdf, lower: pd.cdfLower, upper: pd.cdfUpper, label: 'F(t) 추정 불신뢰도', color: '#ef4444', unit, yAsPercent: true, yTitle: 'F(t) (%)', clipTailByCdf: true, cdf: pd.cdf, showB10Line: true });
      }
      resEl.querySelectorAll('.js-deg-model').forEach(tr => {
        tr.addEventListener('click', () => {
          localState.model = tr.dataset.model;
          body.querySelector('#deg-mod').value = localState.model;
          run();
        });
      });
      degStaleGuard?.clearStale();
    } catch (e) {
      Charts.destroyAll();
      degStaleGuard?.clearStale();
      const resetDeg = () => {
        const s = GENERAL_SAMPLES.linear;
        localState.sampleKey = 'linear';
        localState.model = 'auto';
        localState.threshold = s.threshold;
        localState.direction = s.direction;
        localState.generalRows = s.rows.map(r => r.slice());
        const sel = body.querySelector('#deg-sample-sel');
        if (sel) sel.value = 'linear';
        const modSel = body.querySelector('#deg-mod');
        if (modSel) modSel.value = 'auto';
        body.querySelector('#deg-thr').value = s.threshold;
        body.querySelector('#deg-dir').value = s.direction;
        initGrid(localState.generalRows);
        run();
      };
      const resEl = body.querySelector('#deg-result');
      if (resEl) {
        resEl.innerHTML = `
          <div class="ana-empty-guide">
            <div class="ana-empty-badge" style="color:var(--danger);border-color:rgba(239,68,68,0.35);background:var(--danger-bg)">입력 오류</div>
            <h3 class="section-title" style="margin:0.5rem 0 0.35rem">열화 분석을 완료할 수 없습니다</h3>
            <p class="muted-text" style="margin:0 0 0.85rem;font-size:0.86rem">${escHtml(e.message)} 좌측 데이터를 수정하거나 기본 샘플로 초기화해 주세요.</p>
            <button type="button" id="deg-err-reset" class="btn btn-secondary btn-sm">기본 샘플로 초기화</button>
          </div>`;
        resEl.querySelector('#deg-err-reset')?.addEventListener('click', resetDeg);
      }
      renderInlineError(errEl, e.message, {
        resetLabel: '기본 샘플로 초기화',
        onReset: resetDeg,
      });
    }
  };

  body.querySelector('#deg-csv-tpl').addEventListener('click', () => {
    downloadCSV('rea-degradation-template.csv', ['시료ID', `시간(${unitShort})`, '측정값'], GENERAL_SAMPLES[localState.sampleKey].rows);
    showToast('일반 열화 CSV 샘플 양식을 다운로드했습니다.');
  });

  body.querySelector('#deg-sample-sel')?.addEventListener('change', (e) => {
    localState.sampleKey = e.target.value;
    const s = GENERAL_SAMPLES[localState.sampleKey];
    if (!s) return;
    localState.model = 'auto';
    localState.threshold = s.threshold;
    localState.direction = s.direction;
    localState.generalRows = s.rows.map(r => r.slice());
    setGeneralSampleBadge(true);
    body.querySelector('#deg-thr').value = s.threshold;
    body.querySelector('#deg-dir').value = s.direction;
    const modEl = body.querySelector('#deg-mod');
    if (modEl) modEl.value = 'auto';
    initGrid(localState.generalRows);
    run();
  });
  body.querySelector('#deg-load-sample').addEventListener('click', () => {
    localState.sampleKey = body.querySelector('#deg-sample-sel').value;
    const s = GENERAL_SAMPLES[localState.sampleKey];
    localState.model = 'auto';
    localState.threshold = s.threshold;
    localState.direction = s.direction;
    localState.generalRows = s.rows.map(r => r.slice());
    setGeneralSampleBadge(true);
    body.querySelector('#deg-thr').value = s.threshold;
    body.querySelector('#deg-dir').value = s.direction;
    const modEl = body.querySelector('#deg-mod');
    if (modEl) modEl.value = 'auto';
    initGrid(localState.generalRows);
    run();
  });
  body.querySelector('#deg-paste-top')?.addEventListener('click', () => body.querySelector('#deg-paste')?.click());
  body.querySelector('#deg-clear-sheet')?.addEventListener('click', () => {
    Charts.destroyAll();
    degStaleGuard?.clearStale();
    localState.generalRows = Array.from({ length: 5 }, () => ['', '', '', false]);
    setGeneralSampleBadge(false);
    initGrid(localState.generalRows);
    notifyDraftDirty();
    clearInlineError(body.querySelector('#deg-err'));
    const resEl = body.querySelector('#deg-result');
    if (resEl) resEl.innerHTML = `<div class="ana-empty-guide"><h3 class="section-title" style="margin:0 0 0.35rem">데이터가 비워졌습니다</h3><p class="muted-text" style="margin:0;font-size:0.86rem">엑셀 데이터를 붙여넣거나 좌측 시트에 직접 입력한 뒤 분석을 실행하세요.</p></div>`;
    showToast('일반 열화 시트를 비웠습니다.');
  });
  body.querySelector('#deg-add-row').addEventListener('click', () => {
    if (!_hot) return;
    const lastIdx = Math.max(0, _hot.countRows() - 1);
    _hot.alter('insert_row_below', lastIdx, 1);
    _hot.setDataAtCell(_hot.countRows() - 1, 3, false, 'loadData');
    localState.generalRows = _hot.getData().map(r => r.slice());
    notifyDraftDirty();
  });
  body.querySelector('#deg-del-row').addEventListener('click', () => {
    if (!_hot || _hot.countRows() <= 1) return;
    _hot.alter('remove_row', _hot.countRows() - 1, 1);
    localState.generalRows = _hot.getData().map(r => r.slice());
    notifyDraftDirty();
  });
  body.querySelector('#deg-paste').addEventListener('click', () => {
    openPasteModal({
      title: '열화 데이터 붙여넣기',
      placeholder: 'U1\t0\t10\nU1\t200\t26\nU2\t0\t11',
      onApply: (text) => {
        const parsed = parseTabularText(text, { preserveTextCols: [0] });
        if (parsed.rows.length > 0 && _hot) {
          const loadedCount = parsed.rows.length;
          const copy = parsed.rows.map(r => {
            const next = r.slice();
            while (next.length < 4) next.push(next.length === 3 ? false : '');
            return next;
          });
          localState.generalRows = copy.map(r => r.slice());
          setGeneralSampleBadge(false);
          initGrid(copy);
          showToast(`${loadedCount}개 행을 불러와 분석했습니다.`);
          run();
        }
      },
    });
  });
  body.querySelector('#deg-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || typeof window.XLSX === 'undefined' || !_hot) {
      e.target.value = '';
      return;
    }
    const wb = window.XLSX.read(await file.arrayBuffer());
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const dataOnly = rows.filter(r => r.length >= 3 && Number.isFinite(parseNumericCell(r[1])));
    if (dataOnly.length > 0) {
      const loadedCount = dataOnly.length;
      const copy = dataOnly.map(r => {
        const next = r.slice();
        while (next.length < 4) next.push(next.length === 3 ? false : '');
        return next;
      });
      localState.generalRows = copy.map(r => r.slice());
      setGeneralSampleBadge(false);
      initGrid(copy);
      showToast(`${file.name}에서 ${loadedCount}개 행을 불러와 분석했습니다.`);
      run();
    }
    e.target.value = '';
  });
  ['#deg-dir', '#deg-mod', '#deg-dist'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('change', run);
  });
  ['#deg-thr'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); run(); }
    });
  });
  body.querySelector('#deg-run').addEventListener('click', () => { run(); degStaleGuard?.clearStale(); scrollToResultOnMobile(body.querySelector('#deg-result')); });
  degStaleGuard = bindStaleResultGuard(body, '#deg-run', '#deg-result', { onRun: () => { run(); degStaleGuard?.clearStale(); } });
  bindCommonInteractions(body);
  run();
}

function renderADT(body, ctx, { skipAutoRun = false } = {}) {
  const unit = ctx.state.unit;
  const unitShort = unit === '시간' ? 'h' : unit;
  if (!Array.isArray(localState.adtStresses) || localState.adtStresses.length === 0) {
    localState.adtStresses = [{ name: '온도(°C)', type: 'reciprocal_k', useVal: localState.useTemp ?? 25 }];
  }
  const isCustomGLL = localState.adtPreset === 'gll';
  const modelTitleMap = {
    arrhenius: 'Arrhenius',
    arrhenius_sqrt: 'Arrhenius (√t)',
    ipl: 'IPL',
    peck: 'Peck',
    arrhenius_power: '복합 (온도+전압)',
    gll: 'GLL',
  };
  const modelTitle = modelTitleMap[localState.adtPreset] || 'GLL';

  const stressEditorHtml = isCustomGLL
    ? `
      <div style="margin-top:0.65rem">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <div class="muted-text" style="font-size:0.76rem">스트레스 요인 (이름 / 변환 / 사용값)</div>
          <div class="btn-group-inline">
            <button type="button" id="adt-add-stress" class="btn btn-secondary btn-xs">+ 추가</button>
            <button type="button" id="adt-del-stress" class="btn btn-secondary btn-xs">− 삭제</button>
          </div>
        </div>
        ${localState.adtStresses.map((s, idx) => `
          <div class="gll-stress-row">
            <input type="text" class="js-adt-sp-name" data-idx="${idx}" value="${escHtml(s.name)}">
            <select class="js-adt-sp-type" data-idx="${idx}">
              <option value="reciprocal_k"${s.type === 'reciprocal_k' ? ' selected' : ''}>Arrhenius (1/T)</option>
              <option value="log"${s.type === 'log' ? ' selected' : ''}>IPL (ln S)</option>
              <option value="linear"${s.type === 'linear' ? ' selected' : ''}>지수 (S)</option>
              <option value="reciprocal"${s.type === 'reciprocal' ? ' selected' : ''}>역수 (1/S)</option>
            </select>
            <input type="number" data-allow-negative="1" class="js-adt-sp-use" data-idx="${idx}" value="${s.useVal}" step="0.1" title="사용 조건 값">
          </div>`).join('')}
      </div>`
    : `
      <div class="${localState.adtStresses.length >= 2 ? 'grid-2' : ''}" style="margin-top:0.65rem">
        ${localState.adtStresses.map((s, idx) => `
          <div>
            ${labelWithHelp(`사용 조건: ${s.name}`, '외삽할 현장 사용 조건 값입니다.', `adt-use-${idx}`)}
            <input type="number" data-allow-negative="1" id="adt-use-${idx}" class="js-adt-sp-use" data-idx="${idx}" value="${s.useVal}" step="0.1">
          </div>`).join('')}
      </div>`;

  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.55rem">
        <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap">
          <h3 class="section-title" style="margin:0">가속 열화(ADT) 데이터 입력</h3>
          <span class="sample-state-badge" id="adt-sample-badge" style="display:${localState.isAdtSample ? 'inline-flex' : 'none'}">예제 샘플 적용 중</span>
        </div>
        <button type="button" class="btn btn-secondary btn-xs js-expand-grid">입력표 넓게 보기 ⤢</button>
      </div>
      <div class="adt-model-row">
        <div>
          ${labelWithHelp('가속 모델', 'Arrhenius, IPL, Peck, 복합 모델 또는 자유 조합 GLL(커스텀)을 선택합니다.', 'adt-preset')}
          <select id="adt-preset">
            ${Object.entries(ADT_PRESETS).map(([k, v]) => `<option value="${k}"${localState.adtPreset === k ? ' selected' : ''}>${escHtml(v.label)}</option>`).join('')}
          </select>
        </div>
        <div>${labelWithHelp('고장 임계값', '성능이 이 값에 도달하면 고장으로 봅니다.', 'adt-thr')}<input type="number" data-allow-negative="1" id="adt-thr" value="${localState.adtThreshold}" step="1"></div>
      </div>
      ${stressEditorHtml}

      <details class="adv-panel">
        <summary>모델 옵션 (<span id="adt-adv-sum">${escHtml(fmtDegPathLabel(localState.adtPath))} · ${escHtml(fmtDegDistLabel(localState.adtDist))} · ${localState.adtConfidence}%${localState.adtBootstrap ? ' · 부트스트랩' : ''}</span>)</summary>
        <div class="adv-panel-body">
          <div class="grid-2">
            <div>${labelWithHelp('열화 경로 모델', '시료별 시간에 따른 열화 형태. 자동 선택 시 Pooled AICc 최적 경로를 선정합니다.', 'adt-path')}
              <select id="adt-path">
                <option value="auto"${localState.adtPath === 'auto' ? ' selected' : ''}>자동 (최적 경로 AICc)</option>
                <option value="linear"${localState.adtPath === 'linear' ? ' selected' : ''}>Linear</option>
                <option value="exponential"${localState.adtPath === 'exponential' ? ' selected' : ''}>Exponential</option>
                <option value="sqrt"${localState.adtPath === 'sqrt' ? ' selected' : ''}>Square Root (확산 √t, m=2)</option>
              </select>
            </div>
            <div>${labelWithHelp('방향', '증가 또는 감소 열화', 'adt-dir')}
              <select id="adt-dir">
                <option value="increasing"${localState.adtDirection === 'increasing' ? ' selected' : ''}>증가 열화 (↑)</option>
                <option value="decreasing"${localState.adtDirection === 'decreasing' ? ' selected' : ''}>감소 열화 (↓)</option>
              </select>
            </div>
          </div>
          <div style="margin-top:0.65rem">
            ${labelWithHelp('수명 분포', '사용조건 가상 수명 분포', 'adt-dist')}
            <select id="adt-dist">
              <option value="auto"${localState.adtDist === 'auto' ? ' selected' : ''}>자동 (최적 AICc)</option>
              <option value="weibull"${localState.adtDist === 'weibull' ? ' selected' : ''}>Weibull 2P</option>
              <option value="lognormal"${localState.adtDist === 'lognormal' ? ' selected' : ''}>Lognormal 2P</option>
              <option value="normal"${localState.adtDist === 'normal' ? ' selected' : ''}>Normal 2P</option>
              <option value="exponential"${localState.adtDist === 'exponential' ? ' selected' : ''}>Exponential 1P</option>
              <option value="weibull3p"${localState.adtDist === 'weibull3p' ? ' selected' : ''}>Weibull 3P</option>
            </select>
          </div>
          <div class="muted-text" style="font-size:0.74rem;margin-top:0.45rem">※ 신뢰수준(현재 <span id="adt-conf-note">${localState.adtConfidence}</span>%)은 우측 결과 상단 바에서 변경할 수 있습니다.</div>
          <div style="margin-top:0.65rem">
            <label style="display:flex;align-items:center;gap:0.4rem;font-size:0.8rem;cursor:pointer;margin:0">
              <input type="checkbox" id="adt-boot"${localState.adtBootstrap ? ' checked' : ''} style="width:auto">
              Parametric Bootstrap (500회)로 가속 모델 오차 반영
            </label>
          </div>
        </div>
      </details>

      <div class="toolbar-compact">
        <details class="compact-menu compact-menu-left">
          <summary class="btn btn-secondary btn-xs">가져오기 ▾</summary>
          <div class="menu-popover">
            <button type="button" id="adt-paste" class="menu-item">클립보드 붙여넣기</button>
            <label class="menu-item">Excel / CSV 파일<input type="file" id="adt-file" accept=".xlsx,.xls,.csv" style="display:none"></label>
            <button type="button" id="adt-csv-tpl" class="menu-item">샘플 양식(CSV) 다운로드</button>
          </div>
        </details>
        <button type="button" id="adt-paste-top" class="btn btn-secondary btn-xs">엑셀 붙여넣기</button>
        <button type="button" id="adt-clear-sheet" class="btn btn-secondary btn-xs">시트 비우기</button>
        <button type="button" id="adt-sample" class="btn btn-secondary btn-xs">예제 불러오기</button>
        <div class="btn-group-inline" style="margin-left:auto">
          <button type="button" id="adt-add-row" class="btn btn-secondary btn-xs">행 +</button>
          <button type="button" id="adt-del-row" class="btn btn-secondary btn-xs">행 −</button>
        </div>
      </div>
      <div id="adt-hot" style="margin-top:0.65rem;max-width:100%;overflow:auto"></div>
      <div id="adt-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="adt-run" class="btn btn-primary" style="width:100%;margin-top:1rem">ADT 가속 열화 분석 실행</button>
    </div>
    <div id="adt-result" class="glass-card"></div>
  </div>`;

  const syncSpecs = () => {
    body.querySelectorAll('.js-adt-sp-name').forEach(el => {
      localState.adtStresses[Number(el.dataset.idx)].name = el.value;
    });
    body.querySelectorAll('.js-adt-sp-type').forEach(el => {
      localState.adtStresses[Number(el.dataset.idx)].type = el.value;
    });
    body.querySelectorAll('.js-adt-sp-use').forEach(el => {
      localState.adtStresses[Number(el.dataset.idx)].useVal = parseFloat(el.value);
    });
    const thermal = localState.adtStresses.find(s => s.type === 'reciprocal_k');
    if (thermal && Number.isFinite(thermal.useVal)) localState.useTemp = thermal.useVal;
  };

  let adtStaleGuard = null;
  const initGrid = (rowsData) => {
    if (_hot) { _hot.destroy(); _hot = null; _hotTab = null; }
    const p = localState.adtStresses.length;
    const totalCols = p + 4; // [id, s1..sp, time, value, exclude]
    const exCol = totalCols - 1;
    const colHeaders = ['시료ID', ...localState.adtStresses.map(s => s.name), `시간 (${unitShort})`, '열화량', '제외'];
    const cols = [
      { type: 'text' },
      ...localState.adtStresses.map(() => ({ type: 'numeric' })),
      { type: 'numeric' },
      { type: 'numeric' },
      { type: 'checkbox' },
    ];
    const safeRows = Array.isArray(rowsData) && rowsData.length > 0
      ? rowsData
      : [Array(totalCols).fill('').map((v, i) => (i === exCol ? false : v))];
    const norm = safeRows.map(r => {
      const copy = r.slice();
      while (copy.length < totalCols) copy.push(copy.length === exCol ? false : '');
      if (typeof copy[exCol] !== 'boolean') copy[exCol] = copy[exCol] === true || copy[exCol] === 'true';
      return copy.slice(0, totalCols);
    });
    const stressWidths = localState.adtStresses.map(() => (p >= 2 ? 56 : 68));
    const colWidths = [46, ...stressWidths, 56, 60, 44];
    if (typeof window.Handsontable !== 'undefined') {
      _hot = new window.Handsontable(body.querySelector('#adt-hot'), {
        data: norm,
        colHeaders,
        colWidths,
        rowHeaders: true,
        rowHeights: getGridRowHeight(),
        height: 270,
        width: '100%',
        stretchH: totalCols <= 5 ? 'all' : 'none',
        minSpareRows: 0,
        licenseKey: 'non-commercial-and-evaluation',
        columns: cols,
        cells(row, col) {
          if (this.instance.getDataAtCell(row, exCol) === true && col !== exCol) {
            return { className: 'excluded-cell' };
          }
          return {};
        },
        afterChange(changes, source) {
          if (source === 'loadData' || !changes) return;
          setAdtSampleBadge(false);
          notifyDraftDirty();
          adtStaleGuard?.markStale();
          if (changes.some(([, col]) => col === exCol)) this.render();
        },
        afterCreateRow(index, amount, source) {
          if (source === 'loadData' || !_hot) return;
          localState.adtRows = _hot.getData().map(r => r.slice());
          setAdtSampleBadge(false);
          notifyDraftDirty();
          adtStaleGuard?.markStale();
        },
        afterRemoveRow(index, amount, physicalRows, source) {
          if (source === 'loadData' || !_hot) return;
          localState.adtRows = _hot.getData().map(r => r.slice());
          setAdtSampleBadge(false);
          notifyDraftDirty();
          adtStaleGuard?.markStale();
        },
      });
      _hotTab = 'adt';
    }
  };
  const setAdtSampleBadge = (flag) => {
    localState.isAdtSample = Boolean(flag);
    const b = body.querySelector('#adt-sample-badge');
    if (b) b.style.display = localState.isAdtSample ? 'inline-flex' : 'none';
  };

  if (!Array.isArray(localState.adtRows) || localState.adtRows.length === 0) {
    localState.adtRows = (ADT_PRESETS[localState.adtPreset] || ADT_PRESETS.arrhenius).makeRows();
  }
  initGrid(localState.adtRows);
  bindExpandGridToggle(body, () => { if (_hot) _hot.render(); });

  const run = () => {
    const errEl = body.querySelector('#adt-err');
    clearInlineError(errEl);
    try {
      syncSpecs();
      const adtThrV = parseFloat(body.querySelector('#adt-thr').value);
      if (!Number.isFinite(adtThrV)) throw new Error('유효한 고장 임계값(Threshold)을 입력하세요.');
      localState.adtThreshold = adtThrV;
      localState.adtPath = body.querySelector('#adt-path').value;
      localState.adtDist = body.querySelector('#adt-dist').value;
      localState.adtDirection = body.querySelector('#adt-dir').value;
      localState.adtBootstrap = Boolean(body.querySelector('#adt-boot')?.checked);
      const adtAdvPre = body.querySelector('#adt-adv-sum');
      if (adtAdvPre) adtAdvPre.textContent = `${fmtDegPathLabel(localState.adtPath)} · ${fmtDegDistLabel(localState.adtDist)} · ${localState.adtConfidence}%${localState.adtBootstrap ? ' · 부트스트랩' : ''}`;
      const adtConfNote = body.querySelector('#adt-conf-note');
      if (adtConfNote) adtConfNote.textContent = String(localState.adtConfidence);
      flushGrid();

      const p = localState.adtStresses.length;
      const exCol = p + 3;
      let excludedCount = 0;
      const data = [];
      for (const r of (localState.adtRows || [])) {
        if (!r || r[0] === null || r[0] === undefined || String(r[0]).trim() === '') continue;
        if (r[exCol] === true || r[exCol] === 'true') { excludedCount++; continue; }
        const stresses = [];
        let ok = true;
        for (let j = 0; j < p; j++) {
          const v = parseNumericCell(r[j + 1]);
          if (!Number.isFinite(v)) { ok = false; break; }
          stresses.push(v);
        }
        const time = parseNumericCell(r[p + 1]);
        const value = parseNumericCell(r[p + 2]);
        if (!ok || !Number.isFinite(time) || !Number.isFinite(value)) continue;
        data.push({ id: String(r[0]), stress: stresses[0], stresses, time, value });
      }
      if (excludedCount > 0) showToast(`제외 체크된 ${excludedCount}개 행을 건너뛰고 분석했습니다.`);

      const res = analyzeADT(data, {
        threshold: localState.adtThreshold,
        direction: localState.adtDirection,
        stressSpecs: localState.adtStresses,
        useTemp: localState.useTemp,
        pathModel: localState.adtPath,
        lifetimeDist: localState.adtDist,
        confidence: localState.adtConfidence / 100,
        bxPercent: localState.adtBxPercent,
        bootstrapSims: localState.adtBootstrap ? 500 : 0,
      });
      const pathCmp = compareADTPathModels(data, {
        threshold: localState.adtThreshold,
        direction: localState.adtDirection,
        stressSpecs: localState.adtStresses,
        useTemp: localState.useTemp,
        lifetimeDist: res.selectedDist || localState.adtDist,
        confidence: localState.adtConfidence / 100,
        bxPercent: localState.adtBxPercent,
        selectedPathModel: res.pathModel,
      });
      const insight = explainADT(res, unit);
      const bxPct = res.bxPercent ?? localState.adtBxPercent;
      const bxLabel = `B${bxPct}`;
      const bTarget = res.targetBx || res.distributionFit?.bxLife?.B10;
      const actualAdtDistKey = res.selectedDist || res.distributionFit?.distribution || localState.adtDist;
      const actualAdtDistLabel = DIST_LABELS_DEG[actualAdtDistKey] || actualAdtDistKey;
      const adtConfPct = Number(Number(localState.adtConfidence).toFixed(2));
      const bootBxCI = (res.bootstrapBxCI && res.bootstrapBxCI[0] !== null) ? res.bootstrapBxCI : res.bootstrapB10CI;
      const consBxVal = res.conservativeBx ?? res.conservativeB10;
      const isMulti = res.stressSpecs.length >= 2;
      const useSummary = res.stressSpecs.map(s => `${s.name}=${s.useVal}`).join(', ');

      const adtAdv = body.querySelector('#adt-adv-sum');
      if (adtAdv) adtAdv.textContent = `${fmtDegPathLabel(res.pathModel)}${localState.adtPath === 'auto' ? '(자동)' : ''} · ${actualAdtDistLabel}${localState.adtDist === 'auto' ? '(자동)' : ''} · ${adtConfPct}%${localState.adtBootstrap ? ' · 부트스트랩' : ''}`;

      const gllTerms = res.coefVector.slice(1).map((a, j) => `${a >= 0 ? '+' : '-'}${Math.abs(a).toFixed(4)}\\,X_{${j + 1},i}`).join(' ');
      const adtFormula = formulaStep(
        isMulti ? `1. ${modelTitle} 다중 선형회귀 OLS (개별 시료)` : `1. ${modelTitle} 선형회귀 OLS (개별 시료)`,
        `\\ln|b_i| = ${res.intercept.toFixed(4)} ${gllTerms}${res.pathModel === 'sqrt' ? '\\quad (\\text{확산 }\\sqrt{t}:\\, m=2)' : ''}`
      ) + res.stressParams.map(sp => formulaStep(
        sp.label,
        `${sp.latexSymbol || sp.shortLabel} = ${sp.value.toFixed(4)}${sp.unit ? `\\,\\text{${escHtml(sp.unit)}}` : ''}`
      )).join('') + formulaStep(
        `3. 추정 수명 분포 모수 및 ${bxLabel} 수명 산출식 (${actualAdtDistLabel})`,
        formatLifeDistLatex(res.distributionFit, bxPct, unitShort)
      );

      const cp = res.conservativeParam;
      const stripItems = [
        ...res.stressParams.map(sp => ({
          label: sp.shortLabel === 'Ea' ? 'Ea (eV)' : `${sp.name} (${sp.shortLabel})`,
          value: `${sp.value.toFixed(3)}${sp.unit ? ' ' + sp.unit : ''}`,
          tone: 'accent',
          sub: `CI ${fmtCI(sp.ci?.[0], sp.ci?.[1], 3)}`,
        })),
        { label: `${modelTitle} R²`, value: res.altR2.toFixed(4), sub: `경로: ${fmtDegPathLabel(res.pathModel)}` },
        {
          label: `${bxLabel} / B50 (사용 조건)`,
          value: bTarget ? `${fmtInt(bTarget.estimate)} ${unitShort}` : '—',
          tone: 'success',
          sub: `${res.medianLifetime ? `중앙수명(B50): ${fmtInt(res.medianLifetime)} ${unitShort}` : ''}${bTarget && formatLifeTranslation(bTarget.estimate, unit) ? `${res.medianLifetime ? ' · ' : ''}${formatLifeTranslation(bTarget.estimate, unit)}` : ''}`,
        },
        ...(bootBxCI?.[0] !== null
          ? [{
              label: `Bootstrap ${bxLabel} CI (${res.bootstrapSims}회)`,
              value: fmtCI(bootBxCI[0], bootBxCI[1], 0, ` ${unitShort}`),
              tone: 'warning',
              sub: '가속 모델 오차 포함',
            }]
          : (consBxVal !== null && cp
              ? [{
                  label: `보수적 ${bxLabel} (${cp.shortLabel} 하한)`,
                  value: `${fmtInt(consBxVal)} ${unitShort}`,
                  tone: 'warning',
                  sub: `${cp.shortLabel} 하한 ${cp.lower.toFixed(3)}${cp.unit ? ' ' + cp.unit : ''}${cp.isMultiFactor ? ' · 타 지수 고정' : ''}`,
                }]
              : [])),
      ];

      const obsVals = res.pathResults.flatMap(pr => pr.points.map(pt => pt.value)).filter(Number.isFinite);
      const obsMin = obsVals.length ? Math.min(...obsVals) : 0;
      const obsMax = obsVals.length ? Math.max(...obsVals) : 1;
      const obsSpan = Math.max(obsMax - obsMin, 1e-6);
      const thrFar = res.threshold > obsMax + obsSpan * 3 || res.threshold < obsMin - obsSpan * 3;
      const defaultShowThr = !thrFar;

      const fmtUnitStress = (u) => {
        if (Array.isArray(u.rawStresses) && u.rawStresses.length > 1) return u.rawStresses.join(' / ');
        const sp0 = res.stressSpecs[0];
        return sp0?.type === 'reciprocal_k' ? `${u.stress}°C` : `${u.stress}`;
      };
      const activeAdtPane = ['charts', 'diag', 'table'].includes(localState.adtPane) ? localState.adtPane : 'charts';
      const adtDistCmp = Array.isArray(res.distributionFit?.comparison) ? res.distributionFit.comparison : [];

      const resEl = body.querySelector('#adt-result');
      resEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.55rem">
          ${renderBxSelectorBar('adt-res', bxPct)}
          ${renderConfidenceBar('adt-res', localState.adtConfidence)}
        </div>
        ${renderMetricStrip(stripItems)}
        ${renderInsightCard(insight, 'adt')}

        <div class="seg-tabs">
          <button type="button" class="seg-btn${activeAdtPane === 'charts' ? ' active' : ''}" data-pane="charts">3단계 분석 차트</button>
          <button type="button" class="seg-btn${activeAdtPane === 'diag' ? ' active' : ''}" data-pane="diag">모델 · 분포 적합도 진단</button>
          <button type="button" class="seg-btn${activeAdtPane === 'table' ? ' active' : ''}" data-pane="table">시료별 외삽 수명 · 수식</button>
        </div>

        <div class="seg-pane${activeAdtPane === 'charts' ? ' active' : ''}" data-pane="charts">
          <div style="margin-bottom:1rem">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.35rem">
              <h4 class="chart-title" style="margin:0">① 스트레스 조건별 원본 열화 경로 (${escHtml(unit)} vs 열화량)</h4>
              <label style="display:inline-flex;align-items:center;gap:0.35rem;font-size:0.76rem;cursor:pointer;margin:0;white-space:nowrap">
                <input type="checkbox" id="adt-show-thr"${defaultShowThr ? ' checked' : ''} style="width:auto;margin:0">
                임계값(${escHtml(String(res.threshold))}) 기준선 표시
              </label>
            </div>
            <div class="chart-container" style="height:230px"><canvas id="adt-raw-chart"></canvas></div>
          </div>
          <div class="grid-2">
            <div>
              <h4 class="chart-title">② ${isMulti ? `${modelTitle} 적합 진단 (예측 vs 관측 ln|b|)` : `${modelTitle} 적합선`}</h4>
              <div class="chart-container" style="height:240px"><canvas id="adt-arr-chart"></canvas></div>
            </div>
            <div>
              <h4 class="chart-title">③ 사용 조건(${escHtml(useSummary)}) F(t) (${escHtml(actualAdtDistLabel)})</h4>
              <div class="chart-container" style="height:240px"><canvas id="adt-cdf-chart"></canvas></div>
            </div>
          </div>
          <p class="muted-text" style="font-size:0.75rem;margin-top:0.65rem">※ 2단계 근사법 특성상 가속 파라미터 추정 불확실성은 <code>F(t)</code> 신뢰구간에 직접 전파되지 않습니다. 상단 옵션에서 <strong>Student-t 회귀계수 + 시료 재샘플링 Bootstrap (${res.bootstrapSims >= 50 ? res.bootstrapSims : 500}회)</strong>을 켜면 다변량 Student-t 회귀계수 샘플링과 시료 복원추출을 결합해 모델 오차·시료 간 분산이 함께 반영된 ${bxLabel} 구간을 산출합니다.</p>
        </div>

        <div class="seg-pane${activeAdtPane === 'diag' ? ' active' : ''}" data-pane="diag">
          <h4 class="chart-title" style="display:inline-flex;align-items:center;gap:0.3rem">
            ① 열화 경로 모델 3종 비교 (행 클릭으로 전환)
            ${helpTooltip('1단계 시료별 열화 경로 적합도(Pooled AICc 최소)를 기준으로 최적 경로 모델을 판정합니다. 확산(√t) 모델은 선형 대비 가속 상수(Ea/n)가 2배 달라지므로 반드시 확인하세요.')}
          </h4>
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table class="compact-ci-table">
              <thead><tr>
                <th>열화 경로 모델</th>
                <th>1단계 평균 R²</th>
                <th>1단계 Pooled AICc ↓</th>
                <th>2단계 가속 R²</th>
                <th>가속 상수</th>
                <th>사용조건 ${bxLabel} (${escHtml(unitShort)})</th>
              </tr></thead>
              <tbody>${pathCmp.models.map(m => `
                <tr class="js-adt-pick-path${m.selected ? ' row-selected' : ''}" data-path="${escHtml(m.pathModel)}" style="cursor:pointer">
                  <td class="nowrap-cell"><strong>${escHtml(m.label)}</strong>${m.best ? ' <span class="badge-star">최적</span>' : ''}${m.selected ? ' <span class="badge-sel">선택</span>' : ''}</td>
                  <td class="nowrap-cell">${Number.isFinite(m.meanPathR2) ? m.meanPathR2.toFixed(4) : '—'}</td>
                  <td class="nowrap-cell">${Number.isFinite(m.pooledPathAICc) ? m.pooledPathAICc.toFixed(2) : '—'}</td>
                  <td class="nowrap-cell">${Number.isFinite(m.altR2) ? m.altR2.toFixed(4) : '—'}</td>
                  <td class="nowrap-cell">${m.primaryParam ? `${escHtml(m.primaryParam.shortLabel)}=${m.primaryParam.value.toFixed(3)}${m.primaryParam.unit ? ' ' + escHtml(m.primaryParam.unit) : ''}` : '—'}</td>
                  <td class="nowrap-cell">${m.targetBx !== null && Number.isFinite(m.targetBx) ? fmtInt(m.targetBx) : '—'}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
          ${pathCmp.excluded.length > 0
            ? `<div class="muted-text" style="font-size:0.75rem;margin:-0.55rem 0 0.85rem">※ 제외된 경로: ${pathCmp.excluded.map(ex => `<strong>${escHtml(ex.label)}</strong>(${escHtml(ex.reason)})`).join(', ')}</div>`
            : ''}

          ${adtDistCmp.length > 0 ? `
          <div id="adt-dist-diag" style="margin-bottom:0.9rem">
            <h4 class="chart-title">② 추정 수명 분포 적합도 비교 (${adtDistCmp.length}개 분포 · 행 클릭으로 전환)</h4>
            <div class="table-wrapper" style="margin-bottom:0.75rem">
              <table class="compact-ci-table">
                <thead><tr><th>분포 (행 클릭으로 전환)</th><th>AICc ↓</th><th>BIC</th><th>수정 AD</th></tr></thead>
                <tbody>${adtDistCmp.map(c => {
                  const isSel = c.dist === actualAdtDistKey;
                  return `<tr class="js-adt-pick-dist${isSel ? ' row-selected' : ''}" data-dist="${escHtml(c.dist)}" style="cursor:pointer">
                    <td class="nowrap-cell"><strong>${escHtml(DIST_LABELS_DEG[c.dist] || c.dist)}</strong>${c.best ? ' <span class="badge-star">최적</span>' : ''}${isSel ? ' <span class="badge-sel">선택</span>' : ''}</td>
                    <td class="nowrap-cell">${Number.isFinite(c.aic_c) ? c.aic_c.toFixed(2) : '—'}</td>
                    <td class="nowrap-cell">${Number.isFinite(c.bic) ? c.bic.toFixed(2) : '—'}</td>
                    <td class="nowrap-cell">${Number.isFinite(c.ad) ? c.ad.toFixed(4) : '—'}</td>
                  </tr>`;
                }).join('')}</tbody>
              </table>
            </div>
            ${res.distributionFit?.probPlot ? `<div class="chart-container" style="height:240px"><canvas id="adt-pseudo-prob"></canvas></div>` : ''}
          </div>` : ''}

          ${res.distributionFit?.bxLife ? `
          <h4 class="chart-title">③ 사용 조건 수명 분위수 표 (B1 · B5 · B10 · B50)</h4>
          ${renderQuantileTableHtml(res.distributionFit, res.targetBx, unitShort, adtConfPct, bootBxCI, res.bootstrapB50CI)}` : ''}

          <h4 class="chart-title" style="display:inline-flex;align-items:center;gap:0.3rem">
            ④ 가속 회귀 모수 유의성 검정 (Student-t)
            ${helpTooltip('스트레스 요인별 열화 속도(ln|bᵢ|) 회귀계수가 통계적으로 0과 다른지 t-검정으로 판정합니다.')}
          </h4>
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table class="compact-ci-table" data-export-table="degradation-adt-params.csv">
              <thead><tr>
                <th>인자</th><th>추정치</th><th>SE</th><th>${adtConfPct}% CI</th>
                <th>t-통계량 ${helpTooltip('회귀계수 추정치를 표준오차로 나눈 값(α̂/SE)입니다. 절댓값이 클수록 가속 인자 효과가 뚜렷합니다.')}</th>
                <th>p-value ${helpTooltip('귀무가설(인자 효과=0)이 참일 때 관측치 이상이 나올 확률입니다. 기준: p < α(1-신뢰수준)이면 유의.')}</th>
                <th>판정 ${helpTooltip('신뢰수준 기준 p < α이면 유의, p ≥ α이면 비유의(시료 보강 또는 단순 모델 검토).')}</th>
              </tr></thead>
              <tbody>${res.stressParams.map(sp => {
                const pTxt = Number.isFinite(sp.pValue) ? (sp.pValue < 0.0001 ? '< 0.0001' : sp.pValue.toFixed(4)) : '—';
                const badge = sp.significant === null || sp.significant === undefined ? '—'
                  : (sp.significant ? '<span class="goal-badge goal-pass" style="padding:0.1rem 0.45rem;font-size:0.72rem">유의</span>'
                                    : '<span class="goal-badge goal-warn" style="padding:0.1rem 0.45rem;font-size:0.72rem">비유의</span>');
                return `<tr>
                  <td class="nowrap-cell"><strong>${escHtml(sp.label)}</strong></td>
                  <td class="nowrap-cell">${sp.value.toFixed(4)}${sp.unit ? ' ' + escHtml(sp.unit) : ''}</td>
                  <td class="nowrap-cell">${sp.se !== null ? sp.se.toFixed(4) : '—'}</td>
                  <td class="nowrap-cell">${sp.ci?.[0] !== null ? fmtCI(sp.ci[0], sp.ci[1], 4) : '—'}</td>
                  <td class="nowrap-cell">${Number.isFinite(sp.tStat) ? sp.tStat.toFixed(2) : '—'}</td>
                  <td class="nowrap-cell">${pTxt}</td>
                  <td class="nowrap-cell">${badge}</td>
                </tr>`;
              }).join('')}</tbody>
            </table>
          </div>
          ${res.bpTest?.available ? `<p class="muted-text" style="font-size:0.75rem;margin:-0.4rem 0 0.75rem;display:flex;align-items:center;gap:0.3rem;flex-wrap:wrap"><span>등분산성 Breusch-Pagan(Koenker) 검정: LM = ${res.bpTest.stat.toFixed(3)} (df=${res.bpTest.df}), <strong>${res.bpTest.pValue < 0.0001 ? 'p < 0.0001' : `p = ${res.bpTest.pValue.toFixed(4)}`}</strong> (${res.bpTest.significant ? '이분산 의심' : '등분산 충족'})</span>${helpTooltip('의미: 스트레스 수준에 따라 잔차 산포(분산)가 일정한지 검정합니다.\n기준: p ≥ 0.05이면 등분산 충족, p < 0.05이면 이분산 의심(Student-t/Bootstrap 구간 함께 확인).')}</p>` : ''}
        </div>

        <div class="seg-pane${activeAdtPane === 'table' ? ' active' : ''}" data-pane="table">
          <h4 class="chart-title">시료별 외삽 가상 수명</h4>
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table class="compact-ci-table" data-export-table="degradation-adt-units.csv">
              <thead><tr><th>시료</th><th>스트레스</th><th>열화 속도 (bᵢ)</th><th>AF</th><th>예측 가상 수명 (${escHtml(unitShort)})</th></tr></thead>
              <tbody>${res.unitsWithLifetimes.map(u => `<tr>
                <td><strong>${escHtml(u.id)}</strong></td>
                <td class="nowrap-cell">${escHtml(fmtUnitStress(u))}</td>
                <td>${u.b_est.toExponential(3)}</td>
                <td>${fmtNum(u.af, 1)}×</td>
                <td>${fmtInt(u.tPseudo)}</td>
              </tr>`).join('')}</tbody>
            </table>
          </div>
          <div class="formula-section">${adtFormula}</div>
        </div>
        <div style="margin-top:0.85rem;display:flex;justify-content:flex-end;gap:0.5rem;flex-wrap:wrap">
          ${['weibull', 'exponential', 'lognormal'].includes(res.distributionFit?.distribution) ? `<button type="button" id="adt-to-rbd" class="btn btn-secondary btn-sm">RBD 블록 추가 →</button>` : ''}
          <button type="button" id="adt-to-analysis" class="btn btn-secondary btn-sm">추정 수명을 수명 분석으로 보내기 →</button>
          <button type="button" id="adt-to-acc" class="btn btn-secondary btn-sm">추정 파라미터로 가속 시험 설계 →</button>
        </div>
        ${renderAuditMeta([
          `제외 체크 행: ${excludedCount}건`,
          `가속 모델: ${modelTitle} (${fmtDegPathLabel(res.pathModel)} · ${actualAdtDistLabel})`,
          `신뢰수준: ${adtConfPct}% (${res.bootstrapSims >= 50 ? `Student-t 회귀계수 + 시료 재샘플링 Bootstrap ${res.bootstrapSims}회` : '2단계 근사'})`,
        ])}
      `;
      bindBxSelectorBar(resEl, 'adt-res', (val) => {
        localState.adtBxPercent = val;
        run();
      });
      bindConfidenceBar(resEl, 'adt-res', (num) => {
        localState.adtConfidence = num;
        run();
      });
      bindCommonInteractions(resEl);
      const drawAdtPseudoProb = () => {
        if (res.distributionFit?.probPlot) {
          Charts.drawProbabilityPlot('adt-pseudo-prob', res.distributionFit.probPlot, actualAdtDistLabel, unit, {
            plotData: res.distributionFit.plotData,
            showCI: true,
            confidence: res.confidence,
          });
        }
      };
      initSegmentTabs(resEl, (paneId) => {
        localState.adtPane = paneId;
        if (paneId === 'charts') Charts.resizeAll();
        if (paneId === 'diag') { drawAdtPseudoProb(); Charts.resizeAll(); }
        if (paneId === 'table') renderKaTeX(resEl);
      });
      if (activeAdtPane === 'diag') drawAdtPseudoProb();
      if (activeAdtPane === 'table') renderKaTeX(resEl);
      resEl.querySelector('#adt-to-rbd')?.addEventListener('click', () => {
        const df = res.distributionFit;
        if (!df) {
          showToast('추정된 수명 분포가 없어 RBD 블록을 추가할 수 없습니다.');
          return;
        }
        const p = df.params || {};
        const block = { name: `ADT (${modelTitle})`, distribution: df.distribution || 'weibull' };
        if (block.distribution === 'weibull') { block.eta = p.alpha; block.beta = p.beta; }
        else if (block.distribution === 'lognormal') { block.mu = p.mu; block.sigma = p.sigma; }
        else if (block.distribution === 'exponential') { block.mttf = df.mttf; }
        ctx.navigateTo('system', 'rbd', { addBlock: block });
      });
      resEl.querySelector('#adt-to-analysis')?.addEventListener('click', () => {
        if (!res.pseudoLifetimes || res.pseudoLifetimes.length < 2) {
          showToast('추정 수명이 2건 미만이어서 수명 분석으로 보낼 수 없습니다.');
          return;
        }
        const lifeRows = res.pseudoLifetimes.map(t => [Number(t.toFixed(2)), 'F', 1, false]);
        ctx.navigateTo('analysis', 'input', { fromDegradation: { rows: lifeRows, sourceLabel: 'ADT 가속열화 분석' } });
      });
      resEl.querySelector('#adt-to-acc')?.addEventListener('click', () => {
        const thermal = res.stressParams.find(s => s.type === 'reciprocal_k');
        const power = res.stressParams.find(s => s.type === 'log');
        const validEa = thermal && Number.isFinite(thermal.value) && thermal.value > 0;
        const validN = power && Number.isFinite(power.value) && power.value > 0;
        if (!validEa && !validN) {
          showToast('양수의 가속 파라미터(Ea/n)가 없어 가속 시험 설계에 적용할 수 없습니다.');
          return;
        }
        const payload = {
          model: 'arrhenius',
          ea: validEa ? thermal.value : undefined,
          nPower: validN ? power.value : undefined,
          nPeck: validN ? power.value : undefined,
          beta: res.distributionFit?.params?.beta,
          useTemp: validEa ? res.stressSpecs[res.stressParams.indexOf(thermal)]?.useVal : undefined,
          targetLife: b10?.estimate,
        };
        if (validEa && validN) {
          const isRH = /습도|rh|humid/i.test(power.name);
          payload.model = isRH ? 'peck' : 'arrhenius_power';
          const pVal = res.stressSpecs[res.stressParams.indexOf(power)]?.useVal;
          if (isRH) payload.useRH = pVal;
          else payload.useVolt = pVal;
        } else if (validN) {
          payload.model = 'inverse_power';
          payload.useVolt = res.stressSpecs[res.stressParams.indexOf(power)]?.useVal;
        }
        ctx.navigateTo('acceleration', 'design', { fromADT: payload });
      });
      Charts.drawADTRawPaths('adt-raw-chart', res, unit, { showThreshold: defaultShowThr });
      resEl.querySelector('#adt-show-thr')?.addEventListener('change', (ev) => {
        Charts.drawADTRawPaths('adt-raw-chart', res, unit, { showThreshold: Boolean(ev.target.checked) });
      });
      resEl.querySelectorAll('.js-adt-pick-path').forEach(tr => {
        tr.addEventListener('click', () => {
          const pm = tr.dataset.path;
          if (!pm || pm === localState.adtPath) return;
          localState.adtPath = pm;
          const sel = body.querySelector('#adt-path');
          if (sel) sel.value = pm;
          run();
        });
      });
      resEl.querySelectorAll('.js-adt-pick-dist').forEach(tr => {
        tr.addEventListener('click', () => {
          const d = tr.dataset.dist;
          if (!d || d === localState.adtDist) return;
          localState.adtDist = d;
          const sel = body.querySelector('#adt-dist');
          if (sel) sel.value = d;
          run();
        });
      });
      Charts.drawADTArrhenius('adt-arr-chart', res);
      if (res.distributionFit?.plotData) {
        const pd = res.distributionFit.plotData;
        Charts.drawLifeCurve('adt-cdf-chart', { x: pd.x, y: pd.cdf, lower: pd.cdfLower, upper: pd.cdfUpper, label: `F(t) 예측 불신뢰도 (${adtConfPct}% CI)`, color: Charts.getAccentColor(), unit, yAsPercent: true, yTitle: 'F(t) (%)', showB10Line: true, clipTailByCdf: true, cdf: pd.cdf });
      }
      adtStaleGuard?.clearStale();
    } catch (e) {
      Charts.destroyAll();
      adtStaleGuard?.clearStale();
      const resetAdt = () => {
        const pr = ADT_PRESETS[localState.adtPreset] || ADT_PRESETS.arrhenius;
        localState.adtStresses = pr.stresses.map(s => ({ ...s }));
        localState.adtRows = pr.makeRows();
        localState.adtThreshold = pr.threshold;
        localState.adtDirection = pr.direction || 'increasing';
        localState.adtPath = pr.pathModel || 'linear';
        renderADT(body, ctx);
      };
      const resEl = body.querySelector('#adt-result');
      if (resEl) {
        resEl.innerHTML = `
          <div class="ana-empty-guide">
            <div class="ana-empty-badge" style="color:var(--danger);border-color:rgba(239,68,68,0.35);background:var(--danger-bg)">입력 오류</div>
            <h3 class="section-title" style="margin:0.5rem 0 0.35rem">ADT 분석을 완료할 수 없습니다</h3>
            <p class="muted-text" style="margin:0 0 0.85rem;font-size:0.86rem">${escHtml(e.message)} 좌측 데이터를 수정하거나 기본 샘플로 초기화해 주세요.</p>
            <button type="button" id="adt-err-reset" class="btn btn-secondary btn-sm">기본 샘플로 초기화</button>
          </div>`;
        resEl.querySelector('#adt-err-reset')?.addEventListener('click', resetAdt);
      }
      renderInlineError(errEl, e.message, {
        resetLabel: '기본 샘플로 초기화',
        onReset: resetAdt,
      });
    }
  };

  body.querySelector('#adt-preset').addEventListener('change', (e) => {
    localState.adtPreset = e.target.value;
    const pr = ADT_PRESETS[localState.adtPreset] || ADT_PRESETS.arrhenius;
    localState.adtStresses = pr.stresses.map(s => ({ ...s }));
    localState.adtThreshold = pr.threshold;
    localState.adtDirection = pr.direction || 'increasing';
    localState.adtPath = 'auto';
    localState.adtRows = pr.makeRows();
    localState.adtBootstrap = true;
    localState.isAdtSample = true;
    renderADT(body, ctx);
  });
  body.querySelector('#adt-add-stress')?.addEventListener('click', () => {
    syncSpecs();
    const tV = parseFloat(body.querySelector('#adt-thr')?.value);
    if (Number.isFinite(tV)) localState.adtThreshold = tV;
    const oldP = localState.adtStresses.length;
    const curRows = _hot ? _hot.getData() : (localState.adtRows || []);
    localState.adtRows = curRows.map(r => {
      const next = r.slice();
      next.splice(oldP + 1, 0, next[0] ? 1 : '');
      return next;
    });
    localState.adtStresses.push({ name: `스트레스${oldP + 1}`, type: 'log', useVal: 1 });
    renderADT(body, ctx, { skipAutoRun: true });
    showToast('새 스트레스 열이 추가되었습니다. 각 행에 실제 스트레스 값을 입력한 뒤 분석을 실행하세요.');
  });
  body.querySelector('#adt-del-stress')?.addEventListener('click', () => {
    if (localState.adtStresses.length <= 1) return;
    syncSpecs();
    const tV = parseFloat(body.querySelector('#adt-thr')?.value);
    if (Number.isFinite(tV)) localState.adtThreshold = tV;
    const oldP = localState.adtStresses.length;
    const curRows = _hot ? _hot.getData() : (localState.adtRows || []);
    localState.adtRows = curRows.map(r => {
      const next = r.slice();
      next.splice(oldP, 1);
      return next;
    });
    localState.adtStresses.pop();
    renderADT(body, ctx);
  });

  body.querySelector('#adt-csv-tpl').addEventListener('click', () => {
    const dataCols = ['시료ID', ...localState.adtStresses.map(s => s.name), `시간(${unitShort})`, '열화량'];
    const curRows = _hot ? _hot.getData() : localState.adtRows;
    const nonEmptyCur = (Array.isArray(curRows) ? curRows : []).filter(r => r && String(r[0] ?? '').trim() !== '');
    const presetRows = (ADT_PRESETS[localState.adtPreset] || ADT_PRESETS.arrhenius).makeRows();
    const tplRows = (nonEmptyCur.length > 0 && nonEmptyCur[0].length >= dataCols.length)
      ? nonEmptyCur.map(r => r.slice(0, dataCols.length))
      : (presetRows.length > 0 && presetRows[0].length - 1 === dataCols.length)
      ? presetRows.map(r => r.slice(0, dataCols.length))
      : Array.from({ length: 3 }, (_, i) => [`U${i + 1}`, ...localState.adtStresses.map(s => s.useVal), i * 100, '']);
    downloadCSV(`rea-adt-${localState.adtPreset}-template.csv`, dataCols, tplRows);
    showToast('ADT CSV 샘플 양식을 다운로드했습니다.');
  });

  body.querySelector('#adt-sample').addEventListener('click', () => {
    const pr = ADT_PRESETS[localState.adtPreset] || ADT_PRESETS.arrhenius;
    localState.adtStresses = pr.stresses.map(s => ({ ...s }));
    localState.adtThreshold = pr.threshold;
    localState.adtDirection = pr.direction || 'increasing';
    localState.adtPath = 'auto';
    localState.adtRows = pr.makeRows();
    localState.isAdtSample = true;
    renderADT(body, ctx);
  });
  body.querySelector('#adt-paste-top')?.addEventListener('click', () => body.querySelector('#adt-paste')?.click());
  body.querySelector('#adt-clear-sheet')?.addEventListener('click', () => {
    Charts.destroyAll();
    adtStaleGuard?.clearStale();
    const cols = localState.adtStresses.length + 4;
    localState.adtRows = Array.from({ length: 5 }, () => {
      const row = Array(cols).fill('');
      row[cols - 1] = false;
      return row;
    });
    setAdtSampleBadge(false);
    initGrid(localState.adtRows);
    notifyDraftDirty();
    clearInlineError(body.querySelector('#adt-err'));
    const resEl = body.querySelector('#adt-result');
    if (resEl) resEl.innerHTML = `<div class="ana-empty-guide"><h3 class="section-title" style="margin:0 0 0.35rem">데이터가 비워졌습니다</h3><p class="muted-text" style="margin:0;font-size:0.86rem">엑셀 데이터를 붙여넣거나 좌측 시트에 직접 입력한 뒤 분석을 실행하세요.</p></div>`;
    showToast('ADT 시트를 비웠습니다.');
  });
  body.querySelector('#adt-add-row').addEventListener('click', () => {
    if (!_hot) return;
    const cols = _hot.countCols();
    const lastIdx = Math.max(0, _hot.countRows() - 1);
    _hot.alter('insert_row_below', lastIdx, 1);
    _hot.setDataAtCell(_hot.countRows() - 1, cols - 1, false, 'loadData');
    localState.adtRows = _hot.getData().map(r => r.slice());
    notifyDraftDirty();
  });
  body.querySelector('#adt-del-row').addEventListener('click', () => {
    if (!_hot || _hot.countRows() <= 1) return;
    _hot.alter('remove_row', _hot.countRows() - 1, 1);
    localState.adtRows = _hot.getData().map(r => r.slice());
    notifyDraftDirty();
  });
  body.querySelector('#adt-paste').addEventListener('click', () => {
    openPasteModal({
      title: 'ADT 가속 열화 데이터 붙여넣기',
      placeholder: localState.adtStresses.length >= 2 ? 'P1\t65\t70\t0\t10\nP1\t65\t70\t100\t12.5' : 'L1\t85\t0\t10\nL1\t85\t100\t12.5',
      onApply: (text) => {
        const parsed = parseTabularText(text, { preserveTextCols: [0] });
        if (parsed.rows.length > 0 && _hot) {
          const loadedCount = parsed.rows.length;
          const totalCols = localState.adtStresses.length + 4;
          const copy = parsed.rows.map(r => {
            const next = r.slice();
            while (next.length < totalCols) next.push(next.length === totalCols - 1 ? false : '');
            return next;
          });
          localState.adtRows = copy.map(r => r.slice());
          setAdtSampleBadge(false);
          initGrid(copy);
          showToast(`${loadedCount}개 행을 불러와 분석했습니다.`);
          run();
        }
      },
    });
  });
  body.querySelector('#adt-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || typeof window.XLSX === 'undefined' || !_hot) {
      e.target.value = '';
      return;
    }
    const wb = window.XLSX.read(await file.arrayBuffer());
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const needCols = localState.adtStresses.length + 3;
    const dataOnly = rows.filter(r => r.length >= needCols && Number.isFinite(parseNumericCell(r[1])));
    if (dataOnly.length > 0) {
      const loadedCount = dataOnly.length;
      const totalCols = localState.adtStresses.length + 4;
      const copy = dataOnly.map(r => {
        const next = r.slice();
        while (next.length < totalCols) next.push(next.length === totalCols - 1 ? false : '');
        return next;
      });
      localState.adtRows = copy.map(r => r.slice());
      setAdtSampleBadge(false);
      initGrid(copy);
      showToast(`${file.name}에서 ${loadedCount}개 행을 불러와 분석했습니다.`);
      run();
    }
    e.target.value = '';
  });
  ['#adt-path', '#adt-dir', '#adt-dist', '#adt-boot'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('change', run);
  });
  ['#adt-thr'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); run(); }
    });
  });
  body.querySelectorAll('.js-adt-sp-name').forEach(el => {
    el.addEventListener('change', () => {
      syncSpecs();
      if (_hot) {
        _hot.updateSettings({
          colHeaders: ['시료ID', ...localState.adtStresses.map(s => s.name), `시간 (${unitShort})`, '열화량', '제외'],
        });
      }
      adtStaleGuard?.markStale();
    });
  });
  body.querySelectorAll('.js-adt-sp-use').forEach(el => {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); run(); }
    });
  });
  body.querySelector('#adt-run').addEventListener('click', () => { run(); adtStaleGuard?.clearStale(); scrollToResultOnMobile(body.querySelector('#adt-result')); });
  adtStaleGuard = bindStaleResultGuard(body, '#adt-run', '#adt-result', { onRun: () => { run(); adtStaleGuard?.clearStale(); } });
  bindCommonInteractions(body);
  if (skipAutoRun) {
    const resEl = body.querySelector('#adt-result');
    if (resEl) {
      resEl.innerHTML = `<div class="ana-empty-guide"><h3 class="section-title" style="margin:0 0 0.35rem">새 스트레스 요인이 추가되었습니다</h3><p class="muted-text" style="margin:0;font-size:0.86rem">좌측 입력표의 새 스트레스 열에 2개 이상의 수준 값을 입력한 뒤 <strong>ADT 가속 열화 분석 실행</strong>을 눌러 주세요.</p></div>`;
    }
  } else {
    run();
  }
}

// ═══════════════════════════════════════════════════════════════
// 3. 파괴 열화 (Destructive Degradation) (#degradation/destructive)
// ═══════════════════════════════════════════════════════════════
function renderDestructive(body, ctx) {
  const unit = ctx.state.unit;
  const unitShort = unit === '시간' ? 'h' : unit;
  const stresses = localState.destStresses || [];
  const p = stresses.length;
  const pathLabelMap = { linear: '선형 (t)', sqrt: '확산 (√t)', log1p: '로그 (ln(t+1))', log1p_time: '로그 시간가속 (ln(AF·t+1))' };

  const curStressMode = p === 0
    ? 'single'
    : p === 1
    ? (stresses[0].type === 'log' ? 'ipl' : 'arrhenius')
    : 'peck';

  const stressConfigHtml = p === 0
    ? `<div class="muted-text" style="font-size:0.78rem;padding:0.45rem 0.6rem;border-radius:8px;background:var(--bg-tertiary);border:1px solid var(--border-color)">단일 조건 모드: 스트레스 열 없이 <code>(시간, 측정값)</code> 단면 데이터에 직접 적합합니다.</div>`
    : `<div class="form-group" style="margin-bottom:0">
        <div class="muted-text" style="font-size:0.76rem;margin-bottom:0.35rem">가속 스트레스 사용 조건 (S_use)</div>
        ${stresses.map((s, idx) => `
          <div class="form-row" style="margin-bottom:0.35rem">
            <input type="text" class="js-dest-sname" data-idx="${idx}" value="${escHtml(s.name)}" aria-label="스트레스 이름" style="font-size:0.8rem">
            <input type="number" data-allow-negative="1" class="js-dest-suse" data-idx="${idx}" value="${s.useVal}" step="any" placeholder="사용조건" aria-label="사용 조건" style="font-size:0.8rem">
          </div>`).join('')}
      </div>`;

  body.innerHTML = `
    <div class="grid-cols-1-2">
      <div class="glass-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;margin-bottom:0.65rem;flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap">
            <h3 class="section-title" style="margin:0">파괴 열화 (단면 MLE)</h3>
            <span class="sample-state-badge" id="dest-sample-badge" style="display:${localState.isDestSample ? 'inline-flex' : 'none'}">예제 샘플 적용 중</span>
          </div>
          <button type="button" class="btn btn-secondary btn-xs js-expand-grid">입력표 넓게 보기 ⤢</button>
        </div>

        <div class="form-group">
          ${labelWithHelp('예제 프리셋 / 모델', '전단강도·박리강도·절연파괴 등 시료당 1회만 측정하는 파괴 시험 데이터를 선택합니다.', 'dest-preset')}
          <select id="dest-preset">
            ${Object.entries(DEST_PRESETS).map(([k, v]) => `<option value="${k}"${localState.destPreset === k ? ' selected' : ''}>${escHtml(v.label)}</option>`).join('')}
          </select>
        </div>

        <div class="form-row">
          <div class="form-group">
            ${labelWithHelp('고장 임계값 (D_f)', '열화량/강도가 도달하면 고장으로 판정하는 규격 한계선입니다.', 'dest-thr')}
            <input type="number" data-allow-negative="1" id="dest-thr" value="${localState.destThreshold}" step="any">
          </div>
          <div class="form-group">
            ${labelWithHelp('열화 방향', '강도 저하(전단·접착·전압)는 감소형, 저항·크랙 성장은 증가형을 선택합니다.', 'dest-dir')}
            <select id="dest-dir">
              <option value="decreasing"${localState.destDirection === 'decreasing' ? ' selected' : ''}>감소형 (↓)</option>
              <option value="increasing"${localState.destDirection === 'increasing' ? ' selected' : ''}>증가형 (↑)</option>
            </select>
          </div>
        </div>

        <details class="accordion-details" style="margin-bottom:0.75rem">
          <summary class="accordion-summary">모델 옵션 (<span id="dest-adv-sum">${escHtml(pathLabelMap[localState.destPath] || localState.destPath)} · ${localState.destResponseDist === 'lognormal' ? 'Lognormal' : 'Normal'} · ${localState.destConfidence}%</span>)</summary>
          <div class="accordion-content">
            <div class="form-row">
              <div class="form-group">
                ${labelWithHelp('시간 변환 φ(t)', '선형 t, 확산 법칙 √t, 초기 급변 로그 ln(t+1) 중 선택합니다.', 'dest-path')}
                <select id="dest-path">
                  <option value="linear"${localState.destPath === 'linear' ? ' selected' : ''}>선형 (t)</option>
                  <option value="sqrt"${localState.destPath === 'sqrt' ? ' selected' : ''}>확산 (√t)</option>
                  <option value="log1p"${localState.destPath === 'log1p' ? ' selected' : ''}>로그 (ln(t+1))</option>
                  <option value="log1p_time"${localState.destPath === 'log1p_time' ? ' selected' : ''}>로그 시간가속 (ln(AF·t+1))</option>
                </select>
              </div>
              <div class="form-group">
                ${labelWithHelp('응답 분포', '양수 강도/저항 데이터의 오른쪽 치우침을 반영하려면 Lognormal을 선택합니다. AICc는 원척도 야코비안이 반영되어 Normal과 직접 비교 가능합니다.', 'dest-rdist')}
                <select id="dest-rdist">
                  <option value="normal"${localState.destResponseDist === 'normal' ? ' selected' : ''}>정규 (Normal)</option>
                  <option value="lognormal"${localState.destResponseDist === 'lognormal' ? ' selected' : ''}>로그정규 (Lognormal)</option>
                </select>
              </div>
            </div>
            <div class="form-group" style="margin-bottom:0.55rem">
              ${labelWithHelp('스트레스 구성 모드', '단일 조건(시간만) 또는 가속 모델(Arrhenius/IPL/Peck)로 입력 열을 전환합니다.', 'dest-stress-mode')}
              <select id="dest-stress-mode">
                <option value="single"${curStressMode === 'single' ? ' selected' : ''}>단일 조건 (시간만)</option>
                <option value="arrhenius"${curStressMode === 'arrhenius' ? ' selected' : ''}>온도 단독 (Arrhenius)</option>
                <option value="ipl"${curStressMode === 'ipl' ? ' selected' : ''}>전압/하중 단독 (IPL)</option>
                <option value="peck"${curStressMode === 'peck' ? ' selected' : ''}>온도 + 습도 (Peck)</option>
              </select>
            </div>
            <div class="muted-text" style="font-size:0.74rem;margin:-0.15rem 0 0.55rem">※ 신뢰수준(현재 <span id="dest-conf-note">${localState.destConfidence}</span>%)은 우측 결과 상단 바에서 변경할 수 있습니다.</div>
            ${stressConfigHtml}
          </div>
        </details>

        <div class="compact-toolbar">
          <details class="compact-menu compact-menu-left">
            <summary class="btn btn-secondary btn-xs">가져오기 ▾</summary>
            <div class="menu-popover">
              <button type="button" id="dest-paste" class="menu-item">클립보드 붙여넣기</button>
              <label class="menu-item">Excel / CSV 파일<input type="file" id="dest-file" accept=".xlsx,.xls,.csv" style="display:none"></label>
              <button type="button" id="dest-csv-tpl" class="menu-item">샘플 양식(CSV) 다운로드</button>
            </div>
          </details>
          <button type="button" id="dest-paste-top" class="btn btn-secondary btn-xs">엑셀 붙여넣기</button>
          <button type="button" id="dest-sample" class="btn btn-secondary btn-xs">예제 불러오기</button>
          <button type="button" id="dest-clear-sheet" class="btn btn-secondary btn-xs">시트 비우기</button>
          <button type="button" id="dest-add-row" class="btn btn-secondary btn-xs">행 +</button>
          <button type="button" id="dest-del-row" class="btn btn-secondary btn-xs">행 −</button>
        </div>

        <div id="dest-grid" style="height:260px;overflow:hidden;margin-bottom:0.75rem"></div>
        <button type="button" id="dest-run" class="btn btn-primary" style="width:100%">파괴 열화 MLE 분석 실행</button>
        <div id="dest-err" style="display:none;margin-top:0.65rem"></div>
      </div>

      <div id="dest-result"></div>
    </div>
  `;

  bindExpandGridToggle(body, () => {
    if (_hot) _hot.render();
    Charts.resizeAll();
  });

  let destStaleGuard = null;
  const initGrid = (rows) => {
    if (_hot) { _hot.destroy(); _hot = null; }
    _hotTab = 'destructive';
    const curStresses = localState.destStresses || [];
    const colHeaders = [...curStresses.map(s => s.name), `시간 (${unitShort})`, '측정값', '제외'];
    const totalCols = curStresses.length + 3;
    const columns = [
      ...curStresses.map(() => ({ type: 'numeric' })),
      { type: 'numeric' },
      { type: 'numeric' },
      { type: 'checkbox' },
    ];
    const colWidths = curStresses.length === 0
      ? [95, 95, 48]
      : curStresses.length === 1
      ? [72, 72, 78, 46]
      : [58, 58, 62, 68, 44];
    const exCol = totalCols - 1;
    const padded = rows.map(r => {
      const next = r.slice(0, totalCols);
      while (next.length < totalCols) next.push(next.length === exCol ? false : '');
      if (typeof next[exCol] !== 'boolean') next[exCol] = next[exCol] === true || next[exCol] === 'true';
      return next;
    });
    _hot = new window.Handsontable(body.querySelector('#dest-grid'), {
      data: padded,
      colHeaders,
      columns,
      colWidths,
      rowHeaders: true,
      rowHeights: getGridRowHeight(),
      width: '100%',
      height: 260,
      stretchH: 'all',
      minSpareRows: 0,
      licenseKey: 'non-commercial-and-evaluation',
      cells(row, col) {
        if (this.instance.getDataAtCell(row, exCol) === true && col !== exCol) {
          return { className: 'excluded-cell' };
        }
        return {};
      },
      afterChange(changes, source) {
        if (source === 'loadData' || !changes) return;
        setDestSampleBadge(false);
        notifyDraftDirty();
        destStaleGuard?.markStale();
        if (changes.some(([, col]) => col === exCol)) this.render();
      },
      afterCreateRow(index, amount, source) {
        if (source === 'loadData' || !_hot) return;
        localState.destRows = _hot.getData().map(r => r.slice());
        setDestSampleBadge(false);
        notifyDraftDirty();
        destStaleGuard?.markStale();
      },
      afterRemoveRow(index, amount, physicalRows, source) {
        if (source === 'loadData' || !_hot) return;
        localState.destRows = _hot.getData().map(r => r.slice());
        setDestSampleBadge(false);
        notifyDraftDirty();
        destStaleGuard?.markStale();
      },
    });
  };
  const setDestSampleBadge = (flag) => {
    localState.isDestSample = Boolean(flag);
    const b = body.querySelector('#dest-sample-badge');
    if (b) b.style.display = localState.isDestSample ? 'inline-flex' : 'none';
  };
  initGrid(localState.destRows);

  const resetDest = () => {
    const pr = DEST_PRESETS[localState.destPreset] || DEST_PRESETS.shear_arrhenius;
    localState.destStresses = pr.stresses.map(s => ({ ...s }));
    localState.destThreshold = pr.threshold;
    localState.destDirection = pr.direction;
    localState.destPath = pr.pathModel;
    localState.destRows = pr.makeRows();
    renderDestructive(body, ctx);
  };

  const run = () => {
    const errEl = body.querySelector('#dest-err');
    const resEl = body.querySelector('#dest-result');
    clearInlineError(errEl);
    try {
      const dtV = parseFloat(body.querySelector('#dest-thr').value);
      if (!Number.isFinite(dtV)) throw new Error('유효한 고장 임계값(Threshold)을 입력하세요.');
      localState.destThreshold = dtV;
      localState.destDirection = body.querySelector('#dest-dir').value;
      localState.destPath = body.querySelector('#dest-path').value;
      localState.destResponseDist = body.querySelector('#dest-rdist')?.value || 'normal';
      body.querySelectorAll('.js-dest-sname').forEach(el => {
        const i = parseInt(el.dataset.idx, 10);
        if (localState.destStresses[i]) localState.destStresses[i].name = el.value.trim() || `S${i + 1}`;
      });
      body.querySelectorAll('.js-dest-suse').forEach(el => {
        const i = parseInt(el.dataset.idx, 10);
        if (localState.destStresses[i]) localState.destStresses[i].useVal = parseFloat(el.value);
      });

      const advSum = body.querySelector('#dest-adv-sum');
      if (advSum) advSum.textContent = `${pathLabelMap[localState.destPath] || localState.destPath} · ${localState.destResponseDist === 'lognormal' ? 'Lognormal' : 'Normal'} · ${localState.destConfidence}%`;
      const destConfNote = body.querySelector('#dest-conf-note');
      if (destConfNote) destConfNote.textContent = String(localState.destConfidence);

      const curP = localState.destStresses.length;
      const exCol = curP + 2;
      const raw = _hot ? _hot.getData() : localState.destRows;
      localState.destRows = raw.map(r => r.slice());
      const data = [];
      let excludedCount = 0;
      for (const r of raw) {
        if (!r || r[curP] === '' || r[curP] === null || r[curP] === undefined) continue;
        if (r[exCol] === true || r[exCol] === 'true') { excludedCount++; continue; }
        const t = parseNumericCell(r[curP]);
        const v = parseNumericCell(r[curP + 1]);
        if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
        const stVals = [];
        let okS = true;
        for (let j = 0; j < curP; j++) {
          const sv = parseNumericCell(r[j]);
          if (!Number.isFinite(sv)) { okS = false; break; }
          stVals.push(sv);
        }
        if (!okS) continue;
        data.push({ stresses: stVals, time: t, value: v });
      }

      const res = analyzeDestructiveDegradation(data, {
        threshold: localState.destThreshold,
        direction: localState.destDirection,
        stressSpecs: localState.destStresses,
        pathModel: localState.destPath,
        responseDist: localState.destResponseDist,
        confidence: localState.destConfidence / 100,
      });
      const modelCmp = compareDestructiveModels(data, {
        threshold: localState.destThreshold,
        direction: localState.destDirection,
        stressSpecs: localState.destStresses,
        pathModel: localState.destPath,
        responseDist: localState.destResponseDist,
        confidence: localState.destConfidence / 100,
      });
      const insight = explainDestructiveDegradation(res, unit);
      const b10 = res.bxLife?.B10;
      const b50 = res.bxLife?.B50;
      const confPct = Math.round(res.confidence * 100);
      const isSingle = curP === 0;
      const fmtLifeCompact = (v) => {
        if (!Number.isFinite(v)) return '—';
        if (Math.abs(v) >= 1e9) return v.toExponential(2);
        return fmtInt(v);
      };
      const kpiCards = [
        {
          label: `사용조건 B10 (${confPct}% CI)`,
          value: b10 && Number.isFinite(b10.estimate) ? `${fmtLifeCompact(b10.estimate)} ${unitShort}` : '—',
          sub: [
            b10 && b10.lower !== null ? (Math.abs(b10.upper) >= 1e9 ? `[${b10.lower.toExponential(2)} ~ ${b10.upper.toExponential(2)}]` : fmtCI(b10.lower, b10.upper, 0)) : '',
            b10 ? formatLifeTranslation(b10.estimate, unit) : '',
          ].filter(Boolean).join(' · '),
          tone: 'accent',
        },
        {
          label: '중앙 수명 (B50)',
          value: b50 && Number.isFinite(b50.estimate) ? `${fmtLifeCompact(b50.estimate)} ${unitShort}` : '—',
        },
        ...res.stressParams.map(sp => ({
          label: `${sp.name} (${sp.shortLabel || sp.symbol})`,
          value: `${sp.value.toFixed(3)}${sp.unit ? ' ' + sp.unit : ''}`,
          sub: sp.lower !== null ? fmtCI(sp.lower, sp.upper, 3) : '',
          tone: 'success',
        })),
        { label: '잔차 표준편차 (σ)', value: res.sigma.toFixed(3) },
        { label: '결정계수 (R²)', value: res.r2.toFixed(4) },
      ];
      const useSummary = isSingle
        ? '단일 조건'
        : res.stressSpecs.map(s => `${s.name}=${s.useVal}`).join(', ');
      const activePane = localState.destPane || 'charts';

      const isLogN = res.responseDist === 'lognormal';
      const isLogTimeAccel = localState.destPath === 'log1p_time';
      const phiLatex = localState.destPath === 'sqrt' ? '\\sqrt{t}' : localState.destPath === 'log1p' ? '\\ln(t+1)' : 't';
      const stressTermLatex = isSingle
        ? ''
        : `\\exp\\!\\left(${res.stressParams.map((sp, j) => `${res.gammaHat[j].toFixed(3)}\\,(x_${j + 1}-x_{\\text{use},${j + 1}})`).join(' + ')}\\right)`;
      const respLatex = isLogN ? '\\ln Y(t, S)' : 'Y(t, S)';
      const thrLatex = isLogN ? '\\ln D_f' : 'D_f';
      const muEqLatex = isLogTimeAccel
        ? `\\begin{aligned} ${respLatex} &\\sim N\\!\\left(\\mu(t, S),\\, \\sigma^2\\right) \\\\ \\mu(t, S) &= ${res.beta0.toFixed(3)} ${res.beta1Use >= 0 ? '+' : '-'} ${Math.abs(res.beta1Use).toExponential(3)}\\,\\ln\\!\\left(t \\cdot e^{\\eta(S)} + 1\\right) \\end{aligned}`
        : stressTermLatex
        ? `\\begin{aligned} ${respLatex} &\\sim N\\!\\left(\\mu(t, S),\\, \\sigma^2\\right) \\\\ \\mu(t, S) &= ${res.beta0.toFixed(3)} ${res.beta1Use >= 0 ? '+' : '-'} ${Math.abs(res.beta1Use).toExponential(3)}\\,${phiLatex}\\,${stressTermLatex} \\end{aligned}`
        : `${respLatex} \\sim N\\!\\left(\\mu(t, S),\\, \\sigma^2\\right), \\quad \\mu(t, S) = ${res.beta0.toFixed(3)} ${res.beta1Use >= 0 ? '+' : '-'} ${Math.abs(res.beta1Use).toExponential(3)}\\,${phiLatex}`;
      const formulaHtml =
        formulaStep(`파괴 열화 ${isLogN ? '로그정규' : '정규'} 분포 모델 (JMP 표준)`, muEqLatex) +
        formulaStep('임계값 도달 고장 확률 & z-공간 Delta Method 신뢰구간', `\\begin{aligned} F(t\\mid S_{\\text{use}}) &= \\Phi\\!\\left(z(t)\\right), \\quad z(t) = ${localState.destDirection === 'increasing' ? '+' : '-'}\\frac{\\mu(t, S_{\\text{use}}) - ${thrLatex}}{\\sigma} \\\\ \\text{CI} &= \\Phi\\!\\left(z(t) \\pm z_{\\alpha/2}\\,\\text{SE}_z\\right) \\end{aligned}`);

      const bxRows = [['B1', res.bxLife.B1], ['B5', res.bxLife.B5], ['B10', res.bxLife.B10], ['B50', res.bxLife.B50], ['B90', res.bxLife.B90]];

      resEl.innerHTML = `
        <div class="glass-card">
          <div style="display:flex;justify-content:flex-end;margin-bottom:0.55rem">${renderConfidenceBar('dest-res', localState.destConfidence)}</div>
          ${renderMetricStrip(kpiCards)}
          ${renderInsightCard(insight, 'destructive')}
          <div style="margin-top:0.65rem;display:flex;gap:0.5rem;flex-wrap:wrap">
            ${!isSingle ? `<button type="button" id="dest-to-acc" class="btn btn-secondary btn-xs">이 Ea·n으로 가속 시험 설계 →</button>` : ''}
            ${(b10 && b50 && Number.isFinite(b10.estimate) && Number.isFinite(b50.estimate) && b10.estimate > 0 && b50.estimate > b10.estimate)
              ? `<button type="button" id="dest-to-rbd" class="btn btn-secondary btn-xs">RBD 블록 추가 →</button>
                 <button type="button" id="dest-to-analysis" class="btn btn-secondary btn-xs">대표 분위수 → 수명 분석 →</button>`
              : ''}
          </div>

          <div class="seg-tabs">
            <button type="button" class="seg-btn${activePane === 'charts' ? ' active' : ''}" data-pane="charts">파괴 열화 차트</button>
            <button type="button" class="seg-btn${activePane === 'params' ? ' active' : ''}" data-pane="params">모수 · 분위수 · AF 표</button>
            <button type="button" class="seg-btn${activePane === 'formula' ? ' active' : ''}" data-pane="formula">수식</button>
          </div>

          <div class="seg-pane${activePane === 'charts' ? ' active' : ''}" data-pane="charts">
            <div style="margin-bottom:1rem">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.35rem">
                <h4 class="chart-title" style="margin:0">① 단면 산점도 + ${isLogN ? '중앙값 exp(μ) · exp(μ±2σ)' : 'μ(t) ± 2σ'} 밴드 + 임계값 (${escHtml(String(res.threshold))})</h4>
                <div style="display:flex;gap:0.75rem;flex-wrap:wrap;font-size:0.75rem">
                  <label style="display:inline-flex;align-items:center;gap:0.3rem;cursor:pointer;margin:0;white-space:nowrap">
                    <input type="checkbox" id="dest-show-bands"${localState.destShowBands ? ' checked' : ''} style="width:auto;margin:0">±2σ 밴드 표시
                  </label>
                  <label style="display:inline-flex;align-items:center;gap:0.3rem;cursor:pointer;margin:0;white-space:nowrap">
                    <input type="checkbox" id="dest-show-thr"${localState.destShowThr ? ' checked' : ''} style="width:auto;margin:0">임계값선 표시
                  </label>
                </div>
              </div>
              <div class="chart-container" style="height:260px"><canvas id="dest-path-chart"></canvas></div>
            </div>
            <div>
              <h4 class="chart-title">② 사용 조건 (${escHtml(useSummary)}) F(t) (${confPct}% z-공간 Delta CI)</h4>
              ${res.directionMismatch
                ? `<div class="info-box warning" style="margin-top:0.4rem">추정 기울기가 지정 방향(${localState.destDirection === 'decreasing' ? '감소' : '증가'})과 반대이므로 사용조건 F(t) 곡선을 표시하지 않습니다. 열화 방향 또는 데이터를 확인하세요.</div>`
                : `<div class="chart-container" style="height:250px"><canvas id="dest-cdf-chart"></canvas></div>`}
            </div>
          </div>

          <div class="seg-pane${activePane === 'params' ? ' active' : ''}" data-pane="params">
            ${modelCmp.length > 0 ? `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.35rem">
              <h4 class="chart-title" style="margin:0">4개 시간 경로 모델 자동 비교 (행 클릭으로 전환)</h4>
              ${res.lofTest?.available
                ? `<span class="goal-badge ${res.lofTest.significant ? 'goal-warn' : 'goal-pass'}" style="padding:0.1rem 0.45rem;font-size:0.72rem">${res.lofTest.significant ? '⚠ 다른 경로 모델 추천' : '✓ 경로 모양 타당'} (LOF ${res.lofTest.pValue < 0.0001 ? 'p < 0.0001' : `p = ${res.lofTest.pValue.toFixed(4)}`})</span>`
                : ''}
            </div>
            <div class="table-wrapper" style="margin-bottom:0.85rem">
              <table class="compact-ci-table">
                <thead><tr><th>시간 경로</th><th>AICc ↓</th><th>R²</th><th>LOF p</th><th>사용조건 B10 (${escHtml(unitShort)})</th></tr></thead>
                <tbody>${modelCmp.map(m => `<tr class="js-dest-pick-path${m.selected ? ' row-selected' : ''}" data-path="${escHtml(m.pathModel)}" style="cursor:pointer">
                  <td class="nowrap-cell"><strong>${escHtml(m.label)}</strong>${m.best ? ' <span class="badge-star">최적</span>' : ''}${m.selected ? ' <span class="badge-sel">선택</span>' : ''}</td>
                  <td class="nowrap-cell">${Number.isFinite(m.aicc) ? m.aicc.toFixed(2) : '—'}</td>
                  <td class="nowrap-cell">${Number.isFinite(m.r2) ? m.r2.toFixed(4) : '—'}</td>
                  <td class="nowrap-cell">${m.lofP !== null ? (m.lofP < 0.0001 ? '< 0.0001' : m.lofP.toFixed(4)) : '—'}</td>
                  <td class="nowrap-cell">${m.b10 !== null && Number.isFinite(m.b10) ? fmtLifeCompact(m.b10) : '—'}</td>
                </tr>`).join('')}</tbody>
              </table>
            </div>` : ''}
            <h4 class="chart-title" style="display:inline-flex;align-items:center;gap:0.3rem">
              MLE 모수 추정치 · 유의성 검정 (Wald Z)
              ${helpTooltip('파괴 열화 직접 MLE로 추정한 각 가속 파라미터의 효과가 통계적으로 0과 다른지 Wald Z 검정으로 판정합니다.')}
            </h4>
            <div class="table-wrapper" style="margin-bottom:0.55rem">
              <table class="compact-ci-table" data-export-table="destructive-params.csv">
                <thead><tr>
                  <th class="nowrap-cell">모수</th><th class="nowrap-cell">추정치</th><th class="nowrap-cell">SE</th><th class="nowrap-cell">${confPct}% 신뢰구간</th>
                  <th class="nowrap-cell">p-value ${helpTooltip('Wald Z 양측 검정 p-value입니다. 기준: p < α(1-신뢰수준)이면 해당 가속 인자가 유의합니다.')}</th>
                  <th class="nowrap-cell">판정 ${helpTooltip('p < α이면 유의(가속 효과 확인), p ≥ α이면 비유의(인자 제외 또는 데이터 보강 검토).')}</th>
                </tr></thead>
                <tbody>
                  <tr><td class="nowrap-cell"><strong>절편 (β₀)</strong></td><td class="nowrap-cell">${res.beta0.toFixed(4)}</td><td class="nowrap-cell">${res.beta0SE !== null ? res.beta0SE.toFixed(4) : '—'}</td><td class="nowrap-cell">—</td><td class="nowrap-cell">—</td><td class="nowrap-cell">—</td></tr>
                  <tr><td class="nowrap-cell"><strong>사용조건 기울기 (β₁)</strong></td><td class="nowrap-cell">${res.beta1Use.toExponential(4)}</td><td class="nowrap-cell">${res.beta1UseSE !== null ? res.beta1UseSE.toExponential(3) : '—'}</td><td class="nowrap-cell">—</td><td class="nowrap-cell">—</td><td class="nowrap-cell">—</td></tr>
                  <tr><td class="nowrap-cell"><strong>잔차 표준편차 (σ)</strong></td><td class="nowrap-cell">${res.sigma.toFixed(4)}</td><td class="nowrap-cell">${res.sigmaSE !== null ? res.sigmaSE.toFixed(4) : '—'}</td><td class="nowrap-cell">${res.sigmaCI[0] !== null ? fmtCI(res.sigmaCI[0], res.sigmaCI[1], 4) : '—'}</td><td class="nowrap-cell">—</td><td class="nowrap-cell">—</td></tr>
                  ${res.stressParams.map(sp => {
                    const pTxt = Number.isFinite(sp.pValue) ? (sp.pValue < 0.0001 ? '< 0.0001' : sp.pValue.toFixed(4)) : '—';
                    const badge = sp.significant === null || sp.significant === undefined ? '—'
                      : (sp.significant ? '<span class="goal-badge goal-pass" style="padding:0.1rem 0.45rem;font-size:0.72rem">유의</span>'
                                        : '<span class="goal-badge goal-warn" style="padding:0.1rem 0.45rem;font-size:0.72rem">비유의</span>');
                    return `<tr>
                    <td class="nowrap-cell"><strong>${escHtml(sp.name)} (${escHtml(sp.shortLabel || sp.symbol)})</strong></td>
                    <td class="nowrap-cell">${sp.value.toFixed(4)}${sp.unit ? ' ' + escHtml(sp.unit) : ''}</td>
                    <td class="nowrap-cell">${sp.se !== null ? sp.se.toFixed(4) : '—'}</td>
                    <td class="nowrap-cell">${sp.lower !== null ? fmtCI(sp.lower, sp.upper, 4) : '—'}</td>
                    <td class="nowrap-cell">${pTxt}</td>
                    <td class="nowrap-cell">${badge}</td>
                  </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
            ${res.bpTest?.available ? `<p class="muted-text" style="font-size:0.75rem;margin:0 0 0.75rem;display:flex;align-items:center;gap:0.3rem;flex-wrap:wrap"><span>등분산성 Breusch-Pagan(Koenker) 검정: LM = ${res.bpTest.stat.toFixed(3)} (df=${res.bpTest.df}), <strong>${res.bpTest.pValue < 0.0001 ? 'p < 0.0001' : `p = ${res.bpTest.pValue.toFixed(4)}`}</strong> (${res.bpTest.significant ? '이분산 감지 · Lognormal 검토' : '등분산 충족'})</span>${helpTooltip('의미: 시간/조건에 따라 측정값 산포(σ)가 커지거나 달라지는지 검정합니다.\n기준: p ≥ 0.05이면 등분산 정규 가정 충족, p < 0.05이면 응답 분포를 Lognormal로 전환해 AICc 비교를 권장합니다.')}</p>` : ''}
            <h4 class="chart-title">사용 조건 수명 분위수 (Bx Life)</h4>
            <div class="table-wrapper" style="margin-bottom:${!isSingle ? '0.85rem' : '0'}">
              <table class="compact-ci-table" data-export-table="destructive-bx.csv">
                <thead><tr><th class="nowrap-cell">분위수</th><th class="nowrap-cell">추정 수명 (${escHtml(unitShort)})</th><th class="nowrap-cell">${confPct}% 신뢰구간</th></tr></thead>
                <tbody>
                  ${bxRows.map(([lbl, bx]) => `<tr>
                    <td class="nowrap-cell"><strong>${lbl}</strong></td>
                    <td class="nowrap-cell">${bx && Number.isFinite(bx.estimate) ? fmtNum(bx.estimate, 1) : '—'}</td>
                    <td class="nowrap-cell">${bx && bx.lower !== null ? fmtCI(bx.lower, bx.upper, 1) : '—'}</td>
                  </tr>`).join('')}
                </tbody>
              </table>
            </div>
            ${!isSingle ? `
              <h4 class="chart-title">${localState.destPath === 'log1p' ? '스트레스 조건별 기울기 배율 (비시간가속)' : '스트레스 조건별 시간 가속계수 (AF)'}</h4>
              ${localState.destPath === 'log1p' ? `<p class="muted-text" style="font-size:0.75rem;margin:-0.25rem 0 0.4rem">※ 로그(<code>ln(t+1)</code>) 경로는 로그 진폭 가속 모델이므로 아래 배율은 시간 가속계수(AF)가 아닌 <strong>기울기 배율</strong>입니다.</p>` : ''}
              <div class="table-wrapper">
                <table class="compact-ci-table" data-export-table="destructive-af.csv">
                  <thead><tr><th class="nowrap-cell">조건</th><th class="nowrap-cell">관측수</th><th class="nowrap-cell">기울기 (β₁)</th><th class="nowrap-cell">${localState.destPath === 'log1p' ? '기울기 배율' : '가속계수 (AF)'}</th></tr></thead>
                  <tbody>${res.scatterGroups.map(g => `<tr>
                    <td class="nowrap-cell">${escHtml(g.rawStresses.map((v, j) => res.stressSpecs[j]?.type === 'reciprocal_k' ? `${v}°C` : `${res.stressSpecs[j]?.name}=${v}`).join(' / '))}</td>
                    <td class="nowrap-cell">${g.nObs}</td>
                    <td class="nowrap-cell">${g.rateSlope.toExponential(3)}</td>
                    <td class="nowrap-cell">${fmtNum(g.afTime, 2)}×</td>
                  </tr>`).join('')}</tbody>
                </table>
              </div>` : ''}
          </div>

          <div class="seg-pane${activePane === 'formula' ? ' active' : ''}" data-pane="formula">
            <div class="formula-section">${formulaHtml}</div>
            <p class="muted-text" style="font-size:0.75rem;margin-top:0.55rem">
              참고: 파괴 열화 직접 MLE는 반복 측정 없는 단면 데이터에서 가속 계수(Ea/n)와 잔차 산포(σ)를 동시 추정하므로, JMP Destructive Degradation과 동일하게 z-공간 Delta Method 신뢰구간이 항상 (0%, 100%) 내부에 위치합니다.
            </p>
          </div>

          ${renderAuditMeta([
            `관측치: ${res.nObs}건 (${res.nGroups}개 조건) · 제외 체크: ${excludedCount}건`,
            `경로: ${fmtDegPathLabel(localState.destPath)} · 응답 분포: ${isLogN ? '로그정규(Lognormal)' : '정규(Normal)'} · AICc: ${Number.isFinite(res.aicc) ? res.aicc.toFixed(2) : '—'}`,
            `CI: ${confPct}% z-공간 Delta Method (관측 Fisher Hessian)`,
          ])}
        </div>
      `;

      bindConfidenceBar(resEl, 'dest-res', (num) => {
        localState.destConfidence = num;
        run();
      });
      bindCommonInteractions(resEl);
      initSegmentTabs(resEl, (paneId) => {
        localState.destPane = paneId;
        if (paneId === 'charts') Charts.resizeAll();
        if (paneId === 'formula') renderKaTeX(resEl);
      });
      if (activePane === 'formula') renderKaTeX(resEl);

      resEl.querySelector('#dest-to-acc')?.addEventListener('click', () => {
        if (localState.destPath === 'log1p') {
          showToast('로그(ln(t+1)) 경로는 가속 시험 설계(시간 등가 모델)와 직접 연계되지 않습니다.');
          return;
        }
        const thermal = res.stressParams.find(s => s.type === 'reciprocal_k');
        const power = res.stressParams.find(s => s.type === 'log');
        const validEa = thermal && Number.isFinite(thermal.value) && thermal.value > 0;
        const validN = power && Number.isFinite(power.value) && power.value > 0;
        if (!validEa && !validN) {
          showToast('추정된 가속 파라미터(Ea/n)가 0 이하이므로 가속 시험 설계에 적용할 수 없습니다.');
          return;
        }
        const payload = {
          model: 'arrhenius',
          ea: validEa ? thermal.value : undefined,
          nPower: validN ? power.value : undefined,
          nPeck: validN ? power.value : undefined,
          useTemp: validEa ? res.stressSpecs[res.stressParams.indexOf(thermal)]?.useVal : undefined,
          targetLife: b10?.estimate,
        };
        if (validEa && validN) {
          const isRH = /습도|rh|humid/i.test(power.name);
          payload.model = isRH ? 'peck' : 'arrhenius_power';
          const pVal = res.stressSpecs[res.stressParams.indexOf(power)]?.useVal;
          if (isRH) payload.useRH = pVal;
          else payload.useVolt = pVal;
        } else if (validN) {
          payload.model = 'inverse_power';
          payload.useVolt = res.stressSpecs[res.stressParams.indexOf(power)]?.useVal;
        }
        ctx.navigateTo('acceleration', 'design', { fromADT: payload });
      });

      const makeDestEquivWeibull = () => {
        if (!b10 || !b50 || !Number.isFinite(b10.estimate) || !Number.isFinite(b50.estimate) || b10.estimate <= 0 || b50.estimate <= b10.estimate) return null;
        const beta = Math.log(Math.log(0.5) / Math.log(0.9)) / Math.log(b50.estimate / b10.estimate);
        const eta = b50.estimate / Math.pow(Math.log(2), 1 / beta);
        if (!Number.isFinite(beta) || !Number.isFinite(eta) || beta <= 0 || eta <= 0) return null;
        return { beta, eta };
      };
      resEl.querySelector('#dest-to-rbd')?.addEventListener('click', () => {
        const w = makeDestEquivWeibull();
        if (!w) { showToast('유효한 B10/B50 수명이 없어 RBD 블록을 추가할 수 없습니다.'); return; }
        ctx.navigateTo('system', 'rbd', {
          addBlock: { name: '파괴 열화 (등가 Weibull)', distribution: 'weibull', eta: w.eta, beta: w.beta },
        });
      });
      resEl.querySelector('#dest-to-analysis')?.addEventListener('click', () => {
        const probs = [0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95];
        const solveDestQuantile = (p) => {
          if (typeof res.cdf !== 'function') return NaN;
          let lo = 1e-6;
          let hi = Math.max(10, Number.isFinite(b50?.estimate) ? b50.estimate * 4 : (Number.isFinite(b10?.estimate) ? b10.estimate * 10 : 1e5));
          let fHi = res.cdf(hi);
          let guard = 0;
          while (Number.isFinite(fHi) && fHi < p && hi < 1e12 && guard++ < 40) {
            hi *= 2;
            fHi = res.cdf(hi);
          }
          if (!Number.isFinite(fHi) || fHi < p) return NaN;
          for (let it = 0; it < 60; it++) {
            const mid = 0.5 * (lo + hi);
            const fm = res.cdf(mid);
            if (!Number.isFinite(fm)) break;
            if (fm < p) lo = mid; else hi = mid;
          }
          return 0.5 * (lo + hi);
        };
        let rows = probs.map(p => [Number(solveDestQuantile(p).toFixed(2)), 'F', 1, false])
          .filter(row => Number.isFinite(row[0]) && row[0] > 0);
        if (rows.length < 5) {
          const w = makeDestEquivWeibull();
          if (!w) { showToast('유효한 B10/B50 수명이 없어 수명 분석으로 보낼 수 없습니다.'); return; }
          rows = probs.map(p => [Number((w.eta * Math.pow(-Math.log(1 - p), 1 / w.beta)).toFixed(2)), 'F', 1, false]);
        }
        ctx.navigateTo('analysis', 'input', { fromDegradation: { rows, sourceLabel: `파괴 열화 분포 분위수(${rows.length}점)`, isDestructive: true } });
      });

      const redrawPaths = () => Charts.drawDestructivePaths('dest-path-chart', res, unit, {
        showThreshold: localState.destShowThr,
        showBands: localState.destShowBands,
      });
      redrawPaths();
      resEl.querySelector('#dest-show-bands')?.addEventListener('change', (ev) => {
        localState.destShowBands = Boolean(ev.target.checked);
        redrawPaths();
      });
      resEl.querySelector('#dest-show-thr')?.addEventListener('change', (ev) => {
        localState.destShowThr = Boolean(ev.target.checked);
        redrawPaths();
      });
      resEl.querySelectorAll('.js-dest-pick-path').forEach(tr => {
        tr.addEventListener('click', () => {
          const pm = tr.dataset.path;
          if (!pm || pm === localState.destPath) return;
          localState.destPath = pm;
          const sel = body.querySelector('#dest-path');
          if (sel) sel.value = pm;
          run();
        });
      });

      if (!res.directionMismatch && res.useCurve?.x?.length) {
        Charts.drawLifeCurve('dest-cdf-chart', {
          x: res.useCurve.x,
          y: res.useCurve.cdf,
          lower: res.useCurve.cdfLower,
          upper: res.useCurve.cdfUpper,
          label: `F(t | S_use) (${confPct}% CI)`,
          color: Charts.getAccentColor(),
          unit,
          yAsPercent: true,
          yTitle: 'F(t) (%)',
          showB10Line: true,
          clipTailByCdf: true,
          cdf: res.useCurve.cdf,
        });
      }
      destStaleGuard?.clearStale();
    } catch (e) {
      Charts.destroyAll();
      destStaleGuard?.clearStale();
      if (resEl) {
        resEl.innerHTML = `
          <div class="ana-empty-guide">
            <div class="ana-empty-badge" style="color:var(--danger);border-color:rgba(239,68,68,0.35);background:var(--danger-bg)">입력 오류</div>
            <h3 class="section-title" style="margin:0.5rem 0 0.35rem">파괴 열화 분석을 완료할 수 없습니다</h3>
            <p class="muted-text" style="margin:0 0 0.85rem;font-size:0.86rem">${escHtml(e.message)} 좌측 데이터를 수정하거나 기본 샘플로 초기화해 주세요.</p>
            <button type="button" id="dest-err-reset" class="btn btn-secondary btn-sm">기본 샘플로 초기화</button>
          </div>`;
        resEl.querySelector('#dest-err-reset')?.addEventListener('click', resetDest);
      }
      renderInlineError(errEl, e.message, { resetLabel: '기본 샘플로 초기화', onReset: resetDest });
    }
  };

  body.querySelector('#dest-preset').addEventListener('change', (e) => {
    localState.destPreset = e.target.value;
    const pr = DEST_PRESETS[localState.destPreset] || DEST_PRESETS.shear_arrhenius;
    localState.destStresses = pr.stresses.map(s => ({ ...s }));
    localState.destThreshold = pr.threshold;
    localState.destDirection = pr.direction;
    localState.destPath = pr.pathModel;
    localState.destRows = pr.makeRows();
    localState.isDestSample = true;
    renderDestructive(body, ctx);
  });
  body.querySelector('#dest-paste-top')?.addEventListener('click', () => body.querySelector('#dest-paste')?.click());
  body.querySelector('#dest-sample')?.addEventListener('click', () => {
    const pr = DEST_PRESETS[localState.destPreset] || DEST_PRESETS.shear_arrhenius;
    localState.destStresses = pr.stresses.map(s => ({ ...s }));
    localState.destThreshold = pr.threshold;
    localState.destDirection = pr.direction;
    localState.destPath = pr.pathModel;
    localState.destRows = pr.makeRows();
    localState.isDestSample = true;
    renderDestructive(body, ctx);
    showToast('현재 프리셋의 기본 예제를 불러왔습니다.');
  });
  body.querySelector('#dest-clear-sheet')?.addEventListener('click', () => {
    Charts.destroyAll();
    destStaleGuard?.clearStale();
    const totalCols = localState.destStresses.length + 3;
    localState.destRows = Array.from({ length: 5 }, () => {
      const blank = Array(totalCols).fill('');
      blank[totalCols - 1] = false;
      return blank;
    });
    setDestSampleBadge(false);
    initGrid(localState.destRows);
    notifyDraftDirty();
    clearInlineError(body.querySelector('#dest-err'));
    const resEl = body.querySelector('#dest-result');
    if (resEl) resEl.innerHTML = `<div class="ana-empty-guide"><h3 class="section-title" style="margin:0 0 0.35rem">데이터가 비워졌습니다</h3><p class="muted-text" style="margin:0;font-size:0.86rem">엑셀 데이터를 붙여넣거나 좌측 시트에 직접 입력한 뒤 분석을 실행하세요.</p></div>`;
    showToast('파괴 열화 시트를 비웠습니다.');
  });
  body.querySelector('#dest-add-row').addEventListener('click', () => {
    if (!_hot) return;
    const totalCols = localState.destStresses.length + 3;
    const lastIdx = Math.max(0, _hot.countRows() - 1);
    _hot.alter('insert_row_below', lastIdx, 1);
    _hot.setDataAtCell(_hot.countRows() - 1, totalCols - 1, false, 'loadData');
    localState.destRows = _hot.getData().map(r => r.slice());
    notifyDraftDirty();
  });
  body.querySelector('#dest-del-row').addEventListener('click', () => {
    if (!_hot || _hot.countRows() <= 1) return;
    _hot.alter('remove_row', _hot.countRows() - 1, 1);
    localState.destRows = _hot.getData().map(r => r.slice());
    notifyDraftDirty();
  });
  body.querySelector('#dest-csv-tpl').addEventListener('click', () => {
    const pr = DEST_PRESETS[localState.destPreset] || DEST_PRESETS.shear_arrhenius;
    const headers = [...pr.stresses.map(s => s.name), `시간(${unitShort})`, '측정값'];
    downloadCSV('rea-destructive-template.csv', headers, pr.makeRows().map(r => r.slice(0, -1)));
    showToast('파괴 열화 CSV 샘플 양식을 다운로드했습니다.');
  });
  body.querySelector('#dest-paste').addEventListener('click', () => {
    const curP = localState.destStresses.length;
    openPasteModal({
      title: '파괴 열화 단면 데이터 붙여넣기',
      placeholder: curP === 0 ? '0\t100\n250\t91.2\n500\t82.5' : curP === 1 ? '85\t0\t120\n85\t200\t112' : '65\t70\t0\t100\n65\t70\t250\t93',
      onApply: (text) => {
        const parsed = parseTabularText(text);
        if (parsed.rows.length > 0 && _hot) {
          const totalCols = curP + 3;
          const copy = parsed.rows.map(r => {
            const next = r.slice();
            while (next.length < totalCols) next.push(next.length === totalCols - 1 ? false : '');
            return next;
          });
          localState.destRows = copy.map(r => r.slice());
          setDestSampleBadge(false);
          initGrid(copy);
          showToast(`${parsed.rows.length}개 행을 불러와 분석했습니다.`);
          run();
        }
      },
    });
  });
  body.querySelector('#dest-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || typeof window.XLSX === 'undefined' || !_hot) { e.target.value = ''; return; }
    const wb = window.XLSX.read(await file.arrayBuffer());
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const needCols = localState.destStresses.length + 2;
    const dataOnly = rows.filter(r => r.length >= needCols && Number.isFinite(parseNumericCell(r[0])));
    if (dataOnly.length > 0) {
      const totalCols = localState.destStresses.length + 3;
      const copy = dataOnly.map(r => {
        const next = r.slice();
        while (next.length < totalCols) next.push(next.length === totalCols - 1 ? false : '');
        return next;
      });
      localState.destRows = copy.map(r => r.slice());
      setDestSampleBadge(false);
      initGrid(copy);
      showToast(`${file.name}에서 ${dataOnly.length}개 행을 불러와 분석했습니다.`);
      run();
    }
    e.target.value = '';
  });
  body.querySelector('#dest-stress-mode')?.addEventListener('change', (e) => {
    const prevKey = localState.destPreset;
    const thrVal = parseFloat(body.querySelector('#dest-thr')?.value);
    if (Number.isFinite(thrVal)) localState.destThreshold = thrVal;
    const curDir = body.querySelector('#dest-dir')?.value;
    if (curDir === 'increasing' || curDir === 'decreasing') localState.destDirection = curDir;
    const curPath = body.querySelector('#dest-path')?.value;
    if (curPath) localState.destPath = curPath;
    const curRDist = body.querySelector('#dest-rdist')?.value;
    if (curRDist === 'normal' || curRDist === 'lognormal') localState.destResponseDist = curRDist;
    body.querySelectorAll('.js-dest-sname').forEach(el => {
      const i = parseInt(el.dataset.idx, 10);
      if (localState.destStresses[i]) localState.destStresses[i].name = el.value.trim() || `S${i + 1}`;
    });
    body.querySelectorAll('.js-dest-suse').forEach(el => {
      const i = parseInt(el.dataset.idx, 10);
      const uv = parseFloat(el.value);
      if (localState.destStresses[i] && Number.isFinite(uv)) localState.destStresses[i].useVal = uv;
    });
    if (_hot) {
      localState.destRowsByMode[prevKey] = {
        rows: _hot.getData().map(r => r.slice()),
        threshold: localState.destThreshold,
        direction: localState.destDirection,
        path: localState.destPath,
        responseDist: localState.destResponseDist,
        stresses: localState.destStresses.map(s => ({ ...s })),
        isSample: Boolean(localState.isDestSample),
      };
    }
    const mode = e.target.value;
    const modeMap = {
      single: 'adhesion_single',
      arrhenius: 'shear_arrhenius',
      ipl: 'insulation_ipl',
      peck: 'bond_peck',
    };
    const prKey = modeMap[mode] || 'shear_arrhenius';
    const pr = DEST_PRESETS[prKey];
    const saved = localState.destRowsByMode[prKey];
    localState.destPreset = prKey;
    if (saved && !Array.isArray(saved) && Array.isArray(saved.rows)) {
      localState.destStresses = (Array.isArray(saved.stresses) && saved.stresses.length === pr.stresses.length)
        ? saved.stresses.map(s => ({ ...s }))
        : pr.stresses.map(s => ({ ...s }));
      localState.destThreshold = Number.isFinite(saved.threshold) ? saved.threshold : pr.threshold;
      localState.destDirection = saved.direction || pr.direction;
      localState.destPath = saved.path || pr.pathModel;
      localState.destResponseDist = (saved.responseDist === 'normal' || saved.responseDist === 'lognormal') ? saved.responseDist : 'normal';
      localState.destRows = saved.rows.map(r => r.slice());
      localState.isDestSample = Boolean(saved.isSample);
    } else if (Array.isArray(saved)) {
      localState.destStresses = pr.stresses.map(s => ({ ...s }));
      localState.destThreshold = pr.threshold;
      localState.destDirection = pr.direction;
      localState.destPath = pr.pathModel;
      localState.destResponseDist = 'normal';
      localState.destRows = saved.map(r => r.slice());
      localState.isDestSample = false;
    } else {
      localState.destStresses = pr.stresses.map(s => ({ ...s }));
      localState.destThreshold = pr.threshold;
      localState.destDirection = pr.direction;
      localState.destPath = pr.pathModel;
      localState.destResponseDist = 'normal';
      localState.destRows = pr.makeRows();
      localState.isDestSample = true;
    }
    renderDestructive(body, ctx);
  });
  body.querySelectorAll('.js-dest-sname').forEach(el => {
    el.addEventListener('change', () => {
      flushGrid();
      const i = parseInt(el.dataset.idx, 10);
      if (localState.destStresses[i]) {
        localState.destStresses[i].name = el.value.trim() || `S${i + 1}`;
        initGrid(localState.destRows);
        run();
      }
    });
  });
  body.querySelectorAll('.js-dest-suse').forEach(el => {
    el.addEventListener('change', run);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); run(); }
    });
  });
  ['#dest-path', '#dest-rdist', '#dest-dir'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('change', run);
  });
  ['#dest-thr'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); run(); }
    });
  });
  body.querySelector('#dest-run').addEventListener('click', () => { run(); destStaleGuard?.clearStale(); scrollToResultOnMobile(body.querySelector('#dest-result')); });
  destStaleGuard = bindStaleResultGuard(body, '#dest-run', '#dest-result', { onRun: () => { run(); destStaleGuard?.clearStale(); } });
  bindCommonInteractions(body);
  run();
}
