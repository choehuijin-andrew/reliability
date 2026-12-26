/**
 * reliability-growth.js — 신뢰성 성장 분석 (Crow-AMSAA / NHPP · Duane) 엔진
 * REA v3.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: IEC 61164 (2004), Reliability growth — Statistical test and estimation methods
 * Ref: MIL-HDBK-189C (2011), Reliability Growth Management, Section 5
 * Ref: Crow, L. H. (1974), Reliability Analysis for Complex, Repairable Systems
 */

import { normalCDF, normalPPF, chi2PPF } from '../core/special-math.js';

// IEC 61164 Table 3 / MIL-HDBK-189C Table X — Cramér–von Mises (C_M^2) 임계값
const CVM_TABLE = [
  { M: 2,        a10: 0.141, a05: 0.175 },
  { M: 3,        a10: 0.154, a05: 0.184 },
  { M: 4,        a10: 0.157, a05: 0.191 },
  { M: 5,        a10: 0.160, a05: 0.199 },
  { M: 6,        a10: 0.162, a05: 0.204 },
  { M: 8,        a10: 0.165, a05: 0.208 },
  { M: 10,       a10: 0.167, a05: 0.212 },
  { M: 15,       a10: 0.169, a05: 0.215 },
  { M: 20,       a10: 0.170, a05: 0.217 },
  { M: 50,       a10: 0.172, a05: 0.219 },
  { M: Infinity, a10: 0.173, a05: 0.220 },
];

export function getCvMCritical(M, alpha = 0.05) {
  const key = alpha >= 0.08 ? 'a10' : 'a05';
  if (M <= CVM_TABLE[0].M) return CVM_TABLE[0][key];
  if (!Number.isFinite(M) || M >= 1e6) return CVM_TABLE[CVM_TABLE.length - 1][key];
  for (let i = 0; i < CVM_TABLE.length - 1; i++) {
    const lo = CVM_TABLE[i];
    const hi = CVM_TABLE[i + 1];
    if (M >= lo.M && M <= hi.M) {
      const invLo = 1 / lo.M;
      const invHi = Number.isFinite(hi.M) ? 1 / hi.M : 0;
      const invM = 1 / M;
      const frac = (invLo - invM) / (invLo - invHi);
      return lo[key] + frac * (hi[key] - lo[key]);
    }
  }
  return CVM_TABLE[CVM_TABLE.length - 1][key];
}

