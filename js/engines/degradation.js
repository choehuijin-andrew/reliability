/**
 * degradation.js — 일반 열화 분석 및 가속열화시험(ADT) 분석 엔진
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Meeker & Escobar (1998), Ch. 21 (Degradation Data, Models, and Data Analysis)
 * Ref: Nelson (1990), Accelerated Testing, Ch. 11
 *
 * 핵심 개선 사항:
 *   1) Lloyd-Lipow / Gompertz 등 감소형 기저함수의 증가 열화 방향성 판정 오류 수정 (도함수 기반)
 *   2) ADT 개별 시료 기반 Arrhenius OLS(표본수 가중 효과 자동 반영) + Student-t Ea 신뢰구간
 *   3) ADT 전 경로(linear / exponential / sqrt)에서 시료별 물리 AF 외삽(b_i / AF_i) 적용 → 분산 소멸 버그 제거
 *   4) 가상 수명 분포 적합에 LifeAnalysis 엔진 재사용 (Weibull & Lognormal + Fisher CI)
 */

import { CONSTANTS } from '../core/constants.js';
import { tPPF, tCDF, chi2CDF, fSF, normalCDF, normalSF, normalPPF } from '../core/special-math.js';
import { solveLinear, invMatrix, cholesky, multiStartMinimize, centralHessian } from '../core/optimizer.js';
import { Weibull } from '../core/distributions.js';
import { transformStressValue } from './alt-analysis.js';
import { analyze as analyzeLife, customCalculate as customCalcLife } from './life-analysis.js';

function createMulberry32(seed = 20260401) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleStdNormal(rng) {
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function sampleChi2(df, rng) {
  const k = Math.max(1, Number(df) || 1);
  if (k <= 50 && Number.isInteger(k)) {
    let s = 0;
    for (let i = 0; i < k; i++) {
      const z = sampleStdNormal(rng);
      s += z * z;
    }
    return s;
  }
  // Wilson-Hilferty 근사 (자유도 > 50 또는 비정수)
  const z = sampleStdNormal(rng);
  const c = 2 / (9 * k);
  const t = 1 - c + z * Math.sqrt(c);
  return Math.max(1e-12, k * Math.pow(Math.max(0.01, t), 3));
}

function quantileArr(sorted, q) {
  if (!sorted.length) return null;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo]);
}

/**
 * Koenker Studentized Breusch-Pagan 이분산성 검정
 * H0: 등분산 (Var(e_i) = const) vs H1: 이분산 (LM = n * R²_aux ~ χ²_q)
 */
function computeBreuschPaganTest(residuals, designRows) {
  const n = residuals.length;
  if (!Array.isArray(designRows) || designRows.length !== n || n < 6) {
    return { available: false, stat: null, df: 0, pValue: null, significant: false };
  }
  const m = designRows[0].length;
  const df = m - 1;
  if (df < 1 || n <= m) {
    return { available: false, stat: null, df: 0, pValue: null, significant: false };
  }
  const ySq = residuals.map(r => r * r);
  const yBar = ySq.reduce((s, v) => s + v, 0) / n;
  const ssTot = ySq.reduce((s, v) => s + (v - yBar) ** 2, 0);
  if (ssTot <= 1e-24) {
    return { available: true, stat: 0, df, pValue: 1, significant: false };
  }
  const XtX = Array.from({ length: m }, () => new Array(m).fill(0));
  const Xty = new Array(m).fill(0);
  for (let i = 0; i < n; i++) {
    for (let r = 0; r < m; r++) {
      Xty[r] += designRows[i][r] * ySq[i];
      for (let c = 0; c < m; c++) XtX[r][c] += designRows[i][r] * designRows[i][c];
    }
  }
  const beta = solveLinear(XtX, Xty);
  if (!beta || !beta.every(Number.isFinite)) {
    return { available: false, stat: null, df: 0, pValue: null, significant: false };
  }
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    let pred = 0;
    for (let r = 0; r < m; r++) pred += beta[r] * designRows[i][r];
    ssRes += (ySq[i] - pred) ** 2;
  }
  const r2Aux = Math.max(0, Math.min(1, 1 - ssRes / ssTot));
  const stat = n * r2Aux;
  const pValue = Math.max(0, Math.min(1, 1 - chi2CDF(stat, df)));
  return { available: true, stat, df, pValue, significant: pValue < 0.05 };
}

const K_B = CONSTANTS.BOLTZMANN_EV;
const K_OFF = CONSTANTS.KELVIN_OFFSET;

function evalPathModel(model, fit, t) {
  switch (model) {
    case 'linear':      return fit.a + fit.b * t;
    case 'sqrt':        return fit.a + fit.b * Math.sqrt(Math.max(t, 0));
    case 'log':         return fit.a + fit.b * Math.log(Math.max(t, 1e-12));
    case 'power':       return fit.a + fit.b * Math.pow(Math.max(t, 0), fit.p);
    case 'exponential': return Math.exp(fit.a + fit.b * t);
    case 'lloyd':       return fit.a + fit.b / Math.max(t, 1e-12);
    case 'gompertz':    return Math.exp(fit.a + fit.b * Math.pow(fit.c, t));
    default:            return fit.a + fit.b * t;
  }
}

function fitLinearTransform(points, transformX, transformY = y => y, invTransformY = y => y) {
  const n = points.length;
  if (n < 2) return null;

  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0, sumOrigY = 0;
  for (const pt of points) {
    const x = transformX(pt.time);
    const y = transformY(pt.value);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
    sumOrigY += pt.value;
  }
  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-15) return null;

  const b = (n * sumXY - sumX * sumY) / denom;
  const a = (sumY - b * sumX) / n;
  const meanOrigY = sumOrigY / n;
  const ssTot = points.reduce((s, p) => s + (p.value - meanOrigY) ** 2, 0);
  const ssRes = points.reduce((s, p) => {
    const pred = invTransformY(a + b * transformX(p.time));
    return Number.isFinite(pred) ? s + (p.value - pred) ** 2 : Infinity;
  }, 0);
  const r2 = ssTot > 0 && Number.isFinite(ssRes) ? Math.max(0, 1 - ssRes / ssTot) : 0;
  return { a, b, r2, ssRes, n };
}

function computeModelMetrics(r2, ssRes, n, k) {
  const adjR2 = n > k ? 1 - (1 - r2) * (n - 1) / (n - k) : -Infinity;
  const p = k + 1; // 잔차 분산 모수 포함
  const aicc = (n - p - 1 > 0 && Number.isFinite(ssRes))
    ? n * Math.log(Math.max(ssRes / n, 1e-18)) + 2 * p + (2 * p * (p + 1)) / (n - p - 1)
    : Infinity;
  return { k, adjR2, aicc };
}

function compareDegradationModels(a, b) {
  const finA = Number.isFinite(a.aicc);
  const finB = Number.isFinite(b.aicc);
  if (finA && finB) return a.aicc - b.aicc;
  if (finA !== finB) return finA ? -1 : 1;
  return (b.adjR2 ?? b.r2) - (a.adjR2 ?? a.r2);
}

function fitPowerModel(points) {
  if (points.length < 2) return null;
  let best = null;
  for (let p = 0.1; p <= 4.0; p += 0.1) {
    const fit = fitLinearTransform(points, t => Math.pow(Math.max(t, 0), p));
    if (fit && (!best || fit.r2 > best.r2)) best = { ...fit, p };
  }
  if (!best) return null;
  const center = best.p;
  for (let p = Math.max(0.05, center - 0.1); p <= center + 0.1; p += 0.01) {
    const fit = fitLinearTransform(points, t => Math.pow(Math.max(t, 0), p));
    if (fit && fit.r2 > best.r2) best = { ...fit, p };
  }
  return best;
}

function fitGompertzModel(points) {
  if (points.length < 2) return null;
  const ty = y => Math.log(Math.max(y, 1e-12));
  const invY = Y => Math.exp(Y);
  const tSpan = Math.max(...points.map(p => p.time), 1);
  let best = null;
  let bestGamma = null;

  for (let gamma = -10.0; gamma <= 5.0; gamma += 0.25) {
    if (Math.abs(gamma) < 0.05) continue;
    const rate = gamma / tSpan;
    const fit = fitLinearTransform(points, t => Math.exp(rate * t), ty, invY);
    if (fit && (!best || fit.r2 > best.r2)) {
      best = { ...fit, c: Math.exp(rate), gamma };
      bestGamma = gamma;
    }
  }
  if (bestGamma !== null) {
    for (let gamma = bestGamma - 0.25; gamma <= bestGamma + 0.25; gamma += 0.02) {
      if (Math.abs(gamma) < 0.05) continue;
      const rate = gamma / tSpan;
      const fit = fitLinearTransform(points, t => Math.exp(rate * t), ty, invY);
      if (fit && fit.r2 > best.r2) {
        best = { ...fit, c: Math.exp(rate), gamma };
      }
    }
  }
  return best;
}

/**
 * 단조 변화 방향 판정 (실제 함수값 증감 기반 — Lloyd-Lipow / Gompertz 완벽 대응!)
 */
function checkDirection(model, fit, tMin, tMax, direction) {
  const tLo = Math.max(tMin, 1e-6);
  const tHi = tMax > tLo ? tMax : tLo + 1;
  const yLo = evalPathModel(model, fit, tLo);
  const yHi = evalPathModel(model, fit, tHi);
  let slope = yHi - yLo;
  if (!Number.isFinite(slope)) {
    if (model === 'lloyd') slope = -fit.b;
    else if (model === 'gompertz') slope = fit.b * Math.log(fit.c);
    else slope = fit.b;
  }
  if (!Number.isFinite(slope) || Math.abs(slope) < 1e-15) return false;
  return direction === 'increasing' ? slope > 0 : slope < 0;
}

/**
 * 임계값 도달 시간 역산
 */
export function estimateLifetime(fit, threshold, modelType) {
  if (!fit || fit.b === 0) return Infinity;
  let gInv;
  if (modelType === 'exponential') {
    if (threshold <= 0) return Infinity;
    gInv = (Math.log(threshold) - fit.a) / fit.b;
    return gInv;
  }
  if (modelType === 'gompertz') {
    if (threshold <= 0) return Infinity;
    const cx = (Math.log(threshold) - fit.a) / fit.b;
    if (cx <= 0 || fit.c <= 0 || Math.abs(fit.c - 1) < 1e-9) return Infinity;
    return Math.log(cx) / Math.log(fit.c);
  }
  gInv = (threshold - fit.a) / fit.b;
  switch (modelType) {
    case 'linear': return gInv;
    case 'sqrt':   return gInv > 0 ? gInv * gInv : Infinity;
    case 'log':    return Math.exp(gInv);
    case 'power':  return gInv > 0 ? Math.pow(gInv, 1 / fit.p) : Infinity;
    case 'lloyd':  return gInv > 0 ? 1 / gInv : Infinity;
    default:       return gInv;
  }
}

