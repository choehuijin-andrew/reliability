/**
 * inference.js — 신뢰성 통계 추론 엔진
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Meeker & Escobar (1998), Statistical Methods for Reliability Data, Ch. 3, 6, 7, 8
 * Ref: Minitab Adjusted Anderson-Darling Technical Documentation
 * Ref: ReliaSoft Weibull++ v21 Reference Manual
 */

import { normalCDF, normalPPF, chi2CDF, chi2PPF } from './special-math.js';
import { centralHessian, invMatrix, cholesky, matVec, brentq } from './optimizer.js';
import { Weibull, Lognormal, Normal, Exponential, DISTRIBUTIONS } from './distributions.js';

const MIN_EPS = 1e-12;

/**
 * 관측 배열을 시간별 이벤트 버킷으로 정렬 (KM / Median Ranks용)
 * 동일 시점의 고장과 중도절단은 동시 처리 (고장을 먼저 계산 후 중단 제거)
 */
function buildTimeBuckets(obs) {
  const bucketMap = new Map();
  let totalN = 0;

  for (const row of obs) {
    let t;
    let isFailure;
    if (row.type === 'exact') {
      t = row.start;
      isFailure = true;
    } else if (row.type === 'left') {
      t = 0.5 * row.end;
      isFailure = true;
    } else if (row.type === 'interval') {
      t = 0.5 * (row.start + row.end);
      isFailure = true;
    } else {
      t = row.start;
      isFailure = false;
    }
    const c = row.count;
    totalN += c;
    let b = bucketMap.get(t);
    if (!b) {
      b = { t, failures: 0, censored: 0 };
      bucketMap.set(t, b);
    }
    if (isFailure) b.failures += c;
    else b.censored += c;
  }

  const buckets = Array.from(bucketMap.values()).sort((a, b) => a.t - b.t);
  return { buckets, totalN };
}

/**
 * Kaplan-Meier 비모수 생존함수 및 Greenwood 분산 추정 (동점 정확 처리)
 * Ref: Meeker & Escobar (1998), Section 3.9, Eq. 3.16
 */
export function computeKaplanMeier(obs) {
  const { buckets, totalN } = buildTimeBuckets(obs);
  let atRisk = totalN;
  let survival = 1.0;
  let greenwoodSum = 0.0;

  const times = [];
  const survivalArr = [];
  const cdfArr = [];
  const greenwoodVar = [];
  const rows = [];
  let cumCensBefore = 0;

  for (const b of buckets) {
    const d = b.failures;
    const c = b.censored;
    if (d > 0 && atRisk > 0) {
      survival *= (1 - d / atRisk);
      if (atRisk > d) {
        greenwoodSum += d / (atRisk * (atRisk - d));
      } else {
        greenwoodSum = Infinity;
      }
      const sVal = Math.max(0, survival);
      const fVal = Math.min(1, 1 - survival);
      const gv = Number.isFinite(greenwoodSum) ? survival * survival * greenwoodSum : 0;
      times.push(b.t);
      survivalArr.push(sVal);
      cdfArr.push(fVal);
      greenwoodVar.push(gv);
      rows.push({
        t: b.t,
        atRisk,
        failures: d,
        censoredAtT: c,
        censoredBefore: cumCensBefore,
        survival: sVal,
        cdf: fVal,
        se: Math.sqrt(Math.max(0, gv)),
      });
      cumCensBefore = 0;
    } else if (c > 0) {
      cumCensBefore += c;
    }
    // 고장과 중도절단 모두 위험 집합에서 제거 (동점 시 중단이 고장 직후 발생 규약)
    atRisk -= d + c;
  }

  return { times, survival: survivalArr, cdf: cdfArr, greenwoodVar, rows };
}

/**
 * Benard Median Ranks (Herd-Johnson 조정 순위법 포함) — Probability Plot용
 * 완전 표본의 마지막 고장점(F=1.0 문제)도 절대 누락되지 않음
 * Ref: ReliaSoft Weibull++ v21 Reference Manual (Median Ranks)
 */
export function computeMedianRanks(obs) {
  const { buckets, totalN } = buildTimeBuckets(obs);
  if (totalN <= 0) return { times: [], fValues: [], counts: [] };

  const hasCensoring = buckets.some(b => b.censored > 0);
  const times = [];
  const fValues = [];
  const counts = [];

  if (!hasCensoring) {
    let cumCount = 0;
    for (const b of buckets) {
      if (b.failures > 0) {
        // 동점 묶음의 평균 순위(또는 개별 Benard 중앙순위 평균)
        const firstRank = cumCount + 1;
        const lastRank = cumCount + b.failures;
        const midRank = 0.5 * (firstRank + lastRank);
        times.push(b.t);
        fValues.push((midRank - 0.3) / (totalN + 0.4));
        counts.push(b.failures);
        cumCount += b.failures;
      }
    }
    return { times, fValues, counts };
  }

  // 우측 관측중단이 있는 경우: Herd-Johnson adjusted order number
  let prevOrder = 0;
  let remaining = totalN;

  for (const b of buckets) {
    if (b.failures > 0) {
      // b.failures개의 동점 고장마다 순위 증가분 계산
      let sumRank = 0;
      for (let k = 0; k < b.failures; k++) {
        const increment = ((totalN + 1) - prevOrder) / (1 + remaining);
        prevOrder += increment;
        sumRank += prevOrder;
        remaining -= 1;
      }
      const avgOrder = sumRank / b.failures;
      times.push(b.t);
      fValues.push((avgOrder - 0.3) / (totalN + 0.4));
      counts.push(b.failures);
    }
    remaining -= b.censored;
  }

  return { times, fValues, counts };
}

/**
 * 중도절단 보정 Anderson-Darling 통계량 (Modified / Adjusted AD)
 *
 * Ref: Minitab Adjusted Anderson-Darling / Meeker & Escobar (1998)
 * 계단형 KM 추정함수 F_KM(t)와 적합 CDF F(t) 간의 가중 제곱 오차 적분을
 * 관측 상한 t_max 구간에서 해석적으로 계산합니다:
 *
 *   A² = n ∫_0^{t_max} (F_KM(t) - F(t))² / [F(t)(1 - F(t))] dF(t)
 *      = -n * F(t_max) + n Σ_{i=0}^{k-1} [ p_i² ln(u_{i+1}/u_i) + (1-p_i)² ln((1-u_i)/(1-u_{i+1})) ]
 *
 * 완전 표본(비중단, t_max = ∞)에서는 정확히 고전 Anderson-Darling 공식과 일치합니다.
 */
