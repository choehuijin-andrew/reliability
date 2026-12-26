/**
 * system-rbd.js — 계층형 Series-Parallel 시스템 RBD & 목표 수명 배분 엔진
 * REA v3.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Rausand & Høyland (2004), System Reliability Theory, Ch. 4 & 5
 * Ref: MIL-HDBK-338B (Electronic Reliability Design Handbook), Section 6 & 9
 *
 * 지원 구성: 직렬 체인 내 각 스테이지 = 단일(series) / 병렬(parallel) / k-out-of-n 중복
 * 지원 분포: Weibull 2P, Exponential 1P, Lognormal 2P
 * 목표 배분: 누적위험도 비례(ARINC 일반화) / 사용자 가중치 / 균등 배분
 */

import { Weibull, Exponential, Lognormal } from '../core/distributions.js';
import { normalPPF } from '../core/special-math.js';

function binomCoeff(n, k) {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  const kk = Math.min(k, n - k);
  let res = 1;
  for (let i = 1; i <= kk; i++) {
    res = (res * (n - kk + i)) / i;
  }
  return res;
}

export function evalUnitReliability(block, t) {
  if (t <= 0) return 1;
  const d = block.distribution || 'weibull';
  if (d === 'exponential') {
    const lambda = Number.isFinite(block.lambda) && block.lambda > 0 ? block.lambda : 1 / block.mttf;
    return Exponential.sf(t, lambda);
  }
  if (d === 'lognormal') {
    const mu = Number.isFinite(block.mu) ? block.mu : Math.log(block.median);
    return Lognormal.sf(t, mu, block.sigma);
  }
  return Weibull.sf(t, block.eta, block.beta);
}

export function evalUnitB10(block) {
  const d = block.distribution || 'weibull';
  if (d === 'exponential') {
    const mttf = Number.isFinite(block.mttf) && block.mttf > 0 ? block.mttf : 1 / block.lambda;
    return -mttf * Math.log(0.9);
  }
  if (d === 'lognormal') {
    const mu = Number.isFinite(block.mu) ? block.mu : Math.log(block.median);
    return Lognormal.quantile(0.1, mu, block.sigma);
  }
  return Weibull.quantile(0.1, block.eta, block.beta);
}

function solveUnitTargetParams(block, missionTime, targetUnitR) {
  const safeR = Math.max(1e-12, Math.min(1 - 1e-12, targetUnitR));
  const targetH = -Math.log(safeR);
  const d = block.distribution || 'weibull';
  if (d === 'exponential') {
    const targetMttf = missionTime / targetH;
    const targetB10 = -targetMttf * Math.log(0.9);
    return { targetScaleLabel: '목표 MTTF', targetScale: targetMttf, targetB10 };
  }
  if (d === 'lognormal') {
    const zR = normalPPF(safeR);
    // R(t) = 1 - Φ((ln t - μ)/σ) = Φ((μ - ln t)/σ) => μ* = ln(t) + z_R * σ
    const targetMu = Math.log(missionTime) + zR * block.sigma;
    const targetMedian = Math.exp(targetMu);
    const targetB10 = Lognormal.quantile(0.1, targetMu, block.sigma);
    return { targetScaleLabel: '목표 B50', targetScale: targetMedian, targetB10 };
  }
  // Weibull: exp(-(t/η)^β) = R* => η* = t / (-ln R*)^(1/β)
  const targetEta = missionTime / Math.pow(targetH, 1 / block.beta);
  const targetB10 = Weibull.quantile(0.1, targetEta, block.beta);
  return { targetScaleLabel: '목표 η', targetScale: targetEta, targetB10 };
}

export function evalStageReliability(config, r, n = 1, k = 1, ccfBeta = 0) {
  const rc = Math.max(0, Math.min(1, r));
  if (config === 'series' || n <= 1) return rc;
  const b = Number.isFinite(ccfBeta) && ccfBeta > 0 ? Math.min(0.999, ccfBeta) : 0;
  const rInd = b > 0 ? Math.pow(rc, 1 - b) : rc;
  const rCcf = b > 0 ? Math.pow(rc, b) : 1;
  if (config === 'parallel') return Math.max(0, Math.min(1, rCcf * (1 - Math.pow(1 - rInd, n))));
  // k-out-of-n
  let sum = 0;
  const q = 1 - rInd;
  for (let j = k; j <= n; j++) {
    sum += binomCoeff(n, j) * Math.pow(rInd, j) * Math.pow(q, n - j);
  }
  return Math.max(0, Math.min(1, rCcf * sum));
}

