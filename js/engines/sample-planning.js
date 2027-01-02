/**
 * sample-planning.js — 시료수 계획 및 ISO 2859-1 샘플링 엔진
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Meeker & Escobar (1998), Ch. 10 (Reliability Demonstration Tests)
 * Ref: MIL-HDBK-781A / IEC 61124 (Failure Rate Demonstration)
 * Ref: ISO 2859-1:1999 / MIL-STD-105E / ANSI/ASQ Z1.4 (Tables I, II-A, II-B, II-C)
 */

import { CONSTANTS } from '../core/constants.js';
import { binomialCDF, chi2PPF, logGamma, normalCDF, normalSF, normalPPF, regularizedBeta } from '../core/special-math.js';
import { brentq } from '../core/optimizer.js';

const MAX_N = CONSTANTS.MAX_SAMPLE_SEARCH;

function assertUnitOpen(val, name) {
  if (!Number.isFinite(val) || val <= 0 || val >= 1) {
    throw new Error(`${name}은(는) 0과 1 사이의 값이어야 합니다 (입력값: ${val}).`);
  }
}

function assertNonNegInt(val, name) {
  if (!Number.isInteger(val) || val < 0) {
    throw new Error(`${name}은(는) 0 이상의 정수여야 합니다 (입력값: ${val}).`);
  }
}

/**
 * 무고장 보증 시료수 (Success Run, c = 0)
 * n = ceil( ln(1 - C) / ln(R) )
 * Ref: Meeker & Escobar (1998), Eq. 10.12
 */
export function calculateSuccessRun(confidence, reliability) {
  assertUnitOpen(confidence, '신뢰수준(C)');
  assertUnitOpen(reliability, '목표 신뢰도(R)');
  return Math.ceil(Math.log1p(-confidence) / Math.log(reliability) - 1e-12);
}

/**
 * 이항분포 기반 최소 시료수 (허용 고장수 c >= 0) — 이진 탐색 O(log N)
 * P(X <= c | n, p = 1 - R) <= 1 - C
 * Ref: Meeker & Escobar (1998), Eq. 10.14
 */
export function calculateBinomialSampleSize(confidence, reliability, allowedFailures = 0) {
  assertUnitOpen(confidence, '신뢰수준(C)');
  assertUnitOpen(reliability, '목표 신뢰도(R)');
  assertNonNegInt(allowedFailures, '허용 고장수(c)');

  if (allowedFailures === 0) {
    return calculateSuccessRun(confidence, reliability);
  }

  const pFail = 1 - reliability;
  const target = 1 - confidence;

  let lo = allowedFailures + 1;
  let hi = Math.max(lo * 2, 16);
  while (hi < MAX_N && binomialCDF(allowedFailures, hi, pFail) > target) {
    hi = Math.min(hi * 2, MAX_N);
  }
  if (binomialCDF(allowedFailures, hi, pFail) > target) {
    return -1; // 탐색 한도 초과
  }

  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (binomialCDF(allowedFailures, mid, pFail) <= target) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * LTPD 기반 시료수 계산 (Exact Binomial + 참고용 Poisson 근사)
 * Ref: ISO 2859 / MIL-STD-1916
 */
export function calculateLTPD(ltpdPercent, betaPercent, allowedFailures = 0) {
  const p = ltpdPercent / 100;
  const beta = betaPercent / 100;
  assertUnitOpen(p, 'LTPD 허용 불량률(p)');
  assertUnitOpen(beta, '소비자 위험(β)');
  assertNonNegInt(allowedFailures, '허용 고장수(c)');

  const n = calculateBinomialSampleSize(1 - beta, 1 - p, allowedFailures);
  const df = 2 * (allowedFailures + 1);
  const chi2Val = chi2PPF(1 - beta, df);
  const nPoisson = Math.ceil(chi2Val / (2 * p));

  return { n, nPoisson, chi2Val, df, p, beta, method: 'exact_binomial' };
}

/**
 * 주어진 (n, c, β)에 대한 보장 LTPD 불량률(%) 역산 — Brent 근 탐색
 */
export function findLTPDForNC(n, c, beta = 0.10) {
  if (!Number.isInteger(n) || n <= 0) throw new Error('시료수(n)는 양의 정수여야 합니다.');
  assertNonNegInt(c, '허용 고장수(c)');
  assertUnitOpen(beta, '소비자 위험(β)');
  if (c >= n) return 100;

  const root = brentq(
    p => binomialCDF(c, n, p) - beta,
    1e-12,
    1 - 1e-12,
    1e-10,
    200
  );
  return root !== null ? root * 100 : NaN;
}

/**
 * 주어진 시료수(n), 허용 고장수(c), 신뢰수준(C)에서 보증 가능한 최소 신뢰도(R) 역산
 * Clopper-Pearson 단측 하한과 동일: P(X <= c | n, p = 1 - R) = 1 - C
 * c = 0: R = (1 - C)^(1/n), c > 0: Brent 근 탐색(findLTPDForNC)
 */
export function calculateBinomialReliability(confidence, n, allowedFailures = 0) {
  assertUnitOpen(confidence, '신뢰수준(C)');
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`시료수(n)는 1 이상의 정수여야 합니다 (입력값: ${n}).`);
  }
  assertNonNegInt(allowedFailures, '허용 고장수(c)');
  if (allowedFailures >= n) {
    return { reliability: 0, reliabilityPct: 0, maxDefectRate: 1, maxDefectPct: 100, n, allowedFailures, confidence };
  }
  let reliability;
  if (allowedFailures === 0) {
    reliability = Math.exp(Math.log1p(-confidence) / n);
  } else {
    const ltpdPct = findLTPDForNC(n, allowedFailures, 1 - confidence);
    reliability = Number.isFinite(ltpdPct) ? Math.max(0, Math.min(1, 1 - ltpdPct / 100)) : NaN;
  }
  const maxDefectRate = Number.isFinite(reliability) ? Math.max(0, Math.min(1, 1 - reliability)) : NaN;
  return {
    reliability,
    reliabilityPct: reliability * 100,
    maxDefectRate,
    maxDefectPct: maxDefectRate * 100,
    n,
    allowedFailures,
    confidence,
  };
}