export function fitAllDegradationModels(points) {
  const results = [];
  const push = (model, label, fit, k) => {
    if (!fit) return;
    const metrics = computeModelMetrics(fit.r2, fit.ssRes, fit.n, k);
    results.push({ model, label, ...fit, ...metrics });
  };

  push('linear', 'Linear', fitLinearTransform(points, t => t), 2);
  push('sqrt', 'Square Root', fitLinearTransform(points, t => Math.sqrt(Math.max(t, 0))), 2);

  if (points.every(p => p.time > 0)) {
    push('log', 'Logarithmic', fitLinearTransform(points, t => Math.log(t)), 2);
  }

  const pw = fitPowerModel(points);
  if (pw) push('power', `Power (p=${pw.p.toFixed(2)})`, pw, 3);

  if (points.every(p => p.value > 0)) {
    push('exponential', 'Exponential', fitLinearTransform(points, t => t, y => Math.log(y), Y => Math.exp(Y)), 2);
    const gomp = fitGompertzModel(points);
    if (gomp) push('gompertz', `Gompertz (c=${gomp.c.toFixed(2)})`, gomp, 3);
  }

  if (points.every(p => p.time > 0)) {
    push('lloyd', 'Lloyd-Lipow', fitLinearTransform(points, t => 1 / t), 2);
  }

  results.sort(compareDegradationModels);
  if (results.length > 0) results[0].best = true;
  return results;
}

export function groupByUnit(data) {
  const groups = {};
  for (const d of data) {
    if (!groups[d.id]) groups[d.id] = [];
    groups[d.id].push({ time: Number(d.time), value: Number(d.value) });
  }
  for (const id of Object.keys(groups)) {
    groups[id].sort((a, b) => a.time - b.time);
  }
  return groups;
}

/**
 * 1. 일반 열화 분석
 */
export function analyzeGeneral(data, {
  threshold,
  direction = 'increasing',
  selectedModel = 'auto',
  lifetimeDistModel = 'weibull',
  confidence = 0.9,
  bxPercent = 10,
} = {}) {
  const bxPct = Number.isFinite(Number(bxPercent)) && Number(bxPercent) > 0 && Number(bxPercent) < 100
    ? Number(bxPercent)
    : 10;
  if (!Number.isFinite(threshold)) throw new Error('유효한 고장 임계값(Threshold)을 입력하세요.');
  const groups = groupByUnit(data);
  const unitIds = Object.keys(groups);
  if (unitIds.length === 0) throw new Error('분석할 데이터가 없습니다.');

  const unitResults = [];
  const lifetimes = [];
  const rightCensored = [];
  const unitModelsMap = {};

  for (const id of unitIds) {
    unitModelsMap[id] = fitAllDegradationModels(groups[id]);
  }

  // 동일 로트 전체 시료에 공통 최적 모델 1종 적용 (Pooled AICc 우선, 불가 시 평균 수정 R²)
  const candidateKeys = ['linear', 'sqrt', 'log', 'power', 'exponential', 'lloyd', 'gompertz'];
  const candidateLabels = {
    linear: 'Linear',
    sqrt: 'Square Root',
    log: 'Logarithmic',
    power: 'Power',
    exponential: 'Exponential',
    lloyd: 'Lloyd-Lipow',
    gompertz: 'Gompertz',
  };
  const allPointsForCheck = unitIds.flatMap(id => groups[id]);
  const hasNonPosTime = allPointsForCheck.some(pt => pt.time <= 0);
  const hasNonPosVal = allPointsForCheck.some(pt => pt.value <= 0);
  const excludedModels = [];
  const pooledStats = {};
  for (const key of candidateKeys) {
    const matched = unitIds
      .map(id => unitModelsMap[id].find(m => m.model === key))
      .filter(Boolean);
    if (matched.length !== unitIds.length) {
      let reason = '수치 적합 불가';
      if ((key === 'log' || key === 'lloyd') && hasNonPosTime) reason = 't ≤ 0 포함 (ln 0 / 1/0 미정의)';
      else if ((key === 'exponential' || key === 'gompertz') && hasNonPosVal) reason = '측정값 ≤ 0 포함 (로그 변환 불가)';
      excludedModels.push({ model: key, label: candidateLabels[key] || key, reason });
      continue;
    }
    const nTotal = matched.reduce((s, m) => s + (m.n || 0), 0);
    const rssTotal = matched.reduce((s, m) => s + (Number.isFinite(m.ssRes) ? m.ssRes : Infinity), 0);
    const k = matched[0].k || 2;
    const pTotal = unitIds.length * k + 1;
    const pooledAICc = (nTotal - pTotal - 1 > 0 && Number.isFinite(rssTotal))
      ? nTotal * Math.log(Math.max(rssTotal / nTotal, 1e-18)) + 2 * pTotal + (2 * pTotal * (pTotal + 1)) / (nTotal - pTotal - 1)
      : Infinity;
    const meanR2 = matched.reduce((s, m) => s + m.r2, 0) / matched.length;
    const meanAdjR2 = matched.reduce((s, m) => s + (Number.isFinite(m.adjR2) ? m.adjR2 : m.r2), 0) / matched.length;
    pooledStats[key] = { model: key, nTotal, rssTotal, k, pooledAICc, meanR2, meanAdjR2 };
  }

  const pooledList = Object.values(pooledStats).sort((a, b) => {
    const finA = Number.isFinite(a.pooledAICc);
    const finB = Number.isFinite(b.pooledAICc);
    if (finA && finB) return a.pooledAICc - b.pooledAICc;
    if (finA !== finB) return finA ? -1 : 1;
    return b.meanAdjR2 - a.meanAdjR2;
  });
  if (selectedModel !== 'auto') {
    const blocked = excludedModels.find(m => m.model === selectedModel);
    if (blocked) {
      throw new Error(`선택한 모델(${blocked.label})은 현재 데이터에 적용할 수 없습니다: ${blocked.reason}. 다른 경로 모델을 선택하거나 t > 0 데이터를 입력하세요.`);
    }
  }
  const commonModel = selectedModel === 'auto'
    ? (pooledList[0]?.model || unitModelsMap[unitIds[0]]?.[0]?.model || 'linear')
    : selectedModel;

  for (const id of unitIds) {
    const points = groups[id];
    const tMin = points[0].time;
    const tMax = points[points.length - 1].time;
    const models = unitModelsMap[id];
    const chosen = models.find(m => m.model === commonModel) || models[0];

    let lifetime = null;
    let status = 'projected';
    const alreadyFailed = direction === 'increasing'
      ? points[0].value >= threshold
      : points[0].value <= threshold;
    if (alreadyFailed) {
      status = 'already_failed';
    } else if (chosen) {
      const validDir = checkDirection(chosen.model, chosen, tMin, tMax, direction);
      if (validDir) {
        const est = estimateLifetime(chosen, threshold, chosen.model);
        if (Number.isFinite(est) && est > 0) {
          lifetime = est;
          lifetimes.push(est);
        } else {
          status = 'non_reaching';
          rightCensored.push(tMax);
        }
      } else {
        status = 'non_degrading';
        rightCensored.push(tMax);
      }
    }

    unitResults.push({
      id,
      points,
      models,
      bestModel: chosen,
      lifetime,
      status,
    });
  }

  let lifetimeDist = null;
  let targetBx = null;
  if (lifetimes.length >= 3) {
    const rows = [
      ...lifetimes.map(t => ({ time: t, event: 'F' })),
      ...rightCensored.filter(t => t > 0).map(t => ({ time: t, event: 'C' })),
    ];
    try {
      const res = analyzeLife(rows, {
        distribution: lifetimeDistModel,
        confidence,
        includeMixture: false,
        computeProfileLR: false,
        generatePlots: true,
      });
      lifetimeDist = res;
      if (lifetimeDist) {
        const qRes = customCalcLife(lifetimeDist, [{ type: 'B-life', value: bxPct }], { confidence })[0];
        if (qRes && Number.isFinite(qRes.result)) {
          targetBx = { percent: bxPct, estimate: qRes.result, lower: qRes.lower, upper: qRes.upper };
        }
      }
    } catch {
      lifetimeDist = null;
      targetBx = null;
    }
  }

  const allPoints = unitIds.flatMap(id => groups[id]);
  const bestModelName = pooledList[0]?.model || commonModel;
  const globalModels = fitAllDegradationModels(allPoints).map(m => {
    const ps = pooledStats[m.model];
    return {
      ...m,
      meanR2: ps?.meanR2 ?? m.r2,
      meanAdjR2: ps?.meanAdjR2 ?? m.adjR2,
      pooledAICc: ps?.pooledAICc ?? m.aicc,
      best: m.model === bestModelName,
      selected: m.model === commonModel,
    };
  });
  globalModels.sort((a, b) => {
    if (a.model === bestModelName) return -1;
    if (b.model === bestModelName) return 1;
    const finA = Number.isFinite(a.pooledAICc);
    const finB = Number.isFinite(b.pooledAICc);
    if (finA && finB) return a.pooledAICc - b.pooledAICc;
    if (finA !== finB) return finA ? -1 : 1;
    return (b.meanAdjR2 ?? b.r2) - (a.meanAdjR2 ?? a.r2);
  });
  const sortedL = lifetimes.slice().sort((a, b) => a - b);
  const midL = Math.floor(sortedL.length / 2);
  const medianLifetime = sortedL.length === 0
    ? null
    : (sortedL.length % 2 === 1 ? sortedL[midL] : 0.5 * (sortedL[midL - 1] + sortedL[midL]));

  return {
    units: unitResults,
    globalModels,
    excludedModels,
    selectedCommonModel: commonModel,
    lifetimes,
    rightCensored,
    lifetimeDist,
    bxPercent: bxPct,
    targetBx,
    selectedDist: lifetimeDist?.distribution || null,
    threshold,
    direction,
    summary: {
      nUnits: unitIds.length,
      nPoints: allPoints.length,
      nLifetimesEstimated: lifetimes.length,
      nCensoredUnits: rightCensored.length,
      medianLifetime,
      meanLifetime: sortedL.length > 0 ? sortedL.reduce((s, v) => s + v, 0) / sortedL.length : null,
      commonModel,
    },
  };
}

/**
 * 2. 가속 열화 시험 (ADT) 분석 — Arrhenius / IPL / Peck / Arrhenius×IPL / 다요인 GLL + 개별 시료 물리 AF 외삽
 *    지원 경로: linear, exponential, sqrt
 *    Ref: Meeker & Escobar (1998), Ch. 21; Nelson (1990), Ch. 11
 */
function calcUnitPseudoTime(pr, afUnit, threshold, direction, pathModel) {
  if (!Number.isFinite(afUnit) || afUnit <= 0) return Infinity;
  const bUseUnit = pathModel === 'sqrt' ? pr.b / Math.sqrt(afUnit) : pr.b / afUnit;
  if (pathModel === 'exponential') {
    if (pr.a > 0 && threshold > 0) {
      const ratio = threshold / pr.a;
      const validRatio = (direction === 'increasing' && ratio > 1) || (direction === 'decreasing' && ratio < 1);
      if (validRatio && bUseUnit !== 0) return Math.log(ratio) / bUseUnit;
    }
    return Infinity;
  }
  if (pathModel === 'sqrt') {
    const g = (threshold - pr.a) / bUseUnit;
    return g > 0 ? g * g : Infinity;
  }
  return (threshold - pr.a) / bUseUnit;
}

