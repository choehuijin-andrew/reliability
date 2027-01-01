/**
 * alt-analysis.js — 가속 수명 시험 데이터 분석 (ALT 동시 MLE) 엔진
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Meeker & Escobar (1998), Statistical Methods for Reliability Data, Ch. 18 & 19
 * Ref: ReliaSoft ALTA v21 Reference Manual
 *
 * 핵심 개선 사항:
 *   1) 스트레스 중심화/스케일링(표준화)으로 Hessian 조건수 10^6 -> 10^1 정상화
 *   2) Jacobian 변환 J @ Cov_std @ J^T로 원래 파라미터 공분산·신뢰구간 정확 산출
 *   3) Weibull & Lognormal 동시 지원
 *   4) 온도 강제 제거: Arrhenius(단독), IPL(전압 단독), Coffin-Manson(ΔT 단독), 다차원 GLL 모두 지원
 */

import { CONSTANTS } from '../core/constants.js';
import { normalCDF, normalSF, normalPPF, chi2CDF } from '../core/special-math.js';
import {
  multiStartMinimize,
  centralHessian,
  invMatrix,
  solveLinear,
  matMul,
  matTranspose,
  cholesky,
} from '../core/optimizer.js';
import { Weibull, Lognormal, computeAICc, computeBIC } from '../core/distributions.js';
import { computeMedianRanks } from '../core/inference.js';

const K_B = CONSTANTS.BOLTZMANN_EV;
const K_OFF = CONSTANTS.KELVIN_OFFSET;
const LOG2PI = Math.log(2 * Math.PI);

/**
 * 스트레스 원시값을 선형화 공간으로 변환
 * - reciprocal_k: 1000 / (T_C + 273.15)  (스케일 1000/K로 수치 안정성 확보)
 * - log:          ln(S)
 * - linear:       S
 * - reciprocal:   1 / S
 */
export function transformStressValue(raw, type) {
  const v = Number(raw);
  if (!Number.isFinite(v)) throw new Error(`유효하지 않은 스트레스 값: ${raw}`);
  switch (type) {
    case 'reciprocal_k': {
      const tk = v + K_OFF;
      if (tk <= 0) throw new Error(`온도는 -273.15°C보다 높아야 합니다 (입력값: ${v}).`);
      return 1000 / tk;
    }
    case 'log':
      if (v <= 0) throw new Error(`로그 변환 스트레스는 0보다 커야 합니다 (입력값: ${v}).`);
      return Math.log(v);
    case 'linear':
      return v;
    case 'reciprocal':
      if (v === 0) throw new Error('역수 변환 스트레스는 0이 될 수 없습니다.');
      return 1 / v;
    default:
      throw new Error(`알 수 없는 스트레스 변환 유형: ${type}`);
  }
}

function arrMean(arr) {
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function arrStd(arr, mean) {
  if (arr.length < 2) return 1;
  const v = arr.reduce((s, x) => s + (x - mean) * (x - mean), 0) / arr.length;
  const sd = Math.sqrt(v);
  return sd > 1e-12 ? sd : 1;
}

function fitOLS(y, X) {
  const n = X.length;
  const p = X[0].length;
  const A = Array.from({ length: p }, () => new Array(p).fill(0));
  const b = new Array(p).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) {
      b[j] += X[i][j] * y[i];
      for (let k = 0; k < p; k++) A[j][k] += X[i][j] * X[i][k];
    }
  }
  return solveLinear(A, b);
}

/**
 * ALT 동시 MLE 적합
 *
 * @param {Array} rawGroups
 *   각 원소: { stressValues: number[], failures: number[], censored?: number[], count? }
 *   (호환용: temp_C, stress2 형태도 지원)
 * @param {Array} stressSpecs
 *   각 원소: { name: string, type: 'reciprocal_k'|'log'|'linear'|'reciprocal', useVal: number }
 * @param {Object} options
 *   { distribution: 'weibull'|'lognormal', confidence: 0.90 }
 */
