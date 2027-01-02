/**
 * acceleration-view.js — 가속 수명 시험 탭 (시험 설계 + ALT 동시 MLE 데이터 분석)
 */

import {
  computeAF,
  designTest,
  invertRequiredStress,
  generateTradeoff,
  generateAFvsStress,
  calcAcceleratedFIT,
  calcMissionProfileAF,
  REFERENCE_DATA,
  verifyReference,
} from '../../engines/acceleration.js?v=404';
import { fitALT, compareALTDistributions, predictALTCondition } from '../../engines/alt-analysis.js';
import { parseTabularText, parseNumericCell, normalizeEventCode } from '../../core/parser.js?v=404';
import { explainAccelerationDesign, explainALT } from '../../insights/explainer.js?v=405';
import {
  escHtml,
  fmtNum,
  fmtInt,
  fmtCI,
  labelWithHelp,
  helpTooltip,
  termHelp,
  renderBetaBadge,
  downloadCSV,
  renderMetricStrip,
  renderInsightCard,
  renderAuditMeta,
  computeReliabilityRates,
  bindExpandGridToggle,
  renderConfidenceBar,
  bindConfidenceBar,
  formatLifeTranslation,
  formatAFTranslation,
  formatFITTranslation,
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

let _altHot = null;
let _accUnitHandler = null;

const localState = {
  subTab: 'design',
  model: 'arrhenius',
  goal: 'test_time',
  ea: 0.6,
  tUse: 55,
  tStress: 125,
  rhUse: 60,
  rhStress: 85,
  nPeck: 1.5,
  dtUse: 20,
  dtStress: 100,
  m: 1.5,
  vUse: 3.3,
  vStress: 5.0,
  nPower: 1.5,
  b: 1.2,
  sUse: 1.0,
  sStress: 1.5,
  fUse: 1.0,
  fStress: 24.0,
  tMaxUse: 50,
  tMaxStress: 125,
  nlEa: 0.123,
  nFreq: 0.33,
  beta: 1.5,
  targetLife: 20000,
  bxPercent: 10,
  confidence: 90,
  nSample: 10,
  testTime: 1000,
  allowedFailures: 0,
  useMissionProfile: false,
  dutyCyclePct: 100,
  handoffWarning: null,
  handoffSource: null,
  modelParams: {},
  altRowsByMode: {},
  missionProfile: [
    { label: '대기/상온', tempC: 25, sharePct: 60 },
    { label: '일반 부하', tempC: 55, sharePct: 30 },
    { label: '고부하', tempC: 75, sharePct: 10 },
  ],
  fitMissionHours: 1000,
  // ALT Analysis
  designPane: 'charts',
  altPane: 'sig',
  altDist: 'auto',
  altPreset: 'arrhenius',
  altDataMode: 'standard',
  altConf: 95,
  altStresses: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
  altRows: null,
  altResult: null,
  altComparison: null,
  altShowFreeLines: true,
  altShowUseLine: true,
};

const ALT_PRESETS = {
  arrhenius: {
    label: 'Arrhenius (온도 단독)',
    stresses: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
    rows: [
      [85, 820, 'F', 1], [85, 1150, 'F', 1], [85, 1490, 'F', 1], [85, 1820, 'F', 1], [85, 2200, 'C', 1],
      [105, 290, 'F', 1], [105, 380, 'F', 1], [105, 470, 'F', 1], [105, 560, 'F', 1], [105, 680, 'F', 1],
      [125, 95, 'F', 1], [125, 130, 'F', 1], [125, 165, 'F', 1], [125, 210, 'F', 1], [125, 240, 'F', 1],
    ],
  },
  ipl: {
    label: 'IPL (전압 단독)',
    stresses: [{ name: '전압(V)', type: 'log', useVal: 5 }],
    rows: [
      [10, 1450, 'F', 1], [10, 1890, 'F', 1], [10, 2340, 'F', 1], [10, 2780, 'F', 1], [10, 3100, 'C', 1],
      [15, 380, 'F', 1], [15, 490, 'F', 1], [15, 610, 'F', 1], [15, 720, 'F', 1], [15, 810, 'F', 1],
      [20, 115, 'F', 1], [20, 155, 'F', 1], [20, 195, 'F', 1], [20, 230, 'F', 1], [20, 265, 'F', 1],
    ],
  },
  peck: {
    label: 'Peck (온도 + 습도)',
    stresses: [
      { name: '온도(°C)', type: 'reciprocal_k', useVal: 30 },
      { name: '습도(%)', type: 'log', useVal: 60 },
    ],
    rows: [
      [65, 70, 2800, 'F', 1], [65, 70, 3600, 'F', 1], [65, 70, 4400, 'F', 1],
      [65, 85, 1400, 'F', 1], [65, 85, 1850, 'F', 1], [65, 85, 2300, 'F', 1],
      [85, 70, 580, 'F', 1], [85, 70, 740, 'F', 1], [85, 70, 910, 'F', 1],
      [85, 85, 280, 'F', 1], [85, 85, 370, 'F', 1], [85, 85, 450, 'F', 1],
    ],
  },
  temp_volt: {
    label: '복합 (온도 + 전압)',
    stresses: [
      { name: '온도(°C)', type: 'reciprocal_k', useVal: 40 },
      { name: '전압(V)', type: 'log', useVal: 5 },
    ],
    rows: [
      [85, 10, 1900, 'F', 1], [85, 10, 2500, 'F', 1], [85, 10, 3100, 'F', 1],
      [85, 15, 720, 'F', 1], [85, 15, 960, 'F', 1], [85, 15, 1180, 'F', 1],
      [125, 10, 240, 'F', 1], [125, 10, 310, 'F', 1], [125, 10, 390, 'F', 1],
      [125, 15, 92, 'F', 1], [125, 15, 125, 'F', 1], [125, 15, 155, 'F', 1],
    ],
  },
  gll: {
    label: 'GLL (3요인: 온도+습도+전압 · 커스텀)',
    stresses: [
      { name: '온도(°C)', type: 'reciprocal_k', useVal: 30 },
      { name: '습도(%)', type: 'log', useVal: 50 },
      { name: '전압(V)', type: 'log', useVal: 5 },
    ],
    rows: [
      [65, 70, 10, 1120, 'F', 1], [65, 70, 10, 1847, 'F', 1], [65, 70, 10, 2587, 'F', 1],
      [65, 70, 15, 610, 'F', 1], [65, 70, 15, 1005, 'F', 1], [65, 70, 15, 1408, 'F', 1],
      [65, 85, 10, 759, 'F', 1], [65, 85, 10, 1252, 'F', 1], [65, 85, 10, 1754, 'F', 1],
      [65, 85, 15, 413, 'F', 1], [65, 85, 15, 682, 'F', 1], [65, 85, 15, 955, 'F', 1],
      [85, 70, 10, 355, 'F', 1], [85, 70, 10, 585, 'F', 1], [85, 70, 10, 819, 'F', 1],
      [85, 70, 15, 193, 'F', 1], [85, 70, 15, 318, 'F', 1], [85, 70, 15, 446, 'F', 1],
      [85, 85, 10, 241, 'F', 1], [85, 85, 10, 397, 'F', 1], [85, 85, 10, 556, 'F', 1],
      [85, 85, 15, 131, 'F', 1], [85, 85, 15, 216, 'F', 1], [85, 85, 15, 302, 'F', 1],
    ],
  },
};

const ALT_INTERVAL_SAMPLES = {
  arrhenius: [
    [85, 0, 1000, 1, false], [85, 1000, 1500, 2, false], [85, 1500, 2200, 2, false], [85, 2200, '*', 2, false],
    [105, 0, 300, 1, false], [105, 300, 500, 3, false], [105, 500, 700, 2, false], [105, 700, '*', 1, false],
    [125, 0, 120, 2, false], [125, 120, 200, 3, false], [125, 200, 300, 2, false],
  ],
  ipl: [
    [10, 0, 1500, 1, false], [10, 1500, 2500, 2, false], [10, 2500, 3500, 2, false], [10, 3500, '*', 1, false],
    [15, 0, 400, 1, false], [15, 400, 700, 3, false], [15, 700, 1000, 2, false],
    [20, 0, 120, 2, false], [20, 120, 240, 3, false], [20, 240, 360, 1, false],
  ],
  peck: [
    [65, 70, 2000, 3500, 2, false], [65, 70, 3500, 5000, 2, false], [65, 70, 5000, '*', 1, false],
    [65, 85, 1000, 1800, 2, false], [65, 85, 1800, 2600, 2, false], [65, 85, 2600, '*', 1, false],
    [85, 70, 400, 800, 3, false], [85, 70, 800, 1200, 2, false],
    [85, 85, 0, 300, 2, false], [85, 85, 300, 550, 3, false],
  ],
  temp_volt: [
    [85, 10, 1000, 2000, 2, false], [85, 10, 2000, 3500, 2, false], [85, 10, 3500, '*', 1, false],
    [85, 15, 400, 900, 2, false], [85, 15, 900, 1500, 2, false], [85, 15, 1500, '*', 1, false],
    [125, 10, 150, 320, 3, false], [125, 10, 320, 500, 2, false],
    [125, 15, 0, 120, 2, false], [125, 15, 120, 220, 3, false],
  ],
  gll: [
    [65, 70, 10, 0, 1176, 1, false], [65, 70, 10, 1176, 2245, 2, false], [65, 70, 10, 2245, 3314, 1, false], [65, 70, 10, 3314, '*', 1, false],
    [65, 70, 15, 0, 640, 1, false], [65, 70, 15, 640, 1222, 2, false], [65, 70, 15, 1222, 1804, 1, false],
    [65, 85, 10, 0, 798, 1, false], [65, 85, 10, 798, 1523, 2, false], [65, 85, 10, 1523, 2248, 1, false],
    [65, 85, 15, 0, 434, 1, false], [65, 85, 15, 434, 829, 2, false], [65, 85, 15, 829, 1224, 1, false],
    [85, 70, 10, 0, 372, 1, false], [85, 70, 10, 372, 711, 2, false], [85, 70, 10, 711, 1050, 1, false],
    [85, 70, 15, 0, 203, 1, false], [85, 70, 15, 203, 387, 2, false], [85, 70, 15, 387, 571, 1, false],
    [85, 85, 10, 0, 253, 1, false], [85, 85, 10, 253, 482, 2, false], [85, 85, 10, 482, 712, 1, false],
    [85, 85, 15, 0, 137, 1, false], [85, 85, 15, 137, 262, 2, false], [85, 85, 15, 262, 387, 1, false],
  ],
};

function getAltSampleRows(key, dataMode = 'standard') {
  if (dataMode === 'interval') {
    const iv = ALT_INTERVAL_SAMPLES[key] || ALT_INTERVAL_SAMPLES.arrhenius;
    return iv.map(r => r.slice());
  }
  const preset = ALT_PRESETS[key] || ALT_PRESETS.arrhenius;
  return preset.rows.map(r => r.slice());
}

function cloneAltPresetRows(key) {
  return getAltSampleRows(key, localState.altDataMode);
}

const formatHandoffLife = (v) => (v >= 10 ? Math.round(v) : Number(v.toPrecision(3)));

function ensureValidStressBounds() {
  const adjusted = [];
  const usesTemp = ['arrhenius', 'peck', 'eyring', 'arrhenius_power'].includes(localState.model);
  const usesVolt = ['inverse_power', 'arrhenius_power'].includes(localState.model);
  const usesRH = localState.model === 'peck';
  if (usesTemp && Number.isFinite(localState.tUse) && (!Number.isFinite(localState.tStress) || localState.tStress <= localState.tUse)) {
    localState.tStress = Math.round(localState.tUse + 60);
    adjusted.push(`시험 온도 ${localState.tStress}°C`);
  }
  if (usesVolt && Number.isFinite(localState.vUse) && localState.vUse > 0 && (!Number.isFinite(localState.vStress) || localState.vStress <= localState.vUse)) {
    localState.vStress = parseFloat((localState.vUse * 1.5).toFixed(2));
    adjusted.push(`시험 전압 ${localState.vStress}`);
  }
  if (usesRH && Number.isFinite(localState.rhUse)) {
    if (localState.rhUse <= 0) {
      localState.rhUse = 60;
      localState.rhStress = 85;
      adjusted.push('사용/시험 습도 60→85%RH');
    } else if (localState.rhUse >= 99) {
      localState.rhUse = 85;
      localState.rhStress = 95;
      adjusted.push('사용/시험 습도 85→95%RH');
    } else if (!Number.isFinite(localState.rhStress) || localState.rhStress <= localState.rhUse || localState.rhStress > 100) {
      localState.rhStress = Math.min(99, Math.max(localState.rhUse + 10, 85));
      adjusted.push(`시험 습도 ${localState.rhStress}%RH`);
    }
  }
  return adjusted;
}

if (!localState.altRows) {
  localState.altRows = cloneAltPresetRows(localState.altPreset);
}

function flushAltGrid() {
  if (_altHot) {
    try {
      localState.altRows = _altHot.getData().map(r => r.slice());
    } catch {
      // 그리드 정리 중 오류 무시
    }
  }
}

export function getSessionSnapshot() {
  flushAltGrid();
  const { altResult, altComparison, ...rest } = localState;
  return {
    ...rest,
    altStresses: localState.altStresses.map(s => ({ ...s })),
    altRows: (localState.altRows || []).map(r => r.slice()),
  };
}

const ACC_PARAM_DEFAULTS = {
  ea: 0.6,
  tUse: 55,
  tStress: 125,
  rhUse: 60,
  rhStress: 85,
  nPeck: 1.5,
  dtUse: 20,
  dtStress: 100,
  m: 1.5,
  vUse: 3.3,
  vStress: 5.0,
  nPower: 1.5,
  b: 1.2,
  sUse: 1.0,
  sStress: 1.5,
  fUse: 1.0,
  fStress: 24.0,
  tMaxUse: 50,
  tMaxStress: 125,
  nlEa: 0.123,
  nFreq: 0.33,
  beta: 1.5,
  targetLife: 20000,
  bxPercent: 10,
  confidence: 90,
  nSample: 10,
  testTime: 1000,
  allowedFailures: 0,
  dutyCyclePct: 100,
};

function sanitizeAccParam(key, val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return ACC_PARAM_DEFAULTS[key];
  if (['ea', 'nPeck', 'm', 'nPower', 'nlEa', 'dtUse', 'dtStress', 'vUse', 'vStress', 'fUse', 'fStress', 'beta', 'targetLife', 'testTime'].includes(key)) {
    return n > 0 ? n : ACC_PARAM_DEFAULTS[key];
  }
  if (key === 'rhUse' || key === 'rhStress') return n > 0 && n <= 100 ? n : ACC_PARAM_DEFAULTS[key];
  if (key === 'bxPercent' || key === 'confidence') return n > 0 && n < 100 ? n : ACC_PARAM_DEFAULTS[key];
  if (key === 'nSample') return Number.isInteger(n) && n >= 1 ? n : ACC_PARAM_DEFAULTS[key];
  if (key === 'allowedFailures') return Number.isInteger(n) && n >= 0 ? n : ACC_PARAM_DEFAULTS[key];
  if (key === 'dutyCyclePct') return n >= 1 && n <= 100 ? n : ACC_PARAM_DEFAULTS[key];
  return n;
}

export function restoreSessionSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  const { altResult, altComparison, altStresses, altRows, modelParams, missionProfile, altRowsByMode, ...rest } = snap;
  Object.assign(localState, rest);
  if (!['design', 'analysis'].includes(localState.subTab)) localState.subTab = 'design';
  if (!['arrhenius', 'peck', 'coffin_manson', 'inverse_power', 'eyring', 'norris_landzberg', 'arrhenius_power'].includes(localState.model)) localState.model = 'arrhenius';
  if (!['test_time', 'sample_size', 'life', 'required_af'].includes(localState.goal)) localState.goal = 'test_time';
  if (!['charts', 'tradeoff', 'formula'].includes(localState.designPane)) localState.designPane = 'charts';
  if (!['sig', 'plot', 'dist', 'formula'].includes(localState.altPane)) localState.altPane = 'sig';
  if (!['auto', 'weibull', 'lognormal', 'exponential'].includes(localState.altDist)) localState.altDist = 'auto';
  if (!['arrhenius', 'ipl', 'peck', 'gll'].includes(localState.altPreset)) localState.altPreset = 'arrhenius';
  if (!['standard', 'interval'].includes(localState.altDataMode)) localState.altDataMode = 'standard';
  const ac = Number(localState.altConf);
  localState.altConf = Number.isFinite(ac) && ac >= 50 && ac <= 99.9 ? ac : 95;
  for (const key of Object.keys(ACC_PARAM_DEFAULTS)) {
    localState[key] = sanitizeAccParam(key, localState[key]);
  }
  const defaultMP = [
    { label: '대기/상온', tempC: 25, sharePct: 60 },
    { label: '일반 부하', tempC: 55, sharePct: 30 },
    { label: '고부하', tempC: 75, sharePct: 10 },
  ];
  if (Array.isArray(missionProfile) && missionProfile.length > 0) {
    const cleanMP = missionProfile
      .filter(m => m && typeof m === 'object' && m.tempC !== null && m.tempC !== '' && m.sharePct !== null && m.sharePct !== '')
      .map((m, idx) => ({
        label: String(m.label || `조건 ${idx + 1}`),
        tempC: Number(m.tempC),
        sharePct: Number(m.sharePct),
      }))
      .filter(m => Number.isFinite(m.tempC) && m.tempC > -273.15 && Number.isFinite(m.sharePct) && m.sharePct >= 0);
    localState.missionProfile = cleanMP.length > 0 ? cleanMP : defaultMP;
  } else {
    localState.missionProfile = defaultMP;
  }
  if (altRowsByMode && typeof altRowsByMode === 'object' && !Array.isArray(altRowsByMode)) {
    const cleanRowsMap = {};
    for (const [k, v] of Object.entries(altRowsByMode)) {
      if (Array.isArray(v)) cleanRowsMap[k] = v.filter(Array.isArray).map(r => r.slice());
    }
    localState.altRowsByMode = cleanRowsMap;
  } else {
    localState.altRowsByMode = {};
  }
  if (modelParams && typeof modelParams === 'object' && !Array.isArray(modelParams)) {
    const cleanMap = {};
    for (const [mKey, pObj] of Object.entries(modelParams)) {
      if (!pObj || typeof pObj !== 'object') continue;
      const clean = {};
      for (const [k, v] of Object.entries(pObj)) {
        if (!(k in ACC_PARAM_DEFAULTS)) continue;
        const nv = Number(v);
        if (!Number.isFinite(nv)) continue;
        if (['ea', 'nPeck', 'm', 'nPower', 'nlEa', 'dtUse', 'dtStress', 'vUse', 'vStress', 'fUse', 'fStress'].includes(k) && nv <= 0) continue;
        if ((k === 'rhUse' || k === 'rhStress') && (nv <= 0 || nv > 100)) continue;
        clean[k] = nv;
      }
      cleanMap[mKey] = clean;
    }
    localState.modelParams = cleanMap;
  }
  if (Array.isArray(altStresses) && altStresses.length > 0) {
    localState.altStresses = altStresses.filter(s => s && typeof s === 'object').map(s => ({
      ...s,
      name: s?.name === '습도(%RH)' ? '습도(%)' : s?.name,
    }));
  }
  if (Array.isArray(altRows) && altRows.length > 0) {
    localState.altRows = altRows.filter(Array.isArray).map(r => r.slice());
  }
  localState.altResult = null;
  localState.altComparison = null;
}