export function analyzeADT(data, {
  threshold,
  direction = 'increasing',
  useTemp = 25,
  stressSpecs = null,
  pathModel = 'linear',
  lifetimeDist = 'weibull',
  confidence = 0.9,
  bxPercent = 10,
  bootstrapSims = 0,
  bootstrapSeed = 20260401,
} = {}) {
  if (!Number.isFinite(threshold)) throw new Error('유효한 고장 임계값(Threshold)을 입력하세요.');
  if (!['auto', 'linear', 'exponential', 'sqrt'].includes(pathModel)) {
    throw new Error(`지원하지 않는 ADT 경로 모델: ${pathModel}`);
  }
  const bxPct = Number.isFinite(Number(bxPercent)) && Number(bxPercent) > 0 && Number(bxPercent) < 100
    ? Number(bxPercent)
    : 10;
  const requestedPathModel = pathModel;
  let resolvedPathModel = pathModel;
  if (pathModel === 'auto') {
    const cmp = compareADTPathModels(data, {
      threshold, direction, useTemp, stressSpecs, lifetimeDist, confidence, bxPercent: bxPct,
    });
    resolvedPathModel = cmp.bestPathModel || 'linear';
  }
  pathModel = resolvedPathModel;

  const effectiveSpecs = Array.isArray(stressSpecs) && stressSpecs.length > 0
    ? stressSpecs.map(s => ({
        name: String(s.name || '스트레스'),
        type: s.type || 'reciprocal_k',
        useVal: Number(s.useVal),
      }))
    : [{ name: '온도 (°C)', type: 'reciprocal_k', useVal: Number(useTemp) }];

  const p = effectiveSpecs.length;
  for (const sp of effectiveSpecs) {
    transformStressValue(sp.useVal, sp.type);
  }
  const xUse = effectiveSpecs.map(sp => transformStressValue(sp.useVal, sp.type));

  const units = {};
  const idStressCounts = new Map();
  for (const d of data || []) {
    const time = Number(d.time);
    const value = Number(d.value);
    if (!Number.isFinite(time) || !Number.isFinite(value)) continue;

    let rawStresses;
    if (Array.isArray(d.stresses)) {
      rawStresses = d.stresses.slice(0, p).map(Number);
    } else if (p === 1) {
      rawStresses = [Number(d.stress)];
    } else {
      rawStresses = [Number(d.stress), Number(d.stress2)];
    }
    if (rawStresses.length < p || rawStresses.some(v => !Number.isFinite(v))) continue;

    const stressKey = rawStresses.join('|');
    const unitKey = `${d.id}@@${stressKey}`;
    if (!units[unitKey]) {
      if (!idStressCounts.has(d.id)) idStressCounts.set(d.id, new Set());
      idStressCounts.get(d.id).add(stressKey);
      units[unitKey] = {
        id: String(d.id),
        rawId: String(d.id),
        stress: rawStresses[0],
        rawStresses,
        points: [],
      };
    }
    units[unitKey].points.push({ time, value });
  }
  for (const u of Object.values(units)) {
    if ((idStressCounts.get(u.rawId)?.size || 0) > 1) {
      u.id = `${u.rawId} (${u.rawStresses.join('/')})`;
    }
  }

  const unitList = Object.values(units);
  if (unitList.length < p + 2) {
    throw new Error(`가속열화 분석(스트레스 ${p}요인)에는 최소 ${p + 2}개 이상의 시료 데이터가 필요합니다.`);
  }

  const pathResults = [];
  for (const u of unitList) {
    u.points.sort((a, b) => a.time - b.time);
    if (u.points.length < 2) continue;

    let fit;
    if (pathModel === 'exponential') {
      if (u.points.some(pt => pt.value <= 0)) continue;
      fit = fitLinearTransform(u.points, t => t, y => Math.log(y), Y => Math.exp(Y));
    } else if (pathModel === 'sqrt') {
      fit = fitLinearTransform(u.points, t => Math.sqrt(Math.max(t, 0)));
    } else {
      fit = fitLinearTransform(u.points, t => t);
    }
    if (!fit) continue;

    const validDir = direction === 'increasing' ? fit.b > 0 : fit.b < 0;
    if (!validDir) continue;

    const xVals = effectiveSpecs.map((sp, j) => transformStressValue(u.rawStresses[j], sp.type));
    const tempIdx = effectiveSpecs.findIndex(sp => sp.type === 'reciprocal_k');
    const tempK = tempIdx >= 0 ? u.rawStresses[tempIdx] + K_OFF : NaN;

    const linCheckFit = pathModel === 'sqrt' ? fitLinearTransform(u.points, t => t) : null;
    pathResults.push({
      id: u.id,
      stress: u.stress,
      rawStresses: u.rawStresses,
      xVals,
      tempK,
      a: pathModel === 'exponential' ? Math.exp(fit.a) : fit.a,
      aRaw: fit.a,
      b: fit.b,
      absB: Math.abs(fit.b),
      r2: fit.r2,
      ssRes: fit.ssRes,
      nPoints: fit.n,
      linearR2: linCheckFit ? linCheckFit.r2 : null,
      points: u.points,
    });
  }

  if (pathResults.length < p + 2) {
    throw new Error(`유효한 열화 방향성을 갖는 시료가 ${p + 2}개 미만입니다.`);
  }

  // 다중 선형회귀 OLS (GLL 일반식): ln(|b_i|) = α_0 + Σ α_j * x_{i,j}
  const n = pathResults.length;
  const dim = p + 1;
  const X = pathResults.map(pr => [1, ...pr.xVals]);
  const ys = pathResults.map(pr => Math.log(pr.absB));

  // 각 스트레스 요인 수준 다양성 사전 점검
  for (let j = 0; j < p; j++) {
    const uniq = new Set(pathResults.map(pr => pr.xVals[j].toFixed(10)));
    if (uniq.size < 2) {
      throw new Error(`스트레스 요인 "${effectiveSpecs[j].name}"에 최소 2개 이상의 서로 다른 수준이 필요합니다.`);
    }
  }

  // 중심화 설계행렬로 수치 안정성 확보 (다중공선성/특이행렬 진단 포함)
  const xMeans = new Array(p).fill(0);
  const xScales = new Array(p).fill(1);
  for (let j = 0; j < p; j++) {
    xMeans[j] = pathResults.reduce((s, pr) => s + pr.xVals[j], 0) / n;
    const varJ = pathResults.reduce((s, pr) => s + (pr.xVals[j] - xMeans[j]) ** 2, 0) / n;
    const sdJ = Math.sqrt(varJ);
    if (sdJ < 1e-12) {
      throw new Error(`스트레스 요인 "${effectiveSpecs[j].name}"의 분산이 0이어서 가속 파라미터를 추정할 수 없습니다.`);
    }
    xScales[j] = sdJ;
  }

  const Z = pathResults.map(pr => [1, ...pr.xVals.map((xv, j) => (xv - xMeans[j]) / xScales[j])]);
  const ZtZ = Array.from({ length: dim }, () => new Array(dim).fill(0));
  const Zty = new Array(dim).fill(0);
  for (let i = 0; i < n; i++) {
    for (let r = 0; r < dim; r++) {
      Zty[r] += Z[i][r] * ys[i];
      for (let c = 0; c < dim; c++) ZtZ[r][c] += Z[i][r] * Z[i][c];
    }
  }

  const invZtZ = invMatrix(ZtZ);
  const coefStd = invZtZ ? solveLinear(ZtZ, Zty) : null;
  if (!invZtZ || !coefStd || coefStd.some(v => !Number.isFinite(v))) {
    throw new Error('스트레스 수준 조합이 부족하거나 선형 종속(다중공선성)이어서 가속 모델을 추정할 수 없습니다. 각 스트레스 요인에 독립적인 조합을 입력하세요.');
  }
  // 공선성 경고/방어 (표준화 VIF = n * (Z^T Z)^{-1}_{jj} > 1e4 시 차단)
  if (invZtZ.slice(1).some((row, idx) => !Number.isFinite(row[idx + 1]) || row[idx + 1] * n > 1e4)) {
    throw new Error('스트레스 요인 간 다중공선성이 너무 높아 회귀 계수를 안정적으로 추정할 수 없습니다. 서로 다른 스트레스 조합을 추가하세요.');
  }

  // 원시 공간 계수로 역변환
  const alphaCoefs = coefStd.slice(1).map((cj, j) => cj / xScales[j]);
  const intercept = coefStd[0] - alphaCoefs.reduce((s, aj, j) => s + aj * xMeans[j], 0);
  const coefVector = [intercept, ...alphaCoefs];

  // 예측값 & R² / Adjusted R²
  const yMean = ys.reduce((s, v) => s + v, 0) / n;
  const syy = ys.reduce((s, y) => s + (y - yMean) ** 2, 0);
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    let pred = intercept;
    for (let j = 0; j < p; j++) pred += alphaCoefs[j] * pathResults[i].xVals[j];
    pathResults[i].predLnB = pred;
    ssRes += (ys[i] - pred) ** 2;
  }
  const altR2 = syy > 0 ? Math.max(0, 1 - ssRes / syy) : 1;
  const df = n - dim;
  const altAdjR2 = (syy > 0 && df > 0) ? Math.max(-1, 1 - (ssRes / df) / (syy / (n - 1))) : altR2;
  const s2 = df > 0 ? ssRes / df : 0;
  const tCrit = df > 0 ? tPPF((1 + confidence) / 2, df) : null;

  const timeScalePower = pathModel === 'sqrt' ? 2 : 1;

  // 스트레스별 물리 파라미터 & Student-t CI / p-value
  const stressParams = effectiveSpecs.map((spec, j) => {
    const aj = alphaCoefs[j];
    const seAj = df > 0 ? Math.sqrt(Math.max(0, s2 * invZtZ[j + 1][j + 1])) / xScales[j] : null;
    const ciA = (seAj !== null && tCrit !== null) ? [aj - tCrit * seAj, aj + tCrit * seAj] : [null, null];
    const tStat = (seAj !== null && seAj > 0 && df > 0) ? aj / seAj : null;
    const pValue = (tStat !== null && df > 0) ? Math.max(0, Math.min(1, 2 * (1 - tCDF(Math.abs(tStat), df)))) : null;
    const significant = pValue !== null ? pValue < (1 - confidence) : null;

    if (spec.type === 'reciprocal_k') {
      const factor = 1000 * K_B * timeScalePower;
      return {
        name: spec.name,
        type: spec.type,
        symbol: 'Ea',
        shortLabel: 'Ea',
        label: `${spec.name} 활성화 에너지 (Ea)`,
        unit: 'eV',
        coef: aj,
        coefSE: seAj,
        tStat, df, pValue, significant,
        value: -aj * factor,
        se: seAj !== null ? seAj * factor : null,
        ci: ciA[0] !== null ? [-ciA[1] * factor, -ciA[0] * factor] : [null, null],
      };
    }
    if (spec.type === 'log') {
      // 속도 ∝ S^n => ln|b| = ... + (n / timeScalePower) * ln(S)
      return {
        name: spec.name,
        type: spec.type,
        symbol: 'n',
        shortLabel: 'n',
        label: `${spec.name} 가속 지수 (n)`,
        unit: '',
        coef: aj,
        coefSE: seAj,
        tStat, df, pValue, significant,
        value: aj * timeScalePower,
        se: seAj !== null ? seAj * timeScalePower : null,
        ci: ciA[0] !== null ? [ciA[0] * timeScalePower, ciA[1] * timeScalePower] : [null, null],
      };
    }
    if (spec.type === 'reciprocal') {
      // 속도 ∝ exp(-C / S) => ln|b| = ... - (C / timeScalePower) / S  (ALT 규약 C > 0 일치)
      return {
        name: spec.name,
        type: spec.type,
        symbol: 'C',
        shortLabel: 'C',
        label: `${spec.name} 역수 계수 (C)`,
        unit: '',
        coef: aj,
        coefSE: seAj,
        tStat, df, pValue, significant,
        value: -aj * timeScalePower,
        se: seAj !== null ? seAj * timeScalePower : null,
        ci: ciA[0] !== null ? [-ciA[1] * timeScalePower, -ciA[0] * timeScalePower] : [null, null],
      };
    }
    return {
      name: spec.name,
      type: spec.type,
      symbol: 'B',
      shortLabel: 'B',
      label: `${spec.name} 가속 계수 (B)`,
      unit: '',
      coef: aj,
      coefSE: seAj,
      tStat, df, pValue, significant,
      value: aj * timeScalePower,
      se: seAj !== null ? seAj * timeScalePower : null,
      ci: ciA[0] !== null ? [ciA[0] * timeScalePower, ciA[1] * timeScalePower] : [null, null],
    };
  });

  // 동일 기호(n, B, C) 중복 시 아래첨자 인덱싱 (예: 3요인 GLL의 습도 n₁, 전압 n₂)
  const symbolCounts = {};
  for (const sp of stressParams) {
    symbolCounts[sp.symbol] = (symbolCounts[sp.symbol] || 0) + 1;
  }
  const symbolSeq = {};
  const SUBS = ['₁', '₂', '₃', '₄', '₅', '₆'];
  for (const sp of stressParams) {
    if (symbolCounts[sp.symbol] > 1) {
      const idx = symbolSeq[sp.symbol] || 0;
      symbolSeq[sp.symbol] = idx + 1;
      const sub = SUBS[idx] || String(idx + 1);
      sp.shortLabel = `${sp.symbol}${sub}`;
      sp.latexSymbol = `${sp.symbol}_${idx + 1}`;
      sp.label = sp.label.replace(/\([^)]+\)\s*$/, `(${sp.shortLabel})`);
    } else {
      sp.latexSymbol = sp.symbol;
    }
  }

  const thermalParam = stressParams.find(sp => sp.type === 'reciprocal_k') || null;
  const Ea = thermalParam ? thermalParam.value : null;
  const EaSE = thermalParam ? thermalParam.se : null;
  const EaCI = thermalParam ? thermalParam.ci : [null, null];
  const slope = alphaCoefs[0];
  const A = Math.exp(intercept);

  // 사용 조건에서의 평균 열화 속도
  let lnBUse = intercept;
  for (let j = 0; j < p; j++) lnBUse += alphaCoefs[j] * xUse[j];
  const bUseMean = Math.exp(lnBUse);

  // 각 시료의 개별 물리 AF 외삽 (GLL 일반식)
  const sign = direction === 'increasing' ? 1 : -1;
  const pseudoLifetimes = [];
  const unitsWithLifetimes = [];

  for (const pr of pathResults) {
    let lnRateRatio = 0;
    for (let j = 0; j < p; j++) {
      lnRateRatio += alphaCoefs[j] * (pr.xVals[j] - xUse[j]);
    }
    const afUnit = Math.exp(timeScalePower * lnRateRatio);
    const bUseUnit = pathModel === 'sqrt' ? pr.b / Math.sqrt(afUnit) : pr.b / afUnit;
    const tPseudo = calcUnitPseudoTime(pr, afUnit, threshold, direction, pathModel);

    if (Number.isFinite(tPseudo) && tPseudo > 0) {
      pseudoLifetimes.push(tPseudo);
      unitsWithLifetimes.push({
        id: pr.id,
        stress: pr.stress,
        rawStresses: pr.rawStresses,
        a: pr.a,
        b_est: pr.b,
        af: afUnit,
        b_use_individual: bUseUnit,
        tPseudo,
      });
    }
  }

  // 스트레스 수준별 기하평균 열화 속도 (차트/요약 표시용)
  const avgGroups = new Map();
  for (const pr of pathResults) {
    const key = pr.rawStresses.join('|');
    if (!avgGroups.has(key)) avgGroups.set(key, { rawStresses: pr.rawStresses, stress: pr.stress, group: [] });
    avgGroups.get(key).group.push(pr);
  }
  const stressAverages = Array.from(avgGroups.values()).map(({ rawStresses, stress, group }) => {
    const geoMean = Math.exp(group.reduce((s, item) => s + Math.log(item.absB), 0) / group.length);
    const tempIdx = effectiveSpecs.findIndex(sp => sp.type === 'reciprocal_k');
    const tempK = tempIdx >= 0 ? rawStresses[tempIdx] + K_OFF : NaN;
    return {
      stress,
      rawStresses,
      tempK,
      invTK: Number.isFinite(tempK) ? 1 / tempK : NaN,
      meanSlope: geoMean,
      nUnits: group.length,
    };
  });

  // 가상 수명 분포 적합 (Weibull & Lognormal + Fisher CI)
  let distributionFit = null;
  let targetBx = null;
  if (pseudoLifetimes.length >= 3) {
    const rows = pseudoLifetimes.map(t => ({ time: t, event: 'F' }));
    try {
      distributionFit = analyzeLife(rows, {
        distribution: lifetimeDist,
        confidence,
        includeMixture: false,
        computeProfileLR: false,
        generatePlots: true,
      });
      if (distributionFit) {
        const qRes = customCalcLife(distributionFit, [{ type: 'B-life', value: bxPct }], { confidence })[0];
        if (qRes && Number.isFinite(qRes.result)) {
          targetBx = { percent: bxPct, estimate: qRes.result, lower: qRes.lower, upper: qRes.upper };
        }
      }
    } catch {
      distributionFit = null;
      targetBx = null;
    }
  }

  // 가속 파라미터 하한 기준 보수적 B10 / 목표 Bp (온도 포함 모델은 Ea 하한, IPL 단독 등 비온도 모델은 1번 가속 파라미터 하한)
  const conservativeEa = (EaCI[0] !== null && Number.isFinite(EaCI[0]) && EaCI[0] > 0) ? EaCI[0] : null;
  const consIdx = thermalParam ? stressParams.indexOf(thermalParam) : (stressParams.length > 0 ? 0 : -1);
  const targetParam = consIdx >= 0 ? stressParams[consIdx] : null;
  const consVal = (targetParam?.ci?.[0] !== null && Number.isFinite(targetParam?.ci?.[0]) && targetParam.ci[0] > 0)
    ? targetParam.ci[0]
    : null;
  let conservativeB10 = null;
  let conservativeBx = null;
  if (consVal !== null && targetParam) {
    const consAlpha = alphaCoefs.slice();
    if (targetParam.type === 'reciprocal_k') {
      consAlpha[consIdx] = -consVal / (1000 * K_B * timeScalePower);
    } else if (targetParam.type === 'reciprocal') {
      consAlpha[consIdx] = -consVal / timeScalePower;
    } else {
      consAlpha[consIdx] = consVal / timeScalePower;
    }
    const consLifetimes = [];
    for (const pr of pathResults) {
      let lnR = 0;
      for (let j = 0; j < p; j++) lnR += consAlpha[j] * (pr.xVals[j] - xUse[j]);
      const tC = calcUnitPseudoTime(pr, Math.exp(timeScalePower * lnR), threshold, direction, pathModel);
      if (Number.isFinite(tC) && tC > 0) consLifetimes.push(tC);
    }
    if (consLifetimes.length >= 3) {
      try {
        const cFit = analyzeLife(consLifetimes.map(t => ({ time: t, event: 'F' })), {
          distribution: lifetimeDist,
          confidence,
          includeMixture: false,
          computeProfileLR: false,
          generatePlots: false,
        });
        conservativeB10 = cFit?.bxLife?.B10?.estimate ?? null;
        if (cFit) {
          const qc = customCalcLife(cFit, [{ type: 'B-life', value: bxPct }], { confidence })[0];
          conservativeBx = qc && Number.isFinite(qc.result) ? qc.result : conservativeB10;
        }
      } catch {
        const sc = consLifetimes.slice().sort((a, b) => a - b);
        conservativeB10 = sc[Math.floor(0.1 * (sc.length - 1))] ?? null;
        conservativeBx = sc[Math.floor((bxPct / 100) * (sc.length - 1))] ?? null;
      }
    }
  }
  const conservativeParam = targetParam && consVal !== null && conservativeB10 !== null ? {
    name: targetParam.name,
    shortLabel: targetParam.shortLabel,
    unit: targetParam.unit,
    lower: consVal,
    isMultiFactor: p >= 2,
  } : null;

  // 선택적 Student-t Parametric Bootstrap CI (가속 모델 데이터 중심 외삽 불확실성 + 선택 분포 lifetimeDist 모수 재추정 결합)
  let bootstrapB10CI = [null, null];
  let bootstrapB50CI = [null, null];
  let bootstrapBxCI = [null, null];
  const nBoot = Math.max(0, Math.round(Number(bootstrapSims) || 0));
  if (nBoot >= 50 && df > 0 && s2 > 0 && distributionFit?.params) {
    const covStdScaled = invZtZ.map(row => row.map(v => v * s2));
    const L = cholesky(covStdScaled);
    if (L) {
      const rng = createMulberry32(bootstrapSeed);
      const b10Draws = [];
      const b50Draws = [];
      const bxDraws = [];
      const nUnits = pathResults.length;
      const distName = distributionFit.distribution || lifetimeDist;
      const fp = distributionFit.params;
      const qBx = bxPct / 100;
      const z10 = normalPPF(0.1);
      const zBx = normalPPF(qBx);
      const w10Factor = -Math.log(0.9);
      const w50Factor = Math.log(2);
      const wBxFactor = -Math.log(1 - qBx);
      const sampleFromFit = () => {
        const u = Math.max(1e-12, Math.min(1 - 1e-12, rng()));
        if (distName === 'exponential') return -Math.log(1 - u) / fp.lambda;
        if (distName === 'weibull') return fp.alpha * Math.pow(-Math.log(1 - u), 1 / fp.beta);
        if (distName === 'weibull3p') return (fp.gamma || 0) + fp.alpha * Math.pow(-Math.log(1 - u), 1 / fp.beta);
        if (distName === 'lognormal') return Math.exp(fp.mu + fp.sigma * normalPPF(u));
        if (distName === 'normal') return Math.max(1e-6, fp.mu + fp.sigma * normalPPF(u));
        return fp.alpha * Math.pow(-Math.log(1 - u), 1 / fp.beta);
      };
      const estimateBootQuantiles = (sample) => {
        if (distName === 'exponential') {
          const meanT = sample.reduce((s, v) => s + v, 0) / sample.length;
          return [meanT * w10Factor, meanT * w50Factor, meanT * wBxFactor];
        }
        if (distName === 'lognormal') {
          const lns = sample.map(v => Math.log(Math.max(1e-12, v)));
          const m = lns.reduce((s, v) => s + v, 0) / lns.length;
          const sd = Math.sqrt(lns.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, lns.length - 1));
          return [Math.exp(m + z10 * sd), Math.exp(m), Math.exp(m + zBx * sd)];
        }
        if (distName === 'normal') {
          const m = sample.reduce((s, v) => s + v, 0) / sample.length;
          const sd = Math.sqrt(sample.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, sample.length - 1));
          return [Math.max(1e-6, m + z10 * sd), Math.max(1e-6, m), Math.max(1e-6, m + zBx * sd)];
        }
        const gammaBase = distName === 'weibull3p' ? (fp.gamma || 0) : 0;
        const shifted = sample.map(v => Math.max(1e-9, v - gammaBase));
        try {
          const fitB = Weibull.fit(shifted.map(t => ({ type: 'exact', start: t, end: t, count: 1 })));
          if (fitB && Number.isFinite(fitB.alpha) && Number.isFinite(fitB.beta) && fitB.beta > 0) {
            return [
              gammaBase + fitB.alpha * Math.pow(w10Factor, 1 / fitB.beta),
              gammaBase + fitB.alpha * Math.pow(w50Factor, 1 / fitB.beta),
              gammaBase + fitB.alpha * Math.pow(wBxFactor, 1 / fitB.beta),
            ];
          }
        } catch {
          // fall back to moment/log-linear check below
        }
        const lns = shifted.map(v => Math.log(v));
        const m = lns.reduce((s, v) => s + v, 0) / lns.length;
        const sd = Math.sqrt(lns.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, lns.length - 1));
        const betaMom = Math.max(0.2, Math.PI / (Math.sqrt(6) * Math.max(1e-6, sd)));
        const etaMom = Math.exp(m + 0.5772156649 / betaMom);
        return [
          gammaBase + etaMom * Math.pow(w10Factor, 1 / betaMom),
          gammaBase + etaMom * Math.pow(w50Factor, 1 / betaMom),
          gammaBase + etaMom * Math.pow(wBxFactor, 1 / betaMom),
        ];
      };
      for (let m = 0; m < nBoot; m++) {
        const chi2Draw = sampleChi2(df, rng);
        const tScale = Math.min(10, Math.sqrt(df / Math.max(chi2Draw, 1e-12)));
        const zVec = Array.from({ length: dim }, () => sampleStdNormal(rng));
        const cDraw = coefStd.map((val, r) => {
          let delta = 0;
          for (let c = 0; c <= r; c++) delta += L[r][c] * zVec[c];
          return val + tScale * delta;
        });
        const aDraw = cDraw.slice(1).map((cj, j) => cj / xScales[j]);
        // 데이터 중심(xMeans) 기준 사용조건 외삽 로그 가속계수 변동 (스트레스 간 인공 분산 증폭 방지)
        let deltaLnR = 0;
        for (let j = 0; j < p; j++) deltaLnR += (aDraw[j] - alphaCoefs[j]) * (xMeans[j] - xUse[j]);
        const deltaLnAF = timeScalePower * deltaLnR;
        if (!Number.isFinite(deltaLnAF) || Math.abs(deltaLnAF) > 35) continue;
        const afMult = Math.exp(deltaLnAF);
        const simSample = Array.from({ length: nUnits }, sampleFromFit).filter(v => Number.isFinite(v) && v > 0);
        if (simSample.length < 3) continue;
        const [b10Base, b50Base, bxBase] = estimateBootQuantiles(simSample);
        const b10D = b10Base * afMult;
        const b50D = b50Base * afMult;
        const bxD = bxBase * afMult;
        if (Number.isFinite(b10D) && b10D > 0) b10Draws.push(b10D);
        if (Number.isFinite(b50D) && b50D > 0) b50Draws.push(b50D);
        if (Number.isFinite(bxD) && bxD > 0) bxDraws.push(bxD);
      }
      if (b10Draws.length >= Math.floor(nBoot * 0.5)) {
        b10Draws.sort((a, b) => a - b);
        b50Draws.sort((a, b) => a - b);
        bxDraws.sort((a, b) => a - b);
        const lo = (1 - confidence) / 2;
        const hi = 1 - lo;
        bootstrapB10CI = [quantileArr(b10Draws, lo), quantileArr(b10Draws, hi)];
        bootstrapB50CI = [quantileArr(b50Draws, lo), quantileArr(b50Draws, hi)];
        bootstrapBxCI = bxDraws.length >= Math.floor(nBoot * 0.5)
          ? [quantileArr(bxDraws, lo), quantileArr(bxDraws, hi)]
          : [null, null];
      }
    }
  }

  const sortedPseudo = pseudoLifetimes.slice().sort((a, b) => a - b);
  const midP = Math.floor(sortedPseudo.length / 2);
  const sampleMedian = sortedPseudo.length === 0
    ? null
    : (sortedPseudo.length % 2 === 1 ? sortedPseudo[midP] : 0.5 * (sortedPseudo[midP - 1] + sortedPseudo[midP]));
  const medianLifetime = distributionFit?.bxLife?.B50?.estimate ?? sampleMedian;
  const primaryUseVal = effectiveSpecs[0].useVal;

  const meanPathR2 = pathResults.reduce((s, pr) => s + (pr.r2 || 0), 0) / pathResults.length;
  const nTotalPts = pathResults.reduce((s, pr) => s + (pr.nPoints || pr.points.length), 0);
  const rssTotal = pathResults.reduce((s, pr) => s + (Number.isFinite(pr.ssRes) ? pr.ssRes : Infinity), 0);
  const pTotal = pathResults.length * 2 + 1;
  const pooledPathAICc = (nTotalPts - pTotal - 1 > 0 && Number.isFinite(rssTotal))
    ? nTotalPts * Math.log(Math.max(rssTotal / nTotalPts, 1e-18)) + 2 * pTotal + (2 * pTotal * (pTotal + 1)) / (nTotalPts - pTotal - 1)
    : Infinity;
  const meanLinearR2 = pathModel === 'sqrt'
    ? pathResults.reduce((s, pr) => s + (pr.linearR2 ?? 0), 0) / pathResults.length
    : null;
  const pathMismatchWarning = pathModel === 'sqrt' && meanLinearR2 !== null && (meanLinearR2 - meanPathR2 > 0.025);

  const adtResids = pathResults.map((pr, i) => ys[i] - pr.predLnB);
  const bpTest = computeBreuschPaganTest(adtResids, Z);

  return {
    pathResults,
    meanPathR2,
    pooledPathAICc,
    meanLinearR2,
    pathMismatchWarning,
    bpTest,
    stressAverages,
    stressSpecs: effectiveSpecs,
    stressParams,
    coefVector,
    Ea,
    EaSE,
    EaCI,
    conservativeEa,
    conservativeB10,
    conservativeBx,
    conservativeParam,
    bootstrapSims: nBoot,
    bootstrapB10CI,
    bootstrapB50CI,
    bootstrapBxCI,
    medianLifetime,
    A,
    intercept,
    slope,
    altR2,
    altAdjR2,
    useTemp: thermalParam ? effectiveSpecs[stressParams.indexOf(thermalParam)].useVal : primaryUseVal,
    b_use: bUseMean * sign,
    pseudoLifetimes,
    unitsWithLifetimes,
    distributionFit,
    selectedDist: distributionFit?.distribution || null,
    bxPercent: bxPct,
    targetBx,
    meanPseudo: pseudoLifetimes.length > 0
      ? pseudoLifetimes.reduce((s, v) => s + v, 0) / pseudoLifetimes.length
      : null,
    threshold,
    direction,
    pathModel,
    requestedPathModel,
    confidence,
  };
}

