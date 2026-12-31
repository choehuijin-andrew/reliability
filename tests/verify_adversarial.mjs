/**
 * verify_adversarial.mjs — 전자·제조업계 실무 시나리오 적대적 회귀 테스트 스위트
 * 실행: node tests/verify_adversarial.mjs
 *
 * 전 6개 모듈의 경계 조건, 극단 입력, 지저분한 엑셀/CSV 붙여넣기,
 * 탐색 한도 초과(-1), 다중 그룹/모드, 정적 UI 가드레일을 영구 검증합니다.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import {
  calculateSuccessRun,
  calculateBinomialSampleSize,
  calculateLTPD,
  findLTPDForNC,
  calculateWeibullBxSampleSize,
  calculateLTFR,
  compareTwoProportions,
  compareTwoPoissonRates,
  AQLStandards,
} from '../js/engines/sample-planning.js';
import {
  computeAF,
  designTest,
  generateAFvsStress,
  REFERENCE_DATA,
  verifyReference,
  calcAcceleratedFIT,
  calcMissionProfileAF,
} from '../js/engines/acceleration.js';
import { fitALT, compareALTDistributions } from '../js/engines/alt-analysis.js';
import {
  analyze,
  compareGroups,
  analyzeCompetingRisks,
  evaluateCompetingSystem,
  evaluateCompetingSystemAt,
  solveCompetingSystemBx,
  computeCompetingConditional,
  customCalculate,
  analyzeWeibayes,
  computeConditionalReliability,
  optimizeBurnIn,
} from '../js/engines/life-analysis.js';
import {
  preprocessNevada,
  fitDistributions,
  evalCDF,
  forecastWithCI,
  analyzeSeasonality,
  generateBatchHeatmap,
} from '../js/engines/warranty.js';
import {
  analyzeGeneral,
  analyzeADT,
  analyzeDestructiveDegradation,
} from '../js/engines/degradation.js';
import {
  analyzeSystemRBD,
  evalStageReliability,
  invertStageReliability,
} from '../js/engines/system-rbd.js';
import {
  analyzeReliabilityGrowth,
  analyzeGroupedReliabilityGrowth,
} from '../js/engines/reliability-growth.js';
import {
  parseRawTabularLines,
  parseTabularText,
  parseDateValue,
  normalizeEventCode,
  parseNumericCell,
  normalizeNevadaPasteRows,
  buildNevadaFromDates,
  convertDateRowsToLife,
} from '../js/core/parser.js';
import {
  explainSamplePlan,
  explainAccelerationDesign,
  explainLifeAnalysis,
  explainGroupComparison,
  explainCompetingRisks,
  explainBurnIn,
  explainWarranty,
  explainALT,
  explainDegradation,
  explainADT,
} from '../js/insights/explainer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
const failures = [];

function check(name, cond, detail = '') {
  if (cond) {
    passed++;
  } else {
    failed++;
    failures.push({ name, detail });
    console.error(`  [FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function checkThrows(name, fn) {
  try {
    fn();
    failed++;
    failures.push({ name, detail: '예외가 발생해야 하나 정상 반환됨' });
    console.error(`  [FAIL] ${name} — 예외 미발생`);
  } catch {
    passed++;
  }
}

function readRel(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function isCleanText(obj) {
  const s = JSON.stringify(obj || '');
  return !/\bNaN\b|\bInfinity\b|\bundefined\b|null개|null시간|null%/.test(s);
}

// ══════════════════════════════════════════════════════════════
// 1. 시료수 계획 (Sample Planning)
// ══════════════════════════════════════════════════════════════
console.log('1. 시료수 계획 적대적 테스트...');

{
  const nOver = calculateBinomialSampleSize(0.99, 0.99999, 2);
  check('SP01: Binomial 한도 초과 시 -1 반환', nOver === -1, `n=${nOver}`);
  const ex = explainSamplePlan('success_run', { confidence: 99, reliability: 99.999, allowedFailures: 2 }, { n: nOver });
  check('SP02: SuccessRun 한도 초과 해설에 -1 미포함', !ex.headline.includes('-1') && ex.headline.includes('초과'), ex.headline);
  check('SP03: SuccessRun 한도 초과 danger 리스크', ex.risks.some(r => r.level === 'danger'));
}

{
  const r = calculateLTPD(0.001, 1, 2);
  check('SP04: LTPD 한도 초과 시 n=-1 및 nPoisson 양수', r.n === -1 && r.nPoisson > 100000, JSON.stringify(r));
  const ex = explainSamplePlan('ltpd', { ltpdPercent: 0.001, betaPercent: 1, allowedFailures: 2 }, r);
  check('SP05: LTPD 한도 초과 해설에 -1 미포함', !ex.headline.includes('-1') && ex.headline.includes('초과'), ex.headline);
  check('SP06: LTPD 한도 초과 danger 리스크', ex.risks.some(r => r.level === 'danger'));
}

{
  const inputs = { beta: 3, targetBxLife: 100000, bxPercent: 1, testTime: 500, confidence: 0.95, allowedFailures: 2, testType: 'type1_binomial' };
  const r = calculateWeibullBxSampleSize(inputs);
  check('SP07: Weibull Bx 한도 초과 시 n=-1', r.n === -1, `n=${r.n}`);
  const ex = explainSamplePlan('weibull_bx', inputs, r);
  check('SP08: Weibull Bx 한도 초과 해설에 -1 미포함', !ex.headline.includes('-1') && ex.headline.includes('초과'), ex.headline);
  check('SP09: Weibull Bx 한도 초과 danger 리스크', ex.risks.some(r => r.level === 'danger'));
}

{
  const ltpdRes = calculateLTPD(5, 10, 1);
  const back = findLTPDForNC(ltpdRes.n, 1, 0.10);
  check('SP10: LTPD ↔ findLTPDForNC 왕복 역산', Number.isFinite(back) && back <= 5.0 && back > 4.5, `n=${ltpdRes.n}, back=${back}`);
}

{
  const u1 = calculateLTFR({ targetFR: 1.0, frUnit: 'pct1kh', testTime: 1000, confidence: 0.9, allowedFailures: 0 });
  const u2 = calculateLTFR({ targetFR: 0.001, frUnit: 'pct1h', testTime: 1000, confidence: 0.9, allowedFailures: 0 });
  const u3 = calculateLTFR({ targetFR: 10000, frUnit: 'FIT', testTime: 1000, confidence: 0.9, allowedFailures: 0 });
  const u4 = calculateLTFR({ targetFR: 1e-5, frUnit: 'perHour', testTime: 1000, confidence: 0.9, allowedFailures: 0 });
  check('SP11: LTFR 4개 단위 동일 시료수', u1.n === u2.n && u2.n === u3.n && u3.n === u4.n, JSON.stringify([u1.n, u2.n, u3.n, u4.n]));
}

{
  const multi = AQLStandards.getMultiDefectPlan(50, 'II', [
    { name: 'Critical', aql: 0.01 },
    { name: 'Major', aql: 0.65 },
    { name: 'Minor', aql: 2.5 },
  ], 'Normal');
  check('SP12: 다중 결점 AQL 최대 시료수·전수검사 판정', multi.plans.length === 3 && multi.maxSampleSize === 50 && multi.fullInspectionRequired === true, JSON.stringify(multi));

  const redIsoK = AQLStandards.getSamplingPlan('K', 2.5, 'Reduced', 1500);
  const redIsoG = AQLStandards.getSamplingPlan('G', 1.5, 'Reduced', 200);
  check('SP13a: ISO 2859-1:1999 Reduced 기본값(공백 폐지)',
    redIsoK.n === 50 && redIsoK.ac === 4 && redIsoK.re === 5 && redIsoK.hasGap === false &&
    redIsoG.usedCode === 'H' && redIsoG.n === 20 && redIsoG.ac === 1 && redIsoG.re === 2 && redIsoG.hasGap === false,
    JSON.stringify({ redIsoK, redIsoG })
  );

  const redZ14G = AQLStandards.getSamplingPlan('G', 1.5, 'Reduced', 200, 'z14');
  const redZ14K = AQLStandards.getSamplingPlan('K', 2.5, 'Reduced', 1500, 'z14');
  check('SP13b: ANSI/ASQ Z1.4 Reduced 공백 규칙(hasGap)',
    redZ14G.n === 13 && redZ14G.ac === 0 && redZ14G.re === 2 && redZ14G.hasGap === true && Boolean(redZ14G.gapNote) &&
    redZ14K.n === 50 && redZ14K.ac === 3 && redZ14K.re === 6 && redZ14K.hasGap === true,
    JSON.stringify({ redZ14G, redZ14K })
  );

  const tightK025 = AQLStandards.getSamplingPlan('K', 0.25, 'Tightened', 1500);
  check('SP13c: Tightened K AQL=0.25 (↓ -> M, n=315, 1/2)',
    tightK025.usedCode === 'M' && tightK025.n === 315 && tightK025.ac === 1 && tightK025.re === 2,
    JSON.stringify(tightK025)
  );
  check('SP14: SuccessRun 기본값 정합성 (90/90 c=0 → 22)', calculateSuccessRun(0.9, 0.9) === 22);
}

// ══════════════════════════════════════════════════════════════
// 2. 가속 시험 설계 (Acceleration Design)
// ══════════════════════════════════════════════════════════════
console.log('2. 가속 시험 설계 적대적 테스트...');

{
  let allRefOk = true;
  const bad = [];
  for (const [model, ref] of Object.entries(REFERENCE_DATA)) {
    const af = computeAF(model, ref.inputs);
    const v = verifyReference(model, ref.inputs, af);
    if (!v.verified) {
      allRefOk = false;
      bad.push(`${model}:${af.toFixed(4)}!=${ref.targetVal}`);
    }
  }
  check('ACC01: 7개 가속 모델 문헌 기준값 일치', allRefOk, bad.join(', '));
}

checkThrows('ACC02: Arrhenius 역전 온도 방어', () => computeAF('arrhenius', { ea: 0.7, tUse: 85, tStress: 55 }));
checkThrows('ACC03: IPL 역전 전압 방어', () => computeAF('inverse_power', { n: 3, vUse: 10, vStress: 5 }));
checkThrows('ACC04: Coffin-Manson 역전 ΔT 방어', () => computeAF('coffin_manson', { m: 1.9, dtUse: 80, dtStress: 40 }));

{
  const af = computeAF('arrhenius', { ea: 0.3, tUse: 25, tStress: 40 });
  const dOver = designTest({ af, beta: 2.5, targetLife: 100000, bxPercent: 1, confidence: 0.95, testTime: 500, allowedFailures: 1, goal: 'sample_size' });
  check('ACC05: sample_size 한도 초과 시 -1 반환', dOver.requiredSampleSize === -1);
  const ex = explainAccelerationDesign('arrhenius', { targetLife: 100000, bxPercent: 1, beta: 2.5, confidence: 0.95 }, af, dOver, null, '시간');
  check('ACC06: 가속 설계 한도 초과 해설에 -1 미포함', !ex.headline.includes('-1') && ex.headline.includes('초과'), ex.headline);
  check('ACC07: 가속 설계 한도 초과 danger 리스크', ex.risks.some(r => r.level === 'danger'));
}

{
  const af = 2.0;
  const dC1 = designTest({ af, beta: 2.0, targetLife: 10000, bxPercent: 10, confidence: 0.90, testTime: 1000, allowedFailures: 1, goal: 'sample_size' });
  const exC1 = explainAccelerationDesign('arrhenius', { targetLife: 10000, bxPercent: 10, beta: 2.0, confidence: 0.90 }, af, dC1, null, '시간');
  check('ACC08: c=1 해설에 c=0 문구 오표기 없음', !exC1.implications.join(' ').includes('고장 0건을 가정할 때(c=0)'), exC1.implications.join(' | '));

  const dLarge = { goal: 'sample_size', af: 1.5, requiredSampleSize: 12345, etaUse: 50000, testTime: 500, allowedFailures: 0 };
  const exLarge = explainAccelerationDesign('arrhenius', { targetLife: 10000, bxPercent: 10, beta: 2.0, confidence: 0.90 }, 1.5, dLarge, null, '시간');
  check('ACC09: 대량 시료수 천단위 콤마 적용', exLarge.headline.includes('12,345개'), exLarge.headline);
}

{
  const mp1 = calcMissionProfileAF(0.7, [{ label: '동작', tempC: 85, sharePct: 30 }, { label: '대기', tempC: 25, sharePct: 70 }], 125);
  const mp2 = calcMissionProfileAF(0.7, [{ label: '동작', tempC: 85, sharePct: 0.3 }, { label: '대기', tempC: 25, sharePct: 0.7 }], 125);
  check('ACC10: 미션 프로파일 가중치 자동 정규화', Math.abs(mp1.afEffective - mp2.afEffective) < 1e-9 && mp1.afEffective > 1, `${mp1.afEffective} vs ${mp2.afEffective}`);
  const fit = calcAcceleratedFIT({ af: 50, n: 20, testTime: 1000, failures: 0, confidence: 0.9, missionHours: 1000 });
  check('ACC11: JESD85 FIT/PPM 양수 정합성', fit.equivDeviceHours === 1e6 && fit.fitUpper > 0 && fit.ppmAtMission > 0);
}

// ══════════════════════════════════════════════════════════════
// 3. 가속 데이터 분석 (ALT MLE)
// ══════════════════════════════════════════════════════════════
console.log('3. ALT MLE 적대적 테스트...');

{
  const altArr = fitALT(
    [
      { stressValues: [85], failures: [1200, 1450, 1620, 1800], censored: [2000] },
      { stressValues: [105], failures: [410, 480, 520, 610], censored: [] },
      { stressValues: [125], failures: [140, 175, 195, 220], censored: [] },
    ],
    [{ name: '온도', type: 'reciprocal_k', useVal: 55 }],
    { distribution: 'weibull', confidence: 0.95 }
  );
  check('ALT01: Arrhenius Weibull 동시 MLE 수렴 및 B10 양수', altArr.beta > 0 && altArr.useCondition.bxLife.B10.estimate > 0);

  const altInt = fitALT(
    [
      { stressValues: [85, 5], intervals: [{ start: 0, end: 500, count: 1 }, { start: 500, end: 1200, count: 2 }], censored: [1500, 1500] },
      { stressValues: [105, 5], intervals: [{ start: 200, end: 600, count: 3 }], censored: [800] },
      { stressValues: [105, 10], intervals: [{ start: 50, end: 220, count: 4 }], censored: [] },
      { stressValues: [125, 10], intervals: [{ start: 20, end: 120, count: 4 }], censored: [] },
    ],
    [
      { name: '온도', type: 'reciprocal_k', useVal: 40 },
      { name: '전압', type: 'log', useVal: 3.3 },
    ],
    { distribution: 'lognormal', confidence: 0.9 }
  );
  check('ALT02: 복합 GLL(Arrhenius×IPL) 4종 중단 수렴', altInt.shape > 0 && altInt.useCondition.bxLife.B10.estimate > 0);

  const alt3 = fitALT(
    [
      { stressValues: [125, 10, 85], failures: [120, 145, 180], censored: [] },
      { stressValues: [105, 10, 85], failures: [420, 490], censored: [] },
      { stressValues: [125, 7, 85], failures: [320, 390], censored: [] },
      { stressValues: [125, 10, 65], failures: [260, 310], censored: [] },
      { stressValues: [85, 7, 65], failures: [], censored: [950, 980] },
    ],
    [
      { name: '온도', type: 'reciprocal_k', useVal: 25 },
      { name: '전압', type: 'log', useVal: 5 },
      { name: '습도', type: 'log', useVal: 50 },
    ],
    { distribution: 'weibull', confidence: 0.95 }
  );
  check('ALT03: 3요인 GLL 정상 수렴 및 B10 양수', alt3.beta > 0 && alt3.useCondition.bxLife.B10.estimate > 0);

  checkThrows('ALT04: 단일 스트레스 수준 방어', () => fitALT(
    [
      { stressValues: [85], failures: [100, 200] },
      { stressValues: [85], failures: [150, 250] },
    ],
    [{ name: '온도', type: 'reciprocal_k', useVal: 25 }],
    { distribution: 'weibull' }
  ));

  checkThrows('ALT05: 스트레스 그룹 부족 방어 (2요인 2그룹)', () => fitALT(
    [
      { stressValues: [85, 5], failures: [100, 200] },
      { stressValues: [105, 10], failures: [50, 80] },
    ],
    [
      { name: '온도', type: 'reciprocal_k', useVal: 25 },
      { name: '전압', type: 'log', useVal: 3.3 },
    ],
    { distribution: 'weibull' }
  ));
}

// ══════════════════════════════════════════════════════════════
// 4. 수명 분석 (Life Analysis · A/B/C · Competing Risks)
// ══════════════════════════════════════════════════════════════
console.log('4. 수명 분석 적대적 테스트...');

{
  const r1f = analyze([{ time: 500, event: 'F', count: 1 }, { time: 1000, event: 'C', count: 20 }], { distribution: 'exponential', confidence: 0.9 });
  check('LA01: 1F+20C 지수분포 CI 산출', r1f.bxLife.B10 && Number.isFinite(r1f.bxLife.B10.lower) && Number.isFinite(r1f.bxLife.B10.upper));

  const r2f = analyze([{ time: 300, event: 'F', count: 1 }, { time: 700, event: 'F', count: 1 }, { time: 1500, event: 'C', count: 50 }], { distribution: 'weibull', confidence: 0.95 });
  check('LA02: 2F+50C Weibull CI 산출', r2f.bxLife.B10 && Number.isFinite(r2f.bxLife.B10.lower) && Number.isFinite(r2f.bxLife.B10.upper));

  const rTieNoCens = analyze([{ time: 1000, event: 'F', count: 5 }], { distribution: 'auto' });
  check('LA03a: 100% 동점 고장(중단 없음) 특이점 차단(exponential)', rTieNoCens.distribution === 'exponential' && rTieNoCens.dataSummary.hasZeroVarianceFailures === true, rTieNoCens.distribution);

  const rTie = analyze([{ time: 1000, event: 'F', count: 5 }, { time: 1500, event: 'C', count: 5 }], { distribution: 'auto' });
  check('LA03b: 100% 동점 고장(중단 포함) mixture 차단 및 경고', rTie.distribution !== 'weibull_mixture' && rTie.dataSummary.hasZeroVarianceFailures === true, rTie.distribution);

  const rInt = analyze([
    { type: 'left', start: 0, end: 100, count: 2 },
    { type: 'interval', start: 100, end: 300, count: 4 },
    { type: 'interval', start: 300, end: 600, count: 3 },
    { type: 'right', start: 600, end: Infinity, count: 5 },
  ], { distribution: 'weibull', confidence: 0.9 });
  const cB10 = customCalculate(rInt, [{ type: 'B-life', value: 10 }])[0];
  check('LA04: 구간+좌측 중단 customCalculate 일치', Math.abs(cB10.result - rInt.bxLife.B10.estimate) < 1e-2, `${cB10.result} vs ${rInt.bxLife.B10.estimate}`);
}

{
  const cr = analyzeCompetingRisks([
    { time: 100, event: 'F', mode: 'Solder' },
    { time: 180, event: 'F', mode: 'Solder' },
    { time: 260, event: 'F', mode: 'Solder' },
    { time: 150, event: 'F', mode: 'MLCC' },
    { time: 240, event: 'F', mode: 'MLCC' },
    { time: 310, event: 'F', mode: 'IC' }, // 1건만 존재
    { time: 500, event: 'C' },
    { time: 600, event: 'C' },
  ], { distribution: 'weibull', confidence: 0.95 });
  const icMode = cr.modes.find(m => m.mode === 'IC');
  const sysNoMLCC = evaluateCompetingSystem(cr.modes, ['Solder']);
  check('LA05: 경쟁 위험 1건 미만 모드 안전 처리', icMode && icMode.estimable === false);
  check('LA06: 경쟁 위험 What-if 제거 시 B10 증가', sysNoMLCC.b10 > cr.systemAll.b10, `${sysNoMLCC.b10} > ${cr.systemAll.b10}`);

  const grp3 = compareGroups({
    A: [{ time: 100, event: 'F' }, { time: 150, event: 'F' }, { time: 190, event: 'F' }, { time: 220, event: 'F' }, { time: 300, event: 'C' }],
    B: [{ time: 260, event: 'F' }, { time: 310, event: 'F' }, { time: 380, event: 'F' }, { time: 420, event: 'F' }, { time: 500, event: 'C' }],
    C: [{ time: 400, event: 'F' }, { time: 490, event: 'F' }, { time: 560, event: 'F' }, { time: 650, event: 'F' }, { time: 750, event: 'C' }],
  }, { distribution: 'weibull', confidence: 0.95 });
  check('LA07: 3그룹 비교 pairwise 3쌍 산출', grp3.pairwise.length === 3 && grp3.pairwise.every(p => p.lrt && p.lrt.pValue >= 0 && p.lrt.pValue <= 1 && p.b10Ratio > 0));
}

// ══════════════════════════════════════════════════════════════
// 5. Warranty (Nevada · 날짜 변환 · 예측)
// ══════════════════════════════════════════════════════════════
console.log('5. Warranty 적대적 테스트...');

{
  const bigSales = [100000, 120000, 110000, 130000, 125000];
  const bigMat = [
    [120, 180, 210, 240, 260],
    [140, 200, 230, 250],
    [130, 190, 220],
    [150, 210],
    [145],
  ];
  const prep = preprocessNevada(bigSales, bigMat, 24, { ageOffset: 1 });
  const fits = fitDistributions(prep, 0.95);
  const totalSales = bigSales.reduce((s, v) => s + v, 0);
  const fc0 = forecastWithCI(fits[0], totalSales, 0, 6, 50000, {
    warrantyMonths: 24,
    cohortsData: prep.cohortsData,
    nSims: 200,
    confidence: 0.95,
    seed: 42,
  });
  check('WAR01: 10만 대 이상 대량 로트 무손실 MLE 및 예측', fits.length >= 2 && Number.isFinite(fc0.totalFailures) && fc0.totalFailures > 0 && Number.isFinite(fc0.totalCost) && fc0.totalFailures_PI[1] >= fc0.totalFailures_PI[0], JSON.stringify({ f: fc0.totalFailures, pi: fc0.totalFailures_PI }));

  const p0 = preprocessNevada([1000], [[0, 0, 0]], 12, { ageOffset: 1 });
  checkThrows('WAR02: 0건 고장 Warranty 방어', () => fitDistributions(p0));

  const p2 = preprocessNevada([1000, 1000], [[1, 1, 0], [0, 0, 0]], 12, { ageOffset: 1 });
  checkThrows('WAR03: 2건 미만(익월제외) 고장 Warranty 방어', () => fitDistributions(p2));
}

{
  const nevText = '2024.01\t10,000\t\t8\t12\n2024.02\t12,000\t\t\t10\n2024.10\t15,000\t\t\t';
  const raw = parseRawTabularLines(nevText);
  const norm = normalizeNevadaPasteRows(raw.rawRows);
  check('WAR04: Nevada 최신 빈 출하월(2024.10) 유실 방지', norm.rows.length === 3 && norm.rows[2][0] === 15000, JSON.stringify(norm));
  check('WAR05: Nevada 시작연월(2024.01) 정확 감지 및 콤마 파싱', norm.detectedStartYearMonth === '2024-01' && norm.rows[0][0] === 10000, JSON.stringify(norm));

  const nevSingleDot = parseRawTabularLines('2024.10\t15,000\t\t\t');
  const normDot = normalizeNevadaPasteRows(nevSingleDot.rawRows);
  check('WAR06a: YYYY.MM(2024.10) 소수점 왜곡 없이 2024-10 유지', normDot.detectedStartYearMonth === '2024-10', JSON.stringify(normDot));

  const nevSparseFirst = parseRawTabularLines('10,000\t\t\t\t8\n12,000\t\t\t\t10');
  check('WAR06b: 빈 셀 많은 첫 행이 헤더로 오판되지 않음', nevSparseFirst.headers === null && nevSparseFirst.rawRows.length === 2, JSON.stringify(nevSparseFirst));
}

{
  const nv = buildNevadaFromDates(
    '2024-01\t10000\n2024-02\t12000',
    '2024-01-05\t2024-01-20\t3\n2024-01-10\t2024-02-15\t5\n2024-02-10\t2024-01-15\t9',
    'jmp_next_month'
  );
  check('WAR07: buildNevadaFromDates 당월 반품(sameMonthReturns=3) 집계 및 역전 스킵', nv.summary.sameMonthReturns === 3 && nv.summary.skippedReturns === 1 && nv.summary.totalReturns === 8, JSON.stringify(nv.summary));

  const conv = convertDateRowsToLife('2024.01.01\t2024.04.01\tF\n2024-02-01\t2024-01-15\tF\n2024-03-01\t2024-06-01\tC', '일');
  check('WAR08: convertDateRowsToLife 헤더 없는 첫 행 보존 및 역전 날짜 스킵', conv.rows.length === 2 && conv.skippedCount === 1 && conv.rows[0].time === 91, JSON.stringify(conv));
}

// ══════════════════════════════════════════════════════════════
// 6. 열화 / ADT (Degradation & ADT)
// ══════════════════════════════════════════════════════════════
console.log('6. 열화 / ADT 적대적 테스트...');

{
  const decUnits = [0, 1, 2, 3].flatMap(i =>
    [100, 200, 400, 600].map(t => ({ id: String(i), time: t, value: 100 - (0.04 + i * 0.005) * t }))
  );
  const resAuto = analyzeGeneral(decUnits, { threshold: 80, direction: 'decreasing', selectedModel: 'auto' });
  check('DEG01: 감소 열화 + 시료 ID 0 정상 추정', resAuto.units.some(u => u.id === '0') && resAuto.lifetimes.length === 4);

  const trueLloydUnits = ['U1', 'U2', 'U3', 'U4'].flatMap((id, i) =>
    [100, 200, 400, 800].map(t => ({ id, time: t, value: (60 + i) + (4000 + i * 200) / t }))
  );
  const resLloyd = analyzeGeneral(trueLloydUnits, { threshold: 75, direction: 'decreasing', selectedModel: 'lloyd' });
  check('DEG02: Lloyd-Lipow 감소형 정상 수명 추정', resLloyd.lifetimes.length === 4 && resLloyd.lifetimes.every(v => v > 200 && v < 500), JSON.stringify(resLloyd.lifetimes));

  const adtArr = analyzeADT(
    [
      { id: '0', stresses: [85], time: 0, value: 10 }, { id: '0', stresses: [85], time: 500, value: 15 }, { id: '0', stresses: [85], time: 1000, value: 20 },
      { id: '1', stresses: [85], time: 0, value: 10 }, { id: '1', stresses: [85], time: 500, value: 16 }, { id: '1', stresses: [85], time: 1000, value: 22 },
      { id: '2', stresses: [105], time: 0, value: 10 }, { id: '2', stresses: [105], time: 200, value: 18 }, { id: '2', stresses: [105], time: 400, value: 26 },
      { id: '3', stresses: [125], time: 0, value: 10 }, { id: '3', stresses: [125], time: 100, value: 20 }, { id: '3', stresses: [125], time: 200, value: 30 },
    ],
    { threshold: 50, direction: 'increasing', stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 55 }], pathModel: 'linear', lifetimeDist: 'weibull', confidence: 0.95, bootstrapSims: 100 }
  );
  check('DEG03: ADT Arrhenius 시료 ID 0 + Bootstrap CI', adtArr.stressParams[0].value > 0 && adtArr.distributionFit?.bxLife?.B10?.estimate > 0);

  checkThrows('DEG04: ADT 다중공선성 방어', () => analyzeADT(
    [
      { id: 'A1', stresses: [85, 5], time: 0, value: 10 }, { id: 'A1', stresses: [85, 5], time: 100, value: 12 }, { id: 'A1', stresses: [85, 5], time: 200, value: 14 },
      { id: 'A2', stresses: [105, 10], time: 0, value: 10 }, { id: 'A2', stresses: [105, 10], time: 100, value: 15 }, { id: 'A2', stresses: [105, 10], time: 200, value: 20 },
      { id: 'A3', stresses: [125, 15], time: 0, value: 10 }, { id: 'A3', stresses: [125, 15], time: 100, value: 20 }, { id: 'A3', stresses: [125, 15], time: 200, value: 30 },
      { id: 'A4', stresses: [145, 20], time: 0, value: 10 }, { id: 'A4', stresses: [145, 20], time: 100, value: 30 }, { id: 'A4', stresses: [145, 20], time: 200, value: 50 },
    ],
    {
      threshold: 80,
      direction: 'increasing',
      stressSpecs: [
        { name: '온도', type: 'linear', useVal: 25 },
        { name: '전압', type: 'linear', useVal: 2 },
      ],
    }
  ));
}

// ══════════════════════════════════════════════════════════════
// 7. 정적 UI/코드 무결성 가드레일
// ══════════════════════════════════════════════════════════════
console.log('7. 정적 UI 가드레일 검사...');

const accView = readRel('js/ui/views/acceleration-view.js');
const degView = readRel('js/ui/views/degradation-view.js');
const warView = readRel('js/ui/views/warranty-view.js');
const anaView = readRel('js/ui/views/analysis-view.js');
const compJs = readRel('js/ui/components.js');

check('UI01: acceleration-view 업로드에 Number(r[ 직접 검사 부재', !/!Number\.isNaN\(Number\(r\[/.test(accView));
check('UI02: degradation-view 업로드에 Number(r[ 직접 검사 부재', !/!Number\.isNaN\(Number\(r\[/.test(degView));
check('UI03: degradation-view 시료 ID !r[0] 탈락 패턴 부재', !/if\s*\(\s*!r\s*\|\|\s*!r\[0\]/.test(degView));
check('UI04: components tableToMatrix에서 .tooltip-popup 제거', compJs.includes('.tooltip-popup') && compJs.includes('cloneNode(true)'));
check('UI05: warranty-view 붙여넣기 parseRawTabularLines 사용', warView.includes('parseRawTabularLines(text)'));
check('UI06: warranty-view 당월 반품 안내 포함', warView.includes('sameMonthReturns'));
check('UI07: acceleration-view 한도 초과 KPI 및 FIT 탭 방어', accView.includes('dRes.requiredSampleSize > 0') && accView.includes('dRes.requiredSampleSize <= 0'));
check('UI08: analysis-view 3그룹 전체 쌍별 비교표 렌더링', anaView.includes('ab-pairwise.csv'));
check('UI09: parseNumericCell 콤마 숫자 정합성', parseNumericCell('1,234,567.89') === 1234567.89 && Number.isNaN(parseNumericCell('')));

// ══════════════════════════════════════════════════════════════
// 8. 2차 심층 수치 안정성 · 경계 · 연계 시나리오
// ══════════════════════════════════════════════════════════════
console.log('8. 2차 심층 수치·경계·연계 회귀 테스트...');

{
  const rMicro = analyze([1e-5, 2e-5, 2.5e-5, 4e-5, 6e-5].map(t => ({ time: t, event: 'F' })), { distribution: 'auto', confidence: 0.95, computeProfileLR: true });
  check('LA08: 1e-5h 극소 수명 정상 수렴 및 해설 Clean', Number.isFinite(rMicro.bxLife.B10?.estimate) && rMicro.bxLife.B10.estimate > 0 && isCleanText(explainLifeAnalysis(rMicro, '시간')));

  const rGiga = analyze([1e8, 1.5e8, 2.1e8, 2.8e8, 3.5e8, 5e8].map(t => ({ time: t, event: 'F' })), { distribution: 'weibull', confidence: 0.95, computeProfileLR: true });
  check('LA09: 1e8 기가사이클 정상 수렴·CI 및 해설 Clean', Number.isFinite(rGiga.bxLife.B10?.lower) && isCleanText(explainLifeAnalysis(rGiga, '사이클')));

  const rHighB = analyze([980, 995, 1005, 1012, 1020, 1030, 1040, 1050].map(t => ({ time: t, event: 'F' })), { distribution: 'weibull', confidence: 0.95, computeProfileLR: true });
  check('LA10: β≈20 고형상 정상 수렴 및 해설 Clean', rHighB.params.beta > 15 && isCleanText(explainLifeAnalysis(rHighB, '시간')));

  const rLowB = analyze([0.5, 5, 40, 200, 1200, 8000, 50000].map(t => ({ time: t, event: 'F' })), { distribution: 'weibull', confidence: 0.95, computeProfileLR: true });
  check('LA11: β≈0.3 저형상 정상 수렴 및 해설 Clean', rLowB.params.beta < 0.6 && isCleanText(explainLifeAnalysis(rLowB, '시간')));

  const rCS = analyze([
    { type: 'left', start: 0, end: 100, count: 3 },
    { type: 'left', start: 0, end: 200, count: 5 },
    { type: 'right', start: 100, end: Infinity, count: 7 },
    { type: 'right', start: 200, end: Infinity, count: 5 },
  ], { distribution: 'weibull', confidence: 0.95, computeProfileLR: true });
  const ccCS = customCalculate(rCS, [{ type: 'B-life', value: 10 }, { type: 'Probability', value: 150 }]);
  check('LA12: 순수 좌·우측 중단(Current Status Data) 수렴 및 customCalculate', Number.isFinite(rCS.bxLife.B10?.estimate) && Number.isFinite(ccCS[1].result) && isCleanText(explainLifeAnalysis(rCS, '시간')));

  const rMix = analyze([
    ...[10, 15, 22, 30, 45, 60].map(t => ({ time: t, event: 'F' })),
    ...[800, 950, 1100, 1200, 1350, 1500].map(t => ({ time: t, event: 'F' })),
  ], { distribution: 'weibull_mixture', confidence: 0.95, includeMixture: true });
  const ccMix = customCalculate(rMix, [{ type: 'B-life', value: 10 }, { type: 'Probability', value: 100 }, { type: 'Reliability', value: 100 }]);
  check('LA13: 5모수 Weibull Mixture 이봉분포 및 customCalculate', rMix.distribution === 'weibull_mixture' && Number.isFinite(ccMix[0].result) && Math.abs(ccMix[1].result + ccMix[2].result - 1) < 1e-6 && isCleanText(explainLifeAnalysis(rMix, '시간')));

  const gExp = compareGroups({
    A: [{ time: 100, event: 'F' }, { time: 200, event: 'F' }, { time: 300, event: 'C' }],
    B: [{ time: 400, event: 'F' }, { time: 600, event: 'F' }, { time: 800, event: 'C' }],
  }, { distribution: 'exponential', confidence: 0.95 });
  const gInt = compareGroups({
    A: [{ type: 'interval', start: 50, end: 150, count: 4 }, { type: 'right', start: 200, end: Infinity, count: 3 }],
    B: [{ type: 'interval', start: 300, end: 500, count: 4 }, { type: 'right', start: 600, end: Infinity, count: 3 }],
  }, { distribution: 'weibull', confidence: 0.95 });
  check('LA14: 지수·구간중단 A/B 비교 및 해설 Clean', gExp.lrt && gInt.lrt && isCleanText(explainGroupComparison(gExp, '시간')) && isCleanText(explainGroupComparison(gInt, '시간')));
}

{
  // 중간 0출하월 (공장 휴업월) empiricalCDF 정합성 + 전체 파이프라인 Clean
  const sales = [10000, 0, 12000, 11000];
  const mat = [
    [0, 10, 15, 20, 25],
    [0, 0, 0, 0, 0],
    [0, 0, 0, 12, 18],
    [0, 0, 0, 0, 14],
  ];
  const prep = preprocessNevada(sales, mat, 24, { ageMode: 'jmp_next_month' });
  const fits = fitDistributions(prep, 0.95);
  const fc = forecastWithCI(fits[0], prep.summary.totalCensored, [10000, 10000, 10000, 10000, 10000, 10000], 6, 50000, {
    warrantyMonths: 24, cohortsData: prep.cohorts, nSims: 200, seed: 1,
  });
  const sea = analyzeSeasonality(sales, mat, fits[0], { ageMode: 'jmp_next_month' });
  const hm = generateBatchHeatmap(sales, mat, { ageMode: 'jmp_next_month' });
  const emp1 = prep.empiricalCDF.find(e => e.age === 1);
  // cohort 0(10000, age=3 -> 10+15=25), cohort 2(12000, age=1 -> 12+18=30) => 55/22000 = 0.0025
  const empOk = emp1 && Math.abs(emp1.f - (55 / 22000)) < 1e-9;
  check('WAR09: 중간 0출하월 empiricalCDF cohortIndex 정합성 및 해설 Clean', empOk && Number.isFinite(fc.totalFailures) && isCleanText(explainWarranty(prep, fits[0], fc, sea, hm)), JSON.stringify(prep.empiricalCDF));

  checkThrows('WAR10: 반품 수량 > 출하량 오입력 차단', () => preprocessNevada([100, 200], [[0, 60, 70, 50], [0, 0, 10, 20]], 12, { ageMode: 'jmp_next_month' }));

  const s3 = [5000, 6000, 5500];
  const m3 = [[5, 12, 18, 22], [0, 6, 14, 20], [0, 0, 7, 15]];
  const p3 = preprocessNevada(s3, m3, null, { ageMode: 'same_month_age1' });
  const f3 = fitDistributions(p3, 0.95);
  const fc3 = forecastWithCI(f3[0], p3.summary.totalCensored, [5000, 5000, 5000, 5000, 5000, 5000], 6, 20000, { warrantyMonths: null, cohortsData: p3.cohorts, nSims: 200, seed: 7 });
  const sea3 = analyzeSeasonality(s3, m3, f3[0], { ageMode: 'same_month_age1' });
  const hm3 = generateBatchHeatmap(s3, m3, { ageMode: 'same_month_age1' });
  check('WAR11: 보증 제한 없음 + 단순 기준 파이프라인 Clean', Number.isFinite(fc3.totalFailures) && fc3.totalFailures > 0 && isCleanText(explainWarranty(p3, f3[0], fc3, sea3, hm3)));
}

{
  const negData = [
    { id: 'U1', time: 0, value: -1 }, { id: 'U1', time: 100, value: -4 }, { id: 'U1', time: 200, value: -7 },
    { id: 'U2', time: 0, value: -1.5 }, { id: 'U2', time: 100, value: -5 }, { id: 'U2', time: 200, value: -8.5 },
    { id: 'U3', time: 0, value: -1 }, { id: 'U3', time: 100, value: -3.5 }, { id: 'U3', time: 200, value: -6 },
    { id: 'U4', time: 0, value: -2 }, { id: 'U4', time: 100, value: -2 }, { id: 'U4', time: 200, value: -2 },
  ];
  const rNeg = analyzeGeneral(negData, { threshold: -10, direction: 'decreasing', selectedModel: 'auto' });
  check('DEG05: 음수 열화 + 평탄 시료 R² 유한 및 해설 Clean', rNeg.units.every(u => u.bestModel && Number.isFinite(u.bestModel.r2)) && isCleanText(explainDegradation(rNeg, '시간')));

  const twoPt = [
    { id: 'A', time: 0, value: 0 }, { id: 'A', time: 100, value: 10 },
    { id: 'B', time: 0, value: 0 }, { id: 'B', time: 100, value: 12 },
    { id: 'C', time: 0, value: 0 }, { id: 'C', time: 100, value: 9 },
  ];
  const r2pt = analyzeGeneral(twoPt, { threshold: 50, direction: 'increasing', selectedModel: 'auto' });
  check('DEG06: 시료당 2점 열화 데이터 정상 추정 및 해설 Clean', r2pt.lifetimes.length === 3 && isCleanText(explainDegradation(r2pt, '시간')));

  const ledData = [
    { id: 'L1', stresses: [85], time: 0, value: 100 }, { id: 'L1', stresses: [85], time: 1000, value: 95 }, { id: 'L1', stresses: [85], time: 2000, value: 90 },
    { id: 'L2', stresses: [85], time: 0, value: 100 }, { id: 'L2', stresses: [85], time: 1000, value: 94 }, { id: 'L2', stresses: [85], time: 2000, value: 88 },
    { id: 'L3', stresses: [105], time: 0, value: 100 }, { id: 'L3', stresses: [105], time: 500, value: 91 }, { id: 'L3', stresses: [105], time: 1000, value: 82 },
    { id: 'L4', stresses: [105], time: 0, value: 100 }, { id: 'L4', stresses: [105], time: 500, value: 90 }, { id: 'L4', stresses: [105], time: 1000, value: 80 },
    { id: 'L5', stresses: [125], time: 0, value: 100 }, { id: 'L5', stresses: [125], time: 200, value: 88 }, { id: 'L5', stresses: [125], time: 400, value: 76 },
  ];
  const rLedLin = analyzeADT(ledData, { threshold: 70, direction: 'decreasing', stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 55 }], pathModel: 'linear', lifetimeDist: 'weibull', confidence: 0.95, bootstrapSims: 100 });
  const rLedExp = analyzeADT(ledData, { threshold: 70, direction: 'decreasing', stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 55 }], pathModel: 'exponential', lifetimeDist: 'lognormal', confidence: 0.95, bootstrapSims: 50 });
  check('DEG07: LED 감소형 ADT(linear/exponential) + Bootstrap Clean', rLedLin.stressParams[0].value > 0 && rLedExp.stressParams[0].value > 0 && isCleanText(explainADT(rLedLin, '시간')) && isCleanText(explainADT(rLedExp, '시간')));

  const coldData = [
    { id: 'U1', stresses: [60], time: 0, value: 0 }, { id: 'U1', stresses: [60], time: 100, value: 2 }, { id: 'U1', stresses: [60], time: 200, value: 4 },
    { id: 'U2', stresses: [85], time: 0, value: 0 }, { id: 'U2', stresses: [85], time: 100, value: 6 }, { id: 'U2', stresses: [85], time: 200, value: 12 },
    { id: 'U3', stresses: [105], time: 0, value: 0 }, { id: 'U3', stresses: [105], time: 100, value: 15 }, { id: 'U3', stresses: [105], time: 200, value: 30 },
    { id: 'U4', stresses: [105], time: 0, value: 0 }, { id: 'U4', stresses: [105], time: 100, value: 16 }, { id: 'U4', stresses: [105], time: 200, value: 32 },
  ];
  const rCold = analyzeADT(coldData, { threshold: 100, direction: 'increasing', stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: -20 }], pathModel: 'linear', lifetimeDist: 'weibull', confidence: 0.95 });
  check('DEG08: 영하 사용온도(-20°C) 전장 ADT 정상 및 해설 Clean', rCold.stressParams[0].value > 0 && rCold.distributionFit?.bxLife?.B10?.estimate > 0 && isCleanText(explainADT(rCold, '시간')));
}

{
  const afPeck = computeAF('peck', { ea: 0.9, nPeck: 3.0, tUse: 30, rhUse: 85, tStress: 85, rhStress: 85 });
  const afArr = computeAF('arrhenius', { ea: 0.9, tUse: 30, tStress: 85 });
  check('ACC12: Peck 동일 습도 === Arrhenius AF', Math.abs(afPeck - afArr) < 1e-9);

  const fitHeavy = fitALT(
    [
      { stressValues: [85], failures: [1.2e6], censored: [2e6, 2e6, 2e6, 2e6, 2e6, 2e6, 2e6, 2e6] },
      { stressValues: [105], failures: [3.8e5, 4.5e5], censored: [6e5, 6e5, 6e5, 6e5, 6e5] },
      { stressValues: [125], failures: [1.1e5, 1.4e5, 1.8e5], censored: [2e5, 2e5] },
    ],
    [{ name: '온도', type: 'reciprocal_k', useVal: 55 }],
    { distribution: 'weibull', confidence: 0.95 }
  );
  check('ALT06: 80%+ 고중단 대수명 ALT MLE 수렴 및 해설 Clean', fitHeavy.beta > 0 && fitHeavy.useCondition.bxLife.B10.estimate > 0 && isCleanText(explainALT(fitHeavy, '시간')));
}

// 2차 정적 UI 가드레일
const planView = readRel('js/ui/views/planning-view.js');
check('UI10: warranty-view 중간 0출하월 보존(lastActiveIdx)', warView.includes('lastActiveIdx'));
check('UI11: warranty-view 당월 반품 (0, 0.5] 좌측 중단 안내 정정', warView.includes('(0, 0.5]개월 좌측 관측중단'));
check('UI12: warranty-view 예측 기간/생산량/비용 엄격 검증(음수/0 무음치환 차단)', warView.includes('향후 월 생산량은 0 이상의 숫자여야 합니다') && warView.includes('건당 AS 비용은 0 이상의 숫자여야 합니다') && warView.includes('예측 기간은 1~120개월 사이의 정수여야 합니다'));
check('UI13: analysis-view 컨텍스트 바 weibull_mixture 조건부 노출', anaView.includes('hasMixture'));
check('UI14: analysis-view #ana-switch-weibull recomputeFromState() 호출', /swBtn\.addEventListener\('click'[\s\S]{0,220}recomputeFromState\(\)/.test(anaView));
check('UI15: analysis-view 계산기 양수 기본값(fmtPosDefault)', anaView.includes('fmtPosDefault'));
check('UI16: acceleration-view & planning-view 소수 수명 연계(toPrecision) 및 rhUse>=99 방어', accView.includes('formatHandoffLife') && accView.includes('rhUse >= 99') && planView.includes('toPrecision(3)'));

// 3차 검증 핵심 회귀 케이스
{
  const fitLowCens = fitALT(
    [
      { stressValues: [85], failures: [], censored: [2000, 2000, 2000, 2000, 2000] },
      { stressValues: [105], failures: [410, 480, 520, 610], censored: [800] },
      { stressValues: [125], failures: [140, 175, 195, 220], censored: [] },
    ],
    [{ name: '온도', type: 'reciprocal_k', useVal: 55 }],
    { distribution: 'weibull', confidence: 0.95 }
  );
  check('ALT07: 저스트레스 고장 0건(전원 우측 중단) ALT MLE 수렴', fitLowCens.beta > 0 && fitLowCens.useCondition.bxLife.B10.estimate > 0 && isCleanText(explainALT(fitLowCens, '시간')));

  const allFail = [
    { id: 'U1', time: 0, value: 120 }, { id: 'U1', time: 100, value: 130 },
    { id: 'U2', time: 0, value: 110 }, { id: 'U2', time: 100, value: 125 },
  ];
  const rZero = analyzeGeneral(allFail, { threshold: 100, direction: 'increasing' });
  check('DEG09: 전 시료 초기 고장(추정 수명 0건) 해설 Clean', rZero.lifetimes.length === 0 && isCleanText(explainDegradation(rZero, '시간')));

  const s1 = [50000];
  const m1 = [[0, 10, 18, 25, 30, 35, 40]];
  const p1 = preprocessNevada(s1, m1, 24, { ageMode: 'jmp_next_month' });
  const f1 = fitDistributions(p1, 0.95);
  const fc1 = forecastWithCI(f1[0], p1.summary.totalCensored, [0, 0, 0, 0, 0, 0], 6, 30000, { warrantyMonths: 24, cohortsData: p1.cohorts, nSims: 200, seed: 3 });
  const sea1 = analyzeSeasonality(s1, m1, f1[0], { ageMode: 'jmp_next_month' });
  const hm1 = generateBatchHeatmap(s1, m1, { ageMode: 'jmp_next_month' });
  check('WAR12: 단일 출하 코호트 Warranty 파이프라인 Clean', Number.isFinite(fc1.totalFailures) && fc1.totalFailures > 0 && isCleanText(explainWarranty(p1, f1[0], fc1, sea1, hm1)));

  const crInt = analyzeCompetingRisks([
    { start: 0, end: 100, time: 100, event: 'F', mode: 'A' },
    { start: 100, end: 250, time: 250, event: 'F', mode: 'A' },
    { start: 250, end: 400, time: 400, event: 'F', mode: 'A' },
    { start: 100, end: 300, time: 300, event: 'F', mode: 'B' },
    { start: 300, end: 500, time: 500, event: 'F', mode: 'B' },
    { time: 600, event: 'C' },
  ], { distribution: 'weibull', confidence: 0.95 });
  check('LA15: 경쟁 위험 구간 관측중단 및 해설 Clean', crInt.systemAll?.b10 > 0 && isCleanText(explainCompetingRisks(crInt, '시간')));
}

check('UI17: acceleration-view Norris-Landzberg onReset nlEa 복원', (accView.match(/localState\.nlEa\s*=\s*(?:ref\.inputs\.ea|nlEaVal)/g) || []).length >= 2);
check('UI18: analysis-view 날짜 변환 effectiveDateUnit 정합성', anaView.includes('effectiveDateUnit') && anaView.includes('convertDateRowsToLife(text, effectiveDateUnit)'));
check('UI19: planning-view AQL 규격 토글(iso1999 / z14) 노출', planView.includes('id="aql-standard"') && planView.includes('value="iso1999"') && planView.includes('value="z14"'));
check('UI20: planning-view AQL 표 1 — 샘플문자 테이블 및 하이라이트', planView.includes('aql-code-table') && planView.includes('특별 검사수준') && planView.includes('보통 검사수준') && planView.includes('표 1 — 샘플문자'));
check('UI21: planning-view Weibull Bx 탭 순서/평면 입력 및 AQL 슬림 레이아웃',
  /id:\s*'success_run'[\s\S]{0,60}id:\s*'weibull_bx'/.test(planView) &&
  !planView.includes('id="wbx-adv"') &&
  planView.includes('aql-summary-bar') &&
  !planView.includes('aql-oc-chart')
);

// 4차 검증: 3요인 GLL 예제(ALT 일반/구간 + ADT), f(t)/h(t) 통합 표시, 공통 신뢰수준 바
{
  const gll3Specs = [
    { name: '온도(°C)', type: 'reciprocal_k', useVal: 30 },
    { name: '습도(%RH)', type: 'log', useVal: 50 },
    { name: '전압(V)', type: 'log', useVal: 5 },
  ];
  const gll3Raw = [
    [65, 70, 10, 1120, 'F', 1], [65, 70, 10, 1847, 'F', 1], [65, 70, 10, 2587, 'F', 1],
    [65, 70, 15, 610, 'F', 1], [65, 70, 15, 1005, 'F', 1], [65, 70, 15, 1408, 'F', 1],
    [65, 85, 10, 759, 'F', 1], [65, 85, 10, 1252, 'F', 1], [65, 85, 10, 1754, 'F', 1],
    [65, 85, 15, 413, 'F', 1], [65, 85, 15, 682, 'F', 1], [65, 85, 15, 955, 'F', 1],
    [85, 70, 10, 355, 'F', 1], [85, 70, 10, 585, 'F', 1], [85, 70, 10, 819, 'F', 1],
    [85, 70, 15, 193, 'F', 1], [85, 70, 15, 318, 'F', 1], [85, 70, 15, 446, 'F', 1],
    [85, 85, 10, 241, 'F', 1], [85, 85, 10, 397, 'F', 1], [85, 85, 10, 556, 'F', 1],
    [85, 85, 15, 131, 'F', 1], [85, 85, 15, 216, 'F', 1], [85, 85, 15, 302, 'F', 1],
  ];
  const gm = new Map();
  for (const [tC, rh, v, time] of gll3Raw) {
    const k = `${tC}|${rh}|${v}`;
    if (!gm.has(k)) gm.set(k, { stressValues: [tC, rh, v], failures: [], censored: [], intervals: [] });
    gm.get(k).failures.push(time);
  }
  const rGll3 = fitALT(Array.from(gm.values()), gll3Specs, { distribution: 'weibull', confidence: 0.95 });
  const [pEa, pRh, pV] = rGll3.stressParameters.map(x => x.value);
  check('ALT08: 3요인 GLL 일반 샘플 모수 복원(Ea≈0.60, nRH≈2.0, nV≈1.5, SciPy 일치)',
    pEa > 0.59 && pEa < 0.61 &&
    pRh > 1.98 && pRh < 2.02 &&
    pV > 1.48 && pV < 1.52 &&
    rGll3.beta > 3.50 && rGll3.beta < 3.56 &&
    rGll3.useCondition.bxLife.B10.estimate > 50000,
    JSON.stringify({ pEa, pRh, pV, beta: rGll3.beta, b10: rGll3.useCondition.bxLife.B10.estimate })
  );

  const gll3Iv = [
    [65, 70, 10, 0, 1176, 1], [65, 70, 10, 1176, 2245, 2], [65, 70, 10, 2245, 3314, 1], [65, 70, 10, 3314, '*'],
    [65, 70, 15, 0, 640, 1], [65, 70, 15, 640, 1222, 2], [65, 70, 15, 1222, 1804, 1],
    [65, 85, 10, 0, 798, 1], [65, 85, 10, 798, 1523, 2], [65, 85, 10, 1523, 2248, 1],
    [65, 85, 15, 0, 434, 1], [65, 85, 15, 434, 829, 2], [65, 85, 15, 829, 1224, 1],
    [85, 70, 10, 0, 372, 1], [85, 70, 10, 372, 711, 2], [85, 70, 10, 711, 1050, 1],
    [85, 70, 15, 0, 203, 1], [85, 70, 15, 203, 387, 2], [85, 70, 15, 387, 571, 1],
    [85, 85, 10, 0, 253, 1], [85, 85, 10, 253, 482, 2], [85, 85, 10, 482, 712, 1],
    [85, 85, 15, 0, 137, 1], [85, 85, 15, 137, 262, 2], [85, 85, 15, 262, 387, 1],
  ];
  const gmIv = new Map();
  for (const row of gll3Iv) {
    const [tC, rh, v, s, e, cnt = 1] = row;
    const k = `${tC}|${rh}|${v}`;
    if (!gmIv.has(k)) gmIv.set(k, { stressValues: [tC, rh, v], failures: [], censored: [], intervals: [] });
    if (e === '*') gmIv.get(k).censored.push(s);
    else gmIv.get(k).intervals.push({ start: s, end: e, count: cnt });
  }
  const rGll3Iv = fitALT(Array.from(gmIv.values()), gll3Specs, { distribution: 'weibull', confidence: 0.95 });
  const [iEa, iRh, iV] = rGll3Iv.stressParameters.map(x => x.value);
  check('ALT09: 3요인 GLL 구간 관측중단 샘플 수렴(Ea≈0.60, nRH≈2.0, nV≈1.5)',
    iEa > 0.45 && iEa < 0.75 &&
    iRh > 1.4 && iRh < 2.6 &&
    iV > 1.0 && iV < 2.0,
    JSON.stringify({ iEa, iRh, iV, beta: rGll3Iv.beta })
  );

  const K_B = 8.617333262145e-5;
  const C = 79.29112;
  const adtGll3 = [];
  let uIdx = 1;
  for (const temp of [65, 85]) {
    for (const rh of [70, 85]) {
      for (const volt of [10, 15]) {
        for (const mult of [0.94, 1.06]) {
          const id = `M${uIdx++}`;
          const b = C * Math.exp(-0.60 / (K_B * (temp + 273.15))) * Math.pow(rh, 2.0) * Math.pow(volt, 1.5) * mult;
          for (const t of [0, 100, 200, 300, 400]) {
            adtGll3.push({ id, stress: temp, stresses: [temp, rh, volt], time: t, value: parseFloat((10 + b * t).toFixed(3)) });
          }
        }
      }
    }
  }
  const rAdt3 = analyzeADT(adtGll3, {
    threshold: 50,
    direction: 'increasing',
    stressSpecs: gll3Specs,
    pathModel: 'linear',
    lifetimeDist: 'weibull',
    confidence: 0.95,
  });
  const [aEa, aRh, aV] = rAdt3.stressParams.map(x => x.value);
  check('DEG10: 3요인 GLL ADT 샘플 모수 복원(Ea≈0.60, nRH≈2.0, nV≈1.5, R²>0.95)',
    aEa > 0.55 && aEa < 0.65 &&
    aRh > 1.8 && aRh < 2.2 &&
    aV > 1.35 && aV < 1.65 &&
    rAdt3.altR2 > 0.95,
    JSON.stringify({ aEa, aRh, aV, r2: rAdt3.altR2 })
  );
}

const degViewSrc = readRel('js/ui/views/degradation-view.js');
const compsSrc = readRel('js/ui/components.js');
check('UI22: analysis-view f(t)/h(t)와 F(t)/R(t) 한 화면 동시 표시',
  !anaView.includes('data-pane="density"') &&
  anaView.indexOf('id="ana-pdf"') > 0 &&
  anaView.indexOf('id="ana-hf"') > 0 &&
  anaView.indexOf('id="ana-pdf"') < anaView.indexOf('id="ana-cdf"')
);
check('UI23: 공통 renderConfidenceBar 전 모듈 적용 & 3요인 GLL 프리셋',
  compsSrc.includes('export function renderConfidenceBar') &&
  anaView.includes('renderConfidenceBar') &&
  accView.includes('renderConfidenceBar') &&
  degViewSrc.includes('renderConfidenceBar') &&
  warView.includes('renderConfidenceBar') &&
  accView.includes('GLL (3요인: 온도+습도+전압') &&
  degViewSrc.includes('GLL 3요인 (T+RH+V)')
);

// 5차 검증: 다중 그룹(3개) 동시 오버레이 / Contour / 다중 행 계산기
{
  const g3 = compareGroups({
    공급사A: [
      { time: 140, event: 'F' }, { time: 190, event: 'F' }, { time: 240, event: 'F' }, { time: 290, event: 'F' },
      { time: 330, event: 'F' }, { time: 380, event: 'F' }, { time: 430, event: 'F' }, { time: 470, event: 'C', count: 2 },
    ],
    공급사B: [
      { time: 420, event: 'F' }, { time: 510, event: 'F' }, { time: 600, event: 'F' }, { time: 690, event: 'F' },
      { time: 780, event: 'F' }, { time: 870, event: 'F' }, { time: 960, event: 'F' }, { time: 1080, event: 'C', count: 2 },
    ],
    공급사C: [
      { time: 900, event: 'F' }, { time: 1050, event: 'F' }, { time: 1200, event: 'F' }, { time: 1360, event: 'F' },
      { time: 1520, event: 'F' }, { time: 1690, event: 'F' }, { time: 1880, event: 'F' }, { time: 2050, event: 'C', count: 2 },
    ],
  }, { distribution: 'weibull', confidence: 0.95 });

  const allHaveCurves = g3.groups.every(g => g.result.contourData && g.result.plotData?.pdf?.length && g.result.plotData?.hf?.length && g.result.plotData?.cdf?.length && g.result.plotData?.sf?.length);
  const bxMulti = customCalculate(g3.groups[0].result, [1, 5, 10, 50].map(v => ({ type: 'B-life', value: v })));
  const bxMono = bxMulti[0].result < bxMulti[1].result && bxMulti[1].result < bxMulti[2].result && bxMulti[2].result < bxMulti[3].result;
  const tMulti = customCalculate(g3.groups[1].result, [
    { type: 'Probability', value: 300 }, { type: 'Probability', value: 800 },
    { type: 'Reliability', value: 300 }, { type: 'Reliability', value: 800 },
  ]);
  const frSumOk = Math.abs(tMulti[0].result + tMulti[2].result - 1) < 1e-9 && Math.abs(tMulti[1].result + tMulti[3].result - 1) < 1e-9 && tMulti[0].result < tMulti[1].result;
  check('LA16: 3그룹 compareGroups(Contour/5대 곡선) & 다중 행 Bx·F/R 계산기 정합성',
    g3.groups.length === 3 && g3.pairwise.length === 3 && allHaveCurves && bxMono && frSumOk,
    JSON.stringify({ nGrp: g3.groups.length, nPair: g3.pairwise.length, allHaveCurves, bxMono, frSumOk })
  );
}

const chartsSrc = readRel('js/ui/charts.js');
check('UI24: 다중 그룹 칩 필터 / 5대 오버레이 / 기준 그룹 비교표 / 다중 행 계산기',
  chartsSrc.includes('drawMultiGroupCurve') &&
  chartsSrc.includes('getGroupColor') &&
  anaView.includes('multi_group') &&
  anaView.includes('context-group-bar') &&
  anaView.includes('adv-ref-group') &&
  anaView.includes('js-bx-in') &&
  anaView.includes('js-time-in') &&
  anaView.includes('drawMultiGroupCurve') &&
  anaView.includes('drawMultiGroupContour')
);

// 6차 검증: 공통 X축 격자 + 그룹별 개별 분포 + 확률지 눈금/CI 클리핑 방지 + 단일 칩 색상 유지
{
  const gMixed = compareGroups({
    A: [
      { time: 110, event: 'F' }, { time: 160, event: 'F' }, { time: 210, event: 'F' },
      { time: 260, event: 'F' }, { time: 310, event: 'F' }, { time: 480, event: 'C', count: 2 },
    ],
    B: [
      { time: 420, event: 'F' }, { time: 520, event: 'F' }, { time: 610, event: 'F' },
      { time: 700, event: 'F' }, { time: 880, event: 'F' }, { time: 1100, event: 'C', count: 2 },
    ],
  }, { perGroupDistributions: { A: 'weibull', B: 'lognormal' }, confidence: 0.95 });
  const xA = gMixed.groups[0].result.plotData.x;
  const xB = gMixed.groups[1].result.plotData.x;
  const sharedGrid = xA.length === xB.length && Math.abs(xA[0] - xB[0]) < 1e-9 && Math.abs(xA[xA.length - 1] - xB[xB.length - 1]) < 1e-9;
  check('LA17: compareGroups 공통 X축 격자 & 그룹별 개별 분포(Weibull vs Lognormal)',
    sharedGrid &&
    gMixed.sameDistribution === false &&
    gMixed.groups[0].result.distribution === 'weibull' &&
    gMixed.groups[1].result.distribution === 'lognormal' &&
    gMixed.pairwise[0].b10Ratio > 0 &&
    gMixed.pairwise[0].lrt === null,
    JSON.stringify({ sharedGrid, same: gMixed.sameDistribution, d0: gMixed.groups[0].result.distribution, d1: gMixed.groups[1].result.distribution, pair: gMixed.pairwise[0] })
  );
}

check('UI25: 확률지 1-2-5 눈금 / h(t) 꼬리 제한 / B10 기준선 / 그룹별 분포 / 단일 칩 통합',
  chartsSrc.includes('buildNiceLogTicks') &&
  chartsSrc.includes('clipTailByCdf') &&
  chartsSrc.includes('showB10Line') &&
  chartsSrc.includes('accentColor') &&
  anaView.includes('ctx-per-grp-dist') &&
  anaView.includes('ctx-grp-all') &&
  anaView.includes('ab-go-charts') &&
  anaView.includes('ab-go-adv') &&
  anaView.includes('ab-go-calc') &&
  !anaView.includes('data-gmode')
);

// 7차 검증: 극소표본·고중단 99% Profile LR 적응형 탐색 + 경쟁 위험 ciMethod/Profile LR + 빈 시트/유형 분리 UI
{
  const heavy3F = [
    { time: 150, event: 'F' }, { time: 320, event: 'F' }, { time: 580, event: 'F' },
    { time: 600, event: 'C', count: 12 },
  ];
  const heavy2F = [
    { time: 100, event: 'F' }, { time: 400, event: 'F' }, { time: 500, event: 'C', count: 8 },
  ];
  const r3W = analyze(heavy3F, { distribution: 'weibull', confidence: 0.99, ciMethod: 'likelihood', computeProfileLR: true });
  const r3LN = analyze(heavy3F, { distribution: 'lognormal', confidence: 0.99, ciMethod: 'likelihood', computeProfileLR: true });
  const r2N = analyze(heavy2F, { distribution: 'normal', confidence: 0.99, ciMethod: 'likelihood', computeProfileLR: true });
  check('LA18: 극소표본(2~3F) 고중단 99% Profile LR 적응형 브래킷 수렴',
    r3W.profileLRCI?.betaLower > 0 && r3W.profileLRCI.betaLower < r3W.params.beta &&
    r3LN.profileLRCI?.sigmaUpper > r3LN.params.sigma && Number.isFinite(r3LN.profileLRCI.sigmaUpper) &&
    r2N.profileLRCI?.sigmaUpper > r2N.params.sigma && Number.isFinite(r2N.profileLRCI.sigmaUpper),
    JSON.stringify({ wBetaLo: r3W.profileLRCI?.betaLower, lnSigHi: r3LN.profileLRCI?.sigmaUpper, nSigHi: r2N.profileLRCI?.sigmaUpper })
  );

  const crRows = [
    { time: 180, event: 'F', mode: 'M1' }, { time: 260, event: 'F', mode: 'M1' },
    { time: 390, event: 'F', mode: 'M1' }, { time: 520, event: 'F', mode: 'M1' },
    { time: 210, event: 'F', mode: 'M2' }, { time: 350, event: 'F', mode: 'M2' },
    { time: 480, event: 'F', mode: 'M2' }, { time: 600, event: 'F', mode: 'M2' },
    { time: 700, event: 'C', count: 4 },
  ];
  const crLR = analyzeCompetingRisks(crRows, { distribution: 'weibull', confidence: 0.95, ciMethod: 'likelihood' });
  const estCR = crLR.modes.filter(m => m.estimable);
  check('CR02: 경쟁 위험 ciMethod="likelihood" 전달 및 모드별 Profile LR CI 계산',
    crLR.ciMethod === 'likelihood' &&
    estCR.length === 2 &&
    estCR.every(m => m.result?.ciMethod === 'likelihood' && m.result?.profileLRCI !== null && m.result?.bxLife?.B10?.method === 'likelihood'),
    JSON.stringify({ ciMethod: crLR.ciMethod, modes: estCR.map(m => ({ mode: m.mode, cm: m.result?.ciMethod, hasLR: Boolean(m.result?.profileLRCI), b10m: m.result?.bxLife?.B10?.method })) })
  );
}

check('UI26: 수명 분석 빈 시트 기본 / 4종 유형 분리 / 시트 비우기 버튼',
  anaView.includes('const INPUT_TYPES') &&
  anaView.includes('rowsByType') &&
  anaView.includes('createEmptyRows') &&
  anaView.includes('ana-type-bar') &&
  anaView.includes('ana-clear-sheet') &&
  anaView.includes('ana-empty-load-sample')
);

// 8차 검증: 단측 LCB, 무고장 Weibayes, 조건부 신뢰도·MRL, Weibull 3P, 구간중단 다중 그룹, UI 오류 7건 수정
{
  const samp = [
    { time: 120, event: 'F' }, { time: 215, event: 'F' }, { time: 280, event: 'C' },
    { time: 340, event: 'F' }, { time: 410, event: 'F' }, { time: 500, event: 'C' },
    { time: 560, event: 'F' }, { time: 650, event: 'F' }, { time: 720, event: 'C' },
    { time: 800, event: 'C', count: 2 },
  ];
  const r2s = analyze(samp, { distribution: 'weibull', confidence: 0.90, ciSided: 'two', ciMethod: 'likelihood', computeProfileLR: true });
  const r1s = analyze(samp, { distribution: 'weibull', confidence: 0.95, ciSided: 'one_lower', ciMethod: 'likelihood', computeProfileLR: true });
  const wMatch = Math.abs(r1s.bxLife.B10.waldLower - r2s.bxLife.B10.waldLower) / r2s.bxLife.B10.waldLower < 1e-8;
  const lMatch = Math.abs(r1s.bxLife.B10.lrLower - r2s.bxLife.B10.lrLower) / r2s.bxLife.B10.lrLower < 1e-8;
  const cc1 = customCalculate(r1s, [{ type: 'Probability', value: 300 }, { type: 'Reliability', value: 300 }], { ciSided: 'one_lower', ciMethod: 'wald' });
  check('LA19: 단측 95% LCB === 양측 90% 하한 (Wald & Profile LR) 및 F_UCB + R_LCB = 1',
    wMatch && lMatch && r1s.bxLife.B10.upper === null && cc1[0].lower === 0 && cc1[1].upper === 1 && Math.abs(cc1[0].upper + cc1[1].lower - 1) < 1e-12,
    JSON.stringify({ wMatch, lMatch, b10_1s: r1s.bxLife.B10, cc1 })
  );

  const wb = analyzeWeibayes([{ time: 1000, event: 'C', count: 20 }], { beta: 2, confidence: 0.90 });
  const etaExp = Math.sqrt((20 * 1000 ** 2) / (-Math.log(0.1)));
  check('LA20: 무고장 Weibayes(0F) η_LCB 해석 공식 정합성',
    Math.abs(wb.etaLCB - etaExp) < 1e-9 && Math.abs(wb.evalAt(wb.bxLCB.B10).fUCB - 0.1) < 1e-12,
    JSON.stringify({ etaJS: wb.etaLCB, etaExp })
  );

  const rExp = analyze(samp, { distribution: 'exponential', confidence: 0.95, computeProfileLR: false });
  const cExp = computeConditionalReliability(rExp, 250, 150);
  const directExp = Math.exp(-rExp.params.lambda * 150);
  check('LA21: 지수분포 조건부 신뢰도 무기억성 & MRL ≡ MTTF',
    Math.abs(cExp.rCond - directExp) < 1e-12 && Math.abs(cExp.mrl - rExp.mttf) / rExp.mttf < 1e-12,
    JSON.stringify({ cExp, mttf: rExp.mttf })
  );

  const rows3P = [255, 295, 340, 385, 430, 475, 520, 565, 620, 690, 780, 890].map(t => ({ time: t, event: 'F' }));
  const r3p = analyze(rows3P, { distribution: 'weibull3p', confidence: 0.95, computeProfileLR: true });
  const r2p = analyze(rows3P, { distribution: 'weibull', confidence: 0.95, computeProfileLR: false });
  const cc3p = customCalculate(r3p, [{ type: 'Probability', value: r3p.params.gamma * 0.5 }, { type: 'B-life', value: 10 }]);
  check('LA22: Weibull 3P (γ>0) LL 향상, F(t≤γ)=0 및 KM 상세행(rows) 정합성',
    r3p.params.gamma > 50 && r3p.ll > r2p.ll && cc3p[0].result === 0 && r3p.kaplanMeier.rows.length === 12 && r3p.kaplanMeier.rows[0].atRisk === 12,
    JSON.stringify({ gamma: r3p.params.gamma, ll3: r3p.ll, ll2: r2p.ll, kmRows: r3p.kaplanMeier.rows.length })
  );

  const gInt2 = compareGroups({
    A: [{ type: 'left', start: 0, end: 100, count: 3 }, { type: 'interval', start: 100, end: 250, count: 5 }, { type: 'right', start: 250, end: Infinity, count: 6 }],
    B: [{ type: 'left', start: 0, end: 200, count: 2 }, { type: 'interval', start: 200, end: 500, count: 4 }, { type: 'right', start: 500, end: Infinity, count: 8 }],
  }, { distribution: 'weibull', confidence: 0.95, ciSided: 'one_lower' });
  check('LA23: 구간 관측중단 다중 그룹 비교 + 단측 LCB 연동',
    gInt2.groups.length === 2 && gInt2.ciSided === 'one_lower' && gInt2.lrt !== null && gInt2.groups[0].result.bxLife.B10.upper === null
  );

  const rConf100 = analyze(samp, { distribution: 'weibull', confidence: 1.0 });
  check('LA24: 신뢰수준 1.0 클램핑 안전 처리 (CI null 방지)',
    rConf100.confidence === 0.999 && Number.isFinite(rConf100.bxLife.B10.upper)
  );
}

check('UI27: 오류 7건 수정 및 단측 LCB / KM / Weibayes / MRL / Weibull 3P / 구간 그룹 UI 반영',
  anaView.includes('clampConfidence') &&
  anaView.includes('ana-cisided') &&
  anaView.includes('charts-show-km') &&
  anaView.includes('ana-dirty-badge') &&
  anaView.includes('adv-ci-method') &&
  anaView.includes('cond-t0-in') &&
  anaView.includes('weibayes-beta-row') &&
  anaView.includes('js-gfmt-btn') &&
  anaView.includes('bearing3p') &&
  anaView.includes('cr-go-charts') &&
  anaView.includes('renderWeibayesNotice') &&
  chartsSrc.includes('kmStep')
);

// 9차 검증: Weibull 3P 확률지 Y축 왜곡 방지 / 저형상 β≈0.3 MRL 정밀도 / 단측 LCB 그룹 B10 배수 CI
{
  const rows3P = [255, 295, 340, 385, 430, 475, 520, 565, 620, 690, 780, 890].map(t => ({ time: t, event: 'F' }));
  const r3p = analyze(rows3P, { distribution: 'weibull3p', confidence: 0.95, computeProfileLR: false });
  const probClean = r3p.probPlot.yLine.every(v => Number.isFinite(v) && v >= -10 && v <= 5);

  const lowBetaRows = [0.5, 5, 40, 200, 1200, 8000, 50000].map(t => ({ time: t, event: 'F' }));
  const rLo = analyze(lowBetaRows, { distribution: 'weibull', confidence: 0.95, computeProfileLR: false });
  const cLo0 = computeConditionalReliability(rLo, 0, 500);
  const cLo10 = computeConditionalReliability(rLo, 10, 500);

  const elec = [[100, 'F', 1], [150, 'F', 1], [220, 'F', 1], [310, 'F', 1], [400, 'F', 1], [520, 'F', 1], [680, 'F', 1], [850, 'F', 1], [900, 'C', 4]].map(([time, event, count]) => ({ time, event, count }));
  const gr1 = compareGroups({
    A: elec,
    B: elec.map(r => ({ ...r, time: r.time * 1.8 })),
  }, { distribution: 'weibull', confidence: 0.95, ciSided: 'one_lower' });

  check('LA25: Weibull 3P 확률지 범위 / 저형상 MRL / 단측 그룹 B10 배수 CI',
    probClean &&
    Math.abs(cLo0.mrl - rLo.mttf) / rLo.mttf < 1e-6 &&
    Number.isFinite(cLo10.mrl) && cLo10.mrl > rLo.mttf &&
    Array.isArray(gr1.b10RatioCI) && gr1.b10RatioCI[0] > 0 && gr1.b10RatioCI[1] > gr1.b10RatioCI[0],
    JSON.stringify({ probClean, minY: Math.min(...r3p.probPlot.yLine), cLo0mrl: cLo0.mrl, mttf: rLo.mttf, b10RatioCI: gr1.b10RatioCI })
  );
}

// 10차 검증: Phase 1 (v3.0) Burn-in 적대적 경계 테스트
{
  const infantStub = { distribution: 'weibull', params: { alpha: 10000, beta: 0.45 }, mttf: 25000, ll: 0 };
  checkThrows('BI01: 보증기간 W <= 0 거부', () => optimizeBurnIn(infantStub, { warrantyPeriod: 0 }));
  checkThrows('BI02: 가속계수 AF < 1 거부', () => optimizeBurnIn(infantStub, { warrantyPeriod: 1000, afBurnIn: 0.5 }));
  checkThrows('BI03: 음수 폐기 비용 거부', () => optimizeBurnIn(infantStub, { warrantyPeriod: 1000, scrapCost: -100 }));
  checkThrows('BI04: 목표 PPM >= 1,000,000 거부', () => optimizeBurnIn(infantStub, { warrantyPeriod: 1000, targetFieldPpm: 1000000 }));
  const biZeroWar = optimizeBurnIn(infantStub, { warrantyPeriod: 1000, burnInCostPerUnitTime: 50, scrapCost: 50000, warrantyCost: 0 });
  check('BI05: 보증비용 0원 시 번인 비경제적 판정 (t_b*=0)', biZeroWar.eligible && !biZeroWar.economicallyBeneficial && biZeroWar.optimal.tBurnIn === 0);
  const wearMix = { distribution: 'weibull_mixture', params: { p: 0.5, alpha1: 1000, beta1: 3.0, alpha2: 1200, beta2: 4.0 }, mttf: 1000, ll: 0 };
  const biWearMix = optimizeBurnIn(wearMix, { warrantyPeriod: 300, burnInCostPerUnitTime: 50, scrapCost: 50000, warrantyCost: 500000 });
  check('BI06: 두 성분 모두 마모형 Mixture 번인 차단', !biWearMix.eligible);
}

// 11차 검증: Phase 2 (v3.0) 파괴 열화 적대적 경계 테스트
{
  checkThrows('DD01: 표본 부족 거부', () => analyzeDestructiveDegradation(
    [{ time: 0, value: 100 }, { time: 100, value: 90 }],
    { threshold: 60, direction: 'decreasing', stressSpecs: [] }
  ));
  checkThrows('DD02: 단일 시점 거부', () => analyzeDestructiveDegradation(
    [{ time: 100, value: 90 }, { time: 100, value: 92 }, { time: 100, value: 88 }, { time: 100, value: 91 }],
    { threshold: 60, direction: 'decreasing', stressSpecs: [] }
  ));
  checkThrows('DD03: 단일 수준 스트레스 거부', () => analyzeDestructiveDegradation(
    [
      { stresses: [85], time: 0, value: 100 }, { stresses: [85], time: 100, value: 90 },
      { stresses: [85], time: 200, value: 80 }, { stresses: [85], time: 300, value: 70 },
      { stresses: [85], time: 400, value: 60 },
    ],
    { threshold: 50, direction: 'decreasing', stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 55 }] }
  ));
  checkThrows('DD04: 다중공선성(완전 상관) 스트레스 거부', () => analyzeDestructiveDegradation(
    [
      { stresses: [65, 65], time: 0, value: 100 }, { stresses: [65, 65], time: 200, value: 90 },
      { stresses: [85, 85], time: 0, value: 100 }, { stresses: [85, 85], time: 200, value: 80 },
      { stresses: [105, 105], time: 0, value: 100 }, { stresses: [105, 105], time: 200, value: 65 },
    ],
    { threshold: 50, direction: 'decreasing', stressSpecs: [{ name: 'S1', type: 'linear', useVal: 40 }, { name: 'S2', type: 'linear', useVal: 40 }] }
  ));
  const rev = analyzeDestructiveDegradation(
    [
      { time: 0, value: 10 }, { time: 0, value: 11 },
      { time: 100, value: 20 }, { time: 100, value: 21 },
      { time: 200, value: 30 }, { time: 200, value: 31 },
    ],
    { threshold: 5, direction: 'decreasing', stressSpecs: [] }
  );
  check('DD05: 열화 방향 역전 감지 (directionMismatch=true)', rev.directionMismatch === true);
  const f0High = analyzeDestructiveDegradation(
    [
      { time: 0, value: 50 }, { time: 0, value: 52 },
      { time: 100, value: 40 }, { time: 100, value: 42 },
      { time: 200, value: 30 }, { time: 200, value: 32 },
    ],
    { threshold: 50, direction: 'decreasing', stressSpecs: [] }
  );
  check('DD06: t=0 임계값 근접 시 높은 F(0) 정확 산출 & CI ∈ (0,1)', Math.abs(f0High.f0 - 0.158655) < 0.005 && f0High.useCurve.cdfLower.every(v => v > 0 && v < 1) && f0High.useCurve.cdfUpper.every(v => v > 0 && v < 1));
  checkThrows('DD07: Lognormal 응답 분포에서 0 이하 측정값 거부', () => analyzeDestructiveDegradation(
    [
      { time: 0, value: 100 }, { time: 0, value: 0 },
      { time: 100, value: 80 }, { time: 100, value: 78 },
      { time: 200, value: 60 }, { time: 200, value: 58 },
    ],
    { threshold: 50, direction: 'decreasing', responseDist: 'lognormal', stressSpecs: [] }
  ));
  checkThrows('DD08: Lognormal 응답 분포에서 0 이하 임계값 거부', () => analyzeDestructiveDegradation(
    [
      { time: 0, value: 100 }, { time: 0, value: 98 },
      { time: 100, value: 80 }, { time: 100, value: 78 },
      { time: 200, value: 60 }, { time: 200, value: 58 },
    ],
    { threshold: 0, direction: 'decreasing', responseDist: 'lognormal', stressSpecs: [] }
  ));
  const ddNormCmp = analyzeDestructiveDegradation(
    [
      { time: 0, value: 100 }, { time: 0, value: 102 },
      { time: 100, value: 80 }, { time: 100, value: 82 },
      { time: 200, value: 64 }, { time: 200, value: 66 },
    ],
    { threshold: 50, direction: 'decreasing', responseDist: 'normal', stressSpecs: [] }
  );
  const ddLogNCmp = analyzeDestructiveDegradation(
    [
      { time: 0, value: 100 }, { time: 0, value: 102 },
      { time: 100, value: 80 }, { time: 100, value: 82 },
      { time: 200, value: 64 }, { time: 200, value: 66 },
    ],
    { threshold: 50, direction: 'decreasing', responseDist: 'lognormal', stressSpecs: [] }
  );
  check('DD09: Lognormal 응답 분포 야코비안 반영 및 유한 AICc/B10 산출',
    Number.isFinite(ddLogNCmp.aicc) && Number.isFinite(ddNormCmp.aicc) && ddLogNCmp.jacobianTerm < 0 && ddLogNCmp.bxLife.B10?.estimate > 0
  );
  const ddLog1pOut = analyzeDestructiveDegradation(
    [
      { stresses: [65], time: 0, value: 100 }, { stresses: [65], time: 100, value: 99 },
      { stresses: [65], time: 200, value: 98.5 }, { stresses: [85], time: 0, value: 100 },
      { stresses: [85], time: 100, value: 97 }, { stresses: [85], time: 200, value: 96 },
    ],
    { threshold: 20, direction: 'decreasing', pathModel: 'log1p', stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 30 }] }
  );
  check('DD10: log1p 극단 도달 불가 시 B10/B50 안전하게 null 반환',
    ddLog1pOut.bxLife.B10 === null && ddLog1pOut.bxLife.B50 === null
  );
}

// 12차 검증: Phase 3 (v3.0) 시스템 RBD 적대적 경계 테스트
{
  checkThrows('RBD01: 빈 스테이지 배열 거부', () => analyzeSystemRBD([], { missionTime: 1000 }));
  checkThrows('RBD02: k > n 구조 거부', () => analyzeSystemRBD([{ name: 'X', distribution: 'weibull', config: 'k_of_n', n: 3, k: 4, eta: 10000, beta: 2 }], { missionTime: 1000 }));
  checkThrows('RBD03: 음수 η 거부', () => analyzeSystemRBD([{ name: 'X', distribution: 'weibull', config: 'series', eta: -10, beta: 2 }], { missionTime: 1000 }));
  checkThrows('RBD04: 목표 R* >= 1 거부', () => analyzeSystemRBD([{ name: 'X', distribution: 'exponential', config: 'series', mttf: 10000 }], { missionTime: 1000, targetSysR: 1.0 }));
  const r1of1 = analyzeSystemRBD([{ name: 'S', distribution: 'exponential', config: 'k_of_n', n: 1, k: 1, mttf: 10000 }], { missionTime: 1000, targetSysR: 0.9 });
  const rSer = analyzeSystemRBD([{ name: 'S', distribution: 'exponential', config: 'series', mttf: 10000 }], { missionTime: 1000, targetSysR: 0.9 });
  check('RBD05: 1-of-1 === series 동치성', Math.abs(r1of1.rSysMission - rSer.rSysMission) < 1e-12 && Math.abs(r1of1.mttf - rSer.mttf) < 1e-6);
  const invR = invertStageReliability('k_of_n', 0.99, 10, 7);
  const fwdR = evalStageReliability('k_of_n', invR, 10, 7);
  check('RBD06: 대용량 7-of-10 이분법 역산 왕복 정밀도', Math.abs(fwdR - 0.99) < 1e-8);
  const rInd = evalStageReliability('parallel', 0.90, 2, 1, 0);
  const rCcf = evalStageReliability('parallel', 0.90, 2, 1, 0.15);
  check('RBD07: CCF β-factor 적용 시 병렬 신뢰도 하락 & 0 동치', rCcf < rInd && rCcf > 0.90);
  checkThrows('RBD08: CCF β-factor >= 1 거부', () => analyzeSystemRBD([
    { name: 'X', distribution: 'exponential', config: 'parallel', n: 2, mttf: 10000, ccfBeta: 1.0 },
  ], { missionTime: 1000 }));
}

// 13차 검증: Phase 4 (v3.0) Crow-AMSAA 신뢰성 성장 적대적 경계 테스트
{
  checkThrows('RG01: 고장 2건 미만 거부', () => analyzeReliabilityGrowth([100, 200], { totalTime: 500 }));
  checkThrows('RG02: 비양수 고장 시점(0) 거부', () => analyzeReliabilityGrowth([0, 100, 200], { totalTime: 500 }));
  checkThrows('RG03: T < 마지막 고장 시점 거부', () => analyzeReliabilityGrowth([100, 200, 400], { terminationType: 'time_terminated', totalTime: 300 }));
  checkThrows('RG04: 모든 고장 시점 == T 퇴화 데이터 거부', () => analyzeReliabilityGrowth([500, 500, 500], { terminationType: 'time_terminated', totalTime: 500 }));
  const rgFail = analyzeReliabilityGrowth([100, 250, 500, 900], { terminationType: 'failure_terminated', targetMTBF: 2000 });
  check('RG05: 고장 중단 시 T=t_N 자동 설정 및 불편추정량 (N-2)/N', rgFail.totalTime === 900 && Math.abs(rgFail.betaUnbiased - rgFail.betaMLE * 0.5) < 1e-12);
  const rgMet = analyzeReliabilityGrowth([50, 200, 600, 1500, 3200], { terminationType: 'time_terminated', totalTime: 4000, targetMTBF: 500 });
  check('RG06: 이미 목표 MTBF 달성 시 already_met 반환', rgMet.projection?.status === 'already_met' && rgMet.projection.additionalTime === 0);
  const rgTiny = analyzeReliabilityGrowth([100, 210, 330, 460, 600, 750, 910], { terminationType: 'time_terminated', totalTime: 1080, targetMTBF: 5000 });
  check('RG07: β≈0.98 미세 성장 시 T_goal 폭주 차단 (unrealistic)', rgTiny.projection?.status === 'unrealistic');
  checkThrows('RG08: Grouped 구간 3개 미만 거부', () => analyzeGroupedReliabilityGrowth([{ start: 0, end: 500, failures: 2 }, { start: 500, end: 1000, failures: 2 }]));
  checkThrows('RG09: Grouped 겹치는 구간 거부', () => analyzeGroupedReliabilityGrowth([
    { start: 0, end: 600, failures: 2 }, { start: 500, end: 1000, failures: 2 }, { start: 1000, end: 1500, failures: 1 },
  ]));
  checkThrows('RG10: Grouped 총 고장 3건 미만 거부', () => analyzeGroupedReliabilityGrowth([
    { start: 0, end: 500, failures: 1 }, { start: 500, end: 1000, failures: 1 }, { start: 1000, end: 1500, failures: 0 },
  ]));
  const ddHet = analyzeDestructiveDegradation([
    { time: 0, value: 100 }, { time: 0, value: 100.5 }, { time: 0, value: 99.5 },
    { time: 200, value: 85 }, { time: 200, value: 88 }, { time: 200, value: 82 },
    { time: 400, value: 60 }, { time: 400, value: 72 }, { time: 400, value: 48 },
  ], { threshold: 30, direction: 'decreasing', responseDist: 'normal', stressSpecs: [] });
  check('DD11: 시점별 이분산(σ 비율 ≥ 2) 자동 감지', ddHet.heteroscedasticWarning === true && ddHet.sdRatio >= 2.0);
  const ddSqrtBad = analyzeDestructiveDegradation([
    { time: 0, value: 100 }, { time: 0, value: 101 },
    { time: 200, value: 80 }, { time: 200, value: 79 },
    { time: 400, value: 60 }, { time: 400, value: 61 },
    { time: 600, value: 40 }, { time: 600, value: 39 },
  ], { threshold: 20, direction: 'decreasing', pathModel: 'sqrt', stressSpecs: [] });
  check('DD12: 선형 데이터에 √t 적용 시 pathMismatchWarning 감지', ddSqrtBad.pathMismatchWarning === true && ddSqrtBad.linearR2 > ddSqrtBad.r2);
}

// 14차 검증: Sprint 1 (P0 12건 + 파서 P1 2건) 회귀 테스트
{
  // P0-01: betaUncertain 실제 작동 검증 (소표본 β̂ < 1, CI 상한 >= 1)
  const infSmall = analyze([
    { time: 10, event: 'F' }, { time: 50, event: 'F' },
    { time: 250, event: 'F' }, { time: 900, event: 'F' },
    { time: 1000, event: 'C', count: 6 },
  ], { distribution: 'weibull', confidence: 0.95, ciMethod: 'likelihood' });
  const biUnc = optimizeBurnIn(infSmall, { warrantyPeriod: 1000, burnInCostPerUnitTime: 50, scrapCost: 50000, warrantyCost: 500000 });
  check('S1-01: optimizeBurnIn betaCI & betaUncertain 실제 추출/판정',
    Array.isArray(biUnc.betaCI) && biUnc.betaCI.length === 2 && biUnc.betaCI[1] >= 1.0 && biUnc.betaUncertain === true,
    JSON.stringify({ beta: infSmall.params.beta, betaCI: biUnc.betaCI, betaUncertain: biUnc.betaUncertain })
  );

  // P0-04: JMP 마지막 코호트 당월 반품(DOA) 시 생존 대수 보존
  const doaPrep = preprocessNevada(
    [10000, 10000, 10000],
    [[10000, null, 5, 8], [10000, null, null, 6], [10000, null, null, 8]],
    24,
    { ageMode: 'jmp_next_month' }
  );
  const doaObsSum = doaPrep.observations.reduce((s, o) => s + o.count, 0);
  check('S1-04: JMP 마지막 코호트 당월 DOA 시 생존 대수 전량 보존(30,000)',
    doaObsSum === 30000, `obsSum=${doaObsSum}`
  );

  // P0-06: Weibull Bx Type-II n >= c + 1
  const wbxBig = calculateWeibullBxSampleSize({
    beta: 2, targetBxLife: 20000, bxPercent: 10, testTime: 150000, confidence: 0.9, allowedFailures: 2, testType: 'type2_chi2',
  });
  check('S1-06: Weibull Bx Type-II n >= c+1 하한 & 근사 경고',
    wbxBig.n >= 3 && wbxBig.chi2ApproxWarning === true, JSON.stringify(wbxBig)
  );

  // P0-07: 가속설계 sample_size exp 언더플로 방어 및 targetLife <= 0 거부
  const accUnder = designTest({
    af: 77.65, beta: 2.0, targetLife: 1000, bxPercent: 10, confidence: 0.9, testTime: 1200, allowedFailures: 0, goal: 'sample_size',
  });
  check('S1-07a: 가속설계 sample_size 언더플로 시 n = c+1 안전 반환',
    accUnder.requiredSampleSize === 1, JSON.stringify(accUnder)
  );
  checkThrows('S1-07b: 가속설계 targetLife <= 0 거부', () => designTest({
    af: 10, beta: 2.0, targetLife: -5000, goal: 'test_time',
  }));

  // P0-08: 대형 스케일(1e8~1e9) Normal MLE & Profile LR 안정성
  const bigNorm = analyze([
    { time: 2e8, event: 'F' }, { time: 5e8, event: 'F' }, { time: 9e8, event: 'F' },
    { time: 1.2e9, event: 'F' }, { time: 1.8e9, event: 'F' }, { time: 1.8e9, event: 'C', count: 3 },
  ], { distribution: 'normal', confidence: 0.95, ciMethod: 'likelihood' });
  check('S1-08: 대형 스케일(1e9) Normal σ > 4.85e8 정상 추정 & Profile LR CI 유한',
    bigNorm.params.sigma > 5e8 &&
    Number.isFinite(bigNorm.profileLRCI?.sigmaLower) &&
    Number.isFinite(bigNorm.profileLRCI?.sigmaUpper) &&
    Number.isFinite(bigNorm.bxLife?.B10?.lower) &&
    bigNorm.bxLife.B10.lower < bigNorm.bxLife.B10.estimate,
    JSON.stringify({ mu: bigNorm.params.mu, sigma: bigNorm.params.sigma, lr: bigNorm.profileLRCI, b10: bigNorm.bxLife?.B10 })
  );

  // P0-09: 3그룹 Omnibus LRT (A≈B, C 우수)
  const g3Omni = compareGroups({
    A: [{ time: 100, event: 'F' }, { time: 140, event: 'F' }, { time: 180, event: 'F' }, { time: 220, event: 'F' }, { time: 260, event: 'F' }],
    B: [{ time: 105, event: 'F' }, { time: 145, event: 'F' }, { time: 185, event: 'F' }, { time: 225, event: 'F' }, { time: 265, event: 'F' }],
    C: [{ time: 1000, event: 'F' }, { time: 1400, event: 'F' }, { time: 1800, event: 'F' }, { time: 2200, event: 'F' }, { time: 2600, event: 'F' }],
  }, { distribution: 'weibull', confidence: 0.95 });
  check('S1-09: 3그룹 Omnibus LRT 유의 & Holm 보정 p-value 존재',
    Boolean(g3Omni.overallLrt?.significant) && g3Omni.significantPairCount >= 2 &&
    g3Omni.pairwise.every(pw => Number.isFinite(pw.lrt?.pAdjusted)),
    JSON.stringify({ overall: g3Omni.overallLrt, sigCnt: g3Omni.significantPairCount })
  );

  // P0-12: Grouped Crow-AMSAA 공백구간 χ² 포함 & 좁은 구간 정확도 & 경계 해 거부
  const grpGap = analyzeGroupedReliabilityGrowth([
    { start: 1000, end: 2000, failures: 5 },
    { start: 2000, end: 3000, failures: 5 },
    { start: 3000, end: 4000, failures: 5 },
  ], { confidence: 0.90 });
  const sumExpGap = grpGap.intervals.reduce((s, x) => s + x.expected, 0);
  check('S1-12a: Grouped Crow-AMSAA 첫 구간 start>0 공백 보완(∑E = N)',
    grpGap.intervals.length === 4 && Math.abs(sumExpGap - 15) < 1e-6 && grpGap.gof.df === 2,
    JSON.stringify({ nInt: grpGap.intervals.length, sumExpGap, df: grpGap.gof.df })
  );
  const grpNarrow = analyzeGroupedReliabilityGrowth([
    { start: 0, end: 1, failures: 500 },
    { start: 99999, end: 100000, failures: 1 },
    { start: 100000, end: 100001, failures: 0 },
  ], { confidence: 0.90 });
  check('S1-12b: Grouped Crow-AMSAA 좁은 구간 극단 성장 β ≈ 1.74e-4 정확 수렴',
    grpNarrow.betaMLE > 1.5e-4 && grpNarrow.betaMLE < 2.0e-4,
    JSON.stringify({ beta: grpNarrow.betaMLE, ci: grpNarrow.betaCI })
  );
  checkThrows('S1-12c: Grouped Crow-AMSAA 첫 구간 단일 집중 경계 해 거부', () => analyzeGroupedReliabilityGrowth([
    { start: 0, end: 500, failures: 10 },
    { start: 500, end: 1000, failures: 0 },
    { start: 1000, end: 1500, failures: 0 },
  ]));

  // P1-12/13: parser.js 구분자/한글 중단/한국식 날짜
  const pCommaTsv = parseTabularText('1,200,000\t정상\n2,500,000\t고장');
  check('S1-P1a: 천단위 콤마 TSV & 한글 중단(정상) 정확 파싱',
    pCommaTsv.rows.length === 2 && pCommaTsv.rows[0][0] === 1200000 && normalizeEventCode(pCommaTsv.rows[0][1]) === 'C',
    JSON.stringify(pCommaTsv)
  );
  const pKorDate = parseDateValue('2024년 1월 15일');
  const pDotDate = parseDateValue('2024. 01. 15.');
  const pTimeDate = parseDateValue('2024-01-10 12:00');
  const pZeroDate = parseDateValue('2024-01-10 00:00');
  check('S1-P1b: 한국식 날짜 & 시각 포함 밀리초 정밀 파싱',
    pKorDate?.ym === '2024-01' && pDotDate?.day === 15 &&
    (pTimeDate.ms - pZeroDate.ms) === 12 * 3600 * 1000
  );
  check('S1-P1c: 영문 Pass/OK/미고장 중단 분류',
    normalizeEventCode('Pass') === 'C' && normalizeEventCode('OK') === 'C' && normalizeEventCode('미고장') === 'C'
  );

  // Sprint 2 회귀 테스트
  checkThrows('S2-01: Eyring 감속(AF ≤ 1) 거부', () => computeAF('eyring', { ea: 0.7, tUse: 55, tStress: 55, b: 1.2, sUse: 2, sStress: 1 }));
  checkThrows('S2-02: Norris-Landzberg 감속(AF ≤ 1) 거부', () => computeAF('norris_landzberg', { m: 1.9, fUse: 1, fStress: 24, dtUse: 20, dtStress: 20, tMaxUse: 50, tMaxStress: 50, ea: 0.123, nFreq: 0.33 }));

  const hm5 = generateBatchHeatmap(
    [10000, 10000, 10000, 10000, 10000],
    [[10000, 0, 1000], [10000, null, 0, 1], [10000, null, null, 0, 1], [10000, null, null, null, 0, 1], [10000, null, null, null, null, 0, 1]],
    { ageMode: 'jmp_next_month' }
  );
  check('S2-03: Warranty Leave-One-Out 히트맵 소표본(n=5) 10% 이상 배치 탐지',
    hm5.heatmapData[0].rates[0].anomaly === true
  );

  const rbdBigTm = analyzeSystemRBD([
    { name: 'W', distribution: 'weibull', config: 'series', eta: 5, beta: 2 },
  ], { missionTime: 1e8, targetSysR: 0.9 });
  check('S2-04: RBD MTTF 적분 tM ≫ B50에서도 이론값(4.431) 1% 이내 정확',
    Math.abs(rbdBigTm.mttf - 5 * 0.886226925) < 0.05,
    `mttf=${rbdBigTm.mttf}`
  );

  const altNullUse = fitALT([
    { stressValues: [85], failures: [100, 140, 180, 220], censored: [] },
    { stressValues: [125], failures: [20, 30, 40, 50], censored: [] },
  ], [{ name: '온도', type: 'reciprocal_k', useVal: null }], { distribution: 'weibull' });
  check('S2-05: ALT useVal=null 시 0°C 오외삽 대신 useCondition=null',
    altNullUse.useCondition === null
  );

  // Sprint 4 회귀 테스트
  // 1) 다중 결점 AQL hasDifferentN + unifiedPlan Ac/Re 정합성
  const multiDiff = AQLStandards.getMultiDefectPlan(500, 'II', [
    { name: '치명', aql: 0.1 },
    { name: '중', aql: 0.65 },
    { name: '경', aql: 2.5 },
  ], 'Normal', 'iso1999');
  check('S4-01: 다중 결점 AQL hasDifferentN 및 unifiedPlan Ac/Re 정합성',
    multiDiff.plans.length === 3 &&
    multiDiff.hasDifferentN === true &&
    multiDiff.plans.every(p => p.unifiedPlan && Number.isFinite(p.unifiedPlan.unifiedAc) && p.unifiedPlan.unifiedRe > p.unifiedPlan.unifiedAc) &&
    multiDiff.plans.some(p => p.unifiedPlan.unifiedN === multiDiff.maxSampleSize && p.unifiedPlan.unifiedAc >= p.ac),
    JSON.stringify(multiDiff.plans.map(p => ({ name: p.name, n: p.effectiveN, ac: p.ac, u: p.unifiedPlan })))
  );

  // 2) 경쟁 위험 시스템 통합 평가 & competing_system 번인 최적화
  const crS4 = analyzeCompetingRisks([
    { time: 15, event: 'F', mode: '초기' }, { time: 40, event: 'F', mode: '초기' },
    { time: 95, event: 'F', mode: '초기' }, { time: 180, event: 'F', mode: '초기' },
    { time: 900, event: 'F', mode: '마모' }, { time: 1050, event: 'F', mode: '마모' },
    { time: 1200, event: 'F', mode: '마모' }, { time: 1350, event: 'F', mode: '마모' },
    { time: 1500, event: 'C' }, { time: 1500, event: 'C' },
  ], { distribution: 'weibull', confidence: 0.9 });
  const crAct = crS4.activeDefault;
  const crPt = evaluateCompetingSystemAt(crS4.modes, crAct, 500);
  const crB10 = solveCompetingSystemBx(crS4.modes, crAct, 10);
  const crCond = computeCompetingConditional(crS4.modes, crAct, 100, 300);
  const crBurn = optimizeBurnIn({
    distribution: 'competing_system',
    params: { activeModes: crAct },
    sfFn: (t) => evaluateCompetingSystemAt(crS4.modes, crAct, t).rSys,
    mttf: solveCompetingSystemBx(crS4.modes, crAct, 50) ?? 500,
    confidence: 0.9,
  }, { warrantyPeriod: 300, burnInCostPerUnitTime: 10, scrapCost: 50000, warrantyCost: 500000 });
  check('S4-02: 경쟁 위험 evaluateCompetingSystemAt/Bx/Conditional/BurnIn 정상',
    crPt.rSys > 0 && crPt.rSys < 1 && Math.abs((crPt.fSys + crPt.rSys) - 1) < 1e-12 &&
    Number.isFinite(crB10) && crB10 > 0 &&
    crCond.rCond > 0 && crCond.rCond <= 1 && Number.isFinite(crCond.mrl) && crCond.mrl > 0 &&
    Number.isFinite(crBurn.baseline.fieldPpm) && Number.isFinite(crBurn.optimal.totalCost) &&
    isCleanText(explainBurnIn(crBurn, '시간')),
    `b10=${crB10}, mrl=${crCond.mrl}, eligible=${crBurn.eligible}`
  );

  // 3) Warranty Normal 2P 양수 절단 F+(0+) = 0 및 12개월 jmp_next_month 무당월반품 계절성 차단
  const fNormTiny = evalCDF('normal', { mean: 10, std: 10 }, 1e-9);
  const s12NoDoaSales = Array(12).fill(1000);
  const s12NoDoaMat = Array.from({ length: 12 }, (_, i) => {
    const row = Array(13).fill(0);
    for (let j = i + 2; j <= 12; j++) row[j] = 5;
    return row;
  });
  const sea12NoDoa = analyzeSeasonality(s12NoDoaSales, s12NoDoaMat, null, { ageMode: 'jmp_next_month' });
  check('S4-03: Warranty Normal 2P 절단 F+(0+)≈0 및 12개월 무당월반품 계절성 차단',
    fNormTiny >= 0 && fNormTiny < 1e-6 &&
    sea12NoDoa.canApplySeasonality === false && sea12NoDoa.method === 'insufficient_cycle',
    `fNormTiny=${fNormTiny}, sea=${JSON.stringify({ can: sea12NoDoa.canApplySeasonality, method: sea12NoDoa.method })}`
  );

  // 4) ADT Student-t + 시료 재샘플링 Bootstrap B10 CI
  const adtBootData = [
    { id: 'U1', stress: 85, time: 0, value: 0.0 }, { id: 'U1', stress: 85, time: 100, value: 1.1 }, { id: 'U1', stress: 85, time: 200, value: 2.3 },
    { id: 'U2', stress: 85, time: 0, value: 0.1 }, { id: 'U2', stress: 85, time: 100, value: 1.4 }, { id: 'U2', stress: 85, time: 200, value: 2.7 },
    { id: 'U3', stress: 105, time: 0, value: 0.0 }, { id: 'U3', stress: 105, time: 50, value: 1.5 }, { id: 'U3', stress: 105, time: 100, value: 3.1 },
    { id: 'U4', stress: 105, time: 0, value: 0.1 }, { id: 'U4', stress: 105, time: 50, value: 1.9 }, { id: 'U4', stress: 105, time: 100, value: 3.6 },
    { id: 'U5', stress: 125, time: 0, value: 0.0 }, { id: 'U5', stress: 125, time: 20, value: 1.6 }, { id: 'U5', stress: 125, time: 40, value: 3.3 },
    { id: 'U6', stress: 125, time: 0, value: 0.1 }, { id: 'U6', stress: 125, time: 20, value: 2.1 }, { id: 'U6', stress: 125, time: 40, value: 4.1 },
  ];
  const adtBoot = analyzeADT(adtBootData, {
    threshold: 10, direction: 'increasing', pathModel: 'linear',
    stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 55 }],
    bootstrapSims: 120, bootstrapSeed: 42, confidence: 0.9,
  });
  check('S4-04: ADT Student-t + 재샘플링 Bootstrap B10 CI 유한·정렬',
    Number.isFinite(adtBoot.bootstrapB10CI[0]) && Number.isFinite(adtBoot.bootstrapB10CI[1]) &&
    adtBoot.bootstrapB10CI[0] > 0 && adtBoot.bootstrapB10CI[0] <= adtBoot.bootstrapB10CI[1],
    JSON.stringify(adtBoot.bootstrapB10CI)
  );

  // 5) 파괴 열화 log1p_time 진정한 시간가속 및 √t cHat 재적합
  const destData = [
    { stress: 85, time: 0, value: 100 }, { stress: 85, time: 100, value: 92 }, { stress: 85, time: 200, value: 86 }, { stress: 85, time: 400, value: 78 },
    { stress: 105, time: 0, value: 100 }, { stress: 105, time: 50, value: 91 }, { stress: 105, time: 100, value: 84 }, { stress: 105, time: 200, value: 75 },
    { stress: 125, time: 0, value: 100 }, { stress: 125, time: 20, value: 89 }, { stress: 125, time: 40, value: 82 }, { stress: 125, time: 80, value: 73 },
  ];
  const destLogT = analyzeDestructiveDegradation(destData, {
    threshold: 60, direction: 'decreasing', pathModel: 'log1p_time',
    stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 55 }],
    confidence: 0.95,
  });
  const destSqrt = analyzeDestructiveDegradation(destData, {
    threshold: 60, direction: 'decreasing', pathModel: 'sqrt',
    stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 55 }],
    confidence: 0.95,
  });
  check('S4-05: 파괴 열화 log1p_time 시간가속 AF_time·B10 및 √t linearR2 재적합 정상',
    Number.isFinite(destLogT.bxLife?.B10?.estimate) && destLogT.bxLife.B10.estimate > 0 &&
    destLogT.scatterGroups.every(g => Number.isFinite(g.afTime) && g.afTime > 1) &&
    Number.isFinite(destSqrt.linearR2) && destSqrt.linearR2 >= 0 && destSqrt.linearR2 <= 1,
    `log1p_time B10=${destLogT.bxLife?.B10?.estimate}, sqrt linearR2=${destSqrt.linearR2}`
  );

  // Phase 1 (v3.0.7) 회귀 테스트: Norris-Landzberg 문헌 기본값 스윕 무오류 & 전 점 AF > 1
  const nlCurve = generateAFvsStress('norris_landzberg', REFERENCE_DATA.norris_landzberg.inputs);
  check('P1-01: Norris-Landzberg generateAFvsStress 감속(AF ≤ 1) 예외 없이 유효 곡선 생성',
    nlCurve.length >= 10 && nlCurve.every(pt => Number.isFinite(pt.af) && pt.af > 1),
    `len=${nlCurve.length}, firstAF=${nlCurve[0]?.af}`
  );

  // Phase 2 (v3.1.0) 유의성 검정 회귀 테스트
  const altDiv = fitALT([
    { stressValues: [85], failures: [120, 260, 450, 720, 1100, 1650, 2400, 3500], censored: [] },
    { stressValues: [125], failures: [95, 100, 104, 108, 112, 115, 119, 123], censored: [] },
  ], [{ name: '온도', type: 'reciprocal_k', useVal: 55 }], { distribution: 'weibull', confidence: 0.95 });
  const altSameBeta = fitALT([
    { stressValues: [85], failures: [800, 950, 1100, 1250, 1400, 1550], censored: [] },
    { stressValues: [125], failures: [80, 95, 110, 125, 140, 155], censored: [] },
  ], [{ name: '온도', type: 'reciprocal_k', useVal: 55 }], { distribution: 'weibull', confidence: 0.95 });
  check('P2-01: ALT 형상모수 평행성 검정 — 상이 β 탐지(기각) 및 동일 β 통과',
    altDiv.significance?.parallelism?.available === true &&
    altDiv.significance.parallelism.suspectMechanismShift === true &&
    altDiv.significance.parallelism.pValue < 0.05 &&
    altSameBeta.significance?.parallelism?.available === true &&
    altSameBeta.significance.parallelism.suspectMechanismShift === false,
    JSON.stringify({ div: altDiv.significance?.parallelism, same: altSameBeta.significance?.parallelism })
  );

  const altCurved = fitALT([
    { stressValues: [65], failures: [1000, 1150, 1300, 1450, 1600, 1750], censored: [] },
    { stressValues: [95], failures: [800, 920, 1040, 1160, 1280, 1400], censored: [] },
    { stressValues: [125], failures: [40, 46, 52, 58, 64, 70], censored: [] },
  ], [{ name: '온도', type: 'reciprocal_k', useVal: 40 }], { distribution: 'weibull', confidence: 0.95 });
  check('P2-02: ALT Lack-of-Fit — 2수준 포화(unavailable) & 3수준 비선형 탐지',
    altSameBeta.significance?.lackOfFit?.available === false &&
    altSameBeta.significance.lackOfFit.df === 0 &&
    altCurved.significance?.lackOfFit?.available === true &&
    altCurved.significance.lackOfFit.lackOfFitDetected === true,
    JSON.stringify({ sat: altSameBeta.significance?.lackOfFit, curved: altCurved.significance?.lackOfFit })
  );

  check('P2-03: ADT & 파괴 열화 p-value·유의성·Breusch-Pagan 가용성 확인',
    adtBoot.stressParams.every(sp => Number.isFinite(sp.pValue) && typeof sp.significant === 'boolean') &&
    adtBoot.bpTest?.available === true &&
    destSqrt.stressParams.every(sp => Number.isFinite(sp.pValue) && typeof sp.significant === 'boolean') &&
    destSqrt.bpTest?.available === true,
    JSON.stringify({ adtBp: adtBoot.bpTest, destBp: destSqrt.bpTest })
  );

  const lifeComp = analyze([
    { time: 120, event: 'F' }, { time: 210, event: 'F' }, { time: 300, event: 'F' },
    { time: 390, event: 'F' }, { time: 480, event: 'F' }, { time: 600, event: 'F' },
  ], { distribution: 'weibull', confidence: 0.95 });
  const lifeCens = analyze([
    { time: 120, event: 'F' }, { time: 210, event: 'F' }, { time: 300, event: 'F' },
    { time: 390, event: 'F' }, { time: 500, event: 'C', count: 3 },
  ], { distribution: 'weibull', confidence: 0.95 });
  const life3p = analyze([
    { time: 550, event: 'F' }, { time: 610, event: 'F' }, { time: 680, event: 'F' },
    { time: 760, event: 'F' }, { time: 860, event: 'F' }, { time: 980, event: 'F' },
    { time: 1120, event: 'F' }, { time: 1300, event: 'F' }, { time: 1520, event: 'F' },
    { time: 1800, event: 'F' },
  ], { distribution: 'weibull3p', confidence: 0.95 });
  const abSigP2 = compareGroups({
    A: [{ time: 100, event: 'F' }, { time: 130, event: 'F' }, { time: 160, event: 'F' }, { time: 190, event: 'F' }, { time: 220, event: 'F' }, { time: 250, event: 'C' }],
    B: [{ time: 600, event: 'F' }, { time: 720, event: 'F' }, { time: 840, event: 'F' }, { time: 960, event: 'F' }, { time: 1080, event: 'F' }, { time: 1200, event: 'C' }],
  }, { distribution: 'weibull', confidence: 0.95 });
  check('P2-04: 수명 분석 AD p(완전/중단), 3P 경계보정 LRT, Log-Rank p, P(T_B>T_A)',
    Number.isFinite(lifeComp.comparison.find(c => c.dist === 'weibull')?.adTest?.pValue) &&
    lifeCens.comparison.find(c => c.dist === 'weibull')?.adTest?.status === 'censored' &&
    life3p.modelTests?.weibull3pVs2p?.significant === true &&
    abSigP2.pairwise[0]?.logRank?.pValue < 0.05 &&
    abSigP2.pairwise[0]?.probBGreaterA > 0.8,
    JSON.stringify({ w3p: life3p.modelTests?.weibull3pVs2p, lr: abSigP2.pairwise[0]?.logRank, prob: abSigP2.pairwise[0]?.probBGreaterA })
  );

  const warSales15 = Array(15).fill(5000);
  const warMat15 = Array.from({ length: 15 }, (_, i) => {
    const row = Array(16).fill(0);
    for (let j = i + 1; j <= 15; j++) row[j] = 10 + ((j % 12 === 7) ? 15 : 0);
    return row;
  });
  const warSea15 = analyzeSeasonality(warSales15, warMat15, null, { ageMode: 'jmp_next_month' });
  const warHm15 = generateBatchHeatmap(warSales15, warMat15, { ageMode: 'jmp_next_month' });
  check('P2-05: Warranty 계절성 χ² 및 배치 히트맵 이질성 χ² 검정 가용',
    warSea15.chi2Test?.available === true && Number.isFinite(warSea15.chi2Test.pValue) &&
    warHm15.homogeneityTest?.available === true && Number.isFinite(warHm15.homogeneityTest.pValue),
    JSON.stringify({ sea: warSea15.chi2Test, hm: warHm15.homogeneityTest })
  );

  const p00 = compareTwoProportions({ x1: 0, n1: 50, x2: 0, n2: 50, confidence: 0.95 });
  const k00 = compareTwoPoissonRates({ k1: 0, T1: 1000, k2: 0, T2: 2000, confidence: 0.95 });
  let p2InvalidCaught = 0;
  try { compareTwoProportions({ x1: 1, n1: 0, x2: 0, n2: 10 }); } catch { p2InvalidCaught++; }
  try { compareTwoProportions({ x1: 11, n1: 10, x2: 0, n2: 10 }); } catch { p2InvalidCaught++; }
  try { compareTwoPoissonRates({ k1: 1, T1: 0, k2: 1, T2: 100 }); } catch { p2InvalidCaught++; }
  check('P2-06: 2-표본 불량률/고장률 0건 경계값 무오류 및 잘못된 입력 예외 처리',
    Number.isFinite(p00.pValue) && p00.pValue === 1 &&
    Number.isFinite(k00.pExact) && k00.pExact === 1 &&
    p2InvalidCaught === 3,
    JSON.stringify({ p00: p00.pValue, k00: k00.pExact, p2InvalidCaught })
  );

  check('P2-07: ALT probPlotGroups 구조(관측점·공통/개별 형상모수 직선) 무결성 검증',
    Array.isArray(altSameBeta.probPlotGroups) &&
    altSameBeta.probPlotGroups.length === 2 &&
    altSameBeta.probPlotGroups.every(g =>
      g.times.length > 0 && g.fValues.length === g.times.length &&
      Number.isFinite(g.commonLoc) && Number.isFinite(g.commonShape) && g.commonShape > 0 &&
      Number.isFinite(g.freeShape) && g.freeShape > 0
    ),
    JSON.stringify(altSameBeta.probPlotGroups)
  );

  const altCmp = compareALTDistributions([
    { stressValues: [85], failures: [800, 950, 1100, 1250, 1400, 1550], censored: [] },
    { stressValues: [125], failures: [80, 95, 110, 125, 140, 155], censored: [] },
  ], [{ name: '온도', type: 'reciprocal_k', useVal: 55 }], { distribution: 'auto', confidence: 0.95 });
  check('P2-08: compareALTDistributions 3종 적합·AICc 정렬·best 지정·Exponential β=1 고정',
    altCmp.comparison.length === 3 &&
    altCmp.comparison[0].best === true &&
    altCmp.comparison[0].aicc <= altCmp.comparison[1].aicc &&
    altCmp.comparison[1].aicc <= altCmp.comparison[2].aicc &&
    altCmp.resultsByDist.exponential?.beta === 1 &&
    Number.isFinite(altCmp.resultsByDist.exponential?.useCondition?.bxLife?.B10?.estimate),
    JSON.stringify(altCmp.comparison)
  );

  // v3.4.1 QA 회귀 테스트
  const aqlChecks = [[125, 3], [50, 2], [80, 3], [200, 5]];
  const aqlRoundOk = aqlChecks.every(([n, c]) => {
    const ltpd = findLTPDForNC(n, c, 0.10);
    const ceilPct = Math.ceil(ltpd * 10000) / 10000;
    return calculateLTPD(ceilPct, 10, c).n === n;
  });
  const ftLbl = altSameBeta.significance?.factorTests?.[0]?.label;
  check('P2-09: AQL→LTPD 소수 4자리 올림 역산 정밀 일치(n=125 등) 및 ALT factorTests.label 비공백',
    aqlRoundOk && typeof ftLbl === 'string' && ftLbl.length > 0,
    JSON.stringify({ aqlRoundOk, ftLbl })
  );
}

// ══════════════════════════════════════════════════════════════
// 최종 결과 출력
// ══════════════════════════════════════════════════════════════
console.log(`\n결과: ${passed} PASSED, ${failed} FAILED`);
if (failed > 0) {
  console.error('실패 목록:', failures);
  process.exit(1);
}