/**
 * Weibull Bx 수명 보증 시료수 계산
 * - Type-I (비복원 고정시간 시험, 기본): Exact Binomial — 정밀
 * - Type-II / 복원 시험: χ² 근사 — 참고 및 비교용
 * Ref: Meeker & Escobar (1998), Section 10.4
 */
export function calculateWeibullBxSampleSize({
  beta,
  targetBxLife,
  bxPercent,
  testTime,
  confidence,
  allowedFailures = 0,
  testType = 'type1_binomial',
}) {
  if (!Number.isFinite(beta) || beta <= 0) throw new Error('형상모수(β)는 0보다 커야 합니다.');
  if (!Number.isFinite(targetBxLife) || targetBxLife <= 0) throw new Error('목표 Bx 수명은 0보다 커야 합니다.');
  if (!Number.isFinite(testTime) || testTime <= 0) throw new Error('시험 시간은 0보다 커야 합니다.');
  const x = bxPercent / 100;
  assertUnitOpen(x, 'Bx 고장률(%)');
  assertUnitOpen(confidence, '신뢰수준(C)');
  assertNonNegInt(allowedFailures, '허용 고장수(c)');

  const eta = targetBxLife / Math.pow(-Math.log1p(-x), 1 / beta);
  const cumHazard = Math.pow(testTime / eta, beta);
  const pTest = -Math.expm1(-cumHazard);
  const reliabilityAtTest = Math.exp(-cumHazard);

  const df = 2 * (allowedFailures + 1);
  const chi2Val = chi2PPF(confidence, df);
  const nChi2Approx = Math.max(allowedFailures + 1, Math.ceil(chi2Val / (2 * cumHazard)));
  const chi2ApproxWarning = testType === 'type2_chi2' && cumHazard > 0.2;

  let nExactBinomial;
  if (pTest >= 1 - 1e-15) {
    nExactBinomial = allowedFailures + 1;
  } else if (pTest <= 1e-15) {
    nExactBinomial = -1;
  } else {
    nExactBinomial = calculateBinomialSampleSize(confidence, reliabilityAtTest, allowedFailures);
  }

  const n = testType === 'type2_chi2' ? nChi2Approx : nExactBinomial;

  return {
    n,
    nExactBinomial,
    nChi2Approx,
    chi2ApproxWarning,
    eta,
    pTest,
    reliabilityAtTest,
    cumHazard,
    chi2Val,
    df,
    testType,
  };
}

/**
 * LTFR (Lot Tolerance Failure Rate) 시료수 계산 — 지수분포(고장률 일정) 가정
 * T_total >= χ²(C, 2(c+1)) / (2 * λ_target)
 * Ref: MIL-HDBK-781A / IEC 61124
 */
export function calculateLTFR({
  targetFR,
  testTime,
  confidence,
  allowedFailures = 0,
  frUnit = 'pct1kh',
}) {
  if (!Number.isFinite(targetFR) || targetFR <= 0) throw new Error('목표 고장률은 0보다 커야 합니다.');
  if (!Number.isFinite(testTime) || testTime <= 0) throw new Error('시험 시간은 0보다 커야 합니다.');
  assertUnitOpen(confidence, '신뢰수준(C)');
  assertNonNegInt(allowedFailures, '허용 고장수(c)');

  let lambda;
  switch (frUnit) {
    case 'pct1kh': lambda = targetFR * 1e-5; break; // %/1,000h
    case 'pct1h':  lambda = targetFR * 1e-2; break; // %/h
    case 'FIT':    lambda = targetFR * 1e-9; break; // failures / 10^9 h
    case 'perHour': lambda = targetFR; break;       // /h
    default: throw new Error(`지원하지 않는 고장률 단위: ${frUnit}`);
  }

  const df = 2 * (allowedFailures + 1);
  const chi2Val = chi2PPF(confidence, df);
  const totalTime = chi2Val / (2 * lambda);
  const n = Math.ceil(totalTime / testTime);
  const mtbf = 1 / lambda;

  return { n, totalTime, chi2Val, df, lambda, mtbf, frUnit };
}

/**
 * OC Curve (Operating Characteristic) 데이터 생성
 */
export function generateOCCurve(n, c, maxP = 0.5, points = 100) {
  const data = [];
  for (let i = 0; i <= points; i++) {
    const p = (maxP * i) / points;
    data.push({ p, pa: binomialCDF(c, n, p) });
  }
  return data;
}

/**
 * AOQ (Average Outgoing Quality) 곡선 및 AOQL (최대 평균 유출 불량률) 산출
 * - 불합격 로트 전수 선별 및 불량품 양품 교체(Rectifying Inspection) 전제
 * - 유한 로트 보정: AOQ(p) = Pa(p) * p * ((N - n) / N)
 */
