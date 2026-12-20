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
import { analyze as analyzeLife } from './life-analysis.js';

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
  const pooledStats = {};
  for (const key of candidateKeys) {
    const matched = unitIds
      .map(id => unitModelsMap[id].find(m => m.model === key))
      .filter(Boolean);
    if (matched.length !== unitIds.length) continue;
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
 * 2. 가속 열화 시험 (ADT) 분석 — Arrhenius + 개별 시료 물리 AF 외삽
 *    지원 경로: linear, exponential, sqrt
 */
export function analyzeADT(data, {
  threshold,
  direction = 'increasing',
  useTemp = 25,
  pathModel = 'linear',
  lifetimeDist = 'weibull',
  confidence = 0.9,
} = {}) {
  if (!Number.isFinite(threshold)) throw new Error('유효한 고장 임계값(Threshold)을 입력하세요.');
  if (!['linear', 'exponential', 'sqrt'].includes(pathModel)) {
    throw new Error(`지원하지 않는 ADT 경로 모델: ${pathModel}`);
  }
  const tkUse = useTemp + K_OFF;
  if (tkUse <= 0) throw new Error('사용 온도는 절대영도보다 높아야 합니다.');

  const units = {};
  for (const d of data || []) {
    const stress = Number(d.stress);
    const time = Number(d.time);
    const value = Number(d.value);
    if (!Number.isFinite(stress) || !Number.isFinite(time) || !Number.isFinite(value)) continue;
    if (!units[d.id]) units[d.id] = { id: d.id, stress, points: [] };
    units[d.id].points.push({ time, value });
  }

  const unitList = Object.values(units);
  if (unitList.length < 3) {
    throw new Error('가속열화 분석에는 최소 3개 이상의 시료 데이터가 필요합니다.');
  }

  const pathResults = [];
  for (const u of unitList) {
    u.points.sort((a, b) => a.time - b.time);
    if (u.points.length < 2) continue;

    let fit;
    if (pathModel === 'exponential') {
      if (u.points.some(p => p.value <= 0)) continue;
      fit = fitLinearTransform(u.points, t => t, y => Math.log(y), Y => Math.exp(Y));
    } else if (pathModel === 'sqrt') {
      fit = fitLinearTransform(u.points, t => Math.sqrt(Math.max(t, 0)));
    } else {
      fit = fitLinearTransform(u.points, t => t);
    }
    if (!fit) continue;

    const validDir = direction === 'increasing' ? fit.b > 0 : fit.b < 0;
    if (!validDir) continue;

    pathResults.push({
      id: u.id,
      stress: u.stress,
      tempK: u.stress + K_OFF,
      a: pathModel === 'exponential' ? Math.exp(fit.a) : fit.a,
      aRaw: fit.a,
      b: fit.b,
      absB: Math.abs(fit.b),
      r2: fit.r2,
      points: u.points,
    });
  }

  if (pathResults.length < 3) {
    throw new Error('유효한 열화 방향성을 갖는 시료가 3개 미만입니다.');
  }

  const stressLevels = [...new Set(pathResults.map(p => p.stress))].sort((a, b) => a - b);
  if (stressLevels.length < 2) {
    throw new Error('Arrhenius 가속 적합을 위해 최소 2개 이상의 서로 다른 온도가 필요합니다.');
  }

  // 개별 시료 기반 Arrhenius OLS: ln(|b_i|) = α + β * (1000 / T_{K,i})
  // 여기서 β = -Ea / (1000 * k_B)  =>  Ea = -β * 1000 * k_B
  // (시료 수에 따른 자연 가중치 반영 + 정확한 자유도 df = n - 2)
  const xs = pathResults.map(pr => 1000 / pr.tempK);
  const ys = pathResults.map(pr => Math.log(pr.absB));
  const n = xs.length;
  const xMean = xs.reduce((s, v) => s + v, 0) / n;
  const yMean = ys.reduce((s, v) => s + v, 0) / n;

  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - xMean;
    const dy = ys[i] - yMean;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  if (sxx < 1e-18) throw new Error('온도 분산이 0이라 활성화 에너지를 추정할 수 없습니다.');

  const slope = sxy / sxx;
  const intercept = yMean - slope * xMean;
  const ssRes = ys.reduce((s, y, i) => s + (y - (intercept + slope * xs[i])) ** 2, 0);
  const altR2 = syy > 0 ? Math.max(0, 1 - ssRes / syy) : 1;

  const timeScalePower = pathModel === 'sqrt' ? 2 : 1;
  const factorEa = 1000 * K_B * timeScalePower;
  const Ea = -slope * factorEa;
  const A = Math.exp(intercept);

  let EaSE = null;
  let EaCI = [null, null];
  if (n > 2) {
    const s2 = ssRes / (n - 2);
    const slopeSE = Math.sqrt(Math.max(0, s2 / sxx));
    EaSE = slopeSE * factorEa;
    const tCrit = tPPF((1 + confidence) / 2, n - 2);
    EaCI = [Ea - tCrit * EaSE, Ea + tCrit * EaSE];
  }

  // 사용 온도에서의 평균 열화 속도
  const bUseMean = A * Math.exp(slope * (1000 / tkUse));

  // 각 시료의 개별 물리 AF 외삽:
  //   - linear / exponential: b_use,i = b_i / AF(T_i -> T_use)
  //   - sqrt (확산):          b_use,i = b_i / sqrt(AF(T_i -> T_use))
  const sign = direction === 'increasing' ? 1 : -1;
  const pseudoLifetimes = [];
  const unitsWithLifetimes = [];

  for (const pr of pathResults) {
    const afUnit = Math.exp((Ea / K_B) * (1 / tkUse - 1 / pr.tempK));
    const bUseUnit = pathModel === 'sqrt' ? pr.b / Math.sqrt(afUnit) : pr.b / afUnit;
    let tPseudo = Infinity;

    if (pathModel === 'exponential') {
      if (pr.a > 0 && threshold > 0) {
        const ratio = threshold / pr.a;
        const validRatio = (direction === 'increasing' && ratio > 1) || (direction === 'decreasing' && ratio < 1);
        if (validRatio && bUseUnit !== 0) {
          tPseudo = Math.log(ratio) / bUseUnit;
        }
      }
    } else if (pathModel === 'sqrt') {
      const g = (threshold - pr.a) / bUseUnit;
      if (g > 0) tPseudo = g * g;
    } else {
      tPseudo = (threshold - pr.a) / bUseUnit;
    }

    if (Number.isFinite(tPseudo) && tPseudo > 0) {
      pseudoLifetimes.push(tPseudo);
      unitsWithLifetimes.push({
        id: pr.id,
        stress: pr.stress,
        a: pr.a,
        b_est: pr.b,
        af: afUnit,
        b_use_individual: bUseUnit,
        tPseudo,
      });
    }
  }

  // 스트레스 수준별 기하평균 열화 속도 (차트 표시용)
  const stressAverages = stressLevels.map(stress => {
    const group = pathResults.filter(p => p.stress === stress);
    const geoMean = Math.exp(group.reduce((s, p) => s + Math.log(p.absB), 0) / group.length);
    return { stress, tempK: stress + K_OFF, invTK: 1 / (stress + K_OFF), meanSlope: geoMean, nUnits: group.length };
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

  // Ea 하한 기준 보수적 B10 (2단계 근사법의 Ea 불확실성 보완용)
  const conservativeEa = (EaCI[0] !== null && Number.isFinite(EaCI[0]) && EaCI[0] > 0) ? EaCI[0] : null;
  let conservativeB10 = null;
  if (conservativeEa !== null) {
    const consLifetimes = [];
    for (const pr of pathResults) {
      const afC = Math.exp((conservativeEa / K_B) * (1 / tkUse - 1 / pr.tempK));
      const bUseC = pathModel === 'sqrt' ? pr.b / Math.sqrt(afC) : pr.b / afC;
      let tC = Infinity;
      if (pathModel === 'exponential') {
        if (pr.a > 0 && threshold > 0) {
          const ratio = threshold / pr.a;
          const validRatio = (direction === 'increasing' && ratio > 1) || (direction === 'decreasing' && ratio < 1);
          if (validRatio && bUseC !== 0) tC = Math.log(ratio) / bUseC;
        }
      } else if (pathModel === 'sqrt') {
        const g = (threshold - pr.a) / bUseC;
        if (g > 0) tC = g * g;
      } else {
        tC = (threshold - pr.a) / bUseC;
      }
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

  const sortedPseudo = pseudoLifetimes.slice().sort((a, b) => a - b);
  const midP = Math.floor(sortedPseudo.length / 2);
  const sampleMedian = sortedPseudo.length === 0
    ? null
    : (sortedPseudo.length % 2 === 1 ? sortedPseudo[midP] : 0.5 * (sortedPseudo[midP - 1] + sortedPseudo[midP]));
  const medianLifetime = distributionFit?.bxLife?.B50?.estimate ?? sampleMedian;

  return {
    pathResults,
    stressAverages,
    Ea,
    EaSE,
    EaCI,
    conservativeEa,
    conservativeB10,
    medianLifetime,
    A,
    intercept,
    slope,
    altR2,
    useTemp,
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
export function predictDegradationPath(fit, modelType, tMax, nPoints = 100) {
  const pts = [];
  const tStart = modelType === 'log' || modelType === 'lloyd' ? tMax / nPoints : 0;
  for (let i = 0; i <= nPoints; i++) {
    const t = tStart + ((tMax - tStart) * i) / nPoints;
    pts.push({ time: t, value: evalPathModel(modelType, fit, t) });
  }
  return pts;
}