/**
 * 2-B. ADT 경로 모델 3종(Linear / Exponential / √t) 자동 비교
 * - 1단계 시료별 경로 적합도(Pooled AICc 오름차순, 불가 시 평균 R² 내림차순)로 최적 경로 선정
 */
export function compareADTPathModels(data, options = {}) {
  const candidates = [
    { id: 'linear', label: 'Linear (선형 t)' },
    { id: 'exponential', label: 'Exponential (지수 exp)' },
    { id: 'sqrt', label: 'Square Root (확산 √t, m=2)' },
  ];
  const models = [];
  const excluded = [];
  const selectedPathModel = options.selectedPathModel || null;

  for (const c of candidates) {
    try {
      const r = analyzeADT(data, {
        ...options,
        pathModel: c.id,
        bootstrapSims: 0,
      });
      models.push({
        pathModel: c.id,
        label: c.label,
        meanPathR2: r.meanPathR2,
        pooledPathAICc: r.pooledPathAICc,
        altR2: r.altR2,
        altAdjR2: r.altAdjR2,
        primaryParam: r.stressParams?.[0] || null,
        targetBx: r.targetBx?.estimate ?? r.distributionFit?.bxLife?.B10?.estimate ?? null,
        b10: r.distributionFit?.bxLife?.B10?.estimate ?? null,
        nValidUnits: r.pathResults.length,
        best: false,
        selected: false,
      });
    } catch (e) {
      excluded.push({ pathModel: c.id, label: c.label, reason: e.message });
    }
  }

  models.sort((a, b) => {
    const finA = Number.isFinite(a.pooledPathAICc);
    const finB = Number.isFinite(b.pooledPathAICc);
    if (finA && finB) return a.pooledPathAICc - b.pooledPathAICc;
    if (finA !== finB) return finA ? -1 : 1;
    return (b.meanPathR2 ?? 0) - (a.meanPathR2 ?? 0);
  });

  if (models.length > 0) models[0].best = true;
  if (selectedPathModel) {
    const sel = models.find(m => m.pathModel === selectedPathModel);
    if (sel) sel.selected = true;
  }

  return {
    models,
    excluded,
    bestPathModel: models[0]?.pathModel || 'linear',
  };
}

