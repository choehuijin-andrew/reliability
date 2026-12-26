/**
 * sample-planning.js — 시료수 계획 및 ISO 2859-1 샘플링 엔진
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Meeker & Escobar (1998), Ch. 10 (Reliability Demonstration Tests)
 * Ref: MIL-HDBK-781A / IEC 61124 (Failure Rate Demonstration)
 * Ref: ISO 2859-1:1999 / MIL-STD-105E / ANSI/ASQ Z1.4 (Tables I, II-A, II-B, II-C)
 */

import { CONSTANTS } from '../core/constants.js';
import { binomialCDF, chi2PPF } from '../core/special-math.js';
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
  return Math.ceil(Math.log1p(-confidence) / Math.log(reliability));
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
    const enrichedPlans = plans.map(p => {
      if (p.effectiveN >= maxSampleSize) {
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
      const u = this.getSamplingPlan(maxUsedCode, p.aql, inspectionType, lotSize, normStd);
      return {
        ...p,
        unifiedPlan: {
          unifiedCode: u.usedCode,
          unifiedN: u.effectiveN,
          unifiedAc: u.ac,
          unifiedRe: u.re,
          unifiedMatchesMaxN: u.effectiveN === maxSampleSize,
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
      hasDifferentN,
      fullInspectionRequired,
      hasArrowShift,
    };
  },
};
