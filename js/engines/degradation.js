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
import { tPPF } from '../core/special-math.js';
import { solveLinear, invMatrix, cholesky } from '../core/optimizer.js';
import { transformStressValue } from './alt-analysis.js';
import { analyze as analyzeLife } from './life-analysis.js';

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

function quantileArr(sorted, q) {
  if (!sorted.length) return null;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo]);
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
  const tHi = Math.max(tMax, tLo + 1);
  const yLo = evalPathModel(model, fit, tLo);
  const yHi = evalPathModel(model, fit, tHi);
  const slope = yHi - yLo;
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
} = {}) {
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
    } catch {
      lifetimeDist = null;
    }
  }

  const allPoints = unitIds.flatMap(id => groups[id]);
  const globalModels = fitAllDegradationModels(allPoints).map(m => {
    const ps = pooledStats[m.model];
    return {
      ...m,
      meanR2: ps?.meanR2 ?? m.r2,
      meanAdjR2: ps?.meanAdjR2 ?? m.adjR2,
      pooledAICc: ps?.pooledAICc ?? m.aicc,
      best: m.model === commonModel,
    };
  });
  globalModels.sort((a, b) => {
    if (a.model === commonModel) return -1;
    if (b.model === commonModel) return 1;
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
  bootstrapSims = 0,
  bootstrapSeed = 20260401,
} = {}) {
  if (!Number.isFinite(threshold)) throw new Error('유효한 고장 임계값(Threshold)을 입력하세요.');
  if (!['linear', 'exponential', 'sqrt'].includes(pathModel)) {
    throw new Error(`지원하지 않는 ADT 경로 모델: ${pathModel}`);
  }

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

    if (!units[d.id]) {
      units[d.id] = {
        id: d.id,
        stress: rawStresses[0],
        rawStresses,
        points: [],
      };
    }
    units[d.id].points.push({ time, value });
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

  // 스트레스별 물리 파라미터 & Student-t CI
  const stressParams = effectiveSpecs.map((spec, j) => {
    const aj = alphaCoefs[j];
    const seAj = df > 0 ? Math.sqrt(Math.max(0, s2 * invZtZ[j + 1][j + 1])) / xScales[j] : null;
    const ciA = (seAj !== null && tCrit !== null) ? [aj - tCrit * seAj, aj + tCrit * seAj] : [null, null];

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
    } catch {
      distributionFit = null;
    }
  }

  // 가속 파라미터 하한 기준 보수적 B10 (온도 포함 모델은 Ea 하한, IPL 단독 등 비온도 모델은 1번 가속 파라미터 하한)
  const conservativeEa = (EaCI[0] !== null && Number.isFinite(EaCI[0]) && EaCI[0] > 0) ? EaCI[0] : null;
  const consIdx = thermalParam ? stressParams.indexOf(thermalParam) : (stressParams.length > 0 ? 0 : -1);
  const targetParam = consIdx >= 0 ? stressParams[consIdx] : null;
  const consVal = (targetParam?.ci?.[0] !== null && Number.isFinite(targetParam?.ci?.[0]) && targetParam.ci[0] > 0)
    ? targetParam.ci[0]
    : null;
  let conservativeB10 = null;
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
      } catch {
        const sc = consLifetimes.slice().sort((a, b) => a - b);
        conservativeB10 = sc[Math.floor(0.1 * (sc.length - 1))] ?? null;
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

  // 선택적 Parametric Bootstrap CI (회귀 계수 불확실성 → 사용조건 B10/B50 CI 전파)
  let bootstrapB10CI = [null, null];
  let bootstrapB50CI = [null, null];
  const nBoot = Math.max(0, Math.round(Number(bootstrapSims) || 0));
  if (nBoot >= 50 && df > 0 && s2 > 0) {
    const covStdScaled = invZtZ.map(row => row.map(v => v * s2));
    const L = cholesky(covStdScaled);
    if (L) {
      const rng = createMulberry32(bootstrapSeed);
      const b10Draws = [];
      const b50Draws = [];
      for (let m = 0; m < nBoot; m++) {
        const zVec = Array.from({ length: dim }, () => sampleStdNormal(rng));
        const cDraw = coefStd.map((val, r) => {
          let delta = 0;
          for (let c = 0; c <= r; c++) delta += L[r][c] * zVec[c];
          return val + delta;
        });
        const aDraw = cDraw.slice(1).map((cj, j) => cj / xScales[j]);
        const drawTimes = [];
        for (const pr of pathResults) {
          let lnR = 0;
          for (let j = 0; j < p; j++) lnR += aDraw[j] * (pr.xVals[j] - xUse[j]);
          if (Math.abs(timeScalePower * lnR) > 35) continue;
          const tD = calcUnitPseudoTime(pr, Math.exp(timeScalePower * lnR), threshold, direction, pathModel);
          if (Number.isFinite(tD) && tD > 0) drawTimes.push(tD);
        }
        if (drawTimes.length >= 3) {
          drawTimes.sort((a, b) => a - b);
          b10Draws.push(quantileArr(drawTimes, 0.1));
          b50Draws.push(quantileArr(drawTimes, 0.5));
        }
      }
      if (b10Draws.length >= Math.floor(nBoot * 0.5)) {
        b10Draws.sort((a, b) => a - b);
        b50Draws.sort((a, b) => a - b);
        const lo = (1 - confidence) / 2;
        const hi = 1 - lo;
        bootstrapB10CI = [quantileArr(b10Draws, lo), quantileArr(b10Draws, hi)];
        bootstrapB50CI = [quantileArr(b50Draws, lo), quantileArr(b50Draws, hi)];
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
  const meanLinearR2 = pathModel === 'sqrt'
    ? pathResults.reduce((s, pr) => s + (pr.linearR2 ?? 0), 0) / pathResults.length
    : null;
  const pathMismatchWarning = pathModel === 'sqrt' && meanLinearR2 !== null && (meanLinearR2 - meanPathR2 > 0.025);

  return {
    pathResults,
    meanPathR2,
    meanLinearR2,
    pathMismatchWarning,
    stressAverages,
    stressSpecs: effectiveSpecs,
    stressParams,
    coefVector,
    Ea,
    EaSE,
    EaCI,
    conservativeEa,
    conservativeB10,
    conservativeParam,
    bootstrapSims: nBoot,
    bootstrapB10CI,
    bootstrapB50CI,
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
    meanPseudo: pseudoLifetimes.length > 0
      ? pseudoLifetimes.reduce((s, v) => s + v, 0) / pseudoLifetimes.length
      : null,
    threshold,
    direction,
    pathModel,
    confidence,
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
