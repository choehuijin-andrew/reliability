/**
 * analysis-view.js — 신뢰성 수명 데이터 분석 탭
 * JMP 기준 95% 기본 CI, Wald vs Likelihood(Profile LR), Weibull 이중 모수화,
 * 다중 그룹 A/B 비교 + Contour 겹침 유의차 판정, 확률지 % 눈금
 */

import {
  analyze,
  buildFourInOneProbPlots,
  customCalculate,
  compareGroups,
  computeInfluenceB10,
  analyzeCompetingRisks,
  evaluateCompetingSystem,
  evaluateCompetingSystemAt,
  solveCompetingSystemBx,
  computeCompetingConditional,
  analyzeWeibayes,
  computeConditionalReliability,
  predictSurvivingFailures,
  optimizeBurnIn,
} from '../../engines/life-analysis.js';
import { parseTabularText, parseNumericCell, normalizeEventCode, convertDateRowsToLife } from '../../core/parser.js?v=404';
import { explainLifeAnalysis, explainGroupComparison, explainCompetingRisks, explainBurnIn } from '../../insights/explainer.js?v=405';
import {
  escHtml,
  fmtNum,
  fmtPct,
  fmtCI,
  labelWithHelp,
  termHelp,
  renderBetaBadge,
  downloadCSV,
  renderMetricStrip,
  renderInsightCard,
  renderAuditMeta,
  computeReliabilityRates,
  formatLifeTranslation,
  formatFITTranslation,
  bindExpandGridToggle,
  renderConfidenceBar,
  bindConfidenceBar,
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
let _hotBufferKey = null;

const DIST_LABELS = {
  weibull: 'Weibull 2P',
  weibull3p: 'Weibull 3P (최소수명 γ)',
  lognormal: 'Lognormal 2P',
  normal: 'Normal 2P',
  exponential: 'Exponential 1P',
  weibull_mixture: 'Weibull Mixture (이중고장)',
};

const DIST_LABELS_SHORT = {
  weibull: 'Weibull 2P',
  weibull3p: 'Weibull 3P',
  lognormal: 'Lognormal 2P',
  normal: 'Normal 2P',
  exponential: 'Exponential 1P',
  weibull_mixture: 'Weibull Mixture',
};

const DIST_LABELS_SUB = {
  weibull3p: '최소수명 γ 포함',
  weibull_mixture: '이중고장 혼합',
};

function clampConfidence(val) {
  const num = parseFloat(val);
  if (!Number.isFinite(num)) return 95;
  return Math.min(99.9, Math.max(50, num));
}

function fmtBoundCell(lo, hi, dec, ciSided, unitSuffix = '') {
  if (ciSided === 'one_lower') {
    return Number.isFinite(lo) ? `≥ ${fmtNum(lo, dec)}${unitSuffix}` : '—';
  }
  return `${fmtCI(lo, hi, dec)}${unitSuffix ? ` ${unitSuffix}` : ''}`;
}

function fmtUpperBoundCell(lo, hi, dec, ciSided, unitSuffix = '') {
  if (ciSided === 'one_lower') {
    return Number.isFinite(hi) ? `≤ ${fmtNum(hi, dec)}${unitSuffix}` : '—';
  }
  return `${fmtCI(lo, hi, dec)}${unitSuffix ? ` ${unitSuffix}` : ''}`;
}

const INPUT_TYPES = {
  standard: {
    label: '일반 수명 (F/C)',
    dataMode: 'standard',
    useGroups: false,
    colHint: '시간 · 이벤트(F=고장 / C=중단) · 개수',
    defaultSample: 'electronic',
    colCount: 4,
  },
  interval: {
    label: '구간 관측중단',
    dataMode: 'interval',
    useGroups: false,
    colHint: '시작 · 종료(*=우측중단, Start=0 좌측중단) · 개수',
    defaultSample: 'interval',
    colCount: 4,
  },
  group: {
    label: '다중 그룹 비교',
    dataMode: 'standard',
    useGroups: true,
    colHint: '시간 · 이벤트(F=고장 / C=중단) · 개수 · 그룹명(2~N개)',
    defaultSample: 'ab_compare',
    colCount: 5,
  },
  competing: {
    label: '경쟁 위험 (고장모드)',
    dataMode: 'competing',
    useGroups: false,
    colHint: '시간 · 이벤트(F=고장 / C=중단) · 개수 · 고장모드명',
    defaultSample: 'competing',
    colCount: 5,
  },
};

const SAMPLES = {
  electronic: {
    label: '전자부품 (우측 중단 포함)',
    inputType: 'standard',
    mode: 'standard',
    useGroups: false,
    rows: [
      [100, 'F', 1], [150, 'F', 1], [220, 'F', 1], [310, 'F', 1],
      [400, 'F', 1], [520, 'F', 1], [680, 'F', 1], [850, 'F', 1],
      [900, 'C', 4],
    ],
  },
  bearing: {
    label: '베어링 마모 수명 (완전 표본)',
    inputType: 'standard',
    mode: 'standard',
    useGroups: false,
    rows: [
      [120, 'F', 1], [185, 'F', 1], [240, 'F', 1], [310, 'F', 1],
      [385, 'F', 1], [460, 'F', 1], [540, 'F', 1], [650, 'F', 1],
      [790, 'F', 1], [950, 'F', 1], [1180, 'F', 1], [1450, 'F', 1],
    ],
  },
  bearing3p: {
    label: '최소보증수명 포함 (Weibull 3P, γ≈200)',
    inputType: 'standard',
    mode: 'standard',
    useGroups: false,
    rows: [
      [255, 'F', 1], [295, 'F', 1], [340, 'F', 1], [385, 'F', 1],
      [430, 'F', 1], [475, 'F', 1], [520, 'F', 1], [565, 'F', 1],
      [620, 'F', 1], [690, 'F', 1], [780, 'F', 1], [890, 'F', 1],
    ],
  },
  zerofail: {
    label: '무고장 시험 (0F · Weibayes 체험)',
    inputType: 'standard',
    mode: 'standard',
    useGroups: false,
    rows: [
      [1000, 'C', 20],
    ],
  },
  interval: {
    label: '정기 점검 (구간 관측중단)',
    inputType: 'interval',
    mode: 'interval',
    useGroups: false,
    rows: [
      [0, 100, 3], [100, 200, 7], [200, 400, 12], [400, 700, 9], [700, '*', 19],
    ],
  },
  mixture: {
    label: '이중 고장 모드 (초기 + 마모)',
    inputType: 'standard',
    mode: 'standard',
    useGroups: false,
    rows: [
      [12, 'F', 2], [28, 'F', 3], [45, 'F', 4], [75, 'F', 3], [110, 'F', 2],
      [480, 'F', 2], [560, 'F', 4], [640, 'F', 6], [710, 'F', 5], [780, 'F', 4], [850, 'F', 3], [940, 'F', 2],
    ],
  },
  infant: {
    label: '초기 결함형 (Weibull β < 1 · 번인 대상)',
    inputType: 'standard',
    mode: 'standard',
    useGroups: false,
    rows: [
      [5, 'F', 1], [15, 'F', 1], [35, 'F', 1], [70, 'F', 1], [130, 'F', 1],
      [220, 'F', 1], [360, 'F', 1], [580, 'F', 1], [900, 'F', 1], [1350, 'F', 1],
      [2000, 'C', 20],
    ],
  },
  ab_compare: {
    label: 'A/B 설계 비교 (기존 vs 개선)',
    inputType: 'group',
    mode: 'standard',
    useGroups: true,
    rows: [
      [110, 'F', 1, '기존(A)'], [160, 'F', 1, '기존(A)'], [210, 'F', 1, '기존(A)'], [260, 'F', 1, '기존(A)'],
      [310, 'F', 1, '기존(A)'], [360, 'F', 1, '기존(A)'], [420, 'F', 1, '기존(A)'], [480, 'C', 2, '기존(A)'],
      [420, 'F', 1, '개선(B)'], [520, 'F', 1, '개선(B)'], [610, 'F', 1, '개선(B)'], [700, 'F', 1, '개선(B)'],
      [790, 'F', 1, '개선(B)'], [880, 'F', 1, '개선(B)'], [980, 'F', 1, '개선(B)'], [1100, 'C', 2, '개선(B)'],
    ],
  },
  multi_group: {
    label: '3개 공급사 비교 (A / B / C)',
    inputType: 'group',
    mode: 'standard',
    useGroups: true,
    rows: [
      [140, 'F', 1, '공급사A'], [190, 'F', 1, '공급사A'], [240, 'F', 1, '공급사A'], [290, 'F', 1, '공급사A'],
      [330, 'F', 1, '공급사A'], [380, 'F', 1, '공급사A'], [430, 'F', 1, '공급사A'], [470, 'C', 2, '공급사A'],
      [420, 'F', 1, '공급사B'], [510, 'F', 1, '공급사B'], [600, 'F', 1, '공급사B'], [690, 'F', 1, '공급사B'],
      [780, 'F', 1, '공급사B'], [870, 'F', 1, '공급사B'], [960, 'F', 1, '공급사B'], [1080, 'C', 2, '공급사B'],
      [900, 'F', 1, '공급사C'], [1050, 'F', 1, '공급사C'], [1200, 'F', 1, '공급사C'], [1360, 'F', 1, '공급사C'],
      [1520, 'F', 1, '공급사C'], [1690, 'F', 1, '공급사C'], [1880, 'F', 1, '공급사C'], [2050, 'C', 2, '공급사C'],
    ],
  },
  competing: {
    label: '경쟁 위험 (3종 고장모드)',
    inputType: 'competing',
    mode: 'competing',
    useGroups: false,
    rows: [
      [180, 'F', 1, '솔더크랙', false], [240, 'F', 1, '솔더크랙', false], [310, 'F', 1, '솔더크랙', false],
      [390, 'F', 1, '솔더크랙', false], [470, 'F', 1, '솔더크랙', false], [560, 'F', 1, '솔더크랙', false],
      [320, 'F', 1, 'MLCC크랙', false], [480, 'F', 1, 'MLCC크랙', false], [640, 'F', 1, 'MLCC크랙', false],
      [790, 'F', 1, 'MLCC크랙', false],
      [510, 'F', 1, 'IC소손', false], [710, 'F', 1, 'IC소손', false], [880, 'F', 1, 'IC소손', false],
      [950, 'C', 5, '', false],
    ],
  },
  group_interval: {
    label: '정기 점검 A/B 비교 (구간 중단)',
    inputType: 'group',
    mode: 'interval',
    useGroups: true,
    rows: [
      [0, 100, 3, '기존(A)', false], [100, 200, 5, '기존(A)', false],
      [200, 400, 6, '기존(A)', false], [400, '*', 6, '기존(A)', false],
      [0, 200, 1, '개선(B)', false], [200, 400, 3, '개선(B)', false],
      [400, 700, 5, '개선(B)', false], [700, '*', 11, '개선(B)', false],
    ],
  },
};

function getBufferKey(inputType, groupFormat = localState.groupFormat) {
  return inputType === 'group' && groupFormat === 'interval' ? 'group_interval' : inputType;
}

function createEmptyRows(inputType, count = 8) {
  const cols = inputType === 'group_interval' ? 5 : (INPUT_TYPES[inputType]?.colCount ?? 4);
  return Array.from({ length: count }, () => {
    const row = Array(cols).fill('');
    row[cols - 1] = false;
    return row;
  });
}

function getSamplesForType(inputType, groupFormat = localState.groupFormat) {
  return Object.entries(SAMPLES).filter(([, s]) => {
    if (s.inputType !== inputType) return false;
    if (inputType === 'group') {
      return (groupFormat === 'interval') ? s.mode === 'interval' : s.mode !== 'interval';
    }
    return true;
  });
}

function hasValidRows(rows, dataMode, useGroups) {
  if (!Array.isArray(rows) || rows.length === 0) return false;
  return toObservationRows(rows, dataMode, useGroups).single.length > 0;
}

const localState = {
  subTab: 'input',
  inputType: 'standard',
  groupFormat: 'standard',
  dataMode: 'standard',
  sampleKey: 'electronic',
  useGroups: false,
  activeGroupIdx: 0,
  activeModeIdx: 0,
  confidence: 95,
  ciMethod: 'wald',
  ciSided: 'two',
  estimationMethod: 'mle',
  selectedDist: 'auto',
  targetB10: '',
  weibayesBeta: 1.5,
  showProbCI: true,
  probViewMode: 'single',
  showKM: true,
  selectedGroupNames: null,
  perGroupDistMode: false,
  perGroupDists: {},
  refGroupName: null,
  showMultiCI: null,
  calcBxRows: [1, 5, 10, 50],
  calcTimeRows: null,
  calcTimeMetric: 'F',
  condT0: null,
  condDeltaT: null,
  condNSurv: 20,
  lastInvalidDroppedCount: 0,
  invalidCellCoords: new Set(),
  handoffNote: null,
  burnInWarranty: null,
  burnInAF: 1,
  burnInFixedCost: 0,
  burnInCostPerHr: 50,
  burnInScrapCost: 50000,
  burnInWarrantyCost: 500000,
  burnInTargetPpm: '',
  burnInMaxTime: '',
  burnInPane: 'tradeoff',
  isDirty: false,
  rowsByType: {
    standard: createEmptyRows('standard'),
    interval: createEmptyRows('interval'),
    group: createEmptyRows('group'),
    group_interval: createEmptyRows('group_interval'),
    competing: createEmptyRows('competing'),
  },
  rawRows: createEmptyRows('standard'),
  lastFittedRows: null,
  result: null,
  weibayesResult: null,
  groupResult: null,
  competingResult: null,
  activeModes: null,
  crViewScope: 'system',
};

function resetGroupViewState() {
  localState.activeGroupIdx = 0;
  localState.selectedGroupNames = null;
  localState.perGroupDistMode = false;
  localState.perGroupDists = {};
  localState.refGroupName = null;
  localState.showMultiCI = null;
}

function resetCalcTimeState() {
  localState.calcTimeRows = null;
  localState.condT0 = null;
  localState.condDeltaT = null;
  localState.burnInWarranty = null;
}

function syncInputType(typeKey, groupFmt = localState.groupFormat) {
  const safeKey = INPUT_TYPES[typeKey] ? typeKey : 'standard';
  const meta = INPUT_TYPES[safeKey];
  localState.inputType = safeKey;
  if (safeKey === 'group') {
    localState.groupFormat = groupFmt === 'interval' ? 'interval' : 'standard';
    localState.dataMode = localState.groupFormat;
    localState.useGroups = true;
    localState.sampleKey = localState.groupFormat === 'interval' ? 'group_interval' : 'ab_compare';
  } else {
    localState.dataMode = meta.dataMode;
    localState.useGroups = meta.useGroups;
    localState.sampleKey = meta.defaultSample;
  }
  const bKey = getBufferKey(safeKey, localState.groupFormat);
  if (!Array.isArray(localState.rowsByType[bKey]) || localState.rowsByType[bKey].length === 0) {
    localState.rowsByType[bKey] = createEmptyRows(bKey);
  }
  localState.rawRows = localState.rowsByType[bKey];
  localState.selectedDist = 'auto';
  localState.activeModeIdx = 0;
  resetGroupViewState();
  resetCalcTimeState();
  localState.isDirty = false;
  localState.invalidCellCoords = new Set();
  localState.lastFittedRows = null;
  localState.result = null;
  localState.weibayesResult = null;
  localState.groupResult = null;
  localState.competingResult = null;
  localState.activeModes = null;
}

function recomputeFromState() {
  localState.confidence = clampConfidence(localState.confidence);
  localState.weibayesResult = null;
  const usedLastFitted = Array.isArray(localState.lastFittedRows) && localState.lastFittedRows.length > 0;
  const sourceRows = usedLastFitted
    ? localState.lastFittedRows
    : localState.rawRows;
  if (localState.dataMode === 'competing') {
    const prevActive = new Set(localState.activeModes || []);
    const { single } = toObservationRows(sourceRows, 'competing', false);
    localState.competingResult = analyzeCompetingRisks(single, {
      distribution: localState.selectedDist === 'auto' ? 'weibull' : localState.selectedDist,
      confidence: localState.confidence / 100,
      ciMethod: localState.ciMethod,
      ciSided: localState.ciSided,
    });
    const validDefaults = localState.competingResult.activeDefault;
    const kept = validDefaults.filter(m => prevActive.has(m));
    localState.activeModes = kept.length > 0 ? kept : validDefaults.slice();
    localState.groupResult = null;
    localState.result = localState.competingResult.modes.find(m => m.estimable)?.result || null;
    if (!usedLastFitted) localState.isDirty = false;
    return;
  }
  localState.competingResult = null;
  const { single, groups, invalidDroppedCount } = toObservationRows(sourceRows, localState.dataMode, localState.useGroups);
  localState.lastInvalidDroppedCount = invalidDroppedCount;
  if (localState.useGroups) {
    if (Object.keys(groups).length < 2) {
      throw new Error('다중 그룹 비교에는 2개 이상의 서로 다른 그룹명이 필요합니다.');
    }
    localState.groupResult = compareGroups(groups, {
      distribution: localState.selectedDist === 'auto' ? 'weibull' : localState.selectedDist,
      perGroupDistributions: localState.perGroupDistMode ? localState.perGroupDists : null,
      confidence: localState.confidence / 100,
      ciMethod: localState.ciMethod,
      ciSided: localState.ciSided,
    });
    localState.result = localState.groupResult.groups[0].result;
    if (!usedLastFitted) localState.isDirty = false;
  } else {
    localState.groupResult = null;
    const hasFail = single.some(o => o.event === 'F' || o.type === 'left' || o.type === 'interval');
    if (!hasFail && single.some(o => o.event === 'C' || o.type === 'right')) {
      localState.result = null;
      localState.weibayesResult = analyzeWeibayes(single, {
        beta: localState.weibayesBeta,
        confidence: localState.confidence / 100,
      });
      if (!usedLastFitted) localState.isDirty = false;
      return;
    }
    localState.result = analyze(single, {
      distribution: localState.selectedDist,
      confidence: localState.confidence / 100,
      ciMethod: localState.ciMethod,
      ciSided: localState.ciSided,
      estimationMethod: localState.estimationMethod,
    });
    if (localState.result?.dataSummary) {
      localState.result.dataSummary.invalidDroppedCount = invalidDroppedCount;
    }
    if (!usedLastFitted) localState.isDirty = false;
  }
}

function renderConfControlHtml(idPrefix, currentConf, opts = {}) {
  return renderConfidenceBar(idPrefix, currentConf, opts);
}

function bindConfControl(root, idPrefix, onUpdate) {
  bindConfidenceBar(root, idPrefix, (num) => {
    localState.confidence = num;
    try {
      recomputeFromState();
      onUpdate();
    } catch (e) {
      showToast(`신뢰수준 재계산 오류: ${e.message}`);
    }
  });
}

function formatParamSummary(r) {
  const p = r?.params || {};
  const b10 = r?.bxLife?.B10?.estimate;
  const b10Txt = Number.isFinite(b10) ? ` · B10=${fmtNum(b10, 1)}` : '';
  if (r.distribution === 'weibull') return `η=${fmtNum(p.alpha, 1)}, β=${fmtNum(p.beta, 2)}${b10Txt}`;
  if (r.distribution === 'weibull3p') return `γ=${fmtNum(p.gamma, 1)}, η=${fmtNum(p.alpha, 1)}, β=${fmtNum(p.beta, 2)}${b10Txt}`;
  if (r.distribution === 'lognormal' || r.distribution === 'normal') return `μ=${fmtNum(p.mu, 2)}, σ=${fmtNum(p.sigma, 2)}${b10Txt}`;
  if (r.distribution === 'exponential') return `λ=${p.lambda ? p.lambda.toExponential(2) : '—'} · MTTF=${fmtNum(r.mttf, 1)}`;
  if (r.distribution === 'weibull_mixture') return `p=${(p.p * 100).toFixed(0)}%, η₁=${fmtNum(p.alpha1, 1)}, η₂=${fmtNum(p.alpha2, 1)}`;
  return '';
}

function getGroupContext() {
  if (!localState.useGroups || !localState.groupResult?.groups || localState.groupResult.groups.length < 2) {
    return { isMulti: false, allGroups: [], activeGroups: [], isOverlay: false, activeSingle: null, sameDistribution: true };
  }
  const allGroups = localState.groupResult.groups.map((g, idx) => ({ ...g, colorIndex: idx }));
  const allNames = allGroups.map(g => g.name);
  if (!Array.isArray(localState.selectedGroupNames) || !localState.selectedGroupNames.some(n => allNames.includes(n))) {
    localState.selectedGroupNames = allNames.slice();
  }
  const activeGroups = allGroups.filter(g => localState.selectedGroupNames.includes(g.name));
  const safeActive = activeGroups.length > 0 ? activeGroups : allGroups;
  const isOverlay = safeActive.length >= 2;
  const activeSingle = safeActive[0];
  const uniqueActiveDists = new Set(safeActive.map(g => g.result.distribution));
  const sameDistribution = uniqueActiveDists.size === 1;
  return { isMulti: true, allGroups, activeGroups: safeActive, isOverlay, activeSingle, sameDistribution };
}

function findPairMetrics(gr, refName, targetName) {
  const list = gr?.pairwise || [];
  for (const pw of list) {
    if (pw.groupA === refName && pw.groupB === targetName) {
      return { lrt: pw.lrt, b10Ratio: pw.b10Ratio, b10RatioCI: pw.b10RatioCI, contourOverlap: pw.contourOverlap };
    }
    if (pw.groupB === refName && pw.groupA === targetName) {
      const invRatio = pw.b10Ratio ? 1 / pw.b10Ratio : null;
      const invCI = (pw.b10RatioCI && pw.b10RatioCI[0] > 0 && pw.b10RatioCI[1] > 0)
        ? [1 / pw.b10RatioCI[1], 1 / pw.b10RatioCI[0]]
        : null;
      return { lrt: pw.lrt, b10Ratio: invRatio, b10RatioCI: invCI, contourOverlap: pw.contourOverlap };
    }
  }
  return null;
}

function renderContextBarHtml(r, { extraLeft = '', idPrefix = 'ctx', showGroupBar = true, disableConfidence = false, disableConfTitle = '', activeLabel = null } = {}) {
  const gctx = getGroupContext();
  const hasMixture = !(localState.useGroups || localState.dataMode === 'competing')
    && r.comparison?.some(c => c.dist === 'weibull_mixture');
  const has3P = !(localState.useGroups || localState.dataMode === 'competing')
    && (r.comparison?.some(c => c.dist === 'weibull3p') || r.distribution === 'weibull3p');
  const baseKeys = has3P
    ? ['weibull', 'weibull3p', 'lognormal', 'normal', 'exponential']
    : ['weibull', 'lognormal', 'normal', 'exponential'];
  const distKeys = hasMixture ? [...baseKeys, 'weibull_mixture'] : baseKeys;
  const isCRSingle = localState.dataMode === 'competing' && localState.competingResult?.modes?.length > 0;
  const isCRSys = isCRSingle && localState.crViewScope !== 'mode';
  const estModes = isCRSingle ? localState.competingResult.modes.filter(m => m.estimable && m.result) : [];
  const activeModeObj = estModes.length > 0 ? estModes[Math.max(0, Math.min(localState.activeModeIdx, estModes.length - 1))] : null;
  const crActiveCount = isCRSingle
    ? ((Array.isArray(localState.activeModes) && localState.activeModes.length > 0) ? localState.activeModes.length : (localState.competingResult.activeDefault?.length || 0))
    : 0;
  const summaryChipText = (!showGroupBar && activeLabel)
    ? `[${activeLabel}] ${formatParamSummary(r)}`
    : gctx.isOverlay
    ? `${gctx.activeGroups.length}/${gctx.allGroups.length}개 그룹 동시 비교${gctx.sameDistribution ? '' : ' · 개별 분포'}`
    : isCRSys
    ? `[경쟁 위험 전체 시스템 R_sys · 활성 ${crActiveCount}/${estModes.length}개 모드]`
    : `${activeModeObj ? `[고장모드: ${activeModeObj.mode} 단독] ` : (gctx.isMulti ? `[${gctx.activeSingle.name}] ` : '')}${formatParamSummary(r)}`;
  const lockCommonDist = showGroupBar && gctx.isMulti && localState.perGroupDistMode;

  const grpDistOptions = ['auto', 'weibull', 'lognormal', 'normal', 'exponential'];
  const groupBarHtml = (showGroupBar && gctx.isMulti) ? `
    <div class="context-group-bar">
      <div style="display:flex;align-items:center;gap:0.55rem;flex-wrap:wrap">
        <button type="button" id="ctx-grp-all" class="btn btn-secondary btn-xs">전체 선택</button>
        <label style="display:inline-flex;align-items:center;gap:0.35rem;font-size:0.78rem;cursor:pointer;margin:0;white-space:nowrap">
          <input type="checkbox" id="ctx-per-grp-dist"${localState.perGroupDistMode ? ' checked' : ''} style="width:auto">
          그룹별 분포 선택
        </label>
      </div>
      <div class="group-chip-list">
        ${gctx.allGroups.map(g => {
          const checked = gctx.activeGroups.some(a => a.name === g.name);
          const color = Charts.getGroupColor(g.colorIndex);
          const curGD = localState.perGroupDists?.[g.name] || g.result.distribution;
          return `<div style="display:inline-flex;align-items:center;gap:0.25rem">
            <label class="group-chip${checked ? ' active' : ''}">
              <input type="checkbox" class="js-grp-chk" data-gname="${escHtml(g.name)}"${checked ? ' checked' : ''}>
              <span class="group-chip-dot" style="background:${color}"></span>
              <span>${escHtml(g.name)} (${g.result.dataSummary.nFailures}F/${g.result.dataSummary.nCensored}C)</span>
            </label>
            ${localState.perGroupDistMode ? `<select class="js-grp-dist-sel" data-gname="${escHtml(g.name)}" style="width:auto;height:26px;padding:0.1rem 0.35rem;font-size:0.74rem">
              ${grpDistOptions.map(k => `<option value="${k}"${curGD === k ? ' selected' : ''}>${k === 'auto' ? '자동 최적' : escHtml(DIST_LABELS[k] || k)}</option>`).join('')}
            </select>` : ''}
          </div>`;
        }).join('')}
      </div>
    </div>` : '';

  const dirtyBanner = localState.isDirty
    ? `<div class="ana-dirty-banner stale-badge-action"><span>※ 1단계 입력 데이터가 변경되었습니다. 1단계에서 <strong>재분석</strong>을 실행해 최신 결과로 갱신하세요.</span><button type="button" class="btn btn-primary btn-xs js-ctx-reanalyze">수정 데이터로 지금 재분석</button></div>`
    : '';

  const isMixSingle = !gctx.isMulti && r.distribution === 'weibull_mixture';
  return `${dirtyBanner}<div class="glass-card context-bar">
    <div class="context-bar-left">
      <label for="${idPrefix}-dist-sel" class="muted-text" style="margin:0;font-size:0.78rem;white-space:nowrap">분포:</label>
      <select id="${idPrefix}-dist-sel" class="js-ctx-dist" style="width:auto;height:32px;padding:0.2rem 0.6rem;font-size:0.82rem"${lockCommonDist ? ' disabled title="그룹별 분포 선택 해제 시 공통 분포 적용"' : ''}>
        ${distKeys.map(k => `<option value="${k}"${r.distribution === k ? ' selected' : ''}>${escHtml(DIST_LABELS[k] || k)}</option>`).join('')}
      </select>
      <select id="${idPrefix}-sided-sel" style="width:auto;height:32px;padding:0.2rem 0.5rem;font-size:0.78rem"${(isMixSingle || disableConfidence) ? ` disabled title="${escHtml(isMixSingle ? 'Mixture(혼합분포)는 신뢰구간을 지원하지 않습니다.' : (disableConfTitle || '현재 모드에서는 신뢰구간을 지원하지 않습니다.'))}"` : ' title="양측 신뢰구간 vs 단측 신뢰하한(LCB)"'}>
        <option value="two"${localState.ciSided !== 'one_lower' ? ' selected' : ''}>양측 CI</option>
        <option value="one_lower"${localState.ciSided === 'one_lower' ? ' selected' : ''}>단측 하한(LCB)</option>
      </select>
      <span class="param-summary-chip">${escHtml(summaryChipText)}</span>
      ${extraLeft}
    </div>
    <div class="context-bar-right">
      ${renderConfControlHtml(idPrefix, localState.confidence, { disabled: disableConfidence, disabledTitle: disableConfTitle })}
      ${!gctx.isMulti ? renderGroupSwitcherHtml() : ''}
    </div>
    ${groupBarHtml}
  </div>`;
}

function bindContextBar(body, idPrefix, onUpdate, { activeGroupName = null } = {}) {
  const distSel = body.querySelector(`#${idPrefix}-dist-sel`);
  if (distSel) {
    distSel.addEventListener('change', () => {
      if (localState.useGroups && localState.perGroupDistMode && activeGroupName) {
        localState.perGroupDists = { ...(localState.perGroupDists || {}), [activeGroupName]: distSel.value };
      } else {
        localState.selectedDist = distSel.value;
      }
      try {
        recomputeFromState();
        onUpdate();
      } catch (e) {
        showToast(`분포 전환 오류: ${e.message}`);
      }
    });
  }
  const sidedSel = body.querySelector(`#${idPrefix}-sided-sel`);
  if (sidedSel) {
    sidedSel.addEventListener('change', () => {
      localState.ciSided = sidedSel.value === 'one_lower' ? 'one_lower' : 'two';
      try {
        recomputeFromState();
        onUpdate();
      } catch (e) {
        showToast(`신뢰구간 방향 전환 오류: ${e.message}`);
      }
    });
  }
  body.querySelector('#ctx-grp-all')?.addEventListener('click', () => {
    const gctx = getGroupContext();
    localState.selectedGroupNames = gctx.allGroups.map(g => g.name);
    onUpdate();
  });
  body.querySelector('#ctx-per-grp-dist')?.addEventListener('change', (e) => {
    localState.perGroupDistMode = Boolean(e.target.checked);
    if (localState.perGroupDistMode) {
      const gctx = getGroupContext();
      const next = {};
      for (const g of gctx.allGroups) {
        next[g.name] = localState.perGroupDists?.[g.name] || g.result.distribution;
      }
      localState.perGroupDists = next;
    }
    try {
      recomputeFromState();
      onUpdate();
    } catch (err) {
      showToast(`분포 모드 전환 오류: ${err.message}`);
    }
  });
  body.querySelectorAll('.js-grp-dist-sel').forEach(sel => {
    sel.addEventListener('change', () => {
      localState.perGroupDists = { ...(localState.perGroupDists || {}), [sel.dataset.gname]: sel.value };
      try {
        recomputeFromState();
        onUpdate();
      } catch (err) {
        showToast(`그룹 분포 전환 오류: ${err.message}`);
      }
    });
  });
  body.querySelectorAll('.js-grp-chk').forEach(chk => {
    chk.addEventListener('change', () => {
      const checked = Array.from(body.querySelectorAll('.js-grp-chk'))
        .filter(c => c.checked)
        .map(c => c.dataset.gname);
      if (checked.length === 0) {
        chk.checked = true;
        showToast('최소 1개 이상의 그룹은 선택되어야 합니다.');
        return;
      }
      localState.selectedGroupNames = checked;
      onUpdate();
    });
  });
  body.querySelector('.js-ctx-reanalyze')?.addEventListener('click', () => {
    const prevFitted = localState.lastFittedRows;
    try {
      localState.lastFittedRows = localState.rawRows.map(r => r.slice());
      localState.isDirty = false;
      recomputeFromState();
      showToast('수정된 입력 데이터로 재분석을 완료했습니다.');
      onUpdate();
    } catch (err) {
      localState.lastFittedRows = prevFitted;
      localState.isDirty = true;
      showToast(`재분석 오류: ${err.message}`);
    }
  });
  bindConfControl(body, idPrefix, onUpdate);
  bindGroupSwitcher(body, onUpdate);
}

function flushGrid() {
  if (!_hot || !_hotBufferKey) return;
  try {
    const data = _hot.getData().map(r => r.slice());
    localState.rowsByType[_hotBufferKey] = data;
    if (_hotBufferKey === getBufferKey(localState.inputType, localState.groupFormat)) {
      localState.rawRows = data;
    }
  } catch {
    // 그리드 정리 중 오류 무시
  }
}

function destroyGrid() {
  if (_hot) {
    try { _hot.destroy(); } catch { /* ignore */ }
    _hot = null;
  }
  _hotBufferKey = null;
}

const ALL_BUFFER_KEYS = ['standard', 'interval', 'group', 'group_interval', 'competing'];

export function getSessionSnapshot() {
  flushGrid();
  const { result, weibayesResult, groupResult, competingResult, rowsByType, invalidCellCoords, handoffNote, ...rest } = localState;
  const copiedByType = {};
  for (const k of ALL_BUFFER_KEYS) {
    const arr = rowsByType?.[k] || createEmptyRows(k);
    copiedByType[k] = arr.map(r => (Array.isArray(r) ? r.slice() : []));
  }
  return {
    ...rest,
    rowsByType: copiedByType,
    rawRows: (Array.isArray(localState.rawRows) ? localState.rawRows : createEmptyRows('standard'))
      .map(r => (Array.isArray(r) ? r.slice() : [])),
  };
}

export function restoreSessionSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  const { result, weibayesResult, groupResult, competingResult, rawRows, rowsByType, invalidCellCoords, handoffNote, lastFittedRows, isDirty, activeModes, ...rest } = snap;
  Object.assign(localState, rest);
  localState.lastFittedRows = null;
  localState.isDirty = false;
  localState.activeModes = Array.isArray(activeModes) ? activeModes.slice() : null;
  localState.invalidCellCoords = new Set();
  localState.handoffNote = null;
  localState.confidence = clampConfidence(localState.confidence);
  localState.ciSided = localState.ciSided === 'one_lower' ? 'one_lower' : 'two';
  localState.groupFormat = localState.groupFormat === 'interval' ? 'interval' : 'standard';
  if (!INPUT_TYPES[localState.inputType]) {
    if (localState.dataMode === 'competing') localState.inputType = 'competing';
    else if (localState.useGroups) localState.inputType = 'group';
    else if (localState.dataMode === 'interval') localState.inputType = 'interval';
    else localState.inputType = 'standard';
  }
  const meta = INPUT_TYPES[localState.inputType];
  localState.dataMode = localState.inputType === 'group' ? localState.groupFormat : meta.dataMode;
  localState.useGroups = meta.useGroups;

  const restoredByType = {};
  for (const k of ALL_BUFFER_KEYS) restoredByType[k] = createEmptyRows(k);
  if (rowsByType && typeof rowsByType === 'object') {
    for (const k of ALL_BUFFER_KEYS) {
      if (Array.isArray(rowsByType[k])) {
        const cleanRows = rowsByType[k].filter(Array.isArray).map(r => r.slice());
        if (cleanRows.length > 0) restoredByType[k] = cleanRows;
      }
    }
  }
  const bKey = getBufferKey(localState.inputType, localState.groupFormat);
  if (Array.isArray(rawRows) && (!rowsByType || !rowsByType[bKey])) {
    const cleanRaw = rawRows.filter(Array.isArray).map(r => r.slice());
    if (cleanRaw.length > 0) restoredByType[bKey] = cleanRaw;
  }
  localState.rowsByType = restoredByType;
  localState.rawRows = restoredByType[bKey];
  localState.result = null;
  localState.weibayesResult = null;
  localState.groupResult = null;
  localState.competingResult = null;
}