export function mountAccelerationView(container, ctx, subTab = null, payload = null) {
  if (subTab === 'design' || subTab === 'analysis') localState.subTab = subTab;
  if (payload?.model) localState.model = payload.model;
  if (payload?.fromGuide) {
    const g = payload.fromGuide;
    localState.useMissionProfile = false;
    localState.handoffWarning = null;
    localState.handoffSource = '가이드 퀵 도구에서 연계됨';
    if (g.model) localState.model = g.model;
    if (Number.isFinite(g.ea) && g.ea > 0) localState.ea = g.ea;
    if (Number.isFinite(g.tUse)) localState.tUse = g.tUse;
    if (Number.isFinite(g.tStress)) localState.tStress = g.tStress;
    if (Number.isFinite(g.nPeck) && g.nPeck > 0) localState.nPeck = g.nPeck;
    if (Number.isFinite(g.rhUse) && g.rhUse > 0 && g.rhUse <= 100) localState.rhUse = g.rhUse;
    if (Number.isFinite(g.rhStress) && g.rhStress > 0 && g.rhStress <= 100) localState.rhStress = g.rhStress;
    if (Number.isFinite(g.m) && g.m > 0) localState.m = g.m;
    if (Number.isFinite(g.dtUse) && g.dtUse > 0) localState.dtUse = g.dtUse;
    if (Number.isFinite(g.dtStress) && g.dtStress > 0) localState.dtStress = g.dtStress;
    if (g.goal === 'test_time' || g.goal === 'sample_size' || g.goal === 'life') localState.goal = g.goal;
    if (Number.isFinite(g.beta) && g.beta > 0) localState.beta = g.beta;
    if (Number.isFinite(g.bxPercent) && g.bxPercent > 0 && g.bxPercent < 100) localState.bxPercent = g.bxPercent;
    if (Number.isFinite(g.confidence) && g.confidence > 0 && g.confidence < 100) localState.confidence = g.confidence;
    if (Number.isFinite(g.targetLife) && g.targetLife > 0) localState.targetLife = g.targetLife;
    if (Number.isInteger(g.nSample) && g.nSample >= 1) localState.nSample = g.nSample;
    if (Number.isFinite(g.testTime) && g.testTime > 0) localState.testTime = g.testTime;
    if (Number.isInteger(g.allowedFailures) && g.allowedFailures >= 0) localState.allowedFailures = g.allowedFailures;
    localState.subTab = 'design';
    const guideToast = g.model === 'peck'
      ? `가이드 조건(Peck: Ea=${localState.ea} eV, n=${localState.nPeck}, ${localState.tUse}°C/${localState.rhUse}% → ${localState.tStress}°C/${localState.rhStress}%)을 가속 시험 설계에 적용했습니다.`
      : g.model === 'coffin_manson'
      ? `가이드 조건(Coffin-Manson: m=${localState.m}, ΔT ${localState.dtUse}°C → ${localState.dtStress}°C)을 가속 시험 설계에 적용했습니다.`
      : `가이드 조건(Ea=${localState.ea} eV, ${localState.tUse}°C → ${localState.tStress}°C)을 가속 시험 설계에 적용했습니다.`;
    setTimeout(() => showToast(guideToast), 80);
  }
  if (payload?.fromSuccessRun) {
    const f = payload.fromSuccessRun;
    localState.handoffWarning = null;
    localState.handoffSource = '무고장 보증에서 연계됨';
    if (Number.isFinite(f.n) && f.n >= 1) localState.nSample = Math.round(f.n);
    if (Number.isFinite(f.confidence) && f.confidence > 0 && f.confidence < 100) localState.confidence = f.confidence;
    if (Number.isFinite(f.allowedFailures) && f.allowedFailures >= 0) localState.allowedFailures = Math.round(f.allowedFailures);
    if (Number.isFinite(f.bxPercent) && f.bxPercent > 0 && f.bxPercent < 100) localState.bxPercent = f.bxPercent;
    localState.goal = 'test_time';
    localState.subTab = 'design';
    setTimeout(() => showToast(`무고장 보증 조건(n=${localState.nSample}, C=${localState.confidence}%, c=${localState.allowedFailures})을 가속 시험 설계에 적용했습니다.`), 80);
  }
  if (payload?.fromRbd) {
    const f = payload.fromRbd;
    localState.handoffWarning = null;
    localState.handoffSource = `시스템 RBD 목표 배분('${f.name || '블록'}')에서 연계됨`;
    if (Number.isFinite(f.beta) && f.beta > 0) localState.beta = parseFloat(f.beta.toFixed(2));
    if (Number.isFinite(f.targetLife) && f.targetLife > 0) localState.targetLife = formatHandoffLife(f.targetLife);
    localState.bxPercent = 10;
    localState.subTab = 'design';
    setTimeout(() => showToast(`RBD 배분 목표('${f.name || '블록'}' B10=${fmtInt(localState.targetLife)})를 가속 시험 설계에 적용했습니다.`), 80);
  }
  if (payload?.fromADT) {
    const f = payload.fromADT;
    localState.useMissionProfile = false;
    localState.bxPercent = 10;
    localState.handoffWarning = null;
    localState.handoffSource = 'ADT 가속열화에서 연계됨';
    localState.model = f.model || 'arrhenius';
    if (Number.isFinite(f.ea) && f.ea > 0) localState.ea = parseFloat(f.ea.toFixed(4));
    if (Number.isFinite(f.nPower) && f.nPower > 0) localState.nPower = parseFloat(f.nPower.toFixed(4));
    if (Number.isFinite(f.nPeck) && f.nPeck > 0) localState.nPeck = parseFloat(f.nPeck.toFixed(4));
    if (Number.isFinite(f.beta) && f.beta > 0) localState.beta = parseFloat(f.beta.toFixed(2));
    if (Number.isFinite(f.useTemp)) localState.tUse = f.useTemp;
    if (Number.isFinite(f.useRH)) localState.rhUse = f.useRH;
    if (Number.isFinite(f.useVolt)) localState.vUse = f.useVolt;
    if (Number.isFinite(f.targetLife) && f.targetLife > 0) localState.targetLife = formatHandoffLife(f.targetLife);
    const adjusted = ensureValidStressBounds();
    localState.subTab = 'design';
    showToast(adjusted.length > 0
      ? `ADT 추정 파라미터 적용 (시험 조건 자동 보정: ${adjusted.join(', ')})`
      : 'ADT 추정 파라미터를 가속 시험 설계에 적용했습니다.');
  }
  renderShell(container, ctx);
}

export function unmountAccelerationView() {
  if (_accUnitHandler) {
    document.removeEventListener('rea:before-unit-change', _accUnitHandler);
    _accUnitHandler = null;
  }
  flushAltGrid();
  if (_altHot) {
    _altHot.destroy();
    _altHot = null;
  }
  Charts.destroyAll();
}

function renderShell(container, ctx) {
  flushAltGrid();
  if (_altHot) { _altHot.destroy(); _altHot = null; }
  Charts.destroyAll();
  container.innerHTML = `
    <div class="sub-tabs">
      <button type="button" class="sub-tab-btn${localState.subTab === 'design' ? ' active' : ''}" data-sub="design">가속 시험 설계 (AF 계산)</button>
      <button type="button" class="sub-tab-btn${localState.subTab === 'analysis' ? ' active' : ''}" data-sub="analysis">가속 데이터 분석 (ALT MLE)</button>
    </div>
    <div id="acc-sub-body"></div>
  `;
  container.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      flushAltGrid();
      localState.subTab = btn.dataset.sub;
      if (ctx.syncSubTab) ctx.syncSubTab('acceleration', localState.subTab);
      renderShell(container, ctx);
    });
  });

  const body = container.querySelector('#acc-sub-body');
  if (localState.subTab === 'design') renderDesign(body, ctx);
  else renderALTAnalysis(body, ctx);
}

function modelInputsHtml(m) {
  const num = (id, label, val, help, unit = '', step = '0.1') => `
    <div style="margin-top:0.7rem">
      ${labelWithHelp(label, help, id)}
      <div class="input-with-unit">
        <input type="number" id="${id}" value="${val}" step="${step}">
        ${unit ? `<span class="input-unit">${escHtml(unit)}</span>` : ''}
      </div>
    </div>`;

  if (m === 'arrhenius') {
    const tuDisabled = localState.useMissionProfile ? ' disabled title="미션 프로파일 활성 — 등가 사용온도 자동 산출"' : '';
    return num('acc-ea', '활성화 에너지 (Ea)', localState.ea, '반도체 마모 0.7 eV, 부식 0.9 eV, EM 0.6 eV', 'eV', '0.05')
      + `<div class="grid-2">
          <div style="margin-top:0.7rem">
            ${labelWithHelp('사용 온도', localState.useMissionProfile ? '미션 프로파일 활성 — 등가 사용온도가 자동 산출됩니다.' : '실제 현장 동작 온도', 'acc-tu')}
            <div class="input-with-unit">
              <input type="number" id="acc-tu" value="${localState.tUse}" step="1"${tuDisabled}>
              <span class="input-unit">°C</span>
            </div>
            ${localState.useMissionProfile ? '<div id="acc-tu-mp-hint" class="muted-text" style="font-size:0.71rem;margin-top:0.2rem">미션 프로파일 활성 — 자동 산출</div>' : ''}
          </div>
          ${num('acc-ts', '시험 온도', localState.tStress, '가속 챔버 온도 (> 사용 온도)', '°C', '1')}
        </div>`;
  }
  if (m === 'peck') {
    return num('acc-ea', '활성화 에너지 (Ea)', localState.ea, '수분 부식 대표값 0.9 eV', 'eV', '0.05')
      + num('acc-n-peck', '습도 지수 (n)', localState.nPeck, 'Peck(1986) 표준값 2.7~3.0', '', '0.1')
      + `<div class="grid-2">${num('acc-tu', '사용 온도', localState.tUse, '현장 온도', '°C', '1')}${num('acc-ts', '시험 온도', localState.tStress, '가속 온도', '°C', '1')}</div>`
      + `<div class="grid-2">${num('acc-rhu', '사용 습도', localState.rhUse, '현장 상대습도', '%RH', '1')}${num('acc-rhs', '시험 습도', localState.rhStress, '가속 상대습도', '%RH', '1')}</div>`;
  }
  if (m === 'coffin_manson') {
    return num('acc-m', '피로 지수 (m)', localState.m, 'SnPb 솔더 1.9, 무연 솔더 2.2~2.5', '', '0.1')
      + `<div class="grid-2">${num('acc-dtu', '사용 온도폭 (ΔTu)', localState.dtUse, '현장 1사이클 온도차', '°C', '1')}${num('acc-dts', '시험 온도폭 (ΔTs)', localState.dtStress, '열충격 시험 온도차', '°C', '1')}</div>`;
  }
  if (m === 'inverse_power') {
    return num('acc-np', '가속 지수 (n)', localState.nPower, 'TDDB 7~9, MLCC 6, 베어링 3', '', '0.1')
      + `<div class="grid-2">${num('acc-vu', '사용 스트레스', localState.vUse, '정격 전압/전류/하중', '', '0.1')}${num('acc-vs', '시험 스트레스', localState.vStress, '가속 전압/전류/하중', '', '0.1')}</div>`;
  }
  if (m === 'eyring') {
    return num('acc-ea', '활성화 에너지 (Ea)', localState.ea, '열 활성화 에너지', 'eV', '0.05')
      + `<div class="grid-2">${num('acc-tu', '사용 온도', localState.tUse, '현장 온도', '°C', '1')}${num('acc-ts', '시험 온도', localState.tStress, '시험 온도', '°C', '1')}</div>`
      + num('acc-ey-b', '비열 계수 (B)', localState.b, '비열 스트레스 민감도 계수 (0이면 열 단독)', '', '0.1')
      + `<div class="grid-2">${num('acc-ey-su', '사용 비열값', localState.sUse, '0 기준 입력 가능', '', '0.1')}${num('acc-ey-ss', '시험 비열값', localState.sStress, '가속 비열값', '', '0.1')}</div>`;
  }
  if (m === 'norris_landzberg') {
    return `<div class="grid-2">${num('acc-m', '피로 지수 (m)', localState.m, '솔더 열피로 지수', '', '0.1')}${num('acc-nl-ea', '활성화 에너지 (Ea)', localState.nlEa, '표준 0.123 eV', 'eV', '0.005')}</div>`
      + `<div class="grid-2">${num('acc-dtu', '사용 ΔT', localState.dtUse, '현장 온도폭', '°C', '1')}${num('acc-dts', '시험 ΔT', localState.dtStress, '시험 온도폭', '°C', '1')}</div>`
      + `<div class="grid-2">${num('acc-fu', '사용 주파수', localState.fUse, 'cycle/day', 'cpd', '0.5')}${num('acc-fs', '시험 주파수', localState.fStress, 'cycle/day', 'cpd', '1')}</div>`
      + `<div class="grid-2">${num('acc-tmu', '사용 Tmax', localState.tMaxUse, '최고 온도', '°C', '1')}${num('acc-tms', '시험 Tmax', localState.tMaxStress, '최고 온도', '°C', '1')}</div>`;
  }
  // arrhenius_power
  return `<div class="grid-2">${num('acc-ea', 'Ea', localState.ea, '열 활성화 에너지', 'eV', '0.05')}${num('acc-np', '지수 (n)', localState.nPower, '전압/하중 지수', '', '0.1')}</div>`
    + `<div class="grid-2">${num('acc-tu', '사용 온도', localState.tUse, '현장 온도', '°C', '1')}${num('acc-ts', '시험 온도', localState.tStress, '시험 온도', '°C', '1')}</div>`
    + `<div class="grid-2">${num('acc-vu', '사용 전압/하중', localState.vUse, '정격 조건', '', '0.1')}${num('acc-vs', '시험 전압/하중', localState.vStress, '가속 조건', '', '0.1')}</div>`;
}

function readModelParams(body, m) {
  const g = (id) => parseFloat(body.querySelector(`#${id}`)?.value);
  const isPos = (v) => Number.isFinite(v) && v > 0;
  const isRH = (v) => Number.isFinite(v) && v > 0 && v <= 100;
  if (m === 'arrhenius') {
    const ea = g('acc-ea'), tUse = g('acc-tu'), tStress = g('acc-ts');
    if (isPos(ea)) localState.ea = ea;
    if (Number.isFinite(tUse)) localState.tUse = tUse;
    if (Number.isFinite(tStress)) localState.tStress = tStress;
    return { ea, tUse, tStress };
  }
  if (m === 'peck') {
    const ea = g('acc-ea'), nPeck = g('acc-n-peck'), tUse = g('acc-tu'), tStress = g('acc-ts'), rhUse = g('acc-rhu'), rhStress = g('acc-rhs');
    if (isPos(ea)) localState.ea = ea;
    if (isPos(nPeck)) localState.nPeck = nPeck;
    if (Number.isFinite(tUse)) localState.tUse = tUse;
    if (Number.isFinite(tStress)) localState.tStress = tStress;
    if (isRH(rhUse)) localState.rhUse = rhUse;
    if (isRH(rhStress)) localState.rhStress = rhStress;
    return { ea, nPeck, tUse, tStress, rhUse, rhStress };
  }
  if (m === 'coffin_manson') {
    const mv = g('acc-m'), dtUse = g('acc-dtu'), dtStress = g('acc-dts');
    if (isPos(mv)) localState.m = mv;
    if (isPos(dtUse)) localState.dtUse = dtUse;
    if (isPos(dtStress)) localState.dtStress = dtStress;
    return { m: mv, dtUse, dtStress };
  }
  if (m === 'inverse_power') {
    const nPower = g('acc-np'), vUse = g('acc-vu'), vStress = g('acc-vs');
    if (isPos(nPower)) localState.nPower = nPower;
    if (isPos(vUse)) localState.vUse = vUse;
    if (isPos(vStress)) localState.vStress = vStress;
    return { n: nPower, vUse, vStress };
  }
  if (m === 'eyring') {
    const ea = g('acc-ea'), tUse = g('acc-tu'), tStress = g('acc-ts'), b = g('acc-ey-b'), sUse = g('acc-ey-su'), sStress = g('acc-ey-ss');
    if (isPos(ea)) localState.ea = ea;
    if (Number.isFinite(tUse)) localState.tUse = tUse;
    if (Number.isFinite(tStress)) localState.tStress = tStress;
    if (Number.isFinite(b)) localState.b = b;
    if (Number.isFinite(sUse)) localState.sUse = sUse;
    if (Number.isFinite(sStress)) localState.sStress = sStress;
    return { ea, tUse, tStress, b, sUse, sStress };
  }
  if (m === 'norris_landzberg') {
    const mv = g('acc-m'), nlEa = g('acc-nl-ea'), dtUse = g('acc-dtu'), dtStress = g('acc-dts'), fUse = g('acc-fu'), fStress = g('acc-fs'), tMaxUse = g('acc-tmu'), tMaxStress = g('acc-tms');
    if (isPos(mv)) localState.m = mv;
    if (isPos(nlEa)) localState.nlEa = nlEa;
    if (isPos(dtUse)) localState.dtUse = dtUse;
    if (isPos(dtStress)) localState.dtStress = dtStress;
    if (isPos(fUse)) localState.fUse = fUse;
    if (isPos(fStress)) localState.fStress = fStress;
    if (Number.isFinite(tMaxUse)) localState.tMaxUse = tMaxUse;
    if (Number.isFinite(tMaxStress)) localState.tMaxStress = tMaxStress;
    return { m: mv, ea: nlEa, dtUse, dtStress, fUse, fStress, tMaxUse, tMaxStress, nFreq: localState.nFreq };
  }
  const ea = g('acc-ea'), nPower = g('acc-np'), tUse = g('acc-tu'), tStress = g('acc-ts'), vUse = g('acc-vu'), vStress = g('acc-vs');
  if (isPos(ea)) localState.ea = ea;
  if (isPos(nPower)) localState.nPower = nPower;
  if (Number.isFinite(tUse)) localState.tUse = tUse;
  if (Number.isFinite(tStress)) localState.tStress = tStress;
  if (isPos(vUse)) localState.vUse = vUse;
  if (isPos(vStress)) localState.vStress = vStress;
  return { ea, n: nPower, tUse, tStress, vUse, vStress };
}

const MODEL_PARAM_KEYS = {
  arrhenius: ['ea', 'tUse', 'tStress'],
  peck: ['ea', 'nPeck', 'tUse', 'tStress', 'rhUse', 'rhStress'],
  coffin_manson: ['m', 'dtUse', 'dtStress'],
  inverse_power: ['nPower', 'vUse', 'vStress'],
  eyring: ['ea', 'tUse', 'tStress', 'b', 'sUse', 'sStress'],
  norris_landzberg: ['m', 'nlEa', 'dtUse', 'dtStress', 'fUse', 'fStress', 'tMaxUse', 'tMaxStress', 'nFreq'],
  arrhenius_power: ['ea', 'nPower', 'tUse', 'tStress', 'vUse', 'vStress'],
};

function backupModelParams(m) {
  const keys = MODEL_PARAM_KEYS[m] || MODEL_PARAM_KEYS.arrhenius_power;
  const snap = {};
  for (const k of keys) {
    if (Number.isFinite(localState[k])) snap[k] = localState[k];
  }
  localState.modelParams[m] = snap;
}

function restoreModelParams(m) {
  const snap = localState.modelParams?.[m];
  if (!snap || typeof snap !== 'object') return;
  for (const [k, v] of Object.entries(snap)) {
    if (Number.isFinite(v)) localState[k] = v;
  }
}

function syncDesignInputsFromDOM(body) {
  if (!body) return;
  readModelParams(body, localState.model);
  const beta = parseFloat(body.querySelector('#acc-beta')?.value);
  if (Number.isFinite(beta) && beta > 0) localState.beta = beta;
  const bx = parseFloat(body.querySelector('#acc-bx')?.value);
  if (Number.isFinite(bx) && bx > 0 && bx < 100) localState.bxPercent = bx;
  const cRaw = body.querySelector('#acc-c')?.value;
  if (cRaw !== undefined && cRaw !== '') {
    const cNum = parseInt(cRaw, 10);
    if (Number.isFinite(cNum) && cNum >= 0) localState.allowedFailures = cNum;
  }
  const life = parseFloat(body.querySelector('#acc-life')?.value);
  if (Number.isFinite(life) && life > 0) localState.targetLife = life;
  const nVal = parseInt(body.querySelector('#acc-n')?.value, 10);
  if (Number.isFinite(nVal) && nVal >= 1) localState.nSample = nVal;
  const tVal = parseFloat(body.querySelector('#acc-time')?.value);
  if (Number.isFinite(tVal) && tVal > 0) localState.testTime = tVal;
  const dVal = parseFloat(body.querySelector('#acc-mp-duty')?.value);
  if (Number.isFinite(dVal) && dVal >= 1 && dVal <= 100) localState.dutyCyclePct = dVal;
  body.querySelectorAll('.js-mp-lbl, .js-mp-t, .js-mp-w').forEach(el => {
    const idx = Number(el.dataset.idx);
    if (!localState.missionProfile[idx]) return;
    if (el.classList.contains('js-mp-lbl')) localState.missionProfile[idx].label = el.value;
    else if (el.classList.contains('js-mp-t')) {
      const tv = parseFloat(el.value);
      if (Number.isFinite(tv)) localState.missionProfile[idx].tempC = tv;
    } else {
      const wv = parseFloat(el.value);
      if (Number.isFinite(wv)) localState.missionProfile[idx].sharePct = wv;
    }
  });
}

const INDUSTRY_PRESETS = {
  arrhenius: [
    { name: '반도체 소자 고온 마모 (HTOL)', param: 'Ea = 0.7 eV', source: 'JEDEC JESD91A / MIL-338B', apply: { ea: 0.7 } },
    { name: '패키지 전극 부식 (HAST)', param: 'Ea = 0.9 eV', source: 'JESD22-A110 / Peck(1986)', apply: { ea: 0.9 } },
    { name: '솔더 조인트 크리프 (HTSL)', param: 'Ea = 0.5 eV', source: 'IPC-9701A', apply: { ea: 0.5 } },
    { name: '일렉트로마이그레이션 (EM)', param: 'Ea = 0.6 eV', source: 'JEDEC JESD63 / Black(1969)', apply: { ea: 0.6 } },
    { name: '게이트 산화막 파괴 (TDDB)', param: 'Ea = 1.0 eV', source: 'JEDEC JESD92', apply: { ea: 1.0 } },
    { name: '커패시터 10°C 법칙 근사', param: 'Ea = 0.98 eV', source: 'MIL-HDBK-217F', apply: { ea: 0.98 } },
  ],
  peck: [
    { name: '표준 에폭시 패키지 부식', param: 'Ea = 0.9, n = 3.0', source: 'Peck(1986) / JESD91A', apply: { ea: 0.9, nPeck: 3.0 } },
    { name: '고습 민감 센서/보호막', param: 'Ea = 0.7, n = 4.0', source: 'NASA-TM-2018', apply: { ea: 0.7, nPeck: 4.0 } },
  ],
  coffin_manson: [
    { name: '유연 솔더 (SnPb) 피로', param: 'm = 1.9', source: 'IPC-9701A', apply: { m: 1.9 } },
    { name: '무연 솔더 (SAC305) 피로', param: 'm = 2.2', source: 'IPC-9701A / JESD91A', apply: { m: 2.2 } },
    { name: '와이어 본딩 열피로', param: 'm = 3.5', source: 'MIL-HDBK-338B', apply: { m: 3.5 } },
  ],
  inverse_power: [
    { name: '게이트 유전막 TDDB 전압', param: 'n = 8.0', source: 'JEDEC JESD92', apply: { nPower: 8.0 } },
    { name: 'MLCC 전압 가속', param: 'n = 6.0', source: 'MIL-217F / Murata', apply: { nPower: 6.0 } },
    { name: 'EM 전류 밀도 지수', param: 'n = 1.5', source: 'JEDEC JESD63', apply: { nPower: 1.5 } },
    { name: '볼베어링 접촉 피로 (L10)', param: 'n = 3.0', source: 'ISO 281', apply: { nPower: 3.0 } },
  ],
  eyring: [
    { name: '반도체 전압+온도 표준', param: 'Ea = 0.7, B = 1.2', source: 'JEDEC JEP122G', apply: { ea: 0.7, b: 1.2 } },
    { name: '습도 지수 근사', param: 'Ea = 0.8, B = 0.044', source: 'MIL-HDBK-338B', apply: { ea: 0.8, b: 0.044 } },
  ],
  norris_landzberg: [
    { name: 'SnPb 공정 솔더', param: 'm = 1.9, Ea = 0.123', source: 'IPC-9701A', apply: { m: 1.9, nlEa: 0.123 } },
    { name: 'SAC305 무연 솔더', param: 'm = 2.2, Ea = 0.123', source: 'JESD91A', apply: { m: 2.2, nlEa: 0.123 } },
  ],
  arrhenius_power: [
    { name: '반도체 온도+전압 복합', param: 'Ea = 0.7, n = 4.0', source: 'JEDEC JESD91A', apply: { ea: 0.7, nPower: 4.0 } },
  ],
};