export function calculateAOQCurve(n, c, lotSize = null, maxP = null, points = 120) {
  const nVal = Number(n);
  const cVal = Number(c);
  const hasLot = Number.isFinite(lotSize) && lotSize > 0;
  const finiteFactor = hasLot ? Math.max(0, (lotSize - nVal) / lotSize) : 1;
  const aoqFn = (p) => binomialCDF(cVal, nVal, p) * p * finiteFactor;

  let aoql = 0;
  let pAtAoql = 0;
  if (finiteFactor > 0 && nVal > 0) {
    const gridN = 500;
    let bestIdx = 0;
    let bestVal = -1;
    for (let i = 0; i <= gridN; i++) {
      const p = i / gridN;
      const v = aoqFn(p);
      if (v > bestVal) {
        bestVal = v;
        bestIdx = i;
      }
    }
    // 황금분할 탐색으로 피크 정밀화
    let a = Math.max(0, (bestIdx - 1) / gridN);
    let b = Math.min(1, (bestIdx + 1) / gridN);
    const phi = (Math.sqrt(5) - 1) / 2;
    let x1 = b - phi * (b - a);
    let x2 = a + phi * (b - a);
    let f1 = aoqFn(x1);
    let f2 = aoqFn(x2);
    for (let iter = 0; iter < 40; iter++) {
      if (f1 < f2) {
        a = x1; x1 = x2; f1 = f2;
        x2 = a + phi * (b - a); f2 = aoqFn(x2);
      } else {
        b = x2; x2 = x1; f2 = f1;
        x1 = b - phi * (b - a); f1 = aoqFn(x1);
      }
    }
    pAtAoql = 0.5 * (a + b);
    aoql = aoqFn(pAtAoql);
  }

  let effMaxP = maxP;
  if (!Number.isFinite(effMaxP) || effMaxP <= 0) {
    let ltpdRef = 0;
    try {
      ltpdRef = (nVal > 0 && cVal >= 0 && cVal < nVal) ? (findLTPDForNC(nVal, cVal, 0.05) / 100) : 0;
    } catch {
      ltpdRef = 0;
    }
    effMaxP = Math.min(1, Math.max(0.001, pAtAoql * 3.5, ltpdRef * 1.2));
  }

  const curve = [];
  for (let i = 0; i <= points; i++) {
    const p = (effMaxP * i) / points;
    const pa = binomialCDF(cVal, nVal, p);
    curve.push({ p, pa, aoq: pa * p * finiteFactor });
  }

  return {
    n: nVal,
    c: cVal,
    lotSize: hasLot ? lotSize : null,
    finiteFactor,
    aoql,
    aoqlPct: aoql * 100,
    pAtAoql,
    pAtAoqlPct: pAtAoql * 100,
    curve,
  };
}

/**
 * n-c 매트릭스 생성
 */
export function generateNCMatrix(confidence, reliability, maxC = 5) {
  const rows = [];
  for (let c = 0; c <= maxC; c++) {
    const n = calculateBinomialSampleSize(confidence, reliability, c);
    rows.push({ c, n });
  }
  return rows;
}

/**
 * Weibull Bx 트레이드오프 (시료수 vs 시험시간)
 */
export function generateBxTradeoff(params) {
  const data = [];
  const maxT = Math.max(
    params.targetBxLife * 1.2,
    (Number.isFinite(params.testTime) && params.testTime > 0 ? params.testTime : 0) * 1.2
  );
  const steps = 24;
  for (let i = 1; i <= steps; i++) {
    const tTest = (maxT * i) / steps;
    const res = calculateWeibullBxSampleSize({ ...params, testTime: tTest });
    if (res.n > 0 && res.n <= MAX_N) {
      data.push({ t: tTest, n: res.n });
    }
  }
  return data;
}

// ═══════════════════════════════════════════════════════════════
// ISO 2859-1:1989 / MIL-STD-105E / ANSI/ASQ Z1.4
// (Normal/Tightened는 ISO 2859-1:1999+와 동일, Reduced는 공백 규칙 유지)
// Table I (Code Letters) & Tables II-A / II-B / II-C (Single Sampling)
// Percent nonconforming AQL columns: 0.010 ~ 15 (17 cols)
// ═══════════════════════════════════════════════════════════════
const AQL_COLS = [
  0.01, 0.015, 0.025, 0.04, 0.065, 0.1, 0.15, 0.25, 0.4, 0.65,
  1.0, 1.5, 2.5, 4.0, 6.5, 10, 15,
];

const LETTERS_STD = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'N', 'P', 'Q', 'R'];
const LETTERS_TIGHT = [...LETTERS_STD, 'S'];

const SAMPLE_SIZES = {
  A: 2, B: 3, C: 5, D: 8, E: 13, F: 20, G: 32, H: 50,
  J: 80, K: 125, L: 200, M: 315, N: 500, P: 800, Q: 1250, R: 2000, S: 3150,
};

const SAMPLE_SIZES_REDUCED = {
  A: 2, B: 2, C: 2, D: 3, E: 5, F: 8, G: 13, H: 20,
  J: 32, K: 50, L: 80, M: 125, N: 200, P: 315, Q: 500, R: 800,
};

const CODE_LETTERS = [
  [2, 8,         { 'S-1': 'A', 'S-2': 'A', 'S-3': 'A', 'S-4': 'A', I: 'A', II: 'A', III: 'B' }],
  [9, 15,        { 'S-1': 'A', 'S-2': 'A', 'S-3': 'A', 'S-4': 'A', I: 'A', II: 'B', III: 'C' }],
  [16, 25,       { 'S-1': 'A', 'S-2': 'A', 'S-3': 'B', 'S-4': 'B', I: 'B', II: 'C', III: 'D' }],
  [26, 50,       { 'S-1': 'A', 'S-2': 'B', 'S-3': 'B', 'S-4': 'C', I: 'C', II: 'D', III: 'E' }],
  [51, 90,       { 'S-1': 'B', 'S-2': 'B', 'S-3': 'C', 'S-4': 'C', I: 'C', II: 'E', III: 'F' }],
  [91, 150,      { 'S-1': 'B', 'S-2': 'B', 'S-3': 'C', 'S-4': 'D', I: 'D', II: 'F', III: 'G' }],
  [151, 280,     { 'S-1': 'B', 'S-2': 'C', 'S-3': 'D', 'S-4': 'E', I: 'E', II: 'G', III: 'H' }],
  [281, 500,     { 'S-1': 'B', 'S-2': 'C', 'S-3': 'D', 'S-4': 'E', I: 'F', II: 'H', III: 'J' }],
  [501, 1200,    { 'S-1': 'C', 'S-2': 'C', 'S-3': 'E', 'S-4': 'F', I: 'G', II: 'J', III: 'K' }],
  [1201, 3200,   { 'S-1': 'C', 'S-2': 'D', 'S-3': 'E', 'S-4': 'G', I: 'H', II: 'K', III: 'L' }],
  [3201, 10000,  { 'S-1': 'C', 'S-2': 'D', 'S-3': 'F', 'S-4': 'G', I: 'J', II: 'L', III: 'M' }],
  [10001, 35000, { 'S-1': 'C', 'S-2': 'D', 'S-3': 'F', 'S-4': 'H', I: 'K', II: 'M', III: 'N' }],
  [35001, 150000,{ 'S-1': 'D', 'S-2': 'E', 'S-3': 'G', 'S-4': 'J', I: 'L', II: 'N', III: 'P' }],
  [150001,500000,{ 'S-1': 'D', 'S-2': 'E', 'S-3': 'G', 'S-4': 'J', I: 'M', II: 'P', III: 'Q' }],
  [500001, Infinity, { 'S-1': 'D', 'S-2': 'E', 'S-3': 'H', 'S-4': 'K', I: 'N', II: 'Q', III: 'R' }],
];