/**
 * 열화 경로 예측 곡선 (차트용)
 */
export function predictDegradationPath(fit, modelType, tMax, nPoints = 100, tMinObs = 0) {
  const pts = [];
  const tStart = (modelType === 'log' || modelType === 'lloyd')
    ? (tMinObs > 0 ? Math.max(tMinObs * 0.9, tMax / nPoints) : tMax / nPoints)
    : 0;
  for (let i = 0; i <= nPoints; i++) {
    const t = tStart + ((tMax - tStart) * i) / nPoints;
    pts.push({ time: t, value: evalPathModel(modelType, fit, t) });
  }
  return pts;
}

// ═══════════════════════════════════════════════════════════════
// 3. 파괴 열화 (Destructive Degradation) 직접 정규 MLE 엔진
// Ref: Meeker & Escobar (1998), Ch. 13 & 21; JMP Destructive Degradation
//   Y(t, S) ~ N(μ(t, S), σ²)
//   μ(t, S) = β₀ + β₁ · φ(t) · exp(Σ γ_j (x_j - x̄_j))
//   F(t | S_use) = Φ(sign · (μ(t, S_use) - D_f) / σ)
// ═══════════════════════════════════════════════════════════════
function phiTransform(pathModel, t) {
  if (pathModel === 'sqrt') return Math.sqrt(Math.max(t, 0));
  if (pathModel === 'log1p') return Math.log1p(Math.max(t, 0));
  return Math.max(t, 0);
}

function phiInverse(pathModel, val) {
  if (!Number.isFinite(val)) return NaN;
  if (pathModel === 'sqrt') return val >= 0 ? val * val : NaN;
  if (pathModel === 'log1p') {
    if (val < 0 || val > 700) return NaN;
    return Math.expm1(val);
  }
  return val >= 0 ? val : NaN;
}