export function computeModifiedAD(obs, cdfFn) {
  const { buckets, totalN } = buildTimeBuckets(obs);
  const km = computeKaplanMeier(obs);
  if (km.times.length < 1 || totalN < 1) return Infinity;

  const clampP = (p) => Math.max(MIN_EPS, Math.min(1 - MIN_EPS, p));
  const lastObsTime = buckets[buckets.length - 1].t;
  const lastFailTime = km.times[km.times.length - 1];
  const hasTailCens = buckets[buckets.length - 1].censored > 0 && lastObsTime >= lastFailTime;

  const m = km.times.length;
  let sum = 0;

  // 1) 초기 구간 [0, t_1): p_0 = 0
  const u1 = clampP(cdfFn(km.times[0]));
  sum += -Math.log(1 - u1);

  // 2) 중간 구간 [t_i, t_{i+1}): p_i = F_KM(t_i)
  for (let i = 0; i < m - 1; i++) {
    const p = km.cdf[i];
    const uA = clampP(cdfFn(km.times[i]));
    const uB = clampP(cdfFn(km.times[i + 1]));
    if (uB > uA) {
      sum += p * p * Math.log(uB / uA) + (1 - p) * (1 - p) * Math.log((1 - uA) / (1 - uB));
    }
  }

  // 3) 마지막 구간
  const pLast = km.cdf[m - 1];
  const uLastFail = clampP(cdfFn(lastFailTime));
  let uEnd;

  if (!hasTailCens && pLast >= 1 - 1e-12) {
    // 완전 표본 (비중단): [t_m, ∞), p_m = 1, u_end = 1
    uEnd = 1.0;
    sum += -Math.log(uLastFail);
  } else {
    // 우측 관측중단 존재: 관측 끝 시점 t_max까지 적분
    uEnd = clampP(cdfFn(lastObsTime));
    if (uEnd > uLastFail) {
      sum +=
        pLast * pLast * Math.log(uEnd / uLastFail) +
        (1 - pLast) * (1 - pLast) * Math.log((1 - uLastFail) / (1 - uEnd));
    }
  }

  const ad = totalN * (sum - uEnd);
  return Number.isFinite(ad) ? Math.max(0, ad) : Infinity;
}

/**
 * Anderson-Darling 근사 p-value (완전 데이터 전용 — Stephens 1974/1977, D'Agostino & Stephens 1986)
 * 관측중단 데이터는 분포가 중단율/모수에 의존하므로 단순 공식 p-value를 반환하지 않습니다.
 */
export function computeADPValue(adStat, n, distName, isComplete) {
  if (!isComplete) {
    return { pValue: null, aStar: null, status: 'censored', label: '중단 포함 (AICc 기준)' };
  }
  if (!Number.isFinite(adStat) || !Number.isFinite(n) || n < 5) {
    return { pValue: null, aStar: null, status: 'insufficient', label: '표본 부족 (n<5)' };
  }
  let aStar = adStat;
  let p = null;
  if (distName === 'normal' || distName === 'lognormal') {
    aStar = adStat * (1 + 0.75 / n + 2.25 / (n * n));
    if (aStar >= 0.6) p = Math.exp(1.2937 - 5.709 * aStar + 0.0186 * aStar * aStar);
    else if (aStar > 0.34) p = Math.exp(0.9177 - 4.279 * aStar - 1.38 * aStar * aStar);
    else if (aStar > 0.2) p = 1 - Math.exp(-8.318 + 42.796 * aStar - 59.938 * aStar * aStar);
    else p = 1 - Math.exp(-13.436 + 101.14 * aStar - 223.73 * aStar * aStar);
  } else if (distName === 'weibull') {
    aStar = adStat * (1 + 0.2 / Math.sqrt(n));
    // Stephens(1977) Weibull 2P / EV 임계값 기반 로그 보간 근사
    const pts = [[0.474, 0.25], [0.637, 0.10], [0.757, 0.05], [0.877, 0.025], [1.038, 0.01], [1.25, 0.002]];
    if (aStar <= pts[0][0]) p = Math.min(0.99, 0.25 + (pts[0][0] - aStar) * 1.4);
    else if (aStar >= pts[pts.length - 1][0]) p = Math.max(0.0001, pts[pts.length - 1][1] * Math.exp(-3 * (aStar - pts[pts.length - 1][0])));
    else {
      for (let i = 0; i < pts.length - 1; i++) {
        if (aStar >= pts[i][0] && aStar <= pts[i + 1][0]) {
          const t = (aStar - pts[i][0]) / (pts[i + 1][0] - pts[i][0]);
          p = Math.exp(Math.log(pts[i][1]) + t * (Math.log(pts[i + 1][1]) - Math.log(pts[i][1])));
          break;
        }
      }
    }
  } else if (distName === 'exponential') {
    aStar = adStat * (1 + 0.6 / n);
    // D'Agostino & Stephens (1986) Table 4.11 (Exponential, scale 미지) 기준점 로그-선형 보간
    const expPts = [
      [0.500, 0.50], [0.736, 0.25], [0.916, 0.15], [1.062, 0.10],
      [1.321, 0.05], [1.591, 0.025], [1.959, 0.01], [2.241, 0.005], [2.511, 0.0025],
    ];
    if (aStar <= expPts[0][0]) {
      p = Math.min(0.99, 0.50 + 0.49 * (1 - aStar / expPts[0][0]));
    } else if (aStar >= expPts[expPts.length - 1][0]) {
      p = Math.max(0.0001, expPts[expPts.length - 1][1] * Math.exp(-2.567 * (aStar - expPts[expPts.length - 1][0])));
    } else {
      for (let i = 0; i < expPts.length - 1; i++) {
        if (aStar >= expPts[i][0] && aStar <= expPts[i + 1][0]) {
          const t = (aStar - expPts[i][0]) / (expPts[i + 1][0] - expPts[i][0]);
          p = Math.exp(Math.log(expPts[i][1]) + t * (Math.log(expPts[i + 1][1]) - Math.log(expPts[i][1])));
          break;
        }
      }
    }
  } else {
    return { pValue: null, aStar: null, status: 'unsupported', label: '복합분포 (AICc 기준)' };
  }
  p = Math.max(0, Math.min(1, p));
  const status = p >= 0.10 ? 'pass' : (p >= 0.05 ? 'warn' : 'fail');
  const label = status === 'pass' ? '채택' : (status === 'warn' ? '주의' : '기각');
  return { pValue: p, aStar, status, label };
}

/**
 * 비모수 생존 비교 검정 (Log-Rank & Wilcoxon-Breslow)
 * Ref: Klein & Moeschberger (2003), Ch. 7; Meeker & Escobar (1998), Ch. 3
 */