function buildTableNormal() {
  const diag = {
    14: [0, 1], 17: [1, 2], 18: [2, 3], 19: [3, 4], 20: [5, 6],
    21: [7, 8], 22: [10, 11], 23: [14, 15], 24: [21, 22],
  };
  const table = {};
  LETTERS_STD.forEach((ltr, r) => {
    const row = {};
    AQL_COLS.forEach((aql, c) => {
      const d = r + c;
      if (d < 14) row[String(aql)] = 'D';
      else if (d === 15) row[String(aql)] = r === 0 ? 'D' : 'U';
      else if (d === 16) row[String(aql)] = r === LETTERS_STD.length - 1 ? 'U' : 'D';
      else if (d > 24) row[String(aql)] = 'U';
      else row[String(aql)] = diag[d].slice();
    });
    table[ltr] = row;
  });
  return table;
}

function buildTableTightened() {
  // ISO 2859-1:1999 Table 2-B / ANSI/ASQ Z1.4 Table II-B (동일)
  // 0/1(d=15)과 1/2(d=18) 사이 두 화살표(d=16, 17)는 모두 'D'(↓); 단 R(0.015, d=16)만 'U'(↑)
  const diag = {
    15: [0, 1], 18: [1, 2], 19: [2, 3], 20: [3, 4], 21: [5, 6],
    22: [8, 9], 23: [12, 13], 24: [18, 19],
  };
  const rIdx = LETTERS_STD.length - 1; // 15 ('R')
  const sIdx = LETTERS_TIGHT.length - 1; // 16 ('S')
  const table = {};
  LETTERS_TIGHT.forEach((ltr, r) => {
    const row = {};
    AQL_COLS.forEach((aql, c) => {
      const d = r + c;
      if (r === sIdx) row[String(aql)] = d === 18 ? [1, 2] : 'U';
      else if (d < 15) row[String(aql)] = 'D';
      else if (d === 16) row[String(aql)] = r === rIdx ? 'U' : 'D';
      else if (d === 17) row[String(aql)] = 'D';
      else if (d > 24) row[String(aql)] = 'U';
      else row[String(aql)] = diag[d].slice();
    });
    table[ltr] = row;
  });
  return table;
}

function buildTableReducedISO1999() {
  // ISO 2859-1:1999 / KS Q ISO 2859-1 / JIS Z 9015-1:2006 Table 2-C
  // 공백 폐지(Re = Ac + 1), 0/1(d=14)과 1/2(d=18) 사이 3개 화살표 대각선(d=15, 16, 17)
  const diag = {
    14: [0, 1], 18: [1, 2], 19: [2, 3], 20: [3, 4],
    21: [4, 5], 22: [6, 7], 23: [8, 9], 24: [10, 11],
  };
  const lastRow = LETTERS_STD.length - 1; // 15 ('R')
  const table = {};
  LETTERS_STD.forEach((ltr, r) => {
    const row = {};
    AQL_COLS.forEach((aql, c) => {
      const d = r + c;
      if (d < 14) row[String(aql)] = 'D';
      else if (d === 15) row[String(aql)] = r === 0 ? 'D' : 'U';
      else if (d === 16) row[String(aql)] = r >= lastRow - 1 ? 'U' : 'D';
      else if (d === 17) row[String(aql)] = r === lastRow ? 'U' : 'D';
      else if (d > 24) row[String(aql)] = 'U';
      else row[String(aql)] = diag[d].slice();
    });
    table[ltr] = row;
  });
  return table;
}

function buildTableReducedZ14() {
  // MIL-STD-105E / ANSI/ASQ Z1.4 / ISO 2859-1:1989 Table II-C
  // gap rule: Ac < d < Re이면 합격하되 다음 로트부터 보통검사(Normal) 복귀
  const diag = {
    14: [0, 1], 17: [0, 2], 18: [1, 3], 19: [1, 4], 20: [2, 5],
    21: [3, 6], 22: [5, 8], 23: [7, 10], 24: [10, 13],
  };
  const table = {};
  LETTERS_STD.forEach((ltr, r) => {
    const row = {};
    AQL_COLS.forEach((aql, c) => {
      const d = r + c;
      if (d < 14) row[String(aql)] = 'D';
      else if (d === 15) row[String(aql)] = r === 0 ? 'D' : 'U';
      else if (d === 16) row[String(aql)] = r === LETTERS_STD.length - 1 ? 'U' : 'D';
      else if (d > 24) row[String(aql)] = 'U';
      else row[String(aql)] = diag[d].slice();
    });
    table[ltr] = row;
  });
  return table;
}