export function fitALT(rawGroups, stressSpecs, options = {}) {
  const distribution = options.distribution ?? 'weibull';
  const confidence = options.confidence ?? 0.9;
  const isExp = distribution === 'exponential';
  const isWeibFam = distribution === 'weibull' || isExp;
  if (!['weibull', 'lognormal', 'exponential'].includes(distribution)) {
    throw new Error(`지원하지 않는 ALT 분포: ${distribution}`);
  }
  if (!Array.isArray(stressSpecs) || stressSpecs.length < 1) {
    throw new Error('최소 1개 이상의 스트레스 요인 정의가 필요합니다.');
  }
  if (confidence <= 0 || confidence >= 1) {
    throw new Error('신뢰수준은 0과 1 사이여야 합니다.');
  }

  const p = stressSpecs.length;
  const groups = [];
  let totalFailures = 0;
  let totalCensored = 0;
  let totalInterval = 0;
  let totalLeft = 0;

  for (const g of rawGroups || []) {
    let rawVals;
    if (Array.isArray(g.stressValues)) {
      rawVals = g.stressValues;
    } else if (g.temp_C !== undefined) {
      rawVals = p === 1 ? [g.temp_C] : [g.temp_C, ...(g.stress2 !== undefined ? [g.stress2] : [])];
    } else {
      continue;
    }
    if (rawVals.length < p) continue;

    const xVals = stressSpecs.map((spec, j) => transformStressValue(rawVals[j], spec.type));
    const failures = (g.failures || []).map(Number).filter(v => Number.isFinite(v) && v > 0);
    const censored = (g.censored || []).map(Number).filter(v => Number.isFinite(v) && v > 0);
    const intervals = [];
    const lefts = [];

    for (const iv of (g.intervals || [])) {
      const start = Number(iv.start);
      const end = Number(iv.end);
      const rawCnt = iv.count;
      const cnt = (rawCnt === undefined || rawCnt === null || rawCnt === '') ? 1 : Math.round(Number(rawCnt));
      if (!Number.isFinite(cnt) || cnt <= 0) continue;
      if (!Number.isFinite(start) || start < 0) continue;
      if (!Number.isFinite(end) || end === Infinity) {
        if (start > 0) {
          for (let k = 0; k < cnt; k++) censored.push(start);
        }
        continue;
      }
      if (end < start) continue;
      if (end === start) {
        if (start > 0) {
          for (let k = 0; k < cnt; k++) failures.push(start);
        }
        continue;
      }
      if (start === 0) {
        for (let k = 0; k < cnt; k++) lefts.push(end);
      } else {
        for (let k = 0; k < cnt; k++) intervals.push({ start, end });
      }
    }

    if (failures.length === 0 && censored.length === 0 && intervals.length === 0 && lefts.length === 0) continue;

    totalFailures += failures.length;
    totalCensored += censored.length;
    totalInterval += intervals.length;
    totalLeft += lefts.length;
    groups.push({
      rawStresses: rawVals.slice(0, p).map(Number),
      xVals,
      failures,
      censored,
      intervals,
      lefts,
    });
  }

  const totalEvents = totalFailures + totalInterval + totalLeft;
  if (groups.length < p + 1) {
    throw new Error(`동시 MLE 분석에는 최소 ${p + 1}개 이상의 서로 다른 스트레스 조건 그룹이 필요합니다 (현재: ${groups.length}개).`);
  }
  if (totalEvents < 2) {
    throw new Error('최소 2건 이상의 고장(또는 구간/좌측 관측중단 고장) 데이터가 필요합니다.');
  }

  // 스트레스별 평균·표준편차 계산 (관측치 가중치 기반 → 완벽한 조건수 확보)
  const xMeans = new Array(p).fill(0);
  const xScales = new Array(p).fill(1);
  for (let j = 0; j < p; j++) {
    const weighted = [];
    for (const g of groups) {
      const cnt = g.failures.length + g.censored.length + g.intervals.length + g.lefts.length;
      for (let k = 0; k < cnt; k++) weighted.push(g.xVals[j]);
    }
    xMeans[j] = arrMean(weighted);
    const rawVar = weighted.reduce((s, x) => s + (x - xMeans[j]) * (x - xMeans[j]), 0) / weighted.length;
    const rawSd = Math.sqrt(rawVar);
    if (rawSd <= 1e-12) {
      throw new Error(`스트레스 요인 "${stressSpecs[j].name}"의 조건이 단일 값뿐이어서 가속 효과를 추정할 수 없습니다. 최소 2개 이상의 서로 다른 수준을 입력하세요.`);
    }
    xScales[j] = rawSd;
  }

  // 표준화된 설계 변수 z_ij = (x_ij - mean_j) / scale_j
  for (const g of groups) {
    g.zVals = g.xVals.map((xj, j) => (xj - xMeans[j]) / xScales[j]);
  }

  // OLS 초기값 (정확 고장 + 구간 중점 + 좌측 중점 기반)
  const yOLS = [];
  const XOLS = [];
  for (const g of groups) {
    const pseudoTimes = [
      ...g.failures,
      ...g.intervals.map(iv => 0.5 * (iv.start + iv.end)),
      ...g.lefts.map(end => Math.max(end * 0.5, 1e-6)),
    ];
    const pool = pseudoTimes.length > 0 ? pseudoTimes : g.censored;
    for (const t of pool) {
      yOLS.push(Math.log(t));
      XOLS.push([1, ...g.zVals]);
    }
  }
  const olsCoefs = fitOLS(yOLS, XOLS) || [arrMean(yOLS), ...new Array(p).fill(0)];

  // 표준화된 목적함수: params = [lnShape, c0, c1, ..., cp]
  // Weibull:   ln(eta) = c0 + Σ c_j z_j, shape = beta
  // Lognormal: mu      = c0 + Σ c_j z_j, shape = sigma
  // 모든 GLL 모델(단일/다요인)에 4종 관측중단(정확/우측/좌측/구간) 동일 적용
  // 단일 그룹 음의 로그우도 헬퍼 (Full / Reduced / Common-β / Free-β 공용)
  const evalGroupNLL = (g, lnShape, loc) => {
    if (!Number.isFinite(loc) || loc > 50 || loc < -50) return 1e30;
    const shape = Math.exp(lnShape);
    let nll = 0;
    if (isWeibFam) {
      const lnEta = loc;
      const beta = shape;
      for (const t of g.failures) {
        const lnz = Math.log(t) - lnEta;
        const u = beta * lnz;
        if (u > 700) return 1e30;
        const h = u < -700 ? 0 : Math.exp(u);
        nll -= lnShape - lnEta + (beta - 1) * lnz - h;
      }
      for (const t of g.censored) {
        const u = beta * (Math.log(t) - lnEta);
        if (u > 700) return 1e30;
        nll += u < -700 ? 0 : Math.exp(u);
      }
      for (const end of g.lefts) {
        const u = beta * (Math.log(end) - lnEta);
        const h = u > 700 ? Infinity : (u < -700 ? 0 : Math.exp(u));
        const pEvt = h === Infinity ? 1 : -Math.expm1(-h);
        nll -= Math.log(Math.max(pEvt, 1e-300));
      }
      for (const iv of g.intervals) {
        const u1 = beta * (Math.log(iv.start) - lnEta);
        const u2 = beta * (Math.log(iv.end) - lnEta);
        const h1 = u1 > 700 ? Infinity : (u1 < -700 ? 0 : Math.exp(u1));
        const h2 = u2 > 700 ? Infinity : (u2 < -700 ? 0 : Math.exp(u2));
        const s1 = h1 === Infinity ? 0 : Math.exp(-h1);
        const s2 = h2 === Infinity ? 0 : Math.exp(-h2);
        nll -= Math.log(Math.max(s1 - s2, 1e-300));
      }
    } else {
      const mu = loc;
      const sigma = shape;
      for (const t of g.failures) {
        const lnT = Math.log(t);
        const z = (lnT - mu) / sigma;
        nll -= -lnT - lnShape - 0.5 * (LOG2PI + z * z);
      }
      for (const t of g.censored) {
        const z = (Math.log(t) - mu) / sigma;
        nll -= Math.log(Math.max(normalSF(z), 1e-300));
      }
      for (const end of g.lefts) {
        const z = (Math.log(end) - mu) / sigma;
        nll -= Math.log(Math.max(normalCDF(z), 1e-300));
      }
      for (const iv of g.intervals) {
        const z1 = (Math.log(iv.start) - mu) / sigma;
        const z2 = (Math.log(iv.end) - mu) / sigma;
        nll -= Math.log(Math.max(normalCDF(z2) - normalCDF(z1), 1e-300));
      }
    }
    return Number.isFinite(nll) ? nll : 1e30;
  };

  const negLLStd = (params) => {
    const lnShape = params[0];
    if (lnShape < -6 || lnShape > 6) return 1e30;
    const c0 = params[1];
    let nll = 0;

    for (const g of groups) {
      let loc = c0;
      for (let j = 0; j < p; j++) loc += params[j + 2] * g.zVals[j];
      nll += evalGroupNLL(g, lnShape, loc);
      if (!Number.isFinite(nll) || nll >= 1e29) return 1e30;
    }
    return nll;
  };

  const negLLExp = (locParams) => negLLStd([0, ...locParams]);
  const optObj = isExp ? negLLExp : negLLStd;
  const guesses = isExp
    ? [olsCoefs.slice(), [olsCoefs[0] + 0.5, ...olsCoefs.slice(1)]]
    : distribution === 'weibull'
    ? [
        [Math.log(1.5), ...olsCoefs],
        [Math.log(0.8), ...olsCoefs],
        [Math.log(3.0), ...olsCoefs],
      ]
    : [
        [Math.log(0.5), ...olsCoefs],
        [Math.log(1.0), ...olsCoefs],
        [Math.log(0.25), ...olsCoefs],
      ];

  const opt = multiStartMinimize(optObj, guesses, { maxIter: 500, nmMaxIter: 5000 + 1000 * p });
  if (!opt) throw new Error('ALT MLE 최적화에 수렴하지 못했습니다. 스트레스 조건 및 데이터를 확인하세요.');

  const lnShapeHat = isExp ? 0 : opt.x[0];
  const shapeHat = Math.exp(lnShapeHat);
  const c0Hat = isExp ? opt.x[0] : opt.x[1];
  const cHat = isExp ? opt.x.slice(1) : opt.x.slice(2); // 길이 p

  // 원래 파라미터로 역변환:
  // a_j = c_j / s_j,   a_0 = c_0 - Σ a_j * mean_j
  const aHat = cHat.map((cj, j) => cj / xScales[j]);
  const a0Hat = c0Hat - aHat.reduce((s, aj, j) => s + aj * xMeans[j], 0);

  // 표준화 공간에서 중앙차분 Hessian 계산 → 정확한 공분산 행렬 확보
  // Exponential은 패딩 전 (p+1)×(p+1) 행렬에 Cholesky 양정치 검증 후 row/col 0을 0으로 패딩
  const dim = p + 2;
  const Hraw = centralHessian(optObj, opt.x, 1e-5);
  const covRaw = invMatrix(Hraw);
  const validCovStd = Boolean(
    covRaw &&
    covRaw.every((row, i) => Number.isFinite(row[i]) && row[i] >= 0) &&
    cholesky(covRaw)
  );
  let covStd = null;
  if (validCovStd) {
    if (isExp) {
      covStd = Array.from({ length: dim }, () => new Array(dim).fill(0));
      for (let i = 0; i < p + 1; i++) {
        for (let j = 0; j < p + 1; j++) covStd[i + 1][j + 1] = covRaw[i][j];
      }
    } else {
      covStd = covRaw;
    }
  }
  let covOrig = null;
  let stdErrStd = new Array(dim).fill(null);
  let stdErrOrig = new Array(dim).fill(null);
  if (validCovStd) {
    stdErrStd = covStd.map((row, i) => Math.sqrt(Math.max(0, row[i])));
    const J = Array.from({ length: dim }, () => new Array(dim).fill(0));
    J[0][0] = 1; // lnShape
    J[1][1] = 1; // ∂a0/∂c0 = 1
    for (let j = 0; j < p; j++) {
      J[1][j + 2] = -xMeans[j] / xScales[j]; // ∂a0/∂c_j
      J[j + 2][j + 2] = 1 / xScales[j];      // ∂a_j/∂c_j
    }
    covOrig = matMul(matMul(J, covStd), matTranspose(J));
    stdErrOrig = covOrig.map((row, i) => Math.sqrt(Math.max(0, row[i])));
  }

  const z = normalPPF((1 + confidence) / 2);

  // 스트레스별 물리적 파라미터 해석 및 신뢰구간
  const stressParameters = stressSpecs.map((spec, j) => {
    const coef = aHat[j];
    const se = stdErrOrig[j + 2];
    const ciCoef = se !== null ? [coef - z * se, coef + z * se] : [null, null];

    if (spec.type === 'reciprocal_k') {
      // ln(eta) = ... + a_j * (1000 / T_K)  =>  a_j * 1000 = Ea / k_B
      const factor = 1000 * K_B;
      return {
        name: spec.name,
        type: spec.type,
        symbol: 'Ea',
        label: `${spec.name} 활성화 에너지 (Ea)`,
        unit: 'eV',
        coef,
        coefSE: se,
        value: coef * factor,
        se: se !== null ? se * factor : null,
        lower: ciCoef[0] !== null ? ciCoef[0] * factor : null,
        upper: ciCoef[1] !== null ? ciCoef[1] * factor : null,
      };
    }
    if (spec.type === 'log') {
      // ln(eta) = ... + a_j * ln(S)  =>  life ∝ S^(-n), n = -a_j
      return {
        name: spec.name,
        type: spec.type,
        symbol: 'n',
        label: `${spec.name} 가속 지수 (n)`,
        unit: '',
        coef,
        coefSE: se,
        value: -coef,
        se,
        lower: ciCoef[1] !== null ? -ciCoef[1] : null,
        upper: ciCoef[0] !== null ? -ciCoef[0] : null,
      };
    }
    if (spec.type === 'linear') {
      // ln(eta) = ... + a_j * S  =>  AF = exp(B * (S_s - S_u)), B = -a_j
      return {
        name: spec.name,
        type: spec.type,
        symbol: 'B',
        label: `${spec.name} 지수 가속계수 (B)`,
        unit: '',
        coef,
        coefSE: se,
        value: -coef,
        se,
        lower: ciCoef[1] !== null ? -ciCoef[1] : null,
        upper: ciCoef[0] !== null ? -ciCoef[0] : null,
      };
    }
    // reciprocal: ln(eta) = ... + a_j / S
    return {
      name: spec.name,
      type: spec.type,
      symbol: 'C',
      label: `${spec.name} 역수 계수 (C)`,
      unit: '',
      coef,
      coefSE: se,
      value: coef,
      se,
      lower: ciCoef[0],
      upper: ciCoef[1],
    };
  });

  // 동일 기호(n, B, C) 중복 시 아래첨자 인덱싱 (예: 3요인 GLL ALT의 습도 n₁, 전압 n₂)
  const symbolCounts = {};
  for (const sp of stressParameters) {
    symbolCounts[sp.symbol] = (symbolCounts[sp.symbol] || 0) + 1;
  }
  const symbolSeq = {};
  const SUBS = ['₁', '₂', '₃', '₄', '₅', '₆'];
  for (const sp of stressParameters) {
    if (symbolCounts[sp.symbol] > 1) {
      const idx = symbolSeq[sp.symbol] || 0;
      symbolSeq[sp.symbol] = idx + 1;
      const sub = SUBS[idx] || String(idx + 1);
      sp.shortLabel = `${sp.symbol}${sub}`;
      sp.latexSymbol = `${sp.symbol}_${idx + 1}`;
      sp.label = sp.label.replace(/\([^)]+\)\s*$/, `(${sp.shortLabel})`);
    } else {
      sp.shortLabel = sp.symbol;
      sp.latexSymbol = sp.symbol;
    }
  }

  // 사용 조건(useVal) 수명 예측 및 Delta Method CI (null/'' → 0 오인 방지)
  const hasUseVals = stressSpecs.every(s => s.useVal !== null && s.useVal !== '' && s.useVal !== undefined && Number.isFinite(Number(s.useVal)));
  let useCondition = null;
  if (hasUseVals) {
    const xUse = stressSpecs.map(s => transformStressValue(s.useVal, s.type));
    const zUse = xUse.map((xv, j) => (xv - xMeans[j]) / xScales[j]);
    let locUse = c0Hat;
    for (let j = 0; j < p; j++) locUse += cHat[j] * zUse[j];

    // Gradient of locUse wrt [lnShape, c0, c1, ..., cp]
    const gradLoc = [0, 1, ...zUse];
    const calcVar = (gVec) => {
      if (!validCovStd) return null;
      let v = 0;
      for (let i = 0; i < dim; i++) {
        for (let k = 0; k < dim; k++) v += gVec[i] * gVec[k] * covStd[i][k];
      }
      return Number.isFinite(v) ? Math.max(0, v) : null;
    };

    const varLoc = calcVar(gradLoc);
    const seLoc = varLoc !== null ? Math.sqrt(varLoc) : null;

    const bxLife = {};
    for (const frac of [0.01, 0.05, 0.1, 0.5]) {
      const key = `B${Math.round(frac * 100)}`;
      let qOffset, gVec;
      if (isWeibFam) {
        const logQ = Math.log(-Math.log1p(-frac));
        qOffset = logQ / shapeHat;
        // ln(t_Bx) = locUse + exp(-lnShape) * logQ (isExp일 때 covStd[0][0]=0이므로 gVec[0] 기여 0)
        gVec = [isExp ? 0 : -qOffset, 1, ...zUse];
      } else {
        const zp = normalPPF(frac);
        qOffset = shapeHat * zp;
        // ln(t_Bx) = locUse + exp(lnShape) * zp
        gVec = [qOffset, 1, ...zUse];
      }
      const lnTBx = locUse + qOffset;
      const vBx = calcVar(gVec);
      const seBx = vBx !== null ? Math.sqrt(vBx) : null;
      bxLife[key] = {
        estimate: Math.exp(lnTBx),
        lower: seBx !== null ? Math.exp(lnTBx - z * seBx) : null,
        upper: seBx !== null ? Math.exp(lnTBx + z * seBx) : null,
      };
    }

    const scaleUse = Math.exp(locUse);
    const mttf = isWeibFam
      ? Weibull.mttf(scaleUse, shapeHat)
      : Lognormal.mttf(locUse, shapeHat);

    useCondition = {
      useValues: stressSpecs.map(s => Number(s.useVal)),
      locationLog: locUse,
      etaOrMedian: scaleUse,
      etaOrMedianCI: seLoc !== null ? [Math.exp(locUse - z * seLoc), Math.exp(locUse + z * seLoc)] : [null, null],
      mttf,
      bxLife,
      cdf: (t) => (t <= 0 ? 0 : (isWeibFam ? Weibull.cdf(t, scaleUse, shapeHat) : Lognormal.cdf(t, locUse, shapeHat))),
      groupAFs: groups.map(g => {
        let locG = c0Hat;
        for (let j = 0; j < p; j++) locG += cHat[j] * g.zVals[j];
        return {
          rawStresses: g.rawStresses,
          scale: Math.exp(locG),
          af: Math.exp(locUse - locG),
          nFailures: g.failures.length,
          nCensored: g.censored.length,
          nInterval: g.intervals.length,
          nLeft: g.lefts.length,
        };
      }),
    };
  }

  const shapeSE = isExp ? 0 : stdErrStd[0];
  const shapeCI = isExp
    ? [1, 1]
    : (shapeSE !== null ? [shapeHat * Math.exp(-z * shapeSE), shapeHat * Math.exp(z * shapeSE)] : [null, null]);

  const firstThermal = stressParameters.find(sp => sp.type === 'reciprocal_k') || null;
  const llFull = -opt.fval;
  const alphaSig = Math.max(0.001, Math.min(0.2, 1 - confidence));

  // ── ALT 3대 통계적 유의성 검정 (Ref: Meeker & Escobar Ch. 18-19 / JMP Fit Life by X) ──
  // 1) 스트레스 인자별 유의성 검정 (Wald χ² + 요인 제외 축소 모델 LRT)
  const factorTests = stressParameters.map((sp, j) => {
    const waldZ = (sp.coefSE !== null && sp.coefSE > 0) ? sp.coef / sp.coefSE : null;
    const waldChi2 = waldZ !== null ? waldZ * waldZ : null;
    const pWald = waldZ !== null ? Math.max(0, Math.min(1, 2 * normalSF(Math.abs(waldZ)))) : null;
    let lrtStat = null;
    let pLRT = null;
    try {
      const keepIdxs = [];
      for (let k = 0; k < p; k++) if (k !== j) keepIdxs.push(k);
      const redNLL = isExp
        ? (th) => {
            const c0 = th[0];
            let sum = 0;
            for (const g of groups) {
              let loc = c0;
              for (let m = 0; m < keepIdxs.length; m++) loc += th[1 + m] * g.zVals[keepIdxs[m]];
              sum += evalGroupNLL(g, 0, loc);
              if (!Number.isFinite(sum) || sum >= 1e29) return 1e30;
            }
            return sum;
          }
        : (th) => {
            const lnSh = th[0];
            if (lnSh < -6 || lnSh > 6) return 1e30;
            const c0 = th[1];
            let sum = 0;
            for (const g of groups) {
              let loc = c0;
              for (let m = 0; m < keepIdxs.length; m++) loc += th[2 + m] * g.zVals[keepIdxs[m]];
              sum += evalGroupNLL(g, lnSh, loc);
              if (!Number.isFinite(sum) || sum >= 1e29) return 1e30;
            }
            return sum;
          };
      const initRed = isExp ? [c0Hat, ...keepIdxs.map(k => cHat[k])] : [lnShapeHat, c0Hat, ...keepIdxs.map(k => cHat[k])];
      const redOpt = multiStartMinimize(redNLL, [initRed], { maxIter: 250, nmMaxIter: 2000 + 500 * keepIdxs.length });
      if (redOpt && Number.isFinite(redOpt.fval) && redOpt.fval < 1e20) {
        const llRed = -redOpt.fval;
        lrtStat = Math.max(0, 2 * (llFull - llRed));
        pLRT = Math.max(0, Math.min(1, 1 - chi2CDF(lrtStat, 1)));
      }
    } catch {
      lrtStat = null;
      pLRT = null;
    }
    const pValue = pLRT ?? pWald;
    const significant = pValue !== null ? pValue < alphaSig : null;
    sp.waldChi2 = waldChi2;
    sp.pWald = pWald;
    sp.lrtStat = lrtStat;
    sp.pLRT = pLRT;
    sp.pValue = pValue;
    sp.significant = significant;
    return {
      name: sp.name,
      label: sp.label,
      shortLabel: sp.shortLabel || sp.symbol,
      value: sp.value,
      unit: sp.unit,
      se: sp.se,
      lower: sp.lower,
      upper: sp.upper,
      waldChi2,
      pWald,
      lrtStat,
      pLRT,
      pValue,
      significant,
    };
  });

  // 공통 형상모수 · 자유 위치모수 모델 적합 헬퍼 (평행성 & Lack-of-Fit 공용)
  const fitCommonShapeFreeLoc = (targetGroups) => {
    const G = targetGroups.length;
    const initLocs = targetGroups.map(g => {
      let loc = c0Hat;
      for (let j = 0; j < p; j++) loc += cHat[j] * g.zVals[j];
      return loc;
    });
    if (isExp) {
      const objExp = (th) => {
        let sum = 0;
        for (let gi = 0; gi < G; gi++) {
          sum += evalGroupNLL(targetGroups[gi], 0, th[gi]);
          if (!Number.isFinite(sum) || sum >= 1e29) return 1e30;
        }
        return sum;
      };
      const resE = multiStartMinimize(objExp, [initLocs], {
        maxIter: 260,
        nmMaxIter: Math.min(8000, 2200 + 800 * G),
      });
      if (!resE || !Number.isFinite(resE.fval) || resE.fval >= 1e20) return null;
      return { ll: -resE.fval, shape: 1, locs: resE.x.slice() };
    }
    const obj = (th) => {
      const lnSh = th[0];
      if (lnSh < -6 || lnSh > 6) return 1e30;
      let sum = 0;
      for (let gi = 0; gi < G; gi++) {
        sum += evalGroupNLL(targetGroups[gi], lnSh, th[1 + gi]);
        if (!Number.isFinite(sum) || sum >= 1e29) return 1e30;
      }
      return sum;
    };
    const res = multiStartMinimize(obj, [[lnShapeHat, ...initLocs]], {
      maxIter: 260,
      nmMaxIter: Math.min(8000, 2200 + 800 * G),
    });
    if (!res || !Number.isFinite(res.fval) || res.fval >= 1e20) return null;
    return { ll: -res.fval, shape: Math.exp(res.x[0]), locs: res.x.slice(1) };
  };

  // 2) 형상모수 평행성 검정 (Common β/σ vs Free β_j/σ_j LRT)
  const eligGroups = groups.filter(g => (g.failures.length + g.intervals.length + g.lefts.length) >= 2);
  let parallelism = isExp
    ? { available: false, reason: 'Exponential 1P는 형상모수 β = 1로 고정된 모델입니다. β 평행성은 Weibull 2P로 확인하세요.', groupShapes: [] }
    : { available: false, reason: '개별 형상모수 추정이 가능한 스트레스 수준(고장 ≥ 2건)이 2개 미만입니다.', groupShapes: [] };
  if (!isExp && eligGroups.length >= 2) {
    let llFree = 0;
    let freeOk = true;
    const groupShapes = [];
    for (const g of eligGroups) {
      let initLoc = c0Hat;
      for (let j = 0; j < p; j++) initLoc += cHat[j] * g.zVals[j];
      const gObj = (th) => {
        if (th[0] < -6 || th[0] > 6) return 1e30;
        return evalGroupNLL(g, th[0], th[1]);
      };
      const gOpt = multiStartMinimize(gObj, [
        [lnShapeHat, initLoc],
        [Math.log(distribution === 'weibull' ? 1.5 : 0.5), initLoc],
      ], { maxIter: 200, nmMaxIter: 1800 });
      if (!gOpt || !Number.isFinite(gOpt.fval) || gOpt.fval >= 1e20) {
        freeOk = false;
        break;
      }
      llFree += -gOpt.fval;
      groupShapes.push({
        label: g.rawStresses.join(' / '),
        shape: Math.exp(gOpt.x[0]),
        loc: gOpt.x[1],
        nFailures: g.failures.length + g.intervals.length + g.lefts.length,
      });
    }
    const commonElig = freeOk ? fitCommonShapeFreeLoc(eligGroups) : null;
    if (freeOk && commonElig) {
      const dfPar = eligGroups.length - 1;
      const statPar = Math.max(0, 2 * (llFree - commonElig.ll));
      const pPar = Math.max(0, Math.min(1, 1 - chi2CDF(statPar, dfPar)));
      const minGroupFailures = Math.min(...groupShapes.map(gs => gs.nFailures));
      parallelism = {
        available: true,
        stat: statPar,
        df: dfPar,
        pValue: pPar,
        llCommon: commonElig.ll,
        llFree,
        commonShape: commonElig.shape,
        suspectMechanismShift: pPar < 0.05,
        minGroupFailures,
        lowPower: minGroupFailures < 3,
        groupShapes,
      };
    } else {
      parallelism = {
        available: false,
        reason: '일부 스트레스 수준의 개별 2모수 MLE가 수렴하지 않아 평행성 검정을 생략했습니다.',
        groupShapes,
      };
    }
  }

  // 3) 가속 모델 적합도 검정 (Lack-of-Fit LRT: 직선 가속식 vs 수준별 자유 위치모수)
  const dfLof = groups.length - (p + 1);
  let lackOfFit;
  if (dfLof <= 0) {
    lackOfFit = {
      available: false,
      df: 0,
      reason: `스트레스 수준 조합 수(${groups.length})가 모형 파라미터 수(${p + 1}) 이하(포화 모델)여서 Lack-of-Fit 검정이 불가합니다.`,
    };
  } else {
    const commonAll = (eligGroups.length === groups.length && parallelism.available)
      ? { ll: parallelism.llCommon }
      : fitCommonShapeFreeLoc(groups);
    if (commonAll) {
      const statLof = Math.max(0, 2 * (commonAll.ll - llFull));
      const pLof = Math.max(0, Math.min(1, 1 - chi2CDF(statLof, dfLof)));
      lackOfFit = {
        available: true,
        stat: statLof,
        df: dfLof,
        pValue: pLof,
        llModel: llFull,
        llFreeLoc: commonAll.ll,
        lackOfFitDetected: pLof < 0.05,
      };
    } else {
      lackOfFit = {
        available: false,
        df: dfLof,
        reason: '자유 위치모수 기준 모형이 수렴하지 않아 Lack-of-Fit 검정을 생략했습니다.',
      };
    }
  }

  // 4) Minitab식 스트레스 수준별 확률지 데이터 (Median Ranks + 공통 β 평행선 + 개별 β_j 선)
  const probPlotGroups = groups.map(g => {
    const obs = [];
    for (const t of g.failures) if (t > 0) obs.push({ type: 'exact', start: t, end: t, count: 1 });
    for (const t of g.censored) if (t > 0) obs.push({ type: 'right', start: t, end: Infinity, count: 1 });
    for (const iv of (g.intervals || [])) {
      if (Number.isFinite(iv.end) && iv.end > iv.start) {
        obs.push({ type: 'interval', start: Math.max(0, iv.start), end: iv.end, count: 1 });
      }
    }
    for (const end of (g.lefts || [])) {
      if (Number.isFinite(end) && end > 0) obs.push({ type: 'left', start: 0, end, count: 1 });
    }
    const mr = obs.length > 0 ? computeMedianRanks(obs) : { times: [], fValues: [] };
    let commonLoc = c0Hat;
    for (let j = 0; j < p; j++) commonLoc += cHat[j] * g.zVals[j];
    const label = g.rawStresses.join(' / ');
    const matched = (parallelism.groupShapes || []).find(gs => gs.label === label) || null;
    return {
      label,
      rawStresses: g.rawStresses.slice(),
      times: mr.times,
      fValues: mr.fValues,
      commonLoc,
      commonShape: shapeHat,
      freeShape: matched ? matched.shape : null,
      freeLoc: matched ? matched.loc : null,
      nFailures: g.failures.length + (g.intervals?.length || 0) + (g.lefts?.length || 0),
      nCensored: g.censored.length,
    };
  });

  const nTotalAll = totalFailures + totalCensored + totalInterval + totalLeft;
  const kParams = isExp ? (p + 1) : (p + 2);
  const aicc = computeAICc(llFull, kParams, nTotalAll);
  const bic = computeBIC(llFull, kParams, nTotalAll);

  // 표준화 잔차 진단 (정확 고장 시점 기준: Weibull/Exp=SEV 비대칭 분위수, Lognormal=표준정규 ±3)
  // SEV(0,1) 양측 0.27%(정규 ±3σ 등가) 경계: ln(-ln(0.99865)) = -6.61, ln(-ln(0.00135)) = +1.89
  const residBounds = isWeibFam ? { lower: -6.61, upper: 1.89 } : { lower: -3.0, upper: 3.0 };
  const residPoints = [];
  let maxAbsResid = 0;
  let outlierCount = 0;
  for (const g of groups) {
    let locG = c0Hat;
    for (let j = 0; j < p; j++) locG += cHat[j] * g.zVals[j];
    const predScale = Math.exp(locG);
    const label = g.rawStresses.join(' / ');
    for (const t of g.failures) {
      if (!Number.isFinite(t) || t <= 0) continue;
      const stdResid = isWeibFam ? shapeHat * (Math.log(t) - locG) : (Math.log(t) - locG) / shapeHat;
      if (!Number.isFinite(stdResid)) continue;
      const isOutlier = stdResid < residBounds.lower || stdResid > residBounds.upper;
      if (isOutlier) outlierCount++;
      maxAbsResid = Math.max(maxAbsResid, Math.abs(stdResid));
      residPoints.push({ label, time: t, predictedScale: predScale, stdResid, isOutlier });
    }
  }

  return {
    distribution,
    stressSpecs,
    a0: a0Hat,
    aCoefs: aHat,
    shape: shapeHat,
    shapeName: isWeibFam ? 'beta' : 'sigma',
    shapeCI,
    beta: isWeibFam ? shapeHat : null,
    sigma: distribution === 'lognormal' ? shapeHat : null,
    Ea: firstThermal?.value ?? null,
    EaSE: firstThermal?.se ?? null,
    EaCI: firstThermal ? [firstThermal.lower, firstThermal.upper] : [null, null],
    stressParameters,
    significance: { factorTests, parallelism, lackOfFit },
    residuals: { points: residPoints, outlierCount, maxAbsResid, bounds: residBounds },
    probPlotGroups,
    covStd,
    covOrig,
    ll: llFull,
    negLL: opt.fval,
    kParams,
    aicc,
    bic,
    minus2ll: -2 * llFull,
    confidence,
    useCondition,
    dataSummary: {
      nGroups: groups.length,
      nFailures: totalFailures,
      nCensored: totalCensored,
      nInterval: totalInterval,
      nLeft: totalLeft,
      nTotal: nTotalAll,
    },
    groups,
    // 표준화 정보 (재예측/차트용)
    scaling: { xMeans, xScales, c0: c0Hat, cCoefs: cHat },
  };
}