function runWeightedLogRank(obsLists, weightMode = 'logrank') {
  const K = obsLists.length;
  if (K < 2) return null;
  const eventMap = new Map();
  const groupN = obsLists.map(list => list.reduce((s, r) => s + (r.count || 1), 0));
  for (let g = 0; g < K; g++) {
    for (const r of obsLists[g]) {
      const t = r.type === 'exact' ? r.start : r.start;
      const isFail = r.type === 'exact';
      const cnt = r.count || 1;
      if (!eventMap.has(t)) eventMap.set(t, { d: new Array(K).fill(0), c: new Array(K).fill(0) });
      const b = eventMap.get(t);
      if (isFail) b.d[g] += cnt;
      else b.c[g] += cnt;
    }
  }
  const times = Array.from(eventMap.keys()).sort((a, b) => a - b);
  const atRisk = groupN.slice();
  const Z = new Array(K).fill(0);
  const V = Array.from({ length: K }, () => new Array(K).fill(0));

  for (const t of times) {
    const b = eventMap.get(t);
    const nTot = atRisk.reduce((s, v) => s + v, 0);
    const dTot = b.d.reduce((s, v) => s + v, 0);
    if (dTot > 0 && nTot > 0) {
      const w = weightMode === 'wilcoxon' ? nTot : 1;
      for (let g = 0; g < K; g++) {
        Z[g] += w * (b.d[g] - dTot * (atRisk[g] / nTot));
      }
      if (nTot > 1) {
        const factor = (w * w * dTot * (nTot - dTot)) / (nTot * nTot * (nTot - 1));
        for (let i = 0; i < K; i++) {
          for (let j = 0; j < K; j++) {
            const delta = i === j ? 1 : 0;
            V[i][j] += factor * atRisk[i] * (delta * nTot - atRisk[j]);
          }
        }
      }
    }
    for (let g = 0; g < K; g++) {
      atRisk[g] = Math.max(0, atRisk[g] - b.d[g] - b.c[g]);
    }
  }

  let stat = 0;
  const df = K - 1;
  if (K === 2) {
    if (V[0][0] <= 1e-12) return { stat: 0, df: 1, pValue: 1, significant: false };
    stat = (Z[0] * Z[0]) / V[0][0];
  } else {
    const zSub = Z.slice(0, K - 1);
    const vSub = V.slice(0, K - 1).map(row => row.slice(0, K - 1));
    const vInv = invMatrix(vSub);
    if (!vInv) return null;
    for (let i = 0; i < K - 1; i++) {
      for (let j = 0; j < K - 1; j++) stat += zSub[i] * vInv[i][j] * zSub[j];
    }
    stat = Math.max(0, stat);
  }
  const pValue = Math.max(0, Math.min(1, 1 - chi2CDF(stat, df)));
  return { stat, df, pValue };
}

export function computeNonParametricGroupTests(groupObsEntries, alpha = 0.05) {
  if (!Array.isArray(groupObsEntries) || groupObsEntries.length < 2) {
    return { available: false, reason: '2개 이상의 그룹이 필요합니다.' };
  }
  const hasIntervalOrLeft = groupObsEntries.some(g =>
    g.obs.length === 0 || g.obs.some(o => o.type === 'interval' || o.type === 'left')
  );
  if (hasIntervalOrLeft) {
    return { available: false, reason: '구간/좌측 관측중단이 포함된 데이터는 표준 Log-Rank/Wilcoxon 검정 대상이 아닙니다 (모수 LRT 기준 참조).' };
  }
  const filteredLists = groupObsEntries.map(g => g.obs.filter(o => o.type === 'exact' || o.type === 'right'));
  const totalExactFails = filteredLists.reduce((s, list) => s + list.filter(o => o.type === 'exact').length, 0);
  if (totalExactFails === 0) {
    return { available: false, reason: '정확 고장 관측치가 없어 Log-Rank 검정을 수행할 수 없습니다.' };
  }
  const lrAll = runWeightedLogRank(filteredLists, 'logrank');
  const wbAll = runWeightedLogRank(filteredLists, 'wilcoxon');
  const pairwise = [];
  for (let i = 0; i < groupObsEntries.length; i++) {
    for (let j = i + 1; j < groupObsEntries.length; j++) {
      const lr = runWeightedLogRank([filteredLists[i], filteredLists[j]], 'logrank');
      const wb = runWeightedLogRank([filteredLists[i], filteredLists[j]], 'wilcoxon');
      pairwise.push({
        groupA: groupObsEntries[i].name,
        groupB: groupObsEntries[j].name,
        logRank: lr ? { ...lr, significant: lr.pValue < alpha } : null,
        wilcoxon: wb ? { ...wb, significant: wb.pValue < alpha } : null,
      });
    }
  }
  return {
    available: true,
    omnibusLogRank: lrAll ? { ...lrAll, significant: lrAll.pValue < alpha } : null,
    omnibusWilcoxon: wbAll ? { ...wbAll, significant: wbAll.pValue < alpha } : null,
    pairwise,
  };
}

/**
 * Probability Plot 좌표 변환 (전 분포 지원)
 */
export function getProbPlotCoords(distName, times, fValues) {
  const x = [];
  const y = [];
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    const f = fValues[i];
    if (f <= 0 || f >= 1) continue;
    if (distName === 'weibull' || distName === 'weibull3p') {
      if (t > 0) {
        x.push(Math.log(t));
        y.push(Math.log(-Math.log(1 - f)));
      }
    } else if (distName === 'lognormal') {
      if (t > 0 && f > 1e-6 && f < 1 - 1e-6) {
        x.push(Math.log(t));
        y.push(normalPPF(f));
      }
    } else if (distName === 'normal') {
      if (f > 1e-6 && f < 1 - 1e-6) {
        x.push(t);
        y.push(normalPPF(f));
      }
    } else if (distName === 'exponential') {
      if (t > 0) {
        x.push(t);
        y.push(-Math.log(1 - f));
      }
    } else {
      if (t > 0) {
        x.push(Math.log(t));
        y.push(Math.log(-Math.log(1 - f)));
      }
    }
  }
  return { x, y };
}

/**
 * 파라미터 → 비제약 최적화 벡터 변환
 */
function toOptParams(distName, params) {
  if (distName === 'weibull') return [Math.log(params.alpha), Math.log(params.beta)];
  if (distName === 'lognormal' || distName === 'normal') return [params.mu, Math.log(params.sigma)];
  if (distName === 'exponential') return [Math.log(params.lambda)];
  return null;
}

function getNormalScale(params) {
  const s = Math.max(Math.abs(params?.mu || 0), Math.abs(params?.sigma || 0));
  return (s > 1e4 || (s > 0 && s < 1e-2)) ? s : 1;
}

function scaleObs(obs, s) {
  if (s === 1) return obs;
  return obs.map(o => ({
    ...o,
    start: o.start / s,
    end: Number.isFinite(o.end) ? o.end / s : o.end,
  }));
}

/**
 * Fisher 정보행렬(중앙차분 Hessian 역행렬) 기반 Wald 신뢰구간
 * Ref: Meeker & Escobar (1998), Section 8.3
 */