const PLANS_NORMAL = buildTableNormal();
const PLANS_TIGHTENED = buildTableTightened();
const PLANS_REDUCED_ISO1999 = buildTableReducedISO1999();
const PLANS_REDUCED_Z14 = buildTableReducedZ14();
const PLANS_REDUCED = PLANS_REDUCED_ISO1999;

export const AQLStandards = {
  CODE_LETTERS,
  SAMPLE_SIZES,
  SAMPLE_SIZES_REDUCED,
  AQL_VALUES: AQL_COLS,
  ALL_LETTERS: LETTERS_STD,
  ALL_LETTERS_TIGHT: LETTERS_TIGHT,
  PLANS_NORMAL,
  PLANS_TIGHTENED,
  PLANS_REDUCED,
  PLANS_REDUCED_ISO1999,
  PLANS_REDUCED_Z14,

  getLettersForType(inspType = 'Normal') {
    return inspType === 'Tightened' ? LETTERS_TIGHT : LETTERS_STD;
  },

  getSampleSize(ltr, inspType = 'Normal') {
    return inspType === 'Reduced'
      ? (SAMPLE_SIZES_REDUCED[ltr] || 0)
      : (SAMPLE_SIZES[ltr] || 0);
  },

  getTable(inspType = 'Normal', standard = 'iso1999') {
    if (inspType === 'Tightened') return PLANS_TIGHTENED;
    if (inspType === 'Reduced') {
      return standard === 'z14' ? PLANS_REDUCED_Z14 : PLANS_REDUCED_ISO1999;
    }
    return PLANS_NORMAL;
  },

  getCodeLetter(lotSize, level = 'II') {
    if (!Number.isFinite(lotSize) || lotSize < 2) {
      return { letter: 'A', range: '2 – 8' };
    }
    for (const [minL, maxL, map] of CODE_LETTERS) {
      if (lotSize >= minL && lotSize <= maxL) {
        return {
          letter: map[level] || 'A',
          range: maxL === Infinity
            ? `${minL.toLocaleString()}+`
            : `${minL.toLocaleString()} – ${maxL.toLocaleString()}`,
        };
      }
    }
    return { letter: 'R', range: '500,001+' };
  },

  getSamplingPlan(codeLetter, aql, inspectionType = 'Normal', lotSize = null, standard = 'iso1999') {
    const normStd = standard === 'z14' ? 'z14' : 'iso1999';
    const planTable = this.getTable(inspectionType, normStd);
    const letters = this.getLettersForType(inspectionType);
    const findKey = (row, v) => Object.keys(row).find(k => Math.abs(parseFloat(k) - v) < 1e-6) || null;

    if (!letters.includes(codeLetter)) {
      throw new Error(`유효하지 않은 코드 문자입니다: ${codeLetter}`);
    }

    const resolve = (ltr, dir, depth = 0) => {
      if (depth > 25) return null;
      const row = planTable[ltr];
      if (!row) return null;
      const key = findKey(row, aql);
      if (!key) return null;
      const cell = row[key];
      if (Array.isArray(cell)) {
        return { code: ltr, ac: cell[0], re: cell[1], arrowDir: dir };
      }
      const idx = letters.indexOf(ltr);
      const nextDir = dir || cell;
      if (cell === 'D' && idx < letters.length - 1) {
        return resolve(letters[idx + 1], nextDir, depth + 1);
      }
      if (cell === 'U' && idx > 0) {
        return resolve(letters[idx - 1], nextDir, depth + 1);
      }
      return null;
    };

    const resolved = resolve(codeLetter, null, 0);
    if (!resolved) {
      throw new Error(`해당 조건(코드=${codeLetter}, AQL=${aql}, 검사=${inspectionType})의 샘플링 계획이 존재하지 않습니다.`);
    }

    const n = this.getSampleSize(resolved.code, inspectionType);
    const fullInspectionRequired = lotSize !== null && Number.isFinite(lotSize) && n >= lotSize;
    const hasGap = resolved.re - resolved.ac > 1;
    const standardRef = inspectionType === 'Reduced' && normStd === 'z14'
      ? 'ANSI/ASQ Z1.4 / MIL-STD-105E (ISO 2859-1:1989, 공백 규칙)'
      : inspectionType === 'Reduced'
      ? 'ISO 2859-1:1999 / KS Q ISO 2859-1 (표 2-C, 공백 폐지)'
      : (normStd === 'z14' ? 'ANSI/ASQ Z1.4 / MIL-STD-105E' : 'ISO 2859-1:1999 / KS Q ISO 2859-1');

    return {
      n,
      effectiveN: fullInspectionRequired ? lotSize : n,
      ac: resolved.ac,
      re: resolved.re,
      code: codeLetter,
      usedCode: resolved.code,
      arrowDir: resolved.arrowDir,
      arrowPath: resolved.arrowDir ? `${codeLetter} → ${resolved.code}` : null,
      fullInspectionRequired,
      hasGap,
      gapNote: hasGap
        ? `불량 수가 ${resolved.ac + 1}~${resolved.re - 1}개이면 로트는 합격하되, 다음 로트부터 보통검사(Normal)로 복귀합니다. (ANSI/ASQ Z1.4 / MIL-STD-105E 기준)`
        : null,
      standard: normStd,
      standardRef,
    };
  },

  /**
   * 다중 결점(치명/중/경) AQL 동시 판정
   * Ref: ISO 2859-1 / ANSI/ASQ Z1.4 — Multiple AQLs inspected simultaneously on max(n)
   */
  getMultiDefectPlan(lotSize, level = 'II', defects = [], inspectionType = 'Normal', standard = 'iso1999') {
    const normStd = standard === 'z14' ? 'z14' : 'iso1999';
    if (!Number.isFinite(lotSize) || lotSize < 2) {
      throw new Error('로트 크기(N)는 2 이상의 정수여야 합니다.');
    }
    const validDefects = (defects || []).filter(d => d && Number.isFinite(Number(d.aql)) && Number(d.aql) > 0);
    if (validDefects.length === 0) {
      throw new Error('최소 1개 이상의 결점 등급 AQL을 선택하세요.');
    }
    const { letter, range } = this.getCodeLetter(lotSize, level);
    const plans = validDefects.map(d => {
      const aqlNum = Number(d.aql);
      const plan = this.getSamplingPlan(letter, aqlNum, inspectionType, lotSize, normStd);
      return {
        name: String(d.name || '결점').trim(),
        aql: aqlNum,
        ...plan,
      };
    });
    const maxSampleSize = Math.max(...plans.map(p => p.effectiveN));
    const hasDifferentN = new Set(plans.map(p => p.effectiveN)).size > 1;
    const maxPlan = plans.find(p => p.effectiveN === maxSampleSize) || plans[0];
    const maxUsedCode = maxPlan.usedCode;
    let unifiedLookupCode = maxUsedCode;
    if (maxPlan.n > lotSize) {
      const validCodes = this.getLettersForType(inspectionType).filter(c => this.getSampleSize(c, inspectionType) <= lotSize);
      unifiedLookupCode = validCodes.length > 0 ? validCodes[validCodes.length - 1] : 'A';
    }
    const enrichedPlans = plans.map(p => {
      if (p.effectiveN >= maxSampleSize && p.ac < maxSampleSize) {
        return {
          ...p,
          unifiedPlan: {
            unifiedCode: p.usedCode,
            unifiedN: p.effectiveN,
            unifiedAc: p.ac,
            unifiedRe: p.re,
            unifiedMatchesMaxN: true,
          },
        };
      }
      const u = this.getSamplingPlan(unifiedLookupCode, p.aql, inspectionType, lotSize, normStd);
      const rawAc = u.ac < maxSampleSize ? u.ac : Math.max(0, maxSampleSize - 1);
      const rawRe = u.ac < maxSampleSize
        ? (u.hasGap ? Math.max(rawAc + 1, u.re) : Math.max(rawAc + 1, Math.min(u.re, maxSampleSize)))
        : rawAc + 1;
      return {
        ...p,
        unifiedPlan: {
          unifiedCode: u.usedCode,
          unifiedN: u.effectiveN,
          unifiedAc: rawAc,
          unifiedRe: rawRe,
          unifiedMatchesMaxN: u.effectiveN === maxSampleSize && u.ac < maxSampleSize,
        },
      };
    });
    const fullInspectionRequired = enrichedPlans.some(p => p.fullInspectionRequired);
    const hasArrowShift = enrichedPlans.some(p => Boolean(p.arrowDir));
    return {
      lotSize,
      level,
      inspectionType,
      standard: normStd,
      code: letter,
      range,
      plans: enrichedPlans,
      maxSampleSize,
      maxUsedCode,
      unifiedLookupCode,
      hasDifferentN,
      fullInspectionRequired,
      hasArrowShift,
    };
  },
};