export function evalStageDerivative(config, r, n = 1, k = 1, ccfBeta = 0) {
  const rc = Math.max(0, Math.min(1, r));
  if (config === 'series' || n <= 1) return 1;
  const b = Number.isFinite(ccfBeta) && ccfBeta > 0 ? Math.min(0.999, ccfBeta) : 0;
  const dBase = (rv) => {
    if (config === 'parallel') return n * Math.pow(1 - rv, n - 1);
    return k * binomCoeff(n, k) * Math.pow(rv, k - 1) * Math.pow(1 - rv, n - k);
  };
  if (b <= 0) return dBase(rc);
  const rSafe = Math.max(1e-12, rc);
  const rInd = Math.pow(rSafe, 1 - b);
  const rStageNoCcf = evalStageReliability(config, rInd, n, k, 0);
  // d/dr [r^b * R_{k-of-n}(r^(1-b))] = b * r^(b-1) * R_{k-of-n}(r^(1-b)) + (1-b) * R'_{k-of-n}(r^(1-b))
  return b * Math.pow(rSafe, b - 1) * rStageNoCcf + (1 - b) * dBase(rInd);
}

export function invertStageReliability(config, targetStageR, n = 1, k = 1, ccfBeta = 0) {
  const target = Math.max(0, Math.min(1, targetStageR));
  if (config === 'series' || n <= 1) return target;
  const b = Number.isFinite(ccfBeta) && ccfBeta > 0 ? Math.min(0.999, ccfBeta) : 0;
  if (b <= 0 && config === 'parallel') return 1 - Math.pow(1 - target, 1 / n);
  if (target <= 0) return 0;
  if (target >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 65; i++) {
    const mid = 0.5 * (lo + hi);
    if (evalStageReliability(config, mid, n, k, b) < target) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

function validateStage(raw, idx) {
  const name = String(raw.name || `블록 ${idx + 1}`).trim();
  const distribution = raw.distribution || 'weibull';
  if (!['weibull', 'exponential', 'lognormal'].includes(distribution)) {
    throw new Error(`'${name}': 지원하지 않는 분포입니다 (${distribution}).`);
  }
  const config = raw.config || 'series';
  if (!['series', 'parallel', 'k_of_n'].includes(config)) {
    throw new Error(`'${name}': 지원하지 않는 구조 유형입니다 (${config}).`);
  }
  const n = config === 'series' ? 1 : Math.round(Number(raw.n ?? 2));
  const k = config === 'series' ? 1 : config === 'parallel' ? 1 : Math.round(Number(raw.k ?? 2));
  if (!Number.isFinite(n) || n < 1 || n > 20) {
    throw new Error(`'${name}': 병렬/중복 수량(n)은 1 이상 20 이하의 정수여야 합니다.`);
  }
  if (!Number.isFinite(k) || k < 1 || k > n) {
    throw new Error(`'${name}': 필요 최소 가동 수(k)는 1 이상 n(${n}) 이하이어야 합니다.`);
  }
  const weight = raw.weight === undefined || raw.weight === null || raw.weight === '' ? 1 : Number(raw.weight);
  if (!Number.isFinite(weight) || weight <= 0) {
    throw new Error(`'${name}': 배분 가중치는 0보다 커야 합니다.`);
  }

  const ccfRaw = raw.ccfBeta === undefined || raw.ccfBeta === null || raw.ccfBeta === '' ? 0 : Number(raw.ccfBeta);
  if (!Number.isFinite(ccfRaw) || ccfRaw < 0 || ccfRaw >= 1) {
    throw new Error(`'${name}': 공통원인고장(CCF β-factor)은 0 이상 1(100%) 미만이어야 합니다.`);
  }
  const ccfBeta = config === 'series' ? 0 : ccfRaw;

  const out = { id: raw.id || `b-${idx + 1}`, name, distribution, config, n, k, weight, ccfBeta };
  if (distribution === 'weibull') {
    const eta = Number(raw.eta);
    const beta = Number(raw.beta);
    if (!Number.isFinite(eta) || eta <= 0) throw new Error(`'${name}': Weibull 척도모수(η)는 0보다 커야 합니다.`);
    if (!Number.isFinite(beta) || beta <= 0) throw new Error(`'${name}': Weibull 형상모수(β)는 0보다 커야 합니다.`);
    out.eta = eta;
    out.beta = beta;
  } else if (distribution === 'exponential') {
    const mttf = Number.isFinite(Number(raw.mttf)) && Number(raw.mttf) > 0
      ? Number(raw.mttf)
      : (Number.isFinite(Number(raw.lambda)) && Number(raw.lambda) > 0 ? 1 / Number(raw.lambda) : NaN);
    if (!Number.isFinite(mttf) || mttf <= 0) throw new Error(`'${name}': Exponential MTTF는 0보다 커야 합니다.`);
    out.mttf = mttf;
    out.lambda = 1 / mttf;
  } else {
    const mu = Number.isFinite(Number(raw.mu)) && raw.mu !== ''
      ? Number(raw.mu)
      : (Number.isFinite(Number(raw.median)) && Number(raw.median) > 0 ? Math.log(Number(raw.median)) : NaN);
    const sigma = Number(raw.sigma);
    if (!Number.isFinite(mu)) throw new Error(`'${name}': Lognormal 위치모수(μ 또는 B50)가 유효하지 않습니다.`);
    if (!Number.isFinite(sigma) || sigma <= 0) throw new Error(`'${name}': Lognormal 형상모수(σ)는 0보다 커야 합니다.`);
    out.mu = mu;
    out.median = Math.exp(mu);
    out.sigma = sigma;
  }
  return out;
}

export function analyzeSystemRBD(rawStages, {
  missionTime = 10000,
  targetSysR = 0.90,
  allocationMethod = 'arinc',
} = {}) {
  if (!Array.isArray(rawStages) || rawStages.length < 1) {
    throw new Error('최소 1개 이상의 시스템 블록을 추가하세요.');
  }
  const tM = Number(missionTime);
  if (!Number.isFinite(tM) || tM <= 0) {
    throw new Error(`임무 시간(t_M)은 0보다 커야 합니다 (입력값: ${missionTime}).`);
  }
  const rTarget = Number(targetSysR);
  if (!Number.isFinite(rTarget) || rTarget <= 0 || rTarget >= 1) {
    throw new Error(`목표 시스템 신뢰도(R_sys*)는 0% 초과 100% 미만이어야 합니다.`);
  }
  if (!['arinc', 'weighted', 'equal'].includes(allocationMethod)) {
    throw new Error(`지원하지 않는 목표 배분 방식: ${allocationMethod}`);
  }

  const stages = rawStages.map((s, idx) => validateStage(s, idx));
  const m = stages.length;

  const evalSysR = (t) => {
    if (t <= 0) return 1;
    let prod = 1;
    for (const s of stages) {
      const ru = evalUnitReliability(s, t);
      const rs = evalStageReliability(s.config, ru, s.n, s.k, s.ccfBeta);
      prod *= rs;
    }
    return Math.max(0, Math.min(1, prod));
  };

  const solveSysQuantile = (fTarget) => {
    const rT = 1 - fTarget;
    let hi = Math.max(tM, 100);
    let iter = 0;
    while (evalSysR(hi) > rT && hi < 1e13 && iter < 80) {
      hi *= 2;
      iter++;
    }
    if (evalSysR(hi) > rT) return hi;
    let lo = 0;
    for (let i = 0; i < 65; i++) {
      const mid = 0.5 * (lo + hi);
      if (evalSysR(mid) > rT) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  };

  // 임무 시간 t_M 기준 스테이지별 신뢰도
  const rUnits = stages.map(s => evalUnitReliability(s, tM));
  const rStages = stages.map((s, i) => evalStageReliability(s.config, rUnits[i], s.n, s.k, s.ccfBeta));
  const rSysMission = rStages.reduce((p, r) => p * r, 1);
  const fSysMission = 1 - rSysMission;
  const ppmMission = fSysMission * 1e6;
  const equivHazardMission = -Math.log(Math.max(1e-15, rSysMission)) / tM;
  const equivFitMission = equivHazardMission * 1e9;
  const afrMission = (1 - Math.exp(-equivHazardMission * 8760)) * 100;

  // 시스템 수명 분위수
  const bxLife = {
    B1: solveSysQuantile(0.01),
    B5: solveSysQuantile(0.05),
    B10: solveSysQuantile(0.10),
    B50: solveSysQuantile(0.50),
  };

  // 시스템 MTTF = ∫_0^∞ R_sys(t) dt (로그 치환 Simpson 적분 — tM 독립 + 동적 꼬리 확장)
  const bRef = Math.max(bxLife.B50 || 0, 1e-6);
  const bLo = (bxLife.B1 && bxLife.B1 > 0) ? bxLife.B1 : bRef * 0.05;
  const delta = Math.max(Math.min(bLo, bRef) * 1e-6, 1e-12);
  let tTail = Math.max(bRef * 1e4, bLo * 10);
  let tailIter = 0;
  while (evalSysR(tTail) > 1e-10 && tTail < bRef * 1e14 && tailIter < 40) {
    tTail *= 10;
    tailIter++;
  }
  const area0 = delta; // R_sys ≈ 1 near 0
  const vMin = Math.log(delta);
  const vMax = Math.log(tTail);
  const nSeg = 800;
  const h = (vMax - vMin) / nSeg;
  let simpson = 0;
  for (let i = 0; i <= nSeg; i++) {
    const v = vMin + i * h;
    const ev = Math.exp(v);
    const val = evalSysR(ev) * ev;
    const w = (i === 0 || i === nSeg) ? 1 : (i % 2 === 1 ? 4 : 2);
    simpson += w * val;
  }
  const mttf = area0 + (h / 3) * simpson;

  // 목표 배분 가중치 w_i
  const hazards = rStages.map(r => -Math.log(Math.max(1e-15, r)));
  const sumH = hazards.reduce((s, v) => s + v, 0);
  const sumW = stages.reduce((s, st) => s + st.weight, 0);
  const weights = stages.map((st, i) => {
    if (allocationMethod === 'equal') return 1 / m;
    if (allocationMethod === 'weighted') return st.weight / sumW;
    // ARINC 일반화: 누적 위험도 비례 (모두 0이면 균등)
    return sumH > 1e-15 ? hazards[i] / sumH : 1 / m;
  });

  // 중요도(Birnbaum, Criticality) + 목표 수명 배분
  const stageResults = stages.map((s, i) => {
    let birnbaumStage = 1;
    for (let j = 0; j < m; j++) {
      if (j !== i) birnbaumStage *= rStages[j];
    }
    const dStage = evalStageDerivative(s.config, rUnits[i], s.n, s.k, s.ccfBeta);
    const birnbaumUnit = birnbaumStage * dStage;
    const criticalityStage = fSysMission > 1e-15
      ? Math.min(1, (birnbaumStage * (1 - rStages[i])) / fSysMission)
      : 0;
    const criticalityUnit = fSysMission > 1e-15
      ? (birnbaumUnit * (1 - rUnits[i])) / fSysMission
      : 0;

    const currentUnitB10 = evalUnitB10(s);
    const targetStageR = Math.pow(rTarget, weights[i]);
    const targetUnitR = invertStageReliability(s.config, targetStageR, s.n, s.k, s.ccfBeta);
    const alloc = solveUnitTargetParams(s, tM, targetUnitR);

    return {
      ...s,
      rUnitMission: rUnits[i],
      rStageMission: rStages[i],
      fStageMission: 1 - rStages[i],
      hazardMission: hazards[i],
      currentUnitB10,
      birnbaumStage,
      birnbaumUnit,
      criticalityStage,
      criticalityUnit,
      allocationWeight: weights[i],
      targetStageR,
      targetUnitR,
      targetScaleLabel: alloc.targetScaleLabel,
      targetScale: alloc.targetScale,
      targetUnitB10: alloc.targetB10,
      needsImprovement: rStages[i] < targetStageR - 1e-9,
    };
  });

  let bottleneckIndex = 0;
  for (let i = 1; i < stageResults.length; i++) {
    if (stageResults[i].criticalityStage > stageResults[bottleneckIndex].criticalityStage) {
      bottleneckIndex = i;
    }
  }
  stageResults.forEach((st, i) => { st.isBottleneck = i === bottleneckIndex; });

  // 신뢰도 곡선 (80점)
  const tCurveMax = Math.max(tM * 2, bxLife.B50 * 1.6, 10);
  const nPts = 80;
  const curveT = [];
  const curveRSys = [];
  const curveRStages = stages.map(() => []);
  for (let i = 0; i <= nPts; i++) {
    const t = (tCurveMax * i) / nPts;
    curveT.push(t);
    let prod = 1;
    for (let j = 0; j < m; j++) {
      const rs = evalStageReliability(stages[j].config, evalUnitReliability(stages[j], t), stages[j].n, stages[j].k, stages[j].ccfBeta);
      curveRStages[j].push(rs);
      prod *= rs;
    }
    curveRSys.push(prod);
  }

  const meetsTarget = rSysMission >= rTarget - 1e-12;
  const hasAnyCCF = stages.some(s => s.ccfBeta > 0);
  return {
    missionTime: tM,
    targetSysR: rTarget,
    allocationMethod,
    rSysMission,
    fSysMission,
    ppmMission,
    equivHazardMission,
    equivFitMission,
    afrMission,
    meetsTarget,
    hasAnyCCF,
    bxLife,
    mttf,
    bottleneckIndex,
    bottleneckStage: stageResults[bottleneckIndex],
    stages: stageResults,
    curve: { t: curveT, rSys: curveRSys, rStages: curveRStages },
  };
}