export function computeFisherCI(obs, distName, params, confidence = 0.9) {
  if (distName === 'normal') {
    const s = getNormalScale(params);
    if (s !== 1) {
      const sub = computeFisherCI(scaleObs(obs, s), 'normal', { mu: params.mu / s, sigma: params.sigma / s }, confidence);
      if (!sub) return null;
      sub.muSE *= s;
      sub.sigmaSE *= s;
      sub.muLower *= s;
      sub.muUpper *= s;
      sub.sigmaLower *= s;
      sub.sigmaUpper *= s;
      sub.covMatrix = [
        [sub.covMatrix[0][0] * s * s, sub.covMatrix[0][1] * s],
        [sub.covMatrix[1][0] * s, sub.covMatrix[1][1]],
      ];
      sub.stdErrorsOpt = [sub.stdErrorsOpt[0] * s, sub.stdErrorsOpt[1]];
      return sub;
    }
  }
  const dist = DISTRIBUTIONS[distName];
  if (!dist || !dist.negLL) return null;
  const optParams = toOptParams(distName, params);
  if (!optParams) return null;

  const negLL = dist.negLL(obs);
  const H = centralHessian(negLL, optParams, 1e-5);
  const cov = optParams.length === 1
    ? (H[0][0] > 1e-18 ? [[1 / H[0][0]]] : null)
    : invMatrix(H);

  if (!cov) return null;
  for (let i = 0; i < cov.length; i++) {
    if (!Number.isFinite(cov[i][i]) || cov[i][i] < 0) return null;
  }

  const z = normalPPF((1 + confidence) / 2);
  const res = {
    covMatrix: cov,
    confidence,
    zScore: z,
    stdErrorsOpt: cov.map((row, i) => Math.sqrt(Math.max(0, row[i]))),
  };

  if (distName === 'weibull') {
    const seA = res.stdErrorsOpt[0];
    const seB = res.stdErrorsOpt[1];
    res.alphaSE = params.alpha * seA;
    res.betaSE = params.beta * seB;
    res.alphaLower = params.alpha * Math.exp(-z * seA);
    res.alphaUpper = params.alpha * Math.exp(z * seA);
    res.betaLower = params.beta * Math.exp(-z * seB);
    res.betaUpper = params.beta * Math.exp(z * seB);
    // JMP Extreme Value (Location-Scale) 이중 모수화: λ = ln(α), δ = 1/β
    res.evLocation = Math.log(params.alpha);
    res.evLocationSE = seA;
    res.evLocationLower = Math.log(res.alphaLower);
    res.evLocationUpper = Math.log(res.alphaUpper);
    res.evScale = 1 / params.beta;
    res.evScaleSE = (1 / params.beta) * seB;
    res.evScaleLower = 1 / res.betaUpper;
    res.evScaleUpper = 1 / res.betaLower;
  } else if (distName === 'lognormal' || distName === 'normal') {
    const seMu = res.stdErrorsOpt[0];
    const seSig = res.stdErrorsOpt[1];
    res.muSE = seMu;
    res.sigmaSE = params.sigma * seSig;
    res.muLower = params.mu - z * seMu;
    res.muUpper = params.mu + z * seMu;
    res.sigmaLower = params.sigma * Math.exp(-z * seSig);
    res.sigmaUpper = params.sigma * Math.exp(z * seSig);
  } else if (distName === 'exponential') {
    const seL = res.stdErrorsOpt[0];
    res.lambdaSE = params.lambda * seL;
    res.lambdaLower = params.lambda * Math.exp(-z * seL);
    res.lambdaUpper = params.lambda * Math.exp(z * seL);
  }

  return res;
}

/**
 * Delta Method 기반 F(t) 정확한 신뢰구간 (JMP / Weibull++ 방식)
 * Ref: Meeker & Escobar (1998), Section 8.4
 */
export function computeDeltaCDFCI(distName, params, cov, tVals, confidence = 0.9) {
  if (!cov) return { lower: tVals.map(() => 0), upper: tVals.map(() => 1) };
  const zScore = normalPPF((1 + confidence) / 2);
  const lower = [];
  const upper = [];

  for (const t of tVals) {
    if (t <= 0 && distName !== 'normal') {
      lower.push(0);
      upper.push(0);
      continue;
    }

    if (distName === 'weibull') {
      const w = params.beta * (Math.log(t) - Math.log(params.alpha));
      const d1 = -params.beta;
      const d2 = w;
      const varW = d1 * d1 * cov[0][0] + d2 * d2 * cov[1][1] + 2 * d1 * d2 * cov[0][1];
      const seW = Math.sqrt(Math.max(varW, 0));
      lower.push(-Math.expm1(-Math.exp(Math.min(w - zScore * seW, 700))));
      upper.push(-Math.expm1(-Math.exp(Math.min(w + zScore * seW, 700))));
    } else if (distName === 'lognormal') {
      const z = (Math.log(t) - params.mu) / params.sigma;
      const d1 = -1 / params.sigma;
      const d2 = -z;
      const varZ = d1 * d1 * cov[0][0] + d2 * d2 * cov[1][1] + 2 * d1 * d2 * cov[0][1];
      const seZ = Math.sqrt(Math.max(varZ, 0));
      lower.push(normalCDF(z - zScore * seZ));
      upper.push(normalCDF(z + zScore * seZ));
    } else if (distName === 'normal') {
      const z = (t - params.mu) / params.sigma;
      const d1 = -1 / params.sigma;
      const d2 = -z;
      const varZ = d1 * d1 * cov[0][0] + d2 * d2 * cov[1][1] + 2 * d1 * d2 * cov[0][1];
      const seZ = Math.sqrt(Math.max(varZ, 0));
      lower.push(normalCDF(z - zScore * seZ));
      upper.push(normalCDF(z + zScore * seZ));
    } else if (distName === 'exponential') {
      const w = Math.log(params.lambda) + Math.log(t);
      const seW = Math.sqrt(Math.max(cov[0][0], 0));
      lower.push(-Math.expm1(-Math.exp(Math.min(w - zScore * seW, 700))));
      upper.push(-Math.expm1(-Math.exp(Math.min(w + zScore * seW, 700))));
    } else {
      lower.push(0);
      upper.push(1);
    }
  }
  return { lower, upper };
}

/**
 * Delta Method 기반 Hazard Rate h(t) 로그-공간 신뢰구간 (중앙차분 기울기)
 */
