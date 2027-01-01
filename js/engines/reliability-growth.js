/**
 * reliability-growth.js — 신뢰성 성장 분석 (Crow-AMSAA / NHPP · Duane) 엔진
 * REA v3.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: IEC 61164 (2004), Reliability growth — Statistical test and estimation methods
 * Ref: MIL-HDBK-189C (2011), Reliability Growth Management, Section 5
 * Ref: Crow, L. H. (1974), Reliability Analysis for Complex, Repairable Systems
 */

import { normalCDF, normalPPF, chi2CDF, chi2PPF, regularizedGammaP, logGamma } from '../core/special-math.js';
import { brentq } from '../core/optimizer.js';

// IEC 61164 Table 3 / MIL-HDBK-189C Table X — Cramér–von Mises (C_M^2) 임계값
const CVM_TABLE = [
  { M: 2,        a10: 0.162, a05: 0.175 },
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

/**
 * 고장 중단(Failure-Terminated) Crow-AMSAA 달성 순간 MTBF 정확 비대칭 CI
 * W = (χ²(2N)/(2N)) * (χ²(2N-2)/(2N)) => M_true / M_hat = 1 / W
 * Ref: Crow (1974), IEC 61164 Table 5, MIL-HDBK-189C §5.2.3.3
 */
function failureTermMtbfCI(achievedMTBF, N, alpha) {
  const aY = N - 1;
  const muU = Math.log(2 * aY);
  const sdU = Math.sqrt(1 / Math.max(1, aY));
  const uLo = muU - 8 * sdU;
  const uHi = muU + 8 * sdU;
  const nGrid = 160;
  const du = (uHi - uLo) / nGrid;
  const logGammaAY = logGamma(aY);
  const ys = [];
  const weights = [];
  for (let i = 0; i <= nGrid; i++) {
    const u = uLo + i * du;
    const y = Math.exp(u);
    const logPdf = aY * u - y / 2 - aY * Math.LN2 - logGammaAY;
    const w = (i === 0 || i === nGrid ? 0.5 : 1) * du * Math.exp(Math.max(-700, logPdf));
    ys.push(y);
    weights.push(w);
  }
  const scaleW = 4 * N * N;
  const cdfW = (w) => {
    let s = 0;
    for (let i = 0; i < ys.length; i++) {
      s += weights[i] * regularizedGammaP(N, (scaleW * w) / (2 * ys[i]));
    }
    return s;
  };
  let hiBracket = 4;
  while (cdfW(hiBracket) < 1 - alpha / 2 && hiBracket < 1000) hiBracket *= 2;
  const wLo = brentq((w) => cdfW(w) - alpha / 2, 1e-7, hiBracket, 1e-7, 120);
  const wHi = brentq((w) => cdfW(w) - (1 - alpha / 2), 1e-7, hiBracket, 1e-7, 120);
  if (wLo && wHi && wLo > 0 && wHi > wLo) {
    return [achievedMTBF / wHi, achievedMTBF / wLo];
  }
  const zCrit = normalPPF(1 - alpha / 2);
  const seLnMtbf = Math.sqrt(1 / N + 1 / Math.max(1, N - 1));
  return [achievedMTBF * Math.exp(-zCrit * seLnMtbf), achievedMTBF * Math.exp(zCrit * seLnMtbf)];
}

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
  if (!Number.isFinite(conf) || conf < 0.5 || conf >= 1) {
    throw new Error('신뢰수준은 50% 이상 100% 미만이어야 합니다.');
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
  const achievedMTBFCI = terminationType === 'failure_terminated'
    ? failureTermMtbfCI(achievedMTBF, N, alpha)
    : [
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
    dataMode: 'exact',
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

/**
 * 구간 집계형(Grouped) Crow-AMSAA / NHPP 분석 (IEC 61164 §6.3 / MIL-HDBK-189C §5.3)
 * 주차·단계별 고장 건수 (start, end, failures)로부터 프로파일 스코어 방정식으로 MLE 추정 및 Pearson χ² 적합도 검정 수행.
 */
export function analyzeGroupedReliabilityGrowth(rawIntervals, {
  targetMTBF = null,
  confidence = 0.90,
} = {}) {
  const conf = Number(confidence);
  if (!Number.isFinite(conf) || conf < 0.5 || conf >= 1) {
    throw new Error('신뢰수준은 50% 이상 100% 미만이어야 합니다.');
  }
  if (!Array.isArray(rawIntervals) || rawIntervals.length < 3) {
    throw new Error('구간 집계 Crow-AMSAA 분석에는 최소 3개 이상의 구간이 필요합니다.');
  }

  const parsed = [];
  for (const row of rawIntervals) {
    const start = Number(row.start);
    const end = Number(row.end);
    const failures = Number(row.failures);
    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(failures)) continue;
    if (start < 0) throw new Error(`구간 시작 시점은 0 이상이어야 합니다 (입력값: ${start}).`);
    if (end <= start) throw new Error(`구간 종료(${end})는 시작(${start})보다 커야 합니다.`);
    if (failures < 0 || !Number.isInteger(failures)) {
      throw new Error(`구간 고장 건수는 0 이상의 정수여야 합니다 (입력값: ${failures}).`);
    }
    parsed.push({ start, end, failures });
  }
  if (parsed.length < 3) {
    throw new Error(`구간 집계 분석에는 최소 3개 이상의 유효 구간이 필요합니다 (현재: ${parsed.length}개).`);
  }
  parsed.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].start < parsed[i - 1].end - 1e-9) {
      throw new Error(`구간이 겹칩니다: [${parsed[i - 1].start}, ${parsed[i - 1].end}] 와 [${parsed[i].start}, ${parsed[i].end}].`);
    }
  }

  // 구간 사이 공백은 고장 0건 구간으로 채워 T까지 완전 분할 보장
  const intervals = [];
  let cursor = 0;
  for (const iv of parsed) {
    if (iv.start > cursor + 1e-9) {
      intervals.push({ start: cursor, end: iv.start, failures: 0, syntheticGap: true });
    }
    intervals.push({ start: iv.start, end: iv.end, failures: iv.failures, syntheticGap: false });
    cursor = iv.end;
  }

  const K = parsed.length;
  const T = cursor;
  const N = parsed.reduce((s, iv) => s + iv.failures, 0);
  if (N < 3) {
    throw new Error(`구간 집계 Crow-AMSAA 분석에는 총 3건 이상의 고장이 필요합니다 (현재: ${N}건).`);
  }
  if (parsed.every(iv => iv.failures === 0 || iv.end === 0)) {
    throw new Error('유효한 고장 건수가 없습니다.');
  }

  // 무차원 시간 u = t / T ∈ [0, 1] & x = b * ln(u1 / u0) 치환으로 오버플로/언더플로 완전 차단
  // 정확 도함수: g(b) = Σ n_j * [ln(u1) + r / (e^{b r} - 1)] (단, u0=0이면 ln(u1), x→0+이면 1/b + 0.5*(ln u0 + ln u1))
  const intervalScoreTerm = (t0, t1, b) => {
    const u1 = t1 / T;
    if (t0 <= 0) return Math.log(u1);
    const u0 = t0 / T;
    const r = Math.log(u1 / u0);
    const x = b * r;
    if (x < 1e-7) return 1 / b + 0.5 * (Math.log(u0) + Math.log(u1));
    if (x > 700) return Math.log(u1);
    return Math.log(u1) + r / Math.expm1(x);
  };

  // g(b)는 오목 로그우도의 도함수이므로 b에 대해 단조 감소
  const scoreBeta = (b) => {
    let s = 0;
    for (const iv of intervals) {
      if (iv.failures <= 0) continue;
      s += iv.failures * intervalScoreTerm(iv.start, iv.end, b);
    }
    return s;
  };

  const loBound = 1e-5;
  const hiBound = 80;
  const sLo = scoreBeta(loBound);
  const sHi = scoreBeta(hiBound);
  if (!Number.isFinite(sLo) || !Number.isFinite(sHi) || sLo <= 0 || sHi >= 0) {
    throw new Error('고장이 단일 경계 구간(첫 구간 또는 마지막 구간)에 집중되어 유한한 성장률(β) MLE를 추정할 수 없습니다.');
  }
  let lo = loBound;
  let hi = hiBound;
  for (let i = 0; i < 90; i++) {
    const mid = 0.5 * (lo + hi);
    if (scoreBeta(mid) > 0) lo = mid;
    else hi = mid;
  }
  const betaMLE = 0.5 * (lo + hi);
  const lambdaMLE = N / Math.pow(T, betaMLE);
  const betaUnbiased = betaMLE; // Grouped MLE는 점근 불편
  const growthRate = 1 - betaMLE;

  // 닫힌 해석식 관측 Fisher 정보: I(β̂) = Σ_{start>0} n_j * r_j² * e^{-x_j} / (1 - e^{-x_j})²
  let infoBeta = 0;
  for (const iv of intervals) {
    if (iv.failures <= 0 || iv.start <= 0) continue;
    const r = Math.log(iv.end / iv.start);
    const x = betaMLE * r;
    if (x < 1e-6) {
      infoBeta += iv.failures / (betaMLE * betaMLE);
    } else if (x < 700) {
      const emx = Math.exp(-x);
      const oneMinus = -Math.expm1(-x);
      infoBeta += iv.failures * (r * r * emx) / (oneMinus * oneMinus);
    }
  }
  infoBeta = Math.max(1e-9, infoBeta);
  const seLnBeta = 1 / (betaMLE * Math.sqrt(infoBeta));

  const alpha = 1 - conf;
  const zCrit = normalPPF(1 - alpha / 2);
  const betaCI = [
    betaMLE * Math.exp(-zCrit * seLnBeta),
    betaMLE * Math.exp(zCrit * seLnBeta),
  ];

  const cumMTBF = T / N;
  const achievedMTBF = T / (N * betaMLE);
  const achievedFailureRate = 1 / achievedMTBF;
  // Delta Method on ln(M_I) = ln(T) - ln(N) - ln(β) => Var ≈ 1/N + Var(ln β)
  const seLnMtbf = Math.sqrt(1 / N + seLnBeta * seLnBeta);
  const achievedMTBFCI = [
    achievedMTBF * Math.exp(-zCrit * seLnMtbf),
    achievedMTBF * Math.exp(zCrit * seLnMtbf),
  ];

  const growthStatus = betaMLE >= 1.05
    ? 'deteriorating'
    : betaMLE > 0.95
    ? 'stagnant'
    : 'growing';
  const statisticallySignificantGrowth = betaCI[1] < 1.0;

  // Pearson χ² 적합도 검정 (IEC 61164 §6.3) — 공백 0건 자동 보완된 완전 분할 intervals 기준
  let chi2Stat = 0;
  let lowExpectedWarning = false;
  const enrichedIntervals = intervals.map(iv => {
    const u1 = iv.end / T;
    const u0 = iv.start <= 0 ? 0 : iv.start / T;
    let pInt;
    if (u0 <= 0) {
      pInt = Math.pow(u1, betaMLE);
    } else {
      const x = betaMLE * Math.log(u1 / u0);
      pInt = x > 700 ? Math.pow(u1, betaMLE) : Math.pow(u1, betaMLE) * (-Math.expm1(-x));
    }
    const expN = N * pInt;
    if (expN < 1.0) lowExpectedWarning = true;
    const contrib = expN > 1e-12 ? ((iv.failures - expN) ** 2) / expN : 0;
    chi2Stat += contrib;
    return { ...iv, expected: expN, chi2Contrib: contrib };
  });
  const df = Math.max(1, intervals.length - 2);
  const chi2Crit05 = chi2PPF(0.95, df);
  const chi2PVal = Math.max(0, Math.min(1, 1 - chi2CDF(chi2Stat, df)));
  const chi2Passed = chi2Stat <= chi2Crit05;

  // Duane 비교점 (누적 종료 시점 & 누적 고장수) — 공백 구간 포함
  let cumF = 0;
  const duanePoints = [];
  const stepPoints = [{ t: 0, n: 0 }];
  for (const iv of intervals) {
    cumF += iv.failures;
    stepPoints.push({ t: iv.end, n: cumF });
    if (cumF > 0 && !iv.syntheticGap) {
      duanePoints.push({ t: iv.end, n: cumF, cumMTBF: iv.end / cumF });
    }
  }
  const lnTs = duanePoints.map(pt => Math.log(pt.t));
  const lnCumM = duanePoints.map(pt => Math.log(pt.cumMTBF));
  const meanX = lnTs.reduce((s, v) => s + v, 0) / duanePoints.length;
  const meanY = lnCumM.reduce((s, v) => s + v, 0) / duanePoints.length;
  let num = 0, den = 0, ssTot = 0;
  for (let i = 0; i < duanePoints.length; i++) {
    num += (lnTs[i] - meanX) * (lnCumM[i] - meanY);
    den += (lnTs[i] - meanX) ** 2;
    ssTot += (lnCumM[i] - meanY) ** 2;
  }
  const duaneAlpha = den > 1e-15 ? num / den : 0;
  const duaneIntercept = meanY - duaneAlpha * meanX;
  const ssRes = lnCumM.reduce((s, y, i) => s + (y - (duaneIntercept + duaneAlpha * lnTs[i])) ** 2, 0);
  const duaneR2 = ssTot > 0 ? Math.max(0, 1 - ssRes / ssTot) : 0;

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
      projection = { status: 'already_met', targetMTBF: mGoal, tGoal: T, additionalTime: 0, expectedAdditionalFailures: 0 };
    } else {
      const tGoal = T * Math.pow(mGoal / achievedMTBF, 1 / (1 - betaMLE));
      if (!Number.isFinite(tGoal) || tGoal > T * 1e6 || tGoal > 1e12) {
        projection = { status: 'unrealistic', targetMTBF: mGoal, tGoal: Number.isFinite(tGoal) ? tGoal : Infinity };
      } else {
        projection = {
          status: 'projected',
          targetMTBF: mGoal,
          tGoal,
          additionalTime: tGoal - T,
          expectedAdditionalFailures: lambdaMLE * (Math.pow(tGoal, betaMLE) - Math.pow(T, betaMLE)),
        };
      }
    }
  }

  const firstEnd = duanePoints[0]?.t ?? parsed[0].end;
  const tLo = Math.max(1e-6, firstEnd * 0.7);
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

  return {
    dataMode: 'grouped',
    terminationType: 'time_terminated',
    confidence: conf,
    nFailures: N,
    nIntervals: K,
    mCount: K,
    totalTime: T,
    intervals: enrichedIntervals,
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
    laplace: null,
    cvm: { stat: chi2Stat, crit05: chi2Crit05, df, pValue: chi2PVal, passed: chi2Passed, type: 'chi2', lowExpectedWarning },
    gof: { type: 'chi2', stat: chi2Stat, crit05: chi2Crit05, df, pValue: chi2PVal, passed: chi2Passed, lowExpectedWarning },
    duane: { alpha: duaneAlpha, beta: 1 - duaneAlpha, r2: duaneR2 },
    projection,
    duanePoints,
    duaneCurve,
    cumCurve,
    stepPoints,
  };
}