/**
 * 2-표본 불량률 유의성 검정 (A vs B)
 * - 상용(Minitab/JMP) 보수적 표준에 맞춰 양측 Fisher's Exact Test를 기본 주 판정으로 사용
 * - 초대형 표본(초기하 지지집합 > 50,000)에서만 Wald Z로 자동 폴백하며, 참고용 Wald Z p-value도 항상 병기
 */
export function compareTwoProportions({ x1, n1, x2, n2, confidence = 0.95 }) {
  const c1 = Math.round(Number(x1));
  const m1 = Math.round(Number(n1));
  const c2 = Math.round(Number(x2));
  const m2 = Math.round(Number(n2));
  if (!Number.isFinite(m1) || m1 < 1 || !Number.isFinite(m2) || m2 < 1) {
    throw new Error('표본 수(n₁, n₂)는 1 이상의 정수여야 합니다.');
  }
  if (!Number.isFinite(c1) || c1 < 0 || c1 > m1 || !Number.isFinite(c2) || c2 < 0 || c2 > m2) {
    throw new Error('불량 수(x₁, x₂)는 0 이상 표본 수 이하의 정수여야 합니다.');
  }
  assertUnitOpen(confidence, '신뢰수준(C)');

  const p1 = c1 / m1;
  const p2 = c2 / m2;
  const diff = p2 - p1; // 개선 B - 기존 A (음수면 개선)
  const pPool = (c1 + c2) / (m1 + m2);
  const sePool = Math.sqrt(pPool * (1 - pPool) * (1 / m1 + 1 / m2));
  const zStat = sePool > 0 ? diff / sePool : 0;
  const pWald = sePool > 0 ? Math.max(0, Math.min(1, 2 * normalSF(Math.abs(zStat)))) : 1;

  // Fisher's Exact Test (양측: 관측 확률 이하인 모든 표의 확률 합)
  const N = m1 + m2;
  const K = c1 + c2;
  const logHyperDen = logGamma(N + 1) - logGamma(m1 + 1) - logGamma(m2 + 1);
  const logHyperPMF = (k) =>
    logGamma(K + 1) - logGamma(k + 1) - logGamma(K - k + 1)
    + logGamma(N - K + 1) - logGamma(m1 - k + 1) - logGamma(m2 - (K - k) + 1)
    - logHyperDen;
  const kMin = Math.max(0, K - m2);
  const kMax = Math.min(m1, K);
  let pFisher = 1;
  let fisherComputed = false;
  if (kMax - kMin <= 50000) {
    const pObs = Math.exp(logHyperPMF(c1));
    let sumP = 0;
    for (let k = kMin; k <= kMax; k++) {
      const pk = Math.exp(logHyperPMF(k));
      if (pk <= pObs * (1 + 1e-12)) sumP += pk;
    }
    pFisher = Math.max(0, Math.min(1, sumP));
    fisherComputed = true;
  } else {
    pFisher = pWald;
  }

  const minExpected = Math.min(m1 * pPool, m1 * (1 - pPool), m2 * pPool, m2 * (1 - pPool));
  const useFisher = fisherComputed;
  const pValue = useFisher ? pFisher : pWald;
  const zCrit = normalPPF((1 + confidence) / 2);
  // Newcombe-Wilson (1998, Method 10) Score CI — 무불량(0/n vs 0/n)에서도 [0,0] 붕괴 방지
  const wilsonCI = (x, n) => {
    const p = x / n;
    const z2 = zCrit * zCrit;
    const denom = 1 + z2 / n;
    const center = (p + z2 / (2 * n)) / denom;
    const half = (zCrit * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
    return [Math.max(0, center - half), Math.min(1, center + half)];
  };
  const [l1, u1] = wilsonCI(c1, m1);
  const [l2, u2] = wilsonCI(c2, m2);
  const diffCI = [
    Math.max(-1, diff - Math.hypot(p2 - l2, u1 - p1)),
    Math.min(1, diff + Math.hypot(u2 - p2, p1 - l1)),
  ];

  // 사후 검정력(Observed Power) 및 80% 검정력 필요 시료수(n_80, 그룹당)
  let observedPower = null;
  let nPerGroupFor80 = null;
  if (Math.abs(diff) > 1e-9) {
    const seAlt = Math.sqrt(Math.max(0, (p1 * (1 - p1)) / m1 + (p2 * (1 - p2)) / m2));
    observedPower = seAlt > 0
      ? Math.max(0, Math.min(1,
          normalCDF((Math.abs(diff) - zCrit * sePool) / seAlt) +
          normalCDF((-Math.abs(diff) - zCrit * sePool) / seAlt)
        ))
      : (pValue < (1 - confidence) ? 1 : 0);
    const zBeta = normalPPF(0.8);
    const pBar = 0.5 * (p1 + p2);
    const term1 = zCrit * Math.sqrt(2 * pBar * (1 - pBar));
    const term2 = zBeta * Math.sqrt(Math.max(0, p1 * (1 - p1) + p2 * (1 - p2)));
    const rawN = Math.ceil(((term1 + term2) / Math.abs(diff)) ** 2);
    nPerGroupFor80 = Number.isFinite(rawN) ? Math.min(1e7, Math.max(1, rawN)) : null;
  }

  const relRisk = p1 > 0 ? p2 / p1 : null;
  const reductionPct = p1 > 0 ? ((p1 - p2) / p1) * 100 : null;
  const alpha = 1 - confidence;
  const significant = pValue < alpha;
  const verdict = !significant ? 'no_diff' : (diff < 0 ? 'improved' : 'worsened');

  return {
    x1: c1, n1: m1, x2: c2, n2: m2,
    p1, p2, diff, diffCI, diffCIMethod: 'newcombe_wilson',
    observedPower, nPerGroupFor80,
    relRisk, reductionPct,
    zStat, pWald, pFisher,
    pValue, methodUsed: useFisher ? 'fisher_exact' : 'wald_z',
    minExpected,
    significant, verdict, confidence,
  };
}

/**
 * 2-표본 불량률 검정에서 통계적 개선 유의(verdict === 'improved')를 만족하는 최대 허용 불량 수(x₂,max) 역산
 */
export function findMaxImprovedDefectCount({ x1, n1, n2, confidence = 0.95 }) {
  const c1 = Math.round(Number(x1));
  const m1 = Math.round(Number(n1));
  const m2 = Math.round(Number(n2));
  if (!Number.isFinite(m1) || m1 < 1 || !Number.isFinite(m2) || m2 < 1) {
    throw new Error('표본 수(n₁, n₂)는 1 이상의 정수여야 합니다.');
  }
  if (!Number.isFinite(c1) || c1 < 0 || c1 > m1) {
    throw new Error('기존 불량 수(x₁)는 0 이상 표본 수 이하의 정수여야 합니다.');
  }
  assertUnitOpen(confidence, '신뢰수준(C)');
  if (c1 === 0) {
    return { achievable: false, reason: 'zero_baseline', maxX2: null, maxRate: null, pAtZero: 1, pAtMax: null, methodUsed: 'fisher_exact' };
  }
  const r0 = compareTwoProportions({ x1: c1, n1: m1, x2: 0, n2: m2, confidence });
  if (r0.verdict !== 'improved') {
    return { achievable: false, reason: 'insufficient_sample', maxX2: null, maxRate: null, pAtZero: r0.pValue, pAtMax: null, methodUsed: r0.methodUsed };
  }
  let lo = 0;
  let hi = Math.min(m2, Math.floor((c1 / m1) * m2));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const rm = compareTwoProportions({ x1: c1, n1: m1, x2: mid, n2: m2, confidence });
    if (rm.verdict === 'improved') lo = mid;
    else hi = mid - 1;
  }
  const rAtMax = compareTwoProportions({ x1: c1, n1: m1, x2: lo, n2: m2, confidence });
  return {
    achievable: true,
    reason: null,
    maxX2: lo,
    maxRate: lo / m2,
    pAtZero: r0.pValue,
    pAtMax: rAtMax.pValue,
    methodUsed: rAtMax.methodUsed,
  };
}