function openPresetModal(model, onApply) {
  const rows = INDUSTRY_PRESETS[model] || INDUSTRY_PRESETS.arrhenius;
  const old = document.getElementById('rea-ref-modal');
  if (old) old.remove();
  const modal = document.createElement('div');
  modal.id = 'rea-ref-modal';
  modal.className = 'modal-backdrop';
  modal.innerHTML = `<div class="modal-dialog modal-dialog-wide">
    <div class="modal-head">
      <h3>국제 규격 표준 파라미터 가이드 (${escHtml(model)})</h3>
      <button type="button" class="btn btn-secondary btn-xs js-close">닫기</button>
    </div>
    <p class="muted-text" style="margin:0.5rem 0 0.75rem">적용 버튼을 누르면 해당 규격의 대표 상수가 입력칸에 자동 반영됩니다.</p>
    <div class="table-wrapper">
      <table class="modal-table">
        <thead><tr><th>고장 메커니즘 / 용도</th><th>대표값</th><th>근거 규격</th><th>적용</th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr>
          <td><strong>${escHtml(r.name)}</strong></td>
          <td>${escHtml(r.param)}</td>
          <td class="muted-text">${escHtml(r.source)}</td>
          <td><button type="button" class="btn btn-primary btn-xs js-apply-preset" data-idx="${i}">적용</button></td>
        </tr>`).join('')}</tbody>
      </table>
    </div>
  </div>`;
  document.body.appendChild(modal);
  const onKeyDown = (e) => {
    if (e.key === 'Escape') close();
  };
  const close = () => {
    document.removeEventListener('keydown', onKeyDown);
    modal.remove();
  };
  document.addEventListener('keydown', onKeyDown);
  modal.querySelectorAll('.js-close').forEach(b => b.addEventListener('click', close));
  modal.addEventListener('click', e => { if (e.target === modal) close(); });
  modal.querySelectorAll('.js-apply-preset').forEach(b => {
    b.addEventListener('click', () => {
      onApply(rows[Number(b.dataset.idx)].apply);
      close();
    });
  });
}

function buildAccDerivationLatex(model, p, af, dRes, unit, dutyCyclePct = null) {
  const K = '8.6173\\times 10^{-5}';
  const hasDuty = model === 'arrhenius' && dutyCyclePct !== null && Number.isFinite(dutyCyclePct) && dutyCyclePct > 0 && dutyCyclePct < 100;
  let afStep = '';
  if (model === 'arrhenius') {
    const Tu = (p.tUse + 273.15).toFixed(2), Ts = (p.tStress + 273.15).toFixed(2);
    if (hasDuty) {
      const afTherm = af * (dutyCyclePct / 100);
      afStep = formulaStep('1. Arrhenius 가속 계수 (가동률 Duty 반영)', `AF_{\\text{eff}} = \\frac{AF_{\\text{thermal}}}{\\text{Duty}/100} = \\frac{\\exp\\!\\left[\\frac{${p.ea}}{${K}}\\left(\\frac{1}{${Tu}}-\\frac{1}{${Ts}}\\right)\\right]}{${(dutyCyclePct / 100).toFixed(2)}} = \\frac{${afTherm.toFixed(4)}}{${(dutyCyclePct / 100).toFixed(2)}} = ${af.toFixed(4)}`);
    } else {
      afStep = formulaStep('1. Arrhenius 가속 계수', `AF = \\exp\\!\\left[\\frac{${p.ea}}{${K}}\\left(\\frac{1}{${Tu}}-\\frac{1}{${Ts}}\\right)\\right] = ${af.toFixed(4)}`);
    }
  } else if (model === 'peck') {
    const Tu = (p.tUse + 273.15).toFixed(2), Ts = (p.tStress + 273.15).toFixed(2);
    afStep = formulaStep('1. Peck (온도+습도) 가속 계수', `AF = \\left(\\frac{${p.rhStress}}{${p.rhUse}}\\right)^{${p.nPeck}} \\exp\\!\\left[\\frac{${p.ea}}{${K}}\\left(\\frac{1}{${Tu}}-\\frac{1}{${Ts}}\\right)\\right] = ${af.toFixed(4)}`);
  } else if (model === 'coffin_manson') {
    afStep = formulaStep('1. Coffin-Manson 가속 계수 (사이클 기준 AF_cycles)', `AF_{\\text{cycles}} = \\left(\\frac{${p.dtStress}}{${p.dtUse}}\\right)^{${p.m}} = ${af.toFixed(4)}`);
  } else if (model === 'inverse_power') {
    afStep = formulaStep('1. Inverse Power Law 가속 계수', `AF = \\left(\\frac{${p.vStress}}{${p.vUse}}\\right)^{${p.n}} = ${af.toFixed(4)}`);
  } else if (model === 'eyring') {
    const Tu = (p.tUse + 273.15).toFixed(2), Ts = (p.tStress + 273.15).toFixed(2);
    afStep = formulaStep('1. Eyring 가속 계수 (NIST / JEDEC JEP122G)', `AF = \\frac{${Ts}}{${Tu}}\\exp\\!\\left[\\frac{${p.ea}}{${K}}\\left(\\frac{1}{${Tu}}-\\frac{1}{${Ts}}\\right)\\right]\\exp\\![${p.b}(${p.sStress}-${p.sUse})] = ${af.toFixed(4)}`);
  } else if (model === 'norris_landzberg') {
    afStep = formulaStep('1. Norris-Landzberg 가속 계수 (사이클 기준 AF_cycles)', `AF_{\\text{cycles}} = \\left(\\frac{${p.fUse}}{${p.fStress}}\\right)^{${p.nFreq}}\\left(\\frac{${p.dtStress}}{${p.dtUse}}\\right)^{${p.m}}\\exp\\!\\left[\\frac{${p.ea}}{${K}}\\left(\\frac{1}{${(p.tMaxUse + 273.15).toFixed(2)}}-\\frac{1}{${(p.tMaxStress + 273.15).toFixed(2)}}\\right)\\right] = ${af.toFixed(4)}`);
  } else {
    afStep = formulaStep('1. 복합 (Arrhenius × IPL) 가속 계수', `AF = AF_{\\text{Arr}} \\times AF_{\\text{IPL}} = ${af.toFixed(4)}`);
  }

  const etaStep = dRes.goal === 'life'
    ? formulaStep('2. 보증 특성수명(η_cert) 산출', `\\eta_{\\text{cert}} = \\frac{t_{\\text{test}} \\cdot AF}{(-\\ln(1 - p_{\\max}))^{1/${localState.beta}}} = ${dRes.etaUse.toFixed(1)}\\,\\text{${escHtml(unit)}}`)
    : formulaStep('2. 목표 특성수명(η_use) 역산', `\\eta_{\\text{use}} = \\frac{L_{B${localState.bxPercent}}}{(-\\ln(1-${(localState.bxPercent / 100).toFixed(3)}))^{1/${localState.beta}}} = ${dRes.etaUse.toFixed(1)}\\,\\text{${escHtml(unit)}}`);
  const goalStep = dRes.goal === 'test_time'
    ? formulaStep('3. 필요 가속 시험 시간', `t_{\\text{test}} = ${dRes.requiredTestTime.toFixed(2)}\\,\\text{${escHtml(unit)}} \\quad (n=${dRes.n},\\; c=${dRes.allowedFailures})`)
    : dRes.goal === 'sample_size'
    ? formulaStep('3. 필요 시료 수 (Exact Binomial)', `n_{\\text{req}} = ${dRes.requiredSampleSize > 0 ? dRes.requiredSampleSize : '> 100{,}000\\,(\\text{초과})'} \\quad (t_{\\text{test}}=${dRes.testTime},\\; c=${dRes.allowedFailures})`)
    : dRes.goal === 'required_af'
    ? formulaStep('3. 필요 가속계수(AF) 역산', `AF_{\\text{req}} = \\frac{t_{\\text{eq,req}}}{t_{\\text{test}}} = \\frac{${dRes.requiredEqUseTime.toFixed(1)}}{${dRes.testTime}} = ${dRes.requiredAF.toFixed(2)}\\times`)
    : formulaStep('3. 보증 가능 수명', `B_{${localState.bxPercent},\\text{cert}} = ${dRes.certifiedBxLife.toFixed(1)}\\,\\text{${escHtml(unit)}}`);
  return afStep + etaStep + goalStep;
}

const STD_TEST_PRESETS = [
  { id: 'htol', label: 'HTOL 125℃', model: 'arrhenius', values: { ea: 0.7, tUse: 55, tStress: 125 }, desc: 'JEDEC JESD22-A108 고온동작수명' },
  { id: 'thb', label: 'THB 85/85', model: 'peck', values: { ea: 0.9, nPeck: 2.66, tUse: 30, rhUse: 60, tStress: 85, rhStress: 85 }, desc: 'JEDEC JESD22-A101 온습도바이어스' },
  { id: 'hast', label: 'HAST 130/85', model: 'peck', values: { ea: 0.9, nPeck: 2.66, tUse: 30, rhUse: 60, tStress: 130, rhStress: 85 }, desc: 'JEDEC JESD22-A110 고가속 온습도' },
  { id: 'tc', label: 'TC -40~125℃', model: 'coffin_manson', values: { m: 1.9, dtUse: 40, dtStress: 165 }, desc: 'IPC-9701 열사이클(-40~125°C, ΔT=165°C)' },
];

function renderDesign(body, ctx) {
  const unit = ctx.state.unit;
  const isCycleModel = localState.model === 'coffin_manson' || localState.model === 'norris_landzberg';
  const effUnit = isCycleModel ? '사이클' : unit;
  const hasRef = Boolean(REFERENCE_DATA[localState.model]);

  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.5rem">
        <h3 class="section-title" style="margin:0">가속 모델 &amp; 조건</h3>
        <div style="display:flex;gap:0.3rem;flex-wrap:wrap">
          <button type="button" id="acc-open-guide" class="btn btn-secondary btn-xs">표준 가이드</button>
          ${hasRef ? `<button type="button" id="acc-load-ref" class="btn btn-secondary btn-xs" title="현재 가속 모델의 국제 규격 문헌 기준 조건(JEDEC/IPC 등)을 입력칸에 불러와 계산 정확도를 검증합니다">문헌 검증값 불러오기</button>` : ''}
        </div>
      </div>

      <div style="display:flex;gap:0.3rem;flex-wrap:wrap;margin-bottom:0.55rem" aria-label="표준 시험 규격 원클릭 프리셋">
        ${STD_TEST_PRESETS.map(p => `<button type="button" class="btn btn-secondary btn-xs js-std-preset" data-preset="${p.id}" title="${escHtml(p.desc)}">${escHtml(p.label)}</button>`).join('')}
      </div>

      ${labelWithHelp('가속 모델 선택', '고장 메커니즘에 맞는 물리 모델을 선택하세요.', 'acc-model')}
      <select id="acc-model">
        <option value="arrhenius"${localState.model === 'arrhenius' ? ' selected' : ''}>Arrhenius (온도)</option>
        <option value="peck"${localState.model === 'peck' ? ' selected' : ''}>Peck (온도 + 습도)</option>
        <option value="coffin_manson"${localState.model === 'coffin_manson' ? ' selected' : ''}>Coffin-Manson (열사이클)</option>
        <option value="inverse_power"${localState.model === 'inverse_power' ? ' selected' : ''}>Inverse Power Law (전압/하중)</option>
        <option value="eyring"${localState.model === 'eyring' ? ' selected' : ''}>Eyring (온도 + 비열)</option>
        <option value="norris_landzberg"${localState.model === 'norris_landzberg' ? ' selected' : ''}>Norris-Landzberg (열사이클+주파수)</option>
        <option value="arrhenius_power"${localState.model === 'arrhenius_power' ? ' selected' : ''}>복합 (Arrhenius × IPL)</option>
      </select>

      <div id="acc-model-fields">${modelInputsHtml(localState.model)}</div>
      ${localState.model === 'arrhenius' ? `
      <details id="acc-mp-details" class="adv-panel" style="margin-top:0.55rem"${localState.useMissionProfile ? ' open' : ''}>
        <summary>
          <label class="js-mp-toggle-wrap" style="display:inline-flex;align-items:center;gap:0.35rem;cursor:pointer;margin:0">
            <input type="checkbox" id="acc-use-mp"${localState.useMissionProfile ? ' checked' : ''} style="width:auto">
            미션 프로파일 (복합 사용온도 가중 AF)
          </label>
        </summary>
        <div class="adv-panel-body">
          <div id="acc-mp-rows">
            ${localState.missionProfile.map((mp, idx) => `
              <div class="acc-mp-row">
                <input type="text" class="js-mp-lbl" data-idx="${idx}" value="${escHtml(mp.label)}" placeholder="구간명">
                <div class="input-with-unit"><input type="number" data-allow-negative="1" class="js-mp-t" data-idx="${idx}" value="${mp.tempC}" step="0.5"><span class="input-unit">°C</span></div>
                <div class="input-with-unit"><input type="number" inputmode="decimal" class="js-mp-w" data-idx="${idx}" value="${mp.sharePct}" min="0" step="5"><span class="input-unit">%</span></div>
              </div>`).join('')}
          </div>
          <div class="btn-group-inline" style="margin-top:0.45rem;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.35rem">
            <div style="display:flex;gap:0.3rem">
              <button type="button" id="acc-mp-add" class="btn btn-secondary btn-xs">+ 조건</button>
              <button type="button" id="acc-mp-del" class="btn btn-secondary btn-xs">− 삭제</button>
            </div>
            <label style="display:inline-flex;align-items:center;gap:0.3rem;font-size:0.75rem;margin:0;white-space:nowrap">
              가동률(Duty):
              <input type="number" id="acc-mp-duty" value="${localState.dutyCyclePct ?? 100}" min="1" max="100" step="5" style="width:62px;height:26px;padding:0.15rem 0.35rem;font-size:0.76rem">
              <span>%</span>
            </label>
          </div>
          <div id="acc-mp-out" class="muted-text" style="font-size:0.75rem;margin-top:0.45rem"></div>
        </div>
      </details>` : `<div class="muted-text" style="font-size:0.74rem;margin-top:0.45rem">※ 복합 온도·가동률 미션 프로파일은 <strong>Arrhenius (온도)</strong> 모델에서 지원합니다.</div>`}
      ${isCycleModel ? `<div class="muted-text" style="font-size:0.74rem;margin-top:0.45rem;color:var(--accent-color)">※ 열사이클 모델은 사이클(cycles) 기준으로 계산됩니다.</div>` : ''}

      <hr class="divider">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.4rem">
        <span style="font-size:0.82rem;font-weight:600;color:var(--text-secondary)">입증 시험 설계 목표</span>
      </div>
      <select id="acc-goal">
        <option value="test_time"${localState.goal === 'test_time' ? ' selected' : ''}>${isCycleModel ? '필요 시험 사이클 계산' : '필요 시험 시간 계산'}</option>
        <option value="sample_size"${localState.goal === 'sample_size' ? ' selected' : ''}>필요 시료 수 계산</option>
        <option value="life"${localState.goal === 'life' ? ' selected' : ''}>보증 가능 수명 역산</option>
        <option value="required_stress"${localState.goal === 'required_stress' ? ' selected' : ''}>필요 시험 조건(온도/AF) 역산</option>
      </select>

      <div id="acc-goal-fields" style="margin-top:0.65rem"></div>

      <details class="adv-panel">
        <summary>보증 기준 (<span id="acc-adv-sum">β=${localState.beta} · ${localState.confidence}% · B${localState.bxPercent} · c=${localState.allowedFailures}</span>)</summary>
        <div class="adv-panel-body">
          <div class="grid-2">
            <div>${labelWithHelp('형상모수 (β)', 'Weibull 형상모수', 'acc-beta')}<input type="number" id="acc-beta" value="${localState.beta}" min="0.1" step="0.1"></div>
            <div>${labelWithHelp('Bx 기준 (%)', 'B10 = 10%', 'acc-bx')}<div class="input-with-unit"><input type="number" id="acc-bx" value="${localState.bxPercent}" min="0.1" max="50" step="0.5"><span class="input-unit">%</span></div></div>
          </div>
          <div style="margin-top:0.55rem">
            ${labelWithHelp('허용 고장수 (c)', '0 = 무고장 보증', 'acc-c')}<input type="number" id="acc-c" value="${localState.allowedFailures}" min="0" max="20" step="1">
          </div>
          <div class="muted-text" style="font-size:0.74rem;margin-top:0.5rem">※ 신뢰수준(현재 <span id="acc-adv-conf">${localState.confidence}</span>%)은 우측 결과 상단 바에서 바로 변경할 수 있습니다.</div>
        </div>
      </details>

      <div id="acc-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="acc-run" class="btn btn-primary" style="width:100%;margin-top:0.95rem">가속 계수 및 시험 설계 계산</button>
    </div>

    <div id="acc-result" class="glass-card">
      <div id="acc-kpi-area"></div>
      <div id="acc-slider-area"></div>
      <div id="acc-detail-area"></div>
    </div>
  </div>`;

  let accStaleGuard = null;
  const syncSliderArea = () => {
    const sliderArea = body.querySelector('#acc-slider-area');
    if (!sliderArea) return;
    if (localState.goal !== 'test_time') {
      sliderArea.innerHTML = '';
      return;
    }
    const existing = sliderArea.querySelector('#acc-slider');
    const minVal = localState.allowedFailures + 1;
    const sliderMax = Math.max(100, Math.ceil((Number.isFinite(localState.nSample) ? localState.nSample : 10) * 1.5));
    if (existing) {
      existing.min = String(minVal);
      existing.max = String(sliderMax);
      const clamped = Math.max(minVal, Math.min(sliderMax, localState.nSample));
      existing.value = String(clamped);
      const lbl = sliderArea.querySelector('#acc-slider-label');
      if (lbl) lbl.textContent = String(localState.nSample);
      return;
    }
    sliderArea.innerHTML = `
      <div class="slider-box">
        <div style="display:flex;justify-content:space-between;font-size:0.84rem">
          <span>실시간 시료수 트레이드오프 조정</span>
          <strong>n = <span id="acc-slider-label">${localState.nSample}</span>개</strong>
        </div>
        <div class="slider-controls">
          <button type="button" id="acc-slider-dec" class="btn btn-secondary btn-xs" aria-label="시료수 1 감소">−</button>
          <input type="range" id="acc-slider" min="${minVal}" max="${sliderMax}" value="${Math.max(minVal, Math.min(sliderMax, localState.nSample))}">
          <button type="button" id="acc-slider-inc" class="btn btn-secondary btn-xs" aria-label="시료수 1 증가">+</button>
        </div>
      </div>`;
    const slider = sliderArea.querySelector('#acc-slider');
    const applyN = (val, expandMax = false) => {
      const mVal = localState.allowedFailures + 1;
      const nextN = Math.max(mVal, val);
      localState.nSample = nextN;
      const nInput = body.querySelector('#acc-n');
      if (nInput) nInput.value = nextN;
      const lbl = sliderArea.querySelector('#acc-slider-label');
      if (lbl) lbl.textContent = nextN;
      const curMax = Number(slider.max) || 100;
      if (expandMax && nextN >= curMax) {
        const maxNow = Math.max(100, Math.ceil(nextN * 1.5));
        slider.max = String(maxNow);
        slider.value = String(Math.min(maxNow, nextN));
      } else {
        slider.value = String(Math.min(curMax, nextN));
      }
      run(true);
      accStaleGuard?.clearStale();
    };
    const readCurrentN = () => {
      const domN = parseInt(body.querySelector('#acc-n')?.value, 10);
      return Number.isFinite(domN) && domN >= 1 ? domN : (localState.nSample || 1);
    };
    let touchStartX = null;
    let touchStartY = null;
    let touchStartVal = null;
    let touchVerticalCancel = false;
    slider.addEventListener('touchstart', (ev) => {
      const t = ev.touches?.[0];
      if (!t) return;
      touchStartX = t.clientX;
      touchStartY = t.clientY;
      touchStartVal = slider.value;
      touchVerticalCancel = false;
    }, { passive: true });
    slider.addEventListener('touchmove', (ev) => {
      if (touchStartX === null) return;
      const t = ev.touches?.[0];
      if (!t) return;
      const dx = Math.abs(t.clientX - touchStartX);
      const dy = Math.abs(t.clientY - touchStartY);
      if (dy > 6 && dy > dx) touchVerticalCancel = true;
    }, { passive: true });
    slider.addEventListener('input', () => {
      if (touchVerticalCancel) return;
      applyN(parseInt(slider.value, 10), false);
    });
    slider.addEventListener('change', () => {
      if (touchVerticalCancel) {
        if (touchStartVal !== null) slider.value = touchStartVal;
        touchStartX = null;
        return;
      }
      touchStartX = null;
      applyN(parseInt(slider.value, 10), true);
    });
    slider.addEventListener('touchend', () => {
      if (touchVerticalCancel && touchStartVal !== null) {
        slider.value = touchStartVal;
      }
      touchStartX = null;
      touchVerticalCancel = false;
    }, { passive: true });
    sliderArea.querySelector('#acc-slider-dec')?.addEventListener('click', () => applyN(readCurrentN() - 1, true));
    sliderArea.querySelector('#acc-slider-inc')?.addEventListener('click', () => applyN(readCurrentN() + 1, true));
  };

  const renderGoalFields = () => {
    const gf = body.querySelector('#acc-goal-fields');
    if (localState.goal === 'test_time') {
      gf.innerHTML = `<div class="grid-2">
        <div>${labelWithHelp(`목표 B${localState.bxPercent} 수명`, '보증 목표', 'acc-life')}<div class="input-with-unit"><input type="number" id="acc-life" value="${localState.targetLife}" step="100"><span class="input-unit">${escHtml(effUnit)}</span></div></div>
        <div>${labelWithHelp('시료 수 (n)', '투입 수량', 'acc-n')}<input type="number" id="acc-n" value="${localState.nSample}" min="1" step="1"></div>
      </div>`;
    } else if (localState.goal === 'sample_size') {
      gf.innerHTML = `<div class="grid-2">
        <div>${labelWithHelp(`목표 B${localState.bxPercent} 수명`, '보증 목표', 'acc-life')}<div class="input-with-unit"><input type="number" id="acc-life" value="${localState.targetLife}" step="100"><span class="input-unit">${escHtml(effUnit)}</span></div></div>
        <div>${labelWithHelp(isCycleModel ? '가속 시험 사이클' : '가속 시험시간', '진행할 양', 'acc-time')}<div class="input-with-unit"><input type="number" id="acc-time" value="${localState.testTime}" step="100"><span class="input-unit">${escHtml(effUnit)}</span></div></div>
      </div>`;
    } else if (localState.goal === 'required_stress') {
      gf.innerHTML = `<div class="grid-2">
        <div>${labelWithHelp(`목표 B${localState.bxPercent} 수명`, '보증 목표', 'acc-life')}<div class="input-with-unit"><input type="number" id="acc-life" value="${localState.targetLife}" step="100"><span class="input-unit">${escHtml(effUnit)}</span></div></div>
        <div>${labelWithHelp('시료 수 (n)', '고정 투입 수량', 'acc-n')}<input type="number" id="acc-n" value="${localState.nSample}" min="1" step="1"></div>
      </div>
      <div style="margin-top:0.55rem">
        ${labelWithHelp(isCycleModel ? '고정 사이클' : '고정 시험시간', '진행 가능 시간', 'acc-time')}<div class="input-with-unit"><input type="number" id="acc-time" value="${localState.testTime}" step="100"><span class="input-unit">${escHtml(effUnit)}</span></div>
      </div>`;
    } else {
      gf.innerHTML = `<div class="grid-2">
        <div>${labelWithHelp('시료 수 (n)', '투입 수량', 'acc-n')}<input type="number" id="acc-n" value="${localState.nSample}" min="1" step="1"></div>
        <div>${labelWithHelp(isCycleModel ? '가속 시험 사이클' : '가속 시험시간', '진행한 양', 'acc-time')}<div class="input-with-unit"><input type="number" id="acc-time" value="${localState.testTime}" step="100"><span class="input-unit">${escHtml(effUnit)}</span></div></div>
      </div>`;
    }
    bindCommonInteractions(gf);
  };

  const run = (preserveSlider = false) => {
    const errEl = body.querySelector('#acc-err');
    clearInlineError(errEl);
    try {
      const model = localState.model;
      const afParams = readModelParams(body, model);
      const betaRaw = parseFloat(body.querySelector('#acc-beta').value);
      const bxRaw = parseFloat(body.querySelector('#acc-bx').value);
      const cRawStr = String(body.querySelector('#acc-c').value ?? '').trim();
      if (cRawStr === '') {
        throw new Error('허용 고장 수(c)를 입력하세요 (0 이상의 정수).');
      }
      const cRaw = Number(cRawStr);
      if (!Number.isFinite(cRaw) || !Number.isInteger(cRaw) || cRaw < 0) {
        throw new Error(`허용 고장 수(c)는 0 이상의 정수여야 합니다 (입력값: ${cRawStr}).`);
      }
      if (!Number.isFinite(localState.confidence) || localState.confidence <= 0 || localState.confidence >= 100) {
        throw new Error(`신뢰수준(C) 값은 0% 초과 100% 미만이어야 합니다 (입력값: ${Number.isFinite(localState.confidence) ? `${localState.confidence}%` : '미입력'}).`);
      }
      if (!Number.isFinite(bxRaw) || bxRaw <= 0 || bxRaw >= 100) {
        throw new Error(`Bx 기준(%) 값은 0% 초과 100% 미만이어야 합니다 (입력값: ${Number.isFinite(bxRaw) ? `${bxRaw}%` : '미입력'}).`);
      }
      if (!Number.isFinite(betaRaw) || betaRaw <= 0) {
        throw new Error(`형상모수(β)는 0보다 커야 합니다 (입력값: ${Number.isFinite(betaRaw) ? betaRaw : '미입력'}).`);
      }
      localState.beta = betaRaw;
      localState.bxPercent = bxRaw;
      localState.allowedFailures = cRaw;
      const advSumPre = body.querySelector('#acc-adv-sum');
      if (advSumPre) advSumPre.textContent = `β=${localState.beta} · ${localState.confidence}% · B${localState.bxPercent} · c=${localState.allowedFailures}`;
      if (body.querySelector('#acc-life')) {
        const lv = parseFloat(body.querySelector('#acc-life').value);
        if (!Number.isFinite(lv) || lv <= 0) throw new Error('목표 수명은 0보다 커야 합니다.');
        localState.targetLife = lv;
      }
      if (!preserveSlider && body.querySelector('#acc-n')) {
        const nv = Number(body.querySelector('#acc-n').value);
        if (!Number.isFinite(nv) || !Number.isInteger(nv) || nv < 1) throw new Error('시료 수(n)는 1 이상의 정수여야 합니다.');
        localState.nSample = nv;
      }
      if (body.querySelector('#acc-time')) {
        const tv = parseFloat(body.querySelector('#acc-time').value);
        if (!Number.isFinite(tv) || tv <= 0) throw new Error('시험 시간/사이클은 0보다 커야 합니다.');
        localState.testTime = tv;
      }

      let af;
      let mpRes = null;
      if (model === 'arrhenius' && localState.useMissionProfile) {
        const dutyIn = body.querySelector('#acc-mp-duty');
        if (dutyIn) {
          const dv = parseFloat(dutyIn.value);
          if (!Number.isFinite(dv) || dv < 1 || dv > 100) {
            throw new Error(`가동률(Duty Cycle)은 1% ~ 100% 범위여야 합니다 (입력값: ${dutyIn.value || '미입력'}).`);
          }
          localState.dutyCyclePct = dv;
        }
        mpRes = calcMissionProfileAF(afParams.ea, localState.missionProfile, afParams.tStress, localState.dutyCyclePct);
        af = mpRes.afEffective;
        afParams.tUse = mpRes.equivUseTempC;
        const mpOut = body.querySelector('#acc-mp-out');
        if (mpOut) {
          mpOut.innerHTML = `Arrhenius 등가 온도 T_eq: <strong>${mpRes.equivUseTempC.toFixed(1)}°C</strong> · 열화 AF: <strong>${mpRes.afThermal.toFixed(2)}×</strong> · 가동률 ${mpRes.dutyCyclePct.toFixed(0)}% 반영 AF_eff: <strong>${af.toFixed(2)}×</strong>`;
        }
      } else {
        af = computeAF(model, afParams);
      }
      const refCheck = mpRes ? { available: false, matchedInputs: false, verified: false, relError: null } : verifyReference(model, afParams, af);
      const isInvStressGoal = localState.goal === 'required_stress';
      const dRes = designTest({
        af,
        beta: localState.beta,
        targetLife: localState.targetLife,
        bxPercent: localState.bxPercent,
        confidence: localState.confidence / 100,
        n: localState.nSample,
        testTime: localState.testTime,
        allowedFailures: localState.allowedFailures,
        goal: isInvStressGoal ? 'required_af' : localState.goal,
      });
      const dutyFactor = (model === 'arrhenius' && localState.useMissionProfile && mpRes && mpRes.dutyCyclePct > 0 && mpRes.dutyCyclePct < 100)
        ? (mpRes.dutyCyclePct / 100)
        : 1;
      const hasDutyScale = dutyFactor < 1;
      const invRes = isInvStressGoal ? invertRequiredStress(model, afParams, dRes.requiredAF * dutyFactor) : null;
      if (invRes && invRes.alreadyMet && dRes.requiredAF > 1 && hasDutyScale && invRes.note?.includes('AF ≤ 1')) {
        invRes.note = '현재 가동률(Duty Cycle) 반영 조건만으로 필요 AF를 충족합니다.';
      }
      const insight = explainAccelerationDesign(
        model,
        { ...afParams, beta: localState.beta, targetLife: localState.targetLife, bxPercent: localState.bxPercent, confidence: localState.confidence / 100 },
        af,
        dRes,
        refCheck,
        effUnit,
        invRes
      );
      const afCurveParams = (isInvStressGoal && invRes && !invRes.alreadyMet && invRes.stressName && Number.isFinite(invRes.requiredValue))
        ? {
            ...afParams,
            [invRes.stressName]: model === 'peck'
              ? invRes.requiredValue
              : Math.max(afParams[invRes.stressName] ?? 0, invRes.requiredValue),
          }
        : afParams;
      const rawAfCurve = generateAFvsStress(model, afCurveParams);
      const afCurve = hasDutyScale
        ? rawAfCurve.map(d => ({ ...d, af: d.af / dutyFactor }))
        : rawAfCurve;
      const tradeoffAF = isInvStressGoal ? dRes.requiredAF : af;
      const tradeoffTargetLife = dRes.goal === 'life' ? dRes.certifiedBxLife : localState.targetLife;
      const tradeoff = generateTradeoff({
        af: tradeoffAF,
        beta: localState.beta,
        targetLife: tradeoffTargetLife,
        bxPercent: localState.bxPercent,
        confidence: localState.confidence / 100,
        allowedFailures: localState.allowedFailures,
        maxN: Math.max(50, Math.ceil((Number.isFinite(localState.nSample) ? localState.nSample : 50) * 1.2)),
      }).map(d => ({ x: d.n, y: d.time }));

      const kpiLabel = isInvStressGoal
        ? ((invRes?.alreadyMet && dRes.requiredAF > 1 && invRes.stressLabel === '가속 불필요') ? '필요 시험 조건' : (invRes?.stressLabel || '필요 시험 조건'))
        : dRes.goal === 'test_time' ? (isCycleModel ? '필요 시험 사이클' : '필요 시험 시간')
        : dRes.goal === 'sample_size' ? '필요 시료 수'
        : `보증 가능 B${localState.bxPercent} 수명`;
      const kpiValue = isInvStressGoal
        ? (invRes?.alreadyMet ? (dRes.requiredAF <= 1 ? '가속 불필요 (AF ≤ 1)' : '추가 가속 불필요') : `${fmtNum(invRes.requiredValue, 1)}${invRes.unit ? ` ${invRes.unit}` : ''}`)
        : dRes.goal === 'test_time' ? `${fmtNum(dRes.requiredTestTime, 1)} ${effUnit}`
        : dRes.goal === 'sample_size' ? (dRes.requiredSampleSize > 0 ? `${fmtInt(dRes.requiredSampleSize)} 개` : '100,000개 초과')
        : `${fmtInt(dRes.certifiedBxLife)} ${effUnit}`;
      const nlDays = (model === 'norris_landzberg' && dRes.goal === 'test_time' && afParams.fStress > 0)
        ? (dRes.requiredTestTime / afParams.fStress)
        : null;
      const nlDaysSub = isInvStressGoal
        ? (invRes?.alreadyMet && dRes.requiredAF > 1 ? '고정 조건으로 충족' : (invRes?.physicalWarning ? '⚠ 물리 한계 초과 주의' : (invRes?.fixedContext || `현재 설정 AF = ${fmtNum(af, 2)}×`)))
        : nlDays !== null
        ? `약 ${fmtNum(nlDays, 1)}일${nlDays >= 730 ? ` (${fmtNum(nlDays / 365, 1)}년)` : ''} (f=${afParams.fStress} cpd 기준)`
        : '';

      const advSum = body.querySelector('#acc-adv-sum');
      if (advSum) advSum.textContent = `β=${localState.beta} · ${localState.confidence}% · B${localState.bxPercent} · c=${localState.allowedFailures}`;
      const advConf = body.querySelector('#acc-adv-conf');
      if (advConf) advConf.textContent = String(localState.confidence);

      const kpiArea = body.querySelector('#acc-kpi-area');
      const detailArea = body.querySelector('#acc-detail-area');
      const handoffSourceTag = localState.handoffSource
        ? `<div class="info-pill" id="acc-handoff-src" style="margin-bottom:0.55rem;display:inline-flex;align-items:center;gap:0.4rem"><span>연계 출처: <strong>${escHtml(localState.handoffSource)}</strong></span><button type="button" class="btn btn-secondary btn-xs" id="acc-handoff-src-close" style="min-height:22px;padding:0 0.35rem">×</button></div>`
        : '';
      const handoffWarnBanner = localState.handoffWarning
        ? `<div class="info-box warning stale-badge-action" id="acc-handoff-warn" style="margin-bottom:0.65rem"><span><strong>연계 축소 안내:</strong> ${escHtml(localState.handoffWarning)}</span><button type="button" class="btn btn-secondary btn-xs" id="acc-handoff-warn-close">닫기</button></div>`
        : '';
      const afSubTrans = isInvStressGoal
        ? `현재 조건 AF=${fmtNum(af, 2)}×`
        : formatAFTranslation(af, isCycleModel);
      kpiArea.innerHTML = `
        ${handoffSourceTag}
        ${handoffWarnBanner}
        <div style="display:flex;justify-content:flex-end;margin-bottom:0.55rem">${renderConfidenceBar('acc-res', localState.confidence)}</div>
        ${renderMetricStrip([
          { label: isInvStressGoal ? '필요 가속계수 (AF_req)' : (isCycleModel ? '가속 계수 (AF_cycles)' : '가속 계수 (AF)'), value: `${fmtNum(isInvStressGoal ? dRes.requiredAF : af, 2)}×`, tone: 'accent', sub: afSubTrans },
          { label: kpiLabel, value: kpiValue, sub: nlDaysSub, tone: isInvStressGoal && invRes?.physicalWarning ? 'danger' : undefined },
          { label: '사용조건 η', value: `${fmtInt(dRes.etaUse)}`, tone: 'success' },
        ])}
      `;
      kpiArea.querySelector('#acc-handoff-src-close')?.addEventListener('click', () => {
        localState.handoffSource = null;
        kpiArea.querySelector('#acc-handoff-src')?.remove();
      });
      kpiArea.querySelector('#acc-handoff-warn-close')?.addEventListener('click', () => {
        localState.handoffWarning = null;
        kpiArea.querySelector('#acc-handoff-warn')?.remove();
      });
      bindConfidenceBar(kpiArea, 'acc-res', (num) => {
        localState.confidence = num;
        run(false);
      });

      if (!preserveSlider) {
        syncSliderArea();
      } else {
        const lbl = body.querySelector('#acc-slider-label');
        if (lbl) lbl.textContent = String(localState.nSample);
      }

      const activePane = ['charts', 'fit', 'formula'].includes(localState.designPane) ? localState.designPane : 'charts';
      const mpDamageTableHtml = mpRes ? `
        <div style="margin-top:0.85rem">
          <h4 class="chart-title">미션 프로파일 구간별 손상 기여도 (Miner 누적 손상 법칙)</h4>
          <div class="table-wrapper">
            <table class="compact-ci-table" data-export-table="mission-profile-damage.csv">
              <thead><tr><th>구간</th><th>온도 (°C)</th><th>비중 (%)</th><th>개별 AF</th><th>손상 기여 (%)</th></tr></thead>
              <tbody>${mpRes.items.map(it => `<tr>
                <td><strong>${escHtml(it.label)}</strong></td>
                <td class="nowrap-cell">${fmtNum(it.tempC, 1)}</td>
                <td class="nowrap-cell">${fmtNum(it.weight * 100, 1)}%</td>
                <td class="nowrap-cell">${fmtNum(it.individualAF, 2)}×</td>
                <td class="nowrap-cell"><strong>${fmtNum(it.damageShare, 1)}%</strong></td>
              </tr>`).join('')}</tbody>
            </table>
          </div>
          <p class="muted-text" style="font-size:0.74rem;margin-top:0.35rem">등가 단일 사용온도: <strong>${mpRes.equivUseTempC.toFixed(1)}°C</strong> · 가중 등가 가속계수 AF_eff: <strong>${af.toFixed(2)}×</strong></p>
        </div>` : '';

      const designSummaryTableHtml = isInvStressGoal
        ? `
        <div class="table-wrapper" style="margin-top:0.85rem">
          <table class="compact-ci-table" data-export-table="acceleration-design-summary.csv">
            <thead><tr><th>모델</th><th>필요 AF (AF_req)</th><th>${escHtml(invRes?.stressLabel || '필요 시험 조건')}</th><th>목표 B${localState.bxPercent} (${escHtml(effUnit)})</th><th>β / C / c</th><th>고정 n / ${isCycleModel ? '사이클' : `시간 (${escHtml(effUnit)})`}</th></tr></thead>
            <tbody><tr>
              <td>${escHtml(model)}</td>
              <td><strong>${fmtNum(dRes.requiredAF, 2)}×</strong></td>
              <td><strong>${invRes?.alreadyMet ? (dRes.requiredAF <= 1 ? '가속 불필요' : '추가 가속 불필요') : `${fmtNum(invRes.requiredValue, 1)}${invRes.unit ? ` ${escHtml(invRes.unit)}` : ''}`}</strong></td>
              <td>${fmtInt(localState.targetLife)}</td>
              <td>${localState.beta} / ${localState.confidence}% / c=${localState.allowedFailures}</td>
              <td>${fmtInt(localState.nSample)}개 / ${fmtNum(localState.testTime, 1)} ${escHtml(effUnit)}</td>
            </tr></tbody>
          </table>
        </div>`
        : `
        <div class="table-wrapper" style="margin-top:0.85rem">
          <table class="compact-ci-table" data-export-table="acceleration-design-summary.csv">
            <thead><tr><th>모델</th><th>AF</th><th>목표 B${localState.bxPercent} (${escHtml(effUnit)})</th><th>β / C / c</th><th>시료 수 (n)</th><th>${isCycleModel ? '필요 사이클' : `필요 시간 (${escHtml(effUnit)})`}</th></tr></thead>
            <tbody><tr>
              <td>${escHtml(model)}</td>
              <td>${fmtNum(af, 2)}×</td>
              <td>${fmtInt(dRes.goal === 'life' ? dRes.certifiedBxLife : localState.targetLife)}</td>
              <td>${localState.beta} / ${localState.confidence}% / c=${localState.allowedFailures}</td>
              <td>${dRes.goal === 'sample_size' ? (dRes.requiredSampleSize > 0 ? fmtInt(dRes.requiredSampleSize) : '초과') : fmtInt(localState.nSample)}</td>
              <td><strong>${dRes.goal === 'test_time' ? fmtNum(dRes.requiredTestTime, 1) : fmtNum(localState.testTime, 1)}</strong></td>
            </tr></tbody>
          </table>
        </div>`;

      const prevOpenDetails = [...detailArea.querySelectorAll('details')].map(d => d.open);
      detailArea.innerHTML = `
        ${renderInsightCard(insight, 'acc-design')}
        ${isCycleModel ? `<div class="muted-text" style="font-size:0.75rem;margin-top:0.5rem">참고: ${termHelp('AF_cycles', '열사이클 모델(Coffin-Manson, Norris-Landzberg)은 시험 시간 대신 사이클 수 기준으로 가속계수를 계산합니다.')} 적용됨</div>` : ''}
        <div class="seg-tabs">
          <button type="button" class="seg-btn${activePane === 'charts' ? ' active' : ''}" data-pane="charts">트레이드오프 · AF 차트</button>
          <button type="button" class="seg-btn${activePane === 'fit' ? ' active' : ''}" data-pane="fit">현장 FIT / PPM</button>
          <button type="button" class="seg-btn${activePane === 'formula' ? ' active' : ''}" data-pane="formula">단계별 수식</button>
        </div>
        <div class="seg-pane${activePane === 'charts' ? ' active' : ''}" data-pane="charts">
          <div class="grid-2">
            <div>
              <h4 class="chart-title">스트레스별 가속계수 (AF)</h4>
              <div class="chart-container" style="height:240px"><canvas id="acc-af-chart"></canvas></div>
            </div>
            <div>
              <h4 class="chart-title">${isCycleModel ? '시료수(n) vs 필요 시험 사이클' : '시료수(n) vs 필요 시험시간'}</h4>
              <div class="chart-container" style="height:240px"><canvas id="acc-trade-chart"></canvas></div>
            </div>
          </div>
          ${designSummaryTableHtml}
          ${mpDamageTableHtml}
        </div>
        <div class="seg-pane${activePane === 'fit' ? ' active' : ''}" data-pane="fit">
          ${(() => {
            if (dRes.goal === 'sample_size' && dRes.requiredSampleSize <= 0) {
              return '<div class="info-box warning">필요 시료수가 탐색 한도(100,000개)를 초과하여 현장 FIT / PPM을 산출할 수 없습니다. 시험 시간이나 가속 스트레스를 높이세요.</div>';
            }
            const betaWarnHtml = Math.abs(localState.beta - 1) > 0.05
              ? `<div class="info-box warning" style="margin-bottom:0.75rem"><div><strong>형상모수 주의 (현재 β = ${localState.beta}):</strong> JEDEC JESD85 단측 χ² 상한 FIT/PPM은 고장률 일정(지수분포 β = 1) 가정입니다. 현재 설계는 ${localState.beta > 1 ? '마모형(β &gt; 1)' : '초기고장형(β &lt; 1)'}이므로 트레이드오프(Weibull Bx) 결과와 함께 보수적으로 해석하세요.</div></div>`
              : '';
            const nFit = dRes.goal === 'sample_size' ? dRes.requiredSampleSize : localState.nSample;
            const tFit = dRes.goal === 'test_time' ? dRes.requiredTestTime : localState.testTime;
            const TIME_UNIT_HOURS = { '시간': 1, '일': 24, '월': 730 };
            const hoursPerUnit = isCycleModel ? null : (TIME_UNIT_HOURS[effUnit] ?? null);
            const isCalendarUnit = hoursPerUnit !== null && effUnit !== '시간';
            const isNonTimeUnit = isCycleModel || hoursPerUnit === null;
            try {
              const rawMission = localState.fitMissionHours || 1000;
              const fitRes = calcAcceleratedFIT({
                af: isInvStressGoal ? Math.max(1, dRes.requiredAF) : af,
                n: Math.max(1, nFit),
                testTime: isCalendarUnit ? Math.max(0.01, tFit * hoursPerUnit) : Math.max(0.01, tFit),
                failures: localState.allowedFailures,
                confidence: localState.confidence / 100,
                missionHours: isCalendarUnit ? rawMission * hoursPerUnit : rawMission,
              });
              if (isNonTimeUnit) {
                const fpmUnits = fitRes.lambdaUpper * 1e6;
                const annualLine = isCycleModel && model === 'norris_landzberg' && Number.isFinite(afParams.fUse) && afParams.fUse > 0
                  ? (() => {
                      const cpy = 365 * afParams.fUse;
                      const annPct = (1 - Math.exp(-fitRes.lambdaUpper * cpy)) * 100;
                      return `연간(약 ${fmtInt(cpy)}사이클, f_u=${afParams.fUse} cpd 기준) 등가 상한 고장률: 약 <strong>${annPct.toFixed(3)}%</strong>`;
                    })()
                  : isCycleModel
                  ? `연간 환산은 1일 사용 사이클(주파수)이 포함된 Norris-Landzberg 모델에서 제공됩니다.`
                  : `FIT(10⁻⁹/h) 및 연간(8,760h) 환산은 시간 단위(시간/일/월)에서 제공됩니다.`;
                return `
                  ${betaWarnHtml}
                  <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.75rem">
                    <span class="muted-text" style="font-size:0.8rem">${escHtml(effUnit)} 기준 단측 χ² 상한 (n=${fmtInt(fitRes.n)}, t=${fmtNum(fitRes.testTime, 1)}${escHtml(effUnit)}, c=${fitRes.failures}, C=${localState.confidence}%)</span>
                    <div style="display:flex;align-items:center;gap:0.35rem;font-size:0.78rem">
                      <label for="acc-fit-hrs" style="margin:0">기준 ${escHtml(effUnit)}:</label>
                      <input type="number" id="acc-fit-hrs" value="${rawMission}" min="1" step="100" style="width:92px;height:30px">
                      <span>${escHtml(effUnit)}</span>
                    </div>
                  </div>
                  ${renderMetricStrip([
                    { label: `등가 디바이스-${effUnit}`, value: `${fmtInt(fitRes.equivDeviceHours)}` },
                    { label: `고장률 상한 (10⁶ ${effUnit})`, value: `${fmtNum(fpmUnits, 2)}`, tone: 'accent', sub: `failures / 10⁶ ${effUnit}` },
                    { label: `${fmtInt(rawMission)}${effUnit} PPM 상한`, value: `${fmtNum(fitRes.ppmAtMission, 1)} ppm`, tone: 'warning' },
                    { label: `하한 ${isCycleModel ? 'MTCF' : 'MTBF'} (${effUnit})`, value: `${fmtInt(fitRes.mtbfLower)}`, tone: 'success' },
                  ])}
                  <p class="muted-text" style="font-size:0.76rem;margin-top:0.55rem">${annualLine} · χ²(${localState.confidence}%, df=${fitRes.df}) = ${fitRes.chi2Val.toFixed(4)}</p>
                `;
              }
              return `
                ${betaWarnHtml}
                ${isCalendarUnit ? `<div class="info-box" style="margin-bottom:0.65rem;font-size:0.8rem">1${escHtml(effUnit)} = ${hoursPerUnit}h 기준으로 시간(h) 환산하여 FIT 및 연간(8,760h) 고장률을 계산했습니다.</div>` : ''}
                <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.75rem">
                  <span class="muted-text" style="font-size:0.8rem">JEDEC JESD85 단측 χ² 상한 기준 (n=${fmtInt(fitRes.n)}, t=${fmtNum(tFit, 1)}${escHtml(effUnit)}${isCalendarUnit ? ` = ${fmtInt(fitRes.testTime)}h` : ''}, c=${fitRes.failures}, C=${localState.confidence}%)</span>
                  <div style="display:flex;align-items:center;gap:0.35rem;font-size:0.78rem">
                    <label for="acc-fit-hrs" style="margin:0">기준 가동${isCalendarUnit ? '기간' : '시간'}:</label>
                    <input type="number" id="acc-fit-hrs" value="${rawMission}" min="1" step="100" style="width:92px;height:30px">
                    <span>${escHtml(effUnit)}</span>
                  </div>
                </div>
                ${renderMetricStrip([
                  { label: '등가 디바이스-시간', value: `${fmtInt(fitRes.equivDeviceHours)} h` },
                  { label: '고장률 상한 (FIT)', value: `${fmtNum(fitRes.fitUpper, 1)} FIT`, tone: 'accent', sub: 'failures / 10⁹ h' },
                  { label: `${fmtInt(rawMission)}${effUnit} PPM 상한`, value: `${fmtNum(fitRes.ppmAtMission, 1)} ppm`, tone: 'warning' },
                  { label: '하한 MTBF', value: `${fmtInt(fitRes.mtbfLower)} h`, sub: isCalendarUnit ? `약 ${fmtNum(fitRes.mtbfLower / hoursPerUnit, 1)}${effUnit}` : '', tone: 'success' },
                ])}
                <p class="muted-text" style="font-size:0.76rem;margin-top:0.55rem">연간(8,760h${isCalendarUnit ? ` ≈ ${effUnit === '일' ? '365일' : '12개월'}` : ''}) 등가 상한 고장률: 약 <strong>${fitRes.annualFailPct.toFixed(3)}%</strong> · χ²(${localState.confidence}%, df=${fitRes.df}) = ${fitRes.chi2Val.toFixed(4)}</p>
              `;
            } catch (err) {
              return `<div class="muted-text">${escHtml(err.message)}</div>`;
            }
          })()}
        </div>
        <div class="seg-pane${activePane === 'formula' ? ' active' : ''}" data-pane="formula">
          <div class="formula-section">${buildAccDerivationLatex(model, afParams, af, dRes, effUnit, hasDutyScale ? mpRes.dutyCyclePct : null)}</div>
        </div>
        ${(!isCycleModel && af > 1) ? `<div style="margin-top:0.85rem;display:flex;justify-content:flex-end"><button type="button" id="acc-to-burnin" class="btn btn-secondary btn-sm">${isInvStressGoal ? `현재 설정 AF(${af.toFixed(1)}×)를 번인 최적화에 적용 →` : `이 AF(${af.toFixed(1)}×)를 번인 최적화에 적용 →`}</button></div>` : ''}
      `;
      if (prevOpenDetails.length > 0) {
        detailArea.querySelectorAll('details').forEach((d, idx) => {
          if (prevOpenDetails[idx]) d.open = true;
        });
      }

      bindCommonInteractions(detailArea);
      detailArea.querySelector('#acc-to-burnin')?.addEventListener('click', () => {
        ctx.navigateTo('analysis', 'burnin', { fromAcceleration: { af } });
      });
      initSegmentTabs(detailArea, (paneId) => {
        localState.designPane = paneId;
        if (paneId === 'charts') Charts.resizeAll();
        if (paneId === 'formula') renderKaTeX(detailArea);
      });
      detailArea.querySelector('#acc-fit-hrs')?.addEventListener('change', (e) => {
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v) && v > 0) {
          localState.fitMissionHours = v;
          run(false);
        }
      });
      if (activePane === 'formula') renderKaTeX(detailArea);
      const afXLabel = model === 'peck' ? '상대습도 (%RH)'
        : (model === 'coffin_manson' || model === 'norris_landzberg') ? '온도폭 ΔT (°C)'
        : model === 'inverse_power' ? '전압/하중 스트레스'
        : '시험 온도 (°C)';
      const curAfStress = model === 'peck' ? afParams.rhStress
        : (model === 'coffin_manson' || model === 'norris_landzberg') ? afParams.dtStress
        : model === 'inverse_power' ? afParams.vStress
        : afParams.tStress;
      const matchesAfAxis = isInvStressGoal && invRes && !invRes.alreadyMet && Number.isFinite(invRes.requiredValue) && (
        (invRes.stressName === 'tStress' && ['arrhenius', 'eyring', 'arrhenius_power'].includes(model)) ||
        (invRes.stressName === 'dtStress' && ['coffin_manson', 'norris_landzberg'].includes(model)) ||
        (invRes.stressName === 'vStress' && model === 'inverse_power')
      );
      const plotPoint = matchesAfAxis
        ? { x: invRes.requiredValue, y: dRes.requiredAF }
        : (isInvStressGoal && model === 'peck' && invRes && !invRes.alreadyMet && Number.isFinite(afParams.rhStress) && Number.isFinite(dRes.requiredAF))
        ? { x: afParams.rhStress, y: dRes.requiredAF }
        : (Number.isFinite(curAfStress) && Number.isFinite(af) ? { x: curAfStress, y: af } : null);
      Charts.drawAFvsStress('acc-af-chart', afCurve, afXLabel, {
        currentPoint: plotPoint,
        seriesLabel: hasDutyScale ? '유효 가속계수 (AF_eff)' : '가속계수 (AF)',
        yTitle: hasDutyScale ? '유효 가속계수 AF_eff (×)' : '가속계수 AF (×)',
      });
      Charts.drawTradeoff('acc-trade-chart', tradeoff, {
        xLabel: '시료 수 (n)',
        yLabel: isCycleModel ? '필요 시험 사이클' : `필요 시험 시간 (${effUnit})`,
        highlightPoint: dRes.goal === 'test_time' ? { x: dRes.n, y: dRes.requiredTestTime } : null,
      });
      accStaleGuard?.clearStale();
    } catch (e) {
      Charts.destroyAll();
      accStaleGuard?.clearStale();
      const resetToRef = () => {
        const ref = REFERENCE_DATA[localState.model] || REFERENCE_DATA.arrhenius;
        localState.useMissionProfile = false;
        localState.handoffWarning = null;
        localState.handoffSource = null;
        localState.beta = 1.5;
        localState.bxPercent = 10;
        localState.targetLife = 20000;
        localState.nSample = 10;
        localState.testTime = 500;
        localState.allowedFailures = 0;
        localState.confidence = 90;
        localState.dutyCyclePct = 100;
        if (localState.model === 'norris_landzberg') {
          const { ea: nlEaVal, ...restNl } = ref.inputs;
          Object.assign(localState, restNl);
          if (nlEaVal !== undefined) localState.nlEa = nlEaVal;
        } else {
          Object.assign(localState, ref.inputs);
        }
        if (ref.inputs.n !== undefined) localState.nPower = ref.inputs.n;
        if (ref.inputs.nPeck !== undefined) localState.nPeck = ref.inputs.nPeck;
        renderDesign(body, ctx);
      };
      const kpiArea = body.querySelector('#acc-kpi-area');
      const sliderArea = body.querySelector('#acc-slider-area');
      const detailArea = body.querySelector('#acc-detail-area');
      if (kpiArea) kpiArea.innerHTML = '';
      if (sliderArea) sliderArea.innerHTML = '';
      if (detailArea) {
        const prevOpenDetails = [...detailArea.querySelectorAll('details')].map(d => d.open);
      detailArea.innerHTML = `
          <div class="ana-empty-guide">
            <div class="ana-empty-badge" style="color:var(--danger);border-color:rgba(239,68,68,0.35);background:var(--danger-bg)">입력 오류</div>
            <h3 class="section-title" style="margin:0.5rem 0 0.35rem">계산을 완료할 수 없습니다</h3>
            <p class="muted-text" style="margin:0 0 0.85rem;font-size:0.86rem">${escHtml(e.message)} 좌측 입력값을 수정하거나 문헌 기본값을 복원해 주세요.</p>
            <button type="button" id="acc-err-reset-ref" class="btn btn-secondary btn-sm">문헌 기본값 복원</button>
          </div>`;
        detailArea.querySelector('#acc-err-reset-ref')?.addEventListener('click', resetToRef);
      }
      renderInlineError(errEl, e.message, {
        resetLabel: '문헌 기본값 복원',
        onReset: resetToRef,
      });
    }
  };

  if (_accUnitHandler) {
    document.removeEventListener('rea:before-unit-change', _accUnitHandler);
  }
  _accUnitHandler = () => syncDesignInputsFromDOM(body);
  document.addEventListener('rea:before-unit-change', _accUnitHandler);

  body.querySelector('#acc-model').addEventListener('change', (e) => {
    syncDesignInputsFromDOM(body);
    backupModelParams(localState.model);
    localState.model = e.target.value;
    restoreModelParams(localState.model);
    localState.handoffWarning = null;
    localState.handoffSource = null;
    renderDesign(body, ctx);
  });
  body.querySelector('#acc-goal').addEventListener('change', (e) => {
    syncDesignInputsFromDOM(body);
    localState.goal = e.target.value;
    renderGoalFields();
    syncSliderArea();
    run(false);
  });
  body.querySelector('#acc-open-guide').addEventListener('click', () => {
    openPresetModal(localState.model, (vals) => {
      localState.handoffWarning = null;
      localState.handoffSource = null;
      Object.assign(localState, vals);
      renderDesign(body, ctx);
      showToast('표준 파라미터를 적용했습니다.');
    });
  });
  const refBtn = body.querySelector('#acc-load-ref');
  if (refBtn) {
    refBtn.addEventListener('click', () => {
      const ref = REFERENCE_DATA[localState.model];
      if (!ref) return;
      localState.useMissionProfile = false;
      localState.handoffWarning = null;
      localState.handoffSource = null;
      if (localState.model === 'norris_landzberg') {
        const { ea: nlEaVal, ...restNl } = ref.inputs;
        Object.assign(localState, restNl);
        if (nlEaVal !== undefined) localState.nlEa = nlEaVal;
      } else {
        Object.assign(localState, ref.inputs);
      }
      if (ref.inputs.n !== undefined) localState.nPower = ref.inputs.n;
      if (ref.inputs.nPeck !== undefined) localState.nPeck = ref.inputs.nPeck;
      renderDesign(body, ctx);
      showToast(`${ref.source} 검증 조건을 불러왔습니다.`);
    });
  }
  body.querySelector('.js-mp-toggle-wrap')?.addEventListener('click', (e) => {
    e.stopPropagation();
  });
  body.querySelector('#acc-use-mp')?.addEventListener('click', (e) => {
    e.stopPropagation();
  });
  body.querySelector('#acc-use-mp')?.addEventListener('change', (e) => {
    localState.useMissionProfile = Boolean(e.target.checked);
    const mpDetails = body.querySelector('#acc-mp-details');
    if (localState.useMissionProfile && mpDetails) mpDetails.open = true;
    const tuIn = body.querySelector('#acc-tu');
    if (tuIn) {
      tuIn.disabled = localState.useMissionProfile;
      tuIn.title = localState.useMissionProfile ? '미션 프로파일 활성 — 등가 사용온도 자동 산출' : '';
    }
    const hint = body.querySelector('#acc-tu-mp-hint');
    if (hint) hint.style.display = localState.useMissionProfile ? '' : 'none';
    else if (localState.useMissionProfile && tuIn?.parentElement) {
      tuIn.parentElement.insertAdjacentHTML('afterend', '<div id="acc-tu-mp-hint" class="muted-text" style="font-size:0.71rem;margin-top:0.2rem">미션 프로파일 활성 — 자동 산출</div>');
    }
    run(false);
  });
  body.querySelectorAll('.js-std-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      const pr = STD_TEST_PRESETS.find(p => p.id === btn.dataset.preset);
      if (!pr) return;
      localState.model = pr.model;
      localState.useMissionProfile = false;
      localState.handoffWarning = null;
      localState.handoffSource = null;
      Object.assign(localState, pr.values);
      notifyDraftDirty();
      renderDesign(body, ctx);
      showToast(`${pr.label} 표준 시험 조건을 적용했습니다.`);
    });
  });
  body.querySelector('#acc-mp-duty')?.addEventListener('change', (e) => {
    const v = parseFloat(e.target.value);
    if (!Number.isFinite(v) || v < 1 || v > 100) {
      e.target.value = String(localState.dutyCyclePct ?? 100);
      showToast('가동률(Duty Cycle)은 1% ~ 100% 범위여야 합니다.');
      return;
    }
    localState.dutyCyclePct = v;
    run(false);
  });
  body.querySelector('#acc-mp-add')?.addEventListener('click', () => {
    if (localState.missionProfile.length >= 6) return;
    syncDesignInputsFromDOM(body);
    localState.missionProfile.push({ label: `조건 ${localState.missionProfile.length + 1}`, tempC: 45, sharePct: 10 });
    notifyDraftDirty();
    renderDesign(body, ctx);
  });
  body.querySelector('#acc-mp-del')?.addEventListener('click', () => {
    if (localState.missionProfile.length <= 1) return;
    syncDesignInputsFromDOM(body);
    localState.missionProfile.pop();
    notifyDraftDirty();
    renderDesign(body, ctx);
  });
  body.querySelectorAll('.js-mp-lbl, .js-mp-t, .js-mp-w').forEach(el => {
    el.addEventListener('change', () => {
      const idx = Number(el.dataset.idx);
      if (el.classList.contains('js-mp-lbl')) localState.missionProfile[idx].label = el.value;
      else if (el.classList.contains('js-mp-t')) localState.missionProfile[idx].tempC = parseFloat(el.value);
      else localState.missionProfile[idx].sharePct = parseFloat(el.value);
      run(false);
    });
  });
  body.querySelector('#acc-run').addEventListener('click', () => { run(false); accStaleGuard?.clearStale(); scrollToResultOnMobile(body.querySelector('#acc-result')); });
  accStaleGuard = bindStaleResultGuard(body, '#acc-run', '#acc-result', { onRun: () => { run(false); accStaleGuard?.clearStale(); } });
  body.querySelectorAll('#acc-beta, #acc-bx, #acc-c').forEach(el => {
    el.addEventListener('change', () => run(false));
  });
  if (body.__accKeydownHandler) {
    body.removeEventListener('keydown', body.__accKeydownHandler);
  }
  body.__accKeydownHandler = (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT' || e.target.type !== 'number') return;
    e.preventDefault();
    if (e.target.closest('#acc-result')) {
      e.target.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (e.target.matches('.js-mp-t, .js-mp-w, #acc-mp-duty')) {
      e.target.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    run(false);
  };
  body.addEventListener('keydown', body.__accKeydownHandler);
  renderGoalFields();
  syncSliderArea();
  bindCommonInteractions(body);
  run(false);
}

function renderALTAnalysis(body, ctx) {
  const unit = ctx.state.unit;
  const preset = ALT_PRESETS[localState.altPreset] || ALT_PRESETS.arrhenius;
  const isCustomGLL = localState.altPreset === 'gll';
  const modelTitleMap = {
    arrhenius: 'Arrhenius',
    ipl: 'IPL',
    peck: 'Peck',
    temp_volt: '복합 (온도+전압)',
    gll: 'GLL',
  };
  const modelTitle = modelTitleMap[localState.altPreset] || 'GLL';

  const stressEditorHtml = isCustomGLL
    ? `
      <div style="margin-top:0.75rem">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <div class="muted-text" style="font-size:0.76rem">스트레스 요인 (이름 / 변환 / 사용값)</div>
          <div class="btn-group-inline">
            <button type="button" id="alt-add-stress" class="btn btn-secondary btn-xs">+ 추가</button>
            <button type="button" id="alt-del-stress" class="btn btn-secondary btn-xs">− 삭제</button>
          </div>
        </div>
        ${localState.altStresses.map((s, idx) => `
          <div class="gll-stress-row">
            <input type="text" class="js-sp-name" data-idx="${idx}" value="${escHtml(s.name)}">
            <select class="js-sp-type" data-idx="${idx}">
              <option value="reciprocal_k"${s.type === 'reciprocal_k' ? ' selected' : ''}>Arrhenius (1/T)</option>
              <option value="log"${s.type === 'log' ? ' selected' : ''}>IPL (ln S)</option>
              <option value="linear"${s.type === 'linear' ? ' selected' : ''}>지수 (S)</option>
              <option value="reciprocal"${s.type === 'reciprocal' ? ' selected' : ''}>역수 (1/S)</option>
            </select>
            <input type="number" data-allow-negative="1" class="js-sp-use" data-idx="${idx}" value="${s.useVal}" step="0.1" title="사용 조건 값">
          </div>`).join('')}
      </div>`
    : `
      <div class="${localState.altStresses.length >= 2 ? 'grid-2' : ''}" style="margin-top:0.7rem">
        ${localState.altStresses.map((s, idx) => `
          <div>
            ${labelWithHelp(`사용 조건: ${s.name}`, '외삽할 현장 사용 조건 값입니다.', `alt-use-${idx}`)}
            <input type="number" id="alt-use-${idx}" data-allow-negative="1" class="js-sp-use" data-idx="${idx}" value="${s.useVal}" step="0.1">
          </div>`).join('')}
      </div>`;

  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.55rem">
        <h3 class="section-title" style="margin:0">ALT 동시 MLE 설정</h3>
        <button type="button" class="btn btn-secondary btn-xs js-expand-grid">입력표 넓게 보기 ⤢</button>
      </div>
      ${labelWithHelp('가속 모델', 'Arrhenius, IPL, Peck, 복합 모델 또는 자유 조합 GLL(커스텀)을 선택합니다.', 'alt-preset')}
      <select id="alt-preset">
        ${Object.entries(ALT_PRESETS).map(([k, v]) => `<option value="${k}"${localState.altPreset === k ? ' selected' : ''}>${escHtml(v.label)}</option>`).join('')}
      </select>
      ${stressEditorHtml}

      <details class="adv-panel">
        <summary>분석 옵션 (<span id="alt-adv-sum">${localState.altDist === 'auto' ? '자동 AICc' : (localState.altDist === 'weibull' ? 'Weibull 2P' : (localState.altDist === 'exponential' ? 'Exponential 1P' : 'Lognormal 2P'))} · ${localState.altDataMode === 'interval' ? '구간 중단' : '일반 F/C'} · ${localState.altConf}%</span>)</summary>
        <div class="adv-panel-body">
          <div class="grid-2">
            <div>
              ${labelWithHelp('데이터 형식', '정확/우측중단(일반) 또는 구간 관측중단(Start~End)', 'alt-datamode')}
              <select id="alt-datamode" title="일반 (F/C) 또는 구간 관측중단 (Start~End)">
                <option value="standard"${localState.altDataMode !== 'interval' ? ' selected' : ''}>일반 (F/C)</option>
                <option value="interval"${localState.altDataMode === 'interval' ? ' selected' : ''}>구간 중단 (Start~End)</option>
              </select>
            </div>
            <div>
              ${labelWithHelp('수명 분포', '자동(AICc 최적) 또는 Weibull / Lognormal / Exponential(β=1) 선택', 'alt-dist')}
              <select id="alt-dist" title="ALT 수명 분포 선택">
                <option value="auto"${localState.altDist === 'auto' ? ' selected' : ''}>자동 (최적 AICc)</option>
                <option value="weibull"${localState.altDist === 'weibull' ? ' selected' : ''}>Weibull 2P</option>
                <option value="lognormal"${localState.altDist === 'lognormal' ? ' selected' : ''}>Lognormal 2P</option>
                <option value="exponential"${localState.altDist === 'exponential' ? ' selected' : ''}>Exponential 1P (β=1)</option>
              </select>
            </div>
          </div>
          <div style="margin-top:0.65rem">
            ${labelWithHelp('신뢰수준 (CI)', '파라미터 및 B10 수명 신뢰구간 수준', 'alt-conf')}
            <div class="input-with-unit"><input type="number" id="alt-conf" value="${localState.altConf}" min="50" max="99.9" step="1"><span class="input-unit">%</span></div>
          </div>
        </div>
      </details>

      <div class="toolbar-compact">
        <details class="compact-menu compact-menu-left">
          <summary class="btn btn-secondary btn-xs">가져오기 ▾</summary>
          <div class="menu-popover">
            <button type="button" id="alt-paste" class="menu-item">클립보드 붙여넣기</button>
            <label class="menu-item">Excel / CSV 파일<input type="file" id="alt-file" accept=".xlsx,.xls,.csv" style="display:none"></label>
            <button type="button" id="alt-csv-tpl" class="menu-item">샘플 양식(CSV) 다운로드</button>
          </div>
        </details>
        <button type="button" id="alt-paste-top" class="btn btn-secondary btn-xs">엑셀 붙여넣기</button>
        <button type="button" id="alt-clear-sheet" class="btn btn-secondary btn-xs">시트 비우기</button>
        <button type="button" id="alt-load-sample" class="btn btn-secondary btn-xs">샘플 복원</button>
        <button type="button" id="alt-load-iv-sample" class="btn btn-secondary btn-xs">구간 샘플</button>
        <div class="btn-group-inline" style="margin-left:auto">
          <button type="button" id="alt-add-row" class="btn btn-secondary btn-xs">행 +</button>
          <button type="button" id="alt-del-row" class="btn btn-secondary btn-xs">행 −</button>
        </div>
      </div>
      ${localState.altDataMode === 'interval' ? `<div class="muted-text" style="font-size:0.74rem;margin-top:0.45rem">※ 모든 단일·다요인 GLL 모델 지원 (단위: ${escHtml(unit === '시간' ? 'h' : unit)}): <code>Start=0</code>은 좌측 중단, <code>End=*</code>는 우측 중단으로 처리됩니다.</div>` : ''}
      <div id="alt-health-bar" style="display:none;gap:0.4rem;flex-wrap:wrap;margin-top:0.5rem"></div>
      <div id="alt-hot" style="margin-top:0.65rem;max-width:100%;overflow:auto"></div>
      <div id="alt-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="alt-run" class="btn btn-primary" style="width:100%;margin-top:1rem">ALT 동시 MLE 분석 실행</button>
    </div>

    <div id="alt-result" class="glass-card">
      <div class="empty-state">스트레스별 고장 데이터를 입력하고 "ALT 동시 MLE 분석 실행"을 클릭하세요.</div>
    </div>
  </div>`;

  let altStaleGuard = null;
  const initGrid = (rowsData) => {
    if (_altHot) { _altHot.destroy(); _altHot = null; }
    const isInt = localState.altDataMode === 'interval';
    const altUShort = unit === '시간' ? 'h' : unit;
    const colHeaders = isInt
      ? [...localState.altStresses.map(s => s.name), `Start (${altUShort})`, '종료 (*=중단)', '수량', '제외']
      : [...localState.altStresses.map(s => s.name), `시간 (${altUShort})`, 'F/C', '수량', '제외'];
    const cols = isInt
      ? [
          ...localState.altStresses.map(() => ({ type: 'numeric' })),
          { type: 'numeric' },
          { type: 'text' },
          { type: 'numeric' },
          { type: 'checkbox' },
        ]
      : [
          ...localState.altStresses.map(() => ({ type: 'numeric' })),
          { type: 'numeric' },
          (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches)
            ? { type: 'text', editor: 'select', selectOptions: ['F', 'C'] }
            : { type: 'dropdown', source: ['F', 'C'] },
          { type: 'numeric' },
          { type: 'checkbox' },
        ];
    const exCol = cols.length - 1;
    const el = body.querySelector('#alt-hot');
    if (typeof window.Handsontable === 'undefined') {
      el.innerHTML = `<div class="muted-text">그리드 라이브러리를 불러오지 못했습니다.</div>`;
      return;
    }
    const safeRows = Array.isArray(rowsData) && rowsData.length > 0
      ? rowsData
      : [Array(cols.length).fill('').map((v, i) => (i === exCol ? false : v))];
    const norm = safeRows.map(r => {
      const copy = r.slice();
      while (copy.length < cols.length) copy.push(copy.length === exCol ? false : '');
      if (typeof copy[exCol] !== 'boolean') copy[exCol] = copy[exCol] === true || copy[exCol] === 'true';
      return copy.slice(0, cols.length);
    });
    const pCount = localState.altStresses.length;
    const stressWidths = localState.altStresses.map(s =>
      Math.max(pCount >= 3 ? 60 : (pCount >= 2 ? 66 : 76), Math.min(96, String(s?.name || '').length * 10 + 18))
    );
    const colWidths = isInt
      ? [...stressWidths, 62, 76, 48, 48]
      : [...stressWidths, 68, 58, 48, 48];
    _altHot = new window.Handsontable(el, {
      data: norm,
      colHeaders,
      colWidths,
      rowHeaders: true,
      rowHeights: getGridRowHeight(),
      height: 260,
      width: '100%',
      stretchH: cols.length <= 5 ? 'all' : 'none',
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
        notifyDraftDirty();
        altStaleGuard?.markStale();
        if (changes.some(([, col]) => col === exCol)) this.render();
        renderAltHealth();
      },
      afterCreateRow(index, amount, source) {
        if (source === 'loadData' || !_altHot) return;
        localState.altRows = _altHot.getData().map(r => r.slice());
        notifyDraftDirty();
        altStaleGuard?.markStale();
        renderAltHealth();
      },
      afterRemoveRow(index, amount, physicalRows, source) {
        if (source === 'loadData' || !_altHot) return;
        localState.altRows = _altHot.getData().map(r => r.slice());
        notifyDraftDirty();
        altStaleGuard?.markStale();
        renderAltHealth();
      },
    });
    renderAltHealth();
  };

  const renderAltHealth = () => {
    const bar = body.querySelector('#alt-health-bar');
    if (!bar || !_altHot) return;
    const isInt = localState.altDataMode === 'interval';
    const pCnt = localState.altStresses.length;
    const rows = _altHot.getData();
    const exCol = pCnt + 3;
    const badRows = [];
    let nF = 0, nC = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r[exCol] === true) continue;
      if (isInt) {
        const s = r[pCnt], e = r[pCnt + 1];
        if ((s === '' || s === null) && (e === '' || e === null)) continue;
        const sv = parseNumericCell(s);
        const isR = String(e ?? '').trim() === '*' || String(e ?? '').trim() === '';
        const ev = isR ? null : parseNumericCell(e);
        if ((Number.isFinite(sv) && sv < 0) || (!isR && Number.isFinite(ev) && (ev < sv || (sv === 0 && ev === 0)))) badRows.push(i);
        const q = Math.max(1, Math.round(parseNumericCell(r[pCnt + 2]) || 1));
        if (isR) {
          if (Number.isFinite(sv) && sv > 0) nC += q;
        } else {
          nF += q;
        }
      } else {
        const tRaw = r[pCnt];
        if (tRaw === '' || tRaw === null) continue;
        const tv = parseNumericCell(tRaw);
        if (Number.isFinite(tv) && tv <= 0) badRows.push(i);
        const ev = normalizeEventCode(r[pCnt + 1]);
        const q = Math.max(1, Math.round(parseNumericCell(r[pCnt + 2]) || 1));
        if (ev === 'C') nC += q; else if (ev === 'F') nF += q;
      }
    }
    const chips = [];
    if (badRows.length > 0) {
      chips.push(`<button type="button" class="btn btn-secondary btn-xs js-alt-jump-bad" data-row="${badRows[0]}" style="color:var(--danger);border-color:rgba(239,68,68,0.4)">⚠ 0/음수/역전 시간 ${badRows.length}행 (${badRows[0] + 1}번 행 이동)</button>`);
    }
    const tot = nF + nC;
    if (tot > 0 && nC / tot > 0.8) {
      chips.push(`<span class="goal-badge goal-warn" style="font-size:0.72rem">과다 중단 주의 (C=${nC}/${tot}, ${Math.round((nC / tot) * 100)}%)</span>`);
    }
    bar.innerHTML = chips.join('');
    bar.style.display = chips.length > 0 ? 'flex' : 'none';
    bar.querySelector('.js-alt-jump-bad')?.addEventListener('click', (ev) => {
      const rIdx = Number(ev.currentTarget.dataset.row);
      _altHot.selectCell(rIdx, pCnt);
      _altHot.scrollViewportTo(rIdx, pCnt);
    });
  };

  initGrid(localState.altRows || preset.rows);
  bindExpandGridToggle(body, () => { if (_altHot) _altHot.render(); });

  const syncSpecs = () => {
    body.querySelectorAll('.js-sp-name').forEach(el => {
      localState.altStresses[Number(el.dataset.idx)].name = el.value;
    });
    body.querySelectorAll('.js-sp-type').forEach(el => {
      localState.altStresses[Number(el.dataset.idx)].type = el.value;
    });
    body.querySelectorAll('.js-sp-use').forEach(el => {
      localState.altStresses[Number(el.dataset.idx)].useVal = parseFloat(el.value);
    });
  };

  const run = () => {
    const errEl = body.querySelector('#alt-err');
    clearInlineError(errEl);
    try {
      syncSpecs();
      localState.altDist = body.querySelector('#alt-dist').value;
      const altConfRaw = parseFloat(body.querySelector('#alt-conf').value);
      localState.altConf = Number.isFinite(altConfRaw) ? Math.min(99.9, Math.max(50, altConfRaw)) : 95;
      const altConfEl = body.querySelector('#alt-conf');
      if (altConfEl && Number.isFinite(altConfRaw) && altConfRaw !== localState.altConf) {
        altConfEl.value = String(localState.altConf);
        showToast(`신뢰수준은 50% ~ 99.9% 범위로 보정되었습니다 (${localState.altConf}%).`);
      }
      const isInt = localState.altDataMode === 'interval';
      const altSumPre = body.querySelector('#alt-adv-sum');
      const distPreLabel = localState.altDist === 'auto' ? '자동 (최적 AICc)' : localState.altDist === 'weibull' ? 'Weibull 2P' : localState.altDist === 'exponential' ? 'Exponential 1P' : 'Lognormal 2P';
      if (altSumPre) altSumPre.textContent = `${distPreLabel} · ${isInt ? '구간 중단' : '일반 F/C'} · ${localState.altConf}%`;
      if (!_altHot) throw new Error('입력표가 준비되지 않았습니다.');

      const raw = _altHot.getData();
      const p = localState.altStresses.length;
      const exCol = p + 3;
      const groupsMap = new Map();
      let excludedCount = 0;

      for (const row of raw) {
        if (row[0] === null || row[0] === '') continue;
        if (row[exCol] === true || row[exCol] === 'true') {
          excludedCount++;
          continue;
        }
        const sVals = [];
        let ok = true;
        for (let j = 0; j < p; j++) {
          const v = parseNumericCell(row[j]);
          if (!Number.isFinite(v)) { ok = false; break; }
          sVals.push(v);
        }
        if (!ok) continue;

        const key = sVals.join('|');
        if (!groupsMap.has(key)) groupsMap.set(key, { stressValues: sVals, failures: [], censored: [], intervals: [] });
        const grp = groupsMap.get(key);

        const parseAltCount = (cell) => {
          if (cell === '' || cell === null || cell === undefined) return 1;
          const n = parseNumericCell(cell);
          return Number.isFinite(n) ? Math.round(n) : NaN;
        };
        if (isInt) {
          const start = parseNumericCell(row[p]);
          const endRaw = row[p + 1];
          const cnt = parseAltCount(row[p + 2]);
          if (!Number.isFinite(start) || start < 0 || !Number.isFinite(cnt) || cnt <= 0) continue;
          const endTrim = String(endRaw ?? '').trim();
          if (endTrim === '*' || endTrim === '') {
            for (let k = 0; k < cnt; k++) if (start > 0) grp.censored.push(start);
          } else {
            const end = parseNumericCell(endRaw);
            if (Number.isFinite(end) && end === start && start > 0) {
              for (let k = 0; k < cnt; k++) grp.failures.push(start);
            } else if (Number.isFinite(end) && end > start) {
              grp.intervals.push({ start, end, count: cnt });
            }
          }
        } else {
          const t = parseNumericCell(row[p]);
          const ev = normalizeEventCode(row[p + 1]);
          const cnt = parseAltCount(row[p + 2]);
          if (!Number.isFinite(t) || t <= 0 || !Number.isFinite(cnt) || cnt <= 0) continue;
          for (let k = 0; k < cnt; k++) {
            if (ev === 'C') grp.censored.push(t);
            else grp.failures.push(t);
          }
        }
      }
      if (excludedCount > 0) showToast(`제외 체크된 ${excludedCount}개 행을 건너뛰고 분석했습니다.`);

      const cmp = compareALTDistributions(Array.from(groupsMap.values()), localState.altStresses, {
        distribution: localState.altDist,
        confidence: localState.altConf / 100,
      });
      localState.altComparison = cmp;
      const result = cmp.selected;
      localState.altResult = result;
      const insight = explainALT(result, unit);
      const b10 = result.useCondition?.bxLife?.B10;

      const altDistNames = {
        weibull: 'Weibull 2P',
        lognormal: 'Lognormal 2P',
        exponential: 'Exponential 1P (β=1)',
      };
      const altDistName = altDistNames[result.distribution] || result.distribution;
      const altSum = body.querySelector('#alt-adv-sum');
      if (altSum) {
        const modeTxt = localState.altDist === 'auto' ? `자동→${altDistName}` : altDistName;
        altSum.textContent = `${modeTxt} · ${isInt ? '구간 중단' : '일반 F/C'} · ${localState.altConf}%`;
      }

      const stripItems = [
        result.distribution === 'exponential'
          ? { label: '형상모수 (고정)', value: 'β = 1.000', sub: '우발고장형 고정' }
          : {
              label: result.distribution === 'weibull' ? '공통 β' : '공통 σ',
              value: fmtNum(result.shape, 4),
              sub: `CI ${fmtCI(result.shapeCI[0], result.shapeCI[1], 3)}`,
            },
        ...result.stressParameters.map(sp => ({
          label: sp.label,
          value: `${fmtNum(sp.value, 4)} ${sp.unit}`.trim(),
          tone: 'accent',
          sub: `CI ${fmtCI(sp.lower, sp.upper, 3)}`,
        })),
        {
          label: '사용조건 B10',
          value: b10 ? `${fmtInt(b10.estimate)} ${unit}` : '—',
          tone: 'success',
          sub: b10 ? `CI ${fmtCI(b10.lower, b10.upper, 0)}` : '',
        },
      ];

      const stressDefLatex = result.stressSpecs.map((sp, i) => {
        if (sp.type === 'reciprocal_k') return `X_${i + 1} = \\frac{1000}{T_{${i + 1},^\\circ\\text{C}} + 273.15}`;
        if (sp.type === 'log') return `X_${i + 1} = \\ln S_${i + 1}`;
        if (sp.type === 'reciprocal') return `X_${i + 1} = \\frac{1}{S_${i + 1}}`;
        return `X_${i + 1} = S_${i + 1}`;
      }).join(',\\quad ');
      const formulaHtml = formulaStep(
        `${altDistName}–${modelTitle} 수명-스트레스 모형`,
        `${result.distribution === 'lognormal' ? '\\mu' : '\\ln\\eta'} = ${result.a0.toFixed(4)} ${result.aCoefs.map((a, i) => `${a >= 0 ? '+' : '-'}${Math.abs(a).toFixed(4)}\\,X_${i + 1}`).join(' ')}`
      ) + formulaStep('변환 스트레스 변수 정의', stressDefLatex) + result.stressParameters.map(sp => formulaStep(sp.label, `${sp.latexSymbol || sp.symbol} = ${sp.value.toFixed(4)}${sp.unit ? `\\,\\text{${escHtml(sp.unit)}}` : ''}`)).join('');

      const resEl = body.querySelector('#alt-result');
      const altUnitShort = unit === '시간' ? 'h' : unit;
      const altCdfFn = result.useCondition && typeof result.useCondition.cdf === 'function'
        ? result.useCondition.cdf
        : (result.useCondition?.distributionParams
          ? (t) => {
              const dp = result.useCondition.distributionParams;
              if (result.distribution === 'weibull' && dp.alpha && dp.beta) {
                return t <= 0 ? 0 : 1 - Math.exp(-Math.pow(t / dp.alpha, dp.beta));
              }
              return NaN;
            }
          : null);
      const altRate = altCdfFn ? computeReliabilityRates(altCdfFn, unit, null) : null;
      const altRateHtml = altRate ? `
        <div class="std-rate-strip">
          <span>${fmtNum(altRate.horizon, 0)}${escHtml(altUnitShort)} 누적: <strong>${fmtNum(altRate.ppm, 0)} ppm</strong></span>
          ${altRate.hasHourBasis ? `<span>연간 AFR: <strong>${altRate.afrPct.toFixed(3)}%</strong> (${escHtml(formatFITTranslation(altRate.afrPct))})</span>` : ''}
          ${altRate.avgFit !== null ? `<span>등가 평균 FIT: <strong>${fmtNum(altRate.avgFit, 1)} FIT</strong></span>` : ''}
          <span class="rate-note">${altRate.hasHourBasis ? '사용조건 기준 평균 등가' : '연간 사용량 미지정 — AFR·FIT 생략 (시간·일·월 단위 전환 시 표시)'}</span>
        </div>` : '';
      const altAuditHtml = renderAuditMeta([
        `제외 체크 행: ${excludedCount}건`,
        `모델: ${modelTitle} (${altDistName})`,
        `적용 CI: ${Number(Number(localState.altConf).toFixed(2))}% (표준화 Fisher Hessian)`,
      ]);
      const fmtP = (p) => (p === null || !Number.isFinite(p)) ? '—' : (p < 0.0001 ? '< 0.0001' : p.toFixed(4));
      const fmtPEq = (p) => (p === null || !Number.isFinite(p)) ? 'p = —' : (p < 0.0001 ? 'p < 0.0001' : `p = ${p.toFixed(4)}`);
      const sigObj = result.significance || {};
      const par = sigObj.parallelism;
      const lof = sigObj.lackOfFit;
      const shapeSym = result.distribution === 'lognormal' ? 'σ' : 'β';
      const alphaNum = 1 - result.confidence;
      const alphaStr = alphaNum.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
      const fTests = sigObj.factorTests || [];
      const nonSigFactors = fTests.filter(f => f.significant === false);
      const anyFactorSigAvail = fTests.some(f => f.significant !== null && f.significant !== undefined);
      const allFactorsSig = anyFactorSigAvail && nonSigFactors.length === 0;
      const maxFactorP = fTests.reduce((m, f) => {
        const pv = f.pLRT ?? f.pWald;
        return Number.isFinite(pv) ? Math.max(m, pv) : m;
      }, -1);
      const gateFailed = Boolean(par?.suspectMechanismShift || lof?.lackOfFitDetected);

      // Gate-First 상단 검정 실패 시 사용조건 B10 카드 경고 표시
      if (gateFailed && stripItems.length > 0) {
        const lastIdx = stripItems.length - 1;
        stripItems[lastIdx] = {
          ...stripItems[lastIdx],
          tone: 'warning',
          sub: `${stripItems[lastIdx].sub ? `${stripItems[lastIdx].sub} · ` : ''}⚠ 가속 전제 미충족(참고용)`,
        };
      }

      const gateFactorCls = !anyFactorSigAvail ? '' : (allFactorsSig ? 'gate-pass' : 'gate-warn');
      const gateFactorVal = !anyFactorSigAvail ? '산출 불가' : (allFactorsSig ? `PASS (최대 ${fmtPEq(maxFactorP)})` : `주의 (${nonSigFactors.length}개 비유의)`);
      const gateParCls = !par?.available ? '' : (par.suspectMechanismShift ? 'gate-fail' : (par.lowPower ? 'gate-warn' : 'gate-pass'));
      const gateParVal = !par?.available ? '검정 불가' : (par.suspectMechanismShift ? `기각 (${fmtPEq(par.pValue)})` : (par.lowPower ? `주의 · 검정력 낮음 (${fmtPEq(par.pValue)})` : `PASS (${fmtPEq(par.pValue)})`));
      const gateLofCls = !lof?.available ? '' : (lof.lackOfFitDetected ? 'gate-warn' : 'gate-pass');
      const gateLofVal = !lof?.available ? '포화 모델 (df=0)' : (lof.lackOfFitDetected ? `주의 (${fmtPEq(lof.pValue)})` : `PASS (${fmtPEq(lof.pValue)})`);

      const gateBarHtml = `
        <div class="alt-gate-bar" id="alt-gate-bar">
          <div class="alt-gate-item ${gateFactorCls}" data-goto-pane="sig" data-goto-target="#alt-sig-params">
            <div class="alt-gate-head">
              <span>① 인자 유의성</span>
              ${helpTooltip(`의미: 각 스트레스 인자(Ea, n 등)가 실제로 수명에 영향을 주는지 검정합니다.\n기준: p < α(${alphaStr})이면 유의(PASS), p ≥ α이면 과적합 또는 데이터 부족을 의심합니다.`)}
            </div>
            <div class="alt-gate-val">${gateFactorVal}</div>
            <div class="alt-gate-sub">기준: p &lt; ${alphaStr}</div>
          </div>
          <div class="alt-gate-item ${gateParCls}" data-goto-pane="sig" data-goto-target="#alt-prob-chart">
            <div class="alt-gate-head">
              <span>② 형상모수 평행성 (${shapeSym})</span>
              ${helpTooltip(`의미: 스트레스 수준별 고장 메커니즘(${shapeSym})이 동일한지 검정합니다.\n기준: p ≥ 0.05이면 공통 ${shapeSym} 가정 충족(PASS). 소표본(조건당 5~8건)은 검정력이 낮으므로 아래 확률지 직선이 나란한지 꼭 함께 보세요.`)}
            </div>
            <div class="alt-gate-val">${gateParVal}</div>
            <div class="alt-gate-sub">${par?.lowPower ? `⚠ 조건당 최소 ${par.minGroupFailures}건 (&lt;3) · 확률지 필수 확인` : '기준: p ≥ 0.05 · 확률지 병행'}</div>
          </div>
          <div class="alt-gate-item ${gateLofCls}" data-goto-pane="sig" data-goto-target="#alt-lof-box">
            <div class="alt-gate-head">
              <span>③ 가속선 적합도 (LoF)</span>
              ${helpTooltip('의미: 수명-스트레스 관계가 직선(Arrhenius/IPL 등)으로 잘 설명되는지 검정합니다.\n기준: p ≥ 0.05이면 선형 가속식 타당(PASS). p < 0.05이면 과가속·비선형 변곡을 의심합니다. (1요인 2수준은 포화 모델로 검정 불가)')}
            </div>
            <div class="alt-gate-val">${gateLofVal}</div>
            <div class="alt-gate-sub">기준: p ≥ 0.05 · 3수준+ 권장</div>
          </div>
        </div>
      `;

      const sigBadgeHtml = (ok, yesTxt = '유의', noTxt = '비유의') =>
        ok === null || ok === undefined ? '—'
          : (ok ? `<span class="goal-badge goal-pass" style="padding:0.1rem 0.45rem;font-size:0.72rem">${yesTxt}</span>`
                : `<span class="goal-badge goal-warn" style="padding:0.1rem 0.45rem;font-size:0.72rem">${noTxt}</span>`);
      const factorSigRows = fTests.map(ft => `<tr>
        <td class="nowrap-cell"><strong>${escHtml(ft.label || ft.name || ft.shortLabel || '')}</strong></td>
        <td class="nowrap-cell">${fmtNum(ft.value, 4)}${ft.unit ? ' ' + escHtml(ft.unit) : ''}</td>
        <td class="nowrap-cell">${ft.se !== null ? fmtNum(ft.se, 4) : '—'}</td>
        <td class="nowrap-cell">${ft.lower !== null ? fmtCI(ft.lower, ft.upper, 4) : '—'}</td>
        <td class="nowrap-cell">${ft.waldChi2 !== null ? ft.waldChi2.toFixed(2) : '—'}</td>
        <td class="nowrap-cell">${fmtP(ft.pLRT ?? ft.pWald)}</td>
        <td class="nowrap-cell">${sigBadgeHtml(ft.significant)}</td>
      </tr>`).join('');
      const sigSummaryBadge = (par?.suspectMechanismShift || lof?.lackOfFitDetected)
        ? ' <span class="badge-warn" style="font-size:0.68rem">주의</span>' : '';
      const parHtml = par?.available ? `
        <div class="info-box ${par.suspectMechanismShift ? 'danger' : 'success'}" style="margin-bottom:0.7rem">
          <span><strong>형상모수 평행성 검정 (Common ${shapeSym} vs 개별 ${shapeSym}ⱼ):</strong>
          LRT D = ${par.stat.toFixed(3)} (df=${par.df}), <strong>${fmtPEq(par.pValue)}</strong>
          — ${par.suspectMechanismShift
            ? `스트레스별 ${shapeSym} 상이 · <strong>과가속 / 고장 메커니즘 변질 의심</strong>`
            : `가속 메커니즘 일관성 충족 (공통 ${shapeSym} 가정 타당)`}</span>
          ${helpTooltip(`귀무가설(H₀): 모든 스트레스 수준에서 ${shapeSym}가 같다.\n판정 기준: p ≥ 0.05면 채택(평행성 충족), p < 0.05면 기각(수준별 고장 모드 변질 의심). Minitab과 동일하게 확률지 직선 기울기도 눈으로 함께 확인하세요.`)}
        </div>
        ${(par.groupShapes || []).length > 0 ? `<div class="table-wrapper" style="margin-bottom:0.85rem"><table><thead><tr><th>스트레스 수준</th><th>개별 ${shapeSym}ⱼ ${helpTooltip(`각 스트레스 수준 데이터만 따로 적합했을 때의 ${shapeSym} 추정치입니다. 공통 ${shapeSym}(${fmtNum(result.shape, 2)})와 2배 이상 벌어지거나 1.0을 경계로 갈리면 메커니즘 변화를 의심하세요.`)}</th><th>위치모수</th><th>고장(구간포함)</th></tr></thead><tbody>${
          par.groupShapes.map(gs => `<tr><td class="nowrap-cell">${escHtml(gs.label)}</td><td class="nowrap-cell">${gs.shape.toFixed(3)}</td><td class="nowrap-cell">${gs.loc.toFixed(3)}</td><td class="nowrap-cell">${gs.nFailures}건</td></tr>`).join('')
        }</tbody></table></div>` : ''}` : `
        <div class="info-box" style="margin-bottom:0.7rem"><span><strong>형상모수 평행성 검정:</strong> ${escHtml(par?.reason || '검정 불가')}</span>${helpTooltip('각 스트레스 수준에 고장이 2건 이상 있는 조건이 최소 2개 이상일 때 평행성 LRT를 수행할 수 있습니다.')}</div>`;
      const lofHtml = lof?.available ? `
        <div class="info-box ${lof.lackOfFitDetected ? 'warning' : 'success'}" style="margin-bottom:0.5rem">
          <span><strong>가속 모델 적합도 검정 (Lack-of-Fit LRT):</strong>
          D = ${lof.stat.toFixed(3)} (df=${lof.df}), <strong>${fmtPEq(lof.pValue)}</strong>
          — ${lof.lackOfFitDetected
            ? '직선 가속식과 자유 위치모수 간 유의차 감지 · 비선형/임계 스트레스 의심'
            : '선형 가속 관계식 타당성 충족'}</span>
          ${helpTooltip('귀무가설(H₀): 선택한 가속 수식(Arrhenius/IPL 등)이 수준별 실제 수명 평균을 잘 설명한다.\n판정 기준: p ≥ 0.05면 직선 가속식 타당, p < 0.05면 고스트레스 꺾임/모델 부적합 의심.')}
        </div>` : `
        <div class="info-box" style="margin-bottom:0.5rem"><span><strong>가속 모델 적합도 검정 (Lack-of-Fit):</strong> ${escHtml(lof?.reason || '검정 불가')}</span>${helpTooltip('자유도 = (스트레스 수준 수) - (인자 수 + 1). 1요인 2수준처럼 두 점을 잇는 포화 모델은 자유도가 0이라 직선 여부를 검정할 수 없으며, 최소 3수준 이상 시험을 권장합니다.')}</div>`;

      resEl.innerHTML = `
        <div style="display:flex;justify-content:flex-end;margin-bottom:0.55rem">${renderConfidenceBar('alt-res', localState.altConf)}</div>
        ${gateBarHtml}
        ${renderMetricStrip(stripItems)}
        ${result.distribution === 'weibull' && Number.isFinite(result.beta) ? `<div style="margin:-0.35rem 0 0.65rem">${renderBetaBadge(result.beta)}</div>` : ''}
        ${altRateHtml}
        ${renderInsightCard(insight, 'alt-mle')}
        <div class="seg-tabs">
          <button type="button" class="seg-btn${localState.altPane === 'sig' ? ' active' : ''}" data-pane="sig">1. 가속 검정 · 평행성 확률지${sigSummaryBadge}</button>
          <button type="button" class="seg-btn${localState.altPane === 'plot' ? ' active' : ''}" data-pane="plot">2. ALT 관계 플롯 (외삽)</button>
          <button type="button" class="seg-btn${localState.altPane === 'formula' ? ' active' : ''}" data-pane="formula">3. 수식</button>
        </div>
        <div class="seg-pane${localState.altPane === 'sig' ? ' active' : ''}" data-pane="sig">
          <details class="adv-panel" style="margin:0 0 0.8rem">
            <summary>수명 분포 적합도 비교 (현재: <strong>${escHtml(altDistName)}</strong> · 클릭해 펼치기/변경)</summary>
            <div class="adv-panel-body" style="padding-top:0.55rem">
              <div class="table-wrapper">
                <table class="compact-ci-table" data-export-table="alt-dist-comparison.csv">
                  <thead><tr>
                    <th>분포 (행 클릭으로 변경)</th>
                    <th>AICc ↓ ${helpTooltip('표본 수·파라미터 수를 보정한 적합도 지표(JMP 표준)입니다.\n• 낮을수록 더 적합합니다.\n• 1위와 ΔAICc < 2이면 통계적 우열이 미미하므로 물리적 고장 메커니즘(마모/절연=Weibull, 화학/확산=Lognormal)으로 결정하세요.')}</th>
                    <th>공통 형상 (β/σ)</th>
                    <th>평행성 p ${helpTooltip('각 분포의 스트레스별 형상모수 평행성 LRT p-value입니다. p ≥ 0.05 권장. (Exponential은 β=1 고정)')}</th>
                    <th>사용조건 B10 (${escHtml(altUnitShort)})</th>
                  </tr></thead>
                  <tbody>${cmp.comparison.map(c => {
                    const isSel = c.dist === result.distribution;
                    const dLbl = altDistNames[c.dist] || c.dist;
                    const pTxt = c.parallelismP !== null && Number.isFinite(c.parallelismP)
                      ? (c.parallelismP < 0.0001 ? '< 0.0001' : c.parallelismP.toFixed(4))
                      : (c.dist === 'exponential' ? '고정 (β=1)' : '—');
                    return `<tr class="js-alt-pick-dist${isSel ? ' row-selected' : ''}" data-dist="${escHtml(c.dist)}" style="cursor:pointer">
                      <td class="nowrap-cell"><strong>${escHtml(dLbl)}</strong>${c.best ? ' <span class="badge-star">최적</span>' : ''}${isSel ? ' <span class="badge-sel">선택</span>' : ''}</td>
                      <td class="nowrap-cell">${Number.isFinite(c.aicc) ? c.aicc.toFixed(2) : '—'}</td>
                      <td class="nowrap-cell">${escHtml(c.shapeLabel)}</td>
                      <td class="nowrap-cell">${pTxt}</td>
                      <td class="nowrap-cell">${c.b10 && Number.isFinite(c.b10) ? fmtInt(c.b10) : '—'}</td>
                    </tr>`;
                  }).join('')}</tbody>
                </table>
              </div>
            </div>
          </details>

          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.35rem">
            <h4 class="chart-title" style="margin:0;display:inline-flex;align-items:center;gap:0.3rem">
              스트레스 수준별 확률지 (${shapeSym} 평행성 · 사용조건 외삽)
              ${helpTooltip(`Minitab 확률지와 동일합니다.\n• 실선: 모든 수준에 공통 ${shapeSym}를 적용한 평행 적합선\n• 점선: 각 수준 데이터만 따로 적합한 개별 ${shapeSym}ⱼ 선\n• 판독법: 실선과 점선이 크게 엇갈리거나 직선끼리 교차하면 과가속(메커니즘 변화)을 의심하세요.`)}
            </h4>
            <div style="display:flex;gap:0.75rem;flex-wrap:wrap;font-size:0.75rem">
              <label style="display:inline-flex;align-items:center;gap:0.3rem;cursor:pointer;margin:0;white-space:nowrap">
                <input type="checkbox" id="alt-prob-free"${localState.altShowFreeLines ? ' checked' : ''} style="width:auto;margin:0">개별 ${shapeSym}ⱼ 점선
              </label>
              <label style="display:inline-flex;align-items:center;gap:0.3rem;cursor:pointer;margin:0;white-space:nowrap">
                <input type="checkbox" id="alt-prob-use"${localState.altShowUseLine ? ' checked' : ''} style="width:auto;margin:0">사용조건 외삽선
              </label>
            </div>
          </div>
          <div class="chart-container" style="height:290px;margin-bottom:0.95rem"><canvas id="alt-prob-chart"></canvas></div>

          <h4 id="alt-sig-params" class="chart-title" style="display:inline-flex;align-items:center;gap:0.3rem">
            ① 스트레스 인자별 유의성 검정 (α = ${alphaStr})
            ${helpTooltip(`선택한 신뢰수준(${Number((result.confidence * 100).toFixed(2))}%)의 유의수준 α = ${alphaStr}를 기준으로 각 가속 인자(Ea, n 등)가 수명에 미치는 효과가 우연이 아닌지 판정합니다.`)}
          </h4>
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table class="compact-ci-table" data-export-table="alt-significance.csv">
              <thead><tr>
                <th>인자</th>
                <th>추정치</th>
                <th>SE</th>
                <th>${Number((result.confidence * 100).toFixed(2))}% CI</th>
                <th>Wald χ² ${helpTooltip('모수 추정치를 표준오차로 나눈 제곱값((θ̂/SE)²)입니다. 클수록(자유도 1 기준 약 3.84 초과) 해당 인자 효과가 뚜렷합니다.')}</th>
                <th>LRT p ${helpTooltip('해당 인자를 모형에서 뺐을 때와 넣었을 때의 우도비 검정 p-value입니다. 소표본에서도 Wald보다 정확합니다. 기준: p < α이면 유의.')}</th>
                <th>판정 ${helpTooltip(`p < α(${alphaStr})이면 '유의'(가속 효과 확인), p ≥ α이면 '비유의'(과적합 주의 — 단순 모델과 비교 권장).`)}</th>
              </tr></thead>
              <tbody>${factorSigRows}</tbody>
            </table>
          </div>
          <h4 id="alt-lof-box" class="chart-title">② 형상모수 평행성 검정 &amp; ③ 가속 모델 Lack-of-Fit</h4>
          ${parHtml}
          ${lofHtml}
          ${result.residuals?.points?.length > 0 ? `
          <details class="accordion-details" id="alt-resid-diag" style="margin-top:0.75rem">
            <summary class="accordion-summary">${result.residuals.outlierCount > 0 ? `⚠ 표준화 잔차 진단 (이상치 의심 ${result.residuals.outlierCount}건 확인)` : `✓ 표준화 잔차 진단 (이상치 의심 0건 · 양호, 총 ${result.residuals.points.length}점)`}</summary>
            <div class="accordion-content">
              <p class="muted-text" style="font-size:0.75rem;margin:0 0 0.45rem">예측 수명 대비 각 고장점이 크게 벗어나는지 확인합니다. 삼각형 빨간 점은 이상치 의심 데이터입니다.</p>
              <div class="chart-container" style="height:220px"><canvas id="alt-resid-chart"></canvas></div>
            </div>
          </details>` : ''}
        </div>
        <div class="seg-pane" data-pane="plot">
          <h4 class="chart-title" style="display:inline-flex;align-items:center;gap:0.3rem">
            ALT 관계 플롯 (스트레스 vs ln 수명 외삽)
            ${helpTooltip('각 스트레스 수준별 실측점과 직선 가속식, 사용 조건 외삽 삼각형을 보여줍니다. 고스트레스 점들이 직선에서 크게 벗어나 꺾이면 Lack-of-Fit 경고와 함께 확인하세요.')}
          </h4>
          <div class="chart-container" style="height:290px"><canvas id="alt-plot-chart"></canvas></div>
          ${result.useCondition ? `
          <div class="grid-2" style="margin-top:0.9rem">
            <div>
              <h4 class="chart-title">사용 조건 수명 분위수 (${escHtml(altUnitShort)})</h4>
              <div class="table-wrapper">
                <table class="compact-ci-table">
                  <thead><tr><th>지표</th><th>추정 수명</th><th>${Number((result.confidence * 100).toFixed(2))}% 신뢰구간</th></tr></thead>
                  <tbody>${['B1', 'B5', 'B10', 'B50'].map(k => {
                    const q = result.useCondition.bxLife?.[k];
                    if (!q) return '';
                    return `<tr><td class="nowrap-cell"><strong>${k}</strong></td><td class="nowrap-cell">${fmtInt(q.estimate)}</td><td class="nowrap-cell">${q.lower !== null ? fmtCI(q.lower, q.upper, 0) : '—'}</td></tr>`;
                  }).join('')}</tbody>
                </table>
              </div>
            </div>
            <div>
              <h4 class="chart-title">시험 조건별 가속계수 (AF)</h4>
              <div class="table-wrapper">
                <table class="compact-ci-table">
                  <thead><tr><th>스트레스 수준</th><th>특성수명</th><th>AF (vs 사용조건)</th></tr></thead>
                  <tbody>${(result.useCondition.groupAFs || []).map(g => `<tr>
                    <td class="nowrap-cell">${escHtml(g.rawStresses.join(' / '))}</td>
                    <td class="nowrap-cell">${fmtInt(g.scale)} ${escHtml(altUnitShort)}</td>
                    <td class="nowrap-cell"><strong>${fmtNum(g.af, 2)}×</strong></td>
                  </tr>`).join('')}</tbody>
                </table>
              </div>
            </div>
          </div>
          <details class="accordion-details" id="alt-whatif-acc" style="margin-top:0.85rem">
            <summary class="accordion-summary">간편 What-if 예측기 (임의 스트레스 조건 · 시점별 고장률 즉시 조회)</summary>
            <div class="accordion-content">
              <div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:flex-end">
                ${result.stressSpecs.map((sp, i) => `
                  <label style="font-size:0.78rem;display:flex;flex-direction:column;gap:0.2rem">${escHtml(sp.name)}
                    <input type="number" data-allow-negative="1" class="js-alt-wi-s" data-idx="${i}" value="${sp.useVal}" step="any" style="width:92px;height:32px">
                  </label>`).join('')}
                <label style="font-size:0.78rem;display:flex;flex-direction:column;gap:0.2rem">확인 시점 (${escHtml(altUnitShort)})
                  <input type="number" id="alt-wi-t" value="${b10?.estimate > 0 ? Math.max(1, Math.round(b10.estimate)) : 1000}" min="0.1" step="any" inputmode="decimal" style="width:110px;height:32px">
                </label>
                <button type="button" id="alt-wi-calc" class="btn btn-secondary btn-xs" style="height:32px">계산</button>
              </div>
              <div id="alt-wi-out" class="muted-text" style="font-size:0.82rem;margin-top:0.6rem">조건을 입력하고 계산을 누르면 AF, B10, F(t)를 즉시 보여줍니다.</div>
            </div>
          </details>` : ''}
        </div>
        <div class="seg-pane" data-pane="formula">
          <div class="formula-section">${formulaHtml}</div>
          <p class="muted-text" style="font-size:0.76rem;margin-top:0.65rem">
            참조 적합도 (${escHtml(altDistName)}):
            <strong>AICc</strong> = ${Number.isFinite(result.aicc) ? result.aicc.toFixed(2) : '—'} ·
            <strong>BIC</strong> = ${Number.isFinite(result.bic) ? result.bic.toFixed(2) : '—'} ·
            <strong>-2LL</strong> = ${Number.isFinite(result.minus2ll) ? result.minus2ll.toFixed(2) : '—'}
          </p>
        </div>
        <div style="margin-top:0.85rem;display:flex;justify-content:flex-end;gap:0.5rem;flex-wrap:wrap">
          <button type="button" id="alt-to-rbd" class="btn btn-secondary btn-sm">RBD 블록 추가 →</button>
          <button type="button" id="alt-apply-design" class="btn btn-secondary btn-sm">
            추정 파라미터를 가속 시험 설계에 적용 →
          </button>
        </div>
        ${altAuditHtml}
      `;

      bindConfidenceBar(resEl, 'alt-res', (num) => {
        localState.altConf = num;
        const cIn = body.querySelector('#alt-conf');
        if (cIn) cIn.value = String(num);
        run();
      });
      bindCommonInteractions(resEl);
      initSegmentTabs(resEl, (paneId) => {
        localState.altPane = paneId;
        if (paneId === 'plot') {
          Charts.drawALTPlot('alt-plot-chart', result, unit);
          Charts.resizeAll();
        }
        if (paneId === 'sig') Charts.resizeAll();
        if (paneId === 'formula') renderKaTeX(resEl);
      });
      if (localState.altPane === 'plot') {
        const plotBtn = resEl.querySelector('.seg-btn[data-pane="plot"]');
        if (plotBtn) plotBtn.click();
      } else if (localState.altPane === 'formula') {
        const fBtn = resEl.querySelector('.seg-btn[data-pane="formula"]');
        if (fBtn) fBtn.click();
      }
      const redrawAltProb = () => Charts.drawALTProbPlot('alt-prob-chart', result, unit, {
        showFreeLines: localState.altShowFreeLines,
        showUseLine: localState.altShowUseLine,
      });
      redrawAltProb();
      resEl.querySelector('#alt-prob-free')?.addEventListener('change', (ev) => {
        localState.altShowFreeLines = Boolean(ev.target.checked);
        redrawAltProb();
      });
      resEl.querySelector('#alt-prob-use')?.addEventListener('change', (ev) => {
        localState.altShowUseLine = Boolean(ev.target.checked);
        redrawAltProb();
      });
      resEl.querySelector('#alt-resid-diag')?.addEventListener('toggle', (ev) => {
        if (!ev.target.open || !result.residuals?.points?.length) return;
        const pts = result.residuals.points.map(pt => ({
          x: Math.log(Math.max(1e-12, pt.predictedScale)),
          y: pt.stdResid,
          label: `${pt.label} (t=${fmtNum(pt.time, 1)})`,
          isOutlier: pt.isOutlier,
        }));
        const rb = result.residuals.bounds || { lower: -3, upper: 3 };
        Charts.drawResidualPlot('alt-resid-chart', pts, {
          xLabel: `예측 위치모수 (${result.distribution === 'lognormal' ? 'μ' : 'ln η'})`,
          yLabel: '표준화 잔차',
          bound: 3,
          lowerBound: rb.lower,
          upperBound: rb.upper,
        });
      });
      const calcAltWhatIf = () => {
        const out = resEl.querySelector('#alt-wi-out');
        if (!out) return;
        try {
          const sVals = Array.from(resEl.querySelectorAll('.js-alt-wi-s')).map(el => parseFloat(el.value));
          const tVal = parseFloat(resEl.querySelector('#alt-wi-t')?.value);
          const pred = predictALTCondition(result, sVals, tVal);
          if (!pred) { out.textContent = '유효한 스트레스 값을 입력해 주세요.'; return; }
          const fTxt = pred.fAtT !== null ? ` · F(${fmtInt(pred.evalTime)}${altUnitShort}) = <strong>${(pred.fAtT * 100).toFixed(2)}%</strong> (R=${(pred.rAtT * 100).toFixed(2)}%)` : '';
          out.innerHTML = `AF(vs 사용조건): <strong>${pred.afVsUse !== null ? `${fmtNum(pred.afVsUse, 2)}×` : '—'}</strong> · B10: <strong>${fmtInt(pred.b10)} ${escHtml(altUnitShort)}</strong> · B50: <strong>${fmtInt(pred.b50)} ${escHtml(altUnitShort)}</strong>${fTxt}`;
        } catch (err) {
          out.innerHTML = `<span style="color:var(--danger)">⚠ ${escHtml(err.message)}</span>`;
        }
      };
      resEl.querySelector('#alt-wi-calc')?.addEventListener('click', calcAltWhatIf);
      resEl.querySelectorAll('.js-alt-wi-s, #alt-wi-t').forEach(el => {
        el.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') { ev.preventDefault(); calcAltWhatIf(); }
        });
      });
      resEl.querySelector('#alt-whatif-acc')?.addEventListener('toggle', (ev) => {
        if (ev.target.open) calcAltWhatIf();
      });
      resEl.querySelectorAll('#alt-gate-bar .alt-gate-item').forEach(card => {
        card.addEventListener('click', (ev) => {
          if (ev.target.closest('.tooltip-container')) return;
          const tabBtn = resEl.querySelector(`.seg-btn[data-pane="${card.dataset.gotoPane}"]`);
          if (tabBtn) tabBtn.click();
          const targetSel = card.dataset.gotoTarget || '#alt-prob-chart';
          resEl.querySelector(targetSel)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      });
      resEl.querySelectorAll('.js-alt-pick-dist').forEach(tr => {
        tr.addEventListener('click', () => {
          const picked = tr.dataset.dist;
          if (!picked || picked === result.distribution) return;
          localState.altDist = picked;
          const selEl = body.querySelector('#alt-dist');
          if (selEl) selEl.value = picked;
          run();
        });
      });

      resEl.querySelector('#alt-to-rbd')?.addEventListener('click', () => {
        if (!result.useCondition) {
          showToast('사용 조건(S_use) 값이 유효하지 않아 RBD 블록을 추가할 수 없습니다.');
          return;
        }
        const block = {
          name: `ALT (${modelTitle})`,
          distribution: result.distribution,
        };
        if (result.distribution === 'weibull') {
          if (!Number.isFinite(result.useCondition.etaOrMedian) || result.useCondition.etaOrMedian <= 0) {
            showToast('추정된 사용 조건 η 값이 유효하지 않아 RBD에 추가할 수 없습니다.');
            return;
          }
          block.eta = result.useCondition.etaOrMedian;
          block.beta = result.beta;
        } else if (result.distribution === 'exponential') {
          if (!Number.isFinite(result.useCondition.etaOrMedian) || result.useCondition.etaOrMedian <= 0) {
            showToast('추정된 사용 조건 MTTF 값이 유효하지 않아 RBD에 추가할 수 없습니다.');
            return;
          }
          block.mttf = result.useCondition.etaOrMedian;
        } else {
          if (!Number.isFinite(result.useCondition.locationLog)) {
            showToast('추정된 사용 조건 μ 값이 유효하지 않아 RBD에 추가할 수 없습니다.');
            return;
          }
          block.mu = result.useCondition.locationLog;
          block.sigma = result.sigma;
        }
        ctx.navigateTo('system', 'rbd', { addBlock: block });
      });
      resEl.querySelector('#alt-apply-design').addEventListener('click', () => {
        localState.useMissionProfile = false;
        localState.handoffSource = 'ALT 동시 MLE 분석에서 연계됨';
        localState.bxPercent = 10;
        const thermalAll = result.stressParameters.filter(s => s.type === 'reciprocal_k');
        const powerAll = result.stressParameters.filter(s => s.type === 'log');
        const thermal = thermalAll[0] || null;
        const power = powerAll[0] || null;
        const skipped = [];
        for (const sp of result.stressParameters) {
          if (sp.type === 'linear' || sp.type === 'reciprocal') {
            skipped.push(`${sp.name}(${sp.type} 미지원)`);
          } else if (!Number.isFinite(sp.value) || sp.value <= 0) {
            skipped.push(`${sp.name}(비양수 추정치)`);
          }
        }
        if (thermalAll.length > 1) skipped.push('2번째 온도 요인');
        if (powerAll.length > 1) skipped.push(thermalAll.length > 0 ? '3번째 요인' : '2번째 비열 요인');
        if (result.distribution === 'lognormal') {
          skipped.push('Lognormal 분포(기존 β 유지)');
        }
        const validThermal = thermal && Number.isFinite(thermal.value) && thermal.value > 0 ? thermal : null;
        const validPower = power && Number.isFinite(power.value) && power.value > 0 ? power : null;
        if (validThermal) {
          localState.ea = parseFloat(validThermal.value.toFixed(4));
          const tIdx = result.stressParameters.indexOf(validThermal);
          const uT = Number(localState.altStresses[tIdx]?.useVal);
          if (Number.isFinite(uT)) localState.tUse = uT;
        }
        if (validPower) {
          const isRH = /습도|rh|humid/i.test(validPower.name);
          const pv = parseFloat(validPower.value.toFixed(4));
          if (validThermal && isRH) localState.nPeck = pv;
          else localState.nPower = pv;
          const pIdx = result.stressParameters.indexOf(validPower);
          const uP = Number(localState.altStresses[pIdx]?.useVal);
          if (Number.isFinite(uP)) {
            if (isRH) localState.rhUse = uP;
            else localState.vUse = uP;
          }
        }
        if (result.beta) localState.beta = parseFloat(result.beta.toFixed(2));
        if (b10 && Number.isFinite(b10.estimate) && b10.estimate > 0) {
          localState.targetLife = formatHandoffLife(b10.estimate);
        }
        if (validThermal && validPower) {
          const isRH = /습도|rh|humid/i.test(validPower.name);
          localState.model = isRH ? 'peck' : 'arrhenius_power';
        } else if (validPower) {
          localState.model = 'inverse_power';
        } else if (validThermal) {
          localState.model = 'arrhenius';
        }
        const adjusted = ensureValidStressBounds();
        const notes = [];
        if (adjusted.length > 0) notes.push(`시험 조건 보정: ${adjusted.join(', ')}`);
        if (skipped.length > 0) notes.push(`참고: ${skipped.join(', ')} 제외`);
        localState.handoffWarning = skipped.length > 0
          ? `ALT MLE(${modelTitle})에서 설계 탭(${localState.model})으로 이동하면서 다음 항목이 반영되지 않았습니다: ${skipped.join(', ')}. 필요 시 보정 후 해석하세요.`
          : null;
        showToast(notes.length > 0
          ? `추정 파라미터 적용 (B10 기준 · ${notes.join(' / ')})`
          : '추정 파라미터와 사용 조건을 가속 시험 설계(B10 기준)에 적용했습니다.');
        localState.subTab = 'design';
        if (ctx.syncSubTab) ctx.syncSubTab('acceleration', localState.subTab);
        renderShell(body.parentElement, ctx);
      });
      altStaleGuard?.clearStale();
    } catch (e) {
      localState.altResult = null;
      Charts.destroyAll();
      const resetAltSample = () => {
        localState.altStresses = ALT_PRESETS[localState.altPreset].stresses.map(s => ({ ...s }));
        localState.altRows = cloneAltPresetRows(localState.altPreset);
        renderALTAnalysis(body, ctx);
      };
      const resEl = body.querySelector('#alt-result');
      if (resEl) {
        resEl.innerHTML = `
          <div class="ana-empty-guide">
            <div class="ana-empty-badge" style="color:var(--danger);border-color:rgba(239,68,68,0.35);background:var(--danger-bg)">입력 오류</div>
            <h3 class="section-title" style="margin:0.5rem 0 0.35rem">ALT 분석을 완료할 수 없습니다</h3>
            <p class="muted-text" style="margin:0 0 0.85rem;font-size:0.86rem">${escHtml(e.message)} 좌측 데이터를 수정하거나 기본 샘플로 초기화해 주세요.</p>
            <button type="button" id="alt-err-reset" class="btn btn-secondary btn-sm">기본 샘플로 초기화</button>
          </div>`;
        resEl.querySelector('#alt-err-reset')?.addEventListener('click', resetAltSample);
      }
      renderInlineError(errEl, e.message, {
        resetLabel: '기본 샘플로 초기화',
        onReset: resetAltSample,
      });
    }
  };

  body.querySelector('#alt-csv-tpl').addEventListener('click', () => {
    const isInt = localState.altDataMode === 'interval';
    const dataCols = isInt
      ? [...localState.altStresses.map(s => s.name), 'Start', 'End', '수량']
      : [...localState.altStresses.map(s => s.name), '시간', 'F/C', '수량'];
    const rawRows = _altHot
      ? _altHot.getData().filter(r => r[0] !== null && r[0] !== '')
      : cloneAltPresetRows(localState.altPreset);
    const rows = rawRows.map(r => r.slice(0, dataCols.length));
    downloadCSV(isInt ? 'rea-alt-interval-template.csv' : 'rea-alt-template.csv', dataCols, rows);
    showToast('ALT CSV 샘플 양식을 다운로드했습니다.');
  });

  body.querySelector('#alt-dist').addEventListener('change', (e) => {
    localState.altDist = e.target.value;
    run();
  });
  body.querySelector('#alt-conf').addEventListener('change', (e) => {
    const rawVal = parseFloat(e.target.value);
    const val = Number.isFinite(rawVal) ? Math.min(99.9, Math.max(50, rawVal)) : 95;
    if (Number.isFinite(rawVal) && rawVal !== val) {
      showToast(`신뢰수준은 50% ~ 99.9% 범위로 보정되었습니다 (${val}%).`);
    }
    localState.altConf = val;
    e.target.value = String(val);
    run();
  });
  body.querySelector('#alt-datamode').addEventListener('change', (e) => {
    const prevKey = `${localState.altPreset}__${localState.altDataMode}`;
    if (_altHot) localState.altRowsByMode[prevKey] = _altHot.getData().map(r => r.slice());
    localState.altDataMode = e.target.value;
    if (localState.altPreset === 'gll' && localState.altStresses.length !== ALT_PRESETS.gll.stresses.length) {
      localState.altStresses = ALT_PRESETS.gll.stresses.map(s => ({ ...s }));
    }
    const nextKey = `${localState.altPreset}__${localState.altDataMode}`;
    const expectedCols = localState.altStresses.length + 4;
    const cached = localState.altRowsByMode[nextKey];
    const canUseCached = Array.isArray(cached) && cached.length > 0 && Array.isArray(cached[0]) && cached[0].length === expectedCols;
    localState.altRows = canUseCached
      ? cached.map(r => r.slice())
      : getAltSampleRows(localState.altPreset, localState.altDataMode);
    renderALTAnalysis(body, ctx);
  });
  body.querySelector('#alt-paste-top')?.addEventListener('click', () => body.querySelector('#alt-paste')?.click());
  body.querySelector('#alt-clear-sheet')?.addEventListener('click', () => {
    Charts.destroyAll();
    altStaleGuard?.clearStale();
    const colsCount = localState.altStresses.length + 4;
    localState.altRows = Array.from({ length: 5 }, () => {
      const row = Array(colsCount).fill('');
      row[colsCount - 1] = false;
      return row;
    });
    localState.altResult = null;
    localState.altComparison = null;
    initGrid(localState.altRows);
    notifyDraftDirty();
    clearInlineError(body.querySelector('#alt-err'));
    const resEl = body.querySelector('#alt-result');
    if (resEl) resEl.innerHTML = `<div class="ana-empty-guide"><h3 class="section-title" style="margin:0 0 0.35rem">데이터가 비워졌습니다</h3><p class="muted-text" style="margin:0;font-size:0.86rem">엑셀 데이터를 붙여넣거나 좌측 시트에 직접 입력한 뒤 분석을 실행하세요.</p></div>`;
    showToast('ALT 시트를 비웠습니다.');
  });
  body.querySelector('#alt-load-iv-sample').addEventListener('click', () => {
    localState.altDataMode = 'interval';
    localState.altRows = getAltSampleRows(localState.altPreset, 'interval');
    renderALTAnalysis(body, ctx);
    showToast(`${ALT_PRESETS[localState.altPreset]?.label || localState.altPreset} 구간 관측중단 샘플을 불러왔습니다.`);
  });
  body.querySelectorAll('.js-sp-name').forEach(el => {
    el.addEventListener('change', () => {
      const idx = Number(el.dataset.idx);
      if (!localState.altStresses[idx]) return;
      localState.altStresses[idx].name = el.value.trim() || `S${idx + 1}`;
      if (_altHot) {
        const isInt = localState.altDataMode === 'interval';
        const altUShort = unit === '시간' ? 'h' : unit;
        const colHeaders = isInt
          ? [...localState.altStresses.map(s => s.name), `Start (${altUShort})`, '종료 (*=중단)', '수량', '제외']
          : [...localState.altStresses.map(s => s.name), `시간 (${altUShort})`, 'F/C', '수량', '제외'];
        _altHot.updateSettings({ colHeaders });
      }
    });
  });
  body.querySelectorAll('.js-sp-use').forEach(el => {
    el.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); run(); }
    });
  });
  body.querySelector('#alt-preset').addEventListener('change', (e) => {
    localState.altPreset = e.target.value;
    localState.altDataMode = 'standard';
    localState.altStresses = ALT_PRESETS[localState.altPreset].stresses.map(s => ({ ...s }));
    localState.altRows = cloneAltPresetRows(localState.altPreset);
    renderALTAnalysis(body, ctx);
  });
  body.querySelector('#alt-add-stress')?.addEventListener('click', () => {
    syncSpecs();
    const oldP = localState.altStresses.length;
    const curRows = _altHot ? _altHot.getData() : (localState.altRows || []);
    localState.altRows = curRows.map(r => {
      const next = r.slice();
      next.splice(oldP, 0, next[0] !== null && next[0] !== '' ? 1 : '');
      const needLen = oldP + 5;
      while (next.length < needLen) next.push(next.length === needLen - 1 ? false : '');
      return next;
    });
    localState.altStresses.push({ name: `스트레스${oldP + 1}`, type: 'log', useVal: 1 });
    renderALTAnalysis(body, ctx);
  });
  body.querySelector('#alt-del-stress')?.addEventListener('click', () => {
    if (localState.altStresses.length <= 1) return;
    syncSpecs();
    const oldP = localState.altStresses.length;
    const curRows = _altHot ? _altHot.getData() : (localState.altRows || []);
    localState.altRows = curRows.map(r => {
      const next = r.slice();
      next.splice(oldP - 1, 1);
      const needLen = oldP + 3;
      while (next.length < needLen) next.push(next.length === needLen - 1 ? false : '');
      return next;
    });
    localState.altStresses.pop();
    renderALTAnalysis(body, ctx);
  });
  body.querySelector('#alt-add-row').addEventListener('click', () => {
    if (!_altHot) return;
    const cols = _altHot.countCols();
    const lastIdx = Math.max(0, _altHot.countRows() - 1);
    _altHot.alter('insert_row_below', lastIdx, 1);
    _altHot.setDataAtCell(_altHot.countRows() - 1, cols - 1, false, 'loadData');
    localState.altRows = _altHot.getData().map(r => r.slice());
    notifyDraftDirty();
  });
  body.querySelector('#alt-del-row').addEventListener('click', () => {
    if (!_altHot || _altHot.countRows() <= 1) return;
    _altHot.alter('remove_row', _altHot.countRows() - 1, 1);
    localState.altRows = _altHot.getData().map(r => r.slice());
    notifyDraftDirty();
  });
  body.querySelector('#alt-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || typeof window.XLSX === 'undefined' || !_altHot) {
      e.target.value = '';
      return;
    }
    const wb = window.XLSX.read(await file.arrayBuffer());
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const dataOnly = rows.filter(r => r.length >= 2 && Number.isFinite(parseNumericCell(r[0])));
    if (dataOnly.length > 0) {
      const loadedCount = dataOnly.length;
      const targetLen = localState.altStresses.length + 4;
      const copy = dataOnly.map(r => {
        const next = r.slice();
        while (next.length < targetLen) next.push(next.length === targetLen - 1 ? false : '');
        return next;
      });
      localState.altRows = copy.map(r => r.slice());
      initGrid(copy);
      showToast(`${file.name}에서 ${loadedCount}개 행을 불러와 분석했습니다.`);
      run();
    }
    e.target.value = '';
  });
  body.querySelector('#alt-load-sample').addEventListener('click', () => {
    localState.altStresses = (ALT_PRESETS[localState.altPreset] || ALT_PRESETS.arrhenius).stresses.map(s => ({ ...s }));
    localState.altRows = getAltSampleRows(localState.altPreset, localState.altDataMode);
    renderALTAnalysis(body, ctx);
    showToast(`${localState.altDataMode === 'interval' ? '구간 관측중단' : '일반 F/C'} 샘플을 복원했습니다.`);
  });
  body.querySelector('#alt-paste').addEventListener('click', () => {
    openPasteModal({
      title: 'ALT 가속 수명 데이터 붙여넣기',
      placeholder: localState.altDataMode === 'interval' ? '85\t0\t1000\t1\n105\t300\t500\t3\n125\t200\t*\t2' : '85\t820\tF\t1\n105\t290\tF\t1\n125\t95\tC\t2',
      onApply: (text) => {
        const parsed = parseTabularText(text);
        if (parsed.rows.length > 0 && _altHot) {
          const loadedCount = parsed.rows.length;
          const targetLen = localState.altStresses.length + 4;
          const copy = parsed.rows.map(r => {
            const next = r.slice();
            while (next.length < targetLen) next.push(next.length === targetLen - 1 ? false : '');
            return next;
          });
          localState.altRows = copy.map(r => r.slice());
          initGrid(copy);
          showToast(`${loadedCount}개 행을 불러와 분석했습니다.`);
          run();
        }
      },
    });
  });
  body.querySelector('#alt-run').addEventListener('click', () => { run(); altStaleGuard?.clearStale(); scrollToResultOnMobile(body.querySelector('#alt-result')); });
  altStaleGuard = bindStaleResultGuard(body, '#alt-run', '#alt-result', { onRun: () => { run(); altStaleGuard?.clearStale(); } });
  bindCommonInteractions(body);
  run();
  altStaleGuard?.clearStale();
}