export function computeDeltaHazardCI(distName, params, cov, tVals, confidence = 0.9) {
  if (!cov) return { lower: tVals.map(() => 0), upper: tVals.map(() => 0) };
  const zScore = normalPPF((1 + confidence) / 2);
  const optParams = toOptParams(distName, params);
  if (!optParams) return { lower: tVals.map(() => 0), upper: tVals.map(() => 0) };

  let hFn;
  if (distName === 'weibull') hFn = (t, p) => Weibull.hf(t, Math.exp(p[0]), Math.exp(p[1]));
  else if (distName === 'lognormal') hFn = (t, p) => Lognormal.hf(t, p[0], Math.exp(p[1]));
  else if (distName === 'normal') hFn = (t, p) => Normal.hf(t, p[0], Math.exp(p[1]));
  else if (distName === 'exponential') hFn = (t, p) => Exponential.hf(t, Math.exp(p[0]));
  else return { lower: tVals.map(() => 0), upper: tVals.map(() => 0) };

  const eps = 1e-5;
  const lower = [];
  const upper = [];

  for (const t of tVals) {
    if (t <= 0 && distName !== 'normal') {
      lower.push(0);
      upper.push(0);
      continue;
    }
    const hVal = hFn(t, optParams);
    if (hVal <= 0 || !Number.isFinite(hVal)) {
      lower.push(0);
      upper.push(0);
      continue;
    }
    const lnH = Math.log(hVal);
    const d = optParams.map((pv, i) => {
      const step = eps * Math.max(1, Math.abs(pv));
      const pp = optParams.slice(); pp[i] += step;
      const pm = optParams.slice(); pm[i] -= step;
      return (Math.log(Math.max(hFn(t, pp), 1e-300)) - Math.log(Math.max(hFn(t, pm), 1e-300))) / (2 * step);
    });

    let varLnH = 0;
    for (let i = 0; i < d.length; i++) {
      for (let j = 0; j < d.length; j++) varLnH += d[i] * d[j] * cov[i][j];
    }
    const seLnH = Math.sqrt(Math.max(varLnH, 0));
    lower.push(Math.exp(lnH - zScore * seLnH));
    upper.push(Math.exp(lnH + zScore * seLnH));
  }
  return { lower, upper };
}

/**
 * Delta Method 기반 Bx 수명 신뢰구간
 * Ref: Meeker & Escobar (1998), Eq. 7.26–7.28
 */
export function computeDeltaBxCI(distName, params, cov, fraction, confidence = 0.9) {
  if (!cov || fraction <= 0 || fraction >= 1) return null;
  const zScore = normalPPF((1 + confidence) / 2);

  if (distName === 'weibull') {
    const q = -Math.log1p(-fraction);
    const lnTBx = Math.log(params.alpha) + Math.log(q) / params.beta;
    const d1 = 1;
    const d2 = -Math.log(q) / params.beta;
    const varLnT = d1 * d1 * cov[0][0] + d2 * d2 * cov[1][1] + 2 * d1 * d2 * cov[0][1];
    const seLnT = Math.sqrt(Math.max(varLnT, 0));
    return {
      estimate: Math.exp(lnTBx),
      lower: Math.exp(lnTBx - zScore * seLnT),
      upper: Math.exp(lnTBx + zScore * seLnT),
    };
  }
  if (distName === 'lognormal') {
    const zp = normalPPF(fraction);
    const lnTBx = params.mu + params.sigma * zp;
    const d1 = 1;
    const d2 = params.sigma * zp;
    const varLnT = d1 * d1 * cov[0][0] + d2 * d2 * cov[1][1] + 2 * d1 * d2 * cov[0][1];
    const seLnT = Math.sqrt(Math.max(varLnT, 0));
    return {
      estimate: Math.exp(lnTBx),
      lower: Math.exp(lnTBx - zScore * seLnT),
      upper: Math.exp(lnTBx + zScore * seLnT),
    };
  }
  if (distName === 'normal') {
    const zp = normalPPF(fraction);
    const tBx = params.mu + params.sigma * zp;
    const d1 = 1;
    const d2 = params.sigma * zp;
    const varT = d1 * d1 * cov[0][0] + d2 * d2 * cov[1][1] + 2 * d1 * d2 * cov[0][1];
    const seT = Math.sqrt(Math.max(varT, 0));
    return {
      estimate: tBx,
      lower: tBx - zScore * seT,
      upper: tBx + zScore * seT,
    };
  }
  if (distName === 'exponential') {
    const lnTBx = Math.log(-Math.log1p(-fraction)) - Math.log(params.lambda);
    const seLnT = Math.sqrt(Math.max(cov[0][0], 0));
    return {
      estimate: Math.exp(lnTBx),
      lower: Math.exp(lnTBx - zScore * seLnT),
      upper: Math.exp(lnTBx + zScore * seLnT),
    };
  }
  return null;
}

/**
 * 1D 황금분할 최소화 (Profile LR 내부 방해모수 최적화용)
 */
function goldenMin1D(f, a, b, tol = 1e-8, maxIter = 100) {
  const phi = 0.5 * (Math.sqrt(5) - 1);
  let x1 = b - phi * (b - a);
  let x2 = a + phi * (b - a);
  let f1 = f(x1);
  let f2 = f(x2);

  for (let i = 0; i < maxIter; i++) {
    if (Math.abs(b - a) < tol * Math.max(1, Math.abs(a) + Math.abs(b))) break;
    if (f1 > f2) {
      a = x1;
      x1 = x2;
      f1 = f2;
      x2 = a + phi * (b - a);
      f2 = f(x2);
    } else {
      b = x2;
      x2 = x1;
      f2 = f1;
      x1 = b - phi * (b - a);
      f1 = f(x1);
    }
  }
  return f1 <= f2 ? { x: x1, fval: f1 } : { x: x2, fval: f2 };
}

/**
 * 적응형 브래킷 확장 후 1D 황금분할 최소화
 * 소표본·고중단 극단 신뢰수준에서 방해모수 최적점이 초기 범위 밖에 있어도 잘리지 않도록 탐색 구간을 확장한다.
 */
function adaptiveMin1D(fn, center, initStep = 0.5, tol = 1e-8, maxIter = 100) {
  const maxAbs = Math.max(1e8, Math.abs(center) * 1e4 + Math.abs(initStep) * 1e4);
  const safeEval = (x) => {
    if (!Number.isFinite(x) || Math.abs(x) > maxAbs) return 1e30;
    const v = fn(x);
    return Number.isFinite(v) ? v : 1e30;
  };

  let step = Math.max(Number.isFinite(initStep) ? Math.abs(initStep) : 0.5, 0.25);
  let a = center - step;
  let b = center;
  let c = center + step;
  let fa = safeEval(a);
  let fb = safeEval(b);
  let fc = safeEval(c);

  const valid = (v) => Number.isFinite(v) && v < 1e25;

  // center가 유효 구간 밖(1e30)일 때도 양쪽에서 유효점을 찾도록 초기 스캔
  if (!valid(fb)) {
    for (let k = 0; k < 20 && !valid(fb); k++) {
      if (valid(fa) && fa <= fc) {
        b = a; fb = fa;
        a = b - step; fa = safeEval(a);
        break;
      }
      if (valid(fc)) {
        b = c; fb = fc;
        c = b + step; fc = safeEval(c);
        break;
      }
      step *= 1.8;
      a = center - step; c = center + step;
      fa = safeEval(a); fc = safeEval(c);
    }
  }

  for (let i = 0; i < 30; i++) {
    if (valid(fb) && fb <= fa && fb <= fc) break;
    if (fa < fb && fa <= fc) {
      const next = a - step * 1.8;
      const fNext = safeEval(next);
      c = b; fc = fb;
      b = a; fb = fa;
      a = next; fa = fNext;
      if (!valid(fa) || Math.abs(a) >= maxAbs) break;
    } else if (fc < fb) {
      const next = c + step * 1.8;
      const fNext = safeEval(next);
      a = b; fa = fb;
      b = c; fb = fc;
      c = next; fc = fNext;
      if (!valid(fc) || Math.abs(c) >= maxAbs) break;
    } else {
      break;
    }
    step *= 1.8;
  }

  return goldenMin1D(safeEval, Math.min(a, c), Math.max(a, c), tol, maxIter);
}

