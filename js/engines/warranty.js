/**
 * warranty.js — 필드 보증(Warranty / Nevada) 분석 및 예측 시뮬레이션 엔진
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Meeker & Escobar (1998), Ch. 18 (Warranty Data Analysis)
 * Ref: ReliaSoft Weibull++ Warranty Reference
 *
 * 핵심 개선 사항:
 *   1) 다운샘플링(1,000건 제한) 완전 제거 — 빈도(count) 기반 구간 관측중단 무손실 MLE
 *   2) 반납월 중점(age-0.5) 근사 제거 — 정확한 구간 우도 [age-1, age] 사용
 *   3) Exponential 포함 전 분포 실제 Fisher 공분산 기반 Monte Carlo 신뢰구간(CI) & 예측구간(PI)
 *   4) 연령 효과(마모 β>1)를 제거한 순수 달력 계절성 지수(O_j / E_j) 산출
 */

import { chi2CDF, normalPPF } from '../core/special-math.js';
import { cholesky, invMatrix } from '../core/optimizer.js';
import { Weibull, Weibull3P, Lognormal, Normal, Exponential } from '../core/distributions.js';
import { analyze as analyzeLife } from './life-analysis.js';

/**
 * 시작 연월('YYYY-MM') → 0-based 월 오프셋 (1월=0 .. 12월=11)
 */
export function parseStartMonthOffset(startYearMonth) {
  if (!startYearMonth || typeof startYearMonth !== 'string') return 0;
  const m = startYearMonth.trim().match(/^(\d{4})[-/.](\d{1,2})$/);
  if (!m) return 0;
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return 0;
  return mo - 1;
}

/**
 * 시작 연월('YYYY-MM') 기준 offset개월 후 연월 문자열 반환
 */
