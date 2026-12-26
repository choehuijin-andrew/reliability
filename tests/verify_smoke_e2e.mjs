/**
 * verify_smoke_e2e.mjs — 5개 핵심 모듈 통합 E2E 스모크 회귀 테스트
 * 실행: node tests/verify_smoke_e2e.mjs
 *
 * 각 모듈의 기본/극단 프리셋에 대해
 * [엔진 호출 -> 보조 지표(customCalculate / computeReliabilityRates) -> explain* 해설]
 * 전체 체인을 실행하여 런타임 예외, NaN/undefined, 범위 일탈 회귀를 배포 전에 차단합니다.
 */

import {
  calculateBinomialSampleSize,
  calculateLTPD,
  calculateWeibullBxSampleSize,
  generateBxTradeoff,
  calculateLTFR,
  AQLStandards,
} from '../js/engines/sample-planning.js';
import { computeAF, designTest, REFERENCE_DATA } from '../js/engines/acceleration.js';
import { fitALT } from '../js/engines/alt-analysis.js';
import {
  analyze as analyzeLife,
  compareGroups,
  analyzeCompetingRisks,
  customCalculate,
  analyzeWeibayes,
  optimizeBurnIn,
} from '../js/engines/life-analysis.js';
import {
  preprocessNevada,
  fitDistributions,
  forecastWithCI,
  analyzeSeasonality,
} from '../js/engines/warranty.js';
import { analyzeGeneral, analyzeADT, analyzeDestructiveDegradation } from '../js/engines/degradation.js';
import { analyzeSystemRBD } from '../js/engines/system-rbd.js';
import { analyzeReliabilityGrowth, analyzeGroupedReliabilityGrowth } from '../js/engines/reliability-growth.js';
import {
  explainSamplePlan,
  explainAccelerationDesign,
  explainALT,
  explainLifeAnalysis,
  explainGroupComparison,
  explainCompetingRisks,
  explainWarranty,
  explainDegradation,
  explainADT,
  explainBurnIn,
  explainDestructiveDegradation,
  explainSystemRBD,
  explainReliabilityGrowth,
} from '../js/insights/explainer.js';
import { computeReliabilityRates } from '../js/ui/components.js';

let passed = 0;
let failed = 0;