/**
 * 2-표본 포아송 고장률(MTBF) 검정에서 통계적 개선 유의(verdict === 'improved')를 만족하는 최대 허용 고장 수(k₂,max) 역산
 */
export function findMaxImprovedFailureCount({ k1, T1, T2, confidence = 0.95 }) {
  const f1 = Math.round(Number(k1));
  const t1 = Number(T1);
  const t2 = Number(T2);
  if (!Number.isFinite(t1) || t1 <= 0 || !Number.isFinite(t2) || t2 <= 0) {
    throw new Error('총 누적 시험시간(T₁, T₂)은 0보다 커야 합니다.');
  }
  if (!Number.isFinite(f1) || f1 < 0) {
    throw new Error('기존 고장 건수(k₁)는 0 이상의 정수여야 합니다.');
  }
  assertUnitOpen(confidence, '신뢰수준(C)');
  if (f1 === 0) {
    return { achievable: false, reason: 'zero_baseline', maxK2: null, minMtbf: null, pAtZero: 1, pAtMax: null };
  }
  const r0 = compareTwoPoissonRates({ k1: f1, T1: t1, k2: 0, T2: t2, confidence });
  if (r0.verdict !== 'improved') {
    return { achievable: false, reason: 'insufficient_exposure', maxK2: null, minMtbf: null, pAtZero: r0.pExact, pAtMax: null };
  }
  let lo = 0;
  let hi = Math.max(0, Math.floor((f1 / t1) * t2));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const rm = compareTwoPoissonRates({ k1: f1, T1: t1, k2: mid, T2: t2, confidence });
    if (rm.verdict === 'improved') lo = mid;
    else hi = mid - 1;
  }
  const rAtMax = compareTwoPoissonRates({ k1: f1, T1: t1, k2: lo, T2: t2, confidence });
  return {
    achievable: true,
    reason: null,
    maxK2: lo,
    minMtbf: lo > 0 ? t2 / lo : Infinity,
    pAtZero: r0.pExact,
    pAtMax: rAtMax.pExact,
  };
}