/**
 * Profile Likelihood Ratio (LR) 1D 신뢰구간 (소표본 고정밀)
 * -2 * (ℓ_prof(θ_k) - ℓ_max) <= χ²(1, C)
 * Ref: Meeker & Escobar (1998), Section 7.7
 */
export function computeProfileLRCI(obs, distName, params, llMax, confidence = 0.9, covMatrix = null) {
  if (distName === 'normal') {
    const s = getNormalScale(params);
    if (s !== 1) {
      let nExact = 0;
      for (const o of obs) if (o.type === 'exact') nExact += o.count;
      const covS = covMatrix ? [[covMatrix[0][0] / (s * s), covMatrix[0][1] / s], [covMatrix[1][0] / s, covMatrix[1][1]]] : null;
      const sub = computeProfileLRCI(scaleObs(obs, s), 'normal', { mu: params.mu / s, sigma: params.sigma / s }, llMax + nExact * Math.log(s), confidence, covS);
      if (!sub) return null;
      return {
        ...sub,
        muLower: sub.muLower !== null ? sub.muLower * s : null,
        muUpper: sub.muUpper !== null ? sub.muUpper * s : null,
        sigmaLower: sub.sigmaLower !== null ? sub.sigmaLower * s : null,
        sigmaUpper: sub.sigmaUpper !== null ? sub.sigmaUpper * s : null,
      };
    }
  }
  const dist = DISTRIBUTIONS[distName];
  if (!dist || !dist.negLL) return null;
  const optHat = toOptParams(distName, params);
  if (!optHat) return null;

  const negLL = dist.negLL(obs);
  const cutoff = chi2PPF(confidence, 1) / 2;
  const targetLL = llMax - cutoff;

  // 각 파라미터의 스케일(표준오차 기반)
  const se = optHat.map((v, i) =>
    covMatrix && covMatrix[i] && covMatrix[i][i] > 0
      ? Math.sqrt(covMatrix[i][i])
      : Math.max(0.1, Math.abs(v) * 0.1)
  );

  // 고정 파라미터 idx = val 일 때 나머지 1개 모수를 최소화해 프로파일 로그우도 반환
  const profileLL = (idx, val) => {
    if (optHat.length === 1) {
      return -negLL([val]);
    }
    const other = 1 - idx;
    const center = optHat[other];
    const f1d = (ov) => {
      const p = [0, 0];
      p[idx] = val;
      p[other] = ov;
      return negLL(p);
    };
    const res = adaptiveMin1D(f1d, center, Math.max(se[other], 0.35), 1e-8, 100);
    return -res.fval;
  };

  const findBound = (idx, dir) => {
    const fn = (val) => profileLL(idx, val) - targetLL;
    let step = Math.max(se[idx], 0.05);
    let edge = optHat[idx] + dir * step;
    let fEdge = fn(edge);
    let iter = 0;
    while (fEdge > 0 && iter < 25) {
      step *= 1.7;
      edge = optHat[idx] + dir * step;
      fEdge = fn(edge);
      iter++;
    }
    if (fEdge > 0) return null;
    return dir < 0
      ? brentq(fn, edge, optHat[idx], 1e-7, 100)
      : brentq(fn, optHat[idx], edge, 1e-7, 100);
  };

  const boundsOpt = optHat.map((_, idx) => ({
    lower: findBound(idx, -1),
    upper: findBound(idx, +1),
  }));

  const out = { confidence, chi2Threshold: cutoff * 2 };
  if (distName === 'weibull') {
    out.alphaLower = boundsOpt[0].lower !== null ? Math.exp(boundsOpt[0].lower) : null;
    out.alphaUpper = boundsOpt[0].upper !== null ? Math.exp(boundsOpt[0].upper) : null;
    out.betaLower = boundsOpt[1].lower !== null ? Math.exp(boundsOpt[1].lower) : null;
    out.betaUpper = boundsOpt[1].upper !== null ? Math.exp(boundsOpt[1].upper) : null;
    // JMP Extreme Value (Location-Scale) LR CI: λ = ln(α), δ = 1/β
    out.evLocationLower = boundsOpt[0].lower;
    out.evLocationUpper = boundsOpt[0].upper;
    out.evScaleLower = out.betaUpper !== null ? 1 / out.betaUpper : null;
    out.evScaleUpper = out.betaLower !== null ? 1 / out.betaLower : null;
  } else if (distName === 'lognormal' || distName === 'normal') {
    out.muLower = boundsOpt[0].lower;
    out.muUpper = boundsOpt[0].upper;
    out.sigmaLower = boundsOpt[1].lower !== null ? Math.exp(boundsOpt[1].lower) : null;
    out.sigmaUpper = boundsOpt[1].upper !== null ? Math.exp(boundsOpt[1].upper) : null;
  } else if (distName === 'exponential') {
    out.lambdaLower = boundsOpt[0].lower !== null ? Math.exp(boundsOpt[0].lower) : null;
    out.lambdaUpper = boundsOpt[0].upper !== null ? Math.exp(boundsOpt[0].upper) : null;
  }
  return out;
}

/**
 * Profile Likelihood Ratio (LR) 1D 신뢰구간 — Quantile (Bx 수명)용 (JMP Likelihood 방식)
 * -2 * (ℓ_prof(t_p) - ℓ_max) <= χ²(1, C)
 * Ref: Meeker & Escobar (1998), Section 8.5 & JMP Life Distribution Statistical Details
 */