function getActiveResult() {
  if (localState.dataMode === 'competing' && localState.competingResult?.modes?.length) {
    const estModes = localState.competingResult.modes.filter(m => m.estimable && m.result);
    if (estModes.length > 0) {
      const idx = Math.max(0, Math.min(localState.activeModeIdx, estModes.length - 1));
      localState.activeModeIdx = idx;
      return estModes[idx].result;
    }
  }
  const gctx = getGroupContext();
  if (gctx.isMulti) return gctx.activeSingle.result;
  return localState.result;
}

function renderGroupSwitcherHtml() {
  if (localState.dataMode === 'competing' && localState.competingResult?.modes?.length) {
    const cr = localState.competingResult;
    const estModes = cr.modes.filter(m => m.estimable && m.result);
    if (estModes.length === 0) return '';
    const activeNames = Array.isArray(localState.activeModes) && localState.activeModes.length > 0
      ? localState.activeModes
      : cr.activeDefault;
    const isSys = localState.crViewScope !== 'mode';
    const idx = Math.max(0, Math.min(localState.activeModeIdx, estModes.length - 1));
    return `<div class="group-switch-bar">
      <span class="muted-text">표시 범위 (경쟁 위험):</span>
      <select class="js-ana-mode-sel" style="width:auto">
        <option value="__system__"${isSys ? ' selected' : ''}>★ 전체 시스템 R_sys (활성 ${activeNames.length}/${estModes.length}개 모드)</option>
        ${estModes.map((m, i) => `<option value="${i}"${!isSys && i === idx ? ' selected' : ''}>${escHtml(m.mode)} (${m.nFailures}건 / 비중 ${m.sharePct.toFixed(0)}%)</option>`).join('')}
      </select>
    </div>`;
  }
  if (!localState.useGroups || !localState.groupResult?.groups || localState.groupResult.groups.length < 2) {
    return '';
  }
  const idx = Math.max(0, Math.min(localState.activeGroupIdx, localState.groupResult.groups.length - 1));
  return `<div class="group-switch-bar">
    <span class="muted-text">표시 그룹 (A/B 비교 결과):</span>
    <select class="js-ana-group-sel" style="width:auto">
      ${localState.groupResult.groups.map((g, i) => `<option value="${i}"${i === idx ? ' selected' : ''}>그룹 ${escHtml(g.name)} (${g.result.dataSummary.nFailures}F / ${g.result.dataSummary.nCensored}C)</option>`).join('')}
    </select>
  </div>`;
}

function bindGroupSwitcher(body, onChange) {
  const modeSel = body.querySelector('.js-ana-mode-sel');
  if (modeSel) {
    modeSel.addEventListener('change', (e) => {
      if (e.target.value === '__system__') {
        localState.crViewScope = 'system';
      } else {
        localState.crViewScope = 'mode';
        localState.activeModeIdx = parseInt(e.target.value, 10) || 0;
      }
      onChange();
    });
  }
  const sel = body.querySelector('.js-ana-group-sel');
  if (!sel) return;
  sel.addEventListener('change', (e) => {
    localState.activeGroupIdx = parseInt(e.target.value, 10) || 0;
    onChange();
  });
}

const SUB_TABS = [
  { id: 'input', label: '1. 데이터 입력 & 요약' },
  { id: 'charts', label: '2. 신뢰성 곡선 & 확률지' },
  { id: 'advanced', label: '3. 고급 추론 (JMP CI · Contour)' },
  { id: 'calculator', label: '4. Bx · 신뢰도 계산기' },
  { id: 'burnin', label: '5. 번인(Burn-in) 최적화' },
];

export function mountAnalysisView(container, ctx, subTab = null, payload = null) {
  if (payload?.inputType && INPUT_TYPES[payload.inputType]) {
    syncInputType(payload.inputType);
    localState.subTab = 'input';
  }
  let hasAnyResult = Boolean(
    localState.result || localState.groupResult || localState.competingResult || localState.weibayesResult
  );
  if (payload?.fromAcceleration?.af && Number.isFinite(payload.fromAcceleration.af) && payload.fromAcceleration.af > 1) {
    localState.burnInAF = Number(payload.fromAcceleration.af.toFixed(2));
    if (hasAnyResult) localState.subTab = 'burnin';
    else localState.subTab = 'input';
    setTimeout(() => showToast(`가속 시험 설계 AF(${localState.burnInAF}×)를 번인 가속계수에 반영했습니다.${hasAnyResult ? '' : ' (데이터 분석 후 번인 탭에서 확인)'}`), 80);
  }
  if (subTab && SUB_TABS.some(t => t.id === subTab)) {
    if (!payload?.fromAcceleration?.af) localState.subTab = subTab;
  } else if (!hasAnyResult) {
    localState.subTab = 'input';
  }
  if (!hasAnyResult && localState.subTab !== 'input') {
    const hasRows = Array.isArray(localState.rawRows) && localState.rawRows.some(r =>
      Array.isArray(r) && r.some(c => c !== '' && c !== null && c !== undefined && c !== false)
    );
    if (hasRows) {
      try {
        recomputeFromState();
        hasAnyResult = Boolean(
          localState.result || localState.groupResult || localState.competingResult || localState.weibayesResult
        );
      } catch {
        localState.subTab = 'input';
      }
    }
    if (!hasAnyResult) localState.subTab = 'input';
  }
  const handoff = payload?.fromDegradation || (typeof window !== 'undefined' && window.__reaHandoff?.target === 'analysis' ? window.__reaHandoff : null);
  if (handoff && Array.isArray(handoff.rows) && handoff.rows.length > 0) {
    if (typeof window !== 'undefined' && window.__reaHandoff?.target === 'analysis') window.__reaHandoff = null;
    syncInputType('standard');
    const copied = handoff.rows.map(r => r.slice());
    localState.rowsByType.standard = copied;
    localState.rawRows = copied;
    localState.sampleKey = '';
    localState.subTab = 'input';
    localState.handoffNote = (handoff.isDestructive || /파괴 열화|분위수/.test(handoff.sourceLabel || ''))
      ? '파괴 열화 분포에서 추출한 대표 분위수 10점(의사 고장) 기반 근사 분석입니다. 점추정 곡선 탐색 및 타 분포 비교 참고용으로 활용하시고, 모수·가속 불확실성이 반영된 보수적 신뢰구간(CI)은 원 「열화 / ADT > 3. 파괴 열화」 탭 결과를 기준으로 해석하세요.'
      : null;
    setTimeout(() => showToast(`${handoff.sourceLabel || '열화 분석'}에서 추정 수명 ${handoff.rows.length}건을 불러왔습니다.`), 80);
  }
  if (payload?.fromGuideQuickLife && Array.isArray(payload.fromGuideQuickLife.rows) && payload.fromGuideQuickLife.rows.length > 0) {
    syncInputType('standard');
    const copied = payload.fromGuideQuickLife.rows.map(r => r.slice());
    localState.rowsByType.standard = copied;
    localState.rawRows = copied;
    localState.lastFittedRows = null;
    localState.sampleKey = '';
    localState.selectedDist = 'weibull';
    localState.subTab = 'input';
    localState.handoffNote = null;
    let fitOk = false;
    try {
      recomputeFromState();
      fitOk = true;
    } catch {
      fitOk = false;
    }
    const nF = copied.filter(r => r[1] === 'F').length;
    const nC = copied.length - nF;
    const invCnt = payload.fromGuideQuickLife.invalidCount || 0;
    const invNote = invCnt > 0 ? ` (무시된 토큰 ${invCnt}건)` : '';
    const msg = fitOk && localState.weibayesResult
      ? `빠른 입력 ${copied.length}건(전원 중단)으로 무고장 Weibayes(β=${localState.weibayesBeta}) 분석을 완료했습니다.${invNote}`
      : fitOk && localState.result
        ? `빠른 입력 ${copied.length}건(고장 ${nF} · 중단 ${nC})으로 Weibull 2P 적합을 완료했습니다.${invNote}`
        : `빠른 입력 ${copied.length}건을 불러왔습니다. 최소 3건 이상의 데이터를 입력한 뒤 분석을 실행해 주세요.${invNote}`;
    setTimeout(() => showToast(msg), 80);
  }
  renderShell(container, ctx);
}

export function unmountAnalysisView() {
  flushGrid();
  destroyGrid();
  Charts.destroyAll();
}

function renderShell(container, ctx) {
  flushGrid();
  destroyGrid();
  Charts.destroyAll();

  container.innerHTML = `
    <div class="sub-tabs">
      ${SUB_TABS.map(t => `
        <button type="button" class="sub-tab-btn${localState.subTab === t.id ? ' active' : ''}" data-sub="${t.id}">
          ${escHtml(t.label)}
        </button>`).join('')}
    </div>
    <div id="ana-body"></div>
  `;
  container.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      flushGrid();
      localState.subTab = btn.dataset.sub;
      if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
      renderShell(container, ctx);
    });
  });

  const body = container.querySelector('#ana-body');
  if (localState.subTab === 'input') renderInputTab(body, container, ctx);
  else if (localState.subTab === 'charts') renderChartsTab(body, ctx);
  else if (localState.subTab === 'advanced') renderAdvancedTab(body, ctx);
  else if (localState.subTab === 'burnin') renderBurnInTab(body, container, ctx);
  else renderCalculatorTab(body, ctx);
}

function readRowsFromGrid() {
  if (!_hot) return localState.rawRows;
  return _hot.getData();
}

function getExcludeColIdx(mode, useGroups) {
  if (mode === 'competing') return 4;
  return useGroups ? 4 : 3;
}

function parseCountCell(val) {
  if (val === '' || val === null || val === undefined) return 1;
  const n = parseNumericCell(val);
  return Number.isFinite(n) ? n : NaN;
}

function toObservationRows(gridRows, mode, useGroups) {
  const groups = {};
  const single = [];
  let excludedCount = 0;
  let invalidDroppedCount = 0;
  const exIdx = getExcludeColIdx(mode, useGroups);

  for (let rowIdx = 0; rowIdx < gridRows.length; rowIdx++) {
    const r = gridRows[rowIdx];
    if (!r || r[0] === null || r[0] === '') continue;
    if (r[exIdx] === true || r[exIdx] === 'true') {
      excludedCount++;
      continue;
    }
    let obs = null;
    let grpIdx = 3;

    if (mode === 'interval') {
      const start = parseNumericCell(r[0]);
      const endRaw = r[1];
      const count = parseCountCell(r[2]);
      if (!Number.isFinite(start) || start < 0 || !Number.isFinite(count) || count <= 0) {
        invalidDroppedCount++;
        continue;
      }
      const endTrim = String(endRaw ?? '').trim();
      if (endTrim === '*' || endTrim === '') {
        obs = { type: 'right', start, end: Infinity, count };
      } else {
        const end = parseNumericCell(endRaw);
        if (Number.isFinite(end) && end === start && start > 0) {
          obs = { type: 'exact', start, end: start, count };
        } else if (Number.isFinite(end) && end > start) {
          obs = { type: start === 0 ? 'left' : 'interval', start, end, count };
        }
      }
    } else if (mode === 'competing') {
      const time = parseNumericCell(r[0]);
      const event = normalizeEventCode(r[1]);
      const count = parseCountCell(r[2]);
      const modeName = String(r[3] ?? '').trim();
      if (!Number.isFinite(time) || time <= 0 || !Number.isFinite(count) || count <= 0) {
        invalidDroppedCount++;
        continue;
      }
      obs = { time, event, count, mode: event === 'F' ? (modeName || '미지정') : '' };
    } else {
      const time = parseNumericCell(r[0]);
      const event = normalizeEventCode(r[1]);
      const count = parseCountCell(r[2]);
      if (!Number.isFinite(time) || time <= 0 || !Number.isFinite(count) || count <= 0) {
        invalidDroppedCount++;
        continue;
      }
      obs = { time, event, count };
    }
    if (!obs) {
      invalidDroppedCount++;
      continue;
    }
    obs.gridRowNo = rowIdx + 1;
    single.push(obs);
    if (useGroups && mode !== 'competing') {
      const gName = String(r[grpIdx] || 'A').trim() || 'A';
      if (!groups[gName]) groups[gName] = [];
      groups[gName].push(obs);
    }
  }
  return { single, groups, excludedCount, invalidDroppedCount };
}

function buildLifeDerivationLatex(r) {
  const p = r.params;
  if (r.distribution === 'weibull') {
    const loc = Math.log(p.alpha);
    const sc = 1 / p.beta;
    return formulaStep('Weibull 2P CDF & 이중 모수화 (JMP 기준)',
      `F(t) = 1 - \\exp\\!\\left[-\\left(\\frac{t}{${p.alpha.toFixed(3)}}\\right)^{${p.beta.toFixed(4)}}\\right],\\quad \\lambda=\\ln\\alpha=${loc.toFixed(4)},\\; \\delta=\\frac{1}{\\beta}=${sc.toFixed(4)}`) +
      formulaStep('B10 수명 & MTTF',
        `B_{10} = \\alpha(-\\ln 0.9)^{1/\\beta} = ${(r.bxLife?.B10?.estimate ?? 0).toFixed(2)},\\quad \\text{MTTF} = \\alpha\\Gamma\\!\\left(1+\\frac{1}{\\beta}\\right) = ${r.mttf.toFixed(2)}`);
  }
  if (r.distribution === 'weibull3p') {
    return formulaStep('Weibull 3P CDF (위치모수 γ 포함)',
      `F(t) = 1 - \\exp\\!\\left[-\\left(\\frac{t - ${p.gamma.toFixed(2)}}{${p.alpha.toFixed(3)}}\\right)^{${p.beta.toFixed(4)}}\\right],\\quad t > ${p.gamma.toFixed(2)}`) +
      formulaStep('B10 수명 & MTTF',
        `B_{10} = \\gamma + \\alpha(-\\ln 0.9)^{1/\\beta} = ${(r.bxLife?.B10?.estimate ?? 0).toFixed(2)},\\quad \\text{MTTF} = \\gamma + \\alpha\\Gamma\\!\\left(1+\\frac{1}{\\beta}\\right) = ${r.mttf.toFixed(2)}`);
  }
  if (r.distribution === 'lognormal') {
    return formulaStep('Lognormal 2P CDF & 파라미터',
      `F(t) = \\Phi\\!\\left(\\frac{\\ln t - ${p.mu.toFixed(4)}}{${p.sigma.toFixed(4)}}\\right),\\quad \\text{Median} = e^{\\mu} = ${Math.exp(p.mu).toFixed(2)},\\quad \\text{MTTF} = ${r.mttf.toFixed(2)}`);
  }
  if (r.distribution === 'normal') {
    return formulaStep('Normal 2P CDF', `F(t) = \\Phi\\!\\left(\\frac{t - ${p.mu.toFixed(3)}}{${p.sigma.toFixed(3)}}\\right),\\quad \\text{MTTF} = ${r.mttf.toFixed(2)}`);
  }
  if (r.distribution === 'exponential') {
    return formulaStep('Exponential 1P CDF', `F(t) = 1 - e^{-${p.lambda.toExponential(4)} t},\\quad \\text{MTTF} = \\frac{1}{\\lambda} = ${r.mttf.toFixed(2)}`);
  }
  return formulaStep('Weibull Mixture 로그우도', `\\ell(\\hat{\\theta}) = ${r.ll.toFixed(4)}`);
}