/**
 * 적합된 ALT 모델에서 임의 스트레스 조건의 수명·가속계수·고장확률 즉시 예측 (What-if)
 */
export function predictALTCondition(altResult, stressValues, evalTime = null) {
  if (!altResult || !Array.isArray(altResult.stressSpecs) || !Array.isArray(stressValues)) return null;
  const specs = altResult.stressSpecs;
  if (stressValues.length !== specs.length) return null;
  let loc = altResult.a0;
  for (let j = 0; j < specs.length; j++) {
    const val = Number(stressValues[j]);
    if (!Number.isFinite(val)) return null;
    const xVal = transformStressValue(val, specs[j].type);
    if (!Number.isFinite(xVal)) return null;
    loc += altResult.aCoefs[j] * xVal;
  }
  const scale = Math.exp(loc);
  const isWeibFam = altResult.distribution === 'weibull' || altResult.distribution === 'exponential';
  const shape = altResult.shape;
  const qFn = (prob) => isWeibFam ? Weibull.quantile(prob, scale, shape) : Lognormal.quantile(prob, loc, shape);
  const cdfFn = (t) => (t <= 0 ? 0 : (isWeibFam ? Weibull.cdf(t, scale, shape) : Lognormal.cdf(t, loc, shape)));
  const afVsUse = altResult.useCondition && Number.isFinite(altResult.useCondition.locationLog)
    ? Math.exp(altResult.useCondition.locationLog - loc)
    : null;
  const tEval = Number(evalTime);
  const hasEval = Number.isFinite(tEval) && tEval > 0;
  const fAtT = hasEval ? cdfFn(tEval) : null;
  return {
    stressValues: stressValues.map(Number),
    locationLog: loc,
    scale,
    afVsUse,
    b10: qFn(0.1),
    b50: qFn(0.5),
    evalTime: hasEval ? tEval : null,
    fAtT,
    rAtT: fAtT !== null ? 1 - fAtT : null,
  };
}