function ok(name, cond, detail = '') {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`  [FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function noBadTokens(obj) {
  const s = JSON.stringify(obj);
  return !/\bNaN\b|\bundefined\b|알 수 없는 분포/.test(s);
}

function runScenario(name, fn) {
  try {
    fn();
  } catch (e) {
    failed++;
    console.error(`  [FAIL] ${name} threw: ${e.message}`);
  }
}

console.log('=== REA v2.4.1 E2E Smoke Regression Suite ===');

// ── 1. Sample Planning (5 tools + tradeoff extension) ──
runScenario('SP-1: Success Run', () => {
  const n = calculateBinomialSampleSize(0.9, 0.9, 0);
  const ins = explainSamplePlan('success_run', { confidence: 90, reliability: 90, allowedFailures: 0 }, { n }, '시간');
  ok('SP-1: Success Run n=22 & insight', n === 22 && noBadTokens(ins));
});
runScenario('SP-2: LTPD', () => {
  const r = calculateLTPD(2, 5, 0);
  const ins = explainSamplePlan('ltpd', { ltpdPercent: 2, betaPercent: 5, allowedFailures: 0 }, r, '시간');
  ok('SP-2: LTPD > 0 & insight', r.n > 0 && noBadTokens(ins));
});
runScenario('SP-3: Weibull Bx curve extends beyond testTime > targetBx', () => {
  const params = { beta: 2, targetBxLife: 20000, bxPercent: 10, testTime: 30000, confidence: 0.9, allowedFailures: 0, testType: 'type1_binomial' };
  const r = calculateWeibullBxSampleSize(params);
  const curve = generateBxTradeoff(params);
  const maxX = Math.max(...curve.map(d => d.t));
  ok('SP-3: Weibull Bx maxX >= testTime', r.n > 0 && maxX >= 30000, `maxX=${maxX}`);
});
runScenario('SP-4: LTFR', () => {
  const r = calculateLTFR({ targetFR: 1, frUnit: 'pct1kh', testTime: 1000, confidence: 0.9, allowedFailures: 0 });
  const ins = explainSamplePlan('ltfr', { targetFR: 1, frUnit: 'pct1kh', testTime: 1000, confidence: 90, allowedFailures: 0 }, r, '시간');
  ok('SP-4: LTFR > 0 & insight', r.n > 0 && noBadTokens(ins));
});
runScenario('SP-5: AQL ISO 1999 & Z1.4', () => {
  const { letter } = AQLStandards.getCodeLetter(1500, 'II');
  const p = AQLStandards.getSamplingPlan(letter, 1.0, 'Normal', 1500, 'iso1999');
  const ins = explainSamplePlan('aql', { lotSize: 1500, level: 'II', aql: 1.0, type: 'Normal', standard: 'iso1999' }, p, '시간');
  ok('SP-5: AQL valid & insight', p.effectiveN > 0 && noBadTokens(ins));
});

// ── 2. Acceleration Design (7 models) ──
for (const [model, ref] of Object.entries(REFERENCE_DATA)) {
  runScenario(`ACC-${model}`, () => {
    const af = computeAF(model, ref.inputs);
    const dRes = designTest({ af, beta: 1.5, targetLife: 20000, bxPercent: 10, confidence: 0.9, n: 10, allowedFailures: 0, goal: 'test_time' });
    const ins = explainAccelerationDesign(model, { ...ref.inputs, beta: 1.5, targetLife: 20000, bxPercent: 10, confidence: 0.9 }, af, dRes, null, '시간');
    ok(`ACC-${model}: finite AF & insight`, Number.isFinite(af) && af > 1 && noBadTokens(ins));
  });
}

// ── 3. ALT MLE (standard + interval censoring effective failure count) ──
runScenario('ALT-Interval-Count', () => {
  const groups = [
    { stressValues: [85], failures: [], censored: [2200, 2200], intervals: [{ start: 0, end: 1000, count: 2 }, { start: 1000, end: 1500, count: 3 }, { start: 1500, end: 2200, count: 2 }] },
    { stressValues: [105], failures: [], censored: [700], intervals: [{ start: 0, end: 300, count: 2 }, { start: 300, end: 500, count: 3 }, { start: 500, end: 700, count: 2 }] },
    { stressValues: [125], failures: [], censored: [], intervals: [{ start: 0, end: 120, count: 2 }, { start: 120, end: 200, count: 3 }, { start: 200, end: 300, count: 2 }] },
  ];
  const r = fitALT(groups, [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }], { distribution: 'weibull', confidence: 0.95 });
  const ins = explainALT(r, '시간');
  ok('ALT-Interval: no false 0-failure warning',
    !ins.risks.some(x => x.title.includes('소표본 고장')) && noBadTokens(ins),
    JSON.stringify(ins.risks)
  );
});

// ── 4. Life Analysis (standard + interval + group + competing + weibayes + mixture + customCalculate chain) ──
const stdRows = [
  { time: 100, event: 'F', count: 1 }, { time: 150, event: 'F', count: 1 }, { time: 220, event: 'F', count: 1 },
  { time: 310, event: 'F', count: 1 }, { time: 400, event: 'F', count: 1 }, { time: 520, event: 'F', count: 1 },
  { time: 680, event: 'F', count: 1 }, { time: 850, event: 'F', count: 1 }, { time: 900, event: 'C', count: 4 },
];
const intRows = [
  { type: 'left', start: 0, end: 100, count: 3 },
  { type: 'interval', start: 100, end: 200, count: 7 },
  { type: 'interval', start: 200, end: 400, count: 12 },
  { type: 'interval', start: 400, end: 700, count: 9 },
  { type: 'right', start: 700, end: Infinity, count: 19 },
];
const mixRows = [
  { time: 12, event: 'F', count: 2 }, { time: 28, event: 'F', count: 3 }, { time: 45, event: 'F', count: 4 },
  { time: 75, event: 'F', count: 3 }, { time: 110, event: 'F', count: 2 }, { time: 480, event: 'F', count: 2 },
  { time: 560, event: 'F', count: 4 }, { time: 640, event: 'F', count: 6 }, { time: 710, event: 'F', count: 5 },
  { time: 780, event: 'F', count: 4 }, { time: 850, event: 'F', count: 3 }, { time: 940, event: 'F', count: 2 },
];

for (const [label, rows] of [['standard', stdRows], ['interval', intRows], ['mixture', mixRows]]) {
  runScenario(`LIFE-${label}`, () => {
    const r = analyzeLife(rows, { distribution: 'auto', confidence: 0.95 });
    const rate = computeReliabilityRates(
      (t) => customCalculate(r, [{ type: 'Probability', value: t }], { ciMethod: 'wald' })[0]?.result,
      '시간',
      null
    );
    const ins = explainLifeAnalysis(r, '시간');
    ok(`LIFE-${label}: analyze + customCalculate + rates + insight`,
      Boolean(r.distribution) && rate !== null && Number.isFinite(rate.ppm) && noBadTokens(ins),
      JSON.stringify({ dist: r.distribution, rate })
    );
  });
}

runScenario('LIFE-group', () => {
  const gr = compareGroups({
    A: [{ time: 110, event: 'F' }, { time: 160, event: 'F' }, { time: 210, event: 'F' }, { time: 260, event: 'F' }, { time: 310, event: 'F' }, { time: 400, event: 'C' }],
    B: [{ time: 420, event: 'F' }, { time: 520, event: 'F' }, { time: 610, event: 'F' }, { time: 700, event: 'F' }, { time: 790, event: 'F' }, { time: 900, event: 'C' }],
  }, { distribution: 'weibull', confidence: 0.95 });
  const ins = explainGroupComparison(gr, '시간');
  ok('LIFE-group: valid LRT & insight', gr.groups.length === 2 && noBadTokens(ins));
});

runScenario('LIFE-competing', () => {
  const cr = analyzeCompetingRisks([
    { time: 180, event: 'F', count: 1, mode: 'M1' }, { time: 240, event: 'F', count: 1, mode: 'M1' },
    { time: 310, event: 'F', count: 1, mode: 'M1' }, { time: 390, event: 'F', count: 1, mode: 'M1' },
    { time: 420, event: 'F', count: 1, mode: 'M2' }, { time: 560, event: 'F', count: 1, mode: 'M2' },
    { time: 710, event: 'F', count: 1, mode: 'M2' }, { time: 950, event: 'C', count: 5, mode: '' },
  ], { distribution: 'weibull', confidence: 0.95 });
  const ins = explainCompetingRisks(cr, '시간');
  ok('LIFE-competing: valid modes & insight', cr.summary.nEstimableModes === 2 && noBadTokens(ins));
});

runScenario('LIFE-weibayes', () => {
  const wb = analyzeWeibayes([{ time: 1000, event: 'C', count: 20 }], { beta: 2, confidence: 0.9 });
  ok('LIFE-weibayes: finite B10 LCB', Number.isFinite(wb.bxLCB?.B10) && wb.bxLCB.B10 > 0);
});

// ── 5. Warranty (basic + 100k ultra-low failure + 15m seasonal) ──
runScenario('WAR-basic', () => {
  const sales = [10000, 12000, 11000, 13000, 15000, 14000, 16000];
  const mat = [
    [10000, null, 8, 12, 18, 25, 31, 38, 44],
    [12000, null, null, 10, 15, 21, 29, 36, 45],
    [11000, null, null, null, 9, 14, 20, 28, 35],
    [13000, null, null, null, null, 11, 17, 25, 33],
    [15000, null, null, null, null, null, 14, 22, 31],
    [14000, null, null, null, null, null, null, 12, 19],
    [16000, null, null, null, null, null, null, null, 15],
  ];
  const prep = preprocessNevada(sales, mat, 24, { ageMode: 'jmp_next_month' });
  const fits = fitDistributions(prep, 0.95);
  const fc = forecastWithCI(fits[0], prep.summary.totalCensored, Array(12).fill(12000), 12, 50000, {
    warrantyMonths: 24, cohortsData: prep.cohorts, lastCalendarCol: prep.maxJ, nSims: 200, seed: 7,
  });
  const seas = analyzeSeasonality(sales, mat, fits[0], { ageMode: 'jmp_next_month' });
  const ins = explainWarranty(prep, fits[0], fc, seas, null);
  ok('WAR-basic: valid forecast & insight', fc.totalFailures > 0 && noBadTokens(ins));
});

runScenario('WAR-100k-ultra-low', () => {
  const sales = [20000, 20000, 20000, 20000, 20000];
  const mat = [
    [20000, 0, 1, 2, 3, 4, 5],
    [20000, null, 0, 1, 2, 3, 4],
    [20000, null, null, 0, 1, 2, 3],
    [20000, null, null, null, 0, 1, 2],
    [20000, null, null, null, null, 0, 1],
  ];
  const prep = preprocessNevada(sales, mat, 24, { ageMode: 'jmp_next_month' });
  const fits = fitDistributions(prep, 0.95);
  const best = fits[0];
  const fc = forecastWithCI(best, prep.summary.totalCensored, Array(12).fill(12000), 12, 50000, {
    warrantyMonths: 24, cohortsData: prep.cohorts, lastCalendarCol: prep.maxJ, nSims: 200, seed: 7,
  });
  const normalFit = fits.find(f => f.name === 'normal');
  ok('WAR-100k: Weibull/Lognormal/Exp beats Normal & realistic forecast (< 1000)',
    best.name !== 'normal' && fc.totalFailures > 50 && fc.totalFailures < 1000,
    JSON.stringify({ best: best.name, totalF: fc.totalFailures, normalDistort: normalFit?.leftTailDistortion, all: fits.map(f => ({ n: f.name, aicc: f.aicc, fail: f.convergenceFailed })) })
  );
});

// ── 6. Degradation & ADT (manual t=0 block, linear, sqrt mismatch, true sqrt) ──
runScenario('DEG-manual-t0-throws', () => {
  let threw = false;
  try {
    analyzeGeneral([
      { id: 'U1', time: 0, value: 10 }, { id: 'U1', time: 100, value: 20 },
      { id: 'U2', time: 0, value: 11 }, { id: 'U2', time: 100, value: 21 },
    ], { threshold: 100, direction: 'increasing', selectedModel: 'log' });
  } catch (e) {
    threw = e.message.includes('적용할 수 없습니다');
  }
  ok('DEG-manual-t0: selecting log on t=0 throws clear error', threw);
});

runScenario('DEG-battery', () => {
  const res = analyzeGeneral([
    { id: 'B1', time: 0, value: 100 }, { id: 'B1', time: 200, value: 96.4 }, { id: 'B1', time: 400, value: 92.6 }, { id: 'B1', time: 600, value: 88.9 }, { id: 'B1', time: 800, value: 85.2 },
    { id: 'B2', time: 0, value: 100 }, { id: 'B2', time: 200, value: 95.8 }, { id: 'B2', time: 400, value: 91.5 }, { id: 'B2', time: 600, value: 87.1 }, { id: 'B2', time: 800, value: 82.9 },
    { id: 'B3', time: 0, value: 100 }, { id: 'B3', time: 200, value: 96.9 }, { id: 'B3', time: 400, value: 93.8 }, { id: 'B3', time: 600, value: 90.6 }, { id: 'B3', time: 800, value: 87.5 },
  ], { threshold: 80, direction: 'decreasing', selectedModel: 'auto' });
  const ins = explainDegradation(res, '시간');
  ok('DEG-battery: estimates 3 units & valid insight', res.summary.nLifetimesEstimated === 3 && noBadTokens(ins));
});

runScenario('ADT-sqrt-mismatch-warning', () => {
  const K_B = 8.617333262145e-5;
  const rows = [];
  for (const [id, temp, m] of [['L1', 85, 0.9], ['L2', 85, 1.0], ['L3', 85, 1.1], ['L4', 105, 0.92], ['L5', 105, 1.05], ['L6', 125, 0.95], ['L7', 125, 1.05]]) {
    const b = 5e5 * Math.exp(-0.6 / (K_B * (temp + 273.15))) * m;
    for (const t of [0, 100, 200, 300, 400]) rows.push({ id, stress: temp, stresses: [temp], time: t, value: 10 + b * t });
  }
  const r = analyzeADT(rows, { threshold: 50, direction: 'increasing', pathModel: 'sqrt', stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 25 }], bootstrapSims: 200 });
  const ins = explainADT(r, '시간');
  ok('ADT-sqrt-mismatch: warns on linear data fitted with sqrt',
    r.pathMismatchWarning === true && ins.risks.some(x => x.title.includes('경로 모델 불일치'))
  );
});

runScenario('ADT-peck-bootstrap', () => {
  const K_B = 8.617333262145e-5;
  const rows = [];
  for (const [id, temp, rh, m] of [
    ['P1', 65, 70, 0.92], ['P2', 65, 70, 1.0], ['P3', 65, 70, 1.08],
    ['P4', 65, 85, 0.93], ['P5', 65, 85, 1.02], ['P6', 85, 70, 0.94],
    ['P7', 85, 70, 1.06], ['P8', 85, 85, 0.92], ['P9', 85, 85, 1.08],
  ]) {
    const b = 1.5e2 * Math.exp(-0.7 / (K_B * (temp + 273.15))) * Math.pow(rh, 2.5) * m;
    for (const t of [0, 100, 200, 300, 400]) rows.push({ id, stress: temp, stresses: [temp, rh], time: t, value: 10 + b * t });
  }
  const r = analyzeADT(rows, {
    threshold: 50, direction: 'increasing', pathModel: 'linear', bootstrapSims: 500,
    stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 30 }, { name: '습도(%RH)', type: 'log', useVal: 60 }],
  });
  const ins = explainADT(r, '시간');
  ok('ADT-peck-bootstrap: produces finite Bootstrap B10 CI',
    r.bootstrapB10CI[0] !== null && r.bootstrapB10CI[1] > r.bootstrapB10CI[0] && noBadTokens(ins)
  );
});

runScenario('ALT-useCondition-cdf-and-gll3-symbols', () => {
  const K_B = 8.617333262145e-5;
  const groups = [];
  for (const temp of [65, 85]) {
    for (const rh of [70, 85]) {
      for (const volt of [10, 15]) {
        const eta = 120 * Math.exp(0.6 / (K_B * (temp + 273.15)) - 0.6 / (K_B * (85 + 273.15))) * Math.pow(85 / rh, 2.0) * Math.pow(15 / volt, 1.5);
        groups.push({
          stressValues: [temp, rh, volt],
          failures: [eta * 0.6, eta * 0.95, eta * 1.3],
          censored: [],
          intervals: [],
        });
      }
    }
  }
  const specs = [
    { name: '온도(°C)', type: 'reciprocal_k', useVal: 30 },
    { name: '습도(%RH)', type: 'log', useVal: 50 },
    { name: '전압(V)', type: 'log', useVal: 5 },
  ];
  const rW = fitALT(groups, specs, { distribution: 'weibull', confidence: 0.95 });
  const rLN = fitALT(groups, specs, { distribution: 'lognormal', confidence: 0.95 });
  const rateW = computeReliabilityRates(rW.useCondition.cdf, '시간', 8760);
  const rateLN = computeReliabilityRates(rLN.useCondition.cdf, '시간', 8760);
  ok('ALT-GLL3: useCondition.cdf works for Weibull & Lognormal and disambiguates n₁/n₂',
    typeof rW.useCondition.cdf === 'function' &&
    typeof rLN.useCondition.cdf === 'function' &&
    rateW !== null && Number.isFinite(rateW.ppm) &&
    rateLN !== null && Number.isFinite(rateLN.ppm) &&
    rW.stressParameters[1].shortLabel === 'n₁' && rW.stressParameters[1].latexSymbol === 'n_1' &&
    rW.stressParameters[2].shortLabel === 'n₂' && rW.stressParameters[2].latexSymbol === 'n_2',
    JSON.stringify({ sp: rW.stressParameters.map(s => s.shortLabel), rateW, rateLN })
  );
});

// ── Phase 1 (v3.0) Burn-in Optimization E2E ──
runScenario('BI-Infant-And-Mixture', () => {
  const inf = analyzeLife([
    { time: 5, event: 'F', count: 1 }, { time: 15, event: 'F', count: 1 }, { time: 35, event: 'F', count: 1 },
    { time: 70, event: 'F', count: 1 }, { time: 130, event: 'F', count: 1 }, { time: 220, event: 'F', count: 1 },
    { time: 360, event: 'F', count: 1 }, { time: 580, event: 'F', count: 1 }, { time: 900, event: 'F', count: 1 },
    { time: 1350, event: 'F', count: 1 }, { time: 2000, event: 'C', count: 20 },
  ], { distribution: 'weibull' });
  const biInf = optimizeBurnIn(inf, { warrantyPeriod: 2000, afBurnIn: 5, burnInCostPerUnitTime: 50, scrapCost: 50000, warrantyCost: 500000, targetFieldPpm: 200000 });
  const insInf = explainBurnIn(biInf, '시간');
  const mix = analyzeLife([
    { time: 12, event: 'F', count: 2 }, { time: 28, event: 'F', count: 3 }, { time: 45, event: 'F', count: 4 },
    { time: 75, event: 'F', count: 3 }, { time: 110, event: 'F', count: 2 },
    { time: 480, event: 'F', count: 2 }, { time: 560, event: 'F', count: 4 }, { time: 640, event: 'F', count: 6 },
    { time: 710, event: 'F', count: 5 }, { time: 780, event: 'F', count: 4 }, { time: 850, event: 'F', count: 3 }, { time: 940, event: 'F', count: 2 },
  ], { distribution: 'weibull_mixture' });
  const biMix = optimizeBurnIn(mix, { warrantyPeriod: 300, burnInCostPerUnitTime: 100, scrapCost: 50000, warrantyCost: 500000 });
  const insMix = explainBurnIn(biMix, '시간');
  ok('BI-Infant-And-Mixture: full chain valid & clean',
    biInf.eligible && biInf.optimal.tBurnIn > 0 && noBadTokens(insInf) &&
    biMix.eligible && biMix.optimal.tBurnIn > 0 && noBadTokens(insMix)
  );
});

// ── Phase 2 (v3.0) Destructive Degradation E2E ──
runScenario('DD-Single-Arrhenius-IPL-Peck', () => {
  const noise = [0.4, -0.3, 0.2, -0.5, 0.1, -0.2];
  const K_B = 8.617333262145e-5;
  const sData = [0, 250, 500, 750].flatMap((t, i) => [0, 1].map(k => ({ time: t, value: 100 - 0.04 * t + noise[(i * 2 + k) % 6] * 2 })));
  const rS = analyzeDestructiveDegradation(sData, { threshold: 60, direction: 'decreasing', stressSpecs: [] });
  const aData = [85, 105, 125].flatMap((temp) => {
    const rate = 3.147e6 * Math.exp(-0.6 / (K_B * (temp + 273.15)));
    return [0, 200, 400, 600].flatMap((t, i) => [0, 1].map(k => ({ stresses: [temp], time: t, value: 120 - rate * t + noise[(i * 2 + k) % 6] * 2 })));
  });
  const rA = analyzeDestructiveDegradation(aData, { threshold: 70, direction: 'decreasing', stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 55 }] });
  const iData = [10, 15, 20].flatMap((v) => {
    const rate = 9.612e-5 * Math.pow(v, 2.2);
    return [0, 200, 400, 600].flatMap((t, i) => [0, 1].map(k => ({ stresses: [v], time: t, value: 100 - rate * t + noise[(i * 2 + k) % 6] * 2 })));
  });
  const rI = analyzeDestructiveDegradation(iData, { threshold: 60, direction: 'decreasing', stressSpecs: [{ name: '전압', type: 'log', useVal: 5 }] });
  const pData = [65, 85].flatMap((temp) => [70, 85].flatMap((rh) => {
    const rate = 7.443e3 * Math.exp(-0.7 / (K_B * (temp + 273.15))) * Math.pow(rh, 2.5);
    return [0, 250, 500].flatMap((t, i) => [0, 1].map(k => ({ stresses: [temp, rh], time: t, value: 100 - rate * t + noise[(i * 2 + k) % 6] * 2 })));
  }));
  const rP = analyzeDestructiveDegradation(pData, { threshold: 60, direction: 'decreasing', stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 30 }, { name: '습도', type: 'log', useVal: 50 }] });
  const rLogN = analyzeDestructiveDegradation(aData, { threshold: 70, direction: 'decreasing', responseDist: 'lognormal', stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 55 }] });
  const allClean = [rS, rA, rI, rP, rLogN].every(res => res.bxLife?.B10?.estimate > 0 && noBadTokens(explainDestructiveDegradation(res, '시간')));
  ok('DD-Single-Arrhenius-IPL-Peck-Lognormal: all 5 modes valid & clean', allClean);
});

// ── Phase 3 (v3.0) System RBD E2E ──
runScenario('RBD-Mixed-And-Allocation', () => {
  const res = analyzeSystemRBD([
    { name: 'MCU', distribution: 'weibull', config: 'series', eta: 90000, beta: 1.8 },
    { name: 'Cap', distribution: 'weibull', config: 'parallel', n: 2, eta: 42000, beta: 2.2 },
    { name: 'Fan', distribution: 'weibull', config: 'k_of_n', n: 3, k: 2, eta: 36000, beta: 2.5 },
    { name: 'PSU', distribution: 'exponential', config: 'parallel', n: 2, mttf: 50000 },
    { name: 'Seal', distribution: 'lognormal', config: 'series', mu: 10.8, sigma: 0.5 },
  ], { missionTime: 10000, targetSysR: 0.90, allocationMethod: 'arinc' });
  const ins = explainSystemRBD(res, '시간');
  ok('RBD-Mixed-And-Allocation: valid R_sys, B10, MTTF, FIT, bottleneck & clean insight',
    res.rSysMission > 0 && res.rSysMission < 1 && res.bxLife.B10 > 0 && res.mttf > 0 && res.equivFitMission > 0 && noBadTokens(ins)
  );
});

// ── Phase 4 (v3.0) Crow-AMSAA Reliability Growth E2E ──
runScenario('RG-All-Modes-E2E', () => {
  const rTime = analyzeReliabilityGrowth([120, 290, 510, 820, 1250, 1800, 2480, 3260, 4190], {
    terminationType: 'time_terminated', totalTime: 5000, targetMTBF: 2000, confidence: 0.90,
  });
  const rFail = analyzeReliabilityGrowth([75, 190, 340, 580, 890, 1280, 1760, 2340, 3020, 3780, 4600], {
    terminationType: 'failure_terminated', targetMTBF: 2500, confidence: 0.90,
  });
  const rStag = analyzeReliabilityGrowth([480, 990, 1480, 2020, 2510, 3010, 3520, 4010, 4490], {
    terminationType: 'time_terminated', totalTime: 5000, targetMTBF: 2000, confidence: 0.90,
  });
  const rGrp = analyzeGroupedReliabilityGrowth([
    { start: 0, end: 500, failures: 4 }, { start: 500, end: 1000, failures: 3 },
    { start: 1000, end: 1500, failures: 2 }, { start: 1500, end: 2000, failures: 2 },
    { start: 2000, end: 2500, failures: 1 }, { start: 2500, end: 3000, failures: 1 },
  ], { targetMTBF: 2000, confidence: 0.90 });
  ok('RG-All-Modes-E2E: exact + failure + stagnant + grouped valid & clean insights',
    [rTime, rFail, rStag, rGrp].every(r => Number.isFinite(r.achievedMTBF) && r.achievedMTBF > 0 && noBadTokens(explainReliabilityGrowth(r, '시간')))
  );
});

runScenario('RBD-CCF-And-DD-Het-E2E', () => {
  const rbdCcf = analyzeSystemRBD([
    { name: 'MCU', distribution: 'weibull', config: 'series', eta: 90000, beta: 1.8 },
    { name: 'Cap', distribution: 'weibull', config: 'parallel', n: 2, eta: 42000, beta: 2.2, ccfBeta: 0.1 },
    { name: 'Fan', distribution: 'weibull', config: 'k_of_n', n: 3, k: 2, eta: 36000, beta: 2.5, ccfBeta: 0.05 },
  ], { missionTime: 10000, targetSysR: 0.90, allocationMethod: 'arinc' });
  const insRbd = explainSystemRBD(rbdCcf, '시간');
  const ddHet = analyzeDestructiveDegradation([
    { time: 0, value: 100 }, { time: 0, value: 100.5 }, { time: 0, value: 99.5 },
    { time: 200, value: 85 }, { time: 200, value: 88 }, { time: 200, value: 82 },
    { time: 400, value: 60 }, { time: 400, value: 72 }, { time: 400, value: 48 },
  ], { threshold: 30, direction: 'decreasing', responseDist: 'normal', stressSpecs: [] });
  const insDd = explainDestructiveDegradation(ddHet, '시간');
  ok('RBD-CCF-And-DD-Het-E2E: CCF flag & heteroscedasticity insight valid',
    rbdCcf.hasAnyCCF && noBadTokens(insRbd) && ddHet.heteroscedasticWarning && noBadTokens(insDd)
  );
});

console.log('\n==========================================');
console.log(`SMOKE E2E TOTAL: ${passed} PASSED, ${failed} FAILED`);
console.log('==========================================');
process.exit(failed === 0 ? 0 : 1);