export function analyzeReliabilityGrowth(rawFailureTimes, {
  terminationType = 'time_terminated',
  totalTime = null,
  targetMTBF = null,
  confidence = 0.90,
} = {}) {
  if (!['time_terminated', 'failure_terminated'].includes(terminationType)) {
    throw new Error(`지원하지 않는 시험 중단 유형: ${terminationType}`);
  }
  const conf = Number(confidence);
  if (!Number.isFinite(conf) || conf <= 0.5 || conf >= 1) {
    throw new Error('신뢰수준은 50% 초과 100% 미만이어야 합니다.');
  }

  const times = [];
  for (const raw of rawFailureTimes || []) {
    const v = Number(raw);
    if (!Number.isFinite(v)) continue;
    if (v <= 0) {
      throw new Error(`모든 고장 누적 시간은 0보다 커야 합니다 (입력값: ${raw}).`);
    }
    times.push(v);
  }
  times.sort((a, b) => a - b);

  const N = times.length;
  if (N < 3) {
    throw new Error(`Crow-AMSAA 분석에는 최소 3건 이상의 양수 고장 시점이 필요합니다 (현재: ${N}건).`);
  }

  const tLast = times[N - 1];
  let T;
  if (terminationType === 'time_terminated') {
    const tt = Number(totalTime);
    if (!Number.isFinite(tt) || tt <= 0) {
      throw new Error('시간 중단(Time-Terminated) 모드에서는 총 시험시간(T)을 입력해야 합니다.');
    }
    if (tt < tLast) {
      throw new Error(`총 시험시간(${tt})은 마지막 고장 시점(${tLast}) 이상이어야 합니다.`);
    }
    T = tt;
  } else {
    T = tLast;
  }

  const M = terminationType === 'time_terminated' ? N : N - 1;
  let sumLn = 0;
  for (let i = 0; i < M; i++) {
    sumLn += Math.log(T / times[i]);
  }
  if (!Number.isFinite(sumLn) || sumLn <= 1e-12) {
    throw new Error('모든 고장 시점이 총 시험시간(T)과 동일하여 성장률(β)을 추정할 수 없습니다.');
  }

  // MLE 및 불편추정량 (IEC 61164 §6.2)
  const betaMLE = N / sumLn;
  const betaUnbiased = terminationType === 'time_terminated'
    ? ((N - 1) / N) * betaMLE
    : ((N - 2) / N) * betaMLE;
  const lambdaMLE = N / Math.pow(T, betaMLE);
  const growthRate = 1 - betaMLE;

  const cumMTBF = T / N;
  const achievedMTBF = T / (N * betaMLE); // = 1 / (λ β T^(β-1))
  const achievedFailureRate = 1 / achievedMTBF;

  // 신뢰구간
  const alpha = 1 - conf;
  const zCrit = normalPPF(1 - alpha / 2);
  const dfBeta = terminationType === 'time_terminated' ? 2 * N : 2 * (N - 1);
  const betaCI = [
    (chi2PPF(alpha / 2, dfBeta) / (2 * N)) * betaMLE,
    (chi2PPF(1 - alpha / 2, dfBeta) / (2 * N)) * betaMLE,
  ];
  const seLnMtbf = Math.sqrt(2 / N);
  const achievedMTBFCI = [
    achievedMTBF * Math.exp(-zCrit * seLnMtbf),
    achievedMTBF * Math.exp(zCrit * seLnMtbf),
  ];

  // 성장 유의성 판정 (β 상한 < 1 이면 통계적 유의 성장)
  const growthStatus = betaMLE >= 1.05
    ? 'deteriorating'
    : betaMLE > 0.95
    ? 'stagnant'
    : 'growing';
  const statisticallySignificantGrowth = betaCI[1] < 1.0;

  // Laplace 추세 검정 (H0: HPP, β=1)
  const meanT = times.slice(0, M).reduce((s, v) => s + v, 0) / M;
  const laplaceU = (meanT - T / 2) / (T * Math.sqrt(1 / (12 * M)));
  const laplaceP = 2 * (1 - normalCDF(Math.abs(laplaceU)));

  // Cramér–von Mises (C_M^2) 적합도 검정 (불편추정량 β̄ 기준)
  let cvmSum = 0;
  for (let i = 0; i < M; i++) {
    const u = Math.pow(times[i] / T, betaUnbiased);
    const e = (2 * (i + 1) - 1) / (2 * M);
    cvmSum += (u - e) * (u - e);
  }
  const cvmStat = 1 / (12 * M) + cvmSum;
  const cvmCrit10 = getCvMCritical(M, 0.10);
  const cvmCrit05 = getCvMCritical(M, 0.05);
  const cvmPassed = cvmStat <= cvmCrit05;

  // Duane 로그-로그 OLS 비교치 (ln(t_i/i) = a + α_D * ln(t_i))
  const lnTs = times.map(t => Math.log(t));
  const lnCumM = times.map((t, i) => Math.log(t / (i + 1)));
  const meanX = lnTs.reduce((s, v) => s + v, 0) / N;
  const meanY = lnCumM.reduce((s, v) => s + v, 0) / N;
  let num = 0, den = 0, ssTot = 0;
  for (let i = 0; i < N; i++) {
    num += (lnTs[i] - meanX) * (lnCumM[i] - meanY);
    den += (lnTs[i] - meanX) ** 2;
    ssTot += (lnCumM[i] - meanY) ** 2;
  }
  const duaneAlpha = den > 1e-15 ? num / den : 0;
  const duaneIntercept = meanY - duaneAlpha * meanX;
  const ssRes = lnCumM.reduce((s, y, i) => s + (y - (duaneIntercept + duaneAlpha * lnTs[i])) ** 2, 0);
  const duaneR2 = ssTot > 0 ? Math.max(0, 1 - ssRes / ssTot) : 0;
  const duaneBeta = 1 - duaneAlpha;

  // 목표 MTBF 도달 시간 역산
  let projection = null;
  const hasGoal = targetMTBF !== null && targetMTBF !== undefined && targetMTBF !== '';
  if (hasGoal) {
    const mGoal = Number(targetMTBF);
    if (!Number.isFinite(mGoal) || mGoal <= 0) {
      throw new Error(`목표 MTBF는 0보다 커야 합니다 (입력값: ${targetMTBF}).`);
    }
    if (betaMLE >= 1) {
      projection = { status: 'no_growth', targetMTBF: mGoal };
    } else if (achievedMTBF >= mGoal) {
      projection = {
        status: 'already_met',
        targetMTBF: mGoal,
        tGoal: T,
        additionalTime: 0,
        expectedAdditionalFailures: 0,
      };
    } else {
      const tGoal = T * Math.pow(mGoal / achievedMTBF, 1 / (1 - betaMLE));
      if (!Number.isFinite(tGoal) || tGoal > T * 1e6 || tGoal > 1e12) {
        projection = {
          status: 'unrealistic',
          targetMTBF: mGoal,
          tGoal: Number.isFinite(tGoal) ? tGoal : Infinity,
        };
      } else {
        const addTime = tGoal - T;
        const expAddF = lambdaMLE * (Math.pow(tGoal, betaMLE) - Math.pow(T, betaMLE));
        projection = {
          status: 'projected',
          targetMTBF: mGoal,
          tGoal,
          additionalTime: addTime,
          expectedAdditionalFailures: expAddF,
        };
      }
    }
  }

  // 차트용 데이터
  const duanePoints = times.map((t, i) => ({ t, n: i + 1, cumMTBF: t / (i + 1) }));
  const tLo = Math.max(1e-6, times[0] * 0.7);
  const projCap = projection?.status === 'projected' && Number.isFinite(projection.tGoal)
    ? Math.min(projection.tGoal * 1.25, T * 25)
    : T * 1.5;
  const tHi = Math.max(T * 1.5, projCap);
  const duaneCurve = [];
  for (let i = 0; i < 60; i++) {
    const t = tLo * Math.pow(tHi / tLo, i / 59);
    const expN = lambdaMLE * Math.pow(t, betaMLE);
    duaneCurve.push({
      t,
      cumMTBF: t / expN,
      instMTBF: 1 / (lambdaMLE * betaMLE * Math.pow(t, betaMLE - 1)),
    });
  }

  const cumCurve = [];
  for (let i = 0; i <= 60; i++) {
    const t = (T * i) / 60;
    cumCurve.push({ t, expectedN: t === 0 ? 0 : lambdaMLE * Math.pow(t, betaMLE) });
  }
  const stepPoints = [{ t: 0, n: 0 }, ...times.map((t, i) => ({ t, n: i + 1 })), { t: T, n: N }];

  return {
    terminationType,
    confidence: conf,
    nFailures: N,
    mCount: M,
    totalTime: T,
    failureTimes: times,
    betaMLE,
    betaUnbiased,
    betaCI,
    lambdaMLE,
    growthRate,
    cumMTBF,
    achievedMTBF,
    achievedMTBFCI,
    achievedFailureRate,
    growthStatus,
    statisticallySignificantGrowth,
    laplace: { U: laplaceU, pValue: laplaceP },
    cvm: { stat: cvmStat, crit10: cvmCrit10, crit05: cvmCrit05, passed: cvmPassed },
    duane: { alpha: duaneAlpha, beta: duaneBeta, r2: duaneR2 },
    projection,
    duanePoints,
    duaneCurve,
    cumCurve,
    stepPoints,
  };
}