/**
 * ALT 수명 분포 3종 동시 적합 비교 (Weibull 2P / Lognormal 2P / Exponential 1P)
 * - AD 통계량은 다중 스트레스 ALT에서 단일 값으로 정의되지 않으므로 AICc 기준 정렬
 */
export function compareALTDistributions(rawGroups, stressSpecs, options = {}) {
  const requested = options.distribution ?? 'auto';
  const confidence = options.confidence ?? 0.9;
  const candidates = ['weibull', 'lognormal', 'exponential'];
  const resultsByDist = {};
  const comparison = [];
  let firstErr = null;

  for (const dist of candidates) {
    try {
      const res = fitALT(rawGroups, stressSpecs, { distribution: dist, confidence });
      resultsByDist[dist] = res;
      comparison.push({
        dist,
        aicc: res.aicc,
        bic: res.bic,
        minus2ll: res.minus2ll,
        ll: res.ll,
        shape: res.shape,
        shapeLabel: dist === 'lognormal' ? `σ = ${res.shape.toFixed(3)}` : (dist === 'exponential' ? 'β = 1 (고정)' : `β = ${res.shape.toFixed(3)}`),
        parallelismP: res.significance?.parallelism?.available ? res.significance.parallelism.pValue : null,
        b10: res.useCondition?.bxLife?.B10?.estimate ?? null,
        best: false,
      });
    } catch (e) {
      if (!firstErr) firstErr = e;
    }
  }

  if (comparison.length === 0) {
    throw firstErr || new Error('ALT 수명 분포 적합에 실패했습니다.');
  }

  comparison.sort((a, b) => {
    const va = Number.isFinite(a.aicc) ? a.aicc : Infinity;
    const vb = Number.isFinite(b.aicc) ? b.aicc : Infinity;
    return va - vb;
  });
  comparison[0].best = true;
  const bestDist = comparison[0].dist;
  const selectedDist = (requested !== 'auto' && resultsByDist[requested]) ? requested : bestDist;

  return {
    selected: resultsByDist[selectedDist],
    selectedDist,
    bestDist,
    comparison,
    resultsByDist,
  };
}