export function computeProfileLRBxCI(obs, distName, params, llMax, fraction, confidence = 0.95, covMatrix = null) {
  if (distName === 'normal') {
    const s = getNormalScale(params);
    if (s !== 1) {
      let nExact = 0;
      for (const o of obs) if (o.type === 'exact') nExact += o.count;
      const covS = covMatrix ? [[covMatrix[0][0] / (s * s), covMatrix[0][1] / s], [covMatrix[1][0] / s, covMatrix[1][1]]] : null;
      const sub = computeProfileLRBxCI(scaleObs(obs, s), 'normal', { mu: params.mu / s, sigma: params.sigma / s }, llMax + nExact * Math.log(s), fraction, confidence, covS);
      if (!sub) return null;
      return {
        ...sub,
        estimate: sub.estimate * s,
        lower: sub.lower !== null ? sub.lower * s : null,
        upper: sub.upper !== null ? sub.upper * s : null,
      };
    }
  }
  if (!['weibull', 'lognormal', 'normal', 'exponential'].includes(distName)) return null;
  if (fraction <= 0 || fraction >= 1) return null;

  const dist = DISTRIBUTIONS[distName];
  const negLL = dist.negLL(obs);
  const cutoff = chi2PPF(confidence, 1) / 2;
  const targetLL = llMax - cutoff;
  const wald = covMatrix ? computeDeltaBxCI(distName, params, covMatrix, fraction, confidence) : null;

  let estimate;
  let thetaHat;
  let seStep;
  let profileLL;

  if (distName === 'weibull') {
    const logQ = Math.log(-Math.log1p(-fraction));
    const lnBetaHat = Math.log(params.beta);
    thetaHat = Math.log(params.alpha) + logQ / params.beta;
    estimate = Math.exp(thetaHat);
    const zCrit = normalPPF((1 + confidence) / 2);
    seStep = wald && wald.lower > 0 && wald.upper > 0
      ? Math.max((Math.log(wald.upper) - Math.log(wald.lower)) / (2 * zCrit), 0.05)
      : 0.2;
    const seB = covMatrix && covMatrix[1]?.[1] > 0 ? Math.sqrt(covMatrix[1][1]) : 0.35;
    profileLL = (u) => {
      const res = adaptiveMin1D(v => {
        const beta = Math.exp(v);
        const lnAlpha = u - logQ / beta;
        return negLL([lnAlpha, v]);
      }, lnBetaHat, Math.max(seB, 0.35), 1e-8, 100);
      return -res.fval;
    };
  } else if (distName === 'lognormal') {
    const zp = normalPPF(fraction);
    const lnSigHat = Math.log(params.sigma);
    thetaHat = params.mu + params.sigma * zp;
    estimate = Math.exp(thetaHat);
    const zCrit = normalPPF((1 + confidence) / 2);
    seStep = wald && wald.lower > 0 && wald.upper > 0
      ? Math.max((Math.log(wald.upper) - Math.log(wald.lower)) / (2 * zCrit), 0.05)
      : 0.2;
    const seS = covMatrix && covMatrix[1]?.[1] > 0 ? Math.sqrt(covMatrix[1][1]) : 0.35;
    profileLL = (u) => {
      const res = adaptiveMin1D(v => {
        const sigma = Math.exp(v);
        const mu = u - sigma * zp;
        return negLL([mu, v]);
      }, lnSigHat, Math.max(seS, 0.35), 1e-8, 100);
      return -res.fval;
    };
  } else if (distName === 'normal') {
    const zp = normalPPF(fraction);
    const lnSigHat = Math.log(params.sigma);
    thetaHat = params.mu + params.sigma * zp;
    estimate = thetaHat;
    const zCrit = normalPPF((1 + confidence) / 2);
    seStep = wald && Number.isFinite(wald.lower) && Number.isFinite(wald.upper)
      ? Math.max((wald.upper - wald.lower) / (2 * zCrit), params.sigma * 0.05)
      : Math.max(params.sigma * 0.2, 1e-3);
    const seS = covMatrix && covMatrix[1]?.[1] > 0 ? Math.sqrt(covMatrix[1][1]) : 0.35;
    profileLL = (u) => {
      const res = adaptiveMin1D(v => {
        const sigma = Math.exp(v);
        const mu = u - sigma * zp;
        return negLL([mu, v]);
      }, lnSigHat, Math.max(seS, 0.35), 1e-8, 100);
      return -res.fval;
    };
  } else {
    // exponential: 1:1 mapping
    const q = -Math.log1p(-fraction);
    thetaHat = Math.log(q) - Math.log(params.lambda);
    estimate = Math.exp(thetaHat);
    seStep = covMatrix && covMatrix[0]?.[0] > 0 ? Math.sqrt(covMatrix[0][0]) : 0.2;
    profileLL = (u) => -negLL([Math.log(q) - u]);
  }

  const findBound = (dir) => {
    const fn = (u) => profileLL(u) - targetLL;
    let step = Math.max(seStep, 1e-4);
    let edge = thetaHat + dir * step;
    let fEdge = fn(edge);
    let iter = 0;
    while (fEdge > 0 && iter < 30) {
      step *= 1.7;
      edge = thetaHat + dir * step;
      fEdge = fn(edge);
      iter++;
    }
    if (!Number.isFinite(fEdge) || fEdge > 0) return null;
    return dir < 0
      ? brentq(fn, edge, thetaHat, 1e-7, 100)
      : brentq(fn, thetaHat, edge, 1e-7, 100);
  };

  const loRaw = findBound(-1);
  const hiRaw = findBound(+1);
  const mapBack = (u) => (u === null ? null : (distName === 'normal' ? u : Math.exp(u)));

  return {
    estimate,
    lower: mapBack(loRaw),
    upper: mapBack(hiRaw),
    method: 'likelihood',
    confidence,
  };
}

/**
 * Profile Likelihood Ratio (LR) 1D 신뢰구간 — CDF F(t0) / Reliability R(t0)용 (JMP Likelihood 방식)
 * -2 * (ℓ_prof(p) - ℓ_max) <= χ²(1, C)
 * Ref: Meeker & Escobar (1998), Section 8.4 & JMP Life Distribution Statistical Details
 */