export function analyzeDestructiveDegradation(data, {
  threshold,
  direction = 'decreasing',
  stressSpecs = [],
  pathModel = 'linear',
  responseDist = 'normal',
  confidence = 0.95,
} = {}) {
  if (!Number.isFinite(threshold)) {
    throw new Error('유효한 고장 임계값(Threshold)을 입력하세요.');
  }
  if (!['linear', 'sqrt', 'log1p', 'log1p_time'].includes(pathModel)) {
    throw new Error(`지원하지 않는 파괴 열화 경로 모델: ${pathModel}`);
  }
  const isLogTimeAccel = pathModel === 'log1p_time';
  if (!['increasing', 'decreasing'].includes(direction)) {
    throw new Error(`지원하지 않는 열화 방향: ${direction}`);
  }
  if (!['normal', 'lognormal'].includes(responseDist)) {
    throw new Error(`지원하지 않는 응답 분포: ${responseDist}`);
  }
  const isLogN = responseDist === 'lognormal';
  if (isLogN && threshold <= 0) {
    throw new Error('로그정규(Lognormal) 응답 분포에서는 고장 임계값이 0보다 커야 합니다.');
  }
  const workThreshold = isLogN ? Math.log(threshold) : threshold;
  const conf = Number(confidence);
  if (!Number.isFinite(conf) || conf < 0.5 || conf >= 1) {
    throw new Error('신뢰수준은 50% 이상 100% 미만이어야 합니다.');
  }

  const effectiveSpecs = Array.isArray(stressSpecs)
    ? stressSpecs.map(s => ({
        name: String(s.name || '스트레스'),
        type: s.type || 'reciprocal_k',
        useVal: Number(s.useVal),
      }))
    : [];
  const p = effectiveSpecs.length;
  const xUse = effectiveSpecs.map(sp => transformStressValue(sp.useVal, sp.type));

  const obs = [];
  let sumLnY = 0;
  for (const d of data || []) {
    const time = Number(d.time);
    const value = Number(d.value);
    if (!Number.isFinite(time) || time < 0 || !Number.isFinite(value)) continue;
    if (isLogN && value <= 0) {
      throw new Error(`로그정규(Lognormal) 응답 분포에서는 모든 측정값이 0보다 커야 합니다 (입력값: ${value}).`);
    }
    const workValue = isLogN ? Math.log(value) : value;
    if (isLogN) sumLnY += workValue;
    let rawStresses = [];
    if (p > 0) {
      if (Array.isArray(d.stresses)) {
        rawStresses = d.stresses.slice(0, p).map(Number);
      } else if (p === 1) {
        rawStresses = [Number(d.stress)];
      } else {
        rawStresses = [Number(d.stress), Number(d.stress2)];
      }
      if (rawStresses.length < p || rawStresses.some(v => !Number.isFinite(v))) continue;
      // 스트레스 변환 검증
      const xVals = rawStresses.map((rv, j) => transformStressValue(rv, effectiveSpecs[j].type));
      obs.push({ time, value, workValue, rawStresses, xVals, phi: phiTransform(pathModel, time) });
    } else {
      obs.push({ time, value, workValue, rawStresses: [], xVals: [], phi: phiTransform(pathModel, time) });
    }
  }

  const n = obs.length;
  if (n < p + 4) {
    throw new Error(`파괴 열화 분석(스트레스 ${p}요인)에는 최소 ${p + 4}개 이상의 유효 관측치가 필요합니다 (현재: ${n}개).`);
  }
  const uniqueTimes = new Set(obs.map(o => o.time));
  if (uniqueTimes.size < 2) {
    throw new Error('시간 변화 추정을 위해 최소 2개 이상의 서로 다른 시점이 필요합니다.');
  }

  // 표준화 (작업 공간: Normal → y, Lognormal → ln y)
  const yMean = obs.reduce((s, o) => s + o.workValue, 0) / n;
  const yVar = obs.reduce((s, o) => s + (o.workValue - yMean) ** 2, 0) / n;
  const yStd = Math.sqrt(yVar);
  if (yStd < 1e-12) {
    throw new Error('모든 측정값이 동일하여 파괴 열화 모델을 적합할 수 없습니다.');
  }
  const phiScale = Math.max(...obs.map(o => o.phi));
  if (phiScale < 1e-12) {
    throw new Error('시간 변환값의 분산이 없어 분석할 수 없습니다.');
  }
  const timeScaleRaw = Math.max(1e-12, ...obs.map(o => o.time));

  const xMeans = new Array(p).fill(0);
  const xStds = new Array(p).fill(1);
  if (p > 0) {
    for (let j = 0; j < p; j++) {
      xMeans[j] = obs.reduce((s, o) => s + o.xVals[j], 0) / n;
      const v = obs.reduce((s, o) => s + (o.xVals[j] - xMeans[j]) ** 2, 0) / n;
      const sd = Math.sqrt(v);
      if (sd < 1e-10) {
        throw new Error(`스트레스 요인 '${effectiveSpecs[j].name}'의 값이 단일 수준입니다. 2개 이상의 수준을 입력하거나 단일 조건 모드를 사용하세요.`);
      }
      xStds[j] = sd;
    }
    // 다중공선성 검사 (X^T X 가역성)
    if (p >= 2) {
      const m = p + 1;
      const XtX = Array.from({ length: m }, () => new Array(m).fill(0));
      for (const o of obs) {
        const row = [1, ...o.xVals.map((xv, j) => (xv - xMeans[j]) / xStds[j])];
        for (let r = 0; r < m; r++) {
          for (let c = 0; c < m; c++) XtX[r][c] += row[r] * row[c];
        }
      }
      const invTest = invMatrix(XtX);
      if (!invTest) {
        throw new Error('스트레스 조건 간 다중공선성(수준 조합 부족)으로 가속 계수를 분리 추정할 수 없습니다.');
      }
    }
  }

  const yTilde = obs.map(o => (o.workValue - yMean) / yStd);
  const phiTilde = obs.map(o => o.phi / phiScale);
  const zMat = obs.map(o => o.xVals.map((xv, j) => (xv - xMeans[j]) / xStds[j]));
  const zUse = xUse.map((xv, j) => (xv - xMeans[j]) / xStds[j]);

  // 2단계 초기값 추정
  const sign = direction === 'increasing' ? 1 : -1;
  const olsSimple = (xs, ys) => {
    const m = xs.length;
    const xm = xs.reduce((s, v) => s + v, 0) / m;
    const ym = ys.reduce((s, v) => s + v, 0) / m;
    let num = 0, den = 0;
    for (let i = 0; i < m; i++) {
      num += (xs[i] - xm) * (ys[i] - ym);
      den += (xs[i] - xm) ** 2;
    }
    const b1 = den > 1e-15 ? num / den : sign * 0.5;
    const b0 = ym - b1 * xm;
    return { b0, b1 };
  };

  const baseOls = olsSimple(phiTilde, yTilde);
  const resVarBase = Math.max(
    1e-4,
    yTilde.reduce((s, y, i) => s + (y - (baseOls.b0 + baseOls.b1 * phiTilde[i])) ** 2, 0) / n
  );

  // 스트레스 그룹핑
  const groupMap = new Map();
  for (let i = 0; i < n; i++) {
    const o = obs[i];
    const key = p === 0 ? '__single__' : o.rawStresses.join(' | ');
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        key,
        rawStresses: o.rawStresses,
        xVals: o.xVals,
        zVals: zMat[i],
        points: [],
        phiT: [],
        yT: [],
      });
    }
    const g = groupMap.get(key);
    g.points.push({ time: o.time, value: o.value });
    g.phiT.push(phiTilde[i]);
    g.yT.push(yTilde[i]);
  }
  const groups = Array.from(groupMap.values());

  const initC = new Array(p).fill(0);
  let initB0 = baseOls.b0;
  let initB1 = baseOls.b1;
  if (p > 0) {
    // 그룹별 OLS 기울기를 이용해 초기 c 추정
    const t0Vals = yTilde.filter((_, i) => obs[i].time === 0);
    if (t0Vals.length >= 2) {
      initB0 = t0Vals.reduce((s, v) => s + v, 0) / t0Vals.length;
    }
    const regRows = [];
    for (const g of groups) {
      const uniqueG = new Set(g.phiT);
      if (uniqueG.size < 2) continue;
      // 공통 절편 initB0 가정 기울기 우선 시도
      let num = 0, den = 0;
      for (let i = 0; i < g.phiT.length; i++) {
        num += g.phiT[i] * (g.yT[i] - initB0);
        den += g.phiT[i] * g.phiT[i];
      }
      const slopeG = den > 1e-12 ? num / den : 0;
      if (Math.abs(slopeG) > 1e-6 && slopeG * sign > 0) {
        regRows.push({ z: g.zVals, lnSlope: Math.log(Math.abs(slopeG)) });
      }
    }
    if (regRows.length >= p + 1) {
      const m = p + 1;
      const A = Array.from({ length: m }, () => new Array(m).fill(0));
      const b = new Array(m).fill(0);
      for (const rr of regRows) {
        const rv = [1, ...rr.z];
        for (let r = 0; r < m; r++) {
          b[r] += rv[r] * rr.lnSlope;
          for (let c = 0; c < m; c++) A[r][c] += rv[r] * rv[c];
        }
      }
      const sol = solveLinear(A, b);
      if (sol && sol.every(Number.isFinite)) {
        initB1 = sign * Math.exp(Math.max(-10, Math.min(10, sol[0])));
        for (let j = 0; j < p; j++) {
          initC[j] = Math.max(-6, Math.min(6, sol[j + 1]));
        }
      }
    }
  }

  const LOG2PI = Math.log(2 * Math.PI);
  const negLL = (theta) => {
    const b0 = theta[0];
    const b1 = theta[1];
    const lnSig = theta[2];
    if (lnSig < -14 || lnSig > 6) return 1e30;
    const sig = Math.exp(lnSig);
    let sse = 0;
    for (let i = 0; i < n; i++) {
      let eta = 0;
      for (let j = 0; j < p; j++) eta += theta[3 + j] * zMat[i][j];
      if (eta > 30 || eta < -30) return 1e30;
      const mu = isLogTimeAccel
        ? b0 + b1 * Math.log1p(obs[i].time * Math.exp(eta))
        : b0 + b1 * phiTilde[i] * Math.exp(eta);
      const diff = yTilde[i] - mu;
      sse += diff * diff;
    }
    const nll = 0.5 * n * LOG2PI + n * (lnSig + Math.log(yStd)) + sse / (2 * sig * sig);
    return Number.isFinite(nll) ? nll : 1e30;
  };

  const guesses = p === 0
    ? [
        [baseOls.b0, baseOls.b1, Math.log(Math.sqrt(resVarBase))],
        [initB0, initB1 * 0.8, Math.log(Math.sqrt(resVarBase) * 1.2)],
      ]
    : isLogTimeAccel
    ? [
        [initB0, initB1 / Math.max(0.5, phiScale), Math.log(Math.max(0.05, Math.sqrt(resVarBase) * 0.5)), ...initC],
        [baseOls.b0, (baseOls.b1 || sign * 0.5) / Math.max(0.5, phiScale), Math.log(Math.max(0.1, Math.sqrt(resVarBase))), ...new Array(p).fill(0)],
      ]
    : [
        [initB0, initB1, Math.log(Math.max(0.05, Math.sqrt(resVarBase) * 0.5)), ...initC],
        [initB0, initB1 * 0.8, Math.log(Math.max(0.05, Math.sqrt(resVarBase))), ...initC.map(v => v * 0.5)],
        [baseOls.b0, baseOls.b1 || sign * 0.5, Math.log(Math.max(0.1, Math.sqrt(resVarBase))), ...new Array(p).fill(0)],
      ];

  const opt = multiStartMinimize(negLL, guesses, { maxIter: 500, nmMaxIter: 5000 + 1000 * p });
  if (!opt || !Number.isFinite(opt.fval)) {
    throw new Error('파괴 열화 MLE 최적화에 수렴하지 못했습니다. 데이터와 스트레스 조건을 확인하세요.');
  }

  const thetaHat = opt.x;
  const b0Std = thetaHat[0];
  const b1Std = thetaHat[1];
  const lnSigStd = thetaHat[2];
  const cHat = thetaHat.slice(3);

  const beta0 = yMean + yStd * b0Std;
  const sigma = yStd * Math.exp(lnSigStd);
  const gammaHat = cHat.map((cj, j) => cj / xStds[j]);
  const etaUse = cHat.reduce((s, cj, j) => s + cj * zUse[j], 0);
  const beta1Base = isLogTimeAccel ? (yStd * b1Std) : (yStd * b1Std) / phiScale;
  const beta1Use = isLogTimeAccel ? beta1Base : beta1Base * Math.exp(etaUse);

  // 적합도 지표 (R², RMSE, AICc, BIC — Lognormal은 원척도 야코비안 반영)
  let ssRes = 0;
  let ssTot = 0;
  const residList = [];
  const muList = [];
  const cellResids = new Map();
  for (let i = 0; i < n; i++) {
    let eta = 0;
    for (let j = 0; j < p; j++) eta += cHat[j] * zMat[i][j];
    const mu = isLogTimeAccel
      ? yMean + yStd * (b0Std + b1Std * Math.log1p(obs[i].time * Math.exp(eta)))
      : yMean + yStd * (b0Std + b1Std * phiTilde[i] * Math.exp(eta));
    const rVal = obs[i].workValue - mu;
    residList.push(rVal);
    muList.push(mu);
    const cellKey = `${p === 0 ? 'S' : obs[i].rawStresses.join(',')}|${obs[i].time}`;
    if (!cellResids.has(cellKey)) cellResids.set(cellKey, []);
    cellResids.get(cellKey).push(rVal);
    ssRes += rVal * rVal;
    ssTot += (obs[i].workValue - yMean) ** 2;
  }
  const r2 = ssTot > 0 ? Math.max(0, 1 - ssRes / ssTot) : 0;
  const rmse = Math.sqrt(ssRes / n);

  // 시점별 잔차 이분산 감지 (Normal 모드에서 Lognormal 전환 권장 판단)
  const cellSds = [];
  for (const arr of cellResids.values()) {
    if (arr.length >= 2) {
      const mCell = arr.reduce((s, v) => s + v, 0) / arr.length;
      const sdCell = Math.sqrt(arr.reduce((s, v) => s + (v - mCell) ** 2, 0) / (arr.length - 1));
      cellSds.push(sdCell);
    }
  }
  let sdRatio = null;
  if (cellSds.length >= 2) {
    const minSd = Math.min(...cellSds);
    const maxSd = Math.max(...cellSds);
    if (minSd > 1e-9) sdRatio = maxSd / minSd;
  }
  const absRes = residList.map(Math.abs);
  const absMean = absRes.reduce((s, v) => s + v, 0) / n;
  const muAvg = muList.reduce((s, v) => s + v, 0) / n;
  let covRM = 0, varR = 0, varM = 0;
  for (let i = 0; i < n; i++) {
    const dr = absRes[i] - absMean;
    const dm = muList[i] - muAvg;
    covRM += dr * dm;
    varR += dr * dr;
    varM += dm * dm;
  }
  const absCorrResidMu = (varR > 1e-18 && varM > 1e-18) ? Math.abs(covRM / Math.sqrt(varR * varM)) : 0;
  const bpTest = computeBreuschPaganTest(residList, muList.map(m => [1, m]));
  const heteroscedasticWarning = Boolean(!isLogN && ((sdRatio !== null && sdRatio >= 4.0) || absCorrResidMu >= 0.45 || (n >= 12 && bpTest.significant)));

  // 순수오차(Pure Error) 기반 Lack-of-Fit F-검정 (동일 조건·시간 반복 측정 활용)
  const mCells = cellResids.size;
  const dfPE = n - mCells;
  const dfLOF = mCells - (p + 2);
  let lofTest = { available: false, reason: '반복 측정 셀 또는 자유도 부족' };
  if (dfPE >= 1 && dfLOF >= 1) {
    let ssPE = 0;
    for (const arr of cellResids.values()) {
      if (arr.length < 2) continue;
      const mCell = arr.reduce((s, v) => s + v, 0) / arr.length;
      for (const v of arr) ssPE += (v - mCell) ** 2;
    }
    const ssLOF = Math.max(0, ssRes - ssPE);
    if (ssPE > 1e-15) {
      const msLOF = ssLOF / dfLOF;
      const msPE = ssPE / dfPE;
      const fStat = msLOF / msPE;
      const pValue = Math.max(0, Math.min(1, fSF(fStat, dfLOF, dfPE)));
      lofTest = {
        available: true,
        fStat,
        dfLOF,
        dfPE,
        pValue,
        significant: pValue < 0.05,
        reason: null,
      };
    } else {
      lofTest = { available: false, reason: '반복 측정 오차가 0에 가까워 F-검정 불가' };
    }
  }

  // √t 경로 모델 불일치 감지 (선형 t 모델 c_lin 재적합 R² 대비 0.025 이상 낮을 때)
  let linearR2 = null;
  let pathMismatchWarning = false;
  if (pathModel === 'sqrt') {
    const tTilde = obs.map(o => o.time / timeScaleRaw);
    if (p === 0) {
      const linOls = olsSimple(tTilde, yTilde);
      let ssResLin = 0;
      for (let i = 0; i < n; i++) {
        const diff = obs[i].workValue - (yMean + yStd * (linOls.b0 + linOls.b1 * tTilde[i]));
        ssResLin += diff * diff;
      }
      linearR2 = ssTot > 0 ? Math.max(0, 1 - ssResLin / ssTot) : 0;
    } else {
      const linSseObj = (th) => {
        const b0l = th[0];
        const b1l = th[1];
        let sse = 0;
        for (let i = 0; i < n; i++) {
          let eta = 0;
          for (let j = 0; j < p; j++) eta += th[2 + j] * zMat[i][j];
          if (eta > 30 || eta < -30) return 1e30;
          const d = yTilde[i] - (b0l + b1l * tTilde[i] * Math.exp(eta));
          sse += d * d;
        }
        return Number.isFinite(sse) ? sse : 1e30;
      };
      const initCLin = cHat.map(v => Math.max(-6, Math.min(6, 2 * v)));
      const linOpt = multiStartMinimize(linSseObj, [
        [b0Std, b1Std, ...initCLin],
        [baseOls.b0, baseOls.b1 || sign * 0.5, ...new Array(p).fill(0)],
      ], { maxIter: 150, nmMaxIter: 1500 });
      if (linOpt && Number.isFinite(linOpt.fval)) {
        const ssResLin = linOpt.fval * yStd * yStd;
        linearR2 = ssTot > 0 ? Math.max(0, 1 - ssResLin / ssTot) : 0;
      }
    }
    if (linearR2 !== null) {
      pathMismatchWarning = (linearR2 - r2) > 0.025;
    }
  }
  const kParams = p + 3;
  const jacobianTerm = isLogN ? -sumLnY : 0;
  const ll = -opt.fval + jacobianTerm;
  const aicc = n - kParams - 1 > 0
    ? -2 * ll + 2 * kParams + (2 * kParams * (kParams + 1)) / (n - kParams - 1)
    : Infinity;
  const bic = -2 * ll + kParams * Math.log(n);

  // 관측 Fisher Hessian 공분산 (표준화 공간)
  const H = centralHessian(negLL, thetaHat, 1e-5);
  const covStd = invMatrix(H);
  const hasCov = Boolean(covStd && covStd.every((row, i) => Number.isFinite(row[i]) && row[i] >= 0));
  const zCrit = normalPPF((1 + conf) / 2);

  // 방향 일치 여부
  const directionMismatch = (beta1Use * sign <= 0);

  // 스트레스 물리 파라미터 해석
  const timeExpFactor = pathModel === 'sqrt' ? 2 : 1;
  let logCount = 0;
  const totalLogCount = effectiveSpecs.filter(s => s.type === 'log').length;
  const stressParams = effectiveSpecs.map((spec, j) => {
    const gammaJ = gammaHat[j];
    const seC = hasCov ? Math.sqrt(Math.max(0, covStd[3 + j][3 + j])) : null;
    const seGamma = seC !== null ? seC / xStds[j] : null;
    const zStat = (seGamma !== null && seGamma > 0) ? gammaJ / seGamma : null;
    const pValue = zStat !== null ? Math.max(0, Math.min(1, 2 * normalSF(Math.abs(zStat)))) : null;
    const significant = pValue !== null ? pValue < (1 - conf) : null;
    if (spec.type === 'reciprocal_k') {
      const factor = -1000 * K_B * timeExpFactor;
      const val = gammaJ * factor;
      const se = seGamma !== null ? Math.abs(seGamma * factor) : null;
      return {
        name: spec.name,
        type: spec.type,
        symbol: 'Ea',
        shortLabel: 'Ea',
        latexSymbol: 'E_a',
        unit: 'eV',
        coef: gammaJ,
        value: val,
        se,
        zStat, pValue, significant,
        lower: se !== null ? val - zCrit * se : null,
        upper: se !== null ? val + zCrit * se : null,
      };
    }
    if (spec.type === 'log') {
      logCount++;
      const sub = totalLogCount > 1 ? String(logCount) : '';
      const subUnicode = totalLogCount > 1 ? (logCount === 1 ? '₁' : logCount === 2 ? '₂' : '₃') : '';
      const val = gammaJ * timeExpFactor;
      const se = seGamma !== null ? Math.abs(seGamma * timeExpFactor) : null;
      return {
        name: spec.name,
        type: spec.type,
        symbol: `n${sub}`,
        shortLabel: `n${subUnicode}`,
        latexSymbol: sub ? `n_${sub}` : 'n',
        unit: '',
        coef: gammaJ,
        value: val,
        se,
        zStat, pValue, significant,
        lower: se !== null ? val - zCrit * se : null,
        upper: se !== null ? val + zCrit * se : null,
      };
    }
    if (spec.type === 'linear') {
      const val = gammaJ * timeExpFactor;
      const se = seGamma !== null ? Math.abs(seGamma * timeExpFactor) : null;
      return {
        name: spec.name,
        type: spec.type,
        symbol: 'B',
        shortLabel: 'B',
        latexSymbol: 'B',
        unit: '',
        coef: gammaJ,
        value: val,
        se,
        zStat, pValue, significant,
        lower: se !== null ? val - zCrit * se : null,
        upper: se !== null ? val + zCrit * se : null,
      };
    }
    const val = -gammaJ * timeExpFactor;
    const se = seGamma !== null ? Math.abs(seGamma * timeExpFactor) : null;
    return {
      name: spec.name,
      type: spec.type,
      symbol: 'C',
      shortLabel: 'C',
      latexSymbol: 'C',
      unit: '',
      coef: gammaJ,
      value: val,
      se,
      zStat, pValue, significant,
      lower: se !== null ? val - zCrit * se : null,
      upper: se !== null ? val + zCrit * se : null,
    };
  });

  // 기본 모수 SE / CI (표시용)
  const seBeta0 = hasCov ? yStd * Math.sqrt(Math.max(0, covStd[0][0])) : null;
  const seSigma = hasCov ? sigma * Math.sqrt(Math.max(0, covStd[2][2])) : null;
  const lnBeta1UseFn = (th) => {
    if (isLogTimeAccel) return Math.log(Math.max(1e-30, Math.abs(th[1])));
    const eta = th.slice(3).reduce((s, cj, j) => s + cj * zUse[j], 0);
    return Math.log(Math.max(1e-30, Math.abs(th[1]))) + eta;
  };
  let seBeta1Use = null;
  if (hasCov && Math.abs(beta1Use) > 1e-30) {
    const eps = 1e-5;
    const g = thetaHat.map((v, i) => {
      const step = eps * Math.max(1, Math.abs(v));
      const up = thetaHat.slice(); up[i] += step;
      const um = thetaHat.slice(); um[i] -= step;
      return (lnBeta1UseFn(up) - lnBeta1UseFn(um)) / (2 * step);
    });
    let varLn = 0;
    for (let i = 0; i < g.length; i++) {
      for (let j = 0; j < g.length; j++) varLn += g[i] * g[j] * covStd[i][j];
    }
    seBeta1Use = Math.abs(beta1Use) * Math.sqrt(Math.max(0, varLn));
  }

  // 사용조건 z-점수 및 F(t | S_use) + Delta Method CI (JMP 표준)
  const evalZ = (th, t) => {
    const b0 = yMean + yStd * th[0];
    const eta = th.slice(3).reduce((s, cj, j) => s + cj * zUse[j], 0);
    const sig = yStd * Math.exp(th[2]);
    const mu = isLogTimeAccel
      ? b0 + (yStd * th[1]) * Math.log1p(Math.max(0, t) * Math.exp(Math.max(-30, Math.min(30, eta))))
      : b0 + ((yStd * th[1]) / phiScale) * Math.exp(eta) * phiTransform(pathModel, t);
    return sign * ((mu - workThreshold) / sig);
  };

  const evalCDFWithCI = (t) => {
    const zVal = evalZ(thetaHat, t);
    const f = normalCDF(zVal);
    if (!hasCov) return { f, lower: null, upper: null };
    const eps = 1e-5;
    const grad = thetaHat.map((v, i) => {
      const step = eps * Math.max(1, Math.abs(v));
      const up = thetaHat.slice(); up[i] += step;
      const um = thetaHat.slice(); um[i] -= step;
      return (evalZ(up, t) - evalZ(um, t)) / (2 * step);
    });
    let varZ = 0;
    for (let i = 0; i < grad.length; i++) {
      for (let j = 0; j < grad.length; j++) varZ += grad[i] * grad[j] * covStd[i][j];
    }
    const seZ = Math.sqrt(Math.max(0, varZ));
    return {
      f,
      lower: normalCDF(zVal - zCrit * seZ),
      upper: normalCDF(zVal + zCrit * seZ),
    };
  };

  const evalQuantile = (th, q) => {
    const zq = normalPPF(q);
    const b0 = yMean + yStd * th[0];
    const eta = th.slice(3).reduce((s, cj, j) => s + cj * zUse[j], 0);
    const sig = yStd * Math.exp(th[2]);
    if (isLogTimeAccel) {
      const b1l = yStd * th[1];
      if (b1l * sign <= 0) return NaN;
      const phiQ = (workThreshold - b0 + sign * zq * sig) / b1l;
      if (phiQ <= 0) return 0;
      if (phiQ > 700) return NaN;
      return Math.expm1(phiQ) / Math.exp(Math.max(-30, Math.min(30, eta)));
    }
    const b1u = ((yStd * th[1]) / phiScale) * Math.exp(eta);
    if (b1u * sign <= 0) return NaN;
    const phiQ = (workThreshold - b0 + sign * zq * sig) / b1u;
    if (phiQ <= 0) return 0;
    return phiInverse(pathModel, phiQ);
  };

  const bxLife = {};
  for (const [label, q] of [['B1', 0.01], ['B5', 0.05], ['B10', 0.10], ['B50', 0.50], ['B90', 0.90]]) {
    const est = evalQuantile(thetaHat, q);
    if (!Number.isFinite(est) || est <= 0) {
      bxLife[label] = est === 0 ? { estimate: 0, lower: 0, upper: 0 } : null;
      continue;
    }
    let lower = null;
    let upper = null;
    if (hasCov) {
      const eps = 1e-5;
      const lnQ = (th) => {
        const val = evalQuantile(th, q);
        return Number.isFinite(val) && val > 0 ? Math.log(val) : NaN;
      };
      const grad = thetaHat.map((v, i) => {
        const step = eps * Math.max(1, Math.abs(v));
        const up = thetaHat.slice(); up[i] += step;
        const um = thetaHat.slice(); um[i] -= step;
        return (lnQ(up) - lnQ(um)) / (2 * step);
      });
      if (grad.every(Number.isFinite)) {
        let varLn = 0;
        for (let i = 0; i < grad.length; i++) {
          for (let j = 0; j < grad.length; j++) varLn += grad[i] * grad[j] * covStd[i][j];
        }
        const seLn = Math.sqrt(Math.max(0, varLn));
        lower = est * Math.exp(-zCrit * seLn);
        upper = est * Math.exp(zCrit * seLn);
      }
    }
    bxLife[label] = { estimate: est, lower, upper };
  }

  // t=0 초기 불량 확률
  const f0 = normalCDF(evalZ(thetaHat, 0));

  // 스트레스 그룹별 곡선 & AF 계산
  const scatterGroups = groups.map(g => {
    const etaG = cHat.reduce((s, cj, j) => s + cj * g.zVals[j], 0);
    const rateRatio = Math.exp(etaG - etaUse);
    const afTime = pathModel === 'sqrt' ? rateRatio * rateRatio : rateRatio;
    const b1G = isLogTimeAccel ? beta1Base : beta1Base * Math.exp(etaG);
    const tMaxG = Math.max(...g.points.map(pt => pt.time));
    const curve = [];
    for (let i = 0; i <= 50; i++) {
      const t = (tMaxG * i) / 50;
      const mu = isLogTimeAccel
        ? beta0 + beta1Base * Math.log1p(t * Math.exp(Math.max(-30, Math.min(30, etaG))))
        : beta0 + b1G * phiTransform(pathModel, t);
      if (isLogN) {
        curve.push({
          time: t,
          mean: Math.exp(Math.min(700, mu)),
          upper2s: Math.exp(Math.min(700, mu + 2 * sigma)),
          lower2s: Math.exp(Math.min(700, mu - 2 * sigma)),
        });
      } else {
        curve.push({ time: t, mean: mu, upper2s: mu + 2 * sigma, lower2s: mu - 2 * sigma });
      }
    }
    return {
      key: g.key,
      rawStresses: g.rawStresses,
      nObs: g.points.length,
      rateSlope: b1G,
      afTime,
      points: g.points,
      curve,
    };
  });

  // 사용조건 F(t) 곡선 (80점, 로그 스케일용 양수 구간 — log1p 극단 외삽 폭주 방지)
  const b1Est = evalQuantile(thetaHat, 0.01);
  const b50Est = evalQuantile(thetaHat, 0.50);
  const b99Est = evalQuantile(thetaHat, 0.99);
  const maxObsTime = Math.max(...obs.map(o => o.time));
  const reasonableHi = (v) => Number.isFinite(v) && v > 0 && v <= Math.max(1e12, maxObsTime * 1e6);
  let tHi = reasonableHi(b99Est)
    ? b99Est * 1.15
    : (reasonableHi(b50Est) ? b50Est * 2 : Math.max(10, maxObsTime * 10));
  let tLo = reasonableHi(b1Est) && b1Est < tHi ? b1Est * 0.5 : tHi * 0.02;
  if (!Number.isFinite(tHi) || tHi <= 0) tHi = Math.max(10, maxObsTime);
  if (!Number.isFinite(tLo) || tLo <= 0 || tLo >= tHi) tLo = tHi * 0.02;

  const useX = [];
  const useCDF = [];
  const useLower = [];
  const useUpper = [];
  const nCurve = 80;
  for (let i = 0; i < nCurve; i++) {
    const t = tLo * Math.pow(tHi / tLo, i / (nCurve - 1));
    const res = evalCDFWithCI(t);
    useX.push(t);
    useCDF.push(res.f);
    useLower.push(res.lower);
    useUpper.push(res.upper);
  }

  const destResidPoints = residList.map((rVal, i) => {
    const stdResid = sigma > 0 ? rVal / sigma : 0;
    return {
      label: p > 0 ? obs[i].rawStresses.join(' / ') : '단일',
      time: obs[i].time,
      predicted: muList[i],
      resid: rVal,
      stdResid,
      isOutlier: Math.abs(stdResid) > 3.0,
    };
  });
  const destOutlierCount = destResidPoints.filter(pt => pt.isOutlier).length;

  const firstThermal = stressParams.find(sp => sp.type === 'reciprocal_k') || null;
  return {
    pathModel,
    responseDist,
    jacobianTerm,
    direction,
    threshold,
    confidence: conf,
    stressSpecs: effectiveSpecs,
    stressParams,
    Ea: firstThermal?.value ?? null,
    EaCI: firstThermal ? [firstThermal.lower, firstThermal.upper] : [null, null],
    beta0,
    beta0SE: seBeta0,
    beta1Use,
    beta1UseSE: seBeta1Use,
    sigma,
    sigmaSE: seSigma,
    sigmaCI: seSigma !== null ? [sigma * Math.exp(-zCrit * Math.sqrt(Math.max(0, covStd[2][2]))), sigma * Math.exp(zCrit * Math.sqrt(Math.max(0, covStd[2][2])))] : [null, null],
    gammaHat,
    r2,
    rmse,
    linearR2,
    pathMismatchWarning,
    heteroscedasticWarning,
    bpTest,
    lofTest,
    residuals: { points: destResidPoints, outlierCount: destOutlierCount },
    sdRatio,
    absCorrResidMu,
    ll,
    aicc,
    bic,
    f0,
    hasCov,
    directionMismatch,
    nObs: n,
    nGroups: groups.length,
    bxLife,
    scatterGroups,
    useCurve: { x: useX, cdf: useCDF, cdfLower: useLower, cdfUpper: useUpper },
    cdf: (t) => evalCDFWithCI(Math.max(0, t)).f,
  };
}