export function shiftYearMonth(startYearMonth, offsetMonths) {
  if (!startYearMonth || typeof startYearMonth !== 'string') return null;
  const m = startYearMonth.trim().match(/^(\d{4})[-/.](\d{1,2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const total = y * 12 + (mo - 1) + offsetMonths;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

export function formatCohortLabel(idx, startYearMonth = null) {
  return shiftYearMonth(startYearMonth, idx) || `출하 ${idx + 1}기`;
}

export function formatCalendarColLabel(col1Based, startYearMonth = null) {
  return shiftYearMonth(startYearMonth, col1Based - 1) || `M${col1Based}`;
}

/**
 * 결정론적 PRNG (테스트 재현성 및 동일 조건 일관성 지원용 Mulberry32)
 * 시드 미지정 시 고정 기본 시드(20260401)를 사용하여 재실행마다 PI/비용이 흔들리지 않도록 함
 */
export const DEFAULT_WARRANTY_SEED = 20260401;

function createRNG(seed = null) {
  const effectiveSeed = (seed === null || seed === undefined || seed === '' || !Number.isFinite(Number(seed)))
    ? DEFAULT_WARRANTY_SEED
    : Math.trunc(Number(seed));
  let s = effectiveSeed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleNormal(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * 포아송 난수 샘플링 (기대고장수 -> 실제 발생 고장수 예측구간 PI용)
 */
function samplePoisson(lambda, rng) {
  if (lambda <= 0) return 0;
  if (lambda < 30) {
    // Knuth 알고리즘
    const L = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= rng();
    } while (p > L);
    return k - 1;
  }
  // 정규 근사 (λ >= 30)
  return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * sampleNormal(rng)));
}

/**
 * 정확한 이항 난수 샘플러 (JMP Multinomial 시뮬레이션용)
 * - n*p < 25: 기하 분포 스킵(geometric waiting-time) 알고리즘 (정밀 O(k))
 * - n*p >= 25: 연속성 보정 정규 근사 (오차 < 0.1%, O(1))
 */
function sampleBinomial(n, p, rng) {
  const nInt = Math.floor(n);
  if (nInt <= 0 || p <= 0) return 0;
  if (p >= 1) return nInt;
  if (p > 0.5) return nInt - sampleBinomial(nInt, 1 - p, rng);

  const np = nInt * p;
  if (np >= 25 && np * (1 - p) >= 20) {
    const val = Math.round(np + Math.sqrt(np * (1 - p)) * sampleNormal(rng));
    return Math.max(0, Math.min(nInt, val));
  }

  // Exact geometric waiting-time algorithm
  const logQ = Math.log1p(-p);
  let x = -1;
  let k = 0;
  while (true) {
    const u = Math.max(rng(), 1e-16);
    const skip = Math.floor(Math.log(u) / logQ);
    x += 1 + skip;
    if (x >= nInt) return k;
    k++;
  }
}

/**
 * 단일 코호트의 미래 월별 고장 수를 정확한 다항분포(순차 이항분포)로 샘플링
 * 총 고장 수가 nUnits를 절대 초과하지 않으며 각 월 주변 분포가 정확히 이항분포를 따름
 */
function sampleCohortMultinomial(nUnits, probs, rng) {
  const out = new Array(probs.length).fill(0);
  let remainingUnits = Math.floor(nUnits);
  let remainingProb = 1.0;

  for (let m = 0; m < probs.length; m++) {
    if (remainingUnits <= 0) break;
    const pm = Math.max(0, probs[m]);
    if (pm <= 0) continue;
    const condP = remainingProb > 0 ? Math.min(1, pm / remainingProb) : 1;
    const drawn = sampleBinomial(remainingUnits, condP, rng);
    out[m] = drawn;
    remainingUnits -= drawn;
    remainingProb = Math.max(0, remainingProb - pm);
  }
  return out;
}

function findMaxReturnCol(salesByPeriod, returnsMatrix) {
  let maxJ = -1;
  for (let i = 0; i < salesByPeriod.length; i++) {
    const row = returnsMatrix[i] || [];
    for (let j = 0; j < row.length; j++) {
      if (row[j] !== null && row[j] !== undefined && row[j] !== '' && Number.isFinite(Number(row[j]))) {
        if (j > maxJ) maxJ = j;
      }
    }
  }
  return maxJ === -1 ? salesByPeriod.length : maxJ;
}

/**
 * 1. Nevada 차트 전처리 — 무손실 빈도(count) 기반 구간/우측 관측중단 생성
 *
 * ageMode:
 *   - 'same_month_age1' (기존 호환 기본값): col j > i -> serviceAge = j - i
 *   - 'jmp_next_month'  (JMP 표준 Nevada): col 1 = 출하 1기 당월(0~0.5), col 2 = 익월(age=1, [0,1]), ...
 *                                          serviceAge = col - (i + 1)
 */
export function preprocessNevada(salesByPeriod, returnsMatrix, warrantyMonths = null, options = {}) {
  const ageMode = options.ageMode === 'jmp_next_month' ? 'jmp_next_month' : 'same_month_age1';
  const salesLagMonths = Math.max(0, Number(options.salesLagMonths) || 0);
  const obsMap = new Map();
  const cohorts = [];
  let totalUnits = 0;
  let totalFailures = 0;
  let totalCensored = 0;
  let earlyLagReturns = 0;
  let globalMaxService = 0;

  const addObs = (type, start, end, count) => {
    if (count <= 0) return;
    const key = `${type}|${start}|${end}`;
    const prev = obsMap.get(key);
    if (prev) prev.count += count;
    else obsMap.set(key, { type, start, end, count });
  };

  const nCohorts = salesByPeriod.length;
  const maxJ = findMaxReturnCol(salesByPeriod, returnsMatrix);

  for (let i = 0; i < nCohorts; i++) {
    const sales = Number(salesByPeriod[i]) || 0;
    if (sales <= 0) continue;
    const returns = returnsMatrix[i] || [];
    totalUnits += sales;

    const rawActualAge = ageMode === 'jmp_next_month'
      ? Math.max(0, maxJ - 1 - i)
      : Math.max(0, maxJ - i);
    const effectiveAge = Math.max(0, rawActualAge - salesLagMonths);
    let maxObs = effectiveAge;
    if (warrantyMonths && warrantyMonths > 0) {
      maxObs = Math.min(maxObs, warrantyMonths);
    }
    if (maxObs > globalMaxService) globalMaxService = maxObs;

    let cohortFailures = 0;
    let hasSameMonthReturn = false;
    const startCol = i + 1;
    for (let j = startCol; j <= maxJ; j++) {
      const count = Number(returns[j]) || 0;
      if (count <= 0) continue;

      if (ageMode === 'jmp_next_month') {
        const rawAge = j - (i + 1);
        const serviceAge = rawAge - salesLagMonths;
        if (serviceAge <= 0) {
          // 출하 당월 또는 Sales Lag 대기 구간 내 반품: (0, 0.5] 좌측 관측중단 처리 (데이터 손실 방지)
          if (!warrantyMonths || 0.5 <= warrantyMonths) {
            addObs('left', 0, 0.5, count);
            cohortFailures += count;
            hasSameMonthReturn = true;
            if (rawAge > 0 && salesLagMonths > 0) earlyLagReturns += count;
          }
          continue;
        }
        if (warrantyMonths && serviceAge > warrantyMonths) continue;
        if (serviceAge <= 1) addObs('left', 0, serviceAge, count);
        else addObs('interval', serviceAge - 1, serviceAge, count);
        cohortFailures += count;
      } else {
        const rawAge = j - i;
        const serviceAge = rawAge - salesLagMonths;
        if (serviceAge <= 0) {
          if (!warrantyMonths || 0.5 <= warrantyMonths) {
            addObs('left', 0, 0.5, count);
            cohortFailures += count;
            hasSameMonthReturn = true;
            if (salesLagMonths > 0) earlyLagReturns += count;
          }
          continue;
        }
        if (warrantyMonths && serviceAge > warrantyMonths) continue;
        if (serviceAge <= 1) addObs('left', 0, serviceAge, count);
        else addObs('interval', serviceAge - 1, serviceAge, count);
        cohortFailures += count;
      }
    }

    if (cohortFailures > sales) {
      throw new Error(`출하 ${i + 1}기의 누적 반품 수량(${cohortFailures.toLocaleString('ko-KR')}건)이 출하량(${sales.toLocaleString('ko-KR')}대)을 초과했습니다. 출하량 단위를 확인하세요.`);
    }
    const survived = Math.max(0, sales - cohortFailures);
    if (maxObs > 0 && survived > 0) {
      addObs('right', maxObs, Infinity, survived);
    } else if (maxObs === 0 && hasSameMonthReturn && survived > 0) {
      // JMP 표준 마지막 코호트 당월 반품(DOA) 시 생존분도 (0.5, ∞) 우측중단으로 반영
      addObs('right', 0.5, Infinity, survived);
    }

    cohorts.push({
      cohortIndex: i,
      sales,
      failures: cohortFailures,
      survived,
      age: maxObs,
      actualAge: rawActualAge,
      effectiveAge,
      remainingLag: Math.max(0, salesLagMonths - rawActualAge),
    });

    totalFailures += cohortFailures;
    totalCensored += survived;
  }

  // 경과월별 경험적 누적 고장률 (실측점 차트 표시용)
  const empiricalCDF = [];
  for (let age = 1; age <= globalMaxService; age++) {
    let exposedSales = 0;
    let cumFail = 0;
    for (let i = 0; i < cohorts.length; i++) {
      const c = cohorts[i];
      if (c.age < age || c.sales <= 0) continue;
      exposedSales += c.sales;
      const rowIdx = c.cohortIndex;
      const row = returnsMatrix[rowIdx] || [];
      const lagInt = Math.floor(salesLagMonths);
      if (ageMode === 'jmp_next_month') {
        for (let col = rowIdx + 1; col <= Math.min(maxJ, rowIdx + 1 + age + lagInt); col++) {
          cumFail += Number(row[col]) || 0;
        }
      } else {
        for (let col = rowIdx + 1; col <= Math.min(maxJ, rowIdx + age + lagInt); col++) {
          cumFail += Number(row[col]) || 0;
        }
      }
    }
    if (exposedSales > 0) {
      empiricalCDF.push({ age, f: Math.min(1, cumFail / exposedSales) });
    }
  }

  return {
    observations: Array.from(obsMap.values()),
    cohorts,
    empiricalCDF,
    maxJ,
    ageMode,
    salesLagMonths,
    fittedWarrantyMonths: warrantyMonths ?? null,
    summary: {
      totalUnits,
      totalFailures,
      totalCensored,
      failureRatePct: totalUnits > 0 ? (totalFailures / totalUnits) * 100 : 0,
      nCohorts: cohorts.length,
      maxServicePeriod: globalMaxService,
      salesLagMonths,
      earlyLagReturns,
    },
  };
}

/**
 * 분포 CDF 평가기 (Warranty 파라미터 규격 호환)
 */
export function evalCDF(dist, params, t) {
  if (t <= 0) return 0;
  switch (dist) {
    case 'weibull':     return Weibull.cdf(t, params.alpha ?? params.eta, params.beta);
    case 'weibull3p':   return Weibull3P.cdf(t, params.alpha ?? params.eta, params.beta, params.gamma ?? 0);
    case 'lognormal':   return Lognormal.cdf(t, params.mu, params.sigma);
    case 'normal': {
      // 양수 수명 절단 정규분포: F+(t) = P(T <= t | T > 0) = (Φ(t) - Φ(0)) / (1 - Φ(0))
      const mu = params.mu ?? params.mean;
      const sigma = params.sigma ?? params.std;
      const f0 = Normal.cdf(0, mu, sigma);
      if (f0 >= 1 - 1e-12) return 1;
      const ft = Normal.cdf(t, mu, sigma);
      return Math.max(0, Math.min(1, (ft - f0) / (1 - f0)));
    }
    case 'exponential': return Exponential.cdf(t, params.lambda);
    default: return 0;
  }
}

function mapParams(dist, rawParams) {
  if (dist === 'weibull') return { eta: rawParams.alpha, beta: rawParams.beta, alpha: rawParams.alpha };
  if (dist === 'weibull3p') return { eta: rawParams.alpha, beta: rawParams.beta, alpha: rawParams.alpha, gamma: rawParams.gamma ?? 0 };
  if (dist === 'lognormal') return { mu: rawParams.mu, sigma: rawParams.sigma };
  if (dist === 'normal') return { mean: rawParams.mu, std: rawParams.sigma, mu: rawParams.mu, sigma: rawParams.sigma };
  if (dist === 'exponential') return { lambda: rawParams.lambda };
  return { ...rawParams };
}

/**
 * 2. 분포 적합 — 무손실 구간 관측중단 데이터로 분포 정밀 적합
 *    - 좌측 관측중단([0, End])이 있는 경우 γ > 0이 성립하지 않으므로 JMP Warranty 기준에 맞춰 weibull3p 제외
 *    - 수렴 실패(LL/모수 비유한, Fisher Hessian 비양정치) 및 극단 외삽(MTTF 발산) 진단 플래그 부여
 */
export function fitDistributions(preprocessed, confidence = 0.9) {
  const obs = preprocessed.observations;
  const totalF = preprocessed.summary.totalFailures;
  if (totalF < 3 || !obs || obs.length === 0) {
    throw new Error(`분포 적합을 위해 최소 3건 이상의 고장 데이터가 필요합니다 (현재: ${totalF}건).`);
  }

  const hasLeftOrZeroStart = obs.some(o => o.type === 'left' || (o.type === 'interval' && o.start <= 0));
  const includeWeibull3P = !hasLeftOrZeroStart;
  const obsMaxAge = Math.max(preprocessed.summary?.maxServicePeriod || 1, 1);
  const horizonMonths = Math.max(1, preprocessed.summary?.maxServicePeriod || 12);

  // 한 번의 analyze 호출로 후보 분포 전체 MLE/AICc/BIC/AD 확보
  const base = analyzeLife(obs, {
    distribution: 'auto',
    confidence,
    includeMixture: false,
    includeWeibull3P,
    computeProfileLR: false,
    generatePlots: false,
  });

  const displayNames = {
    weibull: 'Weibull 2P',
    weibull3p: 'Weibull 3P',
    lognormal: 'Lognormal 2P',
    normal: 'Normal 2P',
    exponential: 'Exponential 1P',
  };

  const fits = [];
  for (const comp of base.comparison) {
    const res = analyzeLife(obs, {
      distribution: comp.dist,
      confidence,
      includeMixture: false,
      includeWeibull3P,
      computeProfileLR: false,
      generatePlots: true,
    });
    const mapped = mapParams(comp.dist, res.params);
    const paramInvalid = Object.values(mapped).some(v => typeof v === 'number' && !Number.isFinite(v));
    const missingCov = comp.dist !== 'exponential' && !res.fisherCI;
    const convergenceFailed = !Number.isFinite(comp.ll) || !Number.isFinite(comp.aic_c) || paramInvalid || missingCov;
    const extremeExtrapolation = !convergenceFailed && (!Number.isFinite(res.mttf) || res.mttf > obsMaxAge * 5000 || res.mttf > 1e5);
    const leftTailDistortion = !convergenceFailed && comp.dist === 'normal' && Normal.cdf(0, mapped.mean, mapped.std) > 0.005;

    const fAt12 = Math.max(0, Math.min(0.999999999, evalCDF(comp.dist, mapped, 12)));
    const fAtHorizon = Math.max(0, Math.min(0.999999999, evalCDF(comp.dist, mapped, horizonMonths)));
    const metrics = {
      horizonMonths,
      fAtHorizon,
      ppmAtHorizon: fAtHorizon * 1e6,
      afrPct: fAt12 * 100,
      avgFit: (-Math.log1p(-fAt12) / (12 * 730)) * 1e9,
    };

    let adjMttf = res.mttf;
    let adjB10 = res.bxLife?.B10?.estimate ?? null;
    let adjB10CI = res.bxLife?.B10 ? [res.bxLife.B10.lower, res.bxLife.B10.upper] : [null, null];
    if (comp.dist === 'normal' && !convergenceFailed) {
      // Step 2 수치(B10, MTTF, war-cdf 곡선)도 Step 3/AFR과 동일한 양수 절단 정규분포 F+(t)로 통일
      const muN = mapped.mu;
      const sigN = mapped.sigma;
      const f0 = Normal.cdf(0, muN, sigN);
      if (f0 > 0 && f0 < 1 - 1e-12) {
        const surv0 = 1 - f0;
        const z0 = -muN / sigN;
        const phi0 = Math.exp(-0.5 * z0 * z0) / Math.sqrt(2 * Math.PI);
        adjMttf = muN + sigN * (phi0 / surv0);
        adjB10 = Math.max(0, muN + sigN * normalPPF(f0 + 0.10 * surv0));
        if (Array.isArray(adjB10CI)) {
          adjB10CI = [
            adjB10CI[0] !== null ? Math.max(0, adjB10CI[0]) : null,
            adjB10CI[1] !== null ? Math.max(0, adjB10CI[1]) : null,
          ];
        }
        if (res.plotData) {
          const toTrunc = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(1, (v - f0) / surv0)) : v);
          res.plotData.cdf = res.plotData.x.map(t => evalCDF('normal', mapped, t));
          if (Array.isArray(res.plotData.cdfLower)) res.plotData.cdfLower = res.plotData.cdfLower.map(toTrunc);
          if (Array.isArray(res.plotData.cdfUpper)) res.plotData.cdfUpper = res.plotData.cdfUpper.map(toTrunc);
        }
      }
    }

    fits.push({
      name: comp.dist,
      displayName: displayNames[comp.dist] || comp.dist,
      params: mapped,
      aicc: comp.aic_c,
      bic: comp.bic,
      ad: comp.ad,
      ll: comp.ll,
      mttf: adjMttf,
      b10: adjB10,
      b10CI: adjB10CI,
      convergenceFailed,
      extremeExtrapolation,
      leftTailDistortion,
      statusLabel: convergenceFailed ? '수렴 실패' : (leftTailDistortion ? '좌측 꼬리 주의' : (extremeExtrapolation ? '장기 외삽 주의' : '정상')),
      metrics,
      best: false,
      analysisResult: res,
    });
  }

  fits.sort((a, b) => {
    const fa = a.convergenceFailed ? 1 : 0;
    const fb = b.convergenceFailed ? 1 : 0;
    if (fa !== fb) return fa - fb;
    return a.aicc - b.aicc;
  });
  const firstValidIdx = fits.findIndex(f => !f.convergenceFailed);
  if (firstValidIdx >= 0) fits[firstValidIdx].best = true;
  else if (fits.length > 0) fits[0].best = true;
  return fits;
}

/**
 * 3. 월별 고장 수 및 비용 예측 (조건부 생존 확률 기반)
 */
export function forecast(
  dist,
  params,
  existingProduction,
  futureProductionMonthly,
  forecastMonths,
  unitCost,
  warrantyMonths = null,
  averageAge = null,
  cohortsData = null,
  seasonalIndices = null,
  lastCalendarCol = null,
  futureStartNextMonth = false,
  startYearMonth = null,
  salesLagMonths = 0
) {
  const monthly = [];
  let cumF = 0;
  let cumC = 0;
  let totalExistingF = 0;
  let totalFutureF = 0;
  const lag = Math.max(0, Number(salesLagMonths) || 0);

  const maxAgeExisting = cohortsData && cohortsData.length > 0
    ? Math.max(...cohortsData.map(c => c.age))
    : 0;
  const calBase = Number.isFinite(lastCalendarCol) ? lastCalendarCol : maxAgeExisting;
  const monthOffset = parseStartMonthOffset(startYearMonth);

  for (let month = 1; month <= forecastMonths; month++) {
    let existingF = 0;
    let futureF = 0;

    // 기존 출하 생존분의 추가 고장
    if (existingProduction > 0) {
      if (cohortsData && cohortsData.length > 0) {
        const totalSurv = cohortsData.reduce((s, c) => s + c.survived, 0);
        const scale = totalSurv > 0 ? existingProduction / totalSurv : 1;
        for (const c of cohortsData) {
          if (c.survived <= 0) continue;
          const remLag = Math.max(0, Number(c.remainingLag) || 0);
          if (month <= remLag) continue;
          const mEff = month - remLag;
          const Ti = c.age;
          const rTi = Math.max(1e-12, 1 - evalCDF(dist, params, Ti));
          const ageNow = Ti + mEff;
          const agePrev = Math.max(0, Ti + mEff - 1);
          let inc = 0;
          if (!warrantyMonths || ageNow <= warrantyMonths) {
            inc = (evalCDF(dist, params, ageNow) - evalCDF(dist, params, agePrev)) / rTi;
          } else if (agePrev < warrantyMonths) {
            inc = (evalCDF(dist, params, warrantyMonths) - evalCDF(dist, params, agePrev)) / rTi;
          }
          existingF += c.survived * scale * Math.max(0, inc);
        }
      } else {
        const T = averageAge !== null && averageAge > 0 ? averageAge : 6;
        const rT = Math.max(1e-12, 1 - evalCDF(dist, params, T));
        const ageNow = T + month;
        const agePrev = T + month - 1;
        let inc = 0;
        if (!warrantyMonths || ageNow <= warrantyMonths) {
          inc = (evalCDF(dist, params, ageNow) - evalCDF(dist, params, agePrev)) / rT;
        } else if (agePrev < warrantyMonths) {
          inc = (evalCDF(dist, params, warrantyMonths) - evalCDF(dist, params, agePrev)) / rT;
        }
        existingF += existingProduction * Math.max(0, inc);
      }
    }

    // 향후 생산분의 고장 (futureStartNextMonth=true면 익월=1개월 노출, false면 월초 출하 당월 노출, salesLagMonths 반영)
    for (let k = 0; k < futureProductionMonthly.length; k++) {
      const prod = Number(futureProductionMonthly[k]) || 0;
      if (prod <= 0) continue;
      const rawAge = futureStartNextMonth ? (month - k - 1) : (month - k);
      const serviceAge = rawAge - lag;
      if (serviceAge <= 0) continue;
      let inc = 0;
      if (!warrantyMonths || serviceAge <= warrantyMonths) {
        inc = evalCDF(dist, params, serviceAge) - evalCDF(dist, params, Math.max(0, serviceAge - 1));
      } else if (serviceAge - 1 < warrantyMonths) {
        inc = evalCDF(dist, params, warrantyMonths) - evalCDF(dist, params, Math.max(0, serviceAge - 1));
      }
      futureF += prod * Math.max(0, inc);
    }

    // 계절성 지수 보정
    if (seasonalIndices && seasonalIndices.length === 12) {
      const monthIdx = (monthOffset + calBase + month - 1) % 12;
      const sIdx = seasonalIndices[monthIdx] ?? 1.0;
      existingF *= sIdx;
      futureF *= sIdx;
    }

    const monthlyF = existingF + futureF;
    const cost = monthlyF * unitCost;
    totalExistingF += existingF;
    totalFutureF += futureF;
    cumF += monthlyF;
    cumC += cost;

    monthly.push({
      month,
      calendarLabel: shiftYearMonth(startYearMonth, calBase + month - 1) || `예측 ${month}월`,
      existingFailures: existingF,
      futureFailures: futureF,
      failures: monthlyF,
      cost,
      cumulativeFailures: cumF,
      cumulativeCost: cumC,
    });
  }

  let peakMonth = 1;
  let peakVal = -1;
  for (const m of monthly) {
    if (m.failures > peakVal) {
      peakVal = m.failures;
      peakMonth = m.month;
    }
  }

  return {
    monthly,
    totalExistingFailures: totalExistingF,
    totalFutureFailures: totalFutureF,
    totalFailures: cumF,
    totalCost: cumC,
    peakMonth,
    peakFailures: peakVal,
    avgFailures: forecastMonths > 0 ? cumF / forecastMonths : 0,
  };
}

function quantileSorted(sorted, p) {
  if (sorted.length === 0) return 0;
  const pos = p * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo]);
}