function renderInputTab(body, shellContainer, ctx) {
  const unit = ctx.state.unit;
  const unitShort = unit === '시간' ? 'h' : unit;
  const typeMeta = INPUT_TYPES[localState.inputType] || INPUT_TYPES.standard;
  const typeSamples = getSamplesForType(localState.inputType, localState.groupFormat);
  const hasSelectedSample = typeSamples.some(([k]) => k === localState.sampleKey);
  if (!hasSelectedSample && localState.sampleKey !== '' && typeSamples.length > 0) {
    localState.sampleKey = typeSamples[0][0];
  }
  const advSummaryText = () => {
    const cTxt = localState.ciMethod === 'likelihood' ? 'Profile LR' : 'Wald';
    const sTxt = localState.ciSided === 'one_lower' ? '단측 LCB' : '양측';
    const eTxt = localState.estimationMethod === 'unbiased_mle' ? ' · 비편향 MLE' : (localState.estimationMethod === 'rry' ? ' · RRY' : '');
    const tTxt = localState.targetB10 ? ` · 목표 B10=${localState.targetB10}` : '';
    return `${localState.confidence}% · ${sTxt} · ${cTxt}${eTxt}${tTxt}`;
  };

  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.55rem">
        <h3 class="section-title" style="margin:0">수명 데이터 입력</h3>
        <button type="button" class="btn btn-secondary btn-xs js-expand-grid">입력표 넓게 보기 ⤢</button>
      </div>
      <div class="ana-type-bar" role="tablist" aria-label="데이터 입력 유형">
        ${Object.entries(INPUT_TYPES).map(([k, meta]) => `
          <button type="button" class="ana-type-btn${localState.inputType === k ? ' active' : ''}" data-itype="${k}">
            ${escHtml(meta.label)}
          </button>`).join('')}
      </div>
      ${localState.inputType === 'group' ? `
      <div class="ana-sub-format-bar">
        <span class="muted-text" style="font-size:0.74rem;white-space:nowrap">데이터 형식:</span>
        <button type="button" class="btn btn-xs ${localState.groupFormat !== 'interval' ? 'btn-primary' : 'btn-secondary'} js-gfmt-btn" data-gfmt="standard">일반 F/C</button>
        <button type="button" class="btn btn-xs ${localState.groupFormat === 'interval' ? 'btn-primary' : 'btn-secondary'} js-gfmt-btn" data-gfmt="interval">구간 (Start~End)</button>
      </div>` : ''}
      <div class="toolbar-compact" style="margin-top:0.55rem">
        <select id="ana-sample-sel" class="toolbar-select" title="${escHtml(typeSamples.find(([k]) => k === localState.sampleKey)?.[1]?.label || '외부 연계 또는 직접 입력 데이터')}">
          ${localState.sampleKey === '' ? `<option value="" selected>— 외부 연계 / 직접 입력 —</option>` : ''}
          ${typeSamples.map(([k, s]) => `<option value="${k}"${k === localState.sampleKey ? ' selected' : ''}>${escHtml(s.label)}</option>`).join('')}
        </select>
        <button type="button" id="ana-load-sample" class="btn btn-secondary btn-xs">예제 불러오기</button>
        <button type="button" id="ana-paste-top" class="btn btn-secondary btn-xs">엑셀 붙여넣기</button>
        <button type="button" id="ana-clear-sheet" class="btn btn-secondary btn-xs">시트 비우기</button>
        <details class="compact-menu compact-menu-left">
          <summary class="btn btn-secondary btn-xs">가져오기 ▾</summary>
          <div class="menu-popover">
            <button type="button" id="ana-paste" class="menu-item">클립보드 붙여넣기</button>
            <button type="button" id="ana-date-paste" class="menu-item">날짜 원본(시작일~고장일) 변환</button>
            <label class="menu-item">Excel / CSV 파일<input type="file" id="ana-file" accept=".xlsx,.xls,.csv" style="display:none"></label>
            <button type="button" id="ana-csv-tpl" class="menu-item">샘플 양식(CSV) 다운로드</button>
          </div>
        </details>
        <div class="btn-group-inline">
          <button type="button" id="ana-add-row" class="btn btn-secondary btn-xs">행 +</button>
          <button type="button" id="ana-del-row" class="btn btn-secondary btn-xs">행 −</button>
        </div>
      </div>

      <details class="adv-panel">
        <summary>분석 옵션 (<span id="ana-adv-sum">${escHtml(advSummaryText())}</span>)</summary>
        <div class="adv-panel-body">
          <div class="grid-2">
            <div>
              ${labelWithHelp('신뢰수준 (JMP 기본 95%)', '파라미터 및 B10 수명 신뢰구간 수준(50~99.9%)입니다.', 'ana-conf')}
              <div class="input-with-unit"><input type="number" id="ana-conf" value="${localState.confidence}" min="50" max="99.9" step="1"><span class="input-unit">%</span></div>
            </div>
            <div>
              ${labelWithHelp('신뢰구간 방식 (JMP)', 'Wald는 JMP 기본값, Likelihood는 소표본에 정확한 Profile LR CI입니다.', 'ana-cimethod')}
              <select id="ana-cimethod">
                <option value="wald"${localState.ciMethod === 'wald' ? ' selected' : ''}>Wald (JMP 기본)</option>
                <option value="likelihood"${localState.ciMethod === 'likelihood' ? ' selected' : ''}>Likelihood (Profile LR)</option>
              </select>
            </div>
          </div>
          <div class="grid-2" style="margin-top:0.65rem">
            <div>
              ${labelWithHelp('신뢰구간 방향', '고객사·규격 보증 검증은 단측 하한(LCB)을 선택하세요 (B10 ≥ 목표수명).', 'ana-cisided')}
              <select id="ana-cisided" title="양측 신뢰구간(Two-sided) 또는 단측 신뢰하한(One-sided LCB)">
                <option value="two"${localState.ciSided !== 'one_lower' ? ' selected' : ''}>양측 (Two-sided)</option>
                <option value="one_lower"${localState.ciSided === 'one_lower' ? ' selected' : ''}>단측 하한 (LCB)</option>
              </select>
            </div>
            <div>
              ${labelWithHelp('목표 B10 수명 (선택 판정)', '값을 입력하면 추정 B10 및 하한 기준으로 충족/주의/미달 배지를 표시합니다.', 'ana-target-b10')}
              <div class="input-with-unit"><input type="number" id="ana-target-b10" value="${escHtml(localState.targetB10)}" min="0.01" step="10" placeholder="미입력 시 생략"><span class="input-unit">${escHtml(unitShort)}</span></div>
            </div>
          </div>
          <div style="margin-top:0.65rem">
            ${labelWithHelp('추정 방법 (소표본 대응)', '표준 MLE(JMP 기본), 비편향 MLE(Ross 소표본 β 보정), RRY(Benard Median Ranks 회귀) 중 선택하세요.', 'ana-estmethod')}
            <select id="ana-estmethod">
              <option value="mle"${localState.estimationMethod === 'mle' ? ' selected' : ''}>표준 MLE (JMP 기본)</option>
              <option value="unbiased_mle"${localState.estimationMethod === 'unbiased_mle' ? ' selected' : ''}>비편향 MLE (소표본 보정)</option>
              <option value="rry"${localState.estimationMethod === 'rry' ? ' selected' : ''}>RRY (Benard Median Rank)</option>
            </select>
          </div>
        </div>
      </details>

      ${localState.dataMode === 'interval'
        ? `<div class="muted-text" style="font-size:0.74rem;margin-top:0.55rem">※ <code>Start = 0</code> 입력 시 좌측 관측중단(<code>[0, End]</code>), <code>End = *</code> 또는 빈칸은 우측 관측중단으로 처리됩니다.</div>`
        : ''}
      <div id="ana-health-bar" style="display:none;gap:0.4rem;flex-wrap:wrap;margin-top:0.5rem"></div>
      <div id="ana-hot" style="margin-top:0.55rem;max-width:100%;overflow:hidden"></div>
      <p class="muted-text" style="font-size:0.74rem;margin:0.35rem 0 0">※ 개수 미입력 시 기본값 1로 처리됩니다. 제외 체크 시 행을 삭제하지 않고 분석에서만 제외합니다.</p>
      <div id="ana-dirty-badge" class="ana-dirty-banner" style="display:${localState.isDirty ? 'block' : 'none'};margin-top:0.55rem">
        ※ 입력 데이터가 변경되었습니다. 아래 버튼을 눌러 재분석하세요.
      </div>
      <div id="ana-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="ana-run" class="btn btn-primary" style="width:100%;margin-top:0.9rem">신뢰성 분포 적합 분석 실행</button>
    </div>

    <div id="ana-summary" class="glass-card"></div>
  </div>`;

  let anaStaleGuard = null;
  const initGrid = (rows) => {
    destroyGrid();
    const el = body.querySelector('#ana-hot');
    if (typeof window.Handsontable === 'undefined') {
      el.innerHTML = `<div class="muted-text">그리드 라이브러리를 불러오지 못했습니다.</div>`;
      return;
    }
    const isInt = localState.dataMode === 'interval';
    const isCR = localState.dataMode === 'competing';
    const headers = isInt
      ? [`시작 (${unitShort})`, `종료 (${unitShort}, *=중단)`, '개수']
      : [`시간 (${unitShort})`, '이벤트(F/C)', '개수'];
    const cols = isInt
      ? [{ type: 'numeric' }, { type: 'text' }, { type: 'numeric' }]
      : [
          { type: 'numeric' },
          (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches)
            ? { type: 'text', editor: 'select', selectOptions: ['F', 'C'] }
            : { type: 'dropdown', source: ['F', 'C'] },
          { type: 'numeric' },
        ];
    if (isCR) {
      headers.push('고장모드');
      cols.push({ type: 'text' });
    } else if (localState.useGroups) {
      headers.push('그룹');
      cols.push({ type: 'text' });
    }
    const exCol = cols.length;
    headers.push('제외');
    cols.push({ type: 'checkbox' });

    const bKey = getBufferKey(localState.inputType, localState.groupFormat);
    const safeRows = Array.isArray(rows) && rows.length > 0 ? rows : createEmptyRows(bKey, 1);
    const colWidths = cols.length === 5 ? [76, 70, 50, 92, 48] : [95, 85, 58, 48];

    const normData = safeRows.map(r => {
      const copy = r.slice();
      while (copy.length < cols.length) copy.push(copy.length === exCol ? false : '');
      if (typeof copy[exCol] !== 'boolean') copy[exCol] = copy[exCol] === true || copy[exCol] === 'true';
      return copy.slice(0, cols.length);
    });

    _hot = new window.Handsontable(el, {
      data: normData,
      colHeaders: headers,
      colWidths,
      rowHeaders: true,
      rowHeights: getGridRowHeight(),
      height: 290,
      width: '100%',
      stretchH: 'all',
      minSpareRows: 0,
      licenseKey: 'non-commercial-and-evaluation',
      columns: cols,
      cells(row, col) {
        const inst = this.instance;
        const val = inst.getDataAtCell(row, exCol);
        const isInv = localState.invalidCellCoords instanceof Set && localState.invalidCellCoords.has(`${row},${col}`);
        if (isInv && col !== exCol) {
          return { className: 'ht-invalid-cell' };
        }
        if (val === true && col !== exCol) {
          return { className: 'excluded-cell' };
        }
        return {};
      },
      afterChange(changes, source) {
        if (source === 'loadData' || !changes) return;
        notifyDraftDirty();
        if (localState.invalidCellCoords instanceof Set && localState.invalidCellCoords.size) {
          for (const [r, c] of changes) localState.invalidCellCoords.delete(`${r},${c}`);
        }
        if (changes.some(([, col]) => col === exCol)) {
          this.render();
        }
        if (localState.result || localState.weibayesResult || localState.groupResult || localState.competingResult) {
          localState.isDirty = true;
          const badge = body.querySelector('#ana-dirty-badge');
          if (badge) badge.style.display = 'block';
          anaStaleGuard?.markStale();
        }
        renderAnaHealth();
      },
      afterCreateRow(index, amount, source) {
        if (source === 'loadData' || !_hot) return;
        const data = _hot.getData().map(r => r.slice());
        localState.rawRows = data;
        localState.rowsByType[getBufferKey(localState.inputType)] = data;
        localState.invalidCellCoords = new Set();
        if (localState.result || localState.weibayesResult || localState.groupResult || localState.competingResult) {
          localState.isDirty = true;
          const badge = body.querySelector('#ana-dirty-badge');
          if (badge) badge.style.display = 'block';
        }
        notifyDraftDirty();
        anaStaleGuard?.markStale();
        renderAnaHealth();
      },
      afterRemoveRow(index, amount, physicalRows, source) {
        if (source === 'loadData' || !_hot) return;
        const data = _hot.getData().map(r => r.slice());
        localState.rawRows = data;
        localState.rowsByType[getBufferKey(localState.inputType)] = data;
        localState.invalidCellCoords = new Set();
        if (localState.result || localState.weibayesResult || localState.groupResult || localState.competingResult) {
          localState.isDirty = true;
          const badge = body.querySelector('#ana-dirty-badge');
          if (badge) badge.style.display = 'block';
        }
        notifyDraftDirty();
        anaStaleGuard?.markStale();
        renderAnaHealth();
      },
    });
    _hotBufferKey = bKey;
    renderAnaHealth();
  };

  const renderAnaHealth = () => {
    const bar = body.querySelector('#ana-health-bar');
    if (!bar || !_hot) return;
    const isInt = localState.dataMode === 'interval';
    const exCol = getExcludeColIdx(localState.dataMode, localState.useGroups);
    const rows = _hot.getData();
    const badRows = [];
    const posFailTimes = [];
    let nF = 0, nC = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r[exCol] === true || r[exCol] === 'true') continue;
      if (isInt) {
        const sRaw = r[0], eRaw = r[1];
        if ((sRaw === '' || sRaw === null) && (eRaw === '' || eRaw === null)) continue;
        const sv = parseNumericCell(sRaw);
        const eTrim = String(eRaw ?? '').trim();
        const isR = eTrim === '*' || eTrim === '';
        const ev = isR ? null : parseNumericCell(eRaw);
        if ((Number.isFinite(sv) && sv < 0) || (!isR && Number.isFinite(ev) && (ev < sv || (sv === 0 && ev === 0)))) {
          badRows.push(i);
        }
        const q = Math.max(1, Math.round(parseCountCell(r[2]) || 1));
        if (isR) nC += q;
        else {
          nF += q;
          if (Number.isFinite(ev) && ev > 0) posFailTimes.push(ev);
        }
      } else {
        const tRaw = r[0];
        if (tRaw === '' || tRaw === null) continue;
        const tv = parseNumericCell(tRaw);
        if (Number.isFinite(tv) && tv <= 0) badRows.push(i);
        const ev = normalizeEventCode(r[1]);
        const q = Math.max(1, Math.round(parseCountCell(r[2]) || 1));
        if (ev === 'C') nC += q;
        else if (ev === 'F') {
          nF += q;
          if (Number.isFinite(tv) && tv > 0) posFailTimes.push(tv);
        }
      }
    }
    const chips = [];
    if (badRows.length > 0) {
      chips.push(`<button type="button" class="btn btn-secondary btn-xs js-ana-jump-bad" data-row="${badRows[0]}" style="color:var(--danger);border-color:rgba(239,68,68,0.4)">⚠ 0/음수/역전 시간 ${badRows.length}행 (${badRows[0] + 1}번 행 이동)</button>`);
    }
    const tot = nF + nC;
    if (tot > 0 && nC / tot > 0.8) {
      chips.push(`<span class="goal-badge goal-warn" style="font-size:0.72rem">과다 중단 주의 (C=${nC}/${tot}, ${Math.round((nC / tot) * 100)}%)</span>`);
    }
    if (posFailTimes.length >= 4) {
      const minT = Math.min(...posFailTimes);
      const maxT = Math.max(...posFailTimes);
      if (minT > 0 && maxT / minT > 100) {
        chips.push(`<span class="goal-badge goal-warn" style="font-size:0.72rem">극단값 의심 (최대/최소 ${Math.round(maxT / minT)}×)</span>`);
      }
    }
    bar.innerHTML = chips.join('');
    bar.style.display = chips.length > 0 ? 'flex' : 'none';
    bar.querySelector('.js-ana-jump-bad')?.addEventListener('click', (ev) => {
      const rIdx = Number(ev.currentTarget.dataset.row);
      _hot.selectCell(rIdx, 0);
      _hot.scrollViewportTo(rIdx, 0);
    });
  };

  initGrid(localState.rawRows);
  bindExpandGridToggle(body, () => { if (_hot) _hot.render(); });

  const renderEmptySummary = () => {
    const sumEl = body.querySelector('#ana-summary');
    const curMeta = INPUT_TYPES[localState.inputType] || INPUT_TYPES.standard;
    const isGrpInt = localState.inputType === 'group' && localState.groupFormat === 'interval';
    const defSampleKey = isGrpInt ? 'group_interval' : curMeta.defaultSample;
    const defSample = SAMPLES[defSampleKey];
    const hintText = isGrpInt ? '시작 · 종료(*=중단) · 개수 · 그룹명(2~N개)' : curMeta.colHint;
    sumEl.innerHTML = `
      <div class="ana-empty-guide">
        <div class="ana-empty-badge">${escHtml(curMeta.label)}${isGrpInt ? ' · 구간 중단' : ''}</div>
        <h3 class="section-title" style="margin:0.5rem 0 0.35rem">수명 데이터를 입력해 분석을 시작하세요</h3>
        <p class="muted-text" style="margin:0 0 0.85rem;font-size:0.86rem">
          입력 열 형식: <strong>${escHtml(hintText)}</strong>
        </p>
        <ul class="ana-empty-steps">
          <li>좌측 시트에 데이터를 직접 입력하거나 <strong>가져오기 ▾</strong>로 Excel/CSV·클립보드 데이터를 붙여넣으세요.</li>
          <li>입력을 마친 뒤 <strong>신뢰성 분포 적합 분석 실행</strong> 버튼을 클릭하면 최적 분포·B10·신뢰구간(양측/단측 LCB)을 계산합니다.</li>
          <li>고장이 0건인 전원 중단 데이터는 자동으로 <strong>무고장 Weibayes 분석</strong>으로 전환됩니다.</li>
        </ul>
        <button type="button" id="ana-empty-load-sample" class="btn btn-secondary btn-sm">
          이 유형 대표 예제 불러오기 (${escHtml(defSample?.label || '예제')})
        </button>
      </div>
    `;
    sumEl.querySelector('#ana-empty-load-sample')?.addEventListener('click', () => {
      const sample = SAMPLES[defSampleKey];
      if (!sample) return;
      localState.sampleKey = defSampleKey;
      const selEl = body.querySelector('#ana-sample-sel');
      if (selEl) selEl.value = localState.sampleKey;
      const copied = sample.rows.map(r => r.slice());
      localState.rowsByType[getBufferKey(localState.inputType)] = copied;
      localState.rawRows = copied;
      localState.selectedDist = 'auto';
      resetGroupViewState();
      resetCalcTimeState();
      initGrid(localState.rawRows);
      run(false);
    });
  };

  const renderSummary = () => {
    const advSumEl = body.querySelector('#ana-adv-sum');
    if (advSumEl) {
      advSumEl.textContent = advSummaryText();
    }
    // 이전 모드에서 렌더링된 미사용 Chart 인스턴스 정리 (detached 누수 방지)
    if (!localState.useGroups || localState.weibayesResult) {
      ['ab-cdf', 'ab-prob', 'ab-contour'].forEach(id => Charts.destroy(id));
    }
    if (localState.dataMode !== 'competing' || localState.weibayesResult) {
      Charts.destroy('cr-chart');
    }
    if (!localState.weibayesResult) {
      ['wb-sf', 'wb-cdf'].forEach(id => Charts.destroy(id));
    }

    const sumEl = body.querySelector('#ana-summary');
    if (localState.weibayesResult) {
      const wb = localState.weibayesResult;
      const cPct = Math.round(wb.confidence * 100);
      const targetVal = parseFloat(localState.targetB10);
      let goalBadge = '';
      if (Number.isFinite(targetVal) && targetVal > 0) {
        goalBadge = wb.bxLCB.B10 >= targetVal
          ? `<span class="goal-badge goal-pass">목표 B10 단측 하한 충족 (Pass)</span>`
          : `<span class="goal-badge goal-fail">목표 B10 단측 하한 미달 (Fail)</span>`;
      }
      sumEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.65rem">
          <h3 class="section-title" style="margin:0">무고장(0F) Weibayes 신뢰하한 분석</h3>
          <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
            ${renderConfidenceBar('sum-wb', localState.confidence)}
          </div>
        </div>
        <div class="weibayes-beta-row">
          <label for="wb-beta-in" style="margin:0;font-size:0.82rem;white-space:nowrap">가정 형상모수 (β):</label>
          <input type="number" id="wb-beta-in" value="${wb.beta}" min="0.1" max="20" step="0.1" style="width:92px;height:30px">
          <span class="muted-text" style="font-size:0.78rem">총 ${wb.nCensored}대 무고장 중단 · 누적 시간 ${fmtNum(wb.totalTime, 0)}${unitShort}</span>
        </div>
        ${renderMetricStrip([
          { label: `η 단측 하한 (${cPct}% LCB)`, value: `${fmtNum(wb.etaLCB, 1)}${unitShort}`, tone: 'accent' },
          { label: `B10 단측 하한 (${cPct}% LCB)`, value: `${fmtNum(wb.bxLCB.B10, 1)}${unitShort}`, tone: 'success' },
          { label: `B50 단측 하한`, value: `${fmtNum(wb.bxLCB.B50, 1)}${unitShort}` },
          { label: `MTTF 하한`, value: `${fmtNum(wb.mttfLCB, 1)}${unitShort}` },
        ])}
        ${goalBadge ? `<div style="margin:-0.35rem 0 0.65rem">${goalBadge}</div>` : ''}
        <div class="formula-section" style="margin:0.6rem 0 0.85rem">
          ${formulaStep('Weibayes (r = 0 고장) 닫힌 공식',
            `\\eta_{\\text{LCB}} = \\left(\\frac{\\sum n_i t_i^{\\beta}}{-\\ln(1-${wb.confidence.toFixed(3)})}\\right)^{1/\\beta} = ${wb.etaLCB.toFixed(2)},\\quad B_{10,\\text{LCB}} = ${wb.bxLCB.B10.toFixed(2)}`)}
        </div>
        <div class="grid-2">
          <div><h4 class="chart-title">보증 신뢰도 하한 곡선 R<sub>LCB</sub>(t)</h4><div class="chart-container" style="height:220px"><canvas id="wb-sf"></canvas></div></div>
          <div><h4 class="chart-title">불신뢰도 상한 곡선 F<sub>UCB</sub>(t)</h4><div class="chart-container" style="height:220px"><canvas id="wb-cdf"></canvas></div></div>
        </div>
      `;
      bindConfidenceBar(sumEl, 'sum-wb', (num) => {
        localState.confidence = clampConfidence(num);
        const cIn = body.querySelector('#ana-conf');
        if (cIn) cIn.value = String(localState.confidence);
        run(true);
      });
      sumEl.querySelector('#wb-beta-in')?.addEventListener('change', (e) => {
        const bv = parseFloat(e.target.value);
        if (Number.isFinite(bv) && bv > 0) {
          localState.weibayesBeta = bv;
          run(true);
        }
      });
      bindCommonInteractions(sumEl);
      renderKaTeX(sumEl);
      Charts.drawLifeCurve('wb-sf', { x: wb.plotData.x, y: wb.plotData.sf, label: `R_LCB(t) (${cPct}% 단측)`, color: '#16a34a', unit, yAsPercent: true, yTitle: 'R_LCB(t) (%)', showB10Line: true, targetB10: Number.isFinite(targetVal) && targetVal > 0 ? targetVal : null });
      Charts.drawLifeCurve('wb-cdf', { x: wb.plotData.x, y: wb.plotData.cdf, label: `F_UCB(t) (${cPct}% 단측)`, color: '#ef4444', unit, yAsPercent: true, yTitle: 'F_UCB(t) (%)', showB10Line: true, targetB10: Number.isFinite(targetVal) && targetVal > 0 ? targetVal : null });
      return;
    }
    if (localState.dataMode === 'competing' && localState.competingResult) {
      const cr = localState.competingResult;
      const activeNames = Array.isArray(localState.activeModes) && localState.activeModes.length > 0
        ? localState.activeModes
        : cr.activeDefault;
      const sysNow = evaluateCompetingSystem(cr.modes, activeNames);
      const insight = explainCompetingRisks(cr, unit);
      const isSimulated = activeNames.length < cr.activeDefault.length;
      const baseB10 = cr.systemAll.b10;
      const deltaTxt = (baseB10 && sysNow.b10 && sysNow.b10 !== baseB10)
        ? `${(sysNow.b10 / baseB10).toFixed(2)}배 (+${fmtNum(sysNow.b10 - baseB10, 1)}${unitShort})`
        : '기준 (전체 활성)';

      sumEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.65rem">
          <h3 class="section-title" style="margin:0">경쟁 위험(Competing Risks) — ${escHtml(DIST_LABELS[cr.distribution] || cr.distribution)}</h3>
          <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
            ${renderConfidenceBar('sum-res', localState.confidence)}
            <select id="cr-dist-sel" style="width:auto;height:30px;font-size:0.8rem">
              ${['weibull', 'lognormal', 'normal', 'exponential'].map(k => `<option value="${k}"${cr.distribution === k ? ' selected' : ''}>${escHtml(DIST_LABELS[k])}</option>`).join('')}
            </select>
          </div>
        </div>
        ${renderMetricStrip([
          { label: isSimulated ? '시뮬레이션 B10 (개선 후)' : '시스템 B10 (전체)', value: sysNow.b10 ? `${fmtNum(sysNow.b10, 1)}${unitShort}` : '—', tone: 'accent', sub: deltaTxt },
          { label: '시스템 B50 (중앙)', value: sysNow.b50 ? `${fmtNum(sysNow.b50, 1)}${unitShort}` : '—' },
          { label: isSimulated ? '활성 모드 (시뮬레이션)' : '활성 고장모드', value: `${activeNames.length} / ${cr.summary.nEstimableModes}`, sub: `전체 ${cr.summary.nModes}모드 · ${cr.summary.totalFailures}F / ${cr.summary.totalCensored}C` },
        ])}
        ${renderInsightCard(insight, 'competing-risks')}
        <div class="whatif-chip-bar">
          <span class="muted-text" style="font-size:0.78rem;margin-right:0.25rem">What-if 모드 제거 시뮬레이션:</span>
          ${cr.modes.filter(m => m.estimable).map(m => `
            <label class="whatif-chip${activeNames.includes(m.mode) ? ' active' : ''}">
              <input type="checkbox" class="js-cr-toggle" data-mode="${escHtml(m.mode)}"${activeNames.includes(m.mode) ? ' checked' : ''}>
              <span>${escHtml(m.mode)} (${m.nFailures}건)</span>
            </label>`).join('')}
        </div>
        <div class="chart-container" style="height:260px;margin:0.75rem 0"><canvas id="cr-chart"></canvas></div>
        <div class="table-wrapper">
          <table data-export-table="competing-risks.csv">
            <thead>
              <tr><th>고장모드</th><th>고장(비중)</th><th>단독 B10</th><th>MTTF</th><th>제거 시 시스템 B10</th><th>개선 배수</th></tr>
            </thead>
            <tbody>
              ${cr.modes.map(m => {
                const w = cr.whatIfByMode.find(x => x.mode === m.mode);
                const mB10 = m.result?.bxLife?.B10?.estimate;
                return `<tr>
                  <td><strong>${escHtml(m.mode)}</strong>${w?.dominant ? ' <span class="badge-star">지배</span>' : ''}</td>
                  <td class="nowrap-cell">${m.nFailures}건 (${m.sharePct.toFixed(1)}%)</td>
                  <td class="nowrap-cell">${m.estimable && mB10 ? fmtNum(mB10, 1) + unitShort : (m.reason || '—')}</td>
                  <td class="nowrap-cell">${m.estimable ? fmtNum(m.result.mttf, 1) + unitShort : '—'}</td>
                  <td class="nowrap-cell">${w?.b10Without ? fmtNum(w.b10Without, 1) + unitShort : '—'}</td>
                  <td class="nowrap-cell">${w?.ratio ? `<strong>${w.ratio.toFixed(2)}배</strong>` : '—'}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
        <div style="display:flex;gap:0.5rem;margin-top:0.9rem;flex-wrap:wrap">
          <button type="button" id="cr-go-charts" class="btn btn-primary btn-sm" style="flex:1">모드별 곡선 및 확률지 →</button>
          <button type="button" id="cr-go-adv" class="btn btn-secondary btn-sm" style="flex:1">JMP CI · Contour →</button>
          <button type="button" id="cr-go-calc" class="btn btn-secondary btn-sm" style="flex:1">Bx · 잔여수명 계산기 →</button>
        </div>
      `;
      bindConfidenceBar(sumEl, 'sum-res', (num) => {
        localState.confidence = clampConfidence(num);
        const cIn = body.querySelector('#ana-conf');
        if (cIn) cIn.value = String(localState.confidence);
        run(true);
      });
      sumEl.querySelector('#cr-go-charts')?.addEventListener('click', () => {
        flushGrid();
        localState.subTab = 'charts';
        if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
        renderShell(shellContainer, ctx);
      });
      sumEl.querySelector('#cr-go-adv')?.addEventListener('click', () => {
        flushGrid();
        localState.subTab = 'advanced';
        if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
        renderShell(shellContainer, ctx);
      });
      sumEl.querySelector('#cr-go-calc')?.addEventListener('click', () => {
        flushGrid();
        localState.subTab = 'calculator';
        if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
        renderShell(shellContainer, ctx);
      });
      bindCommonInteractions(sumEl);
      Charts.drawCompetingRisks('cr-chart', cr, sysNow, unit);
      sumEl.querySelector('#cr-dist-sel')?.addEventListener('change', (e) => {
        localState.selectedDist = e.target.value;
        run(true);
      });
      sumEl.querySelectorAll('.js-cr-toggle').forEach(chk => {
        chk.addEventListener('change', () => {
          const checked = Array.from(sumEl.querySelectorAll('.js-cr-toggle'))
            .filter(c => c.checked)
            .map(c => c.dataset.mode);
          if (checked.length === 0) {
            chk.checked = true;
            showToast('최소 1개 이상의 고장모드는 활성 상태여야 합니다.');
            return;
          }
          localState.activeModes = checked;
          renderSummary();
        });
      });
      return;
    }

    if (localState.useGroups && localState.groupResult) {
      const gr = localState.groupResult;
      const insight = explainGroupComparison(gr, unit);
      const ov = gr.contourOverlap;
      const lrt = (gr.groups.length >= 3 && gr.overallLrt) ? gr.overallLrt : gr.lrt;
      const rCI = gr.b10RatioCI;
      const pair = gr.pairwise?.[0];
      const isOmnibus = gr.groups.length >= 3 && Boolean(gr.overallLrt);
      const hasSig = isOmnibus
        ? Boolean(gr.overallLrt.significant)
        : !gr.sameDistribution
        ? (gr.significantPairCount > 0)
        : Boolean(lrt?.significant || ov === false);
      const badge = hasSig
        ? '<span class="ab-badge ab-diff">통계적 유의차 있음</span>'
        : (!gr.sameDistribution
          ? '<span class="ab-badge ab-same">개별 분포 비교 (LRT 미적용)</span>'
          : '<span class="ab-badge ab-same">신뢰영역 중첩 / 미확정</span>');

      const grDistLabel = gr.sameDistribution ? (DIST_LABELS[gr.distribution] || gr.distribution) : '그룹별 개별 분포';
      sumEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.7rem">
          <h3 class="section-title" style="margin:0">그룹(A/B) 수명 비교 — ${escHtml(grDistLabel)}</h3>
          <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
            ${renderConfidenceBar('sum-res', localState.confidence)}
            ${badge}
          </div>
        </div>
        ${renderMetricStrip([
          { label: isOmnibus ? '전체 Omnibus LRT p' : '우도비 검정 (LRT p)', value: lrt ? (lrt.pValue < 0.0001 ? '< 0.0001' : lrt.pValue.toFixed(4)) : '—', tone: lrt?.significant ? 'success' : 'warning', sub: lrt ? `D=${lrt.stat.toFixed(2)}, df=${lrt.df}` : '' },
          isOmnibus
            ? { label: '유의한 쌍 (Holm 보정)', value: `${gr.significantPairCount ?? 0} / ${gr.pairwise.length}쌍`, tone: 'accent', sub: `${gr.groups.length}개 그룹 전체 비교` }
            : { label: pair ? `B10 배수 (${pair.groupB}/${pair.groupA})` : 'B10 개선 배수', value: pair?.b10Ratio ? `${pair.b10Ratio.toFixed(2)}배` : '—', tone: 'accent', sub: rCI ? `${Math.round(gr.confidence * 100)}% CI: ${rCI[0].toFixed(2)}~${rCI[1].toFixed(2)}` : '' },
          { label: 'Contour 겹침', value: isOmnibus ? (gr.significantPairCount > 0 ? '일부 분리' : '중첩') : (ov === false ? '분리됨' : ov === true ? '겹침' : '—') },
        ])}
        ${renderInsightCard(insight, 'ab-compare')}
        <div class="seg-tabs">
          <button type="button" class="seg-btn active" data-pane="cdf">비교표 · F(t) 곡선</button>
          <button type="button" class="seg-btn" data-pane="prob">확률지 오버레이</button>
          <button type="button" class="seg-btn" data-pane="contour">Contour 겹침 검정</button>
        </div>
        <div class="seg-pane active" data-pane="cdf">
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table data-export-table="ab-comparison.csv">
              <thead><tr><th>그룹</th><th>B10 (${Math.round(gr.confidence * 100)}% ${gr.ciSided === 'one_lower' ? '단측 LCB' : 'CI'})</th><th>MTTF</th><th>데이터</th></tr></thead>
              <tbody>${gr.groups.map(g => {
                const b10 = g.result.bxLife?.B10;
                const dNote = !gr.sameDistribution ? ` <span class="muted-text" style="font-size:0.72rem">(${escHtml(DIST_LABELS[g.result.distribution] || g.result.distribution)})</span>` : '';
                return `<tr>
                  <td><strong>${escHtml(g.name)}</strong>${dNote}</td>
                  <td>${b10 ? `${fmtNum(b10.estimate, 1)} ${fmtBoundCell(b10.lower, b10.upper, 1, gr.ciSided)}` : '—'}</td>
                  <td>${fmtNum(g.result.mttf, 1)}</td>
                  <td>${g.result.dataSummary.nFailures}F / ${g.result.dataSummary.nCensored}C</td>
                </tr>`;
              }).join('')}</tbody>
            </table>
          </div>
          ${gr.parallelismLRT?.available ? `<div class="info-box ${gr.parallelismLRT.parallel ? 'success' : 'warning'}" style="margin-bottom:0.7rem;font-size:0.8rem"><span><strong>형상모수(${gr.parallelismLRT.shapeSymbol}) 평행성 검정:</strong> ${gr.parallelismLRT.parallel ? `✓ 고장 메커니즘 동일 확인 (공통 ${gr.parallelismLRT.shapeSymbol}=${gr.parallelismLRT.commonShape.toFixed(3)}, ` : `⚠ 그룹 간 기울기 차이 감지 (`}${gr.parallelismLRT.pValue < 0.0001 ? 'p < 0.0001' : `p = ${gr.parallelismLRT.pValue.toFixed(4)}`})</span></div>` : ''}
          ${gr.pairwise && gr.pairwise.length >= 1 ? `
          <h4 class="chart-title" style="margin-top:0.4rem">${gr.pairwise.length > 1 ? `전체 쌍별 비교 (${gr.pairwise.length}쌍)` : '쌍별 통계 검정 (모수 LRT · 비모수 Log-Rank · 우위 확률)'}</h4>
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table data-export-table="ab-pairwise.csv">
              <thead><tr><th>비교 쌍</th><th>LRT p</th>${gr.pairwise.length > 1 ? '<th>Holm p</th>' : ''}<th>Log-Rank p</th><th>Wilcoxon p</th><th>P(T_B&gt;T_A)</th><th>B10 배수 (${Math.round(gr.confidence * 100)}% CI)</th><th>판정</th></tr></thead>
              <tbody>${gr.pairwise.map(pw => {
                const fP = (v) => Number.isFinite(v) ? (v < 0.0001 ? '< 0.0001' : v.toFixed(4)) : '—';
                const ratioTxt = pw.b10Ratio
                  ? `${pw.b10Ratio.toFixed(2)}배${pw.b10RatioCI ? ` ${fmtCI(pw.b10RatioCI[0], pw.b10RatioCI[1], 2)}` : ''}`
                  : '—';
                const probTxt = Number.isFinite(pw.probBGreaterA) ? `${(pw.probBGreaterA * 100).toFixed(1)}%` : '—';
                const verdict = ((pw.lrt?.significantAdjusted ?? pw.lrt?.significant) || pw.contourOverlap === false || (!pw.lrt && pw.ratioSignificant)) ? '유의차' : '중첩';
                return `<tr>
                  <td class="nowrap-cell"><strong>${escHtml(pw.groupA)} vs ${escHtml(pw.groupB)}</strong></td>
                  <td class="nowrap-cell">${fP(pw.lrt?.pValue)}</td>
                  ${gr.pairwise.length > 1 ? `<td class="nowrap-cell">${fP(pw.lrt?.pAdjusted)}</td>` : ''}
                  <td class="nowrap-cell">${fP(pw.logRank?.pValue)}</td>
                  <td class="nowrap-cell">${fP(pw.wilcoxon?.pValue)}</td>
                  <td class="nowrap-cell">${probTxt}</td>
                  <td class="nowrap-cell">${ratioTxt}</td>
                  <td class="nowrap-cell">${verdict}</td>
                </tr>`;
              }).join('')}</tbody>
            </table>
          </div>` : ''}
          <div class="chart-container" style="height:250px"><canvas id="ab-cdf"></canvas></div>
        </div>
        <div class="seg-pane" data-pane="prob">
          ${gr.sameDistribution
            ? `<div class="chart-container" style="height:290px"><canvas id="ab-prob"></canvas></div>`
            : `<div class="empty-state" style="padding:1.5rem"><div>서로 다른 분포가 선택되어 확률지 축 눈금이 다릅니다.</div><button type="button" class="btn btn-secondary btn-sm js-ab-unify" style="margin-top:0.65rem">공통 분포(Weibull 2P)로 맞추기</button></div>`}
        </div>
        <div class="seg-pane" data-pane="contour">
          ${gr.sameDistribution
            ? `<div class="chart-container" style="height:290px"><canvas id="ab-contour"></canvas></div>`
            : `<div class="empty-state" style="padding:1.5rem"><div>서로 다른 분포가 선택되어 모수 공간 Contour 겹침 검정을 표시할 수 없습니다.</div><button type="button" class="btn btn-secondary btn-sm js-ab-unify" style="margin-top:0.65rem">공통 분포(Weibull 2P)로 맞추기</button></div>`}
        </div>
        <div style="display:flex;gap:0.5rem;margin-top:0.9rem;flex-wrap:wrap">
          <button type="button" id="ab-go-charts" class="btn btn-primary btn-sm" style="flex:1">곡선 및 확률지 →</button>
          <button type="button" id="ab-go-adv" class="btn btn-secondary btn-sm" style="flex:1">JMP CI · Contour →</button>
          <button type="button" id="ab-go-calc" class="btn btn-secondary btn-sm" style="flex:1">다중 Bx 계산기 →</button>
        </div>
      `;
      bindConfidenceBar(sumEl, 'sum-res', (num) => {
        localState.confidence = clampConfidence(num);
        const cIn = body.querySelector('#ana-conf');
        if (cIn) cIn.value = String(localState.confidence);
        run(true);
      });
      sumEl.querySelectorAll('.js-ab-unify').forEach(btn => {
        btn.addEventListener('click', () => {
          localState.perGroupDistMode = false;
          localState.selectedDist = 'weibull';
          run(true);
        });
      });
      sumEl.querySelector('#ab-go-charts')?.addEventListener('click', () => {
        flushGrid();
        localState.subTab = 'charts';
        if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
        renderShell(shellContainer, ctx);
      });
      sumEl.querySelector('#ab-go-adv')?.addEventListener('click', () => {
        flushGrid();
        localState.subTab = 'advanced';
        if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
        renderShell(shellContainer, ctx);
      });
      sumEl.querySelector('#ab-go-calc')?.addEventListener('click', () => {
        flushGrid();
        localState.subTab = 'calculator';
        if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
        renderShell(shellContainer, ctx);
      });
      bindCommonInteractions(sumEl);
      initSegmentTabs(sumEl, () => Charts.resizeAll());
      Charts.drawMultiGroupCDF('ab-cdf', gr.groups, unit);
      if (gr.sameDistribution) {
        Charts.drawMultiGroupProbPlot('ab-prob', gr.groups, DIST_LABELS[gr.distribution] || gr.distribution, unit);
        Charts.drawMultiGroupContour('ab-contour', gr.groups);
      }
      return;
    }

    const r = localState.result;
    if (!r) return;
    const insight = explainLifeAnalysis(r, unit);
    const b10 = r.bxLife?.B10;
    const ciTag = r.ciMethod === 'likelihood' ? 'LR' : 'Wald';

    const compRows = r.comparison.map(c => {
      const sel = c.dist === r.distribution;
      const adt = c.adTest;
      let adCell = '<span class="muted-text" style="font-size:0.72rem">—</span>';
      if (adt) {
        if (adt.pValue !== null && Number.isFinite(adt.pValue)) {
          const pTxt = adt.pValue < 0.001 ? '< 0.001' : adt.pValue.toFixed(3);
          const cls = adt.status === 'pass' ? 'goal-pass' : (adt.status === 'warn' ? 'goal-warn' : 'goal-fail');
          adCell = `<span class="goal-badge ${cls}" style="padding:0.08rem 0.4rem;font-size:0.7rem">${escHtml(adt.label)} (${pTxt})</span>`;
        } else {
          adCell = `<span class="muted-text" style="font-size:0.72rem">${escHtml(adt.label || '중단 포함')}</span>`;
        }
      }
      return `<tr class="js-pick-dist${sel ? ' row-selected' : ''}" data-dist="${escHtml(c.dist)}" style="cursor:pointer">
        <td><strong>${escHtml(DIST_LABELS[c.dist] || c.dist)}</strong>${c.best ? ' <span class="badge-star">최적</span>' : ''}${sel ? ' <span class="badge-sel">선택</span>' : ''}</td>
        <td>${fmtNum(c.aic_c, 2)}</td>
        <td>${fmtNum(c.bic, 2)}</td>
        <td>${fmtNum(c.ad, 4)}</td>
        <td class="nowrap-cell">${adCell}</td>
        <td>${fmtNum(c.minus2ll, 2)}</td>
      </tr>`;
    }).join('');
    const mt = r.modelTests;
    const modelTestsHtml = (mt?.weibull3pVs2p || mt?.mixtureVs2p) ? `
      <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.55rem;font-size:0.75rem">
        ${mt.weibull3pVs2p ? `<span class="info-pill"><strong>Weibull 3P vs 2P (경계보정 LRT):</strong> D=${mt.weibull3pVs2p.stat.toFixed(2)}, p=${mt.weibull3pVs2p.pValue < 0.0001 ? '<0.0001' : mt.weibull3pVs2p.pValue.toFixed(4)} (${escHtml(mt.weibull3pVs2p.label)})</span>` : ''}
        ${mt.mixtureVs2p ? `<span class="info-pill"><strong>Mixture vs 2P:</strong> ΔBIC=${mt.mixtureVs2p.deltaBIC.toFixed(2)} (${escHtml(mt.mixtureVs2p.label)})</span>` : ''}
      </div>` : '';

    const targetVal = parseFloat(localState.targetB10);
    let goalBadge = '';
    let gateHint = '';
    if (b10 && Number.isFinite(targetVal) && targetVal > 0) {
      if (Number.isFinite(b10.lower) && b10.lower >= targetVal) {
        goalBadge = `<span class="goal-badge goal-pass">PASS · 목표 B10 충족</span>`;
      } else if (b10.estimate >= targetVal) {
        goalBadge = `<span class="goal-badge goal-warn">조건부 주의 · 하한 미달</span>`;
        gateHint = r.ciSided === 'one_lower'
          ? `점추정(${fmtNum(b10.estimate, 1)}${unitShort})은 충족하나 단측 신뢰하한(LCB)이 목표(${fmtNum(targetVal, 1)}${unitShort})에 미달합니다. 추가 시료 확보(Weibull Bx 탭) 또는 시험시간 연장을 검토하세요.`
          : `점추정(${fmtNum(b10.estimate, 1)}${unitShort})은 충족하나 신뢰하한이 목표(${fmtNum(targetVal, 1)}${unitShort})에 미달합니다. 단측 LCB 전환 또는 추가 시료 확보(Weibull Bx 탭)를 검토하세요.`;
      } else {
        goalBadge = `<span class="goal-badge goal-fail">FAIL · 목표 B10 미달</span>`;
        gateHint = `추정 B10이 목표(${fmtNum(targetVal, 1)}${unitShort})에 미달합니다. 설계/공정 수명 개선 또는 고장모드 분리가 필요합니다.`;
      }
    }
    const betaBadge = (r.distribution === 'weibull' || r.distribution === 'weibull3p') ? renderBetaBadge(r.params?.beta) : '';
    const badgesBar = (betaBadge || goalBadge)
      ? `<div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin:-0.35rem 0 0.65rem">${betaBadge}${goalBadge}</div>${gateHint ? `<div class="muted-text" style="font-size:0.75rem;margin:-0.35rem 0 0.6rem">${escHtml(gateHint)}</div>` : ''}`
      : '';
    const rateHorizon = Number.isFinite(targetVal) && targetVal > 0
      ? targetVal
      : (unit === '시간' && r.mttf < 4380 && b10?.estimate > 0 ? Math.max(1, Math.round(b10.estimate)) : null);
    const rateRes = computeReliabilityRates(
      (t) => customCalculate(r, [{ type: 'Probability', value: t }], { ciMethod: 'wald' })[0]?.result,
      unit,
      rateHorizon
    );
    const fitTrans = rateRes?.hasHourBasis ? formatFITTranslation(rateRes.afrPct) : '';
    const rateStripHtml = rateRes ? `
      <div class="std-rate-strip">
        <span>${fmtNum(rateRes.horizon, 0)}${escHtml(unitShort)} 누적: <strong>${fmtNum(rateRes.ppm, 0)} ppm</strong></span>
        ${rateRes.hasHourBasis ? `<span>연간 AFR: <strong>${rateRes.afrPct.toFixed(3)}%</strong>${fitTrans ? ` <span class="muted-text">(${escHtml(fitTrans)})</span>` : ''}</span>` : ''}
        ${rateRes.avgFit !== null ? `<span>등가 평균 FIT: <strong>${fmtNum(rateRes.avgFit, 1)} FIT</strong></span>` : ''}
        <span class="rate-note">${rateRes.hasHourBasis ? (r.distribution === 'exponential' ? '일정 고장률' : '기준 구간 평균 등가') : '연간 사용량 미지정 — AFR·FIT 생략 (시간·일·월 단위 전환 시 표시)'}</span>
      </div>` : '';
    const estBadgeHtml = r.estimationMethod && r.estimationMethod !== 'mle'
      ? `<div class="info-box info" style="margin:-0.25rem 0 0.6rem;font-size:0.78rem"><span><strong>추정법:</strong> ${escHtml(r.estimationLabel || r.estimationMethod)}${r.estimationNote ? ` — ${escHtml(r.estimationNote)}` : ''} · 신뢰구간(CI)·적합도(AICc)는 표준 MLE 기준입니다.</span></div>`
      : '';
    const smallSampleLrHtml = (r.dataSummary.nFailures < 5 && r.ciMethod === 'wald' && ['weibull', 'lognormal', 'normal', 'exponential'].includes(r.distribution))
      ? `<div style="margin:-0.2rem 0 0.6rem"><button type="button" id="ana-switch-lr" class="btn btn-secondary btn-xs" style="border-color:var(--accent-color);color:var(--accent-color)">소표본 (r=${r.dataSummary.nFailures}) → Profile LR CI로 전환 (권장)</button></div>`
      : '';
    const b10Trans = b10?.estimate ? formatLifeTranslation(b10.estimate, unit) : '';
    const auditHtml = renderAuditMeta([
      `제외 체크 행: ${localState.lastExcludedCount || 0}건`,
      ...((r.dataSummary?.invalidDroppedCount || localState.lastInvalidDroppedCount || 0) > 0
        ? [`입력 오류 자동 제외: ${r.dataSummary?.invalidDroppedCount || localState.lastInvalidDroppedCount}행`]
        : []),
      `추정법: ${r.estimationLabel || '표준 MLE'}`,
      `적용 CI: ${Math.round(r.confidence * 100)}% ${r.ciSided === 'one_lower' ? '단측 LCB' : '양측'} (${ciTag === 'LR' ? 'Profile LR' : 'Wald'})`,
      `적합 후보 분포: ${r.comparison.length}종`,
    ]);

    const handoffNoteHtml = localState.handoffNote
      ? `<div class="info-box warning" id="ana-handoff-note" style="display:flex;align-items:flex-start;justify-content:space-between;gap:0.65rem;margin-bottom:0.65rem;font-size:0.8rem">
          <span><strong>안내 · 근사 데이터:</strong> ${escHtml(localState.handoffNote)}</span>
          <button type="button" id="ana-handoff-note-close" class="btn btn-secondary btn-xs" style="flex-shrink:0">닫기</button>
        </div>`
      : '';

    sumEl.innerHTML = `
      ${handoffNoteHtml}
      <div style="display:flex;justify-content:flex-end;margin-bottom:0.55rem">${renderConfidenceBar('sum-res', localState.confidence)}</div>
      ${renderMetricStrip([
        { label: '선택 분포', value: DIST_LABELS_SHORT[r.distribution] || r.distribution, sub: DIST_LABELS_SUB[r.distribution] || '', tone: 'accent' },
        {
          label: `B10 (${Math.round(r.confidence * 100)}% ${r.ciSided === 'one_lower' ? '단측 ' : ''}${ciTag}${r.ciSided === 'one_lower' ? ' LCB' : ''})`,
          value: b10 ? `${fmtNum(b10.estimate, 1)} ${unitShort}` : '—',
          tone: 'success',
          sub: b10 ? fmtBoundCell(b10.lower, b10.upper, 1, r.ciSided) : '',
          sub2: b10Trans || '',
        },
        { label: 'MTTF', value: `${fmtNum(r.mttf, 1)} ${unitShort}`, sub: `F(MTTF) = ${fmtPct(r.mttfF, 1)}` },
        { label: '데이터 구성', value: `${r.dataSummary.nFailures}F / ${r.dataSummary.nCensored}C` },
      ])}
      ${badgesBar}
      ${smallSampleLrHtml}
      ${estBadgeHtml}
      ${rateStripHtml}
      ${renderInsightCard(insight, 'life')}
      <div class="seg-tabs">
        <button type="button" class="seg-btn active" data-pane="comp">분포 적합도 비교</button>
        <button type="button" class="seg-btn" data-pane="km">Kaplan-Meier 실측표</button>
        <button type="button" class="seg-btn" data-pane="formula">수식</button>
      </div>
      <div class="seg-pane active" data-pane="comp">
        <div class="table-wrapper">
          <table data-export-table="life-distribution-comparison.csv">
            <thead><tr><th>분포 (행 클릭으로 변경)</th><th>${termHelp('AICc ↓', '표본 크기를 보정한 정보량 기준입니다. 값이 작을수록 적합도가 높습니다.')}</th><th>BIC ↓</th><th>${termHelp('수정 AD ↓', 'Anderson-Darling 적합도 통계량(꼬리 가중). 작을수록 적합합니다.')}</th><th>${termHelp('AD p-value', '완전 데이터에만 Stephens 근사 p-value를 제공합니다. 관측중단 포함 시 AICc 기준으로 판단합니다.')}</th><th>-2LL</th></tr></thead>
            <tbody>${compRows}</tbody>
          </table>
        </div>
        ${modelTestsHtml}
      </div>
      <div class="seg-pane" data-pane="km">
        <div class="table-wrapper">
          <table data-export-table="kaplan-meier.csv">
            <thead><tr><th>시점 (${escHtml(unitShort)})</th><th>위험집합</th><th>고장</th><th>중단(시점)</th><th>생존율 R(t)</th><th>불신뢰도 F(t)</th><th>Greenwood SE</th></tr></thead>
            <tbody>${(r.kaplanMeier?.rows || []).length > 0
              ? r.kaplanMeier.rows.map(kmr => `<tr>
                  <td class="nowrap-cell">${fmtNum(kmr.t, 2)}</td>
                  <td class="nowrap-cell">${kmr.atRisk}</td>
                  <td class="nowrap-cell">${kmr.failures}</td>
                  <td class="nowrap-cell">${kmr.censoredAtT}</td>
                  <td class="nowrap-cell"><strong>${fmtPct(kmr.survival, 2)}</strong></td>
                  <td class="nowrap-cell">${fmtPct(kmr.cdf, 2)}</td>
                  <td class="nowrap-cell">${fmtNum(kmr.se, 4)}</td>
                </tr>`).join('')
              : `<tr><td colspan="7" class="muted-text">정확 고장 시점이 없는 구간/좌측 관측중단 전용 데이터입니다.</td></tr>`}</tbody>
          </table>
        </div>
      </div>
      <div class="seg-pane" data-pane="formula">
        <div class="formula-section">${buildLifeDerivationLatex(r)}</div>
      </div>
      <div class="ana-action-grid">
        <button type="button" id="ana-go-charts" class="btn btn-primary btn-sm">곡선 및 확률지 →</button>
        <button type="button" id="ana-go-adv" class="btn btn-secondary btn-sm">JMP CI · Contour →</button>
        <button type="button" id="ana-go-calc" class="btn btn-secondary btn-sm">Bx · 잔여수명 계산기 →</button>
        ${(r.distribution === 'weibull' || r.distribution === 'weibull3p') ? `<button type="button" id="ana-to-wbx" class="btn btn-secondary btn-sm">추정 β로 Bx 계획 →</button>` : ''}
        ${((r.distribution === 'weibull' && r.params?.beta < 1) || r.distribution === 'weibull_mixture') ? `<button type="button" id="ana-go-burnin" class="btn btn-secondary btn-sm">번인 최적 시간 계산 →</button>` : ''}
        ${['weibull', 'exponential', 'lognormal'].includes(r.distribution) ? `<button type="button" id="ana-to-rbd" class="btn btn-secondary btn-sm">RBD 블록 추가 →</button>` : ''}
      </div>
      ${(() => {
        const obsForInf = toObservationRows(localState.rawRows, localState.dataMode, false).single;
        const inf = computeInfluenceB10(obsForInf, r, { estimationMethod: localState.estimationMethod });
        if (!inf.checked || !inf.hasSensitive) return '';
        return `<details class="accordion-details" style="margin-top:0.75rem">
          <summary class="accordion-summary">⚠ 결과에 큰 영향을 주는 데이터 ${inf.items.length}건 감지 — 펼치기</summary>
          <div class="accordion-content">
            <ul style="margin:0;padding-left:1.1rem;font-size:0.8rem;line-height:1.55">
              ${inf.items.map(it => `<li>${it.rowNo}번 행(시간 ${fmtNum(it.time, 1)}${escHtml(unitShort)}) 제외 시 B10이 <strong>${it.deltaPct >= 0 ? '+' : ''}${it.deltaPct.toFixed(1)}%</strong> 변동 (${fmtNum(it.b10Without, 1)}${escHtml(unitShort)})</li>`).join('')}
            </ul>
          </div>
        </details>`;
      })()}
      ${auditHtml}
    `;
    bindConfidenceBar(sumEl, 'sum-res', (num) => {
      localState.confidence = clampConfidence(num);
      const cIn = body.querySelector('#ana-conf');
      if (cIn) cIn.value = String(localState.confidence);
      run(true);
    });
    sumEl.querySelector('#ana-handoff-note-close')?.addEventListener('click', () => {
      localState.handoffNote = null;
      sumEl.querySelector('#ana-handoff-note')?.remove();
    });
    sumEl.querySelector('#ana-switch-lr')?.addEventListener('click', () => {
      localState.ciMethod = 'likelihood';
      const ciSel = body.querySelector('#ana-cimethod');
      if (ciSel) ciSel.value = 'likelihood';
      showToast('소표본 정확도 향상을 위해 Profile LR CI로 전환했습니다.');
      run(true);
    });
    bindCommonInteractions(sumEl);
    initSegmentTabs(sumEl, (paneId) => {
      if (paneId === 'formula') renderKaTeX(sumEl);
    });
    sumEl.querySelectorAll('.js-pick-dist').forEach(tr => {
      tr.addEventListener('click', () => {
        localState.selectedDist = tr.dataset.dist;
        run(true);
      });
    });
    sumEl.querySelector('#ana-go-charts').addEventListener('click', () => {
      flushGrid();
      localState.subTab = 'charts';
      if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
      renderShell(shellContainer, ctx);
    });
    sumEl.querySelector('#ana-go-adv').addEventListener('click', () => {
      flushGrid();
      localState.subTab = 'advanced';
      if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
      renderShell(shellContainer, ctx);
    });
    sumEl.querySelector('#ana-go-calc').addEventListener('click', () => {
      flushGrid();
      localState.subTab = 'calculator';
      if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
      renderShell(shellContainer, ctx);
    });
    sumEl.querySelector('#ana-to-wbx')?.addEventListener('click', () => {
      ctx.navigateTo('planning', 'weibull_bx', {
        fromLife: {
          beta: r.params?.beta,
          targetLife: b10?.estimate,
          confidence: localState.confidence,
          testTime: Number.isFinite(b10?.estimate) && b10.estimate > 0 ? Math.round(b10.estimate) : undefined,
        },
      });
    });
    sumEl.querySelector('#ana-go-burnin')?.addEventListener('click', () => {
      flushGrid();
      localState.subTab = 'burnin';
      if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
      renderShell(shellContainer, ctx);
    });
    sumEl.querySelector('#ana-to-rbd')?.addEventListener('click', () => {
      const p = r.params || {};
      const block = { name: `수명분석 (${DIST_LABELS_SHORT[r.distribution] || r.distribution})`, distribution: r.distribution };
      if (r.distribution === 'weibull') { block.eta = p.alpha; block.beta = p.beta; }
      else if (r.distribution === 'exponential') { block.mttf = r.mttf; }
      else if (r.distribution === 'lognormal') { block.mu = p.mu; block.sigma = p.sigma; }
      ctx.navigateTo('system', 'rbd', { addBlock: block });
    });
  };

  const run = (readGrid = true) => {
    const errEl = body.querySelector('#ana-err');
    clearInlineError(errEl);
    try {
      if (readGrid) {
        const data = readRowsFromGrid().map(r => r.slice());
        localState.rawRows = data;
        localState.rowsByType[getBufferKey(localState.inputType)] = data;
      }
      const confIn = body.querySelector('#ana-conf');
      const confRaw = parseFloat(confIn.value);
      localState.confidence = clampConfidence(confIn.value);
      if (Number.isFinite(confRaw) && confRaw !== localState.confidence) {
        showToast(`신뢰수준은 50% ~ 99.9% 범위로 보정되었습니다 (${localState.confidence}%).`);
      }
      confIn.value = String(localState.confidence);
      localState.ciMethod = body.querySelector('#ana-cimethod').value;
      const sidedEl = body.querySelector('#ana-cisided');
      localState.ciSided = sidedEl ? (sidedEl.value === 'one_lower' ? 'one_lower' : 'two') : localState.ciSided;
      localState.estimationMethod = body.querySelector('#ana-estmethod')?.value || localState.estimationMethod;
      localState.targetB10 = (body.querySelector('#ana-target-b10')?.value ?? '').trim();
      const advSumPre = body.querySelector('#ana-adv-sum');
      if (advSumPre) advSumPre.textContent = advSummaryText();
      const { single, groups, excludedCount, invalidDroppedCount } = toObservationRows(localState.rawRows, localState.dataMode, localState.useGroups);
      localState.lastExcludedCount = excludedCount;
      localState.lastInvalidDroppedCount = invalidDroppedCount;

      localState.weibayesResult = null;
      if (localState.dataMode === 'competing') {
        const prevActive = new Set(localState.activeModes || []);
        localState.competingResult = analyzeCompetingRisks(single, {
          distribution: localState.selectedDist === 'auto' ? 'weibull' : localState.selectedDist,
          confidence: localState.confidence / 100,
          ciMethod: localState.ciMethod,
          ciSided: localState.ciSided,
        });
        const validDefaults = localState.competingResult.activeDefault;
        const kept = validDefaults.filter(m => prevActive.has(m));
        localState.activeModes = kept.length > 0 ? kept : validDefaults.slice();
        localState.groupResult = null;
        localState.result = localState.competingResult.modes.find(m => m.estimable)?.result || null;
      } else if (localState.useGroups) {
        if (Object.keys(groups).length < 2) {
          throw new Error('다중 그룹 비교에는 2개 이상의 서로 다른 그룹명이 필요합니다. 그룹 열에 2개 이상(예: A, B) 입력하거나 일반 수명 탭을 사용하세요.');
        }
        localState.competingResult = null;
        localState.groupResult = compareGroups(groups, {
          distribution: localState.selectedDist === 'auto' ? 'weibull' : localState.selectedDist,
          perGroupDistributions: localState.perGroupDistMode ? localState.perGroupDists : null,
          confidence: localState.confidence / 100,
          ciMethod: localState.ciMethod,
          ciSided: localState.ciSided,
        });
        localState.result = localState.groupResult.groups[0].result;
      } else {
        localState.competingResult = null;
        localState.groupResult = null;
        const hasFail = single.some(o => o.event === 'F' || o.type === 'left' || o.type === 'interval');
        if (!hasFail && single.some(o => o.event === 'C' || o.type === 'right')) {
          localState.result = null;
          localState.weibayesResult = analyzeWeibayes(single, {
            beta: localState.weibayesBeta,
            confidence: localState.confidence / 100,
          });
        } else {
          localState.result = analyze(single, {
            distribution: localState.selectedDist,
            confidence: localState.confidence / 100,
            ciMethod: localState.ciMethod,
            ciSided: localState.ciSided,
            estimationMethod: localState.estimationMethod,
          });
          if (localState.result?.dataSummary) {
            localState.result.dataSummary.invalidDroppedCount = invalidDroppedCount;
          }
        }
      }
      localState.lastFittedRows = localState.rawRows.map(row => row.slice());
      localState.isDirty = false;
      const dirtyEl = body.querySelector('#ana-dirty-badge');
      if (dirtyEl) dirtyEl.style.display = 'none';
      anaStaleGuard?.clearStale();
      if (excludedCount > 0) {
        showToast(`제외 체크된 ${excludedCount}개 행을 건너뛰고 분석했습니다.`);
      }
      renderSummary();
    } catch (e) {
      localState.result = null;
      localState.weibayesResult = null;
      localState.groupResult = null;
      localState.competingResult = null;
      localState.activeModes = null;
      localState.lastFittedRows = localState.rawRows.map(row => row.slice());
      localState.isDirty = false;
      const dirtyEl = body.querySelector('#ana-dirty-badge');
      if (dirtyEl) dirtyEl.style.display = 'none';

      const resetToTypeSample = () => {
        const curMeta = INPUT_TYPES[localState.inputType] || INPUT_TYPES.standard;
        const defKey = (localState.inputType === 'group' && localState.groupFormat === 'interval')
          ? 'group_interval'
          : curMeta.defaultSample;
        const sample = SAMPLES[defKey];
        localState.sampleKey = defKey;
        localState.selectedDist = 'auto';
        resetGroupViewState();
        resetCalcTimeState();
        const copied = sample.rows.map(r => r.slice());
        localState.rowsByType[getBufferKey(localState.inputType)] = copied;
        localState.rawRows = copied;
        initGrid(localState.rawRows);
        run(false);
      };

      const sumEl = body.querySelector('#ana-summary');
      if (sumEl) {
        sumEl.innerHTML = `
          <div class="ana-empty-guide">
            <div class="ana-empty-badge" style="color:var(--danger);border-color:rgba(239,68,68,0.35);background:var(--danger-bg)">입력 오류</div>
            <h3 class="section-title" style="margin:0.5rem 0 0.35rem">분석을 완료할 수 없습니다</h3>
            <p class="muted-text" style="margin:0 0 0.85rem;font-size:0.86rem">
              입력 오류로 분석을 완료할 수 없습니다. 좌측 오류 메시지를 확인한 뒤 데이터를 수정하거나 대표 예제로 초기화해 주세요.
            </p>
            <button type="button" id="ana-err-load-sample" class="btn btn-secondary btn-sm">이 유형 대표 예제로 초기화</button>
          </div>`;
        sumEl.querySelector('#ana-err-load-sample')?.addEventListener('click', resetToTypeSample);
      }

      renderInlineError(errEl, e.message, {
        resetLabel: '이 유형 대표 예제로 초기화',
        onReset: resetToTypeSample,
      });
    }
  };

  body.querySelectorAll('.ana-type-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextType = btn.dataset.itype;
      if (nextType === localState.inputType) return;
      flushGrid();
      destroyGrid();
      localState.handoffNote = null;
      syncInputType(nextType);
      renderShell(shellContainer, ctx);
    });
  });
  body.querySelectorAll('.js-gfmt-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextFmt = btn.dataset.gfmt;
      if (nextFmt === localState.groupFormat) return;
      flushGrid();
      destroyGrid();
      syncInputType('group', nextFmt);
      renderShell(shellContainer, ctx);
    });
  });
  body.querySelector('#ana-clear-sheet').addEventListener('click', () => {
    const empty = createEmptyRows(getBufferKey(localState.inputType));
    localState.rowsByType[getBufferKey(localState.inputType)] = empty;
    localState.rawRows = empty;
    localState.lastFittedRows = null;
    localState.selectedDist = 'auto';
    localState.sampleKey = '';
    localState.handoffNote = null;
    resetGroupViewState();
    resetCalcTimeState();
    localState.isDirty = false;
    localState.invalidCellCoords = new Set();
    localState.result = null;
    localState.weibayesResult = null;
    localState.groupResult = null;
    localState.competingResult = null;
    localState.activeModes = null;
    const dirtyEl = body.querySelector('#ana-dirty-badge');
    if (dirtyEl) dirtyEl.style.display = 'none';
    clearInlineError(body.querySelector('#ana-err'));
    initGrid(localState.rawRows);
    renderEmptySummary();
    showToast('입력 시트를 비웠습니다.');
  });
  const syncAdvHeader = () => {
    const advSumEl = body.querySelector('#ana-adv-sum');
    if (advSumEl) advSumEl.textContent = advSummaryText();
  };
  body.querySelector('#ana-cimethod').addEventListener('change', () => {
    localState.ciMethod = body.querySelector('#ana-cimethod').value;
    if (hasValidRows(readRowsFromGrid(), localState.dataMode, localState.useGroups)) run(true);
    else syncAdvHeader();
  });
  body.querySelector('#ana-cisided').addEventListener('change', () => {
    localState.ciSided = body.querySelector('#ana-cisided').value === 'one_lower' ? 'one_lower' : 'two';
    if (hasValidRows(readRowsFromGrid(), localState.dataMode, localState.useGroups)) run(true);
    else syncAdvHeader();
  });
  body.querySelector('#ana-conf').addEventListener('change', () => {
    const confIn = body.querySelector('#ana-conf');
    const confRaw = parseFloat(confIn.value);
    localState.confidence = clampConfidence(confIn.value);
    if (Number.isFinite(confRaw) && confRaw !== localState.confidence) {
      showToast(`신뢰수준은 50% ~ 99.9% 범위로 보정되었습니다 (${localState.confidence}%).`);
    }
    confIn.value = String(localState.confidence);
    if (hasValidRows(readRowsFromGrid(), localState.dataMode, localState.useGroups)) run(true);
    else syncAdvHeader();
  });
  body.querySelector('#ana-estmethod')?.addEventListener('change', (e) => {
    localState.estimationMethod = e.target.value;
    if (hasValidRows(readRowsFromGrid(), localState.dataMode, localState.useGroups)) run(true);
    else syncAdvHeader();
  });
  body.querySelector('#ana-target-b10').addEventListener('change', () => {
    localState.targetB10 = (body.querySelector('#ana-target-b10')?.value ?? '').trim();
    if (hasValidRows(readRowsFromGrid(), localState.dataMode, localState.useGroups)) run(true);
    else syncAdvHeader();
  });
  body.querySelector('#ana-csv-tpl').addEventListener('click', () => {
    const isInt = localState.dataMode === 'interval';
    const isCR = localState.dataMode === 'competing';
    const headers = isInt
      ? [`시작(${unitShort})`, `종료(${unitShort})`, '개수']
      : [`시간(${unitShort})`, '이벤트(F/C)', '개수'];
    if (isCR) headers.push('고장모드');
    else if (localState.useGroups) headers.push('그룹');
    const rawSample = isInt
      ? (localState.useGroups ? SAMPLES.group_interval.rows : SAMPLES.interval.rows)
      : (isCR ? SAMPLES.competing.rows : (localState.useGroups ? SAMPLES.ab_compare.rows : SAMPLES.electronic.rows));
    downloadCSV('rea-life-data-template.csv', headers, rawSample.map(r => r.slice(0, headers.length)));
    showToast('수명 분석 CSV 샘플 양식을 다운로드했습니다.');
  });
  body.querySelector('#ana-sample-sel')?.addEventListener('change', (e) => {
    const sel = e.target;
    const opt = sel.options?.[sel.selectedIndex];
    if (opt) sel.title = opt.textContent || '';
  });
  body.querySelector('#ana-load-sample').addEventListener('click', () => {
    const key = body.querySelector('#ana-sample-sel').value;
    const sample = SAMPLES[key];
    if (!sample) return;
    localState.sampleKey = key;
    localState.handoffNote = null;
    const copied = sample.rows.map(r => r.slice());
    localState.rowsByType[getBufferKey(localState.inputType)] = copied;
    localState.rawRows = copied;
    localState.selectedDist = 'auto';
    localState.invalidCellCoords = new Set();
    resetGroupViewState();
    resetCalcTimeState();
    initGrid(localState.rawRows);
    run(false);
  });
  body.querySelector('#ana-add-row').addEventListener('click', () => {
    if (!_hot) return;
    const cols = _hot.countCols();
    const lastIdx = Math.max(0, _hot.countRows() - 1);
    _hot.alter('insert_row_below', lastIdx, 1);
    const newRow = _hot.countRows() - 1;
    _hot.setDataAtCell(newRow, cols - 1, false, 'loadData');
    const next = _hot.getData().map(r => r.slice());
    localState.rowsByType[getBufferKey(localState.inputType)] = next;
    localState.rawRows = next;
    notifyDraftDirty();
  });
  body.querySelector('#ana-del-row').addEventListener('click', () => {
    if (!_hot || _hot.countRows() <= 1) return;
    _hot.alter('remove_row', _hot.countRows() - 1, 1);
    const next = _hot.getData().map(r => r.slice());
    localState.rowsByType[getBufferKey(localState.inputType)] = next;
    localState.rawRows = next;
    notifyDraftDirty();
  });
  body.querySelector('#ana-date-paste').addEventListener('click', () => {
    const effectiveDateUnit = ['시간', '일', '월'].includes(unit) ? unit : '일';
    openPasteModal({
      title: `날짜 원본 데이터 변환 (변환 단위: ${effectiveDateUnit})`,
      placeholder: '2024-01-10\t2024-04-15\tF\t1\n2024-01-15\t2024-06-20\tF\t1\n2024-02-01\t2024-09-01\tC\t3',
      onApply: (text) => {
        const res = convertDateRowsToLife(text, effectiveDateUnit);
        if (res.rows.length === 0) {
          showToast('변환 가능한 유효 날짜 행(시작일, 고장/기준일)이 없습니다.');
          return;
        }
        const targetType = localState.dataMode === 'interval' ? 'standard' : localState.inputType;
        const rows = res.rows.map(r => {
          if (targetType === 'competing') return [r.time, r.event, r.count, r.extra || '미지정', false];
          if (targetType === 'group') return [r.time, r.event, r.count, r.extra || 'A', false];
          return [r.time, r.event, r.count, false];
        });
        const loadedCount = rows.length;
        const copy = rows.map(r => r.slice());
        if (localState.dataMode === 'interval') {
          destroyGrid();
          syncInputType('standard');
          localState.handoffNote = null;
          localState.sampleKey = '';
          localState.selectedDist = 'auto';
          localState.invalidCellCoords = new Set();
          localState.rowsByType.standard = copy;
          localState.rawRows = copy;
          showToast(`${loadedCount}개 날짜 행을 ${effectiveDateUnit} 단위로 변환해 일반 수명 탭에 분석했습니다.${res.skippedCount > 0 ? ` (${res.skippedCount}행 스킵)` : ''}`);
          renderShell(shellContainer, ctx);
          return;
        }
        localState.handoffNote = null;
        localState.sampleKey = '';
        localState.selectedDist = 'auto';
        localState.invalidCellCoords = new Set();
        localState.rowsByType[getBufferKey(localState.inputType)] = copy;
        localState.rawRows = copy;
        resetCalcTimeState();
        initGrid(copy);
        showToast(`${loadedCount}개 날짜 행을 ${effectiveDateUnit} 단위로 변환해 분석했습니다.${res.skippedCount > 0 ? ` (${res.skippedCount}행 스킵)` : ''}`);
        run(false);
      },
    });
  });
  body.querySelector('#ana-paste-top')?.addEventListener('click', () => body.querySelector('#ana-paste')?.click());
  body.querySelector('#ana-paste').addEventListener('click', () => {
    openPasteModal({
      title: '수명 데이터 붙여넣기',
      placeholder: localState.dataMode === 'interval' ? '0\t100\t3\n100\t200\t7\n200\t*\t10' : '120\tF\t1\n180\tF\t1\n300\tC\t2',
      onApply: (text) => {
        const parsed = parseTabularText(text);
        if (parsed.rows.length > 0 && _hot) {
          const exIdx = getExcludeColIdx(localState.dataMode, localState.useGroups);
          const copy = parsed.rows.map(r => {
            const next = r.slice();
            while (next.length <= exIdx) next.push(next.length === exIdx ? false : '');
            return next;
          });
          const { single } = toObservationRows(copy, localState.dataMode, localState.useGroups);
          const validCount = single.length;
          const droppedCount = copy.length - validCount;
          const badCoords = new Set();
          copy.forEach((row, rIdx) => {
            if (row[exIdx] === true) return;
            const c0 = row[0];
            if (c0 === '' || c0 === null || c0 === undefined) return;
            const tVal = parseNumericCell(c0);
            if (!Number.isFinite(tVal) || (localState.dataMode === 'interval' ? tVal < 0 : tVal <= 0)) {
              badCoords.add(`${rIdx},0`);
            }
          });
          localState.invalidCellCoords = badCoords;
          localState.handoffNote = null;
          localState.sampleKey = '';
          localState.selectedDist = 'auto';
          localState.rowsByType[getBufferKey(localState.inputType)] = copy;
          localState.rawRows = copy;
          resetGroupViewState();
          resetCalcTimeState();
          initGrid(copy);
          if (validCount === 0) {
            showToast(`유효한 데이터 행이 없습니다 (${droppedCount}개 행 제외: 시간 ≤ 0 또는 형식 오류).`);
          } else if (droppedCount > 0) {
            showToast(`유효 ${validCount}개 행을 불러와 분석했습니다 (${droppedCount}개 행 제외: 시간 ≤ 0 또는 형식 오류).`);
          } else {
            showToast(`${validCount}개 행을 불러와 분석했습니다.`);
          }
          run(false);
        }
      },
    });
  });
  body.querySelector('#ana-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || typeof window.XLSX === 'undefined') {
      e.target.value = '';
      return;
    }
    const wb = window.XLSX.read(await file.arrayBuffer());
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const dataOnly = rows.filter(r => r.length >= 2 && Number.isFinite(parseNumericCell(r[0])));
    if (dataOnly.length > 0 && _hot) {
      const exIdx = getExcludeColIdx(localState.dataMode, localState.useGroups);
      const copy = dataOnly.map(r => {
        const next = r.slice();
        while (next.length <= exIdx) next.push(next.length === exIdx ? false : '');
        return next;
      });
      const { single } = toObservationRows(copy, localState.dataMode, localState.useGroups);
      const validCount = single.length;
      const droppedCount = copy.length - validCount;
      localState.handoffNote = null;
      localState.sampleKey = '';
      localState.selectedDist = 'auto';
      localState.invalidCellCoords = new Set();
      localState.rowsByType[getBufferKey(localState.inputType)] = copy;
      localState.rawRows = copy;
      resetGroupViewState();
      resetCalcTimeState();
      initGrid(copy);
      if (validCount === 0) {
        showToast(`${file.name}: 유효한 데이터 행이 없습니다 (${droppedCount}개 행 제외: 시간 ≤ 0 또는 형식 오류).`);
      } else if (droppedCount > 0) {
        showToast(`${file.name}에서 유효 ${validCount}개 행을 불러와 분석했습니다 (${droppedCount}개 행 제외: 시간 ≤ 0 또는 형식 오류).`);
      } else {
        showToast(`${file.name}에서 ${validCount}개 행을 불러와 분석했습니다.`);
      }
      run(false);
    }
    e.target.value = '';
  });
  body.querySelector('#ana-run').addEventListener('click', () => {
    run(true);
    scrollToResultOnMobile(body.querySelector('#ana-summary'));
  });
  anaStaleGuard = bindStaleResultGuard(body, '#ana-run', '#ana-summary', {
    onRun: () => { run(true); },
  });
  bindCommonInteractions(body);
  if (hasValidRows(localState.rawRows, localState.dataMode, localState.useGroups)) {
    run(false);
  } else {
    renderEmptySummary();
  }
}