/**
 * 파괴 열화 4개 시간 경로 자동 비교 (AICc 오름차순 정렬)
 */
export function compareDestructiveModels(data, options = {}) {
  const candidates = [
    { pathModel: 'linear', label: '선형 (t)' },
    { pathModel: 'sqrt', label: '확산 (√t)' },
    { pathModel: 'log1p', label: '로그 (ln(t+1))' },
    { pathModel: 'log1p_time', label: '로그 시간가속 (ln(AF·t+1))' },
  ];
  const selectedModel = options.pathModel || 'linear';
  const rows = [];
  for (const c of candidates) {
    try {
      const r = analyzeDestructiveDegradation(data, {
        ...options,
        pathModel: c.pathModel,
        responseDist: options.responseDist || 'normal',
      });
      rows.push({
        pathModel: c.pathModel,
        label: c.label,
        aicc: r.aicc,
        r2: r.r2,
        b10: r.bxLife?.B10?.estimate ?? null,
        lofP: r.lofTest?.available ? r.lofTest.pValue : null,
        directionMismatch: r.directionMismatch,
        best: false,
        selected: c.pathModel === selectedModel,
      });
    } catch {
      // 개별 경로 부적합/수렴 실패 시 제외
    }
  }
  rows.sort((a, b) => {
    const aOk = !a.directionMismatch && Number.isFinite(a.aicc);
    const bOk = !b.directionMismatch && Number.isFinite(b.aicc);
    if (aOk !== bOk) return aOk ? -1 : 1;
    return (Number.isFinite(a.aicc) ? a.aicc : Infinity) - (Number.isFinite(b.aicc) ? b.aicc : Infinity);
  });
  if (rows.length > 0 && Number.isFinite(rows[0].aicc)) rows[0].best = true;
  return rows;
}