/**
 * 코호트별 미래 월간 조건부 고장 확률 벡터 계산 (Multinomial 시뮬레이션용)
 */
function buildCohortProbVectors(
  dist, params, existingProduction, futureProductionMonthly, forecastMonths,
  warrantyMonths, averageAge, cohortsData, seasonalIndices = null, lastCalendarCol = null,
  futureStartNextMonth = false, startYearMonth = null, salesLagMonths = 0
) {
  const vectors = [];
  const lag = Math.max(0, Number(salesLagMonths) || 0);
  const maxAgeExisting = cohortsData && cohortsData.length > 0
    ? Math.max(...cohortsData.map(c => c.age))
    : 0;
  const calBase = Number.isFinite(lastCalendarCol) ? lastCalendarCol : maxAgeExisting;
  const monthOffset = parseStartMonthOffset(startYearMonth);
  const applySeason = (inc, m) => {
    if (!seasonalIndices || seasonalIndices.length !== 12) return inc;
    return inc * (seasonalIndices[(monthOffset + calBase + m - 1) % 12] ?? 1.0);
  };
  const clampProbs = (rawProbs) => {
    const out = new Array(rawProbs.length).fill(0);
    let rem = 1.0;
    for (let i = 0; i < rawProbs.length; i++) {
      const p = Math.max(0, Math.min(rem, rawProbs[i]));
      out[i] = p;
      rem = Math.max(0, rem - p);
    }
    return out;
  };

  if (existingProduction > 0) {
    if (cohortsData && cohortsData.length > 0) {
      const totalSurv = cohortsData.reduce((s, c) => s + c.survived, 0);
      const scale = totalSurv > 0 ? existingProduction / totalSurv : 1;
      for (const c of cohortsData) {
        if (c.survived <= 0) continue;
        const nUnits = Math.round(c.survived * scale);
        if (nUnits <= 0) continue;
        const Ti = c.age;
        const rTi = Math.max(1e-12, 1 - evalCDF(dist, params, Ti));
        const probs = new Array(forecastMonths).fill(0);
        for (let m = 1; m <= forecastMonths; m++) {
          const remLag = Math.max(0, Number(c.remainingLag) || 0);
          if (m <= remLag) continue;
          const mEff = m - remLag;
          const ageNow = Ti + mEff;
          const agePrev = Math.max(0, Ti + mEff - 1);
          let inc = 0;
          if (!warrantyMonths || ageNow <= warrantyMonths) {
            inc = (evalCDF(dist, params, ageNow) - evalCDF(dist, params, agePrev)) / rTi;
          } else if (agePrev < warrantyMonths) {
            inc = (evalCDF(dist, params, warrantyMonths) - evalCDF(dist, params, agePrev)) / rTi;
          }
          probs[m - 1] = applySeason(Math.max(0, inc), m);
        }
        vectors.push({ nUnits, probs: clampProbs(probs) });
      }
    } else {
      const T = averageAge !== null && averageAge > 0 ? averageAge : 6;
      const rT = Math.max(1e-12, 1 - evalCDF(dist, params, T));
      const probs = new Array(forecastMonths).fill(0);
      for (let m = 1; m <= forecastMonths; m++) {
        const ageNow = T + m;
        const agePrev = T + m - 1;
        let inc = 0;
        if (!warrantyMonths || ageNow <= warrantyMonths) {
          inc = (evalCDF(dist, params, ageNow) - evalCDF(dist, params, agePrev)) / rT;
        } else if (agePrev < warrantyMonths) {
          inc = (evalCDF(dist, params, warrantyMonths) - evalCDF(dist, params, agePrev)) / rT;
        }
        probs[m - 1] = applySeason(Math.max(0, inc), m);
      }
      vectors.push({ nUnits: Math.round(existingProduction), probs: clampProbs(probs) });
    }
  }

  for (let k = 0; k < futureProductionMonthly.length; k++) {
    const prod = Math.round(Number(futureProductionMonthly[k]) || 0);
    if (prod <= 0) continue;
    const probs = new Array(forecastMonths).fill(0);
    for (let m = 1; m <= forecastMonths; m++) {
      const rawAge = futureStartNextMonth ? (m - k - 1) : (m - k);
      const serviceAge = rawAge - lag;
      if (serviceAge <= 0) continue;
      let inc = 0;
      if (!warrantyMonths || serviceAge <= warrantyMonths) {
        inc = evalCDF(dist, params, serviceAge) - evalCDF(dist, params, Math.max(0, serviceAge - 1));
      } else if (serviceAge - 1 < warrantyMonths) {
        inc = evalCDF(dist, params, warrantyMonths) - evalCDF(dist, params, Math.max(0, serviceAge - 1));
      }
      probs[m - 1] = applySeason(Math.max(0, inc), m);
    }
    vectors.push({ nUnits: prod, probs: clampProbs(probs) });
  }

  return vectors;
}