function renderWeibayesNotice(body, ctx) {
  body.innerHTML = `<div class="glass-card empty-state" style="flex-direction:column;gap:0.75rem">
    <div>무고장(0F) Weibayes 분석 결과는 <strong>1. 데이터 입력 &amp; 요약</strong> 화면에서 보증 하한 수치 및 R<sub>LCB</sub>(t)/F<sub>UCB</sub>(t) 곡선을 확인할 수 있습니다.</div>
    <button type="button" id="wb-go-input" class="btn btn-primary btn-sm">1단계 Weibayes 결과로 돌아가기</button>
  </div>`;
  body.querySelector('#wb-go-input')?.addEventListener('click', () => {
    localState.subTab = 'input';
    if (ctx.syncSubTab) ctx.syncSubTab('analysis', 'input');
    const shell = body.parentElement;
    if (shell) renderShell(shell, ctx);
  });
}

function renderChartsTab(body, ctx) {
  const r = getActiveResult();
  if (!r || !r.plotData) {
    if (localState.weibayesResult) { renderWeibayesNotice(body, ctx); return; }
    body.innerHTML = `<div class="glass-card empty-state">먼저 "1. 데이터 입력 &amp; 요약"에서 분석을 실행해 주세요.</div>`;
    return;
  }
  const unit = ctx.state.unit;
  const targetB10Val = parseFloat(localState.targetB10);
  const targetB10 = Number.isFinite(targetB10Val) && targetB10Val > 0 ? targetB10Val : null;
  if (localState.dataMode === 'competing' && localState.competingResult && localState.crViewScope !== 'mode') {
    const cr = localState.competingResult;
    const activeNames = Array.isArray(localState.activeModes) && localState.activeModes.length > 0
      ? localState.activeModes
      : cr.activeDefault;
    const sysNow = evaluateCompetingSystem(cr.modes, activeNames);
    const grid = sysNow.curve.t;
    const sysPts = grid.map(t => evaluateCompetingSystemAt(cr.modes, activeNames, t));
    const sysPdf = sysPts.map(pt => pt.fPdfSys);
    const sysHf = sysPts.map(pt => pt.hSys);
    const sysCdf = sysPts.map(pt => pt.fSys);
    const sysSf = sysPts.map(pt => pt.rSys);
    body.innerHTML = `
      ${renderContextBarHtml(r, { idPrefix: 'charts', disableConfidence: true, disableConfTitle: '경쟁 위험 전체 시스템(R_sys) 곡선은 점추정 전용입니다.' })}
      <div class="glass-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.65rem;margin-bottom:0.85rem">
          <h3 class="section-title" style="margin:0">경쟁 위험 전체 시스템 R_sys (${escHtml(DIST_LABELS[cr.distribution] || cr.distribution)} · 활성 ${activeNames.length}/${cr.summary.nEstimableModes}개 모드)</h3>
          <span class="muted-text" style="font-size:0.78rem">독립 고장모드 가정: R_sys(t) = ∏ R_k(t), h_sys(t) = ∑ h_k(t) (점추정)</span>
        </div>
        <div style="margin-bottom:1rem">
          <h4 class="chart-title">시스템 F_sys(t) vs 모드별 누적 고장 확률 F_k(t)</h4>
          <div class="chart-container" style="height:290px"><canvas id="ana-prob"></canvas></div>
        </div>
        <div class="grid-2" style="margin-bottom:1rem">
          <div><h4 class="chart-title">시스템 고장밀도 f_sys(t)</h4><div class="chart-container" style="height:250px"><canvas id="ana-pdf"></canvas></div></div>
          <div><h4 class="chart-title">시스템 고장률 h_sys(t)</h4><div class="chart-container" style="height:250px"><canvas id="ana-hf"></canvas></div></div>
        </div>
        <div class="grid-2">
          <div><h4 class="chart-title">시스템 불신뢰도 F_sys(t) (%)</h4><div class="chart-container" style="height:250px"><canvas id="ana-cdf"></canvas></div></div>
          <div><h4 class="chart-title">시스템 신뢰도 R_sys(t) (%)</h4><div class="chart-container" style="height:250px"><canvas id="ana-sf"></canvas></div></div>
        </div>
      </div>
    `;
    bindContextBar(body, 'charts', () => renderChartsTab(body, ctx));
    Charts.drawCompetingRisks('ana-prob', cr, sysNow, unit);
    Charts.drawLifeCurve('ana-pdf', { x: grid, y: sysPdf, label: 'f_sys(t) 시스템 고장밀도', color: '#d97706', unit, yTitle: 'f_sys(t)', clipTailByCdf: true, cdf: sysCdf });
    const hfThemeColor = document.body.getAttribute('data-theme') === 'black' ? '#c084fc' : '#7c3aed';
    Charts.drawLifeCurve('ana-hf', { x: grid, y: sysHf, label: 'h_sys(t) 시스템 고장률', color: hfThemeColor, unit, yTitle: 'h_sys(t)', clipTailByCdf: true, cdf: sysCdf });
    Charts.drawLifeCurve('ana-cdf', { x: grid, y: sysCdf, label: 'F_sys(t) 시스템 불신뢰도', color: '#ef4444', unit, yAsPercent: true, yTitle: 'F_sys(t) (%)', showB10Line: true, targetB10 });
    Charts.drawLifeCurve('ana-sf', { x: grid, y: sysSf, label: 'R_sys(t) 시스템 신뢰도', color: '#16a34a', unit, yAsPercent: true, yTitle: 'R_sys(t) (%)', showB10Line: true, targetB10 });
    return;
  }
  const gctx = getGroupContext();
  const distName = DIST_LABELS[r.distribution] || r.distribution;
  const cPct = Math.round(r.confidence * 100);
  const effectiveMultiCI = localState.showMultiCI === null ? gctx.activeGroups.length <= 2 : Boolean(localState.showMultiCI);

  const supportsCI = gctx.isOverlay
    ? gctx.activeGroups.some(g => g.result.distribution !== 'weibull_mixture')
    : r.distribution !== 'weibull_mixture';
  const isMixtureSingle = !gctx.isOverlay && r.distribution === 'weibull_mixture';

  const ciToggleHtml = gctx.isOverlay
    ? `<label style="display:flex;align-items:center;gap:0.35rem;font-size:0.78rem;cursor:${supportsCI ? 'pointer' : 'not-allowed'};margin:0;white-space:nowrap">
        <input type="checkbox" id="charts-show-multi-ci"${supportsCI && effectiveMultiCI ? ' checked' : ''}${supportsCI ? '' : ' disabled'} style="width:auto">
        다중 ${cPct}% ${localState.ciSided === 'one_lower' ? '단측 ' : ''}CI 밴드
      </label>`
    : `<label style="display:flex;align-items:center;gap:0.35rem;font-size:0.78rem;cursor:${supportsCI ? 'pointer' : 'not-allowed'};margin:0;white-space:nowrap"${isMixtureSingle ? ' title="Mixture(혼합분포)는 신뢰구간 밴드를 지원하지 않아 점추정만 표시합니다."' : ''}>
        <input type="checkbox" id="charts-show-ci"${supportsCI && localState.showProbCI ? ' checked' : ''}${supportsCI ? '' : ' disabled'} style="width:auto">
        ${isMixtureSingle ? 'Mixture(혼합분포) CI 미지원 · 점추정' : `확률지 ${cPct}% ${localState.ciSided === 'one_lower' ? '단측 ' : ''}CI`}
      </label>
      <label style="display:flex;align-items:center;gap:0.35rem;font-size:0.78rem;cursor:pointer;margin:0;white-space:nowrap">
        <input type="checkbox" id="charts-show-km"${localState.showKM ? ' checked' : ''} style="width:auto">
        KM 실측 계단선
      </label>`;

  const showCI = supportsCI && (gctx.isOverlay ? effectiveMultiCI : localState.showProbCI);
  const ciSuffix = showCI ? ` (${cPct}% CI)` : (isMixtureSingle ? ' (점추정)' : '');
  const canOverlayProb = !gctx.isOverlay || gctx.sameDistribution;
  const headerDistTxt = gctx.isOverlay && !gctx.sameDistribution
    ? '그룹별 개별 분포'
    : distName;
  const singleGroupName = gctx.isMulti && !gctx.isOverlay ? gctx.activeSingle.name : null;
  const singleGroupColor = gctx.isMulti && !gctx.isOverlay ? Charts.getGroupColor(gctx.activeSingle.colorIndex) : null;

  Charts.destroyAll();
  const canFourInOne = !gctx.isOverlay && r.comparison?.length >= 2 && (r.dataSummary?.nFailures ?? 0) >= 2 && r.dataSummary?.normalizedObs?.length > 0;
  const fourItemsRaw = canFourInOne && localState.probViewMode === 'four_in_one' ? buildFourInOneProbPlots(r) : [];
  const isFourInOne = canFourInOne && localState.probViewMode === 'four_in_one' && fourItemsRaw.length > 0;
  const fourItems = isFourInOne ? fourItemsRaw : [];
  const probToggleHtml = canFourInOne
    ? `<div class="seg-tabs" style="margin:0">
        <button type="button" class="seg-btn${!isFourInOne ? ' active' : ''}" data-probview="single">단일 확률지</button>
        <button type="button" class="seg-btn${isFourInOne ? ' active' : ''}" data-probview="four_in_one">4분포 한눈에 비교</button>
      </div>`
    : '';

  body.innerHTML = `
    ${renderContextBarHtml(r, { idPrefix: 'charts', extraLeft: ciToggleHtml })}
    <div id="ana-charts-res" class="glass-card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.65rem;margin-bottom:0.85rem">
        <h3 class="section-title" style="margin:0">${escHtml(headerDistTxt)} — ${gctx.isOverlay ? `다중 그룹(${gctx.activeGroups.length}개) 동시 오버레이` : `${singleGroupName ? `[${escHtml(singleGroupName)}] ` : ''}신뢰성 곡선 &amp; 확률지`}</h3>
        ${probToggleHtml}
      </div>
      <div style="margin-bottom:1rem">
        ${isFourInOne
          ? `<div class="grid-2" style="gap:0.9rem">
              ${fourItems.map(it => `
                <div class="glass-card-sm" style="padding:0.65rem 0.75rem;border:1px solid ${it.selected ? 'var(--accent-color)' : 'var(--border-color)'};border-radius:10px">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;margin-bottom:0.35rem;flex-wrap:wrap">
                    <span style="font-size:0.84rem;font-weight:600">${escHtml(DIST_LABELS[it.dist] || it.dist)}${it.best ? ' <span class="badge-star">최적</span>' : ''}${it.selected ? ' <span class="badge-sel">선택</span>' : ''}</span>
                    <div style="display:flex;align-items:center;gap:0.4rem">
                      <span class="muted-text" style="font-size:0.74rem">AICc ${Number.isFinite(it.aicc) ? it.aicc.toFixed(1) : '—'}</span>
                      ${!it.selected ? `<button type="button" class="btn btn-secondary btn-xs js-pick-4in1" data-dist="${escHtml(it.dist)}">선택</button>` : ''}
                    </div>
                  </div>
                  <div class="chart-container" style="height:210px"><canvas id="ana-prob-${escHtml(it.dist)}"></canvas></div>
                </div>`).join('')}
            </div>`
          : `<h4 class="chart-title">확률지 (실제 수명 · 누적고장 % 눈금 — ${termHelp('Median Ranks', 'Benard 근사로 산출한 관측 고장점의 비모수 누적고장 확률 추정치입니다.')}${showCI ? ` · ${cPct}% CI` : (isMixtureSingle ? ' · 점추정' : '')})</h4>
            ${canOverlayProb
              ? `<div class="chart-container" style="height:290px"><canvas id="ana-prob"></canvas></div>`
              : `<div class="empty-state" style="padding:1.5rem">
                  <div>서로 다른 분포가 선택되어 확률지 축 눈금이 다릅니다. 아래 f(t)/h(t)/F(t)/R(t) 곡선은 정상 비교됩니다.</div>
                  <button type="button" id="charts-unify-dist" class="btn btn-secondary btn-sm" style="margin-top:0.65rem">공통 분포(Weibull 2P)로 맞추기</button>
                </div>`}`}
      </div>
      <div class="grid-2" style="margin-bottom:1rem">
        <div><h4 class="chart-title">고장밀도 f(t) <span class="muted-text" style="font-weight:400;font-size:0.75rem">(실효 수명 구간)</span></h4><div class="chart-container" style="height:250px"><canvas id="ana-pdf"></canvas></div></div>
        <div><h4 class="chart-title">고장률 h(t)${ciSuffix} <span class="muted-text" style="font-weight:400;font-size:0.75rem">(실효 수명 구간)</span></h4><div class="chart-container" style="height:250px"><canvas id="ana-hf"></canvas></div><div id="ana-hf-clip-note" class="muted-text" style="display:none;font-size:0.73rem;margin-top:0.25rem"></div></div>
      </div>
      <div class="grid-2">
        <div><h4 class="chart-title">불신뢰도 F(t) (%)${ciSuffix}</h4><div class="chart-container" style="height:250px"><canvas id="ana-cdf"></canvas></div></div>
        <div><h4 class="chart-title">신뢰도 R(t) (%)${ciSuffix}</h4><div class="chart-container" style="height:250px"><canvas id="ana-sf"></canvas></div></div>
      </div>
    </div>
  `;

  bindContextBar(body, 'charts', () => renderChartsTab(body, ctx));
  body.querySelector('#charts-show-ci')?.addEventListener('change', (e) => {
    localState.showProbCI = Boolean(e.target.checked);
    renderChartsTab(body, ctx);
  });
  body.querySelector('#charts-show-km')?.addEventListener('change', (e) => {
    localState.showKM = Boolean(e.target.checked);
    renderChartsTab(body, ctx);
  });
  body.querySelector('#charts-show-multi-ci')?.addEventListener('change', (e) => {
    localState.showMultiCI = Boolean(e.target.checked);
    renderChartsTab(body, ctx);
  });
  body.querySelector('#charts-unify-dist')?.addEventListener('click', () => {
    localState.perGroupDistMode = false;
    localState.selectedDist = 'weibull';
    recomputeFromState();
    renderChartsTab(body, ctx);
  });
  body.querySelectorAll('[data-probview]').forEach(btn => {
    btn.addEventListener('click', () => {
      localState.probViewMode = btn.dataset.probview === 'four_in_one' ? 'four_in_one' : 'single';
      renderChartsTab(body, ctx);
    });
  });
  body.querySelectorAll('.js-pick-4in1').forEach(btn => {
    btn.addEventListener('click', () => {
      const picked = btn.dataset.dist;
      if (!picked) return;
      if (localState.useGroups && localState.perGroupDistMode && singleGroupName) {
        localState.perGroupDists = { ...(localState.perGroupDists || {}), [singleGroupName]: picked };
      } else {
        localState.selectedDist = picked;
      }
      recomputeFromState();
      renderChartsTab(body, ctx);
    });
  });
  let hfClipRes = null;
  if (gctx.isOverlay) {
    if (canOverlayProb) {
      Charts.drawMultiGroupProbPlot('ana-prob', gctx.activeGroups, distName, unit, { showCI: effectiveMultiCI, targetB10 });
    }
    Charts.drawMultiGroupCurve('ana-pdf', gctx.activeGroups, { metric: 'pdf', yTitle: 'f(t)', unit, yAsPercent: false, clipTailByCdf: true });
    hfClipRes = Charts.drawMultiGroupCurve('ana-hf', gctx.activeGroups, { metric: 'hf', yTitle: 'h(t)', unit, yAsPercent: false, showCI: effectiveMultiCI, clipTailByCdf: true });
    Charts.drawMultiGroupCurve('ana-cdf', gctx.activeGroups, { metric: 'cdf', yTitle: 'F(t) (%)', unit, yAsPercent: true, showCI: effectiveMultiCI, showB10Line: true, targetB10 });
    Charts.drawMultiGroupCurve('ana-sf', gctx.activeGroups, { metric: 'sf', yTitle: 'R(t) (%)', unit, yAsPercent: true, showCI: effectiveMultiCI, showB10Line: true, targetB10 });
  } else {
    const pd = r.plotData;
    const kmF = (localState.showKM && r.kaplanMeier?.times?.length)
      ? r.kaplanMeier.times.map((t, i) => ({ x: t, y: r.kaplanMeier.cdf[i] }))
      : null;
    const kmR = (localState.showKM && r.kaplanMeier?.times?.length)
      ? r.kaplanMeier.times.map((t, i) => ({ x: t, y: r.kaplanMeier.survival[i] }))
      : null;
    const ciTagC = r.ciSided === 'one_lower' ? '단측 ' : '';
    const curveLabelTag = showCI ? ` (${cPct}% ${ciTagC}CI)` : (isMixtureSingle ? ' (점추정)' : '');
    Charts.drawLifeCurve('ana-cdf', { x: pd.x, y: pd.cdf, lower: showCI ? pd.cdfLower : null, upper: showCI ? pd.cdfUpper : null, label: `F(t) 불신뢰도${curveLabelTag}`, color: singleGroupColor || '#ef4444', unit, yAsPercent: true, yTitle: 'F(t) (%)', kmStep: kmF, showB10Line: true, targetB10 });
    Charts.drawLifeCurve('ana-sf', { x: pd.x, y: pd.sf, lower: showCI ? pd.relLower : null, upper: showCI ? pd.relUpper : null, label: `R(t) 신뢰도${curveLabelTag}`, color: singleGroupColor || '#16a34a', unit, yAsPercent: true, yTitle: 'R(t) (%)', kmStep: kmR, showB10Line: true, targetB10 });
    Charts.drawLifeCurve('ana-pdf', { x: pd.x, y: pd.pdf, label: 'f(t) 고장밀도', color: singleGroupColor || '#d97706', unit, yTitle: 'f(t)', clipTailByCdf: true, cdf: pd.cdf });
    const hfThemeColor = document.body.getAttribute('data-theme') === 'black' ? '#c084fc' : '#7c3aed';
    hfClipRes = Charts.drawLifeCurve('ana-hf', { x: pd.x, y: pd.hf, lower: showCI ? pd.hfLower : null, upper: showCI ? pd.hfUpper : null, label: `h(t) 고장률${curveLabelTag}`, color: singleGroupColor || hfThemeColor, unit, yTitle: 'h(t)', clipTailByCdf: true, cdf: pd.cdf, clipUpperToMainFactor: 5 });
    if (isFourInOne && fourItems.length > 0) {
      for (const it of fourItems) {
        Charts.drawProbabilityPlot(`ana-prob-${it.dist}`, it.probPlot, DIST_LABELS[it.dist] || it.dist, unit, {
          showCI: false,
          confidence: r.confidence,
          accentColor: it.selected ? (singleGroupColor || Charts.getAccentColor()) : undefined,
          targetB10,
        });
      }
    } else {
      Charts.drawProbabilityPlot('ana-prob', r.probPlot, distName, unit, {
        plotData: pd,
        showCI: showCI,
        confidence: r.confidence,
        accentColor: singleGroupColor,
        groupName: singleGroupName,
        targetB10,
      });
    }
  }
  const clipNoteEl = body.querySelector('#ana-hf-clip-note');
  if (clipNoteEl) {
    if (hfClipRes?.clippedUpper) {
      clipNoteEl.textContent = '※ 상한 CI 발산 구간은 점추정 h(t) 최대값의 5배로 Y축 표시를 제한했습니다.';
      clipNoteEl.style.display = 'block';
    } else {
      clipNoteEl.style.display = 'none';
    }
  }
}

