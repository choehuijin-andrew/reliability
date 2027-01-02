/**
 * verify_insights_and_ui.mjs — Insights tests + static ES Module integrity check
 * Run: node tests/verify_insights_and_ui.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { SCENARIOS, GLOSSARY, DECISION_STEPS, EA_BENCHMARKS } from '../js/insights/advisor.js';
import {
  explainSamplePlan,
  explainAccelerationDesign,
  explainALT,
  explainLifeAnalysis,
  explainWarranty,
  explainDegradation,
  explainADT,
  explainGroupComparison,
  explainCompetingRisks,
  explainBurnIn,
  explainDestructiveDegradation,
  explainSystemRBD,
  explainReliabilityGrowth,
} from '../js/insights/explainer.js';
import { formatReportSummary } from '../js/insights/report-text.js';
import { optimizeBurnIn, analyze as analyzeLife, customCalculate, buildFourInOneProbPlots, computeConditionalReliability, predictSurvivingFailures, compareGroups, computeInfluenceB10 } from '../js/engines/life-analysis.js';
import { computeAF, designTest, invertRequiredStress, calcMissionProfileAF } from '../js/engines/acceleration.js';
import { fitALT, predictALTCondition } from '../js/engines/alt-analysis.js';
import { parseNumericCell, parseTabularText } from '../js/core/parser.js';
import { AQLStandards, compareTwoProportions, calculateAOQCurve } from '../js/engines/sample-planning.js';
import { analyzeADT, analyzeGeneral, analyzeDestructiveDegradation, compareDestructiveModels } from '../js/engines/degradation.js';
import { analyzeSystemRBD } from '../js/engines/system-rbd.js';
import { analyzeReliabilityGrowth, analyzeGroupedReliabilityGrowth } from '../js/engines/reliability-growth.js';
import { evalCDF, preprocessNevada, fitDistributions, forecast, forecastWithCI, analyzeSeasonality, generateBatchHeatmap, analyzeWarrantySensitivity } from '../js/engines/warranty.js';
import { renderBetaBadge, renderMetricStrip, termHelp, labelWithHelp, helpTooltip, computeReliabilityRates, renderAuditMeta, sanitizeLatexSci, formatLifeTranslation, formatAFTranslation, formatFITTranslation } from '../js/ui/components.js';
import { getSessionSnapshot as getAnaSnap, restoreSessionSnapshot as restoreAnaSnap } from '../js/ui/views/analysis-view.js';
import { getSessionSnapshot as getPlanSnap, restoreSessionSnapshot as restorePlanSnap } from '../js/ui/views/planning-view.js';

let passed = 0;
let failed = 0;

function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${name}`);
  } else {
    failed++;
    console.log(`  [FAIL] ${name} -- ${detail}`);
  }
}

console.log('\n[1] Insights & Advisor Unit Tests');
check('SCENARIOS has 6 cards matching analysis tabs (3x2 grid)',
  SCENARIOS.length === 6 &&
  SCENARIOS.some(s => s.tab === 'acceleration' && s.quickLinks.some(q => q.subTab === 'analysis'))
);
check('GLOSSARY has 16 terms', GLOSSARY.length === 16);

const srIns = explainSamplePlan('success_run', { confidence: 90, reliability: 99, allowedFailures: 0, nextCN: 388 }, { n: 230 });
check('Sample plan warns on large n > 100', srIns.risks.some(r => r.level === 'warning'));

const aqlIns = explainSamplePlan('aql', { lotSize: 10, level: 'II', aql: 0.1, type: 'Normal' }, {
  n: 125, effectiveN: 10, ac: 0, re: 1, code: 'B', usedCode: 'K', arrowDir: 'D', arrowPath: 'B → K',
  fullInspectionRequired: true, hasGap: false, gapNote: null,
});
check('AQL warns on fullInspectionRequired', aqlIns.risks.some(r => r.title.includes('전수검사')));

const aqlGapIns = explainSamplePlan('aql', { lotSize: 1000, level: 'II', aql: 1.0, type: 'Reduced', standard: 'z14' }, {
  n: 32, effectiveN: 32, ac: 1, re: 3, code: 'J', usedCode: 'J', arrowDir: null, arrowPath: null,
  fullInspectionRequired: false, hasGap: true, gapNote: '불량 수가 2개이면 로트는 합격하되, 다음 로트부터 보통검사로 복귀합니다.',
  standard: 'z14',
});
check('AQL reduced gap note is exposed directly in implications body',
  aqlGapIns.implications.some(l => l.includes('공백 구간 규칙')) &&
  aqlGapIns.risks.some(r => r.level === 'warning' && r.title.includes('공백'))
);

const aqlIsoReducedIns = explainSamplePlan('aql', { lotSize: 1500, level: 'II', aql: 2.5, type: 'Reduced', standard: 'iso1999' }, {
  n: 50, effectiveN: 50, ac: 4, re: 5, code: 'K', usedCode: 'K', arrowDir: null, arrowPath: null,
  fullInspectionRequired: false, hasGap: false, gapNote: null,
  standard: 'iso1999',
});
check('AQL ISO 2859-1:1999 reduced explains gap elimination without gap warning',
  aqlIsoReducedIns.implications.some(l => l.includes('공백 구간을 폐지')) &&
  !aqlIsoReducedIns.risks.some(r => r.title.includes('공백'))
);

const accIns = explainAccelerationDesign('arrhenius', { beta: 2, targetLife: 20000, bxPercent: 10, confidence: 0.9 }, 250, {
  goal: 'test_time', n: 10, requiredTestTime: 50, etaUse: 60000, allowedFailures: 0,
}, { matchedInputs: true, verified: true, source: 'JEDEC', targetVal: 250, relError: 0 });
check('Acceleration warns on over-acceleration (AF > 100)', accIns.risks.some(r => r.level === 'danger' && r.title.includes('과가속')));
check('Acceleration reportText includes warning', accIns.reportText.includes('과가속'));

const lifeIns = explainLifeAnalysis({
  distribution: 'weibull',
  params: { alpha: 500, beta: 2.2 },
  mttf: 443,
  mttfF: 0.53,
  confidence: 0.9,
  bxLife: { B10: { estimate: 180, lower: 50, upper: 260 } },
  betaInterpretation: { type: 'wearout', message: '마모 고장' },
  deltaAICcSecond: 1.2,
  comparison: [{ dist: 'weibull' }, { dist: 'lognormal' }],
  dataSummary: { nFailures: 3, nCensored: 27, nTotal: 30 },
});
check('Life insight detects small failures, high censoring, wide CI, close AICc',
  lifeIns.risks.some(r => r.title.includes('소표본')) &&
  lifeIns.risks.some(r => r.title.includes('중도절단')) &&
  lifeIns.risks.some(r => r.title.includes('넓은 B10')) &&
  lifeIns.implications.some(l => l.includes('우열이 미미'))
);

const normNegIns = explainLifeAnalysis({
  distribution: 'normal',
  params: { mu: 500, sigma: 300 },
  mttf: 500,
  mttfF: 0.5,
  confidence: 0.95,
  bxLife: { B10: { estimate: 115, lower: -424.8, upper: 260 } },
  betaInterpretation: null,
  deltaAICcSecond: 5,
  comparison: [{ dist: 'normal' }, { dist: 'weibull' }],
  dataSummary: { nFailures: 10, nCensored: 0, nTotal: 10 },
});
check('Life insight warns when Normal 2P B10 lower bound is negative',
  normNegIns.risks.some(r => r.level === 'warning' && r.title.includes('음수 수명 하한'))
);

const warIns = explainWarranty(
  { summary: { totalUnits: 10000, totalFailures: 50, failureRatePct: 0.5 } },
  { name: 'weibull', displayName: 'Weibull 2P', params: { beta: 2.1, eta: 40 } },
  { totalFailures: 18, totalFailures_PI: [10, 28], totalCost: 900000, totalCost_CI: [700000, 1100000], totalCost_PI: [500000, 1400000], peakMonth: 9, peakFailures: 3.1, monthly: Array(12).fill({}) },
  { seasonalIndices: [1, 1, 1.35, 1, 1, 1, 1, 1, 1, 1, 1, 1], description: '3월 급증' },
  { heatmapData: [{ cohortName: '2기 출하', rates: [{ age: 3, anomaly: true }] }] }
);
check('Warranty insight flags anomaly batch & seasonality',
  warIns.risks.some(r => r.level === 'danger' && r.title.includes('이상 출하 배치')) &&
  warIns.risks.some(r => r.title.includes('계절성'))
);

const warBigIns = explainWarranty(
  { summary: { totalUnits: 81000, totalFailures: 520, failureRatePct: 0.64 } },
  { name: 'weibull', displayName: 'Weibull 2P', params: { beta: 1.8, eta: 36 } },
  {
    totalFailures: 7555.8,
    totalFailures_PI: [7100, 8000],
    totalCost: 377791042,
    totalCost_CI: [350000000, 405000000],
    totalCost_Plugin: [345000000, 410000000],
    totalCost_PI: [330000000, 430000000],
    peakMonth: 12,
    peakFailures: 820.5,
    monthly: Array(12).fill({}),
  },
  null,
  null
);
check('Warranty large KRW costs use comma formatting (no exponential e+)',
  warBigIns.headline.includes('377,791,042원') &&
  !warBigIns.headline.includes('e+') &&
  !warBigIns.implications.join(' ').includes('e+') &&
  !warBigIns.implications.join(' ').includes('< Plug-in') &&
  warBigIns.reportText.includes('377,791,042원') &&
  !warBigIns.reportText.includes('e+'),
  `headline=${warBigIns.headline}`
);

const altIns = explainALT({
  distribution: 'weibull',
  beta: 2.0,
  confidence: 0.95,
  stressParameters: [{ symbol: 'Ea', name: '온도', label: 'Ea', unit: 'eV', value: 0.7, lower: 0.5, upper: 0.9 }],
  dataSummary: { nFailures: 20, nCensored: 0 },
  useCondition: { bxLife: { B10: { estimate: 50000, lower: 30000, upper: 80000 } }, groupAFs: [{ af: 40 }] },
});
check('ALT insight returns structured 3-tier object', Boolean(altIns.headline && altIns.implications.length && altIns.reportText));

const degIns = explainDegradation({
  summary: { nUnits: 4, nLifetimesEstimated: 4, nCensoredUnits: 0, medianLifetime: 1200 },
  globalModels: [{ label: 'Linear', r2: 0.72 }],
  lifetimeDist: null,
});
check('Degradation insight warns on low R²', degIns.risks.some(r => r.level === 'warning' && r.title.includes('R²')));

const adtIns = explainADT({
  Ea: 0.65, EaCI: [0.55, 0.75], altR2: 0.78, useTemp: 25, b_use: 1e-4, confidence: 0.9,
  conservativeEa: 0.55, conservativeB10: 14000,
  distributionFit: { bxLife: { B10: { estimate: 25000 } } },
});
check('ADT insight warns on low Arrhenius R² and explains 2-stage CI limitation',
  adtIns.risks.some(r => r.title.includes('Arrhenius 적합도')) &&
  adtIns.implications.some(l => l.includes('2단계 근사법')) &&
  adtIns.implications.some(l => l.includes('보수적 B10'))
);

const rep = formatReportSummary({ title: 'T', headline: 'H', metrics: [{ label: 'A', value: '1' }], implications: ['I'], risks: [] });
check('formatReportSummary outputs structured Korean text', rep.includes('■ 핵심 결론: H'));

const abIns = explainGroupComparison({
  distribution: 'weibull',
  confidence: 0.95,
  groups: [
    { name: '기존(A)', result: { bxLife: { B10: { estimate: 120 } }, mttf: 300, dataSummary: { nFailures: 7, nCensored: 2 } } },
    { name: '개선(B)', result: { bxLife: { B10: { estimate: 420 } }, mttf: 750, dataSummary: { nFailures: 7, nCensored: 2 } } },
  ],
  pairwise: [{
    groupA: '기존(A)', groupB: '개선(B)', contourOverlap: false, b10A: 120, b10B: 420, b10Ratio: 3.5,
    b10RatioCI: [1.9, 6.2],
    lrt: { stat: 12.4, df: 2, pValue: 0.002, significant: true },
  }],
});
check('explainGroupComparison flags significant difference with LRT p-value & ratio CI',
  abIns.headline.includes('유의미한 수명 차이') &&
  abIns.headline.includes('0.0020') &&
  abIns.implications.some(l => l.includes('우도비 검정'))
);

const crIns = explainCompetingRisks({
  distribution: 'weibull',
  summary: { nModes: 2, nEstimableModes: 2 },
  systemAll: { b10: 210 },
  modes: [
    { mode: '솔더크랙', nFailures: 6, sharePct: 60, estimable: true, result: { bxLife: { B10: { estimate: 250 } }, mttf: 420 } },
    { mode: 'IC소손', nFailures: 4, sharePct: 40, estimable: true, result: { bxLife: { B10: { estimate: 480 } }, mttf: 780 } },
  ],
  whatIfByMode: [
    { mode: '솔더크랙', b10Without: 480, gain: 270, ratio: 2.29, dominant: true },
    { mode: 'IC소손', b10Without: 250, gain: 40, ratio: 1.19, dominant: false },
  ],
});
check('explainCompetingRisks highlights dominant failure mode and improvement ratio',
  crIns.headline.includes('솔더크랙') && crIns.headline.includes('2.29배')
);

const adtGllIns = explainADT({
  Ea: 0.65, EaCI: [0.58, 0.72], altR2: 0.96, useTemp: 40, b_use: 1e-4, confidence: 0.95,
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 40 }, { name: '전압(V)', type: 'log', useVal: 5 }],
  stressParams: [
    { shortLabel: 'Ea', label: '온도 활성화 에너지 (Ea)', unit: 'eV', value: 0.65, ci: [0.58, 0.72] },
    { shortLabel: 'n', label: '전압 가속 지수 (n)', unit: '', value: 2.0, ci: [1.8, 2.2] },
  ],
  bootstrapSims: 300,
  bootstrapB10CI: [18000, 34000],
  distributionFit: { bxLife: { B10: { estimate: 25000 } } },
});
check('explainADT formats multi-stress GLL parameters and Bootstrap CI',
  adtGllIns.headline.includes('n=2.000') &&
  adtGllIns.implications.some(l => l.includes('Parametric Bootstrap'))
);

// ── [2] Static Integrity Audit across ALL js/ files & index.html ──
console.log('\n[2] Static ES Module Integrity Audit');

function walk(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full));
    else if (ent.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const jsFiles = walk('js');
check(`JS file count is clean & modular (${jsFiles.length} files)`, jsFiles.length >= 18 && jsFiles.length <= 30, `count=${jsFiles.length}`);

const brokenImports = [];
const syntaxErrors = [];
const alertHits = [];
const jstatHits = [];
const inlineHandlerHits = [];

for (const file of jsFiles) {
  // Syntax check
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (e) {
    syntaxErrors.push({ file, err: String(e.stderr || e.message) });
  }

  const src = fs.readFileSync(file, 'utf8');
  // Import resolution check
  const importRe = /from\s+['"](\.[^'"]+)['"]/g;
  let m;
  while ((m = importRe.exec(src)) !== null) {
    const target = path.resolve(path.dirname(file), m[1].split('?')[0]);
    if (!fs.existsSync(target)) {
      brokenImports.push({ file, importPath: m[1] });
    }
  }
  // No alert() in js/ui/
  if (file.includes(path.join('js', 'ui')) && /\balert\s*\(/.test(src)) {
    alertHits.push(file);
  }
  // No inline onclick= inside js/ui/
  if (file.includes(path.join('js', 'ui')) && /\bonclick\s*=/i.test(src)) {
    inlineHandlerHits.push(file);
  }
  // No jStat reference anywhere in js/
  if (/\bjStat\b/.test(src)) {
    jstatHits.push(file);
  }
}

const indexHtml = fs.readFileSync('index.html', 'utf8');
check('Zero syntax errors (node --check on all js/ files)', syntaxErrors.length === 0, JSON.stringify(syntaxErrors));
check('All relative ES module imports resolve cleanly', brokenImports.length === 0, JSON.stringify(brokenImports));
check('Zero alert() calls in js/ui/', alertHits.length === 0, JSON.stringify(alertHits));
check('Zero inline onclick= handlers in js/ui/', inlineHandlerHits.length === 0, JSON.stringify(inlineHandlerHits));
check('Zero jStat references in js/', jstatHits.length === 0, JSON.stringify(jstatHits));
check('index.html uses type="module" and removed jStat CDN',
  indexHtml.includes('type="module"') && !/jstat/i.test(indexHtml));
const degSrc = fs.readFileSync('js/ui/views/degradation-view.js', 'utf8');
check('Degradation view isolates general/ADT grid state via _hotTab',
  degSrc.includes('let _hotTab = null;') &&
  degSrc.includes('if (!_hot || !_hotTab) return;') &&
  degSrc.includes("_hotTab = 'general';") &&
  degSrc.includes("_hotTab = 'adt';")
);

const cssSrc = fs.readFileSync('css/main.css', 'utf8');
check('CSS nevada-disabled-cell overrides Handsontable white cell background',
  cssSrc.includes('.handsontable td.nevada-disabled-cell')
);
const thBlockMatch = cssSrc.match(/\.table-header,\s*th\s*\{[^}]*\}/);
check('Global table header th no longer forces uppercase symbols',
  Boolean(thBlockMatch) && !/text-transform\s*:\s*uppercase/i.test(thBlockMatch[0])
);
check('renderBetaBadge and termHelp return valid HTML badges/tooltips',
  renderBetaBadge(0.6).includes('초기고장형') &&
  renderBetaBadge(1.0).includes('우발고장형') &&
  renderBetaBadge(2.1).includes('마모고장형') &&
  termHelp('AICc', '설명').includes('term-tip-trigger')
);

const noDirectLoadData = ['js/ui/views/analysis-view.js', 'js/ui/views/acceleration-view.js', 'js/ui/views/degradation-view.js']
  .every(f => !/loadData\(\s*(parsed\.rows|dataOnly)\s*\)/.test(fs.readFileSync(f, 'utf8')));
check('Handsontable loadData never receives raw parsed.rows/dataOnly directly (prevents +2 spare-row count)',
  noDirectLoadData
);

check('Obsolete js/app.js and js/modules/ removed',
  !fs.existsSync('js/app.js') && !fs.existsSync('js/modules'));

const compSrc = fs.readFileSync('js/ui/components.js', 'utf8');
check('attachTableExportTools targets .table-wrapper outside scroll area',
  compSrc.includes(".closest('.table-wrapper, .table-wrap')")
);

const chartSrc = fs.readFileSync('js/ui/charts.js', 'utf8');
check('drawWarrantyForecast uses calendarLabel on X-axis',
  chartSrc.includes('m.calendarLabel || `${m.month}개월`')
);
check('drawALTPlot plots interval/left-censored midpoints',
  chartSrc.includes("구간/좌측 관측중단 중점 (ln t)")
);
check('drawMultiGroupProbPlot includes inverse-transform tooltip formatter',
  chartSrc.slice(chartSrc.indexOf('drawMultiGroupProbPlot')).includes('tooltip:')
);

const accViewSrc = fs.readFileSync('js/ui/views/acceleration-view.js', 'utf8');
check('acceleration-view guards cycle models in FIT tab and prevents stress inversion on handoff',
  accViewSrc.includes('ensureValidStressBounds()') &&
  accViewSrc.includes('getAltSampleRows(') &&
  accViewSrc.includes('failures / 10⁶ ${effUnit}')
);

const anaViewSrc = fs.readFileSync('js/ui/views/analysis-view.js', 'utf8');
check('analysis-view provides 4 isolated input types, empty-sheet default, and competing mode switcher',
  anaViewSrc.includes('const INPUT_TYPES') &&
  anaViewSrc.includes('rowsByType') &&
  anaViewSrc.includes('ana-clear-sheet') &&
  anaViewSrc.includes('js-ana-mode-sel') &&
  !anaViewSrc.includes('rawRows[0]?.length < 4')
);
check('analysis-view isolates grid buffer with _hotBufferKey and avoids minSpareRows bloat',
  anaViewSrc.includes('let _hotBufferKey = null;') &&
  anaViewSrc.includes('if (!_hot || !_hotBufferKey) return;') &&
  anaViewSrc.includes('minSpareRows: 0') &&
  !anaViewSrc.includes('minSpareRows: 2')
);
check('analysis-view aligns import menu left, clears stale results on error, and reports valid/dropped paste counts',
  anaViewSrc.includes('compact-menu compact-menu-left') &&
  anaViewSrc.includes('ana-err-load-sample') &&
  anaViewSrc.includes('유효 ${validCount}개 행을 불러와 분석했습니다 (${droppedCount}개 행 제외')
);
check('analysis-view distinguishes competing-risks What-if KPI labels and Mixture point-estimate chart titles',
  anaViewSrc.includes('시뮬레이션 B10 (개선 후)') &&
  anaViewSrc.includes('활성 모드 (시뮬레이션)') &&
  anaViewSrc.includes('Mixture(혼합분포) CI 미지원') &&
  anaViewSrc.includes('multi-cmp-table')
);
check('analysis-view sets explicit colWidths to prevent checkbox header clipping and shortens narrow inputs',
  anaViewSrc.includes('const colWidths = cols.length === 5') &&
  anaViewSrc.includes('placeholder="미입력 시 생략"') &&
  anaViewSrc.includes('양측 (Two-sided)')
);
check('CSS includes multi-cmp-table compact padding rule',
  cssSrc.includes('.compact-ci-table.multi-cmp-table th')
);

const planViewSrc = fs.readFileSync('js/ui/views/planning-view.js', 'utf8');
check('planning-view validates % inputs, clears stale results on error, and shortens AQL standard label',
  planViewSrc.includes('function assertPercentOpen(') &&
  planViewSrc.includes('function renderErrorPlaceholder(') &&
  planViewSrc.includes('ISO 2859-1:1999 (현행 · 공백 폐지)') &&
  planViewSrc.includes("renderErrorPlaceholder(body.querySelector('#aql-output')")
);
check('charts.js drawTradeoff clamps Y-axis minimum to 0',
  chartSrc.includes("yScale: { min: 0, grace: '12%' }")
);
const accEngineSrc = fs.readFileSync('js/engines/acceleration.js', 'utf8');
check('acceleration engine uses natural Korean particle in assertPositive/toKelvin',
  !accEngineSrc.includes('${label}은(는)') &&
  accEngineSrc.includes('${label} 값은 0보다 커야 합니다')
);
check('acceleration-view fixes ALT row bloat, colWidths overflow, dropdown layout, auto-rerun, and error clearing',
  accViewSrc.includes('minSpareRows: 0') &&
  !accViewSrc.includes('minSpareRows: 2') &&
  accViewSrc.includes("stretchH: cols.length <= 5 ? 'all' : 'none'") &&
  accViewSrc.includes("body.querySelector('#alt-dist').addEventListener('change'") &&
  accViewSrc.includes('acc-err-reset-ref') &&
  accViewSrc.includes('alt-err-reset')
);

// ── Degradation / ADT v2.3 QA 회귀 테스트 ──
check('degradation-view fixes row bloat, import menu alignment, R² labels, threshold toggle, colWidths, and error clearing',
  degSrc.includes('minSpareRows: 0') &&
  !degSrc.includes('minSpareRows: 2') &&
  degSrc.includes('compact-menu compact-menu-left') &&
  degSrc.includes('통합 R² (Pooled)') &&
  degSrc.includes('평균 R² (시료별)') &&
  degSrc.includes('adt-show-thr') &&
  degSrc.includes("stretchH: totalCols <= 5 ? 'all' : 'none'") &&
  degSrc.includes('deg-err-reset') &&
  degSrc.includes('adt-err-reset') &&
  degSrc.includes('formatGeneralModelLatex(')
);

const degZeroIns = explainDegradation({
  threshold: 50,
  summary: { nUnits: 4, nLifetimesEstimated: 0, nCensoredUnits: 4, medianLifetime: null },
  globalModels: [{ label: 'Linear', r2: 0.99 }],
  lifetimeDist: null,
}, '시간');
check('explainDegradation warns on 0 estimated lifetimes and omits unit after em-dash',
  degZeroIns.risks.some(r => r.level === 'warning' && r.title.includes('도달 불가')) &&
  !degZeroIns.headline.includes('—시간') &&
  !JSON.stringify(degZeroIns.reportText).includes('—시간')
);

{
  const iplRows = [];
  for (const [id, v, m] of [['V1', 10, 0.92], ['V2', 10, 1.0], ['V3', 10, 1.08], ['V4', 15, 0.94], ['V5', 15, 1.02], ['V6', 15, 1.09], ['V7', 20, 0.91], ['V8', 20, 0.99], ['V9', 20, 1.1]]) {
    const b = 1.2e-4 * Math.pow(v, 2.2) * m;
    for (const t of [0, 100, 200, 300, 400]) iplRows.push({ id, stress: v, stresses: [v], time: t, value: 10 + b * t });
  }
  const iplRes = analyzeADT(iplRows, {
    threshold: 50, direction: 'increasing', pathModel: 'linear', lifetimeDist: 'weibull', confidence: 0.95,
    stressSpecs: [{ name: '전압(V)', type: 'log', useVal: 5 }],
  });
  check('analyzeADT IPL produces conservativeB10 and conservativeParam based on n lower bound',
    Number.isFinite(iplRes.conservativeB10) && iplRes.conservativeB10 > 0 &&
    iplRes.conservativeParam?.shortLabel === 'n' && !iplRes.conservativeParam.isMultiFactor
  );
}

{
  const K_B = 8.617333262145e-5;
  const gllRows = [];
  let idx = 1;
  for (const temp of [65, 85]) {
    for (const rh of [70, 85]) {
      for (const volt of [10, 15]) {
        for (const mult of [0.94, 1.06]) {
          const id = `M${idx++}`;
          const b = 79.29112 * Math.exp(-0.60 / (K_B * (temp + 273.15))) * Math.pow(rh, 2.0) * Math.pow(volt, 1.5) * mult;
          for (const t of [0, 100, 200, 300, 400]) gllRows.push({ id, stress: temp, stresses: [temp, rh, volt], time: t, value: 10 + b * t });
        }
      }
    }
  }
  const gllRes = analyzeADT(gllRows, {
    threshold: 50, direction: 'increasing', pathModel: 'linear', lifetimeDist: 'weibull', confidence: 0.95,
    stressSpecs: [
      { name: '온도(°C)', type: 'reciprocal_k', useVal: 30 },
      { name: '습도(%RH)', type: 'log', useVal: 50 },
      { name: '전압(V)', type: 'log', useVal: 5 },
    ],
  });
  check('analyzeADT 3-factor GLL distinguishes duplicate log symbols as n₁ / n₂ (latex n_1 / n_2)',
    gllRes.stressParams[1].shortLabel === 'n₁' && gllRes.stressParams[1].latexSymbol === 'n_1' &&
    gllRes.stressParams[2].shortLabel === 'n₂' && gllRes.stressParams[2].latexSymbol === 'n_2' &&
    gllRes.conservativeParam?.isMultiFactor === true
  );
}

check('components/CSS support 3x2 metric-strip-grid and nowrap metric-value',
  compSrc.includes('metric-strip-grid') &&
  cssSrc.includes('.metric-strip.metric-strip-grid') &&
  cssSrc.includes('white-space: nowrap;')
);

// ── v2.4 대기업 실무 기준 통합 회귀 테스트 ──
check('warranty evalCDF supports weibull3p and returns positive probability',
  evalCDF('weibull3p', { eta: 100, beta: 2, gamma: 20 }, 60) > 0 &&
  evalCDF('weibull3p', { eta: 100, beta: 2, gamma: 20 }, 10) === 0
);

{
  // 10만 대 샘플(극저고장률) 검증: 좌측 중단 포함 시 weibull3p 자동 제외, 수렴/외삽 플래그, 예측 0건 아님
  const salesBig = [20000, 20000, 20000, 20000, 20000];
  const matBig = [
    [20000, 0, 1, 2, 3, 4, 5],
    [20000, null, 0, 1, 2, 3, 4],
    [20000, null, null, 0, 1, 2, 3],
    [20000, null, null, null, 0, 1, 2],
    [20000, null, null, null, null, 0, 1],
  ];
  const prepBig = preprocessNevada(salesBig, matBig, 24, { ageMode: 'jmp_next_month' });
  const fitsBig = fitDistributions(prepBig, 0.95);
  const fcBig = forecastWithCI(fitsBig[0], prepBig.summary.totalCensored, Array(12).fill(12000), 12, 50000, {
    warrantyMonths: 24, cohortsData: prepBig.cohorts, lastCalendarCol: prepBig.maxJ, nSims: 200, seed: 42,
  });
  check('warranty 100k sample assigns convergence/extrapolation flags, excludes invalid best, and forecasts > 0',
    fitsBig.length >= 4 &&
    fitsBig.every(f => typeof f.convergenceFailed === 'boolean' && typeof f.extremeExtrapolation === 'boolean' && Boolean(f.metrics)) &&
    fcBig.totalFailures > 0
  );
  const seasShort = analyzeSeasonality(salesBig, matBig, fitsBig[0], { ageMode: 'jmp_next_month' });
  const warShortIns = explainWarranty(prepBig, fitsBig[0], fcBig, seasShort, null);
  check('explainWarranty does not show green seasonality-stable chip when < 12 months',
    seasShort.canApplySeasonality === false &&
    !warShortIns.risks.some(r => r.level === 'ok' && r.title.includes('계절성 안정')) &&
    warShortIns.risks.some(r => r.title.includes('계절성 분석 불가'))
  );
}

{
  const degRes = analyzeGeneral([
    { id: 'B1', time: 0, value: 100 }, { id: 'B1', time: 200, value: 96 }, { id: 'B1', time: 400, value: 92 },
    { id: 'B2', time: 0, value: 100 }, { id: 'B2', time: 200, value: 95 }, { id: 'B2', time: 400, value: 90 },
  ], { threshold: 80, direction: 'decreasing', selectedModel: 'auto' });
  check('analyzeGeneral reports excludedModels with reasons when t=0 is present',
    Array.isArray(degRes.excludedModels) &&
    degRes.excludedModels.some(m => m.model === 'log') &&
    degRes.excludedModels.some(m => m.model === 'lloyd')
  );
}

const peckIns = explainADT({
  Ea: 0.7, EaCI: [0.6, 0.8], altR2: 0.97, useTemp: 30, b_use: 1e-4, confidence: 0.95,
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 30 }, { name: '습도(%RH)', type: 'log', useVal: 60 }],
  stressParams: [
    { shortLabel: 'Ea', label: '온도 활성화 에너지 (Ea)', unit: 'eV', value: 0.7, ci: [0.6, 0.8] },
    { shortLabel: 'n', label: '습도 가속 지수 (n)', unit: '', value: 2.5, ci: [2.1, 2.9] },
  ],
  distributionFit: { bxLife: { B10: { estimate: 25000 } } },
});
check('explainADT uses Peck model label instead of generic GLL',
  peckIns.risks.some(r => r.title.includes('Peck 다중회귀'))
);

const peckHighT = explainAccelerationDesign('peck', { tStress: 120, rhStress: 95, targetLife: 20000, bxPercent: 10, confidence: 0.9, beta: 1.5 }, 50, { goal: 'test_time', n: 10, requiredTestTime: 400, allowedFailures: 0, etaUse: 50000 }, null, '시간');
const arrHighT = explainAccelerationDesign('arrhenius', { tStress: 175, targetLife: 20000, bxPercent: 10, confidence: 0.9, beta: 1.5 }, 80, { goal: 'test_time', n: 10, requiredTestTime: 250, allowedFailures: 0, etaUse: 50000 }, null, '시간');
check('explainAccelerationDesign warns on physical stress limits (HAST >100°C, RH>=95%, Ts>150°C)',
  peckHighT.risks.some(r => r.title.includes('HAST')) &&
  peckHighT.risks.some(r => r.title.includes('결로')) &&
  arrHighT.risks.some(r => r.title.includes('150°C'))
);

const rateTest = computeReliabilityRates(t => 1 - Math.exp(-t / 100000), '시간', 8760);
check('computeReliabilityRates and renderAuditMeta return valid outputs',
  rateTest && rateTest.avgFit > 9999 && rateTest.avgFit < 10001 &&
  renderAuditMeta(['A', 'B']).includes('audit-meta-bar')
);

const warViewSrc = fs.readFileSync('js/ui/views/warranty-view.js', 'utf8');
check('v2.4 UI views include expand toggle, negative warranty validation, 15m seasonal sample, Mixture KPI fix, and audit meta',
  warViewSrc.includes('makeSeasonalSampleNevada') &&
  warViewSrc.includes('보증 기간은 1개월 이상의 정수를 입력하세요') &&
  warViewSrc.includes('if (!localState.preprocessed)') &&
  warViewSrc.includes('formatFitParams') &&
  warViewSrc.includes("f.name === 'weibull3p'") &&
  anaViewSrc.includes('DIST_LABELS_SHORT') &&
  anaViewSrc.includes('js-expand-grid') &&
  anaViewSrc.includes('isMixSingle') &&
  accViewSrc.includes('js-expand-grid') &&
  degSrc.includes('js-expand-grid') &&
  degSrc.includes('excludedModels') &&
  cssSrc.includes('.grid-cols-1-2.grid-expanded')
);

check('v2.4.1 hotfix: customCalculate signature, ADT sqrt preset & bootstrap 500, deg-sample-sel instant sync, war-adv-sum',
  anaViewSrc.includes("customCalculate(r, [{ type: 'Probability', value: t }]") &&
  !anaViewSrc.includes('customCalculate(r.distribution, r.params, t)') &&
  degSrc.includes('arrhenius_sqrt') &&
  degSrc.includes('bootstrapSims: localState.adtBootstrap ? 500 : 0') &&
  degSrc.includes("body.querySelector('#deg-sample-sel')?.addEventListener('change'") &&
  warViewSrc.includes('war-adv-sum') &&
  warViewSrc.includes('syncWarAdvSummary') &&
  cssSrc.includes('.metric-value.metric-value-range')
);

check('v2.4.2 polish: one-sided LCB gateHint branch, weibull3p beta badge, eager adv-sum updates, ALT latexSymbol & session v2.4',
  anaViewSrc.includes("r.ciSided === 'one_lower'") &&
  anaViewSrc.includes('시험시간 연장을 검토하세요') &&
  anaViewSrc.includes("r.distribution === 'weibull3p') ? renderBetaBadge") &&
  degSrc.indexOf("body.querySelector('#deg-adv-sum')") < degSrc.indexOf('analyzeGeneral(rows,') &&
  degSrc.indexOf("body.querySelector('#adt-adv-sum')") < degSrc.indexOf('analyzeADT(data,') &&
  accViewSrc.indexOf("body.querySelector('#alt-adv-sum')") < accViewSrc.indexOf('compareALTDistributions(') &&
  accViewSrc.includes('sp.latexSymbol || sp.symbol') &&
  fs.readFileSync('js/ui/main.js', 'utf8').includes("version: '3.0'") &&
  indexHtml.includes('version-pill">v3.0<') &&
  /css\/main\.css\?v=\d+/.test(indexHtml)
);

const chartsSrc = fs.readFileSync('js/ui/charts.js', 'utf8');
check('v2.4.3 UX & chart readability: resetDeg model/dropdown sync, ADT bootstrap footnote, ALT palette/extrapolation, ref lines, tick anti-overlap, number formats',
  degSrc.includes("localState.model = 'auto';") &&
  degSrc.includes("if (sel) sel.value = 'linear';") &&
  degSrc.includes("if (modSel) modSel.value = 'auto';") &&
  degSrc.includes('Student-t 회귀계수 + 시료 재샘플링 Bootstrap (${res.bootstrapSims >= 50 ? res.bootstrapSims : 500}회)') &&
  !degSrc.includes('Parametric Bootstrap (300회)') &&
  degSrc.includes("clipTailByCdf: true, cdf: pd.cdf, showB10Line: true") &&
  chartsSrc.includes('altLinePalette') &&
  chartsSrc.includes('사용 조건 외삽') &&
  chartsSrc.includes('selectNonOverlappingProbTicks') &&
  chartsSrc.includes('β = 1 (우발/마모 경계)') &&
  chartsSrc.includes('B10 기준 (F=10%)') &&
  chartsSrc.includes('현재 시험 조건') &&
  chartsSrc.includes("usePointStyle: true") &&
  chartsSrc.includes('autoZoomY') &&
  chartsSrc.includes('xMin = null') &&
  chartsSrc.includes("p.isBlack ? '#e2e8f0' : '#1e293b'") &&
  accViewSrc.includes('fmtNum(nlDays, 1)') &&
  accViewSrc.includes('currentPoint:') &&
  warViewSrc.includes('fc-y-zoom') &&
  warViewSrc.includes('warXMin') &&
  warViewSrc.includes('▲ ${rt.rate.toFixed(2)}%') &&
  cssSrc.includes('outline: 2px solid var(--danger)')
);

const tieIns = explainLifeAnalysis({
  distribution: 'exponential',
  params: { lambda: 0.01 },
  mttf: 100,
  mttfF: 0.632,
  confidence: 0.95,
  ciMethod: 'wald',
  dataSummary: { nFailures: 10, nCensored: 0, nTotal: 10, hasZeroVarianceFailures: true },
  comparison: [{ dist: 'exponential', aic_c: 100 }],
});
check('Life insight warns on 100% tied failures (hasZeroVarianceFailures)',
  tieIns.risks.some(r => r.level === 'warning' && r.title.includes('동일'))
);

const allViewsUseParseNumericCell = [
  'js/ui/views/warranty-view.js',
  'js/ui/views/analysis-view.js',
  'js/ui/views/acceleration-view.js',
  'js/ui/views/degradation-view.js',
].every(f => fs.readFileSync(f, 'utf8').includes('parseNumericCell'));
check('All 4 grid views use comma-safe parseNumericCell', allViewsUseParseNumericCell);

// Phase 1 Burn-in unit & static UI checks
const biInfantFit = analyzeLife([
  { time: 5, event: 'F', count: 1 }, { time: 15, event: 'F', count: 1 }, { time: 35, event: 'F', count: 1 },
  { time: 70, event: 'F', count: 1 }, { time: 130, event: 'F', count: 1 }, { time: 220, event: 'F', count: 1 },
  { time: 360, event: 'F', count: 1 }, { time: 580, event: 'F', count: 1 }, { time: 900, event: 'F', count: 1 },
  { time: 1350, event: 'F', count: 1 }, { time: 2000, event: 'C', count: 20 },
], { distribution: 'weibull' });
const biOk = optimizeBurnIn(biInfantFit, { warrantyPeriod: 2000, afBurnIn: 10, fixedCost: 0, burnInCostPerUnitTime: 50, scrapCost: 50000, warrantyCost: 500000, targetFieldPpm: 200000 });
const biOkIns = explainBurnIn(biOk, '시간');
check('explainBurnIn eligible case shows optimal time, AF chamber time, target PPM, and comma format',
  biOk.eligible && biOk.economicallyBeneficial &&
  biOkIns.headline.includes('챔버') &&
  !biOkIns.headline.includes('e+') &&
  biOkIns.implications.some(l => l.includes('목표 보증 불량률')),
  biOkIns.headline
);

const biWearFit = analyzeLife([
  { time: 120, event: 'F', count: 1 }, { time: 185, event: 'F', count: 1 }, { time: 240, event: 'F', count: 1 },
  { time: 310, event: 'F', count: 1 }, { time: 385, event: 'F', count: 1 }, { time: 460, event: 'F', count: 1 },
  { time: 540, event: 'F', count: 1 }, { time: 650, event: 'F', count: 1 },
], { distribution: 'weibull' });
const biWear = optimizeBurnIn(biWearFit, { warrantyPeriod: 200, burnInCostPerUnitTime: 50, scrapCost: 50000, warrantyCost: 500000 });
const biWearIns = explainBurnIn(biWear, '시간');
check('explainBurnIn wearout guardrail blocks burn-in with danger risk',
  !biWear.eligible && biWearIns.risks.some(r => r.level === 'danger' && r.title.includes('역효과'))
);

check('Phase 1 Burn-in UI & chart wiring intact',
  anaViewSrc.includes("{ id: 'burnin', label: '5. 번인(Burn-in) 최적화' }") &&
  anaViewSrc.includes('ana-go-burnin') &&
  anaViewSrc.includes('optimizeBurnIn') &&
  anaViewSrc.includes('bi-tradeoff-chart') &&
  anaViewSrc.includes('bi-cost-chart') &&
  anaViewSrc.includes("renderContextBarHtml(r, { idPrefix: 'bi', showGroupBar: false") &&
  !anaViewSrc.includes('renderContextBar(') &&
  chartsSrc.includes('drawBurnInTradeoff') &&
  chartsSrc.includes('drawBurnInCost')
);

const allViewFiles = fs.readdirSync('js/ui/views').filter(f => f.endsWith('.js'));
const noCtxGetUnit = allViewFiles.every(f => !fs.readFileSync(path.join('js/ui/views', f), 'utf8').includes('ctx.getUnit'));
check('No UI view calls undefined ctx.getUnit()', noCtxGetUnit);

// Phase 2 Destructive Degradation unit & static UI checks
const ddUnitData = [];
for (const temp of [85, 105, 125]) {
  const rate = 3.147e6 * Math.exp(-0.6 / (8.617333262145e-5 * (temp + 273.15)));
  for (const t of [0, 200, 400, 600]) {
    ddUnitData.push({ stresses: [temp], time: t, value: 120 - rate * t + 0.5 });
    ddUnitData.push({ stresses: [temp], time: t, value: 120 - rate * t - 0.5 });
  }
}
const ddUnitRes = analyzeDestructiveDegradation(ddUnitData, {
  threshold: 70, direction: 'decreasing',
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
  pathModel: 'linear', confidence: 0.95,
});
const ddUnitIns = explainDestructiveDegradation(ddUnitRes, '시간');
check('explainDestructiveDegradation formats Arrhenius B10, CI, Ea, and 1-stage MLE note',
  ddUnitIns.headline.includes('Arrhenius') &&
  ddUnitIns.headline.includes('B10') &&
  !ddUnitIns.headline.includes('e+') &&
  ddUnitIns.implications.some(l => l.includes('z-공간 Delta Method')) &&
  ddUnitIns.risks.some(r => r.level === 'ok'),
  ddUnitIns.headline
);

check('Phase 2 Destructive Degradation UI, chart, and state isolation wired cleanly',
  degSrc.includes('data-sub="destructive"') &&
  degSrc.includes("_hotTab === 'destructive'") &&
  degSrc.includes('analyzeDestructiveDegradation') &&
  degSrc.includes('dest-path-chart') &&
  degSrc.includes('dest-cdf-chart') &&
  degSrc.includes('dest-to-acc') &&
  chartsSrc.includes('drawDestructivePaths')
);

// Phase 3 System RBD unit & static UI wiring checks
const rbdUnitRes = analyzeSystemRBD([
  { name: 'MCU', distribution: 'weibull', config: 'series', eta: 90000, beta: 1.8 },
  { name: 'Fan', distribution: 'weibull', config: 'k_of_n', n: 3, k: 2, eta: 36000, beta: 2.5 },
], { missionTime: 10000, targetSysR: 0.90, allocationMethod: 'arinc' });
const rbdUnitIns = explainSystemRBD(rbdUnitRes, '시간');
const sysViewSrc = fs.readFileSync('js/ui/views/system-view.js', 'utf8');
const mainSrc = fs.readFileSync('js/ui/main.js', 'utf8');
check('explainSystemRBD reports R_sys, B10, bottleneck, and comma formatting',
  rbdUnitIns.headline.includes('시스템 신뢰도') &&
  rbdUnitIns.headline.includes('B10') &&
  rbdUnitIns.implications.some(l => l.includes('Birnbaum')),
  rbdUnitIns.headline
);
check('Phase 3 System RBD tab, handoffs, charts, and CSS wired cleanly',
  indexHtml.includes('data-tab="system"') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  mainSrc.includes('system-view.js') &&
  mainSrc.includes('system:') &&
  sysViewSrc.includes('analyzeSystemRBD') &&
  sysViewSrc.includes('ctx.state.unit') &&
  sysViewSrc.includes('renderRbdSvg') &&
  sysViewSrc.includes('stroke-dasharray="4 3"') &&
  sysViewSrc.includes('rUnitMission') &&
  chartsSrc.includes('drawRbdCurves') &&
  chartsSrc.includes('drawRbdImportance') &&
  anaViewSrc.includes('ana-to-rbd') &&
  accViewSrc.includes('alt-to-rbd') &&
  degSrc.includes('adt-to-rbd') &&
  cssSrc.includes('.rbd-svg-wrap')
);

// Phase 4 Crow-AMSAA Reliability Growth unit & static UI wiring checks
const rgUnitRes = analyzeReliabilityGrowth([120, 290, 510, 820, 1250, 1800, 2480, 3260, 4190], {
  terminationType: 'time_terminated', totalTime: 5000, targetMTBF: 2000, confidence: 0.90,
});
const rgUnitIns = explainReliabilityGrowth(rgUnitRes, '시간');
check('explainReliabilityGrowth reports growth status, MTBF, Laplace, CvM, and T_goal',
  rgUnitIns.headline.includes('Crow-AMSAA') &&
  rgUnitIns.implications.some(l => l.includes('Laplace')) &&
  rgUnitIns.implications.some(l => l.includes('Cramér–von Mises')) &&
  rgUnitIns.implications.some(l => l.includes('목표 MTBF')),
  rgUnitIns.headline
);
check('Phase 4 Crow-AMSAA UI, charts, LTFR handoff, and v3.0 version wired cleanly',
  sysViewSrc.includes('analyzeReliabilityGrowth') &&
  sysViewSrc.includes('rg-duane-chart') &&
  sysViewSrc.includes('rg-cum-chart') &&
  sysViewSrc.includes('rg-to-ltfr') &&
  chartsSrc.includes('drawDuanePlot') &&
  chartsSrc.includes('drawGrowthCumulative') &&
  fs.readFileSync('js/ui/views/planning-view.js', 'utf8').includes('fromGrowth') &&
  indexHtml.includes('version-pill">v3.0<') &&
  mainSrc.includes("version: '3.0'")
);

check('v3.0 QA 10-item fixes: burnInWarranty reset, showGroupBar, dest stress mode/KaTeX/handoff, RBD count/k-clamp/move, RG unrealistic/2col paste, LTFR toast, hex8 swap',
  anaViewSrc.includes('localState.burnInWarranty = null;') &&
  anaViewSrc.includes('showGroupBar = true') &&
  anaViewSrc.includes("showGroupBar: false") &&
  degSrc.includes('dest-stress-mode') &&
  degSrc.includes('x_{\\\\text{use},') &&
  degSrc.includes('js-dest-suse') &&
  degSrc.includes("localState.destPath === 'log1p'") &&
  sysViewSrc.includes('rbd-stage-count') &&
  sysViewSrc.includes('js-rbd-move') &&
  sysViewSrc.includes("status === 'unrealistic'") &&
  sysViewSrc.includes('2열(누적 고장 시점)을 자동 인식') &&
  fs.readFileSync('js/ui/views/planning-view.js', 'utf8').includes("localState.ltfr.unit = 'perHour'") &&
  chartsSrc.includes('/^#[0-9a-f]{8}$/') &&
  cssSrc.includes('max-height: 460px;')
);

// v3.0 final QA 6-item regression tests
check('sanitizeLatexSci converts e-notation without corrupting \\exp()',
  sanitizeLatexSci('1.927e-3 + 1.510e-03 - 3.14e+6 \\exp(x)') === '1.927 \\times 10^{-3} + 1.510 \\times 10^{-3} - 3.14 \\times 10^{6} \\exp(x)'
);
const ddNoLifeMock = {
  pathModel: 'log1p',
  responseDist: 'normal',
  direction: 'decreasing',
  threshold: 60,
  confidence: 0.95,
  stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 30 }],
  stressParams: [{ name: '온도', type: 'reciprocal_k', shortLabel: 'Ea', symbol: 'Ea', unit: 'eV', value: 0.7 }],
  Ea: 0.7,
  beta0: 100,
  beta1Use: -0.05,
  sigma: 2.0,
  r2: 0.96,
  rmse: 1.8,
  f0: 0.0,
  hasCov: true,
  directionMismatch: false,
  nObs: 24,
  bxLife: { B10: null, B50: null },
};
const ddNoLifeIns = explainDestructiveDegradation(ddNoLifeMock, '시간');
check('explainDestructiveDegradation warns instead of ok badge when B10/B50 missing',
  !ddNoLifeIns.risks.some(r => r.level === 'ok') &&
  ddNoLifeIns.risks.some(r => r.level === 'warning' && r.title.includes('임계값 도달 불가')),
  JSON.stringify(ddNoLifeIns.risks)
);
check('v3.0 final QA static checks (unit-tag removed, _skipSaveOnUnload, model-scoped stress bounds, dest-rdist, RBD FIT, sparse log ticks)',
  !anaViewSrc.includes('class="unit-tag"') &&
  mainSrc.includes('_skipSaveOnUnload') &&
  accViewSrc.includes("const usesRH = localState.model === 'peck';") &&
  degSrc.includes('id="dest-rdist"') &&
  sysViewSrc.includes('equivFitMission') &&
  chartsSrc.includes('function fmtSparseLogTick(')
);

// v3.0.1 professional reliability polish & extensions
const biUncIns = explainBurnIn({
  eligible: true,
  economicallyBeneficial: true,
  distribution: 'weibull',
  params: { alpha: 1000, beta: 0.78 },
  confidence: 0.95,
  betaCI: [0.55, 1.08],
  betaUncertain: true,
  inputs: { warrantyPeriod: 1000, afBurnIn: 5, fixedCost: 0, burnInCostPerUnitTime: 50, scrapCost: 10000, warrantyCost: 500000 },
  baseline: { tBurnIn: 0, chamberTime: 0, fieldPpm: 120000, scrapPct: 0, survival: 1, totalCost: 60000 },
  optimal: { tBurnIn: 50, chamberTime: 10, fieldPpm: 90000, scrapPct: 5, survival: 0.95, totalCost: 52000 },
  savings: { costPerUnit: 8000, costPct: 13.3, ppmReduction: 30000, ppmReductionPct: 25 },
  targetPpmResult: null,
}, '시간');
check('explainBurnIn warns when β CI includes 1.0 and clarifies chamber-time cost basis',
  biUncIns.risks.some(r => r.level === 'warning' && r.title.includes('통계적 불확실성')) &&
  biUncIns.implications.some(l => l.includes('실제 챔버 가동 시간'))
);

const ddWarnIns = explainDestructiveDegradation({
  ...ddNoLifeMock,
  bxLife: { B10: { estimate: 1200, lower: 900, upper: 1500 }, B50: { estimate: 2000, lower: 1600, upper: 2400 } },
  heteroscedasticWarning: true,
  sdRatio: 3.1,
  absCorrResidMu: 0.6,
  pathMismatchWarning: true,
  linearR2: 0.99,
  r2: 0.91,
}, '시간');
check('explainDestructiveDegradation warns on heteroscedasticity and sqrt path mismatch',
  ddWarnIns.risks.some(r => r.title.includes('이분산 감지')) &&
  ddWarnIns.risks.some(r => r.title.includes('경로 모델 불일치 주의'))
);

const rgGrpUnit = analyzeGroupedReliabilityGrowth([
  { start: 0, end: 500, failures: 4 }, { start: 500, end: 1000, failures: 3 },
  { start: 1000, end: 1500, failures: 2 }, { start: 1500, end: 2000, failures: 2 },
  { start: 2000, end: 2500, failures: 1 }, { start: 2500, end: 3000, failures: 1 },
], { targetMTBF: 2000, confidence: 0.90 });
const rgGrpIns = explainReliabilityGrowth(rgGrpUnit, '시간');
check('explainReliabilityGrowth cites Test-Find-Test & Pearson χ² for grouped mode',
  rgGrpIns.implications.some(l => l.includes('Test-Find-Test')) &&
  rgGrpIns.implications.some(l => l.includes('Pearson χ²'))
);

const rbdCcfIns = explainSystemRBD(analyzeSystemRBD([
  { name: 'PSU', distribution: 'exponential', config: 'parallel', n: 2, mttf: 50000, ccfBeta: 0.1 },
], { missionTime: 10000, targetSysR: 0.95 }), '시간');
check('explainSystemRBD notes CCF β-factor when active',
  rbdCcfIns.risks.some(r => r.title.includes('CCF β-factor'))
);

check('v3.0.1 static polish checks (_hasUserChanges, formula overflow-x, adaptive log ticks, FIT tooltip, CCF UI, grouped RG UI)',
  mainSrc.includes('_hasUserChanges') &&
  cssSrc.includes('.formula-step-math') &&
  chartsSrc.includes('function makeAdaptiveLogTickCallback(') &&
  sysViewSrc.includes("termHelp('등가 평균 FIT'") &&
  sysViewSrc.includes('ccfBetaPct') &&
  sysViewSrc.includes('analyzeGroupedReliabilityGrowth') &&
  fs.readFileSync('package.json', 'utf8').includes('"test":')
);

// v3.0.2 Sprint 2 checks
check('sanitizeLatexSci avoids 10^{-0} and protects \\text{...} blocks',
  sanitizeLatexSci('1.23e-00 + \\text{SAE 20E5} + 3.4e-02') === '1.23 + \\text{SAE 20E5} + 3.4 \\times 10^{-2}'
);
check('Sprint 2 static checks (@media print, tableToMatrix input extraction, ALT fit tab retention, arrhenius_sqrt title)',
  cssSrc.includes('@media print') &&
  cssSrc.includes('color-scheme: dark') &&
  compSrc.includes("cell.querySelector('input, select')") &&
  accViewSrc.includes("['charts', 'fit', 'formula'].includes(localState.designPane)") &&
  degSrc.includes("arrhenius_sqrt: 'Arrhenius (√t)'")
);

// v3.0.5 Sprint 4 checks
const guideSrc = fs.readFileSync('js/ui/views/guide-view.js', 'utf8');
check('Sprint 4 static checks (guide-view nested role=button removed, rea:dirty listener, tooltip viewport clamp)',
  !/<article[^>]*role="button"/i.test(guideSrc) &&
  guideSrc.includes('guide-choice-btn') &&
  mainSrc.includes("document.addEventListener('rea:dirty', scheduleAutoDraft)") &&
  compSrc.includes('export function positionTooltipPopup(') &&
  cssSrc.includes('.tooltip-popup.tooltip-below')
);

// v3.0.6 UX / Mobile / Intuition / Polish checks
const destPeckIns = explainDestructiveDegradation({
  responseDist: 'normal',
  direction: 'decreasing',
  threshold: 60,
  confidence: 0.95,
  nObs: 48,
  beta0: 100,
  beta1Use: -1e-4,
  sigma: 3,
  r2: 0.95,
  rmse: 2.5,
  f0: 0,
  hasCov: true,
  directionMismatch: false,
  Ea: 0.7,
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 30 }, { name: '습도(%)', type: 'log', useVal: 50 }],
  stressParams: [
    { name: '온도(°C)', type: 'reciprocal_k', shortLabel: 'Ea', symbol: 'Ea', value: 0.7, unit: 'eV' },
    { name: '습도(%)', type: 'log', shortLabel: 'n', symbol: 'n', value: 2.5, unit: '' },
  ],
  bxLife: { B10: { estimate: 25000, lower: 20000, upper: 31000 }, B50: { estimate: 30000, lower: 25000, upper: 36000 } },
}, '시간');
check('explainDestructiveDegradation labels Peck 2-stress as Peck (온도+습도) 파괴 열화',
  destPeckIns.headline.includes('[Peck (온도+습도) 파괴 열화]')
);
check('termHelp attaches aria-label without duplicate native title tooltip',
  termHelp('등가 평균 FIT', '임무시간 평균').includes('aria-label="임무시간 평균"') &&
  !termHelp('등가 평균 FIT', '임무시간 평균').includes('title=')
);
check('v3.0.6 static checks (mobile touch-action/zoom-toggle, jump bar, unit-fixed, sample badge, β_ccf, 습도(%), 예제 불러오기)',
  chartsSrc.includes('isCoarsePointer()') &&
  chartsSrc.includes('js-zoom-toggle') &&
  chartsSrc.includes('buildNarrowLogTicks(') &&
  cssSrc.includes('touch-action: pan-y') &&
  cssSrc.includes('.mobile-jump-bar') &&
  cssSrc.includes('.sample-state-badge') &&
  indexHtml.includes('id="mobile-jump-bar"') &&
  indexHtml.includes('id="global-unit-fixed"') &&
  sysViewSrc.includes('β<sub>ccf</sub>') &&
  degSrc.includes("name: '습도(%)'") &&
  degSrc.includes('예제 불러오기')
);

// Phase 2 (v3.1.0) Statistical Significance explainer & UI static checks
const altWarnIns = explainALT({
  distribution: 'weibull',
  beta: 2.0,
  confidence: 0.95,
  stressParameters: [{ symbol: 'Ea', name: '온도', label: 'Ea', unit: 'eV', value: 0.7, lower: 0.5, upper: 0.9 }],
  dataSummary: { nFailures: 20, nCensored: 0 },
  useCondition: { bxLife: { B10: { estimate: 50000, lower: 30000, upper: 80000 } }, groupAFs: [{ af: 40 }] },
  significance: {
    factorTests: [{ name: '습도', pValue: 0.42, significant: false }],
    parallelism: { available: true, pValue: 0.008, suspectMechanismShift: true },
    lackOfFit: { available: true, pValue: 0.012, lackOfFitDetected: true },
  },
});
check('explainALT warns on non-significant factor, parallelism failure, and lack-of-fit',
  altWarnIns.risks.some(r => r.title.includes('비유의 스트레스')) &&
  altWarnIns.risks.some(r => r.title.includes('평행성 기각')) &&
  altWarnIns.risks.some(r => r.title.includes('Lack-of-Fit'))
);

const warChiIns = explainWarranty(
  { summary: { totalUnits: 50000, totalFailures: 300, failureRatePct: 0.6 } },
  { name: 'weibull', displayName: 'Weibull 2P', params: { beta: 1.5, eta: 50 } },
  null,
  { canApplySeasonality: true, seasonalIndices: Array(12).fill(1.0), description: '테스트', chi2Test: { available: true, stat: 25.4, df: 11, pValue: 0.008, significant: true } },
  { heatmapData: [], homogeneityTest: { available: true, stat: 31.2, df: 14, pValue: 0.005, significant: true } }
);
check('explainWarranty flags seasonality chi2 and batch homogeneity chi2 significance',
  warChiIns.risks.some(r => r.title.includes('χ² 유의')) &&
  warChiIns.risks.some(r => r.title.includes('이질성 유의'))
);

const abNpIns = explainGroupComparison({
  distribution: 'weibull',
  confidence: 0.95,
  groups: [
    { name: 'A', result: { bxLife: { B10: { estimate: 120 } }, mttf: 300, dataSummary: { nFailures: 7, nCensored: 2 } } },
    { name: 'B', result: { bxLife: { B10: { estimate: 420 } }, mttf: 750, dataSummary: { nFailures: 7, nCensored: 2 } } },
  ],
  pairwise: [{
    groupA: 'A', groupB: 'B', contourOverlap: false, b10A: 120, b10B: 420, b10Ratio: 3.5,
    b10RatioCI: [1.9, 6.2],
    probBGreaterA: 0.923,
    lrt: { stat: 12.4, df: 2, pValue: 0.002, significant: true },
    logRank: { stat: 10.1, df: 1, pValue: 0.0015, significant: true },
    wilcoxon: { stat: 9.5, df: 1, pValue: 0.0021, significant: true },
  }],
});
check('explainGroupComparison includes Log-Rank p, Wilcoxon p, and P(T_B > T_A)',
  abNpIns.implications.some(l => l.includes('Log-Rank')) &&
  abNpIns.implications.some(l => l.includes('P(T_B > T_A) = 92.3%'))
);

check('Phase 2 (v3.1.0) UI static wiring checks across 5 views',
  accViewSrc.includes('alt-significance.csv') && accViewSrc.includes('형상모수 평행성 검정') &&
  degSrc.includes('degradation-adt-params.csv') && degSrc.includes('Breusch-Pagan') &&
  anaViewSrc.includes('AD p-value') && anaViewSrc.includes('Weibull 3P vs 2P') && anaViewSrc.includes('Log-Rank p') &&
  warViewSrc.includes('배치 이질성') &&
  planViewSrc.includes('ab_test') && planViewSrc.includes('compareTwoProportions') && planViewSrc.includes('compareTwoPoissonRates')
);

check('v3.2.0 P2 checks: CSV exports, Warranty badge & date modal, KPI units, 4 new handoffs, invalid cell highlight, CSS polish',
  planViewSrc.includes('planning-success-run.csv') &&
  planViewSrc.includes('planning-ltpd.csv') &&
  planViewSrc.includes('planning-weibull-bx.csv') &&
  planViewSrc.includes('planning-ltfr.csv') &&
  planViewSrc.includes('planning-ab-test.csv') &&
  planViewSrc.includes('sr-to-acc') &&
  planViewSrc.includes('aql-multi-to-ltpd') &&
  planViewSrc.includes('pct1kh.toPrecision(5)') &&
  accViewSrc.includes('acceleration-design-summary.csv') &&
  accViewSrc.includes('acc-to-burnin') &&
  accViewSrc.includes('payload?.fromSuccessRun') &&
  accViewSrc.includes('payload?.fromRbd') &&
  accViewSrc.includes('종료 (*=중단)') &&
  warViewSrc.includes('warranty-distribution-comparison.csv') &&
  warViewSrc.includes('warranty-sensitivity.csv') &&
  warViewSrc.includes('warranty-batch-heatmap.csv') &&
  warViewSrc.includes('적용 분포:') &&
  warViewSrc.includes('war-date-preview') &&
  warViewSrc.includes('js-fill-sample') &&
  anaViewSrc.includes('ht-invalid-cell') &&
  anaViewSrc.includes('payload?.fromAcceleration?.af') &&
  anaViewSrc.includes('fmtNum(r.mttf, 1)} ${unitShort}') &&
  degSrc.includes('dest-to-rbd') &&
  degSrc.includes('dest-to-analysis') &&
  sysViewSrc.includes('js-rbd-to-acc') &&
  cssSrc.includes('.handsontable td.ht-invalid-cell') &&
  cssSrc.includes('white-space: nowrap;\n  flex-shrink: 0;')
);

check('v3.3.0 checks: Gate-First ALT UI, Minitab-style parallelism prob plot, fixed table tooltips, criterion ? help',
  chartsSrc.includes('drawALTProbPlot(') &&
  accViewSrc.includes('alt-gate-bar') &&
  accViewSrc.includes('alt-prob-chart') &&
  accViewSrc.includes('1. 가속 검정 · 평행성 확률지') &&
  accViewSrc.includes('helpTooltip(') &&
  degSrc.includes('helpTooltip(') &&
  compSrc.includes('tooltip-fixed') &&
  cssSrc.includes('.tooltip-popup.tooltip-fixed') &&
  cssSrc.includes('.alt-gate-bar') &&
  cssSrc.includes('white-space: pre-line;')
);

check('v3.4.0 checks: ALT distribution comparison (Weibull/Lognormal/Exponential auto AICc + row click)',
  accViewSrc.includes('compareALTDistributions') &&
  accViewSrc.includes('alt-dist-comparison.csv') &&
  accViewSrc.includes('js-alt-pick-dist') &&
  accViewSrc.includes('자동 (최적 AICc)') &&
  accViewSrc.includes('Exponential 1P')
);

// v3.4.1 QA Hotfix: snapshot JSON round-trip & static guards
const anaSnapJson = JSON.parse(JSON.stringify(getAnaSnap()));
anaSnapJson.invalidCellCoords = {}; // simulate corrupt pre-v3.4.1 draft
anaSnapJson.rowsByType.group = ['bad_row', [100, 'F', 1, 'A', false]];
restoreAnaSnap(anaSnapJson);
const anaSnapAfter = getAnaSnap();
const planSnapBad = JSON.parse(JSON.stringify(getPlanSnap()));
planSnapBad.sr.conf = -10;
planSnapBad.sr.rel = 150;
restorePlanSnap(planSnapBad);
const planSnapAfter = getPlanSnap();
const expSrcCheck = fs.readFileSync('js/insights/explainer.js', 'utf8');
const altEngSrcCheck = fs.readFileSync('js/engines/alt-analysis.js', 'utf8');
const noDupPEq = !/p\s*=\s*<\s*0\.0001|p\s*=\s*\$\{[^}]*\?\s*'<\s*0\.0001'|p\s*=\s*\$\{\s*fmtP\(/i.test(
  expSrcCheck + warViewSrc + accViewSrc + degSrc + planViewSrc
);
check('v3.4.1 checks: Set crash guard, ALT factor label, RBD CCF span & modal, AQL ceil, no p=<0.0001, date CSV, invalid draft guard',
  !('invalidCellCoords' in anaSnapAfter) &&
  anaSnapAfter.rowsByType.group.every(Array.isArray) &&
  planSnapAfter.sr.conf > 0 && planSnapAfter.sr.conf < 100 &&
  planSnapAfter.sr.rel > 0 && planSnapAfter.sr.rel < 100 &&
  altEngSrcCheck.includes('label: sp.label') &&
  sysViewSrc.includes('<span>CCF β<sub>ccf</sub> (%)</span>') &&
  sysViewSrc.includes('rea-rg-ltfr-warn') &&
  planViewSrc.includes('Math.ceil(payload.ltpdFromAql.ltpdPct * 10000) / 10000') &&
  warViewSrc.includes('js-ship-csv') && warViewSrc.includes('js-ret-csv') &&
  noDupPEq,
  JSON.stringify({ hasInv: 'invalidCellCoords' in anaSnapAfter, planSr: planSnapAfter.sr, noDupPEq })
);

check('v3.4.2 checks: handoffWarning reset, ALT F/C width, A/B fmtPEq, destructive pseudo-failure disclaimer',
  (accViewSrc.match(/localState\.handoffWarning = null;/g) || []).length >= 7 &&
  accViewSrc.includes('pCount >= 3 ? 60') &&
  accViewSrc.includes('[...stressWidths, 68, 58, 48, 48]') &&
  planViewSrc.includes('const fmtPEq =') &&
  degSrc.includes('isDestructive: true') &&
  !('handoffNote' in anaSnapAfter) &&
  anaViewSrc.includes('id="ana-handoff-note"') &&
  anaViewSrc.includes('id="ana-handoff-note-close"')
);

const allRowHeightHits = [accViewSrc, anaViewSrc, degSrc, sysViewSrc, warViewSrc]
  .reduce((acc, s) => acc + (s.match(/rowHeights:\s*getGridRowHeight\(\)/g) || []).length, 0);
check('v3.4.3 mobile QA checks: CSS v16, scroll shadows (table & katex), wide-table hint, inputmode on conf bar, 7 Handsontable rowHeights',
  /css\/main\.css\?v=(?:1[6-9]|[2-9]\d)/.test(indexHtml) &&
  (cssSrc.match(/background-attachment:\s*local,\s*local,\s*scroll,\s*scroll;/g) || []).length >= 1 &&
  cssSrc.includes('.table-wrapper,\n  .katex-display {') &&
  cssSrc.includes('.table-scroll-hint.is-visible') &&
  compSrc.includes('function syncTableScrollHints(') &&
  compSrc.includes('export function getGridRowHeight()') &&
  compSrc.includes('window.innerWidth <= 768) ? 36 : 24') &&
  compSrc.includes('inputmode="decimal" id="${escHtml(idPrefix)}-conf"') &&
  allRowHeightHits === 7,
  JSON.stringify({ allRowHeightHits })
);

// v3.5.0 실무자 보완 1~3단계 단위 & 정적 검증
check('v3.5.0 parser strips engineering units safely without breaking dates or F/C codes',
  parseNumericCell('1,200 h') === 1200 &&
  parseNumericCell(' 85℃ ') === 85 &&
  parseNumericCell('85%RH') === 85 &&
  parseNumericCell('12.5V') === 12.5 &&
  parseNumericCell('2000 사이클') === 2000 &&
  Number.isNaN(parseNumericCell('2024-01-10')) &&
  Number.isNaN(parseNumericCell('F')) &&
  Number.isNaN(parseNumericCell('C'))
);

const mpFull = calcMissionProfileAF(0.7, [{ label: 'A', tempC: 30, sharePct: 70 }, { label: 'B', tempC: 60, sharePct: 30 }], 125, 100);
const mpHalf = calcMissionProfileAF(0.7, [{ label: 'A', tempC: 30, sharePct: 70 }, { label: 'B', tempC: 60, sharePct: 30 }], 125, 50);
check('v3.5.0 mission profile dutyCyclePct=50 doubles calendar AF while preserving T_eq',
  Math.abs(mpHalf.afEffective / mpFull.afEffective - 2) < 1e-9 &&
  Math.abs(mpHalf.equivUseTempC - mpFull.equivUseTempC) < 1e-9
);

const reqAfRes = designTest({ af: 1, beta: 1.5, targetLife: 20000, bxPercent: 10, confidence: 0.9, n: 10, testTime: 1000, allowedFailures: 0, goal: 'required_af' });
const invArr = invertRequiredStress('arrhenius', { ea: 0.7, tUse: 55 }, reqAfRes.requiredAF);
const invPeck = invertRequiredStress('peck', { ea: 0.9, nPeck: 2.66, tUse: 30, rhUse: 60, rhStress: 85 }, 200);
const invEyr = invertRequiredStress('eyring', { ea: 0.7, tUse: 55, b: 1.2, sUse: 1.0, sStress: 1.5 }, 171.659);
const invIpl = invertRequiredStress('inverse_power', { n: 5, vUse: 3.3 }, 32);
const invCm = invertRequiredStress('coffin_manson', { m: 2, dtUse: 20 }, 25);
check('v3.5.0 invertRequiredStress roundtrips accurately across 5 acceleration models',
  Math.abs(computeAF('arrhenius', { ea: 0.7, tUse: 55, tStress: invArr.requiredValue }) - reqAfRes.requiredAF) < 1e-4 &&
  Math.abs(computeAF('peck', { ea: 0.9, nPeck: 2.66, tUse: 30, rhUse: 60, tStress: invPeck.requiredValue, rhStress: 85 }) - 200) < 1e-4 &&
  Math.abs(computeAF('eyring', { ea: 0.7, tUse: 55, tStress: invEyr.requiredValue, b: 1.2, sUse: 1.0, sStress: 1.5 }) - 171.659) < 1e-3 &&
  Math.abs(invIpl.requiredValue - 6.6) < 1e-6 &&
  Math.abs(invCm.requiredValue - 100) < 1e-6
);

const smallObs = [
  { time: 120, event: 'F', count: 1 }, { time: 190, event: 'F', count: 1 },
  { time: 260, event: 'F', count: 1 }, { time: 340, event: 'F', count: 1 },
  { time: 420, event: 'F', count: 1 }, { time: 510, event: 'F', count: 1 },
];
const fitMle = analyzeLife(smallObs, { distribution: 'weibull', estimationMethod: 'mle' });
const fitUnb = analyzeLife(smallObs, { distribution: 'weibull', estimationMethod: 'unbiased_mle' });
const fitRry = analyzeLife(smallObs, { distribution: 'weibull', estimationMethod: 'rry' });
const expectedCBias = (6 - 2) / (6 - 0.68);
check('v3.5.0 unbiased_mle & RRY estimation methods match theory',
  Math.abs(fitUnb.params.beta / fitMle.params.beta - expectedCBias) < 1e-6 &&
  fitRry.estimationMethod === 'rry' &&
  fitRry.rryR2 > 0.9 &&
  Number.isFinite(fitRry.bxLife.B10.estimate)
);

const condSample = computeConditionalReliability(fitMle, 200, 100);
const pfSample = predictSurvivingFailures(condSample, 20, 0.95);
check('v3.5.0 predictSurvivingFailures computes expected failures and binomial upper bound',
  pfSample &&
  Math.abs(pfSample.expectedFailures - 20 * condSample.fCond) < 1e-9 &&
  pfSample.predUpper >= Math.floor(pfSample.expectedFailures) &&
  pfSample.predUpper <= 20
);

const wSales = [1000, 1000, 1000, 1000];
const wRet = [
  [0, 2, 3, 4],
  [0, 0, 2, 3],
  [0, 0, 0, 2],
  [0, 0, 0, 0],
];
const prepLag0 = preprocessNevada(wSales, wRet, 24, { ageMode: 'jmp_next_month', salesLagMonths: 0 });
const prepLag2 = preprocessNevada(wSales, wRet, 24, { ageMode: 'jmp_next_month', salesLagMonths: 2 });
const fcLag0 = forecast('weibull', { eta: 40, beta: 1.5 }, 0, [1000, 1000, 1000, 1000], 4, 1000, 24, null, null, null, null, true, null, 0);
const fcLag2 = forecast('weibull', { eta: 40, beta: 1.5 }, 0, [1000, 1000, 1000, 1000], 4, 1000, 24, null, null, null, null, true, null, 2);
check('v3.5.0 warranty salesLagMonths reduces cohort age & delays future shipment exposure',
  prepLag2.cohorts[0].effectiveAge === Math.max(0, prepLag0.cohorts[0].actualAge - 2) &&
  fcLag2.totalFailures < fcLag0.totalFailures
);

const altLowGroups = [
  { stressValues: [85], failures: [400, 650], censored: [], intervals: [], lefts: [] },
  { stressValues: [125], failures: [110, 190], censored: [], intervals: [], lefts: [] },
];
const altLowRes = fitALT(
  altLowGroups,
  [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
  { distribution: 'weibull', confidence: 0.95 }
);
const altLowIns = explainALT(altLowRes, '시간');
check('v3.5.0 ALT flags lowPower parallelism when group failures < 3',
  altLowRes.significance.parallelism.available &&
  altLowRes.significance.parallelism.lowPower === true &&
  altLowIns.risks.some(r => r.title.includes('검정력 낮음'))
);

check('v3.5.0 UI wiring: std presets, duty cycle, invert stress, estmethod, N_surv, report meta, sales lag, cycle rate note',
  indexHtml.includes('id="report-meta-btn"') &&
  mainSrc.includes('openReportMetaModal') &&
  compSrc.includes('formatReportWithMeta(') &&
  accViewSrc.includes('STD_TEST_PRESETS') &&
  accViewSrc.includes('acc-mp-duty') &&
  accViewSrc.includes('value="required_stress"') &&
  accViewSrc.includes('검정력 낮음') &&
  anaViewSrc.includes('id="ana-estmethod"') &&
  anaViewSrc.includes('id="cond-nsurv-in"') &&
  warViewSrc.includes('id="war-lag"') &&
  sysViewSrc.includes('연간 사용량 미지정 — AFR·FIT 생략')
);

const invIns = explainAccelerationDesign(
  'arrhenius',
  { ea: 0.7, tUse: 55, tStress: 125, beta: 1.5, targetLife: 20000, bxPercent: 10, confidence: 0.9 },
  77.65,
  reqAfRes,
  null,
  '시간',
  invArr
);
check('v3.5.1 checks: required_af headline/metrics/summary table, MP stopPropagation & Arrhenius hint, Sales Lag note, report author',
  invIns.headline.includes('필요 가속계수') &&
  invIns.headline.includes('필요 시험 온도') &&
  !invIns.headline.includes('까지 인정') &&
  invIns.reportText.includes('필요 AF') &&
  accViewSrc.includes('js-mp-toggle-wrap') &&
  accViewSrc.includes('e.stopPropagation()') &&
  accViewSrc.includes('Arrhenius (온도)</strong> 모델에서 지원합니다.') &&
  accViewSrc.includes('필요 AF (AF_req)') &&
  warViewSrc.includes('보정 후 최적 분포 및 모수가 적절한지 함께 확인하세요.') &&
  compSrc.includes('id="rm-author"') &&
  compSrc.includes('작성자:')
);

check('v3.5.2 checks: Duty AF curve scaling, modal 90dvh, MP responsive row, estMethod adv header, stale isConnected guard, Duane tGoal, stepped N(t), external handoff select, CR CI disabled',
  /css\/main\.css\?v=(?:1[7-9]|[2-9]\d)/.test(indexHtml) &&
  cssSrc.includes('max-height: 90dvh;') &&
  cssSrc.includes('overflow-y: auto;') &&
  cssSrc.includes('.acc-mp-row') &&
  chartsSrc.includes("seriesLabel = '가속계수 (AF)'") &&
  chartsSrc.includes('pointLabel = null') &&
  chartsSrc.includes('hasReachableGoal && proj.tGoal > tMax') &&
  chartsSrc.includes("stepped: 'before'") &&
  compSrc.includes('if (!root.isConnected) return;') &&
  compSrc.includes('if (e?.target && !e.target.isConnected) return;') &&
  accViewSrc.includes('유효 가속계수 (AF_eff)') &&
  accViewSrc.includes('data-allow-negative="1" class="js-mp-t"') &&
  accViewSrc.includes('현재 설정 AF(') &&
  anaViewSrc.includes('— 외부 연계 / 직접 입력 —') &&
  anaViewSrc.includes("'RRY 추정치'") &&
  anaViewSrc.includes('MLE 기준') &&
  anaViewSrc.includes('disableConfidence: isCRSys') &&
  sysViewSrc.includes('[72, 72, 78]') &&
  sysViewSrc.includes('rgStaleGuard?.clearStale()')
);

// v3.5.3 Sprint A regression checks (P0 12건 + 핵심 P1 6건)
const mdPlan = AQLStandards.getMultiDefectPlan(10, 'II', [
  { name: 'Critical', aql: 0.1 },
  { name: 'Major', aql: 6.5 },
  { name: 'Minor', aql: 10 },
], 'Normal', 'iso1999');
check('v3.5.3 AQL multi-defect caps Ac < n when lotSize < maxPlan.sampleSize',
  mdPlan.fullInspectionRequired &&
  mdPlan.plans.every(p => p.unifiedPlan.unifiedAc < mdPlan.maxSampleSize && p.unifiedPlan.unifiedRe === p.unifiedPlan.unifiedAc + 1),
  JSON.stringify(mdPlan.plans.map(p => ({ aql: p.aql, u: p.unifiedPlan, n: mdPlan.maxSampleSize })))
);

const parsedDeg = parseTabularText('S\t0\t10\nR\t100\t15\n1A\t200\t22', { preserveTextCols: [0] });
check('v3.5.3 parser preserveTextCols keeps unit IDs S/R/1A intact',
  parsedDeg.rows.length === 3 &&
  parsedDeg.rows[0][0] === 'S' &&
  parsedDeg.rows[1][0] === 'R' &&
  parsedDeg.rows[2][0] === '1A',
  JSON.stringify(parsedDeg.rows)
);

const adtDupRows = [];
for (const [temp, slope] of [[85, 0.02], [105, 0.05], [125, 0.12]]) {
  for (const rawId of ['U1', 'U2']) {
    for (const t of [0, 50, 100]) {
      adtDupRows.push({ id: rawId, stresses: [temp], time: t, value: 10 + slope * t + (rawId === 'U2' ? 0.5 : 0) });
    }
  }
}
const adtDupRes = analyzeADT(adtDupRows, {
  threshold: 50, direction: 'increasing',
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
  pathModel: 'linear', bootstrapSims: 0,
});
check('v3.5.3 ADT splits identical raw unit IDs across stress conditions',
  adtDupRes.unitsWithLifetimes.length === 6 &&
  adtDupRes.unitsWithLifetimes.some(u => u.id.includes('(85)')),
  JSON.stringify(adtDupRes.unitsWithLifetimes.map(u => u.id))
);

const identicalSales = [1000, 1000, 1000, 1000];
const identicalRet = [
  [0, 5, 10, 15],
  [0, 0, 5, 10],
  [0, 0, 0, 5],
  [0, 0, 0, 0],
];
const hmIdentical = generateBatchHeatmap(identicalSales, identicalRet, { ageMode: 'jmp_next_month' });
check('v3.5.3 Warranty homogeneityTest reports non-significant for identical cohort rates',
  hmIdentical.homogeneityTest && hmIdentical.homogeneityTest.significant === false && hmIdentical.homogeneityTest.pValue > 0.9,
  JSON.stringify(hmIdentical.homogeneityTest)
);

const sensPrep = preprocessNevada([1000, 1000, 1000], [[0, 2, 3], [0, 0, 2], [0, 0, 0]], 12, { ageMode: 'jmp_next_month', salesLagMonths: 0 });
const sensRes = analyzeWarrantySensitivity(
  'weibull', { eta: 40, beta: 1.5 }, 0, [500, 500, 500], 6, 10000, null, sensPrep.cohorts, [12, 24], null, null, true, null, 0
);
const fc24Direct = forecast('weibull', { eta: 40, beta: 1.5 }, 0, [500, 500, 500], 6, 10000, 24, null, sensPrep.cohorts, null, null, true, null, 0);
check('v3.5.3 Warranty sensitivity avoids double-forecasting past ages when p > fittedWarrantyMonths',
  sensRes.length === 2 &&
  sensRes[1].totalFailures >= sensRes[0].totalFailures &&
  Math.abs(sensRes[1].totalFailures - fc24Direct.totalFailures) < 1e-6,
  JSON.stringify({ s12: sensRes[0]?.totalFailures, s24: sensRes[1]?.totalFailures, direct24: fc24Direct.totalFailures })
);

const rryCheckMle = analyzeLife(smallObs, { distribution: 'weibull', estimationMethod: 'mle', ciMethod: 'likelihood' });
const rryCheckRry = analyzeLife(smallObs, { distribution: 'weibull', estimationMethod: 'rry', ciMethod: 'likelihood' });
check('v3.5.3 analyzeLife RRY preserves MLE-based profileLRCI and sets ciBasis',
  rryCheckRry.ciBasis === 'mle_reference' &&
  Math.abs(rryCheckRry.profileLRCI.betaLower - rryCheckMle.profileLRCI.betaLower) < 1e-6 &&
  Math.abs(rryCheckRry.profileLRCI.alphaUpper - rryCheckMle.profileLRCI.alphaUpper) < 1e-6
);

const genCheckRows = [
  { id: 'U1', time: 0, value: 10 }, { id: 'U1', time: 100, value: 20 }, { id: 'U1', time: 200, value: 30 }, { id: 'U1', time: 300, value: 40 },
  { id: 'U2', time: 0, value: 11 }, { id: 'U2', time: 100, value: 21 }, { id: 'U2', time: 200, value: 31 }, { id: 'U2', time: 300, value: 41 },
  { id: 'U3', time: 0, value: 9 },  { id: 'U3', time: 100, value: 19 }, { id: 'U3', time: 200, value: 29 }, { id: 'U3', time: 300, value: 39 },
];
const genManual = analyzeGeneral(genCheckRows, { threshold: 60, direction: 'increasing', selectedModel: 'exponential', dist: 'weibull' });
check('v3.5.3 analyzeGeneral preserves true best model badge when user selects a worse model',
  genManual.globalModels.some(m => m.model === 'linear' && m.best === true) &&
  genManual.globalModels.some(m => m.model === 'exponential' && m.selected === true && m.best === false)
);

const rgContraMock = {
  ...rgUnitRes,
  growthStatus: 'improving',
  beta: 0.72,
  statisticallySignificantGrowth: true,
  laplace: { available: true, U: -1.1, pValue: 0.27, trend: 'stable' },
};
const rgContraIns = explainReliabilityGrowth(rgContraMock, '시간');
check('v3.5.3 explainReliabilityGrowth Laplace verdict matches laplace.pValue independently',
  rgContraIns.implications.some(l => l.includes('Laplace 추세 미확정')),
  JSON.stringify(rgContraIns.implications.filter(l => l.includes('Laplace')))
);

check('v3.5.3 static checks: A/B layout, ALT altRate null, RBD svg max-width none, text-muted, toast-banner, CSS v18, mjump targets',
  !planViewSrc.includes('split-layout') &&
  accViewSrc.includes('computeReliabilityRates(altCdfFn, unit, null)') &&
  accViewSrc.includes("const shapeSym = result.distribution === 'lognormal' ? 'σ' : 'β';") &&
  cssSrc.includes('.rbd-svg-wrap svg { display: block; margin: 0 auto; max-width: none;') &&
  !cssSrc.includes('var(--text-tertiary)') &&
  cssSrc.includes('.toast-banner,') &&
  /css\/main\.css\?v=(?:1[89]|[2-9]\d)/.test(indexHtml) &&
  mainSrc.includes('#ab-result') &&
  mainSrc.includes('#fc-output') &&
  anaViewSrc.includes('isCRSysAdv') &&
  degSrc.includes('preserveTextCols: [0]') &&
  degSrc.includes('solveDestQuantile')
);

// v3.6.0 Sprint B checks: UX, mobile/tablet, tooltips, Undo-safe grids, print/PDF, Escape modals
const lwhHtml = labelWithHelp('시료 수', '투입 수량 설명', 'sample-n');
const htHtml = helpTooltip('도움말 본문');
const thHtml = termHelp('AICc', '정보량 기준');
check('v3.6.0 tooltips remove tabindex=0 double-focus while adding mini ? button and preserving title',
  !lwhHtml.includes('tabindex="0"') &&
  !htHtml.includes('tabindex="0"') &&
  !thHtml.includes('tabindex="0"') &&
  lwhHtml.includes('help-btn-mini') &&
  htHtml.includes('tabindex="-1"') &&
  thHtml.includes('aria-label="정보량 기준"') &&
  !thHtml.includes('title=')
);

check('v3.6.0 print/PDF, reportMeta session persistence, confirm reset modal, and PNG white export',
  /css\/main\.css\?v=(?:19|[2-9]\d)/.test(indexHtml) &&
  indexHtml.includes('id="print-report-btn"') &&
  indexHtml.includes('id="print-report-header"') &&
  mainSrc.includes('function prepareForPrint(') &&
  mainSrc.includes("window.addEventListener('beforeprint'") &&
  mainSrc.includes("window.addEventListener('afterprint'") &&
  mainSrc.includes('openConfirmModal({') &&
  mainSrc.includes('reportMeta: getReportMeta()') &&
  mainSrc.includes('setReportMeta(data.reportMeta)') &&
  chartsSrc.includes("ctx.fillStyle = '#ffffff';") &&
  chartsSrc.includes('} finally {')
);

check('v3.6.0 Undo-safe row alter & afterChange stale wiring across all 5 grid views',
  anaViewSrc.includes("alter('insert_row_below'") &&
  anaViewSrc.includes("alter('remove_row'") &&
  anaViewSrc.includes('anaStaleGuard?.markStale()') &&
  accViewSrc.includes("_altHot.alter('insert_row_below'") &&
  accViewSrc.includes('altStaleGuard?.markStale()') &&
  degSrc.includes('degStaleGuard?.markStale()') &&
  degSrc.includes('adtStaleGuard?.markStale()') &&
  degSrc.includes('destStaleGuard?.markStale()') &&
  (degSrc.match(/_hot\.alter\('insert_row_below'/g) || []).length === 3 &&
  sysViewSrc.includes("_growthHot.alter('insert_row_below'") &&
  sysViewSrc.includes('rgStaleGuard?.markStale()') &&
  warViewSrc.includes("_hot.alter('insert_row_below'") &&
  warViewSrc.includes("_hot.alter('remove_row'")
);

check('v3.6.0 Escape close on all modals, tablet <=1023px UX, AQL sticky col, and empty-lot debounce',
  compSrc.includes('export function openConfirmModal(') &&
  compSrc.includes('window.innerWidth > 1023') &&
  compSrc.includes('.tooltip-container .term-tip-trigger') &&
  (compSrc.match(/e\.key === 'Escape'/g) || []).length >= 4 &&
  accViewSrc.includes("e.key === 'Escape'") &&
  warViewSrc.includes("e.key === 'Escape'") &&
  sysViewSrc.includes("ev.key === 'Escape'") &&
  planViewSrc.includes("if (String(el.value ?? '').trim() === '') return;") &&
  cssSrc.includes('.help-btn-mini') &&
  cssSrc.includes('.print-report-header') &&
  cssSrc.includes('@media (max-width: 1023px)') &&
  cssSrc.includes('.aql-full-table td:first-child') &&
  cssSrc.includes('mask-image: linear-gradient')
);

// v3.7.0 Sprint C checks: easy diagnostics, auto tests, What-if, LOF, parallelism, influence, stacked Warranty
const abZero = compareTwoProportions({ x1: 0, n1: 30, x2: 0, n2: 30, confidence: 0.95 });
const abPow = compareTwoProportions({ x1: 5, n1: 30, x2: 2, n2: 30, confidence: 0.95 });
check('v3.7.0 compareTwoProportions returns Newcombe-Wilson CI and observedPower/n80',
  abZero.diffCIMethod === 'newcombe_wilson' &&
  abZero.diffCI[0] < 0 && abZero.diffCI[1] > 0 &&
  Number.isFinite(abPow.observedPower) && abPow.observedPower > 0 && abPow.observedPower < 1 &&
  Number.isFinite(abPow.nPerGroupFor80) && abPow.nPerGroupFor80 > 30
);

const altPredUse = predictALTCondition(altLowRes, [55], 1000);
check('v3.7.0 fitALT returns standardized residuals and predictALTCondition matches useCondition',
  altLowRes.residuals?.points?.length === 4 &&
  altPredUse && Math.abs(altPredUse.afVsUse - 1) < 1e-6 &&
  Math.abs(altPredUse.b10 - altLowRes.useCondition.bxLife.B10.estimate) < 1e-4 &&
  altPredUse.fAtT >= 0 && altPredUse.fAtT <= 1
);

const ddCmpRows = compareDestructiveModels(ddUnitData, {
  threshold: 70, direction: 'decreasing',
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
  pathModel: 'linear', responseDist: 'normal', confidence: 0.95,
});
check('v3.7.0 compareDestructiveModels ranks 4 path models with single best flag',
  ddCmpRows.length === 4 && ddCmpRows.filter(r => r.best).length === 1 && ddCmpRows.some(r => r.selected)
);

const grpSameBeta = compareGroups({
  A: [{ time: 100, event: 'F' }, { time: 150, event: 'F' }, { time: 200, event: 'F' }, { time: 250, event: 'F' }, { time: 300, event: 'F' }, { time: 360, event: 'F' }],
  B: [{ time: 200, event: 'F' }, { time: 300, event: 'F' }, { time: 400, event: 'F' }, { time: 500, event: 'F' }, { time: 600, event: 'F' }, { time: 720, event: 'F' }],
}, { distribution: 'weibull', confidence: 0.95 });
const grpDiffBeta = compareGroups({
  A: [{ time: 5, event: 'F' }, { time: 25, event: 'F' }, { time: 90, event: 'F' }, { time: 250, event: 'F' }, { time: 650, event: 'F' }, { time: 1800, event: 'F' }],
  B: [{ time: 950, event: 'F' }, { time: 980, event: 'F' }, { time: 1000, event: 'F' }, { time: 1020, event: 'F' }, { time: 1050, event: 'F' }, { time: 1080, event: 'F' }],
}, { distribution: 'weibull', confidence: 0.95 });
check('v3.7.0 compareGroups parallelismLRT distinguishes equal vs different β',
  grpSameBeta.parallelismLRT?.available && grpSameBeta.parallelismLRT.parallel === true &&
  grpDiffBeta.parallelismLRT?.available && grpDiffBeta.parallelismLRT.parallel === false,
  JSON.stringify({ same: grpSameBeta.parallelismLRT, diff: grpDiffBeta.parallelismLRT })
);

const outRows = [
  { time: 5, event: 'F', count: 1 },
  { time: 950, event: 'F', count: 1 }, { time: 980, event: 'F', count: 1 },
  { time: 1010, event: 'F', count: 1 }, { time: 1040, event: 'F', count: 1 },
  { time: 1080, event: 'F', count: 1 }, { time: 1120, event: 'F', count: 1 },
];
const outBase = analyzeLife(outRows, { distribution: 'weibull', includeMixture: false, computeProfileLR: false, generatePlots: false });
const outInf = computeInfluenceB10(outRows, outBase);
check('v3.7.0 computeInfluenceB10 flags extreme early outlier',
  outInf.checked && outInf.hasSensitive && outInf.items[0].rowNo === 1 && outInf.items[0].deltaPct > 25,
  JSON.stringify(outInf)
);

const fcSplit = forecast('weibull', { eta: 40, beta: 1.5 }, 1000, [500, 500, 500, 500], 4, 10000, 24, 6, null, null, null, true, null, 0);
check('v3.7.0 Warranty forecast splits existingFailures + futureFailures === failures',
  fcSplit.monthly.every(m => Math.abs((m.existingFailures + m.futureFailures) - m.failures) < 1e-9) &&
  Math.abs((fcSplit.totalExistingFailures + fcSplit.totalFutureFailures) - fcSplit.totalFailures) < 1e-9 &&
  fcSplit.totalFutureFailures > 0
);

check('v3.7.0 Sprint C UI static wiring intact',
  /css\/main\.css\?v=(?:2[0-9]|[3-9]\d)/.test(indexHtml) &&
  planViewSrc.includes('Newcombe-Wilson') &&
  planViewSrc.includes('observedPower') &&
  accViewSrc.includes('alt-resid-diag') &&
  accViewSrc.includes('alt-whatif-acc') &&
  accViewSrc.includes('predictALTCondition') &&
  degSrc.includes('adt-dist-diag') &&
  degSrc.includes('compareDestructiveModels') &&
  degSrc.includes('js-dest-pick-path') &&
  anaViewSrc.includes('parallelismLRT') &&
  anaViewSrc.includes('computeInfluenceB10') &&
  warViewSrc.includes('안전재고 버퍼') &&
  warViewSrc.includes('기출하(건)') &&
  chartsSrc.includes('drawResidualPlot') &&
  chartsSrc.includes('기출하 확정분')
);

// v3.7.1 (B안) checks: #calc-sided-sel disabled, 4-in-1 probability plot, AQL AOQ/AOQL
const fourItemsCheck = buildFourInOneProbPlots(outBase);
check('v3.7.1 buildFourInOneProbPlots returns 4 distributions with valid probPlot coords',
  fourItemsCheck.length === 4 &&
  ['weibull', 'lognormal', 'normal', 'exponential'].every(d => {
    const it = fourItemsCheck.find(x => x.dist === d);
    return it && it.probPlot && it.probPlot.xPts.length >= 2 && it.probPlot.xLine.length >= 2;
  }),
  JSON.stringify(fourItemsCheck.map(x => ({ dist: x.dist, pts: x.probPlot?.xPts?.length })))
);

const aoqFull = calculateAOQCurve(10, 0, 10);
const aoqStd = calculateAOQCurve(50, 2, 1500);
check('v3.7.1 calculateAOQCurve computes 0 for full inspection and bounded AOQL for sampling',
  aoqFull.aoql === 0 && aoqStd.aoql > 0 && aoqStd.aoql < 0.05 && aoqStd.curve.length >= 100
);

check('v3.7.1 UI static wiring: calc-sided-sel disabled, 4-in-1 toggle, AQL AOQ accordion',
  anaViewSrc.includes('(isMixSingle || disableConfidence)') &&
  anaViewSrc.includes("localState.probViewMode === 'four_in_one'") &&
  anaViewSrc.includes('buildFourInOneProbPlots') &&
  planViewSrc.includes('id="aql-aoq-acc"') &&
  planViewSrc.includes('calculateAOQCurve') &&
  chartsSrc.includes('drawAOQCurve(')
);

// v3.8.0 checks: Phase 1 (mobile slider + unit sync), Phase 2 (6 minor fixes), Phase 3 (top 4 upgrades)
const ltfrInsV38 = explainSamplePlan('ltfr', { targetFR: 0.001, frUnit: 'perHour', testTime: 2303, confidence: 0.9 }, { n: 10, totalTime: 23030, mtbf: 1000 });
check('v3.8.0 Phase 3 translation helpers return human-readable Korean summaries',
  formatLifeTranslation(17520, '시간').includes('연속 2.0년') &&
  formatLifeTranslation(17520, '시간').includes('8h 기준 6.0년') &&
  formatAFTranslation(60, false).includes('실사용 2.0개월') &&
  formatAFTranslation(50, true) === '' &&
  formatFITTranslation(0.5).includes('약 5.0대')
);
check('v3.8.0 Phase 2 LTFR wording uses 대·시간 instead of unit·h',
  ltfrInsV38.headline.includes('대·시간') &&
  !ltfrInsV38.headline.includes('unit·h')
);
check('v3.8.0 static wiring: Phase 1, 2, 3 complete across CSS/JS views',
  /css\/main\.css\?v=(?:2[1-9]|[3-9]\d)/.test(indexHtml) &&
  cssSrc.includes('.slider-controls') &&
  cssSrc.includes('#acc-slider { touch-action: pan-x; }') &&
  cssSrc.includes('.chart-container.chart-zoom-active') &&
  cssSrc.includes('.mobile-jump-bar button.is-dirty') &&
  accViewSrc.includes('id="acc-slider-dec"') &&
  accViewSrc.includes('id="acc-slider-inc"') &&
  accViewSrc.includes('Math.max(100, Math.ceil(nextN * 1.5))') &&
  accViewSrc.includes('maxN: Math.max(50, Math.ceil((Number.isFinite(localState.nSample)') &&
  accViewSrc.includes('id="acc-adv-conf"') &&
  accViewSrc.includes('id="alt-health-bar"') &&
  accViewSrc.includes('id="acc-handoff-src"') &&
  mainSrc.includes('단위 라벨만 변경되며 입력 수치는 자동 환산되지 않습니다') &&
  mainSrc.includes("addEventListener('rea:stale'") &&
  mainSrc.includes('↻ 재계산 & 결과') &&
  compSrc.includes("new CustomEvent('rea:stale'") &&
  chartsSrc.includes('chart-zoom-active') &&
  sysViewSrc.includes('0~50%') &&
  degSrc.includes('data-allow-negative="1"') &&
  anaViewSrc.includes('id="ana-health-bar"') &&
  anaViewSrc.includes('id="ana-switch-lr"') &&
  anaViewSrc.includes('표준 MLE 기준입니다.') &&
  planViewSrc.includes('<span><strong>')
);

// v3.8.1 hotfix regression checks: unitShort/altUShort scope + bare <strong> in flex .info-box
const viewFiles = fs.readdirSync('js/ui/views').filter(n => n.endsWith('.js')).map(n => path.join('js/ui/views', n));
const scopeViolations = [];
const bareInfoBoxViolations = [];
for (const vf of viewFiles) {
  const src = fs.readFileSync(vf, 'utf8');
  const fnRe = /^function\s+(render\w+)\s*\(/gm;
  const fns = [];
  let m;
  while ((m = fnRe.exec(src)) !== null) fns.push({ name: m[1], idx: m.index });
  for (let i = 0; i < fns.length; i++) {
    const fnBody = src.slice(fns[i].idx, i + 1 < fns.length ? fns[i + 1].idx : src.length);
    for (const vName of ['unitShort', 'altUShort']) {
      const useRe = new RegExp(`\\b${vName}\\b`);
      const declRe = new RegExp(`(?:const|let|var)\\s+${vName}\\b`);
      const firstUse = fnBody.search(useRe);
      if (firstUse !== -1) {
        const firstDecl = fnBody.search(declRe);
        if (firstDecl === -1 || firstUse < firstDecl) {
          scopeViolations.push(`${vf}::${fns[i].name}(${vName})`);
        }
      }
    }
  }
  const lines = src.split(/\r?\n/);
  lines.forEach((l, idx) => {
    const mOpen = l.match(/<div[^>]*class="[^"]*info-box[^"]*"[^>]*>/);
    if (!mOpen) return;
    const afterOpen = l.slice(mOpen.index + mOpen[0].length);
    const firstChild = `${afterOpen} ${lines[idx + 1] || ''}`.trimStart();
    if (!/^<(?:div|span|p)\b/.test(firstChild)) {
      const chunk = `${afterOpen} ${lines[idx + 1] || ''} ${lines[idx + 2] || ''}`;
      if (/<(?:strong|code)\b/.test(chunk)) {
        bareInfoBoxViolations.push(`${vf}:${idx + 1}`);
      }
    }
  });
}
check('v3.8.1 all render* functions declare unitShort/altUShort before first use',
  scopeViolations.length === 0,
  scopeViolations.join(', ')
);
check('v3.8.1 all flex .info-box banners wrap inline <strong>/text in a single block container',
  bareInfoBoxViolations.length === 0,
  bareInfoBoxViolations.join(', ')
);

// v3.8.2 full QA 32-item regression checks
const msHtml = renderMetricStrip([{ label: 'B10', value: '120 h', sub: '[40 ~ 300]', sub2: '연속 5.0일' }]);
check('v3.8.2 renderMetricStrip supports escaped sub2 without raw HTML in analysis B10 KPI',
  msHtml.includes('연속 5.0일') &&
  (msHtml.match(/class="metric-sub"/g) || []).length === 2 &&
  !anaViewSrc.includes('<br><span class="muted-text">${escHtml(b10Trans)}')
);

const mdN50 = AQLStandards.getMultiDefectPlan(50, 'II', [
  { name: 'Critical', aql: 0.1 },
  { name: 'Major', aql: 0.65 },
  { name: 'Minor', aql: 2.5 },
], 'Normal', 'iso1999');
const mdN50Minor = mdN50.plans.find(p => p.name === 'Minor');
const mdZ14Red = AQLStandards.getMultiDefectPlan(200, 'II', [
  { name: 'Critical', aql: 0.1 },
  { name: 'Major', aql: 0.65 },
  { name: 'Minor', aql: 2.5 },
], 'Reduced', 'z14');
const mdZ14Maj = mdZ14Red.plans.find(p => p.name === 'Major');
const mdZ14Min = mdZ14Red.plans.find(p => p.name === 'Minor');
check('v3.8.2 AQL multi-defect uses maxPlan.n fallback and preserves Z1.4 Reduced gap Re',
  mdN50.unifiedLookupCode === 'H' &&
  mdN50Minor.unifiedPlan.unifiedAc === 3 &&
  mdN50Minor.unifiedPlan.unifiedRe === 4 &&
  mdZ14Maj.unifiedPlan.unifiedAc === 1 && mdZ14Maj.unifiedPlan.unifiedRe === 3 &&
  mdZ14Min.unifiedPlan.unifiedAc === 3 && mdZ14Min.unifiedPlan.unifiedRe === 6,
  JSON.stringify({ n50: mdN50Minor?.unifiedPlan, lookup: mdN50.unifiedLookupCode, z14Maj: mdZ14Maj?.unifiedPlan, z14Min: mdZ14Min?.unifiedPlan })
);

const invEyrNeg = invertRequiredStress('eyring', { ea: 0.7, tUse: 55, tStress: 125, b: 1.2, sUse: 1.5, sStress: 1.0 }, 50);
const invNLMet = invertRequiredStress('norris_landzberg', { m: 1.9, nFreq: 0.33, ea: 0.123, fUse: 10, fStress: 1, dtUse: 40, tMaxUse: 50, tMaxStress: 125 }, 2);
const invMetIns = explainAccelerationDesign(
  'norris_landzberg',
  { m: 1.9, fUse: 10, fStress: 1, dtUse: 40, tMaxUse: 50, tMaxStress: 125, beta: 1.5, targetLife: 5000, bxPercent: 10, confidence: 0.9 },
  12,
  { goal: 'required_af', n: 10, testTime: 500, requiredAF: 2.0, requiredEqUseTime: 10000 },
  null,
  '사이클',
  invNLMet
);
check('v3.8.2 invertRequiredStress handles Eyring non-thermal drag and NL alreadyMet cleanly',
  !invEyrNeg.alreadyMet && Math.abs(computeAF('eyring', { ea: 0.7, tUse: 55, tStress: invEyrNeg.requiredValue, b: 1.2, sUse: 1.5, sStress: 1.0 }) - 50) < 1e-4 &&
  invNLMet.alreadyMet === true &&
  !invMetIns.headline.includes('≤ 1') &&
  invMetIns.reportText.includes('추가 가속 불필요 (고정 조건 충족)'),
  JSON.stringify({ invEyrNeg, invNLMet })
);

const unbFit = analyzeLife(smallObs, { distribution: 'weibull', estimationMethod: 'unbiased_mle', ciMethod: 'likelihood' });
const [unbCalc] = customCalculate(unbFit, [{ type: 'B-life', value: 10 }], { ciMethod: 'likelihood' });
const rryFitChk = analyzeLife(smallObs, { distribution: 'weibull', estimationMethod: 'rry', ciMethod: 'wald' });
const [rryCalc] = customCalculate(rryFitChk, [{ type: 'B-life', value: 10 }], { ciMethod: 'wald' });
check('v3.8.2 customCalculate CI matches summary MLE-based CI under unbiased_mle & RRY',
  Math.abs(unbCalc.lower - unbFit.bxLife.B10.lower) < 1e-6 &&
  Math.abs(unbCalc.upper - unbFit.bxLife.B10.upper) < 1e-6 &&
  Math.abs(rryCalc.lower - rryFitChk.bxLife.B10.lower) < 1e-6 &&
  Math.abs(rryCalc.upper - rryFitChk.bxLife.B10.upper) < 1e-6
);

const rg50 = analyzeReliabilityGrowth([10, 25, 50, 90, 140], { totalTime: 200, confidence: 0.5 });
const dd50 = analyzeDestructiveDegradation(ddUnitData, {
  threshold: 70, direction: 'decreasing',
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
  pathModel: 'linear', responseDist: 'normal', confidence: 0.5,
});
check('v3.8.2 confidence 50% boundary accepted by reliability-growth and destructive degradation',
  rg50.confidence === 0.5 && dd50.confidence === 0.5
);

const mpMediaIdx = cssSrc.indexOf('.acc-mp-row {\n    grid-template-columns: 1fr 1fr;');
const mpBaseIdx = cssSrc.indexOf('.acc-mp-row {\n  display: grid;');
check('v3.8.2 static wiring: CSS v22, form-row/group/compact-toolbar, mp-row order, capture stale guard, What-if try/catch, adt-dist 5 options, A/B tooltips',
  /css\/main\.css\?v=(?:2[2-9]|[3-9]\d)/.test(indexHtml) &&
  cssSrc.includes('.form-group {') &&
  cssSrc.includes('.form-row {') &&
  cssSrc.includes('.compact-toolbar {') &&
  mpBaseIdx !== -1 && mpMediaIdx !== -1 && mpBaseIdx < mpMediaIdx &&
  compSrc.includes("scope.addEventListener('change', onFieldEvent, true);") &&
  compSrc.includes('scope.__reaStaleCleanup') &&
  mainSrc.includes('syncJumpDirtyUI(false);') &&
  accViewSrc.includes('body.__accKeydownHandler') &&
  accViewSrc.includes('catch (err) {\n          out.innerHTML =') &&
  degSrc.includes('<option value="weibull3p"') &&
  planViewSrc.includes("body.querySelector('#ltfr-time-unit')") &&
  (planViewSrc.match(/bindCommonInteractions\(body\);/g) || []).length >= 6 &&
  warViewSrc.includes('let lastFittedConf =') &&
  warViewSrc.includes('평균+3σ') &&
  sysViewSrc.includes('rgStaleGuard?.clearStale();') &&
  sysViewSrc.includes('rbdStaleGuard?.clearStale();') &&
  sysViewSrc.includes('step="0.1"')
);

// v3.8.3 hotfix regression checks: syncJumpDirtyUI module scope + cross-function UI helper scope check
const uiCrossFnBugs = [];
for (const uf of ['js/ui/main.js', ...viewFiles]) {
  const uSrc = fs.readFileSync(uf, 'utf8');
  const modDecls = new Set();
  for (const m of uSrc.matchAll(/^(?:export\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+(\w+)/gm)) modDecls.add(m[1]);
  for (const m of uSrc.matchAll(/^import\s*\{([\s\S]*?)\}\s*from/gm)) {
    for (const p of m[1].split(',')) { const t = p.trim().split(/\s+as\s+/).pop().trim(); if (t) modDecls.add(t); }
  }
  const fnMs = [...uSrc.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*\(/gm)];
  const bodies = fnMs.map((m, i) => ({
    name: m[1],
    body: uSrc.slice(m.index, i + 1 < fnMs.length ? fnMs[i + 1].index : uSrc.length),
  }));
  const declsMap = new Map(bodies.map(b => [b.name, new Set([...b.body.matchAll(/\b(?:function|const|let|var)\s+(\w+)/g)].map(x => x[1]))]));
  for (const b of bodies) {
    const own = declsMap.get(b.name);
    const code = b.body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/'(?:\\.|[^'\\])*'/g, "''").replace(/"(?:\\.|[^"\\])*"/g, '""');
    for (const m of code.matchAll(/(?<![.\w$])((?:sync|render|bind|update|clear|mark|reset|compute|calc|flush|destroy|apply|open|close|show|hide|init)[A-Z]\w*)\s*\(/g)) {
      const callee = m[1];
      if (modDecls.has(callee) || own.has(callee)) continue;
      const owners = bodies.filter(o => o.name !== b.name && declsMap.get(o.name).has(callee)).map(o => o.name);
      if (owners.length > 0) uiCrossFnBugs.push(`${uf}: ${b.name}()->${callee}() [only in ${owners.join(',')}]`);
    }
  }
}
check('v3.8.3 main.js defines syncJumpDirtyUI at module scope before navigateTo (no ReferenceError crash)',
  mainSrc.includes('\nfunction syncJumpDirtyUI(dirty)') &&
  mainSrc.indexOf('\nfunction syncJumpDirtyUI(dirty)') < mainSrc.indexOf('\nfunction navigateTo(') &&
  !mainSrc.includes('const syncJumpDirtyUI =') &&
  uiCrossFnBugs.length === 0,
  uiCrossFnBugs.join('; ')
);

check('v3.8.4 index.html cache-busts main.js and main.js guards localStorage + view mount errors',
  /src="js\/ui\/main\.js\?v=\d+"/.test(indexHtml) &&
  mainSrc.includes('function safeStorageGet(') &&
  mainSrc.includes('function safeStorageSet(') &&
  mainSrc.includes('View mount failed:')
);

// v3.8.5 regression checks (21 items)
const mdZ14D15 = AQLStandards.getMultiDefectPlan(20, 'II', [
  { name: 'Major', aql: 6.5 },
  { name: 'Minor', aql: 15 },
], 'Reduced', 'z14');
const mdZ14D15Min = mdZ14D15.plans.find(p => p.name === 'Minor');
const invEyrZeroB = invertRequiredStress('eyring', { ea: 0.7, tUse: 55, tStress: 125, b: 0, sUse: 0, sStress: 0 }, 1.002);
const oneFailObs = [{ time: 100, event: 'F', count: 1 }, { time: 500, event: 'C', count: 10 }];
const oneFailFit = analyzeLife(oneFailObs, { distribution: 'weibull', includeMixture: false, computeProfileLR: false, generatePlots: false });
const [oneFailCalcWald] = customCalculate(oneFailFit, [{ type: 'B-life', value: 10 }], { ciMethod: 'wald' });
const [oneFailCalcLR] = customCalculate(oneFailFit, [{ type: 'B-life', value: 10 }], { ciMethod: 'likelihood' });
const oneFailCond = computeConditionalReliability(oneFailFit, 50, 100);
check('v3.8.5 engine fixes: Z1.4 Reduced D/15 Re=4 preserved, Eyring b=0 AF=1.002 not alreadyMet, 1-failure 2P CI stays null',
  mdZ14D15Min.unifiedPlan.unifiedAc === 1 &&
  mdZ14D15Min.unifiedPlan.unifiedRe === 4 &&
  invEyrZeroB.alreadyMet === false &&
  invEyrZeroB.requiredValue > 55 &&
  oneFailCalcWald.lower === null && oneFailCalcWald.upper === null &&
  oneFailCalcLR.lower === null && oneFailCalcLR.upper === null &&
  oneFailCond.rLower === null && oneFailCond.rUpper === null,
  JSON.stringify({ z14: mdZ14D15Min?.unifiedPlan, invEyrZeroB, oneFailCalcWald, oneFailCalcLR, oneFailCond: { l: oneFailCond.rLower, u: oneFailCond.rUpper } })
);

check('v3.8.5 UI wiring: recovery skipSave, WeakMap stale snapshot, confBar stopPropagation, fromADT bxPercent=10, v385/v23 cache-bust, ADT dynamic dist count',
  mainSrc.includes('const _skipSaveOnUnload') === false &&
  (mainSrc.match(/_skipSaveOnUnload = true;/g) || []).length >= 2 &&
  mainSrc.includes('syncJumpDirtyUI(false);') &&
  compSrc.includes('const cleanValues = new WeakMap();') &&
  compSrc.includes('e.stopPropagation(); trigger(input.value);') &&
  accViewSrc.includes('localState.bxPercent = 10;\n    localState.handoffWarning = null;') &&
  accViewSrc.includes('const { ea: nlEaVal, ...restNl } = ref.inputs;') &&
  accViewSrc.includes('const validThermal =') &&
  anaViewSrc.includes('activeLabel = null') &&
  anaViewSrc.includes('activeGroupName = null') &&
  warViewSrc.includes('localState.warrantyMonths = prevWM;') &&
  warViewSrc.includes('const seasonChk = body.querySelector(\'#fc-use-season\');') &&
  (degSrc.includes('${res.distributionFit.comparison.length}개 분포') || degSrc.includes('${adtDistCmp.length}개 분포')) &&
  degSrc.includes('const nonEmptyCur =') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml)
);

check('v3.8.6 charts & RBD polish: h(t) CI upper clip, CI toggle synced to F/R/h, Firefox thumb, RBD scroll hint',
  chartsSrc.includes('clipUpperToMainFactor = null') &&
  chartsSrc.includes('clippedUpper && yCap !== null') &&
  anaViewSrc.includes('lower: showCI ? pd.hfLower : null, upper: showCI ? pd.hfUpper : null') &&
  anaViewSrc.includes('lower: showCI ? pd.cdfLower : null, upper: showCI ? pd.cdfUpper : null') &&
  anaViewSrc.includes('lower: showCI ? pd.relLower : null, upper: showCI ? pd.relUpper : null') &&
  anaViewSrc.includes('id="ana-hf-clip-note"') &&
  anaViewSrc.includes('clipUpperToMainFactor: 5') &&
  cssSrc.includes('#acc-slider::-moz-range-thumb { pointer-events: auto; }') &&
  compSrc.includes("'.table-wrapper, .rbd-svg-wrap'") &&
  cssSrc.includes('.rbd-scroll-hint.is-visible')
);

// v3.8.7 integrated 34-item fixes: charts/zoom, touch/mobile, non-determinism & wheel guards
const wPrepV387 = preprocessNevada(
  [1000, 1200, 1100, 1300, 1250],
  [
    [0, 3, 5, 6, 8, 9],
    [0, 4, 6, 8, 10],
    [0, 2, 5, 7],
    [0, 4, 7],
    [0, 3],
  ],
  null
);
const wFitV387 = fitDistributions(wPrepV387, 0.95)[0];
const fcRun1 = forecastWithCI(wFitV387, wPrepV387.summary.totalCensored, [1200, 1200, 1200], 3, 50000, { confidence: 0.95, nSims: 300, seed: null });
const fcRun2 = forecastWithCI(wFitV387, wPrepV387.summary.totalCensored, [1200, 1200, 1200], 3, 50000, { confidence: 0.95, nSims: 300, seed: null });
check('v3.8.7 Warranty forecastWithCI is deterministic even when seed is null',
  fcRun1.totalFailures === fcRun2.totalFailures &&
  fcRun1.totalFailures_PI[0] === fcRun2.totalFailures_PI[0] &&
  fcRun1.totalFailures_PI[1] === fcRun2.totalFailures_PI[1] &&
  fcRun1.totalCost_PI[1] === fcRun2.totalCost_PI[1],
  JSON.stringify({ r1: fcRun1.totalFailures_PI, r2: fcRun2.totalFailures_PI })
);

const expFracFit = analyzeLife(
  [{ time: 0.1, event: 'F', count: 1 }, { time: 0.25, event: 'F', count: 1 }, { time: 0.6, event: 'F', count: 1 }, { time: 1.1, event: 'F', count: 1 }],
  { distribution: 'exponential', includeMixture: false, computeProfileLR: false }
);
check('v3.8.7 Exponential fractional-time probPlot clamps xLine >= 0 (no negative probability)',
  expFracFit.probPlot && expFracFit.probPlot.xLine[0] >= 0 && expFracFit.probPlot.yLine[0] >= 0,
  JSON.stringify({ x0: expFracFit.probPlot?.xLine?.[0], y0: expFracFit.probPlot?.yLine?.[0] })
);

const dutyDeclIdx = accViewSrc.indexOf('const hasDutyScale = dutyFactor < 1;');
const invResRefIdx = accViewSrc.indexOf('dRes.requiredAF > 1 && hasDutyScale');
check('v3.8.7 static wiring: charts/zoom, touch/mobile, wheel/state guards, v=25/v=387',
  chartsSrc.includes('_chartConfigs') &&
  chartsSrc.includes('zoomCfg.limits = limits;') &&
  chartsSrc.includes("fill: 'shape'") &&
  chartsSrc.includes('const loLog = Math.max(-25, minLog);') &&
  chartsSrc.includes('_rawY: pt.y, _clipped: true') &&
  chartsSrc.includes('function dynamicLogTickCallback(') &&
  chartsSrc.includes('function fmtProbPercentTick(') &&
  chartsSrc.includes('Array.isArray(v) ? v.map(swapColor) : swapColor(v)') &&
  compSrc.includes('const _boundTooltips = new WeakSet();') &&
  compSrc.includes("addEventListener('wheel'") &&
  compSrc.includes("addEventListener('pointerdown'") &&
  compSrc.includes("addEventListener('scroll'") &&
  compSrc.includes('function clampPopoverToViewport(') &&
  compSrc.includes('dataset.allowNegative') &&
  cssSrc.includes('@media (hover: hover) and (pointer: fine)') &&
  cssSrc.includes('font-size: 16px !important;') &&
  cssSrc.includes('overscroll-behavior: contain;') &&
  cssSrc.includes('.gll-stress-row') &&
  dutyDeclIdx !== -1 && invResRefIdx !== -1 && dutyDeclIdx < invResRefIdx &&
  accViewSrc.includes('function syncDesignInputsFromDOM(') &&
  accViewSrc.includes('function backupModelParams(') &&
  accViewSrc.includes('altRowsByMode') &&
  anaViewSrc.includes('lastFittedRows') &&
  anaViewSrc.includes('id="ana-charts-res"') &&
  anaViewSrc.includes('id="ana-adv-res"') &&
  anaViewSrc.includes('id="ana-calc-res"') &&
  degSrc.includes('adtConfidence') &&
  degSrc.includes('destRowsByMode') &&
  sysViewSrc.includes('growthTimeCensoredT') &&
  planViewSrc.includes('rea:before-unit-change') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml)
);

// v3.8.8 Minor 2 fixes + guide workbench decision wizard
const invDropIns = explainLifeAnalysis({
  distribution: 'weibull',
  params: { alpha: 1000, beta: 2.0 },
  mttf: 886,
  mttfF: 0.56,
  confidence: 0.95,
  ciMethod: 'wald',
  bxLife: { B10: { estimate: 325, lower: 240, upper: 440 } },
  dataSummary: { nFailures: 10, nCensored: 2, nTotal: 12, invalidDroppedCount: 2 },
  comparison: [{ dist: 'weibull', aic_c: 100 }],
});
check('v3.8.8 explainLifeAnalysis replaces data-quality-ok badge when invalid rows were dropped',
  !invDropIns.risks.some(r => r.title === '데이터 품질 양호') &&
  invDropIns.risks.some(r => r.level === 'warning' && r.title.includes('입력 오류 2행 자동 제외됨')),
  JSON.stringify(invDropIns.risks)
);

check('v3.8.8 guide workbench, input padding, and cache-bust v26/v388 wired cleanly',
  DECISION_STEPS.length === 4 &&
  EA_BENCHMARKS.length === 5 &&
  guideSrc.includes('guide-hero-workbench') &&
  guideSrc.includes('guide-rx-card') &&
  guideSrc.includes('guide-sample-body') &&
  guideSrc.includes('guide-acc-body') &&
  guideSrc.includes('guide-resume-btn') &&
  guideSrc.includes('calculateBinomialSampleSize') &&
  guideSrc.includes('computeAF') &&
  anaViewSrc.includes('invalidDroppedCount') &&
  cssSrc.includes('padding-right: 3.2rem;') &&
  accViewSrc.includes('payload?.fromGuide') &&
  planViewSrc.includes('payload?.fromGuide') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml)
);

check('v3.8.9 guide decluttered: no glossary drawer, no duplicate 6-card grid, integrated quickLinks & inputType handoff',
  !guideSrc.includes('glossary-drawer') &&
  !guideSrc.includes('guide-grid') &&
  !guideSrc.includes('3초 안에') &&
  guideSrc.includes('guide-rx-links') &&
  anaViewSrc.includes('payload?.inputType && INPUT_TYPES[payload.inputType]') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml)
);

// v3.9.0 UX·차트 가시성·조작성 21건 통합 가드레일
const advisorSrcV390 = fs.readFileSync('js/insights/advisor.js', 'utf8');
const degGeneralSlice = degSrc.slice(degSrc.indexOf('function renderGeneral('), degSrc.indexOf('function renderADT('));
check('v3.9.0 UX/chart/CSS guardrails across all modules (incl. renderGeneral confidence fix)',
  !degGeneralSlice.includes('adtConfidence') &&
  degGeneralSlice.includes('localState.confidence / 100') &&
  chartsSrc.includes('isZoomedOrPanned') &&
  chartsSrc.includes('zoomScale(') &&
  chartsSrc.includes('ctx.raw?.label') &&
  chartsSrc.includes('legend.labels') &&
  chartsSrc.includes('prevPalette') &&
  compSrc.includes("classList.add('unit-sm')") &&
  compSrc.includes('topSafe') &&
  cssSrc.includes('scroll-padding-top') &&
  cssSrc.includes('.input-with-unit.unit-sm input') &&
  cssSrc.includes('.alt-gate-val') &&
  cssSrc.includes('.aql-full-table td:nth-child(2)') &&
  cssSrc.includes('.war-sticky-first') &&
  mainSrc.includes("hash !== '#guide'") &&
  advisorSrcV390.includes('ab_test') &&
  warViewSrc.includes('fcPane') &&
  (warViewSrc.includes('fixedColumnsStart: 1') || warViewSrc.includes('fixedColumnsStart: isMobileW ? 0 : 1')) &&
  warViewSrc.includes('class="war-sticky-first"') &&
  accViewSrc.includes('altPane') &&
  accViewSrc.includes('touchVerticalCancel') &&
  anaViewSrc.includes('js-ctx-reanalyze') &&
  sysViewSrc.includes('rg-clear-sheet') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml)
);

// v3.9.1 첫 화면 판독 기준 제거 및 시료수·가속시험 2카드 퀵 계산기 개편
check('v3.9.1 guide removes cheat-sheet & FIT↔MTBF, adds 2-card sample/acceleration quick calculators & handoffs',
  !guideSrc.includes('판독 기준') &&
  !guideSrc.includes('FIT↔MTBF') &&
  !guideSrc.includes('guide-cheat-body') &&
  !guideSrc.includes('EA_BENCHMARKS') &&
  guideSrc.includes('시료수 퀵 계산기') &&
  guideSrc.includes('가속 시험 퀵 계산기') &&
  guideSrc.includes('calculateWeibullBxSampleSize') &&
  guideSrc.includes('data-stab="sr"') &&
  guideSrc.includes('data-stab="wbx"') &&
  guideSrc.includes('data-atab="arrhenius"') &&
  guideSrc.includes('data-atab="peck"') &&
  guideSrc.includes('data-atab="coffin_manson"') &&
  planViewSrc.includes("g.mode === 'wbx'") &&
  accViewSrc.includes("g.model === 'peck'") &&
  accViewSrc.includes("g.model === 'coffin_manson'") &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml)
);

// v3.9.2 첫 화면 가속 퀵 계산기에 시험시간·시료수·보증수명 산출(c=0) 통합
check('v3.9.2 guide acceleration quick calc integrates designTest (test_time/sample_size/life, c=0) & full handoff',
  guideSrc.includes('designTest') &&
  guideSrc.includes('data-agoal="test_time"') &&
  guideSrc.includes('data-agoal="sample_size"') &&
  guideSrc.includes('data-agoal="life"') &&
  guideSrc.includes('allowedFailures: 0') &&
  guideSrc.includes('gq-acc-adv') &&
  accViewSrc.includes('g.goal') &&
  accViewSrc.includes('g.targetLife') &&
  accViewSrc.includes('g.nSample') &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml)
);

// v3.9.3 수식·차트 정밀 감사 P1 10건 회귀 잠금
import { computeADPValue, computeNonParametricGroupTests } from '../js/core/inference.js';
import { evalCDF as warEvalCDF } from '../js/engines/warranty.js';
import { analyzeADT as analyzeADTV393 } from '../js/engines/degradation.js';
import { fitALT as fitALTV393 } from '../js/engines/alt-analysis.js';

const expAdAt05 = computeADPValue(1.321 / (1 + 0.6 / 100), 100, 'exponential', true);
const expAdLow = computeADPValue(0.599 / (1 + 0.6 / 100), 100, 'exponential', true);
const expAdHi = computeADPValue(0.601 / (1 + 0.6 / 100), 100, 'exponential', true);
const npMixed = computeNonParametricGroupTests([
  { name: 'A', obs: [{ type: 'interval', start: 0, end: 100, count: 5 }, { type: 'right', start: 200, end: Infinity, count: 5 }] },
  { name: 'B', obs: [{ type: 'interval', start: 100, end: 200, count: 5 }, { type: 'right', start: 300, end: Infinity, count: 5 }] },
]);
const wDoaPrep = preprocessNevada(
  [1000, 1000, 1000, 1000, 1000],
  [[15, 25, 30, 32, 35, 36], [14, 24, 28, 31, 33], [16, 26, 30, 34], [15, 23, 29], [14, 25]],
  null
);
const wDoaNormal = fitDistributions(wDoaPrep, 0.95).find(f => f.name === 'normal');
const adtExpCheck = analyzeADTV393([
  { id: 'U1', stress: 85, stresses: [85], time: 0, value: 0 },
  { id: 'U1', stress: 85, stresses: [85], time: 500, value: 2 },
  { id: 'U1', stress: 85, stresses: [85], time: 1000, value: 4.1 },
  { id: 'U2', stress: 85, stresses: [85], time: 0, value: 0 },
  { id: 'U2', stress: 85, stresses: [85], time: 500, value: 2.3 },
  { id: 'U2', stress: 85, stresses: [85], time: 1000, value: 4.5 },
  { id: 'U3', stress: 85, stresses: [85], time: 0, value: 0 },
  { id: 'U3', stress: 85, stresses: [85], time: 500, value: 1.8 },
  { id: 'U3', stress: 85, stresses: [85], time: 1000, value: 3.7 },
  { id: 'U4', stress: 105, stresses: [105], time: 0, value: 0 },
  { id: 'U4', stress: 105, stresses: [105], time: 200, value: 2.1 },
  { id: 'U4', stress: 105, stresses: [105], time: 400, value: 4.3 },
  { id: 'U5', stress: 105, stresses: [105], time: 0, value: 0 },
  { id: 'U5', stress: 105, stresses: [105], time: 200, value: 2.4 },
  { id: 'U5', stress: 105, stresses: [105], time: 400, value: 4.8 },
  { id: 'U6', stress: 105, stresses: [105], time: 0, value: 0 },
  { id: 'U6', stress: 105, stresses: [105], time: 200, value: 1.9 },
  { id: 'U6', stress: 105, stresses: [105], time: 400, value: 3.9 },
  { id: 'U7', stress: 125, stresses: [125], time: 0, value: 0 },
  { id: 'U7', stress: 125, stresses: [125], time: 100, value: 2.5 },
  { id: 'U7', stress: 125, stresses: [125], time: 200, value: 5.1 },
  { id: 'U8', stress: 125, stresses: [125], time: 0, value: 0 },
  { id: 'U8', stress: 125, stresses: [125], time: 100, value: 2.7 },
  { id: 'U8', stress: 125, stresses: [125], time: 200, value: 5.5 },
  { id: 'U9', stress: 125, stresses: [125], time: 0, value: 0 },
  { id: 'U9', stress: 125, stresses: [125], time: 100, value: 2.2 },
  { id: 'U9', stress: 125, stresses: [125], time: 200, value: 4.6 },
], { threshold: 20, direction: 'increasing', stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 25 }], pathModel: 'linear', lifetimeDist: 'exponential', confidence: 0.95, bootstrapSims: 200 });
const adtExpB10 = adtExpCheck.distributionFit?.bxLife?.B10?.estimate;
const altSevCheck = fitALTV393([
  { stressValues: [85], failures: [1000, 1200, 1400], censored: [] },
  { stressValues: [105], failures: [400, 500, 600], censored: [] },
  { stressValues: [125], failures: [150, 180, 220], censored: [] },
], [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 25 }], { distribution: 'weibull' });

check('v3.9.3 P1 math/chart audit locks: stepped=before, R_LCB/R_sys B10=90%, Log-Rank blocks interval, Exp AD Table 4.11 monotonic, Warranty Normal truncates consistently, ADT bootstrap matches lifetimeDist, ALT SEV bounds & °C tooltip, Z1.4 Re-1, SR dynamic OC',
  !chartsSrc.includes("stepped: 'after'") &&
  chartsSrc.includes("stepped: 'before'") &&
  chartsSrc.includes('/^R[_(\\s]/.test(yTitle.trim())') &&
  chartsSrc.includes("spec0.type === 'reciprocal_k'") &&
  chartsSrc.includes('lowerBound = null, upperBound = null') &&
  npMixed.available === false &&
  Math.abs(expAdAt05.pValue - 0.05) < 0.002 &&
  expAdLow.pValue > expAdHi.pValue &&
  (!wDoaNormal || wDoaNormal.convergenceFailed || (wDoaNormal.b10 > 0 && Math.abs(wDoaNormal.analysisResult.plotData.cdf[5] - warEvalCDF('normal', wDoaNormal.params, wDoaNormal.analysisResult.plotData.x[5])) < 1e-9)) &&
  Number.isFinite(adtExpB10) && adtExpCheck.bootstrapB10CI[0] <= adtExpB10 && adtExpB10 <= adtExpCheck.bootstrapB10CI[1] &&
  altSevCheck.residuals?.bounds?.lower === -6.61 &&
  altSevCheck.residuals?.bounds?.upper === 1.89 &&
  accViewSrc.includes('lowerBound: rb.lower') &&
  planViewSrc.includes('const effAc = plan.hasGap ? (plan.re - 1) : plan.ac;') &&
  planViewSrc.includes('const ocMaxP = Math.min(1, Math.max((1 - R / 100) * 3.5, 0.005));') &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml),
  JSON.stringify({ expAdAt05, expAdLow: expAdLow.pValue, expAdHi: expAdHi.pValue, npMixed, wB10: wDoaNormal?.b10, adtExpB10, adtBoot: adtExpCheck.bootstrapB10CI, altBounds: altSevCheck.residuals?.bounds })
);

// v3.9.4 수식·차트 정밀 감사 P2 11건 + P3 11건 회귀 잠금
import { regularizedGammaP as regGammaPV394 } from '../js/core/special-math.js';
import { calculateSuccessRun as calcSRV394 } from '../js/engines/sample-planning.js';
import { generateAFvsStress as genAFV394 } from '../js/engines/acceleration.js';
import { analyzeGeneral as analyzeGenV394 } from '../js/engines/degradation.js';
import { analyzeReliabilityGrowth as analyzeRGV394, getCvMCritical as getCvMV394 } from '../js/engines/reliability-growth.js';

const srExact2 = calcSRV394(0.19, 0.9);
const aoqBig = calculateAOQCurve(2000, 0, 500000);
const abTwoSided = compareTwoProportions({ x1: 12, n1: 500, x2: 11, n2: 500, confidence: 0.95 });
const afNeg = genAFV394('arrhenius', { ea: 0.7, tUse: -40, tStress: -10 });
const degSmallT = analyzeGenV394([
  { id: 'U1', time: 0, value: 1 }, { id: 'U1', time: 0.005, value: Math.exp(5) }, { id: 'U1', time: 0.01, value: Math.exp(10) },
  { id: 'U2', time: 0, value: 1 }, { id: 'U2', time: 0.005, value: Math.exp(4.8) }, { id: 'U2', time: 0.01, value: Math.exp(9.6) },
  { id: 'U3', time: 0, value: 1 }, { id: 'U3', time: 0.005, value: Math.exp(5.2) }, { id: 'U3', time: 0.01, value: Math.exp(10.4) },
], { threshold: 1e6, direction: 'increasing', selectedModel: 'exponential', lifetimeDistModel: 'weibull' });
const rgFail5 = analyzeRGV394([10, 28, 55, 95, 160], { terminationType: 'failure_terminated', confidence: 0.90 });
const rryW1 = analyzeLife([
  { time: 100, event: 'F', count: 10 },
  { time: 200, event: 'F', count: 1 },
  { time: 300, event: 'F', count: 1 },
], { distribution: 'weibull', estimationMethod: 'rry', includeMixture: false, computeProfileLR: false, generatePlots: false });
const gamma50k = regGammaPV394(50000, 49999);
const degAdtSlice = degSrc.slice(degSrc.indexOf('function renderADT('), degSrc.indexOf('function renderDestructive('));

check('v3.9.4 P2+P3 math/chart audit locks: Gamma 50k, SR float ceil, AOQ dynamic maxP, 2-sided power, neg-temp AF curve, small-t Exp deg, weighted RRY, Crow-AMSAA exact FT CI & CvM M=2, Exp prob min:0, ADT conf var, RBD 800seg',
  Math.abs(gamma50k - 0.49881) < 0.002 &&
  srExact2 === 2 &&
  aoqBig.curve[aoqBig.curve.length - 1].p < 0.01 &&
  abTwoSided.observedPower >= 0.05 &&
  afNeg.length > 0 && afNeg[afNeg.length - 1].stress >= -10 &&
  degSmallT.summary.nLifetimesEstimated === 3 &&
  Math.abs(rryW1.params.beta - 1.609878) < 1e-4 &&
  Math.abs(getCvMV394(2, 0.10) - 0.162) < 1e-6 &&
  (rgFail5.achievedMTBFCI[1] / rgFail5.achievedMTBF) > 4.5 &&
  chartsSrc.includes('...(isExp ? { min: 0 } : {})') &&
  chartsSrc.includes('y: { min: isExp ? 0 : -10') &&
  chartsSrc.includes("!t.includes('개별 σ')") &&
  chartsSrc.includes('중앙값 exp(μ)') &&
  !degAdtSlice.includes('localState.confidence') &&
  sysViewSrc.includes('800구간') &&
  guideSrc.includes('accAdvOpen: true') &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml),
  JSON.stringify({ gamma50k, srExact2, aoqMaxP: aoqBig.curve[aoqBig.curve.length - 1].p, pwr: abTwoSided.observedPower, afNegEnd: afNeg[afNeg.length - 1]?.stress, degEst: degSmallT.summary.nLifetimesEstimated, rryBeta: rryW1.params.beta, cvm2: getCvMV394(2, 0.10), rgMultHi: rgFail5.achievedMTBFCI[1] / rgFail5.achievedMTBF })
);

// v3.9.6 첫 화면 가이드 시각 보강(안 1+2+3) & 다크 테마 Slate Blue 개편(1안) 회귀 잠금
const allChoiceIdsV396 = DECISION_STEPS.flatMap(s => s.choices.map(c => c.id));
const guideIconsBlock = guideSrc.slice(guideSrc.indexOf('const CHOICE_ICONS ='), guideSrc.indexOf('const CHOICE_PREVIEWS ='));
const guidePreviewsBlock = guideSrc.slice(guideSrc.indexOf('const CHOICE_PREVIEWS ='), guideSrc.indexOf('function renderChoiceBtnHtml'));
check('v3.9.6 guide hero visual polish (mini SVG previews, step flow, line icons) & Slate Blue dark theme',
  guideSrc.includes('CHOICE_ICONS') &&
  guideSrc.includes('CHOICE_PREVIEWS') &&
  guideSrc.includes('renderChoiceBtnHtml') &&
  guideSrc.includes('guide-step-num') &&
  guideSrc.includes('guide-step-sep') &&
  guideSrc.includes('guide-choice-icon') &&
  guideSrc.includes('guide-rx-preview') &&
  allChoiceIdsV396.length === 14 &&
  allChoiceIdsV396.every(id => guideIconsBlock.includes(`${id}:`) && guidePreviewsBlock.includes(`${id}:`)) &&
  !cssSrc.includes('#66fcf1') &&
  !chartsSrc.includes('#66fcf1') &&
  cssSrc.includes('#0d1117') &&
  cssSrc.includes('#60a5fa') &&
  chartsSrc.includes('#60a5fa') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml)
);

// v3.10.0 A안 1단계: R 역산, 빠른 파서, 1,000대 상한 환산, 1줄 복사, 퀵 계산기 확장
import { calculateBinomialReliability as calcBinomRelV310 } from '../js/engines/sample-planning.js';
import { parseQuickLifeInput as parseQuickV310 } from '../js/core/parser.js';
import { formatPer1000Bound as fmtBoundV310, renderInsightCard as renderInsV310 } from '../js/ui/components.js';

const rRev0 = calcBinomRelV310(0.90, 22, 0);
const rRev1 = calcBinomRelV310(0.90, 38, 1);
const rRevEdge = calcBinomRelV310(0.90, 5, 5);
const qlParsed = parseQuickV310('120, 340, 510, 800+, 900*, 1000 C');
const boundStr = fmtBoundV310(0.10, 90);
const insCardHtml = renderInsV310({ headline: '테스트 결론', reportText: '전체 요약' });
const srRevIns = explainSamplePlan('success_run_rev', { confidence: 90, n: 22, allowedFailures: 0 }, rRev0, '시간');
check('v3.10.0 A-plan step 1: R inverse, quick life parser, per-1000 bound wording, 1-line copy, guide/planning/analysis wiring',
  Math.abs(rRev0.reliability - Math.pow(0.10, 1 / 22)) < 1e-12 &&
  rRev1.reliability >= 0.899 && rRev1.reliability <= 0.905 &&
  rRevEdge.reliability === 0 &&
  qlParsed.rows.length === 6 && qlParsed.nFailures === 3 && qlParsed.nCensored === 3 && qlParsed.invalidTokens.length === 0 &&
  boundStr.includes('최대 100대 이하') && !boundStr.includes('예상 고장') &&
  insCardHtml.includes('js-copy-oneline') && insCardHtml.includes('js-copy-report') &&
  srRevIns.headline.includes('보증할 수 있습니다') &&
  guideSrc.includes('calculateBinomialReliability') &&
  guideSrc.includes('compareTwoProportions') &&
  guideSrc.includes('data-stab="ab"') &&
  guideSrc.includes('data-srmode="reliability"') &&
  guideSrc.includes('guide-quick-life-input') &&
  guideSrc.includes('gq-acc-pin') &&
  guideSrc.includes('guide-tradeoff-chip') &&
  planViewSrc.includes('data-srmode="reliability"') &&
  planViewSrc.includes("g.mode === 'ab_prop'") &&
  anaViewSrc.includes('fromGuideQuickLife') &&
  cssSrc.includes('.param-preset-pop') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml),
  JSON.stringify({ r0: rRev0.reliabilityPct, r1: rRev1.reliabilityPct, ql: qlParsed })
);

// v3.10.1 A/B 판정 신뢰수준 입력 · Fisher 정확검정 일원화 · 개선 유의 합격선(r₂,max / k₂,max)
import {
  findMaxImprovedDefectCount as findMaxDefV3101,
  findMaxImprovedFailureCount as findMaxFailV3101,
  compareTwoPoissonRates as cmpPoisV3101,
} from '../js/engines/sample-planning.js';

const ab12v4 = compareTwoProportions({ x1: 12, n1: 500, x2: 4, n2: 500, confidence: 0.95 });
const ab12v3 = compareTwoProportions({ x1: 12, n1: 500, x2: 3, n2: 500, confidence: 0.95 });
const maxDef12 = findMaxDefV3101({ x1: 12, n1: 500, n2: 500, confidence: 0.95 });
const maxDefLow = findMaxDefV3101({ x1: 2, n1: 500, n2: 500, confidence: 0.95 });
const maxDefZero = findMaxDefV3101({ x1: 0, n1: 100, n2: 100, confidence: 0.95 });
const maxFail14 = findMaxFailV3101({ k1: 14, T1: 50000, T2: 60000, confidence: 0.95 });
const poisAtMax = maxFail14.achievable ? cmpPoisV3101({ k1: 14, T1: 50000, T2: 60000, confidence: 0.95, k2: maxFail14.maxK2 }) : null;
const poisOver = maxFail14.achievable ? cmpPoisV3101({ k1: 14, T1: 50000, T2: 60000, confidence: 0.95, k2: maxFail14.maxK2 + 1 }) : null;

check('v3.10.1 A/B Fisher unification, confidence input, and max-allowed-B inverse thresholds',
  ab12v4.methodUsed === 'fisher_exact' &&
  ab12v4.verdict === 'no_diff' &&
  Math.abs(ab12v4.pValue - ab12v4.pFisher) < 1e-12 &&
  ab12v3.verdict === 'improved' &&
  maxDef12.achievable === true && maxDef12.maxX2 === 3 &&
  maxDefLow.achievable === false && maxDefLow.reason === 'insufficient_sample' &&
  maxDefZero.achievable === false && maxDefZero.reason === 'zero_baseline' &&
  maxFail14.achievable === true &&
  poisAtMax?.verdict === 'improved' &&
  poisOver?.verdict === 'no_diff' &&
  guideSrc.includes('gq-ab-conf') &&
  guideSrc.includes('ab-verdict-pill') &&
  guideSrc.includes('findMaxImprovedDefectCount') &&
  planViewSrc.includes('ab-threshold-hint') &&
  planViewSrc.includes('findMaxImprovedDefectCount') &&
  planViewSrc.includes('findMaxImprovedFailureCount') &&
  planViewSrc.includes('g.conf') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml),
  JSON.stringify({ maxDef12, maxDefLow, maxFail14 })
);

// v3.10.2 보수적 기본 파라미터 통일 (Ea=0.6, m=1.5, n=1.5, β=1.5)
check('v3.10.2 conservative default parameters unified across guide, acceleration, planning, and analysis',
  guideSrc.includes('wbxBeta: 1.5') &&
  guideSrc.includes('afEa: 0.6') &&
  guideSrc.includes('pkEa: 0.6') &&
  guideSrc.includes('pkN: 1.5') &&
  guideSrc.includes('cmM: 1.5') &&
  guideSrc.includes('accBeta: 1.5') &&
  accViewSrc.includes('ea: 0.6') &&
  accViewSrc.includes('nPeck: 1.5') &&
  accViewSrc.includes('m: 1.5') &&
  accViewSrc.includes('nPower: 1.5') &&
  accViewSrc.includes('beta: 1.5') &&
  planViewSrc.includes('wbx: { beta: 1.5') &&
  anaViewSrc.includes('weibayesBeta: 1.5') &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml)
);

// v3.10.3 가속 퀵 기준 고정 버그(goal 스코프·단위 일치) 수정, 모바일 40px 터치 타깃, 초안 복원 유효성 가드
import {
  restoreSessionSnapshot as restoreAccV3103,
  getSessionSnapshot as getAccV3103,
} from '../js/ui/views/acceleration-view.js';
import {
  restoreSessionSnapshot as restorePlanV3103,
  getSessionSnapshot as getPlanV3103,
} from '../js/ui/views/planning-view.js';

const pinHandlerSlice = guideSrc.slice(guideSrc.indexOf("pinBtn?.addEventListener('click'"));
restoreAccV3103({ ea: -0.5, m: 0, nPeck: -2, nPower: 0, beta: -1, rhStress: 150, confidence: 200 });
const accRestored = getAccV3103();
restorePlanV3103({ sr: { mode: 'reliability', n: -5 }, ab: { n1: 0, x1: 99, T1: -10 } });
const planRestored = getPlanV3103();
check('v3.10.3 guide acc-pin goal scope & unit match, mobile 40px targets, and draft restore validation guards',
  guideSrc.includes('function isAccPinMatch(') &&
  guideSrc.includes('기준 해제') &&
  pinHandlerSlice.includes('const goal = guideState.accGoal;') &&
  accRestored.ea === 0.6 &&
  accRestored.m === 1.5 &&
  accRestored.nPeck === 1.5 &&
  accRestored.nPower === 1.5 &&
  accRestored.beta === 1.5 &&
  accRestored.rhStress === 85 &&
  accRestored.confidence === 90 &&
  planRestored.sr.mode === 'reliability' &&
  planRestored.sr.n >= 1 &&
  planRestored.ab.n1 >= 1 &&
  planRestored.ab.x1 <= planRestored.ab.n1 &&
  planRestored.ab.T1 > 0 &&
  cssSrc.includes('@media (max-width: 768px), (pointer: coarse)') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml),
  JSON.stringify({ accRestoredEa: accRestored.ea, accRestoredM: accRestored.m, planSrN: planRestored.sr.n, planAbN1: planRestored.ab.n1, planAbT1: planRestored.ab.T1 })
);

// v3.10.4 10축 QA B안 1차 — P1 4건·P2 8건·P3 3건 일괄 수정 + ES Module ?v= 일관성 영구 게이트
const importQueryMap = new Map();
const importConflicts = [];
for (const file of jsFiles) {
  const src = fs.readFileSync(file, 'utf8');
  const re = /from\s+['"](\.[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const [rawPath, rawQuery = ''] = m[1].split('?');
    const absTarget = path.resolve(path.dirname(file), rawPath);
    if (!importQueryMap.has(absTarget)) {
      importQueryMap.set(absTarget, { query: rawQuery, file });
    } else if (importQueryMap.get(absTarget).query !== rawQuery) {
      importConflicts.push({
        target: path.relative(process.cwd(), absTarget),
        first: `${importQueryMap.get(absTarget).file}(?${importQueryMap.get(absTarget).query})`,
        second: `${file}(?${rawQuery})`,
      });
    }
  }
}
const qComma = parseQuickV310('1,200, 2,400+');
const qTab = parseQuickV310('800\tC\n900\tF\n1000\t중단');
const qUnitPlus = parseQuickV310('120h, 340시간, 800h+, 900 +');
const qPlainCsv = parseQuickV310('100,200,300');
const srFuncSlice = planViewSrc.slice(planViewSrc.indexOf('function renderSuccessRun('), planViewSrc.indexOf('function renderLTPD('));
check('v3.10.4 module ?v= consistency gate (zero duplicate module instances)',
  importConflicts.length === 0,
  JSON.stringify(importConflicts)
);
check('v3.10.4 QA fixes: quick parser (commas/tabs/units/+), charts palette sync, btn-danger contrast, preset touch, iOS select 16px, SR stale guard, multi-AQL effAc, AB strict int, quick-life toast',
  qComma.rows.length === 2 && qComma.rows[0][0] === 1200 && qComma.rows[1][0] === 2400 && qComma.rows[1][1] === 'C' &&
  qTab.rows.length === 3 && qTab.nFailures === 1 && qTab.nCensored === 2 && qTab.invalidTokens.length === 0 &&
  qUnitPlus.rows.length === 4 && qUnitPlus.nFailures === 2 && qUnitPlus.nCensored === 2 && qUnitPlus.invalidTokens.length === 0 &&
  qPlainCsv.rows.length === 3 && qPlainCsv.nFailures === 3 &&
  chartsSrc.includes('const WHITE_SERIES =') &&
  chartsSrc.includes('const BLACK_SERIES =') &&
  chartsSrc.includes("'#ef4444'") &&
  chartsSrc.includes("'#f87171'") &&
  cssSrc.includes('body[data-theme="black"] .btn-danger') &&
  cssSrc.includes('.param-preset-item') &&
  cssSrc.includes('.topbar-actions .unit-select,\n  .toolbar-compact .toolbar-select') &&
  srFuncSlice.includes("bindStaleResultGuard(body, '#sr-run', '#sr-result')") &&
  planViewSrc.includes('strictPlan.hasGap ? (strictPlan.re - 1) : strictPlan.ac') &&
  planViewSrc.includes("parseStrictNonNegInt(body.querySelector('#ab-x1')") &&
  guideSrc.includes('function readStrictNum(') &&
  guideSrc.includes("dp.goal === 'life' ? `B${dp.bxPercent}`") &&
  guideSrc.includes('parsed.nFailures > 0 && parsed.rows.length < 3') &&
  anaViewSrc.includes('localState.lastFittedRows = null;') &&
  anaViewSrc.includes('무고장 Weibayes') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml),
  JSON.stringify({ qComma, qTab, qUnitPlus, qPlainCsv })
);

// v3.10.5 10축 QA B안 2차 — Warranty/열화/시스템 세션 복원 가드, 파괴 열화 메타 복원, 빈 임계값/RBD 검증, 신뢰수준 안내 동기화
import { restoreSessionSnapshot as restoreWarV3105, getSessionSnapshot as getWarV3105 } from '../js/ui/views/warranty-view.js';
import { restoreSessionSnapshot as restoreDegV3105, getSessionSnapshot as getDegV3105 } from '../js/ui/views/degradation-view.js';
import { restoreSessionSnapshot as restoreSysV3105, getSessionSnapshot as getSysV3105 } from '../js/ui/views/system-view.js';

restoreWarV3105({ confidence: 999, salesLagMonths: -5, fcPane: 'bad', matrix: ['bad', [1000, 1, 2]] });
const warSnap5 = getWarV3105();
restoreDegV3105({ subTab: 'bad', destRowsByMode: null, sampleKey: 'unknown', confidence: 200, adtConfidence: null, adtStresses: null, useTemp: '' });
const degSnap5 = getDegV3105();
restoreSysV3105({ subTab: 'bad', missionTime: 0, targetSysR: 120, allocationMethod: 'bad', growthTermType: 'bad', growthConf: null, stages: [null] });
const sysSnap5 = getSysV3105();

check('v3.10.5 QA B-plan step 2: Warranty/Degradation/System snapshot guards, dirty tracking, dest mode meta, empty thr/RBD validation, conf-note sync',
  warSnap5.confidence === 95 && warSnap5.salesLagMonths === 0 && warSnap5.fcPane === 'trend' &&
  warViewSrc.includes('markDirtyIfFitted') &&
  degSnap5.subTab === 'general' && degSnap5.confidence === 95 && degSnap5.adtConfidence === 95 &&
  degSnap5.destRowsByMode && typeof degSnap5.destRowsByMode === 'object' &&
  degSrc.includes("if (!Number.isFinite(thrV)) throw new Error") &&
  degSrc.includes("if (!Number.isFinite(adtThrV)) throw new Error") &&
  degSrc.includes("if (!Number.isFinite(dtV)) throw new Error") &&
  degSrc.includes('id="deg-conf-note"') &&
  degSrc.includes('id="adt-conf-note"') &&
  degSrc.includes('id="dest-conf-note"') &&
  degSrc.includes('responseDist: localState.destResponseDist') &&
  sysSnap5.subTab === 'rbd' && sysSnap5.missionTime === 10000 && sysSnap5.targetSysR === 90 &&
  sysSnap5.allocationMethod === 'arinc' && sysSnap5.growthTermType === 'time_terminated' && sysSnap5.growthConf === 90 &&
  sysSnap5.stages.every(s => s && typeof s.distribution === 'string') &&
  sysViewSrc.includes('유효한 숫자를 입력하세요.') &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml),
  JSON.stringify({ warSnap5: { c: warSnap5.confidence, l: warSnap5.salesLagMonths, f: warSnap5.fcPane }, degSnap5: { t: degSnap5.subTab, c: degSnap5.confidence }, sysSnap5: { t: sysSnap5.subTab, m: sysSnap5.missionTime } })
);

// v3.10.6 10축 QA 재감사 B안 20건 일괄 마감 회귀 잠금
import { parseRawTabularLines as parseRawV3106 } from '../js/core/parser.js';
import { restoreSessionSnapshot as restoreAccV3106, getSessionSnapshot as getAccV3106 } from '../js/ui/views/acceleration-view.js';
import { restoreSessionSnapshot as restorePlanV3106, getSessionSnapshot as getPlanV3106 } from '../js/ui/views/planning-view.js';

const qCsvPlus = parseQuickV310('100,200,300+');
const qCsvFour = parseQuickV310('120,340,510,800+');
const qCsvMultiLine = parseQuickV310('100,200,300\n400,500,600+');
const qCsvDec1 = parseQuickV310('10.5,200');
const qCsvDec2 = parseQuickV310('120.5,240.5+');
const qThouMulti = parseQuickV310('1,200\n2,400+');
const qThouSuf = parseQuickV310('1,200C, 2,400F');
const tIvCsv = parseRawV3106('100,200,100\n200,400,100');
const tNevCsv = parseRawV3106('10000,100,200\n12000,150,250');

restoreWarV3105({ fcPane: 'monthly' });
const warKeepPane = getWarV3105();
restoreWarV3105({ fcPane: 'bad' });
const warBadPane = getWarV3105();
restoreDegV3105({ threshold: null, adtThreshold: '', destThreshold: null, destPane: 'bad' });
const degNull6 = getDegV3105();
restoreSysV3105({ presetKey: 'bad', growthPreset: 'bad', rbdPane: 'bad', growthPane: 'bad', stages: [{ id: 1, distribution: 'lognormal', config: 'k_of_n', n: 30, k: 5, mu: null, sigma: 0.5 }] });
const sysNull6 = getSysV3105();
restoreAccV3106({ missionProfile: null, altRowsByMode: null, altConf: 999, model: 'bad', goal: 'bad' });
const accBad6 = getAccV3106();
restorePlanV3106({ aql: { mode: 'multi', lot: 0, standard: 'bad', defects: [null, { enabled: true, name: 'M', aql: -1 }] } });
const planBad6 = getPlanV3106();

const expLtfr995 = explainSamplePlan('ltfr', { targetFR: 1, frUnit: 'pct1kh', testTime: 1000, confidence: 0.995, allowedFailures: 0 }, { n: 5, totalTime: 5000, mtbf: 100000 }, '시간');
const expAcc995 = explainAccelerationDesign('arrhenius', { bxPercent: 10, confidence: 0.995, beta: 1.5, targetLife: 10000 }, 50, { goal: 'test_time', n: 10, requiredTestTime: 500, allowedFailures: 0 }, null, '시간');
const expAlt995 = explainALT({ distribution: 'weibull', beta: 1.5, confidence: 0.995, stressParameters: [], dataSummary: { nFailures: 10, nCensored: 0, nInterval: 0, nLeft: 0 }, significance: { factorTests: [{ name: 'Ea', significant: false, pValue: 0.25 }] }, useCondition: { bxLife: { B10: { estimate: 10000, lower: 5000, upper: 20000 } } } }, '시간');

check('v3.10.6 QA B-plan 20 fixes: parser CSV/thousands, snapshots, RBD DOM validation, Warranty wm/conf stale, dark charts, AQL unified copy, ALT expectedCols, KaTeX sentinel, 99.5% CI, print fallback, v34/v404',
  qCsvPlus.rows.length === 3 && qCsvPlus.rows[0][0] === 100 && qCsvPlus.rows[2][0] === 300 && qCsvPlus.rows[2][1] === 'C' &&
  qCsvFour.rows.length === 4 && qCsvFour.rows[3][0] === 800 && qCsvFour.rows[3][1] === 'C' &&
  qCsvMultiLine.rows.length === 6 && qCsvMultiLine.nFailures === 5 && qCsvMultiLine.nCensored === 1 &&
  qCsvDec1.rows.length === 2 && qCsvDec1.rows[0][0] === 10.5 && qCsvDec1.rows[1][0] === 200 &&
  qCsvDec2.rows.length === 2 && qCsvDec2.rows[0][0] === 120.5 && qCsvDec2.rows[1][0] === 240.5 && qCsvDec2.rows[1][1] === 'C' &&
  qThouMulti.rows.length === 2 && qThouMulti.rows[0][0] === 1200 && qThouMulti.rows[1][0] === 2400 && qThouMulti.rows[1][1] === 'C' &&
  qThouSuf.rows.length === 2 && qThouSuf.rows[0][0] === 1200 && qThouSuf.rows[0][1] === 'C' && qThouSuf.rows[1][0] === 2400 && qThouSuf.rows[1][1] === 'F' &&
  tIvCsv.headers === null && tIvCsv.rawRows.length === 2 && tIvCsv.rawRows[0].length === 3 && tIvCsv.rawRows[0][0] === '100' &&
  tNevCsv.headers === null && tNevCsv.rawRows.length === 2 && tNevCsv.rawRows[0].length === 3 && tNevCsv.rawRows[0][0] === '10000' &&
  warKeepPane.fcPane === 'monthly' && warBadPane.fcPane === 'trend' &&
  degNull6.threshold !== null && degNull6.threshold !== '' && degNull6.adtThreshold !== '' && degNull6.destThreshold !== null && degNull6.destPane === 'charts' &&
  sysNull6.presetKey === 'ev_inverter' && sysNull6.growthPreset === 'dvt_growth' && sysNull6.rbdPane === 'curves' && sysNull6.growthPane === 'duane' &&
  sysNull6.stages[0].id === '1' && sysNull6.stages[0].n === 20 && sysNull6.stages[0].k === 5 && sysNull6.stages[0].mu === 11 &&
  Array.isArray(accBad6.missionProfile) && accBad6.missionProfile.length > 0 && accBad6.altRowsByMode && typeof accBad6.altRowsByMode === 'object' && accBad6.altConf === 95 && accBad6.model === 'arrhenius' &&
  planBad6.aql.lot >= 2 && planBad6.aql.standard === 'iso1999' && Array.isArray(planBad6.aql.defects) && planBad6.aql.defects.length === 3 && planBad6.aql.defects[0] !== null && planBad6.aql.defects[1].aql > 0 &&
  expLtfr995.headline.includes('99.5%') && !expLtfr995.headline.includes('100%') &&
  expAcc995.headline.includes('99.5%') && !expAcc995.headline.includes('100%') &&
  expAlt995.headline.includes('99.5%') && !expAlt995.headline.includes('100%') &&
  sysViewSrc.includes('const numFieldLabels =') &&
  warViewSrc.includes("body.querySelector('#war-wm').addEventListener('change'") &&
  anaViewSrc.includes('const prevFitted = localState.lastFittedRows;') &&
  anaViewSrc.includes('Charts.getAccentColor()') &&
  chartsSrc.includes('function normalizeColorForTheme(') &&
  chartsSrc.includes("'#38bdf8'") &&
  chartsSrc.includes('borderColor: p.red,') &&
  planViewSrc.includes('isUnifiedMulti && p.unifiedPlan') &&
  !planViewSrc.includes("const x2 = readOptNum('#ab-n2');") &&
  /body\.__reaClearStale\?\.\(\);\r?\n\s*return;/.test(planViewSrc) &&
  accViewSrc.includes('const expectedCols = localState.altStresses.length + 4;') &&
  accViewSrc.includes('dRes.requiredSampleSize > 0') &&
  cssSrc.includes('--bg-glass: #ffffff !important;') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml),
  JSON.stringify({ qCsvPlus, qCsvDec1, tIvCsv, warKeepPane: warKeepPane.fcPane, sysNull6: sysNull6.stages[0], expLtfr995: expLtfr995.headline })
);

// v3.11.0 일반·가속 열화(ADT) Bp 수명 입력 · 경로/분포 자동 비교 · 3단계 수식 보강 회귀 잠금
import {
  analyzeGeneral as analyzeGenV311,
  analyzeADT as analyzeAdtV311,
  compareADTPathModels as cmpAdtPathV311,
} from '../js/engines/degradation.js';
import {
  explainDegradation as explainDegV311,
  explainADT as explainAdtV311,
} from '../js/insights/explainer.js';

const genDataV311 = [
  { id: 'U1', time: 0, value: 10 }, { id: 'U1', time: 100, value: 18 }, { id: 'U1', time: 200, value: 26 },
  { id: 'U2', time: 0, value: 10 }, { id: 'U2', time: 100, value: 19 }, { id: 'U2', time: 200, value: 28 },
  { id: 'U3', time: 0, value: 10 }, { id: 'U3', time: 100, value: 17 }, { id: 'U3', time: 200, value: 24 },
  { id: 'U4', time: 0, value: 10 }, { id: 'U4', time: 100, value: 20 }, { id: 'U4', time: 200, value: 30 },
];
const genRes311 = analyzeGenV311(genDataV311, { threshold: 50, direction: 'increasing', lifetimeDistModel: 'auto', bxPercent: 5, confidence: 0.95 });
const expGen311 = explainDegV311(genRes311, '시간');

const adtLinData311 = [
  { id: 'L1', stress: 85, time: 0, value: 10 }, { id: 'L1', stress: 85, time: 100, value: 11.6 }, { id: 'L1', stress: 85, time: 200, value: 13.2 }, { id: 'L1', stress: 85, time: 300, value: 14.8 },
  { id: 'L2', stress: 85, time: 0, value: 10 }, { id: 'L2', stress: 85, time: 100, value: 11.8 }, { id: 'L2', stress: 85, time: 200, value: 13.6 }, { id: 'L2', stress: 85, time: 300, value: 15.4 },
  { id: 'M1', stress: 105, time: 0, value: 10 }, { id: 'M1', stress: 105, time: 100, value: 14.8 }, { id: 'M1', stress: 105, time: 200, value: 19.6 }, { id: 'M1', stress: 105, time: 300, value: 24.4 },
  { id: 'M2', stress: 105, time: 0, value: 10 }, { id: 'M2', stress: 105, time: 100, value: 15.2 }, { id: 'M2', stress: 105, time: 200, value: 20.4 }, { id: 'M2', stress: 105, time: 300, value: 25.6 },
  { id: 'H1', stress: 125, time: 0, value: 10 }, { id: 'H1', stress: 125, time: 100, value: 22.0 }, { id: 'H1', stress: 125, time: 200, value: 34.0 }, { id: 'H1', stress: 125, time: 300, value: 46.0 },
  { id: 'H2', stress: 125, time: 0, value: 10 }, { id: 'H2', stress: 125, time: 100, value: 23.0 }, { id: 'H2', stress: 125, time: 200, value: 36.0 }, { id: 'H2', stress: 125, time: 300, value: 49.0 },
];
const adtCmpLin311 = cmpAdtPathV311(adtLinData311, { threshold: 50, direction: 'increasing', useTemp: 50, lifetimeDist: 'auto', confidence: 0.95, bxPercent: 5 });
const adtRes311 = analyzeAdtV311(adtLinData311, { threshold: 50, direction: 'increasing', useTemp: 50, pathModel: 'auto', lifetimeDist: 'auto', confidence: 0.95, bxPercent: 5, bootstrapSims: 100 });
const expAdt311 = explainAdtV311(adtRes311, '시간');

// 확산(√t) 데이터에서도 auto가 sqrt를 정확히 선정하는지 검증
const adtSqrtData311 = adtLinData311.map(d => {
  const rate = d.stress === 85 ? (d.id.endsWith('1') ? 0.45 : 0.50) : d.stress === 105 ? (d.id.endsWith('1') ? 0.78 : 0.84) : (d.id.endsWith('1') ? 1.32 : 1.40);
  return { ...d, value: 10 + rate * Math.sqrt(d.time) };
});
const adtCmpSqrt311 = cmpAdtPathV311(adtSqrtData311, { threshold: 50, direction: 'increasing', useTemp: 50, lifetimeDist: 'weibull', confidence: 0.95, bxPercent: 5 });

restoreDegV3105({ bxPercent: 5, adtBxPercent: 3, adtPath: 'auto', dist: 'auto', adtDist: 'auto', generalPane: 'formula', adtPane: 'diag' });
const degSnap311 = getDegV3105();
restoreDegV3105({ bxPercent: 0, adtBxPercent: 120, adtPath: 'invalid', dist: 'invalid', adtDist: 'invalid', generalPane: 'invalid', adtPane: 'invalid' });
const degSnapBad311 = getDegV3105();

check('v3.11.0 General & ADT Bp input, auto path/dist comparison, bootstrap Bx CI, 3-step formula, UI wiring & v405',
  genRes311.targetBx && genRes311.targetBx.percent === 5 && Number.isFinite(genRes311.targetBx.estimate) &&
  typeof genRes311.selectedDist === 'string' &&
  genRes311.targetBx.estimate < genRes311.lifetimeDist.bxLife.B10.estimate &&
  expGen311.headline.includes('B5') &&
  adtCmpLin311.models.length === 3 && adtCmpLin311.bestPathModel === 'linear' &&
  adtCmpSqrt311.bestPathModel === 'sqrt' &&
  adtRes311.pathModel === 'linear' && adtRes311.requestedPathModel === 'auto' &&
  adtRes311.targetBx && adtRes311.targetBx.percent === 5 &&
  adtRes311.targetBx.estimate < adtRes311.distributionFit.bxLife.B10.estimate &&
  adtRes311.distributionFit.bxLife.B10.estimate < adtRes311.distributionFit.bxLife.B50.estimate &&
  adtRes311.bootstrapBxCI && Number.isFinite(adtRes311.bootstrapBxCI[0]) && Number.isFinite(adtRes311.bootstrapBxCI[1]) &&
  adtRes311.bootstrapBxCI[0] < adtRes311.targetBx.estimate && adtRes311.targetBx.estimate < adtRes311.bootstrapBxCI[1] &&
  expAdt311.headline.includes('B5') &&
  degSnap311.bxPercent === 5 && degSnap311.adtBxPercent === 3 && degSnap311.adtPath === 'auto' &&
  degSnap311.dist === 'auto' && degSnap311.adtDist === 'auto' && degSnap311.generalPane === 'formula' && degSnap311.adtPane === 'diag' &&
  degSnapBad311.bxPercent === 10 && degSnapBad311.adtBxPercent === 10 && degSnapBad311.adtPath === 'auto' &&
  degSnapBad311.dist === 'auto' && degSnapBad311.adtDist === 'auto' && degSnapBad311.generalPane === 'paths' && degSnapBad311.adtPane === 'charts' &&
  degSrc.includes('renderBxSelectorBar(') &&
  degSrc.includes("renderBxSelectorBar('deg-res'") &&
  degSrc.includes("renderBxSelectorBar('adt-res'") &&
  degSrc.includes('js-adt-pick-path') &&
  degSrc.includes('js-deg-pick-dist') &&
  degSrc.includes('id="deg-pseudo-prob"') &&
  degSrc.includes('id="adt-dist-diag"') &&
  degSrc.includes('formatGeneralInverseLatex(') &&
  degSrc.includes('formatLifeDistLatex(') &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml),
  JSON.stringify({
    genTarget: genRes311.targetBx?.estimate,
    genDist: genRes311.selectedDist,
    linBest: adtCmpLin311.bestPathModel,
    sqrtBest: adtCmpSqrt311.bestPathModel,
    adtB5: adtRes311.targetBx?.estimate,
    adtBootB5: adtRes311.bootstrapBxCI,
  })
);

// v3.11.1 UI 문구 순화 회귀 잠금 — (KaTeX) 제거, 내부 코드 키 한글화, 개발자 용어 순화, v406 정합
const allViewSrcs = [accViewSrc, anaViewSrc, degSrc, guideSrc, planViewSrc, sysViewSrc, warViewSrc, indexHtml];
check('v3.11.1 UI copy cleanup: zero (KaTeX) labels, Korean internal keys, plain settings/warranty/AB labels, v406',
  allViewSrcs.every(s => !s.includes('(KaTeX)')) &&
  indexHtml.includes('작업 저장') &&
  indexHtml.includes('보고서 기본정보 설정') &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml) &&
  !planViewSrc.includes('자동 폴백') &&
  !warViewSrc.includes("labelWithHelp('Random Seed") &&
  !accViewSrc.includes('그리드가 준비되지') &&
  !warViewSrc.includes('그리드가 준비되지') &&
  degSrc.includes('const DEG_PATH_LABELS =') &&
  !degSrc.includes('AF_time') &&
  sysViewSrc.includes('ARINC 비례') &&
  !compSrc.includes('보고서 복사 메타 헤더 설정')
);

// v3.11.2 모바일 사용 편의성 QA B안 20건 일괄 개선 회귀 잠금
check('v3.11.2 mobile UX B-plan 20 fixes: Bp conf-inline-bar, 40px touch specificity, topbar 480px, adt-model-row, negative temps, warranty mobile scroll/cols, ALT/analysis/RG toolbar, charts legend, iOS landscape 16px, modal overscroll, safe-area, v35/v407',
  degSrc.includes('function renderBxSelectorBar(') &&
  !degSrc.includes('class="conf-chip') &&
  degSrc.includes('class="adt-model-row"') &&
  degSrc.includes('data-allow-negative="1" class="js-adt-sp-use"') &&
  degSrc.includes('data-allow-negative="1" class="js-dest-suse"') &&
  degSrc.includes('\\\\begin{aligned} T &\\\\sim \\\\text{Weibull}') &&
  cssSrc.includes('.btn-group-inline .btn,') &&
  cssSrc.includes('.adt-model-row {') &&
  cssSrc.includes('.guide-ab-grid {') &&
  cssSrc.includes('overscroll-behavior: contain;') &&
  cssSrc.includes('safe-area-inset-bottom') &&
  cssSrc.includes('.rbd-block-list {\n    max-height: none;') &&
  cssSrc.includes('select {\n  max-width: 100%;') &&
  cssSrc.includes('@media (max-width: 768px), (pointer: coarse) {\n  /* iOS Safari') &&
  warViewSrc.includes('scrollToResultOnMobile(') &&
  warViewSrc.includes('fixedColumnsStart: isMobileW ? 0 : 1') &&
  warViewSrc.includes('syncTableScrollHints(body);') &&
  warViewSrc.includes('gap:0.5rem;flex-wrap:wrap') &&
  accViewSrc.includes('id="alt-clear-sheet"') &&
  accViewSrc.includes('id="alt-paste-top"') &&
  anaViewSrc.includes('id="ana-paste-top"') &&
  sysViewSrc.includes('id="rg-paste-top"') &&
  compSrc.includes("'acc-ey-b'") &&
  compSrc.includes("pop.style.bottom = 'calc(100% + 5px)';") &&
  mainSrc.includes('scrollIntoView({ inline:') &&
  chartsSrc.includes('boxWidth: 12, boxHeight: 8, padding: 6') &&
  guideSrc.includes('class="guide-ab-grid"') &&
  guideSrc.includes('style="width:104px"') &&
  /css\/main\.css\?v=\d+/.test(indexHtml) &&
  /js\/ui\/main\.js\?v=\d+/.test(indexHtml)
);

// v3.11.3 가속 퀵 계산기 단위 환산·기준 고정 해제·정수 포맷·시맨틱 색상·터치 타깃 마감 회귀 잠금
check('v3.11.3 guide acc quick calc: unit-aware AF translation, globalUnit pin invalidation, integer sample delta, semantic delta colors, explicit quick-life 40px, v36/v408',
  guideSrc.includes('function formatAccAFTranslation(af, effUnit)') &&
  guideSrc.includes('formatAccAFTranslation(af, effUnit)') &&
  !guideSrc.includes('formatAFTranslation(af, isCycle)') &&
  guideSrc.includes('pin.globalUnit === globalUnit') &&
  guideSrc.includes('globalUnit: unit,') &&
  guideSrc.includes("const isIntUnit = curUnit === '대' || pin.unit === '대' || pin.goal === 'sample_size';") &&
  guideSrc.includes('function getPinDeltaTone(pin, curVal)') &&
  guideSrc.includes("pinDeltaEl.classList.remove('is-better', 'is-worse');") &&
  cssSrc.includes('.guide-pin-delta.is-better {') &&
  cssSrc.includes('.guide-pin-delta.is-worse {') &&
  cssSrc.includes('#guide-quick-life-input,') &&
  indexHtml.includes('css/main.css?v=36') &&
  indexHtml.includes('js/ui/main.js?v=408')
);

console.log('\n==========================================');
console.log(`TOTAL: ${passed} PASSED, ${failed} FAILED`);
console.log('==========================================');
process.exit(failed === 0 ? 0 : 1);