/**
 * 4. Monte Carlo 신뢰구간(CI) + Plug-in 구간 + Prediction Interval(PI) — JMP Reliability Forecast 정합
 *
 * - CI (expected_ci): 모수 불확실성만 반영한 기대 고장수 범위
 * - Plug-in (plugin): 모수를 고정한 상태에서 미래 고장수의 Multinomial(또는 Poisson) 변동만 반영
 * - PI (prediction, JMP 기본): 모수 불확실성 + 미래 고장수의 Multinomial(또는 Poisson) 변동 모두 반영
 */
export function forecastWithCI(
  fitObj,
  existingProduction,
  futureProductionMonthly,
  forecastMonths,
  unitCost,
  {
    confidence = 0.95,
    intervalType = 'prediction',
    usePoissonApprox = false,
    warrantyMonths = null,
    averageAge = null,
    cohortsData = null,
    seasonalIndices = null,
    lastCalendarCol = null,
    futureStartNextMonth = false,
    startYearMonth = null,
    salesLagMonths = 0,
    nSims = 2000,
    seed = null,
  } = {}
) {
  const dist = fitObj.name;
  const base = forecast(
    dist, fitObj.params, existingProduction, futureProductionMonthly,
    forecastMonths, unitCost, warrantyMonths, averageAge, cohortsData, seasonalIndices, lastCalendarCol, futureStartNextMonth, startYearMonth, salesLagMonths
  );

  const cov = fitObj.analysisResult?.fisherCI?.covMatrix ?? null;
  const L = cov ? cholesky(cov) : null;
  const rng = createRNG(seed);

  const ciF = Array.from({ length: forecastMonths }, () => []);
  const ciCumF = Array.from({ length: forecastMonths }, () => []);
  const piF = Array.from({ length: forecastMonths }, () => []);
  const piCumF = Array.from({ length: forecastMonths }, () => []);
  const plugF = Array.from({ length: forecastMonths }, () => []);
  const plugCumF = Array.from({ length: forecastMonths }, () => []);

  // Plug-in용 고정 분포 확률 벡터 (사전 1회 계산, 계절성은 확률 단계에 내장)
  const fixedVectors = buildCohortProbVectors(
    dist, fitObj.params, existingProduction, futureProductionMonthly,
    forecastMonths, warrantyMonths, averageAge, cohortsData, seasonalIndices, lastCalendarCol, futureStartNextMonth, startYearMonth, salesLagMonths
  );

  for (let s = 0; s < nSims; s++) {
    // 1) Plug-in 시뮬레이션 (고정 모수 + Multinomial / Poisson)
    const pMonthly = new Array(forecastMonths).fill(0);
    if (usePoissonApprox) {
      for (let m = 0; m < forecastMonths; m++) {
        pMonthly[m] = samplePoisson(base.monthly[m].failures, rng);
      }
    } else {
      for (const vec of fixedVectors) {
        const draws = sampleCohortMultinomial(vec.nUnits, vec.probs, rng);
        for (let m = 0; m < forecastMonths; m++) pMonthly[m] += draws[m];
      }
    }
    let pCum = 0;
    for (let m = 0; m < forecastMonths; m++) {
      pCum += pMonthly[m];
      plugF[m].push(pMonthly[m]);
      plugCumF[m].push(pCum);
    }

    // 2) Prediction & Expected CI 시뮬레이션 (모수 샘플링 + Multinomial / Poisson)
    let simParams;
    if (dist === 'weibull' && L) {
      const z1 = sampleNormal(rng);
      const z2 = sampleNormal(rng);
      const eta = Math.exp(Math.log(fitObj.params.eta) + L[0][0] * z1);
      const beta = Math.max(0.05, Math.exp(Math.log(fitObj.params.beta) + L[1][0] * z1 + L[1][1] * z2));
      simParams = { eta, alpha: eta, beta };
    } else if (dist === 'weibull3p' && L) {
      const z1 = sampleNormal(rng);
      const z2 = sampleNormal(rng);
      const eta = Math.exp(Math.log(fitObj.params.eta) + L[0][0] * z1);
      const beta = Math.max(0.05, Math.exp(Math.log(fitObj.params.beta) + L[1][0] * z1 + L[1][1] * z2));
      simParams = { eta, alpha: eta, beta, gamma: fitObj.params.gamma ?? 0 };
    } else if (dist === 'lognormal' && L) {
      const z1 = sampleNormal(rng);
      const z2 = sampleNormal(rng);
      simParams = {
        mu: fitObj.params.mu + L[0][0] * z1,
        sigma: Math.max(0.01, Math.exp(Math.log(fitObj.params.sigma) + L[1][0] * z1 + L[1][1] * z2)),
      };
    } else if (dist === 'normal' && L) {
      const z1 = sampleNormal(rng);
      const z2 = sampleNormal(rng);
      const std = Math.max(0.01, Math.exp(Math.log(fitObj.params.std) + L[1][0] * z1 + L[1][1] * z2));
      const mean = fitObj.params.mean + L[0][0] * z1;
      simParams = { mean, mu: mean, std, sigma: std };
    } else if (dist === 'exponential' && L) {
      const z1 = sampleNormal(rng);
      simParams = { lambda: Math.exp(Math.log(fitObj.params.lambda) + L[0][0] * z1) };
    } else {
      simParams = { ...fitObj.params };
    }

    const simRes = forecast(
      dist, simParams, existingProduction, futureProductionMonthly,
      forecastMonths, unitCost, warrantyMonths, averageAge, cohortsData, seasonalIndices, lastCalendarCol, futureStartNextMonth, startYearMonth, salesLagMonths
    );

    const rMonthly = new Array(forecastMonths).fill(0);
    if (usePoissonApprox) {
      for (let m = 0; m < forecastMonths; m++) {
        rMonthly[m] = samplePoisson(simRes.monthly[m].failures, rng);
      }
    } else {
      const simVectors = buildCohortProbVectors(
        dist, simParams, existingProduction, futureProductionMonthly,
        forecastMonths, warrantyMonths, averageAge, cohortsData, seasonalIndices, lastCalendarCol, futureStartNextMonth, startYearMonth, salesLagMonths
      );
      for (const vec of simVectors) {
        const draws = sampleCohortMultinomial(vec.nUnits, vec.probs, rng);
        for (let m = 0; m < forecastMonths; m++) rMonthly[m] += draws[m];
      }
    }

    let realCum = 0;
    for (let m = 0; m < forecastMonths; m++) {
      const expF = simRes.monthly[m].failures;
      realCum += rMonthly[m];
      ciF[m].push(expF);
      ciCumF[m].push(simRes.monthly[m].cumulativeFailures);
      piF[m].push(rMonthly[m]);
      piCumF[m].push(realCum);
    }
  }

  const alphaLo = (1 - confidence) / 2;
  const alphaHi = 1 - alphaLo;

  const monthly = base.monthly.map((bm, m) => {
    const sf = ciF[m].slice().sort((a, b) => a - b);
    const sc = ciCumF[m].slice().sort((a, b) => a - b);
    const pf = piF[m].slice().sort((a, b) => a - b);
    const pc = piCumF[m].slice().sort((a, b) => a - b);
    const gf = plugF[m].slice().sort((a, b) => a - b);
    const gc = plugCumF[m].slice().sort((a, b) => a - b);
    const fCI = [quantileSorted(sf, alphaLo), quantileSorted(sf, alphaHi)];
    const cCI = [quantileSorted(sc, alphaLo), quantileSorted(sc, alphaHi)];
    const rawFPI = [quantileSorted(pf, alphaLo), quantileSorted(pf, alphaHi)];
    const rawCPI = [quantileSorted(pc, alphaLo), quantileSorted(pc, alphaHi)];
    // 미세 몬테카를로 꼬리 잡음으로 PI가 기대치 CI 안쪽으로 역전되지 않도록 보정 (정수 경계 유지)
    const fPI = L
      ? [Math.min(rawFPI[0], Math.floor(fCI[0])), Math.max(rawFPI[1], Math.ceil(fCI[1]))]
      : rawFPI;
    const cPI = L
      ? [Math.min(rawCPI[0], Math.floor(cCI[0])), Math.max(rawCPI[1], Math.ceil(cCI[1]))]
      : rawCPI;
    return {
      ...bm,
      failures_CI: fCI,
      failures_PI: fPI,
      failures_Plugin: [quantileSorted(gf, alphaLo), quantileSorted(gf, alphaHi)],
      cost_CI: [fCI[0] * unitCost, fCI[1] * unitCost],
      cost_PI: [fPI[0] * unitCost, fPI[1] * unitCost],
      cost_Plugin: [quantileSorted(gf, alphaLo) * unitCost, quantileSorted(gf, alphaHi) * unitCost],
      cumulativeFailures_CI: cCI,
      cumulativeFailures_PI: cPI,
      cumulativeFailures_Plugin: [quantileSorted(gc, alphaLo), quantileSorted(gc, alphaHi)],
      cumulativeCost_CI: [cCI[0] * unitCost, cCI[1] * unitCost],
      cumulativeCost_PI: [cPI[0] * unitCost, cPI[1] * unitCost],
      cumulativeCost_Plugin: [quantileSorted(gc, alphaLo) * unitCost, quantileSorted(gc, alphaHi) * unitCost],
    };
  });

  const last = monthly[monthly.length - 1];
  return {
    ...base,
    monthly,
    usedFisherCov: Boolean(L),
    confidence,
    intervalType,
    usePoissonApprox,
    nSims,
    futureStartNextMonth,
    simulationMethod: usePoissonApprox ? 'poisson_approx' : 'multinomial_exact',
    totalFailures_CI: last?.cumulativeFailures_CI ?? [base.totalFailures, base.totalFailures],
    totalFailures_PI: last?.cumulativeFailures_PI ?? [base.totalFailures, base.totalFailures],
    totalFailures_Plugin: last?.cumulativeFailures_Plugin ?? [base.totalFailures, base.totalFailures],
    totalCost_CI: last?.cumulativeCost_CI ?? [base.totalCost, base.totalCost],
    totalCost_PI: last?.cumulativeCost_PI ?? [base.totalCost, base.totalCost],
    totalCost_Plugin: last?.cumulativeCost_Plugin ?? [base.totalCost, base.totalCost],
  };
}