export function computeProfileLRCDFCI(obs, distName, params, llMax, t0, confidence = 0.95, covMatrix = null) {
  if (!['weibull', 'lognormal', 'normal', 'exponential'].includes(distName)) return null;
  if (distName !== 'normal' && t0 <= 0) {
    return { estimate: 0, lower: 0, upper: 0, relLower: 1, relUpper: 1, method: 'likelihood', confidence };
  }

  const dist = DISTRIBUTIONS[distName];
  const negLL = dist.negLL(obs);
  const cutoff = chi2PPF(confidence, 1) / 2;
  const targetLL = llMax - cutoff;
  const zCrit = normalPPF((1 + confidence) / 2);
  const wald = covMatrix ? computeDeltaCDFCI(distName, params, covMatrix, [t0], confidence) : null;

  let estimate;
  let thetaHat; // transformed probability coordinate
  let seStep;
  let profileLL;
  let probFromTheta;

  if (distName === 'weibull') {
    const lnT0 = Math.log(t0);
    const lnBetaHat = Math.log(params.beta);
    thetaHat = params.beta * (lnT0 - Math.log(params.alpha)); // w = ln(-ln(1-p))
    estimate = -Math.expm1(-Math.exp(Math.min(thetaHat, 700)));
    probFromTheta = (w) => -Math.expm1(-Math.exp(Math.min(w, 700)));
    if (wald && wald.lower[0] > 0 && wald.upper[0] < 1) {
      const wL = Math.log(-Math.log1p(-wald.lower[0]));
      const wU = Math.log(-Math.log1p(-wald.upper[0]));
      seStep = Math.max((wU - wL) / (2 * zCrit), 0.1);
    } else seStep = 0.35;
    const seB = covMatrix && covMatrix[1]?.[1] > 0 ? Math.sqrt(covMatrix[1][1]) : 0.35;
    profileLL = (w) => {
      const res = adaptiveMin1D(v => {
        const beta = Math.exp(v);
        const lnAlpha = lnT0 - w / beta;
        return negLL([lnAlpha, v]);
      }, lnBetaHat, Math.max(seB, 0.35), 1e-8, 100);
      return -res.fval;
    };
  } else if (distName === 'lognormal') {
    const lnT0 = Math.log(t0);
    const lnSigHat = Math.log(params.sigma);
    thetaHat = (lnT0 - params.mu) / params.sigma; // z = Φ⁻¹(p)
    estimate = normalCDF(thetaHat);
    probFromTheta = (z) => normalCDF(z);
    if (wald && wald.lower[0] > 0 && wald.upper[0] < 1) {
      seStep = Math.max((normalPPF(wald.upper[0]) - normalPPF(wald.lower[0])) / (2 * zCrit), 0.1);
    } else seStep = 0.35;
    const seS = covMatrix && covMatrix[1]?.[1] > 0 ? Math.sqrt(covMatrix[1][1]) : 0.35;
    profileLL = (z) => {
      const res = adaptiveMin1D(v => {
        const sigma = Math.exp(v);
        const mu = lnT0 - sigma * z;
        return negLL([mu, v]);
      }, lnSigHat, Math.max(seS, 0.35), 1e-8, 100);
      return -res.fval;
    };
  } else if (distName === 'normal') {
    const lnSigHat = Math.log(params.sigma);
    thetaHat = (t0 - params.mu) / params.sigma;
    estimate = normalCDF(thetaHat);
    probFromTheta = (z) => normalCDF(z);
    if (wald && wald.lower[0] > 0 && wald.upper[0] < 1) {
      seStep = Math.max((normalPPF(wald.upper[0]) - normalPPF(wald.lower[0])) / (2 * zCrit), 0.1);
    } else seStep = 0.35;
    const seS = covMatrix && covMatrix[1]?.[1] > 0 ? Math.sqrt(covMatrix[1][1]) : 0.35;
    profileLL = (z) => {
      const res = adaptiveMin1D(v => {
        const sigma = Math.exp(v);
        const mu = t0 - sigma * z;
        return negLL([mu, v]);
      }, lnSigHat, Math.max(seS, 0.35), 1e-8, 100);
      return -res.fval;
    };
  } else {
    // exponential: w = ln(λ * t0) = ln(-ln(1-p))
    const lnT0 = Math.log(t0);
    thetaHat = Math.log(params.lambda) + lnT0;
    estimate = -Math.expm1(-Math.exp(Math.min(thetaHat, 700)));
    probFromTheta = (w) => -Math.expm1(-Math.exp(Math.min(w, 700)));
    seStep = covMatrix && covMatrix[0]?.[0] > 0 ? Math.sqrt(covMatrix[0][0]) : 0.25;
    profileLL = (w) => -negLL([w - lnT0]);
  }

  const findBound = (dir) => {
    const fn = (th) => profileLL(th) - targetLL;
    let step = Math.max(seStep, 0.05);
    let edge = thetaHat + dir * step;
    let fEdge = fn(edge);
    let iter = 0;
    while (fEdge > 0 && iter < 30 && Math.abs(edge) < 25) {
      step *= 1.6;
      edge = thetaHat + dir * step;
      fEdge = fn(edge);
      iter++;
    }
    if (!Number.isFinite(fEdge) || fEdge > 0) return null;
    return dir < 0
      ? brentq(fn, edge, thetaHat, 1e-7, 100)
      : brentq(fn, thetaHat, edge, 1e-7, 100);
  };

  const loRaw = findBound(-1);
  const hiRaw = findBound(+1);
  const lower = loRaw !== null ? probFromTheta(loRaw) : null;
  const upper = hiRaw !== null ? probFromTheta(hiRaw) : null;

  return {
    estimate,
    lower,
    upper,
    relLower: upper !== null ? 1 - upper : null,
    relUpper: lower !== null ? 1 - lower : null,
    method: 'likelihood',
    confidence,
  };
}

/**
 * 2모수 분포 Likelihood Ratio Contour Plot (Weibull / Lognormal / Normal 전 지원)
 * -2 * [ℓ(θ) - ℓ(θ̂)] <= χ²(2, C)
 * Ref: Meeker & Escobar (1998), Section 8.6
 */
export function computeContourPlot(obs, distName, params, covMatrix, confidence = 0.9, nAngles = 120) {
  if (!['weibull', 'lognormal', 'normal'].includes(distName)) return null;
  const dist = DISTRIBUTIONS[distName];
  const optHat = toOptParams(distName, params);
  if (!dist || !optHat) return null;

  const negLL = dist.negLL(obs);
  const llHat = -negLL(optHat);
  const chi2Threshold = chi2PPF(confidence, 2);
  const targetLL = llHat - chi2Threshold / 2;

  const L = (covMatrix ? cholesky(covMatrix) : null) || [[0.1, 0], [0, 0.1]];

  const mapBack = (optVec) => {
    if (distName === 'weibull') {
      return { x: Math.exp(optVec[0]), y: Math.exp(optVec[1]) };
    }
    return { x: optVec[0], y: Math.exp(optVec[1]) };
  };

  const points = [];
  for (let i = 0; i <= nAngles; i++) {
    const theta = (2 * Math.PI * i) / nAngles;
    const dir = [Math.cos(theta), Math.sin(theta)];
    const stepVec = matVec(L, dir);

    const diff = (r) => {
      const cand = [optHat[0] + r * stepVec[0], optHat[1] + r * stepVec[1]];
      return -negLL(cand) - targetLL;
    };

    let rMax = Math.sqrt(chi2Threshold) * 1.3;
    let guard = 0;
    while (diff(rMax) > 0 && guard < 20) {
      rMax *= 1.8;
      guard++;
    }
    if (diff(rMax) > 0) continue;

    const rRoot = brentq(diff, 1e-8, rMax, 1e-7, 100);
    if (rRoot !== null) {
      const pt = mapBack([optHat[0] + rRoot * stepVec[0], optHat[1] + rRoot * stepVec[1]]);
      if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) points.push(pt);
    }
  }

  if (points.length < 3) return null;

  const labels = {
    weibull: { labelX: '척도 모수 (η)', labelY: '형상 모수 (β)', mleX: params.alpha, mleY: params.beta },
    lognormal: { labelX: '위치 모수 (μ)', labelY: '척도 모수 (σ)', mleX: params.mu, mleY: params.sigma },
    normal: { labelX: '평균 (μ)', labelY: '표준편차 (σ)', mleX: params.mu, mleY: params.sigma },
  };

  return {
    dist: distName,
    contourPoints: points,
    confidence,
    chi2Threshold,
    ...labels[distName],
  };
}