/**
 * 2-표본 고장률(MTBF) 유의성 검정 (A vs B — Poisson Rate Test)
 * - 조건부 정확 이항 검정(Exact Conditional Binomial Test) + 정규 근사 Z-검정
 * - 고장률 비(λ2/λ1) 및 MTBF 배수(MTBF2/MTBF1) 정확 신뢰구간(Clopper-Pearson Beta 역함수)
 */
export function compareTwoPoissonRates({ k1, T1, k2, T2, confidence = 0.95 }) {
  const f1 = Math.round(Number(k1));
  const t1 = Number(T1);
  const f2 = Math.round(Number(k2));
  const t2 = Number(T2);
  if (!Number.isFinite(t1) || t1 <= 0 || !Number.isFinite(t2) || t2 <= 0) {
    throw new Error('총 누적 시험시간(T₁, T₂)은 0보다 커야 합니다.');
  }
  if (!Number.isFinite(f1) || f1 < 0 || !Number.isFinite(f2) || f2 < 0) {
    throw new Error('고장 건수(k₁, k₂)는 0 이상의 정수여야 합니다.');
  }
  assertUnitOpen(confidence, '신뢰수준(C)');

  const rate1 = f1 / t1;
  const rate2 = f2 / t2;
  const mtbf1 = f1 > 0 ? t1 / f1 : Infinity;
  const mtbf2 = f2 > 0 ? t2 / f2 : Infinity;
  const rateRatio = rate1 > 0 ? rate2 / rate1 : (rate2 === 0 ? 1 : Infinity);
  const mtbfRatio = (Number.isFinite(mtbf1) && Number.isFinite(mtbf2) && mtbf1 > 0) ? mtbf2 / mtbf1 : null;

  const K = f1 + f2;
  const pi0 = t2 / (t1 + t2); // H0 하에서 B에서 고장날 확률
  let pExact = 1;
  let pWald = 1;
  let zStat = 0;

  if (K > 0) {
    const pLo = binomialCDF(f2, K, pi0);
    const pHi = 1 - (f2 > 0 ? binomialCDF(f2 - 1, K, pi0) : 0);
    pExact = Math.max(0, Math.min(1, 2 * Math.min(pLo, pHi)));

    const lamPool = K / (t1 + t2);
    const se = Math.sqrt(lamPool * (1 / t1 + 1 / t2));
    zStat = se > 0 ? (rate2 - rate1) / se : 0;
    pWald = se > 0 ? Math.max(0, Math.min(1, 2 * normalSF(Math.abs(zStat)))) : 1;
  }

  // 정확한 Clopper-Pearson 신뢰구간 for π = (λ2·T2) / (λ1·T1 + λ2·T2) -> λ2/λ1 = (T1/T2) * π/(1-π)
  const alpha = 1 - confidence;
  const halfA = alpha / 2;
  const invBeta = (target, a, b) => brentq(x => regularizedBeta(x, a, b) - target, 1e-12, 1 - 1e-12, 1e-11, 200);
  let piLo = 0;
  let piHi = 1;
  if (K > 0) {
    piLo = f2 === 0 ? 0 : invBeta(halfA, f2, f1 + 1);
    piHi = f1 === 0 ? 1 : invBeta(1 - halfA, f2 + 1, f1);
  }
  const toRatio = (pi) => pi <= 0 ? 0 : (pi >= 1 ? Infinity : (t1 / t2) * (pi / (1 - pi)));
  const rateRatioCI = [toRatio(piLo), toRatio(piHi)];
  const mtbfRatioCI = [
    rateRatioCI[1] === Infinity ? 0 : (rateRatioCI[1] > 0 ? 1 / rateRatioCI[1] : Infinity),
    rateRatioCI[0] > 0 ? 1 / rateRatioCI[0] : Infinity,
  ];

  const significant = pExact < alpha;
  const verdict = !significant ? 'no_diff' : (rate2 < rate1 ? 'improved' : 'worsened');

  return {
    k1: f1, T1: t1, k2: f2, T2: t2,
    rate1, rate2, mtbf1, mtbf2,
    rateRatio, rateRatioCI,
    mtbfRatio, mtbfRatioCI,
    zStat, pWald, pExact,
    pValue: pExact,
    significant, verdict, confidence,
  };
}