/**
 * 5. 연령 보정 계절성 분석 (Age-Adjusted O/E Ratio)
 * 마모(β>1)에 의한 후반 월 고장률 상승을 계절성으로 오판하지 않도록
 * 적합된 수명 분포의 기대 고장수 E_j 대비 관측 고장수 O_j 비율로 계절 지수를 계산합니다.
 */
export function analyzeSeasonality(salesByPeriod, returnsMatrix, fittedDist = null, options = {}) {
  const ageMode = options.ageMode === 'jmp_next_month' ? 'jmp_next_month' : 'same_month_age1';
  const salesLagMonths = Math.max(0, Number(options.salesLagMonths) || 0);
  const warrantyMonths = options.warrantyMonths ?? null;
  const monthOffset = parseStartMonthOffset(options.startYearMonth);
  const nCohorts = salesByPeriod.length;
  if (nCohorts < 3) {
    return {
      method: 'insufficient',
      canApplySeasonality: false,
      seasonalIndices: Array(12).fill(1.0),
      observedByMonth: Array(12).fill(0),
      expectedByMonth: Array(12).fill(0),
      description: '데이터 기간이 3기 미만으로 계절성 분석이 어렵습니다.',
    };
  }

  const maxJ = findMaxReturnCol(salesByPeriod, returnsMatrix);
  if (maxJ < 12) {
    return {
      method: 'insufficient_cycle',
      canApplySeasonality: false,
      seasonalIndices: Array(12).fill(1.0),
      observedByMonth: Array(12).fill(0),
      expectedByMonth: Array(12).fill(0),
      description: `관측 기간이 ${maxJ}개월(12개월 미만)이므로 1년 주기 계절성 지수를 산출하지 않습니다(기준값 1.0 유지).`,
    };
  }

  let hasSameMonthReturns = false;
  if (ageMode === 'jmp_next_month') {
    for (let i = 0; i < nCohorts; i++) {
      const val = Number((returnsMatrix[i] || [])[i + 1]) || 0;
      if (val > 0) { hasSameMonthReturns = true; break; }
    }
  }

  const obsMonth = Array(12).fill(0);
  const expMonth = Array(12).fill(0);
  const riskMonth = Array(12).fill(0);

  for (let j = 1; j <= maxJ; j++) {
    const mIdx = (monthOffset + j - 1) % 12;
    let O = 0;
    let E = 0;
    let risk = 0;

    for (let i = 0; i < Math.min(j, nCohorts); i++) {
      const sales = Number(salesByPeriod[i]) || 0;
      if (sales <= 0) continue;
      const row = returnsMatrix[i] || [];
      const rawAge = ageMode === 'jmp_next_month' ? (j - (i + 1)) : (j - i);
      const age = rawAge - salesLagMonths;
      if (warrantyMonths && age > warrantyMonths) continue;
      if (ageMode === 'jmp_next_month' && rawAge <= 0 && !hasSameMonthReturns && salesLagMonths === 0) {
        continue;
      }

      let pastF = 0;
      for (let k = i + 1; k < j; k++) pastF += Number(row[k]) || 0;
      const exposed = Math.max(0, sales - pastF);
      const curF = Number(row[j]) || 0;

      if (salesLagMonths > 0 && age <= 0) {
        continue;
      }

      O += curF;
      risk += exposed;

      if (fittedDist) {
        if (age <= 0) {
          const inc0 = evalCDF(fittedDist.name, fittedDist.params, 0.5);
          E += exposed * Math.max(0, inc0);
        } else if (age === 1 && ageMode === 'jmp_next_month' && hasSameMonthReturns && salesLagMonths === 0) {
          const rPrev = Math.max(1e-12, 1 - evalCDF(fittedDist.name, fittedDist.params, 0.5));
          const inc = (evalCDF(fittedDist.name, fittedDist.params, 1) - evalCDF(fittedDist.name, fittedDist.params, 0.5)) / rPrev;
          E += exposed * Math.max(0, inc);
        } else {
          const prevA = Math.max(0, age - 1);
          const rPrev = Math.max(1e-12, 1 - evalCDF(fittedDist.name, fittedDist.params, prevA));
          const inc = (evalCDF(fittedDist.name, fittedDist.params, age) - evalCDF(fittedDist.name, fittedDist.params, prevA)) / rPrev;
          E += exposed * Math.max(0, inc);
        }
      }
    }

    obsMonth[mIdx] += O;
    expMonth[mIdx] += E;
    riskMonth[mIdx] += risk;
  }

  const activeCalendarMonths = fittedDist
    ? expMonth.filter(e => e > 0).length
    : riskMonth.filter(r => r > 0).length;
  if (activeCalendarMonths < 12) {
    return {
      method: 'insufficient_cycle',
      canApplySeasonality: false,
      seasonalIndices: Array(12).fill(1.0),
      observedByMonth: obsMonth,
      expectedByMonth: expMonth,
      description: `유효 노출 달력 월이 ${activeCalendarMonths}개월(12개월 미만)이므로 1년 주기 계절성 지수를 산출하지 않습니다(기준값 1.0 유지). JMP 익월 기준은 최소 13기 이상의 코호트가 필요합니다.`,
    };
  }

  const method = fittedDist ? 'age_adjusted_oe' : 'unadjusted_mrr';
  const rawIdx = Array(12).fill(null);

  if (fittedDist) {
    for (let m = 0; m < 12; m++) {
      if (expMonth[m] > 0) rawIdx[m] = obsMonth[m] / expMonth[m];
    }
  } else {
    let sumRates = 0;
    let cnt = 0;
    const rates = Array(12).fill(null);
    for (let m = 0; m < 12; m++) {
      if (riskMonth[m] > 0) {
        rates[m] = obsMonth[m] / riskMonth[m];
        sumRates += rates[m];
        cnt++;
      }
    }
    const avgRate = cnt > 0 ? sumRates / cnt : 0;
    if (avgRate > 0) {
      for (let m = 0; m < 12; m++) {
        if (rates[m] !== null) rawIdx[m] = rates[m] / avgRate;
      }
    }
  }

  // 관측 월 평균 = 1.0이 되도록 정규화
  const validVals = rawIdx.filter(v => v !== null && Number.isFinite(v));
  const meanValid = validVals.length > 0 ? validVals.reduce((s, v) => s + v, 0) / validVals.length : 1;
  const seasonalIndices = rawIdx.map(v => {
    if (v === null || !Number.isFinite(v) || meanValid <= 0) return 1.0;
    return Math.max(0.2, Math.min(3.0, v / meanValid));
  });

  let maxVal = -1;
  let maxMonth = 1;
  for (let m = 0; m < 12; m++) {
    if (seasonalIndices[m] > maxVal) {
      maxVal = seasonalIndices[m];
      maxMonth = m + 1;
    }
  }

  const description = maxVal > 1.2
    ? `연령 보정 후 ${maxMonth}월의 고장 발생이 기대치 대비 약 ${Math.round((maxVal - 1) * 100)}% 높게 나타납니다. 계절 환경·가동률 요인을 점검하세요.`
    : '연령 효과를 제외하면 뚜렷한 계절성 변동 없이 안정적인 고장 패턴을 보입니다.';

  // 계절성 Pearson χ² 적합도 검정 (H0: 12개월 균일 계절성 지수 = 1.0)
  const totalO = obsMonth.reduce((s, v) => s + v, 0);
  const totalE = expMonth.reduce((s, v) => s + v, 0);
  const totalR = riskMonth.reduce((s, v) => s + v, 0);
  let chi2Stat = 0;
  let validBins = 0;
  for (let m = 0; m < 12; m++) {
    const eScaled = fittedDist
      ? (totalE > 0 ? expMonth[m] * (totalO / totalE) : 0)
      : (totalR > 0 ? riskMonth[m] * (totalO / totalR) : 0);
    if (eScaled > 0) {
      chi2Stat += ((obsMonth[m] - eScaled) ** 2) / eScaled;
      validBins++;
    }
  }
  const chi2Df = Math.max(1, validBins - 1);
  const chi2P = totalO > 0 && validBins >= 2 ? Math.max(0, Math.min(1, 1 - chi2CDF(chi2Stat, chi2Df))) : 1;
  const chi2Test = {
    available: totalO > 0 && validBins >= 2,
    stat: chi2Stat,
    df: chi2Df,
    pValue: chi2P,
    significant: chi2P < 0.05,
  };

  return {
    method,
    canApplySeasonality: true,
    seasonalIndices,
    observedByMonth: obsMonth,
    expectedByMonth: expMonth,
    chi2Test,
    description,
  };
}