function renderAdvancedTab(body, ctx) {
  const r = getActiveResult();
  if (!r) {
    if (localState.weibayesResult) { renderWeibayesNotice(body, ctx); return; }
    body.innerHTML = `<div class="glass-card empty-state">먼저 분석을 실행해 주세요.</div>`;
    return;
  }
  const gctx = getGroupContext();
  const cPct = Math.round(r.confidence * 100);
  const canSwitchWeibull = !r.contourData && r.distribution !== 'weibull';
  const isCRSysAdv = localState.dataMode === 'competing' && localState.competingResult?.modes?.length > 0 && localState.crViewScope !== 'mode';

  if (isCRSysAdv) {
    const cr = localState.competingResult;
    const estModes = cr.modes.filter(m => m.estimable && m.result);
    const activeSet = new Set(Array.isArray(localState.activeModes) && localState.activeModes.length > 0 ? localState.activeModes : cr.activeDefault);
    const modeRows = estModes.map((m, i) => {
      const mr = m.result;
      const mp = mr.params || {};
      const mci = localState.ciMethod === 'likelihood' ? mr.profileLRCI : mr.fisherCI;
      const shapeTxt = mr.distribution === 'weibull' || mr.distribution === 'weibull3p'
        ? `η=${fmtNum(mp.alpha, 1)}, β=${fmtNum(mp.beta, 2)}`
        : mr.distribution === 'exponential'
        ? `λ=${fmtNum(mp.lambda, 6)}`
        : `μ=${fmtNum(mp.mu, 2)}, σ=${fmtNum(mp.sigma, 2)}`;
      const ciTxt = mr.distribution === 'weibull' && mci
        ? `β CI ${fmtBoundCell(mci.betaLower, mci.betaUpper, 2, mr.ciSided)}`
        : mr.bxLife?.B10 ? `B10 ${fmtBoundCell(mr.bxLife.B10.lower, mr.bxLife.B10.upper, 1, mr.ciSided)}` : '—';
      const isActive = activeSet.has(m.mode);
      return `<tr>
        <td class="nowrap-cell"><strong>${escHtml(m.mode)}</strong>${isActive ? ' <span class="badge-star">활성</span>' : ' <span class="muted-text">(제외됨)</span>'}</td>
        <td class="nowrap-cell">${m.nFailures}건 (${m.sharePct.toFixed(0)}%)</td>
        <td class="nowrap-cell">${escHtml(shapeTxt)}</td>
        <td class="nowrap-cell">${ciTxt}</td>
        <td class="nowrap-cell"><button type="button" class="btn btn-secondary btn-xs js-adv-pick-mode" data-midx="${i}">Contour 보기</button></td>
      </tr>`;
    }).join('');
    body.innerHTML = `
      ${renderContextBarHtml(r, { idPrefix: 'adv' })}
      <div class="glass-card">
        <h3 class="section-title">경쟁 위험 고장모드별 모수 · 신뢰구간 요약 (${cPct}%)</h3>
        <p class="muted-text" style="margin-bottom:0.75rem;font-size:0.82rem">전체 시스템(R_sys = ∏ R_k)은 여러 모드의 결합이므로 단일 2모수 Contour가 정의되지 않습니다. 개별 고장모드의 Contour Plot과 Wald vs Profile LR 신뢰구간을 보려면 아래 <strong>Contour 보기</strong>를 클릭하세요.</p>
        <div class="table-wrapper">
          <table class="compact-ci-table">
            <thead><tr><th>고장모드</th><th>고장 수(비중)</th><th>주요 모수</th><th>${cPct}% 신뢰구간</th><th>심화</th></tr></thead>
            <tbody>${modeRows || '<tr><td colspan="5" class="muted-text">추정 가능한 고장모드가 없습니다.</td></tr>'}</tbody>
          </table>
        </div>
      </div>`;
    bindContextBar(body, 'adv', () => renderAdvancedTab(body, ctx));
    body.querySelectorAll('.js-adv-pick-mode').forEach(btn => {
      btn.addEventListener('click', () => {
        localState.crViewScope = 'mode';
        localState.activeModeIdx = Number(btn.dataset.midx) || 0;
        renderAdvancedTab(body, ctx);
      });
    });
    return;
  }

  if (gctx.isOverlay) {
    const gr = localState.groupResult;
    const activeNames = gctx.activeGroups.map(g => g.name);
    const refName = activeNames.includes(localState.refGroupName) ? localState.refGroupName : activeNames[0];
    localState.refGroupName = refName;
    const useLR = localState.ciMethod === 'likelihood';
    const mTag = `${cPct}% ${r.ciSided === 'one_lower' ? '단측 ' : ''}${useLR ? 'Profile LR' : 'Wald'}`;
    const fmtParamCI = (lo, hi, dec) => fmtBoundCell(lo, hi, dec, r.ciSided);

    const headCols = !gctx.sameDistribution
      ? `<th>그룹</th><th>선택 분포</th><th>주요 모수</th><th>B10</th><th>기준 대비</th>`
      : r.distribution === 'weibull'
      ? `<th>그룹</th><th>η</th><th>β</th><th>B10</th><th>기준 대비</th>`
      : (r.distribution === 'lognormal' || r.distribution === 'normal')
      ? `<th>그룹</th><th>μ</th><th>σ</th><th>B10</th><th>기준 대비</th>`
      : `<th>그룹</th><th>${r.ciSided === 'one_lower' ? 'λ (단측 상한 UCB)' : 'λ'}</th><th>MTTF</th><th>B10</th><th>기준 대비</th>`;

    const multiRows = gctx.activeGroups.map(g => {
      const gp = g.result.params;
      const gci = useLR ? g.result.profileLRCI : g.result.fisherCI;
      const gb10 = g.result.bxLife?.B10;
      const dot = `<span class="group-chip-dot" style="background:${Charts.getGroupColor(g.colorIndex)};margin-right:0.35rem;vertical-align:middle"></span>`;
      const pm = g.name === refName ? null : findPairMetrics(gr, refName, g.name);
      const refCell = g.name === refName
        ? '<span class="muted-text">기준 (Ref)</span>'
        : pm
        ? `${pm.b10Ratio ? `<strong>${pm.b10Ratio.toFixed(2)}배</strong>` : '—'}${gctx.sameDistribution ? `<div class="muted-text" style="font-size:0.7rem">p=${pm.lrt ? (pm.lrt.pValue < 0.0001 ? '<0.0001' : pm.lrt.pValue.toFixed(4)) : '—'}</div>` : ''}`
        : '—';
      const b10Cell = gb10 ? `${fmtNum(gb10.estimate, 1)}<div class="muted-text" style="font-size:0.72rem">${fmtBoundCell(gb10.lower, gb10.upper, 1, r.ciSided)}</div>` : '—';
      if (!gctx.sameDistribution) {
        return `<tr>
          <td class="nowrap-cell">${dot}<strong>${escHtml(g.name)}</strong></td>
          <td class="nowrap-cell">${escHtml(DIST_LABELS[g.result.distribution] || g.result.distribution)}</td>
          <td class="nowrap-cell" style="font-size:0.78rem">${escHtml(formatParamSummary(g.result).split(' · ')[0] || '—')}</td>
          <td class="nowrap-cell">${b10Cell}</td>
          <td class="nowrap-cell">${refCell}</td>
        </tr>`;
      }
      if (r.distribution === 'weibull') {
        return `<tr>
          <td class="nowrap-cell">${dot}<strong>${escHtml(g.name)}</strong></td>
          <td class="nowrap-cell">${fmtNum(gp.alpha, 2)}<div class="muted-text" style="font-size:0.72rem">${gci ? fmtParamCI(gci.alphaLower, gci.alphaUpper, 1) : '—'}</div></td>
          <td class="nowrap-cell">${fmtNum(gp.beta, 3)}<div class="muted-text" style="font-size:0.72rem">${gci ? fmtParamCI(gci.betaLower, gci.betaUpper, 2) : '—'}</div></td>
          <td class="nowrap-cell">${b10Cell}</td>
          <td class="nowrap-cell">${refCell}</td>
        </tr>`;
      }
      if (r.distribution === 'lognormal' || r.distribution === 'normal') {
        return `<tr>
          <td class="nowrap-cell">${dot}<strong>${escHtml(g.name)}</strong></td>
          <td class="nowrap-cell">${fmtNum(gp.mu, 3)}<div class="muted-text" style="font-size:0.72rem">${gci ? fmtParamCI(gci.muLower, gci.muUpper, 2) : '—'}</div></td>
          <td class="nowrap-cell">${fmtNum(gp.sigma, 3)}<div class="muted-text" style="font-size:0.72rem">${gci ? fmtParamCI(gci.sigmaLower, gci.sigmaUpper, 2) : '—'}</div></td>
          <td class="nowrap-cell">${b10Cell}</td>
          <td class="nowrap-cell">${refCell}</td>
        </tr>`;
      }
      return `<tr>
        <td class="nowrap-cell">${dot}<strong>${escHtml(g.name)}</strong></td>
        <td class="nowrap-cell">${fmtNum(gp.lambda, 6)}<div class="muted-text" style="font-size:0.72rem">${gci ? fmtUpperBoundCell(gci.lambdaLower, gci.lambdaUpper, 5, r.ciSided) : '—'}</div></td>
        <td class="nowrap-cell">${fmtNum(g.result.mttf, 1)}</td>
        <td class="nowrap-cell">${b10Cell}</td>
        <td class="nowrap-cell">${refCell}</td>
      </tr>`;
    }).join('');

    const activePairs = (gr.pairwise || []).filter(pw => activeNames.includes(pw.groupA) && activeNames.includes(pw.groupB));
    const hasContours = gctx.sameDistribution && gctx.activeGroups.some(g => Boolean(g.result.contourData));
    const overlapHtml = hasContours && activePairs.length > 0
      ? `<div class="overlap-badge-bar">${activePairs.map(pw => {
          const isSep = pw.contourOverlap === false;
          const isOvl = pw.contourOverlap === true;
          if (!isSep && !isOvl) return '';
          return `<span class="overlap-pill ${isSep ? 'sep' : 'ovl'}">${escHtml(pw.groupA)}↔${escHtml(pw.groupB)}: ${isSep ? '분리 (유의차)' : '중첩'}</span>`;
        }).join('')}</div>`
      : '';

    body.innerHTML = `
      ${renderContextBarHtml(r, { idPrefix: 'adv' })}
      <div class="grid-2">
        <div class="glass-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.65rem">
            <h3 class="section-title" style="margin:0">다중 그룹 모수 · CI 비교 (${mTag})</h3>
            <div style="display:flex;align-items:center;gap:0.45rem;font-size:0.78rem;flex-wrap:wrap">
              <select id="adv-ci-method" style="width:auto;height:30px;padding:0.15rem 0.5rem;font-size:0.78rem">
                <option value="wald"${localState.ciMethod !== 'likelihood' ? ' selected' : ''}>Wald</option>
                <option value="likelihood"${localState.ciMethod === 'likelihood' ? ' selected' : ''}>Profile LR</option>
              </select>
              <label for="adv-ref-group" style="margin:0;white-space:nowrap">기준 그룹:</label>
              <select id="adv-ref-group" style="width:auto;height:30px;padding:0.15rem 0.5rem;font-size:0.78rem">
                ${activeNames.map(n => `<option value="${escHtml(n)}"${n === refName ? ' selected' : ''}>${escHtml(n)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="table-wrapper">
            <table class="compact-ci-table multi-cmp-table" data-export-table="life-multi-params.csv">
              <thead><tr>${headCols}</tr></thead>
              <tbody>${multiRows}</tbody>
            </table>
          </div>
          ${activePairs.length > 0 ? `
          <details class="adv-panel" style="margin-top:0.85rem">
            <summary>전체 쌍별 비교 행렬 (${activePairs.length}쌍)</summary>
            <div class="adv-panel-body">
              <div class="table-wrapper">
                <table class="compact-ci-table" data-export-table="life-multi-pairwise.csv">
                  <thead><tr><th>비교 쌍</th><th>LRT (D)</th><th>p-value</th><th>B10 배수 CI</th><th>Contour</th></tr></thead>
                  <tbody>${activePairs.map(pw => `<tr>
                    <td class="nowrap-cell"><strong>${escHtml(pw.groupA)} vs ${escHtml(pw.groupB)}</strong></td>
                    <td class="nowrap-cell">${pw.lrt ? pw.lrt.stat.toFixed(2) : '—'}</td>
                    <td class="nowrap-cell">${pw.lrt ? (pw.lrt.pValue < 0.0001 ? '< 0.0001' : pw.lrt.pValue.toFixed(4)) : '—'}</td>
                    <td class="nowrap-cell">${pw.b10Ratio ? `${pw.b10Ratio.toFixed(2)}배${pw.b10RatioCI ? ` ${fmtCI(pw.b10RatioCI[0], pw.b10RatioCI[1], 2)}` : ''}` : '—'}</td>
                    <td class="nowrap-cell">${pw.contourOverlap === false ? '분리' : pw.contourOverlap === true ? '중첩' : '—'}</td>
                  </tr>`).join('')}</tbody>
                </table>
              </div>
            </div>
          </details>` : ''}
        </div>
        <div class="glass-card">
          <h3 class="section-title">다중 그룹 공동 신뢰영역 Contour Plot (${gctx.sameDistribution ? escHtml(DIST_LABELS[r.distribution] || r.distribution) : '개별 분포'} · ${cPct}%)</h3>
          <p class="muted-text" style="margin-bottom:0.65rem;font-size:0.78rem">타원이 서로 분리될수록 통계적으로 유의한 수명/형상 차이가 있습니다. 상단 칩으로 원하는 그룹만 선택해 비교할 수 있습니다.</p>
          ${hasContours
            ? `<div class="chart-container" style="height:310px"><canvas id="ana-contour"></canvas></div>${overlapHtml}`
            : `<div class="empty-state">
                <div>${gctx.sameDistribution ? '현재 분포는 2모수 Contour Plot을 지원하지 않거나 데이터가 부족합니다.' : '서로 다른 분포가 선택되어 모수 공간 Contour Plot·LRT 비교를 수행할 수 없습니다.'}</div>
                ${!gctx.sameDistribution ? `<button type="button" id="adv-unify-dist" class="btn btn-secondary btn-sm" style="margin-top:0.75rem">공통 분포(Weibull 2P)로 맞추기</button>` : (canSwitchWeibull ? `<button type="button" id="ana-switch-weibull" class="btn btn-secondary btn-sm" style="margin-top:0.75rem">Weibull 2P로 전환하여 Contour 보기</button>` : '')}
              </div>`}
        </div>
      </div>`;

    bindContextBar(body, 'adv', () => renderAdvancedTab(body, ctx));
    body.querySelector('#adv-ci-method')?.addEventListener('change', (e) => {
      localState.ciMethod = e.target.value;
      recomputeFromState();
      renderAdvancedTab(body, ctx);
    });
    body.querySelector('#adv-ref-group')?.addEventListener('change', (e) => {
      localState.refGroupName = e.target.value;
      renderAdvancedTab(body, ctx);
    });
    body.querySelector('#adv-unify-dist')?.addEventListener('click', () => {
      localState.perGroupDistMode = false;
      localState.selectedDist = 'weibull';
      recomputeFromState();
      renderAdvancedTab(body, ctx);
    });
    const swBtn = body.querySelector('#ana-switch-weibull');
    if (swBtn) {
      swBtn.addEventListener('click', () => {
        try {
          localState.selectedDist = 'weibull';
          recomputeFromState();
          renderAdvancedTab(body, ctx);
          showToast('Weibull 2P로 전환하여 Contour Plot을 표시했습니다.');
        } catch (e) {
          showToast(`Weibull 2P 전환 실패: ${e.message}`);
        }
      });
    }
    bindCommonInteractions(body);
    if (hasContours) Charts.drawMultiGroupContour('ana-contour', gctx.activeGroups);
    return;
  }

  const fi = r.fisherCI;
  const lr = r.profileLRCI;
  const p = r.params;
  const sidedTag = r.ciSided === 'one_lower' ? '단측 하한 ' : '';
  const fmtAdvCI = (lo, hi, dec) => fmtBoundCell(lo, hi, dec, r.ciSided);

  let rows = '';
  let evRows = '';
  if (r.distribution === 'weibull' || r.distribution === 'weibull3p') {
    const gammaRow = r.distribution === 'weibull3p'
      ? `<tr><td>γ (위치/최소수명)</td><td>${fmtNum(p.gamma, 4)}</td><td colspan="2" class="muted-text" style="font-size:0.76rem">프로파일 우도 추정 (아래 α·β CI는 γ 고정 조건부)</td></tr>`
      : '';
    rows = `
      ${gammaRow}
      <tr><td>α / η (척도)</td><td>${fmtNum(p.alpha, 4)}</td><td>${fi ? fmtAdvCI(fi.alphaLower, fi.alphaUpper, 3) : '—'}</td><td>${lr ? fmtAdvCI(lr.alphaLower, lr.alphaUpper, 3) : '—'}</td></tr>
      <tr><td>β (형상)</td><td>${fmtNum(p.beta, 4)}</td><td>${fi ? fmtAdvCI(fi.betaLower, fi.betaUpper, 3) : '—'}</td><td>${lr ? fmtAdvCI(lr.betaLower, lr.betaUpper, 3) : '—'}</td></tr>`;
    evRows = `
      <div style="margin-top:1rem">
        <h4 class="chart-title">JMP Extreme Value 이중 모수화 (Location-Scale)</h4>
        <div class="table-wrapper"><table class="compact-ci-table">
          <thead><tr><th>모수</th><th>추정치</th><th>Wald ${sidedTag}CI (${cPct}%)</th><th>Profile LR ${sidedTag}CI (${cPct}%)</th></tr></thead>
          <tbody>
            <tr><td>Location (λ = ln α)</td><td>${fi ? fmtNum(fi.evLocation, 4) : '—'}</td><td>${fi ? fmtAdvCI(fi.evLocationLower, fi.evLocationUpper, 4) : '—'}</td><td>${lr ? fmtAdvCI(lr.evLocationLower, lr.evLocationUpper, 4) : '—'}</td></tr>
            <tr><td>Scale (δ = 1/β)</td><td>${fi ? fmtNum(fi.evScale, 4) : '—'}</td><td>${fi ? fmtAdvCI(fi.evScaleLower, fi.evScaleUpper, 4) : '—'}</td><td>${lr ? fmtAdvCI(lr.evScaleLower, lr.evScaleUpper, 4) : '—'}</td></tr>
          </tbody>
        </table></div>
      </div>`;
  } else if (r.distribution === 'lognormal' || r.distribution === 'normal') {
    rows = `
      <tr><td>μ (위치/평균)</td><td>${fmtNum(p.mu, 4)}</td><td>${fi ? fmtAdvCI(fi.muLower, fi.muUpper, 3) : '—'}</td><td>${lr ? fmtAdvCI(lr.muLower, lr.muUpper, 3) : '—'}</td></tr>
      <tr><td>σ (척도/표준편차)</td><td>${fmtNum(p.sigma, 4)}</td><td>${fi ? fmtAdvCI(fi.sigmaLower, fi.sigmaUpper, 3) : '—'}</td><td>${lr ? fmtAdvCI(lr.sigmaLower, lr.sigmaUpper, 3) : '—'}</td></tr>`;
  } else if (r.distribution === 'exponential') {
    const lamLbl = r.ciSided === 'one_lower' ? 'λ (고장률 · 단측 상한 UCB)' : 'λ (고장률)';
    rows = `<tr><td>${lamLbl}</td><td>${fmtNum(p.lambda, 6)}</td><td>${fi ? fmtUpperBoundCell(fi.lambdaLower, fi.lambdaUpper, 6, r.ciSided) : '—'}</td><td>${lr ? fmtUpperBoundCell(lr.lambdaLower, lr.lambdaUpper, 6, r.ciSided) : '—'}</td></tr>`;
  } else {
    rows = `<tr><td colspan="4" class="muted-text" style="white-space:normal">혼합 분포(5모수)는 단일 모수 신뢰구간 및 Contour 플롯 대상이 아닙니다.</td></tr>`;
  }

  const estMethodKey = r.estimationMethod || localState.estimationMethod || 'mle';
  const estColLabel = estMethodKey === 'rry'
    ? 'RRY 추정치'
    : (estMethodKey === 'unbiased_mle' ? '비편향 MLE 추정치' : 'MLE 추정치');
  const contourNoteHtml = estMethodKey === 'mle'
    ? ''
    : estMethodKey === 'rry'
    ? `<p class="muted-text" style="font-size:0.74rem;margin-top:0.5rem">※ 표의 점추정은 RRY(Benard Median Rank) 회귀 모수이며, 신뢰구간(Wald/Profile LR) 및 공동 신뢰영역 Contour는 우도비 기반이므로 <strong>MLE 기준</strong>으로 산출됩니다.</p>`
    : `<p class="muted-text" style="font-size:0.74rem;margin-top:0.5rem">※ 표의 점추정은 소표본 보정 비편향 MLE이며, 신뢰구간(Wald/Profile LR) 및 공동 신뢰영역 Contour는 원 우도함수 기반 <strong>표준 MLE 기준</strong>으로 산출됩니다.</p>`;

  body.innerHTML = `
    ${renderContextBarHtml(r, { idPrefix: 'adv' })}
    <div id="ana-adv-res" class="grid-2">
    <div class="glass-card">
      <h3 class="section-title">JMP Wald vs Profile LR ${sidedTag}신뢰구간 (${cPct}%)</h3>
      <p class="muted-text" style="margin-bottom:0.75rem">표본이 적을수록(15건 이하) 대칭 근사(Wald)보다 우도비 기반 <strong>Profile LR CI</strong>가 정확합니다.</p>
      <div class="table-wrapper">
        <table class="compact-ci-table">
          <thead><tr><th>모수</th><th>${estColLabel}</th><th>${termHelp(`Wald ${sidedTag}CI`, 'Fisher 정보행렬 기반 점근 정규 근사 신뢰구간(JMP 기본값).')}</th><th>${termHelp(`Profile LR ${sidedTag}CI`, '우도비(Likelihood Ratio) 기반 정밀 신뢰구간으로 소표본·고중단율에서 더 정확합니다.')}</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${evRows}
    </div>
    <div class="glass-card">
      <h3 class="section-title">공동 신뢰영역 Contour Plot (${escHtml(DIST_LABELS[r.distribution] || r.distribution)} · ${cPct}%)</h3>
      <p class="muted-text" style="margin-bottom:0.65rem;font-size:0.78rem">신뢰영역이 좁을수록 모수 추정이 정밀하며, 두 설계의 영역이 겹치지 않으면 유의차가 있습니다.</p>
      ${r.contourData
        ? `<div class="chart-container" style="height:310px"><canvas id="ana-contour"></canvas></div>${contourNoteHtml}`
        : `<div class="empty-state">
            <div>현재 분포는 2모수 Contour Plot을 지원하지 않거나 데이터가 부족합니다.</div>
            ${canSwitchWeibull ? `<button type="button" id="ana-switch-weibull" class="btn btn-secondary btn-sm" style="margin-top:0.75rem">Weibull 2P로 전환하여 Contour 보기</button>` : ''}
          </div>`}
    </div>
  </div>`;

  bindContextBar(body, 'adv', () => renderAdvancedTab(body, ctx));
  const swBtn = body.querySelector('#ana-switch-weibull');
  if (swBtn) {
    swBtn.addEventListener('click', () => {
      try {
        localState.selectedDist = 'weibull';
        recomputeFromState();
        renderAdvancedTab(body, ctx);
        showToast('Weibull 2P로 전환하여 Contour Plot을 표시했습니다.');
      } catch (e) {
        showToast(`Weibull 2P 전환 실패: ${e.message}`);
      }
    });
  }
  bindCommonInteractions(body);
  if (r.contourData) {
    Charts.drawContourPlot('ana-contour', r.contourData, {
      ...(gctx.isMulti ? { color: Charts.getGroupColor(gctx.activeSingle.colorIndex), groupName: gctx.activeSingle.name } : {}),
      pointLabel: (estMethodKey === 'rry' || estMethodKey === 'unbiased_mle') ? 'MLE 기준점 (우도면)' : estColLabel,
    });
  }
}

function renderCalculatorTab(body, ctx) {
  const r = getActiveResult();
  if (!r) {
    if (localState.weibayesResult) { renderWeibayesNotice(body, ctx); return; }
    body.innerHTML = `<div class="glass-card empty-state">먼저 분석을 실행해 주세요.</div>`;
    return;
  }
  const gctx = getGroupContext();
  const unit = ctx.state.unit;
  const unitShort = unit === '시간' ? 'h' : unit;
  const cPct = Math.round((r.confidence ?? localState.confidence / 100) * 100);
  const fmtPosDefault = (v) => (Number.isFinite(v) && v > 0) ? (v >= 10 ? Math.round(v) : Number(v.toPrecision(3))) : 1;
  const makeDefaultTimes = (res) => {
    const candidates = [res.bxLife?.B10?.estimate, res.bxLife?.B50?.estimate, res.mttf]
      .filter(v => Number.isFinite(v) && v > 0)
      .map(fmtPosDefault);
    const uniq = Array.from(new Set(candidates)).sort((a, b) => a - b);
    return uniq.length > 0 ? uniq : [100, 500, 1000];
  };

  if (!Array.isArray(localState.calcBxRows) || localState.calcBxRows.length === 0) {
    localState.calcBxRows = [1, 5, 10, 50];
  }
  if (!Array.isArray(localState.calcTimeRows) || localState.calcTimeRows.length === 0) {
    localState.calcTimeRows = makeDefaultTimes(r);
  }

  const ciOpt = () => ({ ciMethod: localState.ciMethod, ciSided: localState.ciSided });
  const isOneLower = localState.ciSided === 'one_lower';
  const tag = () => `${cPct}% ${isOneLower ? '단측 ' : ''}${localState.ciMethod === 'likelihood' ? 'Profile LR' : 'Wald'}`;
  const dotFor = (g) => `<span class="group-chip-dot" style="background:${Charts.getGroupColor(g.colorIndex)};margin-right:0.3rem;vertical-align:middle"></span>`;

  if (!Number.isFinite(localState.condT0) || localState.condT0 < 0) {
    localState.condT0 = fmtPosDefault(r.bxLife?.B10?.estimate ?? (r.mttf ? r.mttf * 0.3 : 100));
  }
  if (!Number.isFinite(localState.condDeltaT) || localState.condDeltaT <= 0) {
    localState.condDeltaT = fmtPosDefault(r.bxLife?.B10?.estimate ?? (r.mttf ? r.mttf * 0.3 : 100));
  }

  const isCRSys = localState.dataMode === 'competing' && localState.competingResult && localState.crViewScope !== 'mode';
  const crActiveNames = isCRSys
    ? ((Array.isArray(localState.activeModes) && localState.activeModes.length > 0) ? localState.activeModes : localState.competingResult.activeDefault)
    : [];
  const grpHeadSuffix = (g) => (!gctx.sameDistribution ? ` <span class="muted-text" style="font-weight:400;font-size:0.7rem">(${escHtml(DIST_LABELS[g.result.distribution] || g.result.distribution)})</span>` : '');
  const renderBxTableHtml = () => {
    const rows = localState.calcBxRows;
    const head = isCRSys
      ? `<tr><th>고장률 x (%)</th><th>시스템 추정 수명 (${escHtml(unit)})</th><th>비고</th><th></th></tr>`
      : gctx.isOverlay
      ? `<tr><th>고장률 x (%)</th>${gctx.activeGroups.map(g => `<th class="nowrap-cell">${dotFor(g)}${escHtml(g.name)}${grpHeadSuffix(g)} (${tag()})</th>`).join('')}<th></th></tr>`
      : `<tr><th>고장률 x (%)</th><th>추정 수명 (${escHtml(unit)})</th><th>${isOneLower ? `단측 하한 LCB (${tag()})` : `하한 (${tag()})`}</th>${isOneLower ? '' : `<th>상한 (${tag()})</th>`}<th></th></tr>`;
    const bodyRows = rows.map((xv, i) => {
      const valid = Number.isFinite(xv) && xv > 0 && xv < 100;
      const inputCell = `<td class="nowrap-cell"><div class="input-with-unit" style="width:96px"><input type="number" inputmode="decimal" class="calc-inline-input js-bx-in" data-idx="${i}" value="${Number.isFinite(xv) ? xv : ''}" min="0.01" max="99.9" step="1"><span class="input-unit" style="right:0.4rem;font-size:0.75rem">%</span></div></td>`;
      const delCell = `<td style="width:40px;text-align:center"><button type="button" class="btn btn-secondary btn-xs js-bx-del" data-idx="${i}"${rows.length <= 1 ? ' disabled' : ''}>×</button></td>`;
      if (!valid) {
        const span = isCRSys ? 2 : (gctx.isOverlay ? gctx.activeGroups.length : (isOneLower ? 2 : 3));
        return `<tr>${inputCell}<td colspan="${span}" class="muted-text">0 &lt; x &lt; 100 값을 입력하세요.</td>${delCell}</tr>`;
      }
      if (isCRSys) {
        const sysVal = solveCompetingSystemBx(localState.competingResult.modes, crActiveNames, xv);
        return `<tr>${inputCell}<td class="nowrap-cell"><strong>${Number.isFinite(sysVal) ? fmtNum(sysVal, 1) : '—'}</strong></td><td class="muted-text" style="font-size:0.76rem">경쟁위험 시스템 (점추정)</td>${delCell}</tr>`;
      }
      if (gctx.isOverlay) {
        const cells = gctx.activeGroups.map(g => {
          const [res] = customCalculate(g.result, [{ type: 'B-life', value: xv }], ciOpt());
          return `<td class="nowrap-cell"><strong>${fmtNum(res.result, 1)} ${escHtml(unitShort)}</strong><div class="muted-text" style="font-size:0.72rem">${fmtBoundCell(res.lower, res.upper, 1, localState.ciSided)}</div></td>`;
        }).join('');
        return `<tr>${inputCell}${cells}${delCell}</tr>`;
      }
      const [res] = customCalculate(r, [{ type: 'B-life', value: xv }], ciOpt());
      return `<tr>${inputCell}<td class="nowrap-cell"><strong>${fmtNum(res.result, 1)}</strong></td><td class="nowrap-cell">${Number.isFinite(res.lower) ? `${isOneLower ? '≥ ' : ''}${fmtNum(res.lower, 1)}` : '—'}</td>${isOneLower ? '' : `<td class="nowrap-cell">${Number.isFinite(res.upper) ? fmtNum(res.upper, 1) : '—'}</td>`}${delCell}</tr>`;
    }).join('');
    return `<div class="table-wrapper"><table class="compact-ci-table" data-export-table="life-bx-calculator.csv"><thead>${head}</thead><tbody>${bodyRows}</tbody></table></div>`;
  };

  const renderTimeTableHtml = () => {
    const rows = localState.calcTimeRows;
    const isF = localState.calcTimeMetric !== 'R';
    const qType = isF ? 'Probability' : 'Reliability';
    const fmtFC = (lo, hi) => (lo === null && hi === null) ? '—' : (isOneLower ? (hi === null ? '—' : `≤ ${fmtPct(hi, 2)}`) : `[${lo === null ? '—' : fmtPct(lo, 2)} ~ ${hi === null ? '—' : fmtPct(hi, 2)}]`);
    const fmtRC = (lo, hi) => (lo === null && hi === null) ? '—' : (isOneLower ? (lo === null ? '—' : `≥ ${fmtPct(lo, 2)}`) : `[${lo === null ? '—' : fmtPct(lo, 2)} ~ ${hi === null ? '—' : fmtPct(hi, 2)}]`);
    const head = isCRSys
      ? `<tr><th>시점 t (${escHtml(unitShort)})</th><th>시스템 F_sys(t)</th><th>시스템 R_sys(t)</th><th>비고</th><th></th></tr>`
      : gctx.isOverlay
      ? `<tr><th>시점 t (${escHtml(unitShort)})</th>${gctx.activeGroups.map(g => `<th class="nowrap-cell">${dotFor(g)}${escHtml(g.name)}${grpHeadSuffix(g)} ${isF ? 'F(t)' : 'R(t)'} (${tag()})</th>`).join('')}<th></th></tr>`
      : `<tr><th>시점 t (${escHtml(unitShort)})</th><th>불신뢰도 F(t) (${isOneLower ? `단측 UCB` : tag()})</th><th>신뢰도 R(t) (${isOneLower ? `단측 LCB` : tag()})</th><th></th></tr>`;
    const bodyRows = rows.map((tv, i) => {
      const valid = Number.isFinite(tv) && tv > 0;
      const inputCell = `<td class="nowrap-cell"><input type="number" class="calc-inline-input js-time-in" data-idx="${i}" value="${Number.isFinite(tv) ? tv : ''}" min="0.01" step="10"></td>`;
      const delCell = `<td style="width:40px;text-align:center"><button type="button" class="btn btn-secondary btn-xs js-time-del" data-idx="${i}"${rows.length <= 1 ? ' disabled' : ''}>×</button></td>`;
      if (!valid) {
        const span = isCRSys ? 3 : (gctx.isOverlay ? gctx.activeGroups.length : 2);
        return `<tr>${inputCell}<td colspan="${span}" class="muted-text">0보다 큰 시점을 입력하세요.</td>${delCell}</tr>`;
      }
      if (isCRSys) {
        const pt = evaluateCompetingSystemAt(localState.competingResult.modes, crActiveNames, tv);
        return `<tr>${inputCell}
          <td class="nowrap-cell"><strong style="color:var(--danger)">${fmtPct(pt.fSys, 2)}</strong></td>
          <td class="nowrap-cell"><strong style="color:var(--success)">${fmtPct(pt.rSys, 2)}</strong></td>
          <td class="muted-text" style="font-size:0.76rem">경쟁위험 시스템 (점추정)</td>
          ${delCell}</tr>`;
      }
      if (gctx.isOverlay) {
        const cells = gctx.activeGroups.map(g => {
          const [res] = customCalculate(g.result, [{ type: qType, value: tv }], ciOpt());
          return `<td class="nowrap-cell"><strong style="color:var(--${isF ? 'danger' : 'success'})">${fmtPct(res.result, 2)}</strong><div class="muted-text" style="font-size:0.72rem">${isF ? fmtFC(res.lower, res.upper) : fmtRC(res.lower, res.upper)}</div></td>`;
        }).join('');
        return `<tr>${inputCell}${cells}${delCell}</tr>`;
      }
      const [rf, rr] = customCalculate(r, [{ type: 'Probability', value: tv }, { type: 'Reliability', value: tv }], ciOpt());
      return `<tr>${inputCell}
        <td class="nowrap-cell"><strong style="color:var(--danger)">${fmtPct(rf.result, 2)}</strong><div class="muted-text" style="font-size:0.72rem">${fmtFC(rf.lower, rf.upper)}</div></td>
        <td class="nowrap-cell"><strong style="color:var(--success)">${fmtPct(rr.result, 2)}</strong><div class="muted-text" style="font-size:0.72rem">${fmtRC(rr.lower, rr.upper)}</div></td>
        ${delCell}</tr>`;
    }).join('');
    return `<div class="table-wrapper"><table class="compact-ci-table" data-export-table="life-time-calculator.csv"><thead>${head}</thead><tbody>${bodyRows}</tbody></table></div>`;
  };

  const renderConditionalHtml = () => {
    const t0 = localState.condT0;
    const dt = localState.condDeltaT;
    const nSurv = Math.max(1, Math.floor(Number(localState.condNSurv) || 20));
    if (isCRSys) {
      try {
        const crCond = computeCompetingConditional(localState.competingResult.modes, crActiveNames, t0, dt);
        const pf = predictSurvivingFailures(crCond, nSurv, localState.confidence / 100);
        return `<div class="table-wrapper"><table class="compact-ci-table" data-export-table="life-conditional-mrl.csv">
          <thead><tr><th>대상</th><th>추가 생존 확률 R_sys(t₀+Δt | t₀)</th><th>추가 고장 확률</th><th>기대 잔여수명 MRL_sys(t₀)</th><th>기대 추가 고장 (N=${nSurv})</th><th>${Math.round(localState.confidence)}% 예측 상한</th></tr></thead>
          <tbody><tr>
            <td class="nowrap-cell"><strong>전체 시스템 R_sys</strong><div class="muted-text" style="font-size:0.72rem">활성 ${crActiveNames.length}개 모드</div></td>
            <td class="nowrap-cell"><strong style="color:var(--success)">${fmtPct(crCond.rCond, 2)}</strong><div class="muted-text" style="font-size:0.72rem">경쟁위험 시스템 (점추정)</div></td>
            <td class="nowrap-cell"><strong style="color:var(--danger)">${fmtPct(crCond.fCond, 2)}</strong></td>
            <td class="nowrap-cell"><strong>${Number.isFinite(crCond.mrl) ? `${fmtNum(crCond.mrl, 1)} ${escHtml(unitShort)}` : '—'}</strong></td>
            <td class="nowrap-cell"><strong>${pf ? fmtNum(pf.expectedFailures, 2) : '—'}건</strong></td>
            <td class="nowrap-cell"><strong>${pf ? `≤ ${pf.predUpper}건` : '—'}</strong></td>
          </tr></tbody>
        </table></div>`;
      } catch (e) {
        return `<div class="muted-text">${escHtml(e.message)}</div>`;
      }
    }
    const targets = gctx.isOverlay ? gctx.activeGroups : [{ name: gctx.isMulti ? gctx.activeSingle.name : '현재 분포', colorIndex: gctx.isMulti ? gctx.activeSingle.colorIndex : 0, result: r }];
    try {
      const cRows = targets.map(g => {
        try {
          const cr = computeConditionalReliability(g.result, t0, dt, { ciSided: localState.ciSided });
          const pf = predictSurvivingFailures(cr, nSurv, localState.confidence / 100);
          const rCiTxt = cr.rLower !== null
            ? (isOneLower ? `≥ ${fmtPct(cr.rLower, 2)}` : `[${fmtPct(cr.rLower, 2)} ~ ${fmtPct(cr.rUpper, 2)}]`)
            : '—';
          return `<tr>
            <td class="nowrap-cell">${gctx.isOverlay ? dotFor(g) : ''}<strong>${escHtml(g.name)}</strong></td>
            <td class="nowrap-cell"><strong style="color:var(--success)">${fmtPct(cr.rCond, 2)}</strong><div class="muted-text" style="font-size:0.72rem">${rCiTxt}</div></td>
            <td class="nowrap-cell"><strong style="color:var(--danger)">${fmtPct(cr.fCond, 2)}</strong></td>
            <td class="nowrap-cell"><strong>${Number.isFinite(cr.mrl) ? `${fmtNum(cr.mrl, 1)} ${escHtml(unitShort)}` : '—'}</strong></td>
            <td class="nowrap-cell"><strong>${pf ? fmtNum(pf.expectedFailures, 2) : '—'}건</strong>${pf?.expectedUpper !== null ? `<div class="muted-text" style="font-size:0.7rem">상한 ${fmtNum(pf.expectedUpper, 2)}건</div>` : ''}</td>
            <td class="nowrap-cell"><strong>${pf ? `≤ ${pf.predUpper}건` : '—'}</strong>${pf?.predUpperConservative !== null ? `<div class="muted-text" style="font-size:0.7rem">보수적 ≤ ${pf.predUpperConservative}건</div>` : ''}</td>
          </tr>`;
        } catch (err) {
          return `<tr><td class="nowrap-cell"><strong>${escHtml(g.name)}</strong></td><td colspan="5" class="muted-text">${escHtml(err.message)}</td></tr>`;
        }
      }).join('');
      return `<div class="table-wrapper"><table class="compact-ci-table" data-export-table="life-conditional-mrl.csv">
        <thead><tr><th>대상</th><th>추가 생존 확률 R(t₀+Δt | t₀) (${Math.round(localState.confidence)}% ${isOneLower ? '단측 Wald LCB' : 'Wald'})</th><th>추가 고장 확률</th><th>기대 잔여수명 MRL(t₀)</th><th>기대 추가 고장 (N=${nSurv})</th><th>${Math.round(localState.confidence)}% 예측 상한</th></tr></thead>
        <tbody>${cRows}</tbody>
      </table></div>`;
    } catch (e) {
      return `<div class="muted-text">${escHtml(e.message)}</div>`;
    }
  };

  body.innerHTML = `
    ${renderContextBarHtml(r, {
      idPrefix: 'calc',
      disableConfidence: isCRSys,
      disableConfTitle: '경쟁 위험 전체 시스템(R_sys) 계산은 점추정 전용입니다. 개별 고장모드를 선택하면 CI 방식·신뢰수준을 변경할 수 있습니다.',
      extraLeft: `<select id="calc-method" style="width:auto;height:32px;padding:0.2rem 0.6rem;font-size:0.8rem"${isCRSys ? ' disabled title="경쟁 위험 전체 시스템(R_sys) 계산은 점추정 전용입니다. 개별 고장모드를 선택하면 CI 방식을 변경할 수 있습니다."' : ''}>
        <option value="wald"${localState.ciMethod === 'wald' ? ' selected' : ''}>Wald CI (JMP 기본)</option>
        <option value="likelihood"${localState.ciMethod === 'likelihood' ? ' selected' : ''}>Profile LR CI (정밀)</option>
      </select>`,
    })}
    <div id="ana-calc-res" class="glass-card" style="margin-bottom:1rem">
      <div class="calc-toolbar">
        <h3 class="section-title" style="margin:0">Bx 수명 동시 계산기 (다중 행)</h3>
        <div style="display:flex;gap:0.35rem;flex-wrap:wrap">
          <button type="button" class="btn btn-secondary btn-xs js-bx-preset" data-vals="1,5,10,50">B1 · B5 · B10 · B50</button>
          <button type="button" class="btn btn-secondary btn-xs js-bx-preset" data-vals="5,10,63.2">B5 · B10 · B63.2</button>
          <button type="button" id="btn-bx-add" class="btn btn-primary btn-xs">+ 행 추가</button>
        </div>
      </div>
      <div id="calc-bx-wrap">${renderBxTableHtml()}</div>
    </div>
    <div class="glass-card" style="margin-bottom:1rem">
      <div class="calc-toolbar">
        <h3 class="section-title" style="margin:0">시점별 불신뢰도 F(t) · 신뢰도 R(t) 동시 계산기 (다중 행)</h3>
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap;align-items:center">
          ${gctx.isOverlay ? `<div class="seg-tabs" style="margin:0">
            <button type="button" class="seg-btn js-calc-metric${localState.calcTimeMetric !== 'R' ? ' active' : ''}" data-metric="F">F(t) 보기</button>
            <button type="button" class="seg-btn js-calc-metric${localState.calcTimeMetric === 'R' ? ' active' : ''}" data-metric="R">R(t) 보기</button>
          </div>` : ''}
          <button type="button" id="btn-time-reset" class="btn btn-secondary btn-xs">기본 시점 채우기</button>
          <button type="button" id="btn-time-add" class="btn btn-primary btn-xs">+ 행 추가</button>
        </div>
      </div>
      <div id="calc-time-wrap">${renderTimeTableHtml()}</div>
    </div>
    <div class="glass-card">
      <div class="calc-toolbar">
        <h3 class="section-title" style="margin:0">조건부 신뢰도 &amp; 기대 잔여수명(MRL) 계산기</h3>
        <div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;font-size:0.8rem">
          <label for="cond-t0-in" style="margin:0;white-space:nowrap">현재 사용 t₀:</label>
          <div class="input-with-unit" style="width:120px"><input type="number" id="cond-t0-in" class="calc-inline-input" value="${localState.condT0}" min="0" step="10"><span class="input-unit" style="right:0.35rem;font-size:0.72rem">${escHtml(unitShort)}</span></div>
          <label for="cond-dt-in" style="margin:0;white-space:nowrap">추가 운용 Δt:</label>
          <div class="input-with-unit" style="width:120px"><input type="number" id="cond-dt-in" class="calc-inline-input" value="${localState.condDeltaT}" min="0.01" step="10"><span class="input-unit" style="right:0.35rem;font-size:0.72rem">${escHtml(unitShort)}</span></div>
          <label for="cond-nsurv-in" style="margin:0;white-space:nowrap">생존 시료 N:</label>
          <div class="input-with-unit" style="width:96px"><input type="number" inputmode="numeric" id="cond-nsurv-in" class="calc-inline-input" value="${localState.condNSurv}" min="1" step="1"><span class="input-unit" style="right:0.35rem;font-size:0.72rem">개</span></div>
        </div>
      </div>
      <div id="calc-cond-wrap">${renderConditionalHtml()}</div>
    </div>`;

  bindContextBar(body, 'calc', () => renderCalculatorTab(body, ctx));
  body.querySelector('#calc-method').addEventListener('change', (e) => {
    localState.ciMethod = e.target.value;
    try {
      recomputeFromState();
    } catch (err) {
      showToast(`CI 방식 전환 오류: ${err.message}`);
    }
    renderCalculatorTab(body, ctx);
  });
  const updateCond = () => {
    const t0El = body.querySelector('#cond-t0-in');
    const dtEl = body.querySelector('#cond-dt-in');
    const nsEl = body.querySelector('#cond-nsurv-in');
    const t0 = parseFloat(t0El?.value);
    const dt = parseFloat(dtEl?.value);
    const ns = Number(nsEl?.value);
    const bad = [];
    if (t0El) {
      if (Number.isFinite(t0) && t0 >= 0) localState.condT0 = t0;
      else { t0El.value = String(localState.condT0 ?? 0); bad.push('경과 시점 t₀(≥0)'); }
    }
    if (dtEl) {
      if (Number.isFinite(dt) && dt > 0) localState.condDeltaT = dt;
      else { dtEl.value = String(localState.condDeltaT ?? 1); bad.push('추가 구간 Δt(>0)'); }
    }
    if (nsEl) {
      if (Number.isFinite(ns) && Number.isInteger(ns) && ns >= 1) localState.condNSurv = ns;
      else { nsEl.value = String(localState.condNSurv ?? 1); bad.push('생존 수량 N(≥1 정수)'); }
    }
    if (bad.length > 0) showToast(`유효하지 않은 입력(${bad.join(', ')})을 직전 값으로 복원했습니다.`);
    const wrap = body.querySelector('#calc-cond-wrap');
    if (wrap) {
      wrap.innerHTML = renderConditionalHtml();
      bindCommonInteractions(wrap);
    }
  };
  body.querySelector('#cond-t0-in')?.addEventListener('change', updateCond);
  body.querySelector('#cond-dt-in')?.addEventListener('change', updateCond);
  body.querySelector('#cond-nsurv-in')?.addEventListener('change', updateCond);
  body.querySelectorAll('.js-bx-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      localState.calcBxRows = btn.dataset.vals.split(',').map(Number);
      renderCalculatorTab(body, ctx);
    });
  });
  body.querySelector('#btn-bx-add').addEventListener('click', () => {
    if (localState.calcBxRows.length >= 12) { showToast('최대 12행까지 추가할 수 있습니다.'); return; }
    localState.calcBxRows.push(20);
    renderCalculatorTab(body, ctx);
  });
  const refreshBxWrap = (focusIdx = null) => {
    const wrap = body.querySelector('#calc-bx-wrap');
    if (!wrap) { renderCalculatorTab(body, ctx); return; }
    wrap.innerHTML = renderBxTableHtml();
    bindCommonInteractions(wrap);
    bindBxRows();
    if (focusIdx !== null) {
      wrap.querySelector(`.js-bx-in[data-idx="${focusIdx}"]`)?.focus();
    }
  };
  const bindBxRows = () => {
    body.querySelectorAll('.js-bx-in').forEach(el => {
      const update = () => {
        const idx = Number(el.dataset.idx);
        localState.calcBxRows[idx] = parseFloat(el.value);
        const ae = document.activeElement;
        const keepFocus = ae && ae.classList?.contains('js-bx-in') ? Number(ae.dataset.idx) : null;
        refreshBxWrap(keepFocus);
      };
      el.addEventListener('change', update);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); update(); } });
    });
    body.querySelectorAll('.js-bx-del').forEach(btn => {
      btn.addEventListener('click', () => {
        if (localState.calcBxRows.length <= 1) return;
        localState.calcBxRows.splice(Number(btn.dataset.idx), 1);
        refreshBxWrap();
      });
    });
  };
  bindBxRows();

  body.querySelectorAll('.js-calc-metric').forEach(btn => {
    btn.addEventListener('click', () => {
      localState.calcTimeMetric = btn.dataset.metric;
      renderCalculatorTab(body, ctx);
    });
  });
  body.querySelector('#btn-time-reset').addEventListener('click', () => {
    localState.calcTimeRows = makeDefaultTimes(r);
    refreshTimeWrap();
  });
  body.querySelector('#btn-time-add').addEventListener('click', () => {
    if (localState.calcTimeRows.length >= 12) { showToast('최대 12행까지 추가할 수 있습니다.'); return; }
    const last = localState.calcTimeRows[localState.calcTimeRows.length - 1];
    localState.calcTimeRows.push(Number.isFinite(last) && last > 0 ? Math.round(last * 1.5) : 100);
    refreshTimeWrap();
  });
  const refreshTimeWrap = (focusIdx = null) => {
    const wrap = body.querySelector('#calc-time-wrap');
    if (!wrap) { renderCalculatorTab(body, ctx); return; }
    wrap.innerHTML = renderTimeTableHtml();
    bindCommonInteractions(wrap);
    bindTimeRows();
    if (focusIdx !== null) {
      wrap.querySelector(`.js-time-in[data-idx="${focusIdx}"]`)?.focus();
    }
  };
  const bindTimeRows = () => {
    body.querySelectorAll('.js-time-in').forEach(el => {
      const update = () => {
        const idx = Number(el.dataset.idx);
        localState.calcTimeRows[idx] = parseFloat(el.value);
        const ae = document.activeElement;
        const keepFocus = ae && ae.classList?.contains('js-time-in') ? Number(ae.dataset.idx) : null;
        refreshTimeWrap(keepFocus);
      };
      el.addEventListener('change', update);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); update(); } });
    });
    body.querySelectorAll('.js-time-del').forEach(btn => {
      btn.addEventListener('click', () => {
        if (localState.calcTimeRows.length <= 1) return;
        localState.calcTimeRows.splice(Number(btn.dataset.idx), 1);
        refreshTimeWrap();
      });
    });
  };
  bindTimeRows();
  bindCommonInteractions(body);
}

// ═══════════════════════════════════════════════════════════════
// 5. 번인(Burn-in) 최적 시간 산출 (#analysis/burnin)
// ═══════════════════════════════════════════════════════════════
function renderBurnInTab(body, shellContainer, ctx) {
  const unit = ctx.state.unit;
  const unitShort = unit === '시간' ? 'h' : unit;
  const r = (localState.useGroups && localState.groupResult?.groups?.length >= 2)
    ? localState.groupResult.groups[Math.max(0, Math.min(localState.activeGroupIdx, localState.groupResult.groups.length - 1))].result
    : getActiveResult();

  const loadPresetAndRun = (sampleKey, distChoice, defaultW) => {
    const s = SAMPLES[sampleKey];
    if (!s) return;
    syncInputType('standard');
    localState.sampleKey = sampleKey;
    localState.selectedDist = distChoice;
    localState.burnInWarranty = defaultW;
    const copied = s.rows.map(row => row.slice());
    localState.rowsByType.standard = copied;
    localState.rawRows = copied;
    try {
      recomputeFromState();
      localState.subTab = 'burnin';
      if (ctx.syncSubTab) ctx.syncSubTab('analysis', 'burnin');
      renderShell(shellContainer, ctx);
    } catch (e) {
      showToast(`예제 분석 오류: ${e.message}`);
    }
  };

  if (!r) {
    body.innerHTML = `
      <div class="glass-card empty-state" style="padding:2rem 1.5rem">
        <div class="ana-empty-badge" style="margin:0 auto 0.65rem">번인 최적화</div>
        <h3 class="section-title" style="margin:0 0 0.45rem">먼저 수명 분포 적합 결과가 필요합니다</h3>
        <p class="muted-text" style="margin:0 0 1rem;font-size:0.86rem">
          "1. 데이터 입력 &amp; 요약"에서 데이터를 분석하거나, 아래 초기 결함 예제를 바로 불러와 번인 최적 시간을 확인할 수 있습니다.
        </p>
        <div style="display:flex;gap:0.5rem;justify-content:center;flex-wrap:wrap">
          <button type="button" id="bi-go-input" class="btn btn-primary btn-sm">1. 데이터 입력으로 이동</button>
          <button type="button" id="bi-load-infant" class="btn btn-secondary btn-sm">초기 결함형 (β&lt;1) 예제</button>
          <button type="button" id="bi-load-mixture" class="btn btn-secondary btn-sm">이중 고장 모드 (Mixture) 예제</button>
        </div>
      </div>`;
    body.querySelector('#bi-go-input')?.addEventListener('click', () => {
      localState.subTab = 'input';
      if (ctx.syncSubTab) ctx.syncSubTab('analysis', 'input');
      renderShell(shellContainer, ctx);
    });
    body.querySelector('#bi-load-infant')?.addEventListener('click', () => loadPresetAndRun('infant', 'weibull', 2000));
    body.querySelector('#bi-load-mixture')?.addEventListener('click', () => loadPresetAndRun('mixture', 'weibull_mixture', 300));
    return;
  }

  const defaultW = (Number.isFinite(localState.burnInWarranty) && localState.burnInWarranty > 0)
    ? localState.burnInWarranty
    : (r.distribution === 'weibull_mixture'
      ? Math.max(50, Math.round(r.params.alpha2 * 0.4))
      : Math.max(100, Math.round(Math.min(Number.isFinite(r.mttf) ? r.mttf * 0.5 : 1000, 5000))));
  localState.burnInWarranty = defaultW;

  const fmtIntKR = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString('ko-KR') : '—');
  const fmtCost = (v) => (Number.isFinite(v) ? `${Math.round(v).toLocaleString('ko-KR')}원` : '—');
  const fmtPpm = (v) => (Number.isFinite(v) ? `${Math.round(v).toLocaleString('ko-KR')} ppm` : '—');

  const biGroups = (localState.useGroups && localState.groupResult?.groups?.length >= 2) ? localState.groupResult.groups : null;
  const biActiveGroupName = biGroups
    ? biGroups[Math.max(0, Math.min(localState.activeGroupIdx || 0, biGroups.length - 1))]?.name || null
    : null;
  const biGroupSwitchHtml = biGroups
    ? `<div class="glass-card" style="padding:0.6rem 0.9rem;margin-bottom:0.75rem;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem">
        <span class="badge-chip">번인 분석 대상 그룹</span>
        ${renderGroupSwitcherHtml()}
      </div>`
    : '';
  const isCRSysBI = localState.dataMode === 'competing' && localState.competingResult && localState.crViewScope !== 'mode';
  body.innerHTML = `
    ${renderContextBarHtml(r, { idPrefix: 'bi', showGroupBar: false, activeLabel: biActiveGroupName, disableConfidence: isCRSysBI, disableConfTitle: '경쟁 위험 전체 시스템(R_sys) 번인 평가는 점추정 전용입니다.' })}
    ${biGroupSwitchHtml}
    <div class="grid-cols-1-2">
      <div class="glass-card">
        <h3 class="section-title">번인(Burn-in) 공정 · 비용 설정</h3>
        <div class="form-group">
          ${labelWithHelp(`보증 기간 W (${unitShort})`, '번인 후 필드에 출하된 제품이 생존해야 하는 목표 보증 기간입니다.', 'bi-warranty')}
          <div class="input-with-unit"><input type="number" id="bi-warranty" value="${defaultW}" min="1" step="any"><span class="input-unit">${escHtml(unitShort)}</span></div>
        </div>
        <div class="form-group">
          ${labelWithHelp('번인 가속계수 (AF)', '고온·고전압 가속 번인 시 등가 사용시간 / 실제 챔버 가동시간 배수입니다. 상온 번인은 1을 입력하세요.', 'bi-af')}
          <div class="input-with-unit"><input type="number" id="bi-af" value="${localState.burnInAF}" min="1" step="any"><span class="input-unit">×</span></div>
        </div>
        <div class="form-row">
          <div class="form-group">
            ${labelWithHelp(`가동 단가 (원/${unitShort})`, '실제 챔버 가동 1단위시간당 1대 비용(전력·감가·인건비).', 'bi-cost-hr')}
            <input type="number" id="bi-cost-hr" value="${localState.burnInCostPerHr}" min="0" step="any">
          </div>
          <div class="form-group">
            ${labelWithHelp('투입 고정비 (원/대)', '번인 적용 시(t_b > 0) 발생하는 대당 지그/물류/검사 고정비.', 'bi-cost-fix')}
            <input type="number" id="bi-cost-fix" value="${localState.burnInFixedCost}" min="0" step="any">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            ${labelWithHelp('공장 폐기 비용 (원/대)', '번인 중 탈락한 불량품 1대당 제조원가·폐기 손실.', 'bi-scrap')}
            <input type="number" id="bi-scrap" value="${localState.burnInScrapCost}" min="0" step="any">
          </div>
          <div class="form-group">
            ${labelWithHelp('필드 보증 비용 (원/건)', '보증 기간 내 필드 고장 1건당 교체·출장·클레임 총비용.', 'bi-war-cost')}
            <input type="number" id="bi-war-cost" value="${localState.burnInWarrantyCost}" min="0" step="any">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            ${labelWithHelp('목표 보증 불량률 (PPM, 선택)', '입력 시 비용 최적점과 별도로 해당 PPM을 만족하는 최소 번인 시간을 역산합니다.', 'bi-target-ppm')}
            <input type="number" id="bi-target-ppm" value="${escHtml(String(localState.burnInTargetPpm ?? ''))}" min="1" max="999999" placeholder="선택 (예: 50000)">
          </div>
          <div class="form-group">
            ${labelWithHelp(`탐색 상한 (${unitShort}, 선택)`, '비워두면 분포 특성에 맞춰 자동 설정합니다.', 'bi-max-t')}
            <input type="number" id="bi-max-t" value="${escHtml(String(localState.burnInMaxTime ?? ''))}" min="1" placeholder="자동">
          </div>
        </div>
        <button type="button" id="bi-run" class="btn btn-primary" style="width:100%">최적 번인 시간 계산</button>
        <div id="bi-err" style="display:none;margin-top:0.65rem"></div>
        <div style="display:flex;gap:0.4rem;margin-top:0.65rem;flex-wrap:wrap">
          <button type="button" id="bi-preset-infant" class="btn btn-secondary btn-xs" style="flex:1">β&lt;1 예제</button>
          <button type="button" id="bi-preset-mix" class="btn btn-secondary btn-xs" style="flex:1">Mixture 예제</button>
        </div>
      </div>

      <div id="bi-result"></div>
    </div>
  `;

  const resetInputs = () => {
    localState.burnInWarranty = r.distribution === 'weibull_mixture' ? Math.max(50, Math.round(r.params.alpha2 * 0.4)) : 2000;
    localState.burnInAF = 1;
    localState.burnInFixedCost = 0;
    localState.burnInCostPerHr = 50;
    localState.burnInScrapCost = 50000;
    localState.burnInWarrantyCost = 500000;
    localState.burnInTargetPpm = '';
    localState.burnInMaxTime = '';
    renderBurnInTab(body, shellContainer, ctx);
  };

  const runBurnIn = () => {
    const errEl = body.querySelector('#bi-err');
    const resEl = body.querySelector('#bi-result');
    clearInlineError(errEl);
    try {
      const wVal = parseFloat(body.querySelector('#bi-warranty').value);
      const afVal = parseFloat(body.querySelector('#bi-af').value);
      const cHr = parseFloat(body.querySelector('#bi-cost-hr').value);
      const cFix = parseFloat(body.querySelector('#bi-cost-fix').value);
      const cScr = parseFloat(body.querySelector('#bi-scrap').value);
      const cWar = parseFloat(body.querySelector('#bi-war-cost').value);
      const tPpmRaw = body.querySelector('#bi-target-ppm').value.trim();
      const maxTRaw = body.querySelector('#bi-max-t').value.trim();

      localState.burnInWarranty = wVal;
      localState.burnInAF = afVal;
      localState.burnInCostPerHr = cHr;
      localState.burnInFixedCost = cFix;
      localState.burnInScrapCost = cScr;
      localState.burnInWarrantyCost = cWar;
      localState.burnInTargetPpm = tPpmRaw;
      localState.burnInMaxTime = maxTRaw;

      const isCRSys = localState.dataMode === 'competing' && localState.competingResult && localState.crViewScope !== 'mode';
      const crActiveNames = isCRSys
        ? ((Array.isArray(localState.activeModes) && localState.activeModes.length > 0) ? localState.activeModes : localState.competingResult.activeDefault)
        : [];
      const biTarget = isCRSys
        ? {
            distribution: 'competing_system',
            params: { activeModes: crActiveNames },
            sfFn: (t) => evaluateCompetingSystemAt(localState.competingResult.modes, crActiveNames, t).rSys,
            mttf: solveCompetingSystemBx(localState.competingResult.modes, crActiveNames, 50) ?? r.mttf,
            confidence: localState.confidence / 100,
          }
        : r;
      const bi = optimizeBurnIn(biTarget, {
        warrantyPeriod: wVal,
        afBurnIn: afVal,
        fixedCost: cFix,
        burnInCostPerUnitTime: cHr,
        scrapCost: cScr,
        warrantyCost: cWar,
        targetFieldPpm: tPpmRaw === '' ? null : Number(tPpmRaw),
        maxBurnInTime: maxTRaw === '' ? null : Number(maxTRaw),
      });
      const insight = explainBurnIn(bi, unit);
      const opt = bi.optimal;
      const base = bi.baseline;

      const ppmBadge = (() => {
        if (!bi.targetPpmResult) return '';
        const tr = bi.targetPpmResult;
        if (tr.status === 'already_met') return `<span class="goal-badge goal-pass">목표 PPM 충족 (번인 불필요)</span>`;
        if (tr.status === 'achievable') return `<span class="goal-badge goal-pass">목표 PPM 달성 가능: 등가 ${fmtIntKR(tr.tBurnIn)}${escHtml(unitShort)}</span>`;
        if (tr.status === 'ineligible') return `<span class="goal-badge goal-fail">번인 비적합 (역효과 구간)</span>`;
        return `<span class="goal-badge goal-warn">목표 PPM 미달 (최소 도달 ${fmtPpm(tr.minAchievablePpm)})</span>`;
      })();

      const allowSwitchMix = !localState.useGroups && localState.dataMode !== 'competing' && (r.dataSummary?.nFailures ?? 0) >= 5 && r.distribution !== 'weibull_mixture';
      const competingSingleWarn = isCRSys
        ? `<div class="info-box" style="margin-bottom:0.75rem"><div><strong>경쟁 위험 전체 시스템 R_sys 기준 번인 평가</strong> — 활성 고장모드(${escHtml(crActiveNames.join(', '))})의 결합 생존함수 <code>∏ R_k(t)</code>로 평가하여, 초기고장형 제거 효과와 마모형 모드 수명 소모를 동시에 반영했습니다.</div></div>`
        : localState.dataMode === 'competing'
        ? `<div class="info-box warning" style="margin-bottom:0.75rem"><div><strong>단일 고장모드 기준 분석</strong> — 경쟁 위험 모드에서는 현재 선택된 단일 고장모드만 번인 평가합니다. 타 마모형 고장모드의 수명 소모는 반영되지 않으므로 결과 해석에 주의하세요.</div></div>`
        : '';
      const ineligibleBanner = !bi.eligible ? `
        <div class="info-box warning" style="margin-bottom:0.85rem">
          <div>
            <strong>번인(Burn-in) 비권장 — 역효과 / 무효 구간</strong>
            <p style="margin:0.3rem 0 0.55rem;font-size:0.83rem">${escHtml(bi.ineligibleReason)}</p>
            <div style="display:flex;gap:0.45rem;flex-wrap:wrap">
              ${allowSwitchMix ? `<button type="button" id="bi-switch-mix" class="btn btn-secondary btn-xs">현재 데이터를 Weibull Mixture로 적합</button>` : ''}
              <button type="button" id="bi-try-infant" class="btn btn-secondary btn-xs">초기 결함형(β&lt;1) 예제 체험</button>
            </div>
          </div>
        </div>` : '';

      const betaUncertainBanner = bi.betaUncertain && bi.betaCI ? `
        <div class="info-box warning" style="margin-bottom:0.85rem">
          <div>
            <strong>초기고장형(β &lt; 1) 통계적 불확실성 주의</strong>
            <p style="margin:0.3rem 0 0;font-size:0.83rem">${localState.ciSided === 'one_lower'
              ? `점추정치(β̂ = ${bi.params.beta.toFixed(3)})는 1 미만이지만 ${Math.round((bi.confidence ?? 0.95) * 100)}% 단측 상한(UCB = ${bi.betaCI[1].toFixed(3)})이 1.0 이상입니다. 실제 우발/마모형일 가능성을 배제할 수 없으므로 추가 시료 검증 후 번인을 결정하세요.`
              : `점추정치(β̂ = ${bi.params.beta.toFixed(3)})는 1 미만이지만 ${Math.round((bi.confidence ?? 0.95) * 100)}% 신뢰구간 [${bi.betaCI[0].toFixed(3)}, ${bi.betaCI[1].toFixed(3)}]이 1.0을 포함합니다. 실제 우발/마모형일 가능성을 배제할 수 없으므로 추가 시료 검증 후 번인을 결정하세요.`}</p>
          </div>
        </div>` : '';

      const activePane = localState.burnInPane || 'tradeoff';
      const formulaHtml =
        formulaStep('조건부 보증 불신뢰도 (번인 생존 조건)', `F_W(t_b) = 1 - \\frac{R(t_b + W)}{R(t_b)}, \\quad \\text{PPM} = F_W(t_b) \\times 10^6`) +
        formulaStep('수율 손실 반영 출하 양품 1대당 기대총비용 (Jensen & Petersen / Mi)', `C(t_b) = \\frac{c_0 \\cdot \\mathbb{I}(t_b>0) + c_b \\cdot (t_b / AF) + c_s \\cdot F(t_b)}{R(t_b)} + c_w \\cdot F_W(t_b)`);

      resEl.innerHTML = `
        <div class="glass-card">
          ${competingSingleWarn}${ineligibleBanner}${betaUncertainBanner}
          ${renderMetricStrip([
            {
              label: bi.eligible ? '최적 번인 시간 (등가 t_b*)' : '권장 번인 시간',
              value: bi.eligible ? `${fmtIntKR(opt.tBurnIn)}${escHtml(unitShort)}` : `0${escHtml(unitShort)} (미적용)`,
              sub: bi.eligible && bi.inputs.afBurnIn > 1 ? `챔버 ${fmtNum(opt.chamberTime, 1)}${unitShort} (AF=${bi.inputs.afBurnIn}×)` : '',
              tone: bi.eligible && bi.economicallyBeneficial ? 'accent' : undefined,
            },
            {
              label: '필드 보증 불량률',
              value: fmtPpm(opt.fieldPpm),
              sub: `기준 ${fmtPpm(base.fieldPpm)}`,
              tone: bi.eligible && bi.savings.ppmReduction > 0 ? 'success' : 'warning',
            },
            {
              label: '공장 스크리닝 폐기율',
              value: `${opt.scrapPct.toFixed(2)}%`,
              sub: `출하 수율 ${(opt.survival * 100).toFixed(2)}%`,
              tone: opt.scrapPct > 15 ? 'danger' : undefined,
            },
            {
              label: '양품당 기대비용',
              value: fmtCost(opt.totalCost),
              sub: bi.economicallyBeneficial ? `-${fmtCost(bi.savings.costPerUnit)} (-${bi.savings.costPct.toFixed(1)}%)` : `기준 ${fmtCost(base.totalCost)}`,
              tone: bi.economicallyBeneficial ? 'success' : undefined,
            },
          ])}
          ${ppmBadge ? `<div style="margin:-0.3rem 0 0.65rem">${ppmBadge}</div>` : ''}
          ${renderInsightCard(insight, 'burnin')}

          <div class="seg-tabs">
            <button type="button" class="seg-btn${activePane === 'tradeoff' ? ' active' : ''}" data-pane="tradeoff">PPM · 폐기율 차트</button>
            <button type="button" class="seg-btn${activePane === 'cost' ? ' active' : ''}" data-pane="cost">비용 최적화 곡선</button>
            <button type="button" class="seg-btn${activePane === 'table' ? ' active' : ''}" data-pane="table">시나리오 비교 표</button>
            <button type="button" class="seg-btn${activePane === 'formula' ? ' active' : ''}" data-pane="formula">수식</button>
          </div>

          <div class="seg-pane${activePane === 'tradeoff' ? ' active' : ''}" data-pane="tradeoff">
            <h4 class="chart-title">등가 번인 시간(t_b) vs 필드 보증 PPM · 공장 폐기율(%)</h4>
            <div class="chart-container" style="height:290px"><canvas id="bi-tradeoff-chart"></canvas></div>
          </div>

          <div class="seg-pane${activePane === 'cost' ? ' active' : ''}" data-pane="cost">
            <h4 class="chart-title">등가 번인 시간(t_b) vs 양품 1대당 기대비용 C(t_b)</h4>
            <div class="chart-container" style="height:290px"><canvas id="bi-cost-chart"></canvas></div>
          </div>

          <div class="seg-pane${activePane === 'table' ? ' active' : ''}" data-pane="table">
            <div class="table-wrapper">
              <table class="compact-ci-table" data-export-table="burnin-scenarios.csv">
                <thead>
                  <tr>
                    <th class="nowrap-cell">구분</th>
                    <th class="nowrap-cell">등가 t_b (${escHtml(unitShort)})</th>
                    <th class="nowrap-cell">챔버 시간</th>
                    <th class="nowrap-cell">폐기율 (%)</th>
                    <th class="nowrap-cell">필드 PPM</th>
                    <th class="nowrap-cell">공장 비용</th>
                    <th class="nowrap-cell">보증 비용</th>
                    <th class="nowrap-cell">총 기대비용</th>
                  </tr>
                </thead>
                <tbody>
                  ${bi.scenarios.map(sc => `<tr${sc.tag.includes('최적') ? ' class="row-selected"' : ''}>
                    <td class="nowrap-cell"><strong>${escHtml(sc.tag)}</strong></td>
                    <td class="nowrap-cell">${fmtNum(sc.tBurnIn, 1)}</td>
                    <td class="nowrap-cell">${fmtNum(sc.chamberTime, 1)}</td>
                    <td class="nowrap-cell">${sc.scrapPct.toFixed(2)}%</td>
                    <td class="nowrap-cell">${fmtIntKR(sc.fieldPpm)}</td>
                    <td class="nowrap-cell">${Number.isFinite(sc.factoryCostPerGood) ? fmtIntKR(sc.factoryCostPerGood) : '발산'}</td>
                    <td class="nowrap-cell">${fmtIntKR(sc.fieldCostPerGood)}</td>
                    <td class="nowrap-cell"><strong>${Number.isFinite(sc.totalCost) ? fmtIntKR(sc.totalCost) : '발산'}</strong></td>
                  </tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="seg-pane${activePane === 'formula' ? ' active' : ''}" data-pane="formula">
            <div class="formula-section">${formulaHtml}</div>
            <p class="muted-text" style="font-size:0.76rem;margin-top:0.55rem">
              참고: 폐기율이 <code>F(t_b)</code>일 때 양품 1대 출하를 위해 평균 <code>1 / R(t_b)</code>대가 번인에 투입됩니다. 가속 번인(<code>AF &gt; 1</code>) 적용 시 가동 단가 <code>c_b</code>는 등가 시간이 아닌 <strong>실제 챔버 가동 시간(<code>t_b / AF</code>)</strong> 기준입니다.
            </p>
          </div>

          ${renderAuditMeta([
            `적합 분포: ${isCRSys ? '경쟁 위험 전체 시스템 (R_sys)' : (DIST_LABELS[r.distribution] || r.distribution)}`,
            `보증 기간: ${fmtIntKR(bi.inputs.warrantyPeriod)}${unitShort} · AF=${bi.inputs.afBurnIn}×`,
            `탐색 범위: 0 ~ ${fmtIntKR(bi.tMax)}${unitShort} (정밀 최적화)`,
          ])}
        </div>
      `;

      bindCommonInteractions(resEl);
      initSegmentTabs(resEl, (paneId) => {
        localState.burnInPane = paneId;
        if (paneId === 'tradeoff' || paneId === 'cost') Charts.resizeAll();
        if (paneId === 'formula') renderKaTeX(resEl);
      });
      if (activePane === 'formula') renderKaTeX(resEl);
      Charts.drawBurnInTradeoff('bi-tradeoff-chart', bi, unit);
      Charts.drawBurnInCost('bi-cost-chart', bi, unit);

      resEl.querySelector('#bi-switch-mix')?.addEventListener('click', () => {
        localState.selectedDist = 'weibull_mixture';
        try {
          recomputeFromState();
          renderBurnInTab(body, shellContainer, ctx);
        } catch (err) {
          showToast(`Mixture 적합 오류: ${err.message}`);
        }
      });
      resEl.querySelector('#bi-try-infant')?.addEventListener('click', () => loadPresetAndRun('infant', 'weibull', 2000));
    } catch (e) {
      Charts.destroyAll();
      if (resEl) {
        resEl.innerHTML = `
          <div class="ana-empty-guide">
            <div class="ana-empty-badge" style="color:var(--danger);border-color:rgba(239,68,68,0.35);background:var(--danger-bg)">입력 오류</div>
            <h3 class="section-title" style="margin:0.5rem 0 0.35rem">번인 최적화를 완료할 수 없습니다</h3>
            <p class="muted-text" style="margin:0 0 0.85rem;font-size:0.86rem">${escHtml(e.message)}</p>
            <button type="button" id="bi-err-reset" class="btn btn-secondary btn-sm">기본 설정으로 초기화</button>
          </div>`;
        resEl.querySelector('#bi-err-reset')?.addEventListener('click', resetInputs);
      }
      renderInlineError(errEl, e.message, { resetLabel: '기본 설정으로 초기화', onReset: resetInputs });
    }
  };

  bindContextBar(body, 'bi', () => renderBurnInTab(body, shellContainer, ctx), { activeGroupName: biActiveGroupName });
  body.querySelector('#bi-run').addEventListener('click', () => { runBurnIn(); scrollToResultOnMobile(body.querySelector('#bi-result')); });
  body.querySelector('#bi-preset-infant').addEventListener('click', () => loadPresetAndRun('infant', 'weibull', 2000));
  body.querySelector('#bi-preset-mix').addEventListener('click', () => loadPresetAndRun('mixture', 'weibull_mixture', 300));
  ['#bi-warranty', '#bi-af', '#bi-cost-hr', '#bi-cost-fix', '#bi-scrap', '#bi-war-cost', '#bi-target-ppm', '#bi-max-t'].forEach(sel => {
    const el = body.querySelector(sel);
    if (!el) return;
    el.addEventListener('change', runBurnIn);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); runBurnIn(); }
    });
  });
  bindCommonInteractions(body);
  runBurnIn();
}