/**
 * 6. 배치(Cohort)별 누적 고장률 히트맵 + 이상 배치 감지 (평균 + 2σ)
 */
export function generateBatchHeatmap(salesByPeriod, returnsMatrix, options = {}) {
  const ageMode = options.ageMode === 'jmp_next_month' ? 'jmp_next_month' : 'same_month_age1';
  const startYearMonth = options.startYearMonth || null;
  const salesLagMonths = Math.max(0, Number(options.salesLagMonths) || 0);
  const lagInt = Math.floor(salesLagMonths);
  const nCohorts = salesByPeriod.length;
  const maxJ = findMaxReturnCol(salesByPeriod, returnsMatrix);
  const rawMaxServiceAge = ageMode === 'jmp_next_month' ? Math.max(1, maxJ - 1) : maxJ;
  const maxServiceAge = Math.max(1, rawMaxServiceAge - lagInt);
  const heatmapData = [];

  for (let i = 0; i < nCohorts; i++) {
    const sales = Number(salesByPeriod[i]) || 0;
    const row = returnsMatrix[i] || [];
    const rawMaxAgeCohort = ageMode === 'jmp_next_month' ? Math.max(0, maxJ - 1 - i) : Math.max(0, maxJ - i);
    const maxAgeCohort = Math.max(0, rawMaxAgeCohort - lagInt);
    let cumF = 0;
    const preEnd = ageMode === 'jmp_next_month' ? (i + 1 + lagInt) : (i + lagInt);
    for (let c0 = i + 1; c0 <= Math.min(maxJ, preEnd); c0++) {
      cumF += Number(row[c0]) || 0;
    }
    const rates = [];

    for (let age = 1; age <= maxServiceAge; age++) {
      if (age <= maxAgeCohort) {
        const colIdx = ageMode === 'jmp_next_month' ? (i + 1 + age + lagInt) : (i + age + lagInt);
        cumF += Number(row[colIdx]) || 0;
        rates.push({
          age,
          rate: sales > 0 ? (cumF / sales) * 100 : 0,
          failures: cumF,
          isActive: true,
          anomaly: false,
        });
      } else {
        rates.push({ age, rate: null, failures: null, isActive: false, anomaly: false });
      }
    }
    heatmapData.push({ cohortIndex: i, cohortName: formatCohortLabel(i, startYearMonth), sales, rates });
  }

  for (let ageIdx = 0; ageIdx < maxServiceAge; ageIdx++) {
    const activeCells = heatmapData
      .map(c => c.rates[ageIdx])
      .filter(r => r.isActive && r.rate !== null);
    if (activeCells.length >= 3) {
      // Leave-One-Out 평균/표준편차 기반 이상치 탐지 (Samuelson 부등식 n<=5 탐지 불가 해소)
      for (let idx = 0; idx < activeCells.length; idx++) {
        const target = activeCells[idx];
        const others = activeCells.filter((_, j) => j !== idx).map(r => r.rate);
        const meanO = others.reduce((s, v) => s + v, 0) / others.length;
        const stdO = Math.sqrt(others.reduce((s, v) => s + (v - meanO) ** 2, 0) / others.length);
        const minRef = Math.max(meanO * 2.5, 0.005); // 50ppm 이상이고 타 배치 평균 대비 2.5배 이상
        if (stdO > 0) {
          if (target.rate > meanO + 3 * stdO && target.rate >= minRef && target.failures >= 3) {
            target.anomaly = true;
          }
        } else if (target.rate > meanO + 0.005 && target.rate >= minRef && target.failures >= 3) {
          target.anomaly = true;
        }
      }
    }
  }

  // 배치(출하 코호트) 간 이질성 경과월 층화 비모수 Log-Rank / CMH χ² 검정 (df = K - 1, 정확한 5% 제1종 오류)
  let homogeneityTest = { available: false, stat: null, df: 0, pValue: null, significant: false };
  const activeCohortIndices = [];
  for (let i = 0; i < nCohorts; i++) {
    if ((Number(salesByPeriod[i]) || 0) > 0) activeCohortIndices.push(i);
  }
  const K = activeCohortIndices.length;
  if (K >= 2) {
    const Z = new Array(K).fill(0);
    const V = Array.from({ length: K }, () => new Array(K).fill(0));
    let totalEvents = 0;
    for (let ageIdx = 0; ageIdx < maxServiceAge; ageIdx++) {
      const nVec = new Array(K).fill(0);
      const dVec = new Array(K).fill(0);
      for (let g = 0; g < K; g++) {
        const ci = activeCohortIndices[g];
        const rates = heatmapData[ci].rates;
        const cur = rates[ageIdx];
        if (!cur || !cur.isActive || cur.failures === null) continue;
        const prevF = ageIdx > 0 && rates[ageIdx - 1]?.failures !== null ? rates[ageIdx - 1].failures : 0;
        const atRisk = Math.max(0, heatmapData[ci].sales - prevF);
        const fail = Math.max(0, Math.min(atRisk, cur.failures - prevF));
        nVec[g] = atRisk;
        dVec[g] = fail;
      }
      const nTot = nVec.reduce((s, v) => s + v, 0);
      const dTot = dVec.reduce((s, v) => s + v, 0);
      if (dTot <= 0 || nTot <= 1) continue;
      totalEvents += dTot;
      for (let g = 0; g < K; g++) {
        Z[g] += dVec[g] - dTot * (nVec[g] / nTot);
      }
      const factor = (dTot * (nTot - dTot)) / (nTot * nTot * (nTot - 1));
      for (let i = 0; i < K; i++) {
        for (let j = 0; j < K; j++) {
          const delta = i === j ? 1 : 0;
          V[i][j] += factor * nVec[i] * (delta * nTot - nVec[j]);
        }
      }
    }
    if (totalEvents > 0) {
      const dfH = K - 1;
      let statH = 0;
      const zSub = Z.slice(0, dfH);
      if (dfH === 1) {
        statH = V[0][0] > 1e-12 ? (zSub[0] * zSub[0]) / V[0][0] : 0;
      } else {
        const vSub = V.slice(0, dfH).map(r => r.slice(0, dfH));
        const vInv = invMatrix(vSub);
        if (vInv) {
          for (let i = 0; i < dfH; i++) {
            for (let j = 0; j < dfH; j++) statH += zSub[i] * vInv[i][j] * zSub[j];
          }
        }
      }
      statH = Math.max(0, statH);
      const pH = Math.max(0, Math.min(1, 1 - chi2CDF(statH, dfH)));
      homogeneityTest = { available: true, stat: statH, df: dfH, pValue: pH, significant: pH < 0.05 };
    }
  }

  return { heatmapData, maxServiceAge, homogeneityTest };
}

/**
 * 7. 보증 기간 민감도 분석
 */
export function analyzeWarrantySensitivity(
  dist, params, existingProduction, futureProductionMonthly, forecastMonths, unitCost,
  averageAge = null, cohortsData = null, periods = [6, 12, 18, 24, 36, 48],
  seasonalIndices = null, lastCalendarCol = null, futureStartNextMonth = false, startYearMonth = null,
  salesLagMonths = 0
) {
  return periods.map(p => {
    const adjCohorts = Array.isArray(cohortsData)
      ? cohortsData.map(c => ({
          ...c,
          age: Math.min(c.effectiveAge ?? c.age, p),
        }))
      : cohortsData;
    const res = forecast(
      dist, params, existingProduction, futureProductionMonthly, forecastMonths, unitCost,
      p, averageAge, adjCohorts, seasonalIndices, lastCalendarCol, futureStartNextMonth, startYearMonth, salesLagMonths
    );
    return { period: p, totalFailures: res.totalFailures, totalCost: res.totalCost };
  });
}
