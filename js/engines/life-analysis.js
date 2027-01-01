/**
 * life-analysis.js — 신뢰성 수명 데이터 분석 통합 파이프라인
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Meeker & Escobar (1998), Statistical Methods for Reliability Data
 * Ref: ReliaSoft Weibull++ v21 Reference Manual
 */

import { CONSTANTS } from '../core/constants.js';
import { normalPPF, normalCDF, chi2CDF, binomialCDF, logGamma } from '../core/special-math.js';
import { multiStartMinimize, brentq } from '../core/optimizer.js';
import {
  normalizeObservations,
  extractRepresentativeTimes,
  DISTRIBUTIONS,
  Weibull,
  Weibull3P,
  Lognormal,
  Normal,
  Exponential,
  WeibullMixture,
  computeAICc,
  computeBIC,
  interpretBeta,
  getInitialParams,
} from '../core/distributions.js';
import {
  computeKaplanMeier,
  computeMedianRanks,
  computeModifiedAD,
  computeADPValue,
  computeNonParametricGroupTests,
  getProbPlotCoords,
  computeFisherCI,
  computeDeltaCDFCI,
  computeDeltaHazardCI,
  computeDeltaBxCI,
  computeProfileLRCI,
  computeProfileLRBxCI,
  computeProfileLRCDFCI,
  computeContourPlot,
} from '../core/inference.js';

const K_MAP = {
  weibull: 2,
  weibull3p: 3,
  lognormal: 2,
  normal: 2,
  exponential: 1,
  weibull_mixture: 5,
};

function clampConf(c) {
  const num = Number(c);
  if (!Number.isFinite(num)) return 0.95;
  return Math.min(0.999, Math.max(0.5, num));
}

function getEffectiveConf(confidence, ciSided) {
  const c = clampConf(confidence);
  return ciSided === 'one_lower' ? Math.max(0.001, 2 * c - 1) : c;
}

function makeWrapper(distName, params, ll) {
  switch (distName) {
    case 'weibull':
      return {
        dist: distName, params, ll,
        mttf: Weibull.mttf(params.alpha, params.beta),
        median: Weibull.median(params.alpha, params.beta),
        cdfFn: t => Weibull.cdf(t, params.alpha, params.beta),
        sfFn: t => Weibull.sf(t, params.alpha, params.beta),
        pdfFn: t => Weibull.pdf(t, params.alpha, params.beta),
        hfFn: t => Weibull.hf(t, params.alpha, params.beta),
        qFn: p => Weibull.quantile(p, params.alpha, params.beta),
      };
    case 'weibull3p':
      return {
        dist: distName, params, ll,
        mttf: Weibull3P.mttf(params.alpha, params.beta, params.gamma),
        median: Weibull3P.median(params.alpha, params.beta, params.gamma),
        cdfFn: t => Weibull3P.cdf(t, params.alpha, params.beta, params.gamma),
        sfFn: t => Weibull3P.sf(t, params.alpha, params.beta, params.gamma),
        pdfFn: t => Weibull3P.pdf(t, params.alpha, params.beta, params.gamma),
        hfFn: t => Weibull3P.hf(t, params.alpha, params.beta, params.gamma),
        qFn: p => Weibull3P.quantile(p, params.alpha, params.beta, params.gamma),
      };
    case 'lognormal':
      return {
        dist: distName, params, ll,
        mttf: Lognormal.mttf(params.mu, params.sigma),
        median: Lognormal.median(params.mu),
        cdfFn: t => Lognormal.cdf(t, params.mu, params.sigma),
        sfFn: t => Lognormal.sf(t, params.mu, params.sigma),
        pdfFn: t => Lognormal.pdf(t, params.mu, params.sigma),
        hfFn: t => Lognormal.hf(t, params.mu, params.sigma),
        qFn: p => Lognormal.quantile(p, params.mu, params.sigma),
      };
    case 'normal':
      return {
        dist: distName, params, ll,
        mttf: Normal.mttf(params.mu),
        median: Normal.median(params.mu),
        cdfFn: t => Normal.cdf(t, params.mu, params.sigma),
        sfFn: t => Normal.sf(t, params.mu, params.sigma),
        pdfFn: t => Normal.pdf(t, params.mu, params.sigma),
        hfFn: t => Normal.hf(t, params.mu, params.sigma),
        qFn: p => Normal.quantile(p, params.mu, params.sigma),
      };
    case 'exponential':
      return {
        dist: distName, params, ll,
        mttf: Exponential.mttf(params.lambda),
        median: Exponential.median(params.lambda),
        cdfFn: t => Exponential.cdf(t, params.lambda),
        sfFn: t => Exponential.sf(t, params.lambda),
        pdfFn: t => Exponential.pdf(t, params.lambda),
        hfFn: t => Exponential.hf(t, params.lambda),
        qFn: p => Exponential.quantile(p, params.lambda),
      };
    case 'weibull_mixture':
      return {
        dist: distName, params, ll,
        mttf: WeibullMixture.mttf(params.p, params.alpha1, params.beta1, params.alpha2, params.beta2),
        median: WeibullMixture.median(params.p, params.alpha1, params.beta1, params.alpha2, params.beta2),
        cdfFn: t => WeibullMixture.cdf(t, params.p, params.alpha1, params.beta1, params.alpha2, params.beta2),
        sfFn: t => WeibullMixture.sf(t, params.p, params.alpha1, params.beta1, params.alpha2, params.beta2),
        pdfFn: t => WeibullMixture.pdf(t, params.p, params.alpha1, params.beta1, params.alpha2, params.beta2),
        hfFn: t => WeibullMixture.hf(t, params.p, params.alpha1, params.beta1, params.alpha2, params.beta2),
        qFn: q => WeibullMixture.quantile(q, params.p, params.alpha1, params.beta1, params.alpha2, params.beta2),
      };
    default:
      return null;
  }
}

function weightedQuantile(items, q) {
  const sorted = items.slice().sort((a, b) => a.t - b.t);
  const total = sorted.reduce((s, it) => s + it.count, 0);
  if (total === 0) return 1;
  const target = q * total;
  let cum = 0;
  for (const it of sorted) {
    cum += it.count;
    if (cum >= target) return it.t;
  }
  return sorted[sorted.length - 1].t;
}

/**
 * 단일 분포 MLE 적합
 */
export function fitDistribution(distName, obs) {
  if (distName === 'weibull_mixture') {
    const { failures } = extractRepresentativeTimes(obs);
    if (failures.length === 0) return null;
    const q25 = Math.max(weightedQuantile(failures, 0.25), 1e-6);
    const q75 = Math.max(weightedQuantile(failures, 0.75), q25 * 1.1);
    const guesses = [
      [0, Math.log(q25), Math.log(0.7), Math.log(q75), Math.log(2.5)],
      [0, Math.log(q25), Math.log(1.2), Math.log(q75), Math.log(3.5)],
      [0, Math.log(q25), Math.log(0.5), Math.log(q75), Math.log(1.5)],
      [-0.85, Math.log(q25), Math.log(0.8), Math.log(q75), Math.log(3.0)],
      [0.85, Math.log(q25), Math.log(1.5), Math.log(q75), Math.log(3.0)],
    ];
    const negLL = WeibullMixture.negLL(obs);
    const res = multiStartMinimize(negLL, guesses, { maxIter: 400, nmMaxIter: 5000 });
    if (!res) return null;
    let p = 1 / (1 + Math.exp(-res.x[0]));
    let alpha1 = Math.exp(res.x[1]);
    let beta1 = Math.exp(res.x[2]);
    let alpha2 = Math.exp(res.x[3]);
    let beta2 = Math.exp(res.x[4]);
    // 식별성 확보: 항상 α1 <= α2
    if (alpha1 > alpha2) {
      [alpha1, alpha2] = [alpha2, alpha1];
      [beta1, beta2] = [beta2, beta1];
      p = 1 - p;
    }
    const ll = WeibullMixture.logLikelihood(obs, p, alpha1, beta1, alpha2, beta2);
    if (!Number.isFinite(ll)) return null;
    return makeWrapper(distName, { p, alpha1, beta1, alpha2, beta2 }, ll);
  }

  if (distName === 'weibull3p') {
    // Profile Likelihood over γ ∈ [0, t_min_fail * (1 - 1e-4)] with β ≥ 1.001 (prevents β<1 singularity at γ -> t_min)
    const minFailCandidates = [];
    for (const o of obs) {
      if (o.type === 'exact' && o.start > 0) minFailCandidates.push(o.start);
      else if ((o.type === 'left' || o.type === 'interval') && o.end > 0) minFailCandidates.push(o.end);
    }
    if (minFailCandidates.length === 0) return null;
    const tMinFail = Math.min(...minFailCandidates);
    const gammaMax = tMinFail * (1 - 1e-4);

    const fit2pBase = fitDistribution('weibull', obs);
    let best = fit2pBase
      ? { gamma: 0, alpha: fit2pBase.params.alpha, beta: fit2pBase.params.beta, ll: fit2pBase.ll }
      : null;

    if (gammaMax > 1e-9) {
      const fitShifted = (g) => {
        const sh = Weibull3P.shiftObs(obs, g);
        if (!sh || sh.length === 0) return null;
        const guesses = getInitialParams('weibull', sh).map(([la, lb]) => [
          la,
          Math.log(Math.max(Math.exp(lb) - 1.001, 0.25)),
        ]);
        const negLL = (x) => {
          const bShift = x[1];
          if (Math.abs(x[0]) > 40 || bShift > 5 || bShift < -12) return 1e30;
          const alpha = Math.exp(x[0]);
          const beta = 1.001 + Math.exp(bShift);
          const ll = Weibull.logLikelihood(sh, alpha, beta);
          return Number.isFinite(ll) ? -ll : 1e30;
        };
        const r = multiStartMinimize(negLL, guesses, { maxIter: 220, nmMaxIter: 1800 });
        if (!r) return null;
        const alpha = Math.exp(r.x[0]);
        const beta = 1.001 + Math.exp(r.x[1]);
        const ll = Weibull.logLikelihood(sh, alpha, beta);
        if (!Number.isFinite(ll)) return null;
        return { gamma: g, alpha, beta, ll };
      };

      const nGrid = 24;
      const gridRes = [];
      for (let i = 1; i <= nGrid; i++) {
        const g = (gammaMax * i) / (nGrid + 1);
        const fg = fitShifted(g);
        if (fg) gridRes.push(fg);
      }
      if (gridRes.length > 0) {
        let bestIdx = 0;
        for (let i = 1; i < gridRes.length; i++) {
          if (gridRes[i].ll > gridRes[bestIdx].ll) bestIdx = i;
        }
        const gBest = gridRes[bestIdx].gamma;
        const halfStep = gammaMax / (nGrid + 1);
        let a = Math.max(0, gBest - halfStep);
        let b = Math.min(gammaMax, gBest + halfStep);
        const phi = 0.5 * (Math.sqrt(5) - 1);
        let x1 = b - phi * (b - a);
        let x2 = a + phi * (b - a);
        let f1 = fitShifted(x1);
        let f2 = fitShifted(x2);
        let refBest = gridRes[bestIdx];
        for (const cand of [f1, f2]) {
          if (cand && cand.ll > refBest.ll) refBest = cand;
        }
        for (let it = 0; it < 20; it++) {
          if (Math.abs(b - a) < Math.max(1e-6, gammaMax * 1e-5)) break;
          const v1 = f1 ? f1.ll : -Infinity;
          const v2 = f2 ? f2.ll : -Infinity;
          if (v1 < v2) {
            a = x1; x1 = x2; f1 = f2;
            x2 = a + phi * (b - a);
            f2 = fitShifted(x2);
            if (f2 && f2.ll > refBest.ll) refBest = f2;
          } else {
            b = x2; x2 = x1; f2 = f1;
            x1 = b - phi * (b - a);
            f1 = fitShifted(x1);
            if (f1 && f1.ll > refBest.ll) refBest = f1;
          }
        }
        if (!best || refBest.ll > best.ll) best = refBest;
      }
    }

    if (!best || !Number.isFinite(best.ll)) return null;
    return makeWrapper(distName, { alpha: best.alpha, beta: best.beta, gamma: best.gamma }, best.ll);
  }

  if (distName === 'normal') {
    const { failures, censored } = extractRepresentativeTimes(obs);
    const pool = failures.length > 0 ? failures : censored;
    const wSum = pool.reduce((s, it) => s + (it.count || 1), 0);
    const wMean = wSum > 0 ? pool.reduce((s, it) => s + it.t * (it.count || 1), 0) / wSum : 1;
    const refMean = Math.max(1e-12, Math.abs(wMean));
    const needsScale = refMean > 1e4 || refMean < 1e-2;
    if (needsScale) {
      const scaledObs = obs.map(o => ({
        ...o,
        start: o.start / refMean,
        end: Number.isFinite(o.end) ? o.end / refMean : o.end,
      }));
      let nExact = 0;
      for (const o of obs) if (o.type === 'exact') nExact += o.count;
      const distN = DISTRIBUTIONS.normal;
      const scGuesses = getInitialParams('normal', scaledObs);
      const resN = multiStartMinimize(distN.negLL(scaledObs), scGuesses, { maxIter: 400, nmMaxIter: 5000 });
      if (!resN) return null;
      const mu = resN.x[0] * refMean;
      const sigma = Math.exp(resN.x[1]) * refMean;
      const ll = -resN.fval - nExact * Math.log(refMean);
      if (!Number.isFinite(ll)) return null;
      return makeWrapper('normal', { mu, sigma }, ll);
    }
  }

  const dist = DISTRIBUTIONS[distName];
  if (!dist) return null;
  const guesses = getInitialParams(distName, obs);
  const negLL = dist.negLL(obs);
  const res = multiStartMinimize(negLL, guesses, { maxIter: 300, nmMaxIter: 3000 });
  if (!res) return null;

  let params;
  let ll;
  if (distName === 'weibull') {
    params = { alpha: Math.exp(res.x[0]), beta: Math.exp(res.x[1]) };
    ll = Weibull.logLikelihood(obs, params.alpha, params.beta);
  } else if (distName === 'lognormal') {
    params = { mu: res.x[0], sigma: Math.exp(res.x[1]) };
    ll = Lognormal.logLikelihood(obs, params.mu, params.sigma);
  } else if (distName === 'normal') {
    params = { mu: res.x[0], sigma: Math.exp(res.x[1]) };
    ll = Normal.logLikelihood(obs, params.mu, params.sigma);
  } else if (distName === 'exponential') {
    params = { lambda: Math.exp(res.x[0]) };
    ll = Exponential.logLikelihood(obs, params.lambda);
  } else {
    return null;
  }

  if (!Number.isFinite(ll)) return null;
  return makeWrapper(distName, params, ll);
}

/**
 * 단순 선형회귀 OLS / WLS (y = slope * x + intercept) 및 R²
 */
function simpleOLS(xs, ys, weights = null) {
  const n = xs.length;
  if (n < 2) return null;
  let wSum = 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    const w = Array.isArray(weights) && Number.isFinite(weights[i]) && weights[i] > 0 ? weights[i] : 1;
    wSum += w;
    mx += w * xs[i];
    my += w * ys[i];
  }
  if (wSum <= 0) return null;
  mx /= wSum;
  my /= wSum;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const w = Array.isArray(weights) && Number.isFinite(weights[i]) && weights[i] > 0 ? weights[i] : 1;
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxx += w * dx * dx;
    sxy += w * dx * dy;
    syy += w * dy * dy;
  }
  if (sxx <= 1e-18) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const r2 = syy > 1e-18 ? Math.max(0, Math.min(1, (sxy * sxy) / (sxx * syy))) : 1;
  return { slope, intercept, r2 };
}

/**
 * Benard Median Ranks 기반 RRY (Rank Regression on Y, 동점/수량 count 가중 WLS) 적합
 */
function fitDistributionRRY(distName, obs) {
  const mr = computeMedianRanks(obs);
  if (!mr || mr.times.length < 2) return null;
  const times = mr.times;
  const fVals = mr.fValues;
  const counts = Array.isArray(mr.counts) ? mr.counts : null;
  if (distName === 'weibull') {
    const xs = [];
    const ys = [];
    const ws = [];
    for (let i = 0; i < times.length; i++) {
      if (times[i] > 0 && fVals[i] > 0 && fVals[i] < 1) {
        xs.push(Math.log(times[i]));
        ys.push(Math.log(-Math.log1p(-fVals[i])));
        ws.push(counts ? counts[i] : 1);
      }
    }
    const ols = simpleOLS(xs, ys, ws);
    if (!ols || !Number.isFinite(ols.slope) || ols.slope <= 0) return null;
    const beta = ols.slope;
    const alpha = Math.exp(-ols.intercept / beta);
    if (!Number.isFinite(alpha) || alpha <= 0) return null;
    const ll = Weibull.logLikelihood(obs, alpha, beta);
    const w = makeWrapper('weibull', { alpha, beta }, Number.isFinite(ll) ? ll : NaN);
    if (w) w.r2 = ols.r2;
    return w;
  }
  if (distName === 'lognormal') {
    const xs = [];
    const ys = [];
    const ws = [];
    for (let i = 0; i < times.length; i++) {
      if (times[i] > 0 && fVals[i] > 0 && fVals[i] < 1) {
        xs.push(Math.log(times[i]));
        ys.push(normalPPF(fVals[i]));
        ws.push(counts ? counts[i] : 1);
      }
    }
    const ols = simpleOLS(xs, ys, ws);
    if (!ols || !Number.isFinite(ols.slope) || ols.slope <= 0) return null;
    const sigma = 1 / ols.slope;
    const mu = -ols.intercept * sigma;
    if (!Number.isFinite(sigma) || sigma <= 0 || !Number.isFinite(mu)) return null;
    const ll = Lognormal.logLikelihood(obs, mu, sigma);
    const w = makeWrapper('lognormal', { mu, sigma }, Number.isFinite(ll) ? ll : NaN);
    if (w) w.r2 = ols.r2;
    return w;
  }
  if (distName === 'normal') {
    const xs = [];
    const ys = [];
    const ws = [];
    for (let i = 0; i < times.length; i++) {
      if (fVals[i] > 0 && fVals[i] < 1) {
        xs.push(times[i]);
        ys.push(normalPPF(fVals[i]));
        ws.push(counts ? counts[i] : 1);
      }
    }
    const ols = simpleOLS(xs, ys, ws);
    if (!ols || !Number.isFinite(ols.slope) || ols.slope <= 0) return null;
    const sigma = 1 / ols.slope;
    const mu = -ols.intercept * sigma;
    if (!Number.isFinite(sigma) || sigma <= 0 || !Number.isFinite(mu)) return null;
    const ll = Normal.logLikelihood(obs, mu, sigma);
    const w = makeWrapper('normal', { mu, sigma }, Number.isFinite(ll) ? ll : NaN);
    if (w) w.r2 = ols.r2;
    return w;
  }
  if (distName === 'exponential') {
    let sxx = 0, sxy = 0;
    for (let i = 0; i < times.length; i++) {
      if (times[i] > 0 && fVals[i] > 0 && fVals[i] < 1) {
        const w = counts && Number.isFinite(counts[i]) && counts[i] > 0 ? counts[i] : 1;
        const x = times[i];
        const y = -Math.log1p(-fVals[i]);
        sxx += w * x * x;
        sxy += w * x * y;
      }
    }
    if (sxx <= 1e-18 || sxy <= 0) return null;
    const lambda = sxy / sxx;
    const ll = Exponential.logLikelihood(obs, lambda);
    const w = makeWrapper('exponential', { lambda }, Number.isFinite(ll) ? ll : NaN);
    return w;
  }
  return null;
}

/**
 * 전체 수명 분석 파이프라인
 */
export function analyze(dataRows, options = {}) {
  const confidence = clampConf(options.confidence ?? 0.95);
  const ciSided = options.ciSided === 'one_lower' ? 'one_lower' : 'two';
  const ciConf = getEffectiveConf(confidence, ciSided);
  const ciMethod = options.ciMethod === 'likelihood' ? 'likelihood' : 'wald';
  const estimationMethod = ['unbiased_mle', 'rry'].includes(options.estimationMethod) ? options.estimationMethod : 'mle';
  const distChoice = options.distribution ?? 'auto';
  const includeMixture = options.includeMixture ?? true;
  const includeWeibull3P = options.includeWeibull3P ?? true;
  const computeProfileLR = options.computeProfileLR ?? true;
  const generatePlots = options.generatePlots ?? true;
  const xGridBounds = options.xGridBounds ?? null;

  const norm = normalizeObservations(dataRows);
  const { obs, nTotal, nExact, nRight, nLeft, nInterval, nFailuresEffective } = norm;

  if (nTotal < CONSTANTS.MIN_SAMPLE_FOR_MLE) {
    throw new Error(`샘플 수가 너무 적습니다 (${nTotal}개). 최소 ${CONSTANTS.MIN_SAMPLE_FOR_MLE}개 이상 필요합니다.`);
  }
  if (nFailuresEffective < 1) {
    throw new Error('고장 데이터가 없습니다. 최소 1개 이상의 고장 데이터가 필요합니다.');
  }

  const repCheckPre = extractRepresentativeTimes(obs);
  const uniqueFailPre = new Set(repCheckPre.failures.map(f => f.t)).size;
  const candidates = ['weibull', 'lognormal', 'normal', 'exponential'];
  if ((distChoice === 'weibull3p') || (includeWeibull3P && nFailuresEffective >= 4 && uniqueFailPre >= 3 && nTotal >= 6)) {
    candidates.push('weibull3p');
  }
  if (includeMixture && nFailuresEffective >= CONSTANTS.MIN_FAILURES_FOR_MIXTURE) {
    candidates.push('weibull_mixture');
  }

  const fits = [];
  for (const dn of candidates) {
    const fit = fitDistribution(dn, obs);
    if (!fit) continue;
    const k = K_MAP[dn];
    fit.aic_c = computeAICc(fit.ll, k, nTotal);
    fit.bic = computeBIC(fit.ll, k, nTotal);
    fit.minus2ll = -2 * fit.ll;
    fit.ad = computeModifiedAD(obs, fit.cdfFn);
    fits.push(fit);
  }

  if (fits.length === 0) {
    throw new Error('모든 분포 적합이 실패했습니다. 데이터 형식을 확인하세요.');
  }

  const repCheck = extractRepresentativeTimes(obs);
  const uniqueFailureCount = new Set(repCheck.failures.map(f => f.t)).size;
  const isDegenerateTies = nFailuresEffective >= 2 && uniqueFailureCount <= 1 && nInterval === 0 && nLeft === 0;
  const isSingularFit = (f) => {
    if (!isDegenerateTies) return false;
    if (f.dist === 'normal' || f.dist === 'lognormal') return f.params.sigma < 1e-4;
    if (f.dist === 'weibull') return f.params.beta > 50;
    if (f.dist === 'weibull_mixture') return true;
    return false;
  };

  fits.sort((a, b) => {
    const sa = isSingularFit(a) ? 1 : 0;
    const sb = isSingularFit(b) ? 1 : 0;
    if (sa !== sb) return sa - sb;
    if (a.aic_c === b.aic_c) return a.minus2ll - b.minus2ll;
    return a.aic_c - b.aic_c;
  });
  fits[0].best = true;
  const deltaAICcSecond = (fits.length > 1 && Number.isFinite(fits[0].aic_c) && Number.isFinite(fits[1].aic_c))
    ? fits[1].aic_c - fits[0].aic_c
    : null;

  let selectedFit = distChoice === 'auto'
    ? fits[0]
    : (fits.find(f => f.dist === distChoice) || fits[0]);
  const mleFit = selectedFit;
  const ciBasis = estimationMethod === 'mle' ? 'mle' : 'mle_reference';

  let estimationLabel = '표준 MLE';
  let estimationNote = null;
  let estimationFallback = false;
  let rryR2 = null;

  if (estimationMethod === 'unbiased_mle') {
    estimationLabel = '비편향 MLE';
    if (selectedFit.dist === 'weibull') {
      if (nFailuresEffective >= 3) {
        // 완전 표본: Ross(1996) (r-2)/(r-0.68), 중도절단 포함: 절단율 반영 Ross/Hirose 보정
        const cBias = nTotal > nFailuresEffective
          ? 1 / (1 + (1.37 / Math.max(0.5, nFailuresEffective - 1.92)) * Math.sqrt(Math.min(4, nTotal / nFailuresEffective)))
          : (nFailuresEffective - 2) / (nFailuresEffective - 0.68);
        const betaU = Math.max(0.05, selectedFit.params.beta * cBias);
        let alphaU = selectedFit.params.alpha;
        if (nInterval === 0 && nLeft === 0) {
          let sumTB = 0;
          for (const o of obs) sumTB += o.count * Math.pow(o.start, betaU);
          if (sumTB > 0) alphaU = Math.pow(sumTB / nFailuresEffective, 1 / betaU);
        }
        const llU = Weibull.logLikelihood(obs, alphaU, betaU);
        const wU = makeWrapper('weibull', { alpha: alphaU, beta: betaU }, Number.isFinite(llU) ? llU : selectedFit.ll);
        if (wU) {
          selectedFit = { ...selectedFit, ...wU };
          estimationNote = `Ross(1996) 소표본 보정 계수 c_u = ${cBias.toFixed(4)} (r=${nFailuresEffective}) 적용 (CI는 표준 MLE 관측 피셔 근사).`;
        }
      } else {
        estimationFallback = true;
        estimationNote = `고장 수(r=${nFailuresEffective})가 3건 미만이어서 비편향 β 보정을 생략하고 표준 MLE를 유지했습니다.`;
      }
    } else if (selectedFit.dist === 'lognormal' || selectedFit.dist === 'normal') {
      if (nFailuresEffective >= 2) {
        const cSig = Math.sqrt(nFailuresEffective / (nFailuresEffective - 1));
        const pU = { mu: selectedFit.params.mu, sigma: selectedFit.params.sigma * cSig };
        const llU = selectedFit.dist === 'lognormal'
          ? Lognormal.logLikelihood(obs, pU.mu, pU.sigma)
          : Normal.logLikelihood(obs, pU.mu, pU.sigma);
        const wU = makeWrapper(selectedFit.dist, pU, Number.isFinite(llU) ? llU : selectedFit.ll);
        if (wU) {
          selectedFit = { ...selectedFit, ...wU };
          estimationNote = `소표본 σ 보정 계수 √(r/(r-1)) = ${cSig.toFixed(4)} (r=${nFailuresEffective}) 적용.`;
        }
      }
    } else {
      estimationNote = '선택된 분포는 표준 MLE로 적합했습니다 (비편향 보정은 Weibull 2P·Lognormal·Normal 지원).';
    }
  } else if (estimationMethod === 'rry') {
    estimationLabel = 'RRY (Benard Median Rank)';
    if (['weibull', 'lognormal', 'normal', 'exponential'].includes(selectedFit.dist)) {
      const rryFit = fitDistributionRRY(selectedFit.dist, obs);
      if (rryFit) {
        rryR2 = rryFit.r2 ?? null;
        selectedFit = { ...selectedFit, ...rryFit };
        estimationNote = `Benard Median Ranks 기반 Y-회귀 추정${rryR2 !== null ? ` (R² = ${rryR2.toFixed(4)})` : ''} 적용. 구간 전용/중단 다수 데이터는 MLE가 더 정확합니다.`;
      } else {
        estimationFallback = true;
        estimationNote = 'RRY 회귀에 필요한 고유 고장 시점(2점 이상)이 부족하여 표준 MLE로 폴백했습니다.';
      }
    } else {
      estimationFallback = true;
      estimationNote = 'Weibull 3P/Mixture는 RRY 회귀를 지원하지 않아 표준 MLE로 적합했습니다.';
    }
  }

  const is3P = mleFit.dist === 'weibull3p';
  const isSingleOrTwoParam = !['weibull_mixture', 'weibull3p'].includes(mleFit.dist);
  const minFailForCI = mleFit.dist === 'exponential' ? 1 : 2;
  const shifted3PObs = is3P ? Weibull3P.shiftObs(obs, mleFit.params.gamma) : null;
  const fisherCI = is3P
    ? ((nFailuresEffective >= 2 && shifted3PObs)
      ? (() => {
        const ci = computeFisherCI(shifted3PObs, 'weibull', { alpha: mleFit.params.alpha, beta: mleFit.params.beta }, ciConf);
        if (ci) ci.conditionalOnGamma = true;
        return ci;
      })()
      : null)
    : ((nFailuresEffective >= minFailForCI && isSingleOrTwoParam)
      ? computeFisherCI(obs, mleFit.dist, mleFit.params, ciConf)
      : null);

  const profileLRCI = is3P
    ? ((computeProfileLR && fisherCI && shifted3PObs)
      ? (() => {
        const lr = computeProfileLRCI(shifted3PObs, 'weibull', { alpha: mleFit.params.alpha, beta: mleFit.params.beta }, mleFit.ll, ciConf, fisherCI.covMatrix);
        if (lr) lr.conditionalOnGamma = true;
        return lr;
      })()
      : null)
    : ((computeProfileLR && fisherCI && isSingleOrTwoParam)
      ? computeProfileLRCI(obs, mleFit.dist, mleFit.params, mleFit.ll, ciConf, fisherCI.covMatrix)
      : null);

  const contourData = (generatePlots && nFailuresEffective >= 3 && ['weibull', 'lognormal', 'normal'].includes(mleFit.dist))
    ? computeContourPlot(obs, mleFit.dist, mleFit.params, fisherCI?.covMatrix ?? null, confidence)
    : (generatePlots && nFailuresEffective >= 3 && is3P && shifted3PObs
      ? computeContourPlot(shifted3PObs, 'weibull', { alpha: mleFit.params.alpha, beta: mleFit.params.beta }, fisherCI?.covMatrix ?? null, confidence)
      : null);

  // Bx Life (B1, B5, B10, B50) — Wald 및 Likelihood(Profile LR), 양측/단측 하한(LCB) 모두 지원
  const bxLevels = [0.01, 0.05, 0.1, 0.5];
  const bxLife = {};
  for (const frac of bxLevels) {
    const key = `B${Math.round(frac * 100)}`;
    const est = selectedFit.qFn(frac);
    if (Number.isFinite(est)) {
      let waldCI = null;
      let lrCI = null;
      if (is3P && shifted3PObs) {
        const g = mleFit.params.gamma;
        const p2 = { alpha: mleFit.params.alpha, beta: mleFit.params.beta };
        const w2 = fisherCI?.covMatrix ? computeDeltaBxCI('weibull', p2, fisherCI.covMatrix, frac, ciConf) : null;
        if (w2) waldCI = { lower: g + w2.lower, upper: g + w2.upper };
        if (ciMethod === 'likelihood' || (computeProfileLR && key === 'B10')) {
          const l2 = computeProfileLRBxCI(shifted3PObs, 'weibull', p2, mleFit.ll, frac, ciConf, fisherCI?.covMatrix ?? null);
          if (l2) lrCI = { lower: l2.lower !== null ? g + l2.lower : null, upper: l2.upper !== null ? g + l2.upper : null };
        }
      } else {
        waldCI = fisherCI?.covMatrix
          ? computeDeltaBxCI(mleFit.dist, mleFit.params, fisherCI.covMatrix, frac, ciConf)
          : null;
        if (isSingleOrTwoParam && (ciMethod === 'likelihood' || (computeProfileLR && key === 'B10'))) {
          lrCI = computeProfileLRBxCI(obs, mleFit.dist, mleFit.params, mleFit.ll, frac, ciConf, fisherCI?.covMatrix ?? null);
        }
      }
      const primaryLo = ciMethod === 'likelihood' ? (lrCI?.lower ?? waldCI?.lower ?? null) : (waldCI?.lower ?? null);
      const primaryHi = ciSided === 'one_lower'
        ? null
        : (ciMethod === 'likelihood' ? (lrCI?.upper ?? waldCI?.upper ?? null) : (waldCI?.upper ?? null));
      bxLife[key] = {
        estimate: est,
        lower: primaryLo,
        upper: primaryHi,
        waldLower: waldCI?.lower ?? null,
        waldUpper: ciSided === 'one_lower' ? null : (waldCI?.upper ?? null),
        lrLower: lrCI?.lower ?? null,
        lrUpper: ciSided === 'one_lower' ? null : (lrCI?.upper ?? null),
        method: ciMethod === 'likelihood' && lrCI?.lower !== null ? 'likelihood' : 'wald',
        ciSided,
      };
    } else {
      bxLife[key] = null;
    }
  }

  // 플롯 데이터 & Probability Plot (Median Ranks)
  let plotData = null;
  let probPlot = null;

  if (generatePlots) {
    plotData = buildPlotDataForFit(selectedFit, obs, fisherCI, confidence, xGridBounds, ciSided, mleFit);

    const mr = computeMedianRanks(obs);
    probPlot = buildProbPlotForDist(selectedFit.dist, selectedFit.params, mr, selectedFit.cdfFn);
  }

  const isCompleteData = nRight === 0 && nLeft === 0 && nInterval === 0;
  const fitW2 = fits.find(f => f.dist === 'weibull');
  const fitW3 = fits.find(f => f.dist === 'weibull3p');
  const fitMix = fits.find(f => f.dist === 'weibull_mixture');
  let weibull3pVs2p = null;
  if (fitW2 && fitW3 && Number.isFinite(fitW2.ll) && Number.isFinite(fitW3.ll)) {
    const stat = Math.max(0, 2 * (fitW3.ll - fitW2.ll));
    const pValue = stat <= 1e-9 ? 1 : Math.max(0, Math.min(1, 0.5 * (1 - chi2CDF(stat, 1))));
    weibull3pVs2p = {
      stat,
      pValue,
      significant: pValue < 0.05,
      gamma: fitW3.params.gamma,
      label: pValue < 0.05 ? 'γ > 0 유의 (3P 권장)' : 'γ = 0 채택 (2P 충분)',
    };
  }
  let mixtureVs2p = null;
  if (fitW2 && fitMix && Number.isFinite(fitW2.bic) && Number.isFinite(fitMix.bic)) {
    const deltaBIC = fitW2.bic - fitMix.bic;
    const strength = deltaBIC >= 10 ? '매우 강한 증거' : (deltaBIC >= 6 ? '강한 증거' : (deltaBIC >= 2 ? '약한 증거' : '단일 Weibull 권장'));
    mixtureVs2p = {
      deltaBIC,
      deltaAICc: (Number.isFinite(fitW2.aic_c) && Number.isFinite(fitMix.aic_c)) ? (fitW2.aic_c - fitMix.aic_c) : null,
      favorsMixture: deltaBIC >= 6,
      label: strength,
    };
  }

  return {
    distribution: selectedFit.dist,
    params: selectedFit.params,
    ll: selectedFit.ll,
    mleParams: mleFit.params,
    mleLL: mleFit.ll,
    mttf: selectedFit.mttf,
    median: selectedFit.median,
    mttfF: selectedFit.cdfFn(selectedFit.mttf),
    bxLife,
    betaInterpretation: (selectedFit.dist === 'weibull' || selectedFit.dist === 'weibull3p') ? interpretBeta(selectedFit.params.beta) : null,
    comparison: fits.map(f => ({
      dist: f.dist,
      params: f.params,
      aic_c: f.aic_c,
      bic: f.bic,
      ad: f.ad,
      adTest: computeADPValue(f.ad, nTotal, f.dist, isCompleteData),
      ll: f.ll,
      minus2ll: f.minus2ll,
      best: Boolean(f.best),
    })),
    modelTests: { weibull3pVs2p, mixtureVs2p, isCompleteData },
    deltaAICcSecond,
    fisherCI,
    profileLRCI,
    contourData,
    plotData,
    probPlot,
    kaplanMeier: computeKaplanMeier(obs),
    dataSummary: {
      nTotal,
      nExact,
      nRight,
      nLeft,
      nInterval,
      nFailures: nFailuresEffective,
      nCensored: nRight,
      hasZeroVarianceFailures: isDegenerateTies,
      normalizedObs: obs,
    },
    confidence,
    ciMethod,
    ciSided,
    estimationMethod,
    estimationLabel,
    estimationNote,
    estimationFallback,
    rryR2,
    ciBasis,
    mleParams: mleFit.params,
  };
}

function buildProbPlotForDist(distName, params, mr, cdfFn = null) {
  if (!mr || !params) return null;
  const pp = getProbPlotCoords(distName, mr.times, mr.fValues);
  if (pp.x.length < 2) return null;
  const minP = Math.min(...pp.x);
  const maxP = Math.max(...pp.x);
  const isLinearX = distName === 'normal' || distName === 'exponential';
  const pad = isLinearX ? Math.max((maxP - minP) * 0.1, Math.abs(maxP) * 0.05, 1e-6) : 0.3;
  const rawXMin = minP - pad;
  const xMin = distName === 'exponential' ? Math.max(0, rawXMin) : rawXMin;
  const xMax = maxP + pad;
  let xLine = Array.from({ length: 50 }, (_, i) => xMin + ((xMax - xMin) * i) / 49);
  let yLine;
  let xLabel;
  let yLabel;
  if (distName === 'weibull') {
    const { alpha, beta } = params;
    yLine = xLine.map(x => beta * (x - Math.log(alpha)));
    xLabel = 'ln(t)'; yLabel = 'ln(-ln(1-F))';
  } else if (distName === 'weibull3p' && typeof cdfFn === 'function') {
    const { gamma, alpha } = params;
    const tMaxPlot = Math.exp(xMax);
    const xMin3P = Math.max(xMin, Math.log(gamma + Math.max(alpha * 1e-4, (tMaxPlot - gamma) * 1e-3)));
    const validX = [];
    const validY = [];
    for (let i = 0; i < 60; i++) {
      const xv = xMin3P + ((xMax - xMin3P) * i) / 59;
      const f = cdfFn(Math.exp(xv));
      if (f >= 1e-4 && f <= 1 - 1e-6) {
        validX.push(xv);
        validY.push(Math.log(-Math.log1p(-f)));
      }
    }
    xLine = validX.length >= 2 ? validX : xLine;
    yLine = validY.length >= 2 ? validY : xLine.map(x => {
      const f = Math.max(1e-4, Math.min(1 - 1e-6, cdfFn(Math.exp(x))));
      return Math.log(-Math.log1p(-f));
    });
    xLabel = 'ln(t)'; yLabel = 'ln(-ln(1-F))';
  } else if (distName === 'lognormal') {
    const { mu, sigma } = params;
    yLine = xLine.map(x => (x - mu) / sigma);
    xLabel = 'ln(t)'; yLabel = 'Φ⁻¹(F)';
  } else if (distName === 'normal') {
    const { mu, sigma } = params;
    yLine = xLine.map(x => (x - mu) / sigma);
    xLabel = '시간 (t)'; yLabel = 'Φ⁻¹(F)';
  } else if (distName === 'exponential') {
    const { lambda } = params;
    yLine = xLine.map(x => lambda * x);
    xLabel = '시간 (t)'; yLabel = '-ln(1-F)';
  } else if (typeof cdfFn === 'function') {
    yLine = xLine.map(x => {
      const t = Math.exp(x);
      const f = Math.max(1e-12, Math.min(1 - 1e-12, cdfFn(t)));
      return Math.log(-Math.log1p(-f));
    });
    xLabel = 'ln(t)'; yLabel = 'ln(-ln(1-F))';
  } else {
    return null;
  }
  return {
    xPts: pp.x,
    yPts: pp.y,
    rawTimes: mr.times,
    rawF: mr.fValues,
    xLine,
    yLine,
    xLabel,
    yLabel,
  };
}

/**
 * 4-in-1 분포 확률지 비교 데이터 생성 (Weibull / Lognormal / Normal / Exponential)
 * - 이미 적합된 comparison 모수를 재사용해 추가 MLE 연산 없이 즉시 반환
 */
export function buildFourInOneProbPlots(result) {
  const obs = result?.dataSummary?.normalizedObs;
  const cmp = result?.comparison;
  if (!Array.isArray(obs) || obs.length === 0 || !Array.isArray(cmp)) return [];
  const mr = computeMedianRanks(obs);
  const targets = ['weibull', 'lognormal', 'normal', 'exponential'];
  const items = [];
  for (const dist of targets) {
    const entry = cmp.find(c => c.dist === dist);
    if (!entry || !entry.params) continue;
    const useParams = (dist === result.distribution && result.estimationMethod && result.estimationMethod !== 'mle' && !result.estimationFallback && result.params)
      ? result.params
      : entry.params;
    const pp = buildProbPlotForDist(dist, useParams, mr);
    if (!pp) continue;
    items.push({
      dist,
      aicc: entry.aic_c,
      ad: entry.ad,
      best: Boolean(entry.best),
      selected: dist === result.distribution,
      probPlot: pp,
    });
  }
  return items;
}

function buildPlotDataForFit(selectedFit, obs, fisherCI, confidence, xGridBounds = null, ciSided = 'two', ciRefFit = null) {
  const ciConf = getEffectiveConf(confidence, ciSided);
  const refFit = ciRefFit || selectedFit;
  let minX;
  let maxX;
  if (Array.isArray(xGridBounds) && xGridBounds.length === 2 && Number.isFinite(xGridBounds[0]) && Number.isFinite(xGridBounds[1]) && xGridBounds[0] > 0 && xGridBounds[1] > xGridBounds[0]) {
    minX = xGridBounds[0];
    maxX = xGridBounds[1];
  } else {
    const rep = extractRepresentativeTimes(obs);
    const allTimes = [...rep.failures.map(f => f.t), ...rep.censored.map(c => c.t)].filter(t => t > 0);
    const rawMin = Math.max(allTimes.length > 0 ? Math.min(...allTimes) : 1, 1e-6);
    const rawMax = Math.max(allTimes.length > 0 ? Math.max(...allTimes) : rawMin * 10, rawMin * 10);
    minX = rawMin * 0.1;
    maxX = rawMax * 3;
  }
  const logMin = Math.log(minX);
  const logMax = Math.log(maxX);
  const nPts = CONSTANTS.PLOT_POINTS;
  const xVals = Array.from({ length: nPts }, (_, i) =>
    Math.exp(logMin + ((logMax - logMin) * i) / (nPts - 1))
  );

  const cdfVals = xVals.map(t => selectedFit.cdfFn(t));
  const sfVals = xVals.map(t => selectedFit.sfFn(t));
  const pdfVals = xVals.map(t => selectedFit.pdfFn(t));
  const hfVals = xVals.map(t => selectedFit.hfFn(t));

  let cdfCI = { lower: xVals.map(() => null), upper: xVals.map(() => null) };
  let hfCI = { lower: xVals.map(() => null), upper: xVals.map(() => null) };
  if (fisherCI?.covMatrix) {
    if (refFit.dist === 'weibull3p') {
      const g = refFit.params.gamma;
      const p2 = { alpha: refFit.params.alpha, beta: refFit.params.beta };
      const shiftedX = xVals.map(t => t - g);
      cdfCI = computeDeltaCDFCI('weibull', p2, fisherCI.covMatrix, shiftedX, ciConf);
      hfCI = computeDeltaHazardCI('weibull', p2, fisherCI.covMatrix, shiftedX, ciConf);
    } else {
      cdfCI = computeDeltaCDFCI(refFit.dist, refFit.params, fisherCI.covMatrix, xVals, ciConf);
      hfCI = computeDeltaHazardCI(refFit.dist, refFit.params, fisherCI.covMatrix, xVals, ciConf);
    }
  }

  return {
    x: xVals,
    cdf: cdfVals,
    cdfLower: ciSided === 'one_lower' ? xVals.map(() => null) : cdfCI.lower,
    cdfUpper: cdfCI.upper,
    sf: sfVals,
    relLower: cdfCI.upper.map(v => (v === null ? null : 1 - v)),
    relUpper: ciSided === 'one_lower' ? xVals.map(() => null) : cdfCI.lower.map(v => (v === null ? null : 1 - v)),
    pdf: pdfVals,
    hf: hfVals,
    hfLower: ciSided === 'one_lower' ? xVals.map(() => null) : hfCI.lower,
    hfUpper: hfCI.upper,
  };
}

/**
 * 커스텀 계산 (Bx 수명 / F(t) / R(t)) — Wald & Profile LR, 양측/단측 LCB 일관 지원
 */
export function customCalculate(analysisResult, queries, options = {}) {
  const { distribution, params, dataSummary, fisherCI } = analysisResult;
  const confidence = clampConf(options.confidence ?? analysisResult.confidence ?? 0.95);
  const ciSided = options.ciSided ?? analysisResult.ciSided ?? 'two';
  const ciConf = getEffectiveConf(confidence, ciSided);
  const ciMethod = options.ciMethod ?? analysisResult.ciMethod ?? 'wald';
  const obs = dataSummary?.normalizedObs ?? null;
  const is3P = distribution === 'weibull3p';
  const ciParams = analysisResult.mleParams ?? params;
  const ciLL = analysisResult.mleLL ?? analysisResult.ll;
  const ciGamma = is3P ? ciParams.gamma : 0;
  const ciP2 = is3P ? { alpha: ciParams.alpha, beta: ciParams.beta } : ciParams;
  const ciCalcObs = (is3P && obs) ? Weibull3P.shiftObs(obs, ciGamma) : obs;
  const dEff = is3P ? 'weibull' : distribution;
  const minFailForCI = dEff === 'exponential' ? 1 : 2;
  const nFailEff = (dataSummary?.nExact ?? 0) + (dataSummary?.nLeft ?? 0) + (dataSummary?.nInterval ?? 0);
  const canComputeCI = nFailEff >= minFailForCI && distribution !== 'weibull_mixture';
  const cov = canComputeCI
    ? (fisherCI?.covMatrix ?? (ciCalcObs ? computeFisherCI(ciCalcObs, dEff, ciP2, ciConf)?.covMatrix ?? null : null))
    : null;
  const wrapped = makeWrapper(distribution, params, analysisResult.ll);
  if (!wrapped) throw new Error(`알 수 없는 분포: ${distribution}`);

  return queries.map(q => {
    if (q.type === 'B-life') {
      const frac = q.value / 100;
      const est = wrapped.qFn(frac);
      if (ciMethod === 'likelihood' && canComputeCI && ciCalcObs) {
        const lr = computeProfileLRBxCI(ciCalcObs, dEff, ciP2, ciLL, frac, ciConf, cov);
        if (lr) {
          return {
            type: q.type, input: q.value, result: est,
            lower: lr.lower !== null ? ciGamma + lr.lower : null,
            upper: ciSided === 'one_lower' ? null : (lr.upper !== null ? ciGamma + lr.upper : null),
            method: 'likelihood', ciSided,
          };
        }
      }
      const ci = cov ? computeDeltaBxCI(dEff, ciP2, cov, frac, ciConf) : null;
      return {
        type: q.type, input: q.value, result: est,
        lower: ci ? ciGamma + ci.lower : null,
        upper: ciSided === 'one_lower' ? null : (ci ? ciGamma + ci.upper : null),
        method: 'wald', ciSided,
      };
    }
    if (q.type === 'Probability') {
      const p = wrapped.cdfFn(q.value);
      const tEff = q.value - ciGamma;
      if (is3P && tEff <= 0) {
        return { type: q.type, input: q.value, result: 0, lower: 0, upper: 0, method: ciMethod, ciSided };
      }
      if (ciMethod === 'likelihood' && canComputeCI && ciCalcObs) {
        const lr = computeProfileLRCDFCI(ciCalcObs, dEff, ciP2, ciLL, tEff, ciConf, cov);
        if (lr) {
          return {
            type: q.type, input: q.value, result: p,
            lower: ciSided === 'one_lower' ? 0 : lr.lower,
            upper: lr.upper,
            method: 'likelihood', ciSided,
          };
        }
      }
      const ci = cov ? computeDeltaCDFCI(dEff, ciP2, cov, [tEff], ciConf) : null;
      return {
        type: q.type, input: q.value, result: p,
        lower: ciSided === 'one_lower' ? 0 : (ci?.lower[0] ?? null),
        upper: ci?.upper[0] ?? null,
        method: 'wald', ciSided,
      };
    }
    if (q.type === 'Reliability') {
      const r = wrapped.sfFn(q.value);
      const tEff = q.value - ciGamma;
      if (is3P && tEff <= 0) {
        return { type: q.type, input: q.value, result: 1, lower: 1, upper: 1, method: ciMethod, ciSided };
      }
      if (ciMethod === 'likelihood' && canComputeCI && ciCalcObs) {
        const lr = computeProfileLRCDFCI(ciCalcObs, dEff, ciP2, ciLL, tEff, ciConf, cov);
        if (lr) {
          return {
            type: q.type, input: q.value, result: r,
            lower: lr.relLower,
            upper: ciSided === 'one_lower' ? 1 : lr.relUpper,
            method: 'likelihood', ciSided,
          };
        }
      }
      const ci = cov ? computeDeltaCDFCI(dEff, ciP2, cov, [tEff], ciConf) : null;
      return {
        type: q.type,
        input: q.value,
        result: r,
        lower: ci ? 1 - ci.upper[0] : null,
        upper: ciSided === 'one_lower' ? 1 : (ci ? 1 - ci.lower[0] : null),
        method: 'wald',
        ciSided,
      };
    }
    throw new Error(`알 수 없는 질의 유형: ${q.type}`);
  });
}

// 다각형 교차 및 포함 판정 (Contour Plot 겹침 검정용)
function pointInPoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = ((yi > pt.y) !== (yj > pt.y)) &&
      (pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-30) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function segmentsIntersect(a, b, c, d) {
  const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function polygonsOverlap(polyA, polyB) {
  if (!polyA?.length || !polyB?.length) return null;
  if (polyA.some(p => pointInPoly(p, polyB)) || polyB.some(p => pointInPoly(p, polyA))) {
    return true;
  }
  for (let i = 0; i < polyA.length - 1; i++) {
    for (let j = 0; j < polyB.length - 1; j++) {
      if (segmentsIntersect(polyA[i], polyA[i + 1], polyB[j], polyB[j + 1])) return true;
    }
  }
  return false;
}

/**
 * 다중 그룹(A/B) 수명 비교 분석, 우도비 검정(LRT), B10 개선 배수 CI 및 2모수 Contour 겹침 유의차 검정
 */
export function compareGroups(groupRowsMap, options = {}) {
  const entries = Object.entries(groupRowsMap).filter(([, rows]) => Array.isArray(rows) && rows.length > 0);
  if (entries.length < 2) {
    throw new Error('그룹 비교 분석을 위해 최소 2개 이상의 그룹 데이터가 필요합니다.');
  }

  const distChoice = options.distribution && options.distribution !== 'auto'
    ? options.distribution
    : 'weibull';
  const perGroupDistributions = options.perGroupDistributions || null;
  const confidence = clampConf(options.confidence ?? 0.95);
  const ciMethod = options.ciMethod ?? 'wald';
  const ciSided = options.ciSided === 'one_lower' ? 'one_lower' : 'two';

  const groups = entries.map(([name, rows]) => {
    const gDist = perGroupDistributions?.[name] || distChoice;
    const res = analyze(rows, {
      distribution: gDist,
      confidence,
      ciMethod,
      ciSided,
      includeMixture: false,
      includeWeibull3P: false,
      computeProfileLR: true,
      generatePlots: true,
    });
    return { name, result: res, rows };
  });

  // 공통 시간 격자(xGridBounds)로 전 그룹 plotData 재생성 — 짧은 그룹 곡선 중간 끊김 방지
  const allPosTimes = [];
  for (const g of groups) {
    const obsList = g.result.dataSummary?.normalizedObs || [];
    for (const o of obsList) {
      if (Number.isFinite(o.start) && o.start > 0) allPosTimes.push(o.start);
      if (Number.isFinite(o.end) && o.end > 0) allPosTimes.push(o.end);
    }
    const b1 = g.result.bxLife?.B1?.estimate;
    const mttf = g.result.mttf;
    if (Number.isFinite(b1) && b1 > 0) allPosTimes.push(b1);
    if (Number.isFinite(mttf) && mttf > 0) allPosTimes.push(mttf);
  }
  if (allPosTimes.length >= 2) {
    const minT = Math.min(...allPosTimes);
    const maxT = Math.max(...allPosTimes);
    const commonMin = Math.max(1e-6, minT * 0.15);
    const commonMax = Math.max(maxT * 2.5, commonMin * 10);
    for (const g of groups) {
      const wrapped = makeWrapper(g.result.distribution, g.result.params, g.result.ll);
      const obsList = g.result.dataSummary?.normalizedObs || [];
      if (wrapped && obsList.length > 0) {
        g.result.plotData = buildPlotDataForFit(wrapped, obsList, g.result.fisherCI, confidence, [commonMin, commonMax], ciSided);
      }
    }
  }

  const uniqueDists = Array.from(new Set(groups.map(g => g.result.distribution)));
  const sameDistribution = uniqueDists.length === 1;
  const groupDistributions = Object.fromEntries(groups.map(g => [g.name, g.result.distribution]));

  const zCrit = normalPPF((1 + confidence) / 2);

  // 2개 그룹 Contour 겹침 판정 + LRT + B10 개선 배수 CI
  let contourOverlap = null;
  let lrt = null;
  let b10RatioCI = null;
  let ratioSignificant = null;
  const pairwise = [];
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const gA = groups[i];
      const gB = groups[j];
      const cA = sameDistribution ? gA.result.contourData?.contourPoints : null;
      const cB = sameDistribution ? gB.result.contourData?.contourPoints : null;
      const ov = (cA && cB) ? polygonsOverlap(cA, cB) : null;
      const b10ObjA = gA.result.bxLife?.B10 ?? null;
      const b10ObjB = gB.result.bxLife?.B10 ?? null;
      const b10A = b10ObjA?.estimate ?? null;
      const b10B = b10ObjB?.estimate ?? null;
      const ratio = (b10A && b10B && b10A > 0) ? b10B / b10A : null;

      // B10 개선 배수 신뢰구간 (로그 정규 근사, 양측/단측 모두 지원)
      let pairRatioCI = null;
      let pairRatioSig = null;
      const zEff = normalPPF((1 + getEffectiveConf(confidence, ciSided)) / 2);
      const calcSeLog = (obj, est) => {
        if (!obj || !Number.isFinite(est) || est <= 0 || zEff <= 0) return null;
        if (obj.lower > 0 && obj.upper > 0) {
          return (Math.log(obj.upper) - Math.log(obj.lower)) / (2 * zEff);
        }
        if (ciSided === 'one_lower' && obj.lower > 0 && est > obj.lower) {
          return (Math.log(est) - Math.log(obj.lower)) / zEff;
        }
        return null;
      };
      if (ratio !== null && ratio > 0 && zCrit > 0) {
        const seLogA = calcSeLog(b10ObjA, b10A);
        const seLogB = calcSeLog(b10ObjB, b10B);
        if (seLogA !== null && seLogB !== null) {
          const seDiff = Math.hypot(seLogA, seLogB);
          const logR = Math.log(ratio);
          pairRatioCI = [Math.exp(logR - zCrit * seDiff), Math.exp(logR + zCrit * seDiff)];
          pairRatioSig = pairRatioCI[0] > 1 || pairRatioCI[1] < 1;
        }
      }

      // 우도비 검정 (LRT): H0 = 동일 모수(Pooled) vs H1 = 개별 모수(Separate) — 동일 분포일 때만 유효
      // Ref: Meeker & Escobar (1998), Ch. 8 & Ch. 16
      let pairLRT = null;
      if (sameDistribution) {
        try {
          const sharedDist = uniqueDists[0];
          const pooledRows = [...gA.rows, ...gB.rows];
          const pooledRes = analyze(pooledRows, {
            distribution: sharedDist,
            confidence,
            ciMethod,
            includeMixture: false,
            computeProfileLR: false,
            generatePlots: false,
          });
          const llPooled = pooledRes.ll;
          const llSeparate = gA.result.ll + gB.result.ll;
          if (Number.isFinite(llPooled) && Number.isFinite(llSeparate)) {
            const stat = Math.max(0, 2 * (llSeparate - llPooled));
            const df = sharedDist === 'exponential' ? 1 : 2;
            const pValue = Math.max(0, Math.min(1, 1 - chi2CDF(stat, df)));
            pairLRT = {
              stat,
              df,
              pValue,
              significant: pValue < (1 - confidence),
              llPooled,
              llSeparate,
            };
          }
        } catch {
          pairLRT = null;
        }
      }

      // 확률적 우위 P(T_B > T_A) = ∫_0^∞ f_A(t) · R_B(t) dt (로그-시간 Simpson 400구간 적분)
      let probBGreaterA = null;
      try {
        const wA = makeWrapper(gA.result.distribution, gA.result.params, gA.result.ll);
        const wB = makeWrapper(gB.result.distribution, gB.result.params, gB.result.ll);
        if (wA && wB) {
          const refs = [gA.result.bxLife?.B1?.estimate, gA.result.bxLife?.B50?.estimate, gB.result.bxLife?.B1?.estimate, gB.result.bxLife?.B50?.estimate, gA.result.mttf, gB.result.mttf]
            .filter(v => Number.isFinite(v) && v > 0);
          const tLo = Math.max(1e-9, (refs.length ? Math.min(...refs) : 1) * 1e-4);
          const tHi = Math.max(tLo * 100, (refs.length ? Math.max(...refs) : 100) * 12);
          const uLo = Math.log(tLo);
          const uHi = Math.log(tHi);
          const nSeg = 400;
          const h = (uHi - uLo) / nSeg;
          const integrand = (u) => {
            const t = Math.exp(u);
            const fA = wA.pdfFn(t);
            const rB = wB.sfFn(t);
            return Number.isFinite(fA) && Number.isFinite(rB) ? fA * rB * t : 0;
          };
          let sum = integrand(uLo) + integrand(uHi);
          for (let s = 1; s < nSeg; s++) {
            sum += (s % 2 === 1 ? 4 : 2) * integrand(uLo + s * h);
          }
          probBGreaterA = Math.max(0, Math.min(1, (h / 3) * sum));
        }
      } catch {
        probBGreaterA = null;
      }

      pairwise.push({
        groupA: gA.name,
        groupB: gB.name,
        contourOverlap: ov,
        b10A,
        b10B,
        b10Ratio: ratio,
        b10RatioCI: pairRatioCI,
        ratioSignificant: pairRatioSig,
        probBGreaterA,
        lrt: pairLRT,
      });
    }
  }
  // Holm-Bonferroni 다중비교 보정 p-value
  const lrtPairs = pairwise.filter(pw => pw.lrt && Number.isFinite(pw.lrt.pValue));
  if (lrtPairs.length > 0) {
    const sorted = [...lrtPairs].sort((a, b) => a.lrt.pValue - b.lrt.pValue);
    let runningMax = 0;
    for (let idx = 0; idx < sorted.length; idx++) {
      const adj = Math.min(1, sorted[idx].lrt.pValue * (sorted.length - idx));
      runningMax = Math.max(runningMax, adj);
      sorted[idx].lrt.pAdjusted = runningMax;
      sorted[idx].lrt.significantAdjusted = runningMax < (1 - confidence);
    }
  }

  // K그룹 전체 동질성 Omnibus LRT (H0: 모든 그룹 동일 모수 vs H1: 각 그룹 개별 모수)
  let overallLrt = null;
  let parallelismLRT = { available: false, reason: '동일 분포(Weibull/Lognormal) 선택 시 검정 가능' };
  if (sameDistribution && groups.length >= 2) {
    try {
      const sharedDist = uniqueDists[0];
      const allRows = groups.flatMap(g => g.rows);
      const pooledAll = analyze(allRows, {
        distribution: sharedDist,
        confidence,
        ciMethod,
        includeMixture: false,
        computeProfileLR: false,
        generatePlots: false,
      });
      const llPooledAll = pooledAll.ll;
      const llSepAll = groups.reduce((s, g) => s + g.result.ll, 0);
      if (Number.isFinite(llPooledAll) && Number.isFinite(llSepAll)) {
        const stat = Math.max(0, 2 * (llSepAll - llPooledAll));
        const pPerGroup = sharedDist === 'exponential' ? 1 : 2;
        const df = (groups.length - 1) * pPerGroup;
        const pValue = Math.max(0, Math.min(1, 1 - chi2CDF(stat, df)));
        overallLrt = { stat, df, pValue, significant: pValue < (1 - confidence), llPooled: llPooledAll, llSeparate: llSepAll };
      }

      // 형상모수 평행성 LRT (H0: β_1=...=β_K 또는 σ_1=...=σ_K) & 공통 형상 하 위치 동일성 LRT
      if (sharedDist === 'weibull' || sharedDist === 'lognormal') {
        const normGroups = groups.map(g => g.result.dataSummary?.normalizedObs || []);
        const initShape = sharedDist === 'weibull'
          ? (pooledAll.params.beta || 1.5)
          : (pooledAll.params.sigma || 0.5);
        const initLocs = groups.map(g => sharedDist === 'weibull'
          ? Math.log(Math.max(1e-12, g.result.params.alpha))
          : g.result.params.mu);
        const obj = (th) => {
          const lnSh = th[0];
          if (lnSh < -6 || lnSh > 6) return 1e30;
          const sh = Math.exp(lnSh);
          let nll = 0;
          for (let gi = 0; gi < normGroups.length; gi++) {
            const loc = th[1 + gi];
            if (!Number.isFinite(loc) || Math.abs(loc) > 40) return 1e30;
            const llG = sharedDist === 'weibull'
              ? Weibull.logLikelihood(normGroups[gi], Math.exp(loc), sh)
              : Lognormal.logLikelihood(normGroups[gi], loc, sh);
            if (!Number.isFinite(llG)) return 1e30;
            nll -= llG;
          }
          return nll;
        };
        const parOpt = multiStartMinimize(obj, [[Math.log(Math.max(0.05, initShape)), ...initLocs]], {
          maxIter: 250,
          nmMaxIter: Math.min(5000, 1600 + 600 * groups.length),
        });
        if (parOpt && Number.isFinite(parOpt.fval) && parOpt.fval < 1e20) {
          const llCommon = -parOpt.fval;
          const commonShape = Math.exp(parOpt.x[0]);
          const dfPar = groups.length - 1;
          const statPar = Math.max(0, 2 * (llSepAll - llCommon));
          const pPar = Math.max(0, Math.min(1, 1 - chi2CDF(statPar, dfPar)));
          const statScale = Math.max(0, 2 * (llCommon - llPooledAll));
          const pScale = Math.max(0, Math.min(1, 1 - chi2CDF(statScale, dfPar)));
          parallelismLRT = {
            available: true,
            shapeSymbol: sharedDist === 'weibull' ? 'β' : 'σ',
            commonShape,
            stat: statPar,
            df: dfPar,
            pValue: pPar,
            parallel: pPar >= 0.05,
            scaleLRT: { stat: statScale, df: dfPar, pValue: pScale, different: pScale < (1 - confidence) },
          };
        }
      }
    } catch {
      overallLrt = null;
    }
  }
  const significantPairCount = pairwise.filter(pw =>
    (pw.lrt ? (pw.lrt.significantAdjusted ?? pw.lrt.significant) : false) ||
    pw.contourOverlap === false ||
    (pw.lrt === null && pw.ratioSignificant === true)
  ).length;

  if (pairwise.length > 0) {
    contourOverlap = pairwise[0].contourOverlap;
    lrt = pairwise[0].lrt;
    b10RatioCI = pairwise[0].b10RatioCI;
    ratioSignificant = pairwise[0].ratioSignificant;
  }

  const nonParametric = computeNonParametricGroupTests(
    groups.map(g => ({ name: g.name, obs: g.result.dataSummary?.normalizedObs || [] })),
    1 - confidence
  );
  if (nonParametric.available && nonParametric.pairwise) {
    for (const np of nonParametric.pairwise) {
      const target = pairwise.find(pw => pw.groupA === np.groupA && pw.groupB === np.groupB);
      if (target) {
        target.logRank = np.logRank;
        target.wilcoxon = np.wilcoxon;
      }
    }
  }

  return {
    distribution: sameDistribution ? uniqueDists[0] : 'mixed',
    sameDistribution,
    groupDistributions,
    overallLrt,
    parallelismLRT,
    nonParametric,
    significantPairCount,
    confidence,
    ciMethod,
    ciSided,
    groups: groups.map(({ name, result }) => ({ name, result })),
    pairwise,
    contourOverlap,
    lrt,
    b10RatioCI,
    ratioSignificant,
  };
}

/**
 * 단일 표본 소표본 영향점 진단 (Leave-One-Out ΔB10)
 * - 고장 수 4~30건, Weibull/Lognormal일 때 개별 고장 행 제거 시 B10이 ±25% 이상 변동하는 민감 데이터 탐색
 */
export function computeInfluenceB10(rows, baseResult, options = {}) {
  const b10Base = baseResult?.bxLife?.B10?.estimate;
  const dist = baseResult?.distribution;
  const nFail = baseResult?.dataSummary?.nFailures ?? 0;
  if (!Number.isFinite(b10Base) || b10Base <= 0 || !['weibull', 'lognormal'].includes(dist)) {
    return { checked: false, items: [], hasSensitive: false };
  }
  if (!Array.isArray(rows) || nFail < 4 || nFail > 30 || rows.length > 40) {
    return { checked: false, items: [], hasSensitive: false };
  }
  const items = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || (row.type !== 'exact' && row.event !== 'F')) continue;
    if ((Number(row.count) || 1) !== 1) continue;
    const sub = rows.filter((_, idx) => idx !== i);
    try {
      const fit = analyze(sub, {
        distribution: dist,
        estimationMethod: options.estimationMethod || baseResult.estimationMethod || 'mle',
        includeMixture: false,
        includeWeibull3P: false,
        computeProfileLR: false,
        generatePlots: false,
      });
      const b10Sub = fit?.bxLife?.B10?.estimate;
      if (!Number.isFinite(b10Sub) || b10Sub <= 0) continue;
      const deltaPct = ((b10Sub - b10Base) / b10Base) * 100;
      if (Math.abs(deltaPct) >= 25) {
        items.push({
          rowNo: row.gridRowNo ?? (i + 1),
          time: row.time ?? row.start,
          b10Without: b10Sub,
          deltaPct,
        });
      }
    } catch {
      // 제외 후 수렴 실패 시 무시
    }
  }
  items.sort((a, b) => Math.abs(b.deltaPct) - Math.abs(a.deltaPct));
  const top = items.slice(0, 3);
  return { checked: true, items: top, hasSensitive: top.length > 0 };
}

/**
 * 경쟁 위험(Competing Risks) — 독립 고장모드별 생존 확률 평가 & 시스템 Bx / What-if
 * Ref: Meeker & Escobar (1998), Ch. 15 (Failure-Time Models with Multiple Failure Modes)
 * Ref: ReliaSoft Weibull++ Competing Failure Modes Analysis
 */
function evalDistSF(fit, t) {
  if (!fit || t <= 0) return 1;
  const p = fit.params;
  switch (fit.distribution) {
    case 'weibull':     return Weibull.sf(t, p.alpha, p.beta);
    case 'weibull3p':   return Weibull3P.sf(t, p.alpha, p.beta, p.gamma);
    case 'lognormal':   return Lognormal.sf(t, p.mu, p.sigma);
    case 'normal':      return Normal.sf(t, p.mu, p.sigma);
    case 'exponential': return Exponential.sf(t, p.lambda);
    default:            return 1;
  }
}

function evalDistHF(fit, t) {
  if (!fit || t <= 0) return 0;
  const p = fit.params;
  switch (fit.distribution) {
    case 'weibull':     return Weibull.hf(t, p.alpha, p.beta);
    case 'weibull3p':   return Weibull3P.hf(t, p.alpha, p.beta, p.gamma);
    case 'lognormal':   return Lognormal.hf(t, p.mu, p.sigma);
    case 'normal':      return Normal.hf(t, p.mu, p.sigma);
    case 'exponential': return Exponential.hf(t, p.lambda);
    default:            return 0;
  }
}

/**
 * 경쟁 위험 활성 고장모드들의 시점 t 시스템 지표 평가
 * R_sys(t) = ∏ R_k(t), F_sys(t) = 1 - R_sys(t), h_sys(t) = ∑ h_k(t), f_sys(t) = h_sys(t)·R_sys(t)
 */
export function evaluateCompetingSystemAt(modeItems, activeModeNames, t) {
  const activeSet = new Set(activeModeNames || []);
  const activeFits = (modeItems || []).filter(m => m.estimable && m.result && activeSet.has(m.mode));
  if (activeFits.length === 0 || !Number.isFinite(t) || t <= 0) {
    return { t, rSys: 1, fSys: 0, hSys: 0, fPdfSys: 0 };
  }
  let rSys = 1;
  let hSys = 0;
  for (const m of activeFits) {
    const rk = Math.max(0, Math.min(1, evalDistSF(m.result, t)));
    const hk = Math.max(0, evalDistHF(m.result, t));
    rSys *= rk;
    if (Number.isFinite(hk)) hSys += hk;
  }
  const fSys = Math.max(0, Math.min(1, 1 - rSys));
  return { t, rSys, fSys, hSys, fPdfSys: hSys * rSys };
}

/**
 * 경쟁 위험 시스템의 Bx 분위수 수명 산출 (0 < bxPercent < 100)
 */
export function solveCompetingSystemBx(modeItems, activeModeNames, bxPercent) {
  if (!Number.isFinite(bxPercent) || bxPercent <= 0 || bxPercent >= 100) return null;
  const activeSet = new Set(activeModeNames || []);
  const activeFits = (modeItems || []).filter(m => m.estimable && m.result && activeSet.has(m.mode));
  if (activeFits.length === 0) return null;
  const refTimes = activeFits
    .map(m => m.result.bxLife?.B50?.estimate ?? m.result.mttf)
    .filter(v => Number.isFinite(v) && v > 0);
  const tRef = refTimes.length > 0 ? Math.min(...refTimes) : 100;
  return solveSystemBx(activeFits, bxPercent / 100, tRef);
}

/**
 * 경쟁 위험 시스템 조건부 생존확률 R_sys(t0+Δt | t0) 및 Simpson 적분 기반 기대 잔여수명 MRL(t0)
 */
export function computeCompetingConditional(modeItems, activeModeNames, t0, deltaT) {
  if (!Number.isFinite(t0) || t0 < 0) throw new Error('현재 사용 시간(t₀)은 0 이상이어야 합니다.');
  if (!Number.isFinite(deltaT) || deltaT <= 0) throw new Error('추가 운용 시간(Δt)은 0보다 커야 합니다.');
  const activeSet = new Set(activeModeNames || []);
  const activeFits = (modeItems || []).filter(m => m.estimable && m.result && activeSet.has(m.mode));
  if (activeFits.length === 0) throw new Error('활성 고장모드가 없습니다.');

  const r0 = t0 === 0 ? 1 : evaluateCompetingSystemAt(modeItems, activeModeNames, t0).rSys;
  if (r0 <= 1e-15) return { rCond: 0, fCond: 1, mrl: 0, rLower: null, rUpper: null };
  const r1 = evaluateCompetingSystemAt(modeItems, activeModeNames, t0 + deltaT).rSys;
  const rCond = Math.max(0, Math.min(1, r1 / r0));

  const refB50 = solveCompetingSystemBx(modeItems, activeModeNames, 50) || (t0 + deltaT);
  let tHi = Math.max(t0 + deltaT * 2, refB50 * 4);
  for (let i = 0; i < 40; i++) {
    if (evaluateCompetingSystemAt(modeItems, activeModeNames, tHi).rSys < 1e-6 * r0) break;
    tHi *= 1.8;
  }
  // 로그-시간 치환 u = t0 + exp(v) Simpson 400구간 적분 (전 모드 저형상 β < 1 꼬리 정밀도 확보)
  const vLo = Math.log(Math.max(1e-12, Math.min(deltaT, refB50 > 0 ? refB50 : deltaT) * 1e-6));
  const vHi = Math.log(Math.max(1e-6, tHi - t0));
  const nSeg = 400; // 짝수
  const hv = (vHi - vLo) / nSeg;
  const rAt = (dt) => evaluateCompetingSystemAt(modeItems, activeModeNames, t0 + dt).rSys;
  let logSum = Math.exp(vLo) * rAt(Math.exp(vLo)) + Math.exp(vHi) * rAt(Math.exp(vHi));
  for (let i = 1; i < nSeg; i++) {
    const v = vLo + i * hv;
    const ev = Math.exp(v);
    logSum += (i % 2 === 1 ? 4 : 2) * ev * rAt(ev);
  }
  const leadDt = Math.exp(vLo);
  const mrl = Math.max(0, (leadDt * 0.5 * (r0 + rAt(leadDt)) + (hv / 3) * logSum) / r0);
  return { rCond, fCond: 1 - rCond, mrl, rLower: null, rUpper: null };
}

function solveSystemBx(activeFits, p, tRef) {
  if (!activeFits.length) return null;
  const fn = t => {
    let rSys = 1;
    for (const m of activeFits) rSys *= Math.max(0, Math.min(1, evalDistSF(m.result, t)));
    return (1 - rSys) - p;
  };
  let lo = Math.max(1e-9, (tRef || 1) * 1e-6);
  while (fn(lo) > 0 && lo > 1e-12) lo *= 0.1;
  let hi = Math.max(tRef || 10, 1);
  let iter = 0;
  while (fn(hi) < 0 && iter < 80) {
    hi *= 2;
    iter++;
  }
  if (fn(lo) > 0 || fn(hi) < 0) return null;
  return brentq(fn, lo, hi, 1e-10, 200);
}

/**
 * 선택된 활성 고장모드 집합에 대한 시스템 R_sys(t) = ∏ R_k(t), F_sys(t) 및 Bx 산출
 */
export function evaluateCompetingSystem(modeItems, activeModeNames, tGrid = null) {
  const activeSet = new Set(activeModeNames || []);
  const activeFits = (modeItems || []).filter(m => m.estimable && m.result && activeSet.has(m.mode));
  if (activeFits.length === 0) {
    return {
      activeModes: [],
      b1: null, b5: null, b10: null, b50: null,
      curve: { t: [], fSys: [], rSys: [], modes: {} },
    };
  }

  const refTimes = activeFits
    .map(m => m.result.bxLife?.B50?.estimate ?? m.result.mttf)
    .filter(v => Number.isFinite(v) && v > 0);
  const tRef = refTimes.length > 0 ? Math.min(...refTimes) : 100;

  const b1 = solveSystemBx(activeFits, 0.01, tRef);
  const b5 = solveSystemBx(activeFits, 0.05, tRef);
  const b10 = solveSystemBx(activeFits, 0.10, tRef);
  const b50 = solveSystemBx(activeFits, 0.50, tRef);

  let grid = tGrid;
  if (!grid || grid.length === 0) {
    const maxCandidates = activeFits
      .map(m => {
        const b95 = solveSystemBx([m], 0.95, tRef);
        const xs = m.result.plotData?.x;
        const xMax = Array.isArray(xs) && xs.length > 0 ? xs[xs.length - 1] : null;
        return b95 ?? xMax ?? (m.result.bxLife?.B50?.estimate ? m.result.bxLife.B50.estimate * 2 : m.result.mttf);
      })
      .filter(v => Number.isFinite(v) && v > 0);
    const tMax = maxCandidates.length > 0 ? Math.max(...maxCandidates) * 1.05 : (b50 ? b50 * 2.5 : tRef * 3);
    const nPts = 120;
    const tMin = Math.max(tMax / 1000, (b1 && b1 > 0) ? b1 * 0.25 : tMax / 500);
    grid = [];
    for (let i = 0; i <= nPts; i++) {
      grid.push(tMin + ((tMax - tMin) * i) / nPts);
    }
  }

  const fSys = [];
  const rSys = [];
  const modesCurves = {};
  for (const m of activeFits) modesCurves[m.mode] = [];

  for (const t of grid) {
    let prodR = 1;
    for (const m of activeFits) {
      const rk = Math.max(0, Math.min(1, evalDistSF(m.result, t)));
      prodR *= rk;
      modesCurves[m.mode].push(1 - rk);
    }
    rSys.push(prodR);
    fSys.push(1 - prodR);
  }

  return {
    activeModes: activeFits.map(m => m.mode),
    b1, b5, b10, b50,
    curve: { t: grid, fSys, rSys, modes: modesCurves },
  };
}

/**
 * 경쟁 위험(Competing Risks) 다중 고장모드 분리 분석
 * @param {Array} rows [{ time, event: 'F'|'C', count?: number, mode?: string }]
 * @param {Object} options { distribution: 'weibull'|'lognormal'|'normal'|'exponential', confidence: 0.90 }
 */
export function analyzeCompetingRisks(rows, options = {}) {
  const distribution = options.distribution && options.distribution !== 'auto'
    ? options.distribution
    : 'weibull';
  const confidence = clampConf(options.confidence ?? 0.90);
  const ciMethod = options.ciMethod ?? 'wald';
  const ciSided = options.ciSided === 'one_lower' ? 'one_lower' : 'two';

  if (!Array.isArray(rows) || rows.length < 3) {
    throw new Error('경쟁 위험 분석을 위해 최소 3행 이상의 수명 데이터가 필요합니다.');
  }

  // 유효 행 정규화 및 고장모드 수집
  const normalized = [];
  const modeCounts = new Map();
  let totalFailures = 0;
  let totalCensored = 0;

  for (const r of rows) {
    const t = Number(r.end ?? r.time);
    if (!Number.isFinite(t) || t <= 0) continue;
    const count = Math.max(1, Math.round(Number(r.count) || 1));
    const evt = String(r.event ?? 'F').toUpperCase() === 'C' ? 'C' : 'F';
    if (evt === 'F') {
      const modeName = String(r.mode ?? '').trim() || '미지정';
      modeCounts.set(modeName, (modeCounts.get(modeName) || 0) + count);
      totalFailures += count;
      normalized.push({ ...r, time: Number(r.time), event: 'F', count, mode: modeName });
    } else {
      totalCensored += count;
      normalized.push({ ...r, time: t, event: 'C', count, mode: '' });
    }
  }

  const modeNames = Array.from(modeCounts.keys());
  if (modeNames.length < 2) {
    throw new Error('경쟁 위험 분석을 위해 2개 이상의 서로 다른 고장모드가 필요합니다.');
  }

  const modeItems = modeNames.map(modeName => {
    const nModeF = modeCounts.get(modeName) || 0;
    const modeRows = normalized.map(r => {
      if (r.event === 'F' && r.mode === modeName) {
        const out = { time: r.time, event: 'F', count: r.count };
        if (r.start !== undefined && r.end !== undefined) {
          out.start = r.start;
          out.end = r.end;
        }
        return out;
      }
      // 타 모드 고장 및 기존 우측 관측중단 -> 우측 관측중단 처리
      const tCens = Number(r.end ?? r.time);
      return { time: tCens, event: 'C', count: r.count };
    });

    if (nModeF < 2) {
      return {
        mode: modeName,
        nFailures: nModeF,
        nCensored: totalFailures + totalCensored - nModeF,
        sharePct: totalFailures > 0 ? (nModeF / totalFailures) * 100 : 0,
        estimable: false,
        reason: '고장 건수 2건 미만',
        result: null,
      };
    }

    try {
      const res = analyze(modeRows, {
        distribution,
        confidence,
        ciMethod,
        ciSided,
        includeMixture: false,
        includeWeibull3P: false,
        computeProfileLR: true,
        generatePlots: true,
      });
      return {
        mode: modeName,
        nFailures: nModeF,
        nCensored: totalFailures + totalCensored - nModeF,
        sharePct: totalFailures > 0 ? (nModeF / totalFailures) * 100 : 0,
        estimable: true,
        reason: null,
        result: res,
      };
    } catch (e) {
      return {
        mode: modeName,
        nFailures: nModeF,
        nCensored: totalFailures + totalCensored - nModeF,
        sharePct: totalFailures > 0 ? (nModeF / totalFailures) * 100 : 0,
        estimable: false,
        reason: e.message || '분포 적합 실패',
        result: null,
      };
    }
  });

  const activeDefault = modeItems.filter(m => m.estimable).map(m => m.mode);
  if (activeDefault.length === 0) {
    throw new Error('적합 가능한 고장모드가 없습니다 (각 모드당 최소 2건 이상의 고장 필요).');
  }

  const systemAll = evaluateCompetingSystem(modeItems, activeDefault);

  // 각 모드 단일 제거 시 What-if B10 개선 효과
  const whatIfByMode = modeItems.map(m => {
    if (!m.estimable) {
      return { mode: m.mode, b10Without: null, gain: null, ratio: null, dominant: false };
    }
    const others = activeDefault.filter(name => name !== m.mode);
    if (others.length === 0) {
      return { mode: m.mode, b10Without: null, gain: null, ratio: null, dominant: false };
    }
    const sysMinus = evaluateCompetingSystem(modeItems, others);
    const b10Base = systemAll.b10;
    const b10Without = sysMinus.b10;
    const ratio = (b10Base && b10Without && b10Base > 0) ? b10Without / b10Base : null;
    const gain = (b10Base !== null && b10Without !== null) ? b10Without - b10Base : null;
    return { mode: m.mode, b10Without, gain, ratio, dominant: false };
  });

  let bestIdx = -1;
  let bestRatio = -1;
  whatIfByMode.forEach((w, idx) => {
    if (w.ratio !== null && w.ratio > bestRatio) {
      bestRatio = w.ratio;
      bestIdx = idx;
    }
  });
  if (bestIdx >= 0) whatIfByMode[bestIdx].dominant = true;

  return {
    distribution,
    confidence,
    ciMethod,
    ciSided,
    modes: modeItems,
    activeDefault,
    systemAll,
    whatIfByMode,
    summary: {
      totalSamples: totalFailures + totalCensored,
      totalFailures,
      totalCensored,
      nModes: modeItems.length,
      nEstimableModes: activeDefault.length,
    },
  };
}

/**
 * 무고장(0-Failure) Weibayes 신뢰하한 분석
 * Ref: Abernethy (2006), The New Weibull Handbook & ReliaSoft Weibull++ Weibayes
 * η_LCB = (Σ n_i * t_i^β / (-ln(1 - C)))^(1/β)
 */
export function analyzeWeibayes(dataRows, options = {}) {
  const beta = Number(options.beta ?? 2.0);
  const confidence = clampConf(options.confidence ?? 0.95);
  if (!Number.isFinite(beta) || beta <= 0) {
    throw new Error('Weibayes 가정 형상모수 β는 0보다 커야 합니다.');
  }
  const norm = normalizeObservations(dataRows);
  const { obs, nRight, nFailuresEffective } = norm;
  if (nFailuresEffective > 0) {
    throw new Error('Weibayes(무고장) 모드는 고장이 0건인 우측 관측중단 데이터 전용입니다.');
  }
  if (nRight < 1) {
    throw new Error('우측 관측중단 시료 데이터가 최소 1건 이상 필요합니다.');
  }
  let sBeta = 0;
  let totalTime = 0;
  let maxT = 0;
  for (const o of obs) {
    if (o.type === 'right' && o.start > 0) {
      sBeta += o.count * Math.pow(o.start, beta);
      totalTime += o.count * o.start;
      if (o.start > maxT) maxT = o.start;
    }
  }
  if (!Number.isFinite(sBeta) || sBeta <= 0) {
    throw new Error('유효한 관측중단 시간이 없습니다.');
  }
  const denom = -Math.log1p(-confidence);
  const etaLCB = Math.pow(sBeta / denom, 1 / beta);
  const bxAt = (pct) => etaLCB * Math.pow(-Math.log1p(-pct / 100), 1 / beta);
  const mttfLCB = etaLCB * Math.exp(logGamma(1 + 1 / beta));

  const minX = Math.max(maxT * 0.05, 1e-6);
  const maxX = Math.max(etaLCB * 2.5, maxT * 3, minX * 10);
  const logMin = Math.log(minX);
  const logMax = Math.log(maxX);
  const nPts = CONSTANTS.PLOT_POINTS;
  const xVals = Array.from({ length: nPts }, (_, i) =>
    Math.exp(logMin + ((logMax - logMin) * i) / (nPts - 1))
  );
  const rVals = xVals.map(t => Weibull.sf(t, etaLCB, beta));
  const fVals = xVals.map(t => Weibull.cdf(t, etaLCB, beta));

  return {
    mode: 'weibayes',
    beta,
    confidence,
    nCensored: nRight,
    totalTime,
    sBeta,
    etaLCB,
    mttfLCB,
    bxLCB: {
      B1: bxAt(1),
      B5: bxAt(5),
      B10: bxAt(10),
      B50: bxAt(50),
    },
    plotData: { x: xVals, sf: rVals, cdf: fVals },
    evalAt(t) {
      if (!Number.isFinite(t) || t <= 0) return { rLCB: 1, fUCB: 0 };
      const rLCB = Weibull.sf(t, etaLCB, beta);
      return { rLCB, fUCB: 1 - rLCB };
    },
  };
}

/**
 * 조건부 신뢰도 R(t0 + Δt | t0) 및 기대 잔여수명(MRL) 계산
 * Ref: Meeker & Escobar (1998), Ch. 2 & Ch. 8
 */
export function computeConditionalReliability(analysisResult, t0, deltaT, options = {}) {
  const { distribution, params, dataSummary, fisherCI } = analysisResult;
  const confidence = clampConf(options.confidence ?? analysisResult.confidence ?? 0.95);
  const ciSided = options.ciSided ?? analysisResult.ciSided ?? 'two';
  const ciConf = getEffectiveConf(confidence, ciSided);

  if (!Number.isFinite(t0) || t0 < 0) {
    throw new Error('현재 사용 시간 t0는 0 이상이어야 합니다.');
  }
  if (!Number.isFinite(deltaT) || deltaT <= 0) {
    throw new Error('추가 운용 시간 Δt는 0보다 커야 합니다.');
  }

  const evalSFVec = (dName, u, t) => {
    if (dName === 'weibull') return Weibull.sf(t, Math.exp(u[0]), Math.exp(u[1]));
    if (dName === 'lognormal') return Lognormal.sf(t, u[0], Math.exp(u[1]));
    if (dName === 'normal') return Normal.sf(t, u[0], Math.exp(u[1]));
    if (dName === 'exponential') return Exponential.sf(t, Math.exp(u[0]));
    return 1;
  };

  const wrapped = makeWrapper(distribution, params, analysisResult.ll);
  if (!wrapped) throw new Error(`알 수 없는 분포: ${distribution}`);

  const r0 = wrapped.sfFn(t0);
  const r1 = wrapped.sfFn(t0 + deltaT);
  if (r0 <= 1e-15) {
    throw new Error(`시점 t0 = ${t0}에서 잔존 확률 R(t0)가 0에 가까워 조건부 신뢰도를 계산할 수 없습니다.`);
  }
  const rCond = Math.max(0, Math.min(1, r1 / r0));
  const fCond = 1 - rCond;

  // 기대 잔여수명 MRL(t0) = (1 / R(t0)) ∫_{t0}^{∞} R(u) du
  // 로그-스케일 치환 u = t0 + e^v (du = e^v dv)로 저형상(β≈0.3) 무거운 꼬리까지 고정밀 적분
  let mrl = NaN;
  if (distribution === 'exponential') {
    mrl = 1 / params.lambda;
  } else if (t0 === 0 && distribution !== 'normal' && Number.isFinite(analysisResult.mttf)) {
    mrl = analysisResult.mttf;
  } else {
    const scaleL = Math.max(Number.isFinite(analysisResult.mttf) ? analysisResult.mttf : 100, t0, 1);
    const delta = Math.max(scaleL * 1e-8, 1e-12);
    const area0 = r0 * delta;
    const vMin = Math.log(delta);
    const vMax = Math.log(scaleL * 1e12);
    const nSeg = 600; // 짝수
    const h = (vMax - vMin) / nSeg;
    let sum = 0;
    for (let i = 0; i <= nSeg; i++) {
      const v = vMin + i * h;
      const ev = Math.exp(v);
      const ru = wrapped.sfFn(t0 + ev);
      const val = (Number.isFinite(ru) && Number.isFinite(ev)) ? ru * ev : 0;
      const w = (i === 0 || i === nSeg) ? 1 : (i % 2 === 1 ? 4 : 2);
      sum += w * val;
    }
    mrl = (area0 + (h / 3) * sum) / r0;
  }

  // Delta Method 신뢰구간 (logit(R_cond) 공간 변환)
  let rLower = null;
  let rUpper = null;
  const is3P = distribution === 'weibull3p';
  const dEff = is3P ? 'weibull' : distribution;
  const gamma = is3P ? params.gamma : 0;
  const obs = dataSummary?.normalizedObs ?? null;
  const calcObs = (is3P && obs) ? Weibull3P.shiftObs(obs, gamma) : obs;
  const minFailForCI = dEff === 'exponential' ? 1 : 2;
  const nFailEff = (dataSummary?.nExact ?? 0) + (dataSummary?.nLeft ?? 0) + (dataSummary?.nInterval ?? 0);
  const canComputeCI = nFailEff >= minFailForCI && distribution !== 'weibull_mixture';
  const cov = canComputeCI
    ? (fisherCI?.covMatrix ?? (calcObs ? computeFisherCI(calcObs, dEff, is3P ? { alpha: params.alpha, beta: params.beta } : params, ciConf)?.covMatrix ?? null : null))
    : null;
  if (cov && distribution !== 'weibull_mixture' && rCond > 1e-12 && rCond < 1 - 1e-12) {
    const uHat = dEff === 'weibull'
      ? [Math.log(params.alpha), Math.log(params.beta)]
      : (dEff === 'exponential' ? [Math.log(params.lambda)] : [params.mu, Math.log(params.sigma)]);
    const t0e = t0 - gamma;
    const t1e = t0 + deltaT - gamma;
    const logitCond = (u) => {
      const s0 = evalSFVec(dEff, u, t0e);
      const s1 = evalSFVec(dEff, u, t1e);
      const rc = Math.max(1e-14, Math.min(1 - 1e-14, s0 > 1e-300 ? s1 / s0 : 0));
      return Math.log(rc / (1 - rc));
    };
    const l0 = logitCond(uHat);
    const eps = 1e-5;
    const grad = uHat.map((v, i) => {
      const step = eps * Math.max(1, Math.abs(v));
      const up = uHat.slice(); up[i] += step;
      const um = uHat.slice(); um[i] -= step;
      return (logitCond(up) - logitCond(um)) / (2 * step);
    });
    let varL = 0;
    for (let i = 0; i < grad.length; i++) {
      for (let j = 0; j < grad.length; j++) varL += grad[i] * grad[j] * cov[i][j];
    }
    const seL = Math.sqrt(Math.max(varL, 0));
    const zCrit = normalPPF((1 + ciConf) / 2);
    const invLogit = (z) => 1 / (1 + Math.exp(-Math.max(-500, Math.min(500, z))));
    rLower = invLogit(l0 - zCrit * seL);
    rUpper = ciSided === 'one_lower' ? 1 : invLogit(l0 + zCrit * seL);
  }

  return {
    t0,
    deltaT,
    rCond,
    fCond,
    rLower,
    rUpper,
    fLower: rUpper !== null ? 1 - rUpper : null,
    fUpper: rLower !== null ? 1 - rLower : null,
    mrl,
    ciSided,
    confidence,
  };
}

/**
 * 진행 중 시험의 생존 시료(N_surv)에 대한 추가 구간 [t0, t0+Δt] 기대 고장수 및 이항분포 예측 상한
 */
export function predictSurvivingFailures(condRes, nSurviving, confidence = 0.95) {
  const n = Math.floor(Number(nSurviving));
  if (!condRes || !Number.isFinite(n) || n < 1) return null;
  const conf = clampConf(confidence);
  const p = Math.max(0, Math.min(1, Number(condRes.fCond) || 0));
  const expectedFailures = n * p;
  let predUpper = n;
  if (p <= 0) {
    predUpper = 0;
  } else if (p >= 1) {
    predUpper = n;
  } else {
    for (let k = 0; k <= n; k++) {
      if (binomialCDF(k, n, p) >= conf) {
        predUpper = k;
        break;
      }
    }
  }
  let expectedUpper = null;
  let predUpperConservative = null;
  if (Number.isFinite(condRes.fUpper) && condRes.fUpper >= 0) {
    const pHi = Math.max(0, Math.min(1, condRes.fUpper));
    expectedUpper = n * pHi;
    if (pHi <= 0) predUpperConservative = 0;
    else if (pHi >= 1) predUpperConservative = n;
    else {
      predUpperConservative = n;
      for (let k = 0; k <= n; k++) {
        if (binomialCDF(k, n, pHi) >= conf) {
          predUpperConservative = k;
          break;
        }
      }
    }
  }
  return {
    nSurviving: n,
    confidence: conf,
    pCondFail: p,
    expectedFailures,
    predUpper,
    expectedUpper,
    predUpperConservative,
  };
}

// ═══════════════════════════════════════════════════════════════
// 번인(Burn-in) 최적 시간 산출 (수율 손실 반영 출하 양품당 표준 비용)
// Ref: Jensen & Petersen (1982), Burn-in; Mi (1994), IEEE Trans. Rel.
//   C(t_b) = (c_0·I(t_b>0) + c_b·(t_b/AF) + c_s·F(t_b)) / R(t_b) + c_w·F_W(t_b)
//   F_W(t_b) = 1 - R(t_b + W) / R(t_b)
// ═══════════════════════════════════════════════════════════════
function evaluateBurnInPoint(sfFn, tb, W, costs, af) {
  const safeTb = Math.max(0, tb);
  const r0 = Math.max(0, Math.min(1, sfFn(safeTb)));
  const r1 = Math.max(0, Math.min(r0, sfFn(safeTb + W)));
  const scrapRate = 1 - r0;
  const fieldUnreliability = r0 > 1e-15 ? Math.max(0, Math.min(1, 1 - r1 / r0)) : 1;
  const fieldPpm = fieldUnreliability * 1e6;
  const chamberTime = safeTb / af;
  const fixed = safeTb > 0 ? costs.fixedCost : 0;
  const factoryCostPerGood = r0 > 1e-12
    ? (fixed + costs.burnInCostPerUnitTime * chamberTime + costs.scrapCost * scrapRate) / r0
    : Infinity;
  const fieldCostPerGood = costs.warrantyCost * fieldUnreliability;
  const totalCost = factoryCostPerGood + fieldCostPerGood;
  return {
    tBurnIn: safeTb,
    chamberTime,
    survival: r0,
    scrapRate,
    scrapPct: scrapRate * 100,
    fieldUnreliability,
    fieldPpm,
    factoryCostPerGood,
    fieldCostPerGood,
    totalCost,
  };
}

function solveSurvivalQuantile(sfFn, targetR, hiHint = 1000) {
  let hi = Math.max(1e-6, hiHint);
  let iter = 0;
  while (sfFn(hi) > targetR && hi < 1e12 && iter < 80) {
    hi *= 2;
    iter++;
  }
  if (sfFn(hi) > targetR) return hi;
  let lo = 0;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (sfFn(mid) > targetR) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

function goldenMin(fn, a0, b0, iters = 45) {
  const phi = 0.5 * (Math.sqrt(5) - 1);
  let a = a0;
  let b = b0;
  let c = b - phi * (b - a);
  let d = a + phi * (b - a);
  let fc = fn(c);
  let fd = fn(d);
  for (let i = 0; i < iters; i++) {
    if (Math.abs(b - a) <= Math.max(1e-9, b * 1e-8)) break;
    if (fc < fd) {
      b = d; d = c; fd = fc;
      c = b - phi * (b - a);
      fc = fn(c);
    } else {
      a = c; c = d; fc = fd;
      d = a + phi * (b - a);
      fd = fn(d);
    }
  }
  const xBest = 0.5 * (a + b);
  return { x: xBest, y: fn(xBest) };
}

export function optimizeBurnIn(analysisResult, options = {}) {
  if (!analysisResult || !analysisResult.distribution || !analysisResult.params) {
    throw new Error('번인 분석을 위해 먼저 유효한 수명 분포 적합 결과가 필요합니다.');
  }
  const { distribution, params } = analysisResult;
  const isCompetingSys = distribution === 'competing_system' && typeof analysisResult.sfFn === 'function';
  const wrapped = isCompetingSys ? null : makeWrapper(distribution, params, analysisResult.ll ?? 0);
  const sfFn = isCompetingSys ? analysisResult.sfFn : (t) => wrapped.sfFn(t);

  const defaultW = Math.max(10, Math.round(Number.isFinite(analysisResult.mttf) ? analysisResult.mttf * 0.5 : 1000));
  const W = options.warrantyPeriod === null || options.warrantyPeriod === undefined
    ? defaultW
    : Number(options.warrantyPeriod);
  if (!Number.isFinite(W) || W <= 0) {
    throw new Error(`보증 기간(W)은 0보다 큰 값이어야 합니다 (입력값: ${options.warrantyPeriod}).`);
  }

  const af = options.afBurnIn === null || options.afBurnIn === undefined ? 1 : Number(options.afBurnIn);
  if (!Number.isFinite(af) || af < 1) {
    throw new Error(`번인 가속계수(AF)는 1 이상이어야 합니다 (입력값: ${options.afBurnIn}).`);
  }

  const fixedCost = Number(options.fixedCost ?? 0);
  const burnInCostPerUnitTime = Number(options.burnInCostPerUnitTime ?? 0);
  const scrapCost = Number(options.scrapCost ?? 0);
  const warrantyCost = Number(options.warrantyCost ?? 0);
  if (![fixedCost, burnInCostPerUnitTime, scrapCost, warrantyCost].every(v => Number.isFinite(v) && v >= 0)) {
    throw new Error('모든 비용 항목(고정비·가동단가·폐기비용·보증비용)은 0 이상이어야 합니다.');
  }

  const hasTargetPpm = options.targetFieldPpm !== null && options.targetFieldPpm !== undefined && options.targetFieldPpm !== '';
  const targetFieldPpm = hasTargetPpm ? Number(options.targetFieldPpm) : null;
  if (hasTargetPpm && (!Number.isFinite(targetFieldPpm) || targetFieldPpm <= 0 || targetFieldPpm >= 1e6)) {
    throw new Error(`목표 보증 불량률(PPM)은 0 초과 1,000,000 미만이어야 합니다 (입력값: ${options.targetFieldPpm}).`);
  }

  const hasMaxT = options.maxBurnInTime !== null && options.maxBurnInTime !== undefined && options.maxBurnInTime !== '';
  const userMaxT = hasMaxT ? Number(options.maxBurnInTime) : null;
  if (hasMaxT && (!Number.isFinite(userMaxT) || userMaxT <= 0)) {
    throw new Error(`탐색 최대 번인 시간은 0보다 커야 합니다 (입력값: ${options.maxBurnInTime}).`);
  }

  const costs = { fixedCost, burnInCostPerUnitTime, scrapCost, warrantyCost };
  const baseline = evaluateBurnInPoint(sfFn, 0, W, costs, af);

  // 탐색 상한 결정
  const q50 = solveSurvivalQuantile(sfFn, 0.5, Math.max(W, Number.isFinite(analysisResult.mttf) ? analysisResult.mttf : 100));
  const q85 = solveSurvivalQuantile(sfFn, 0.15, Math.max(q50, W));
  let tMax;
  if (userMaxT !== null) {
    tMax = userMaxT;
  } else if (distribution === 'weibull_mixture') {
    const rawMax = Math.min(q50, Math.max(params.alpha1 * 4.5, W * 1.5));
    tMax = Math.min(rawMax, q85);
    tMax = Math.max(Math.min(params.alpha1 * 3, q85), tMax);
  } else if (distribution === 'weibull' && params.beta < 1) {
    const q10 = Weibull.quantile(0.1, params.alpha, params.beta);
    const rawMax = Math.min(q50, Math.max(W * 2, q10 * 3));
    tMax = Math.min(rawMax, q85);
  } else {
    tMax = Math.min(q50, W * 1.5);
  }
  if (!Number.isFinite(tMax) || tMax <= 0) tMax = Math.max(1, W);

  // 200점 복합 그리드 (초반 고밀도 + 후반 선형)
  const nGrid = 200;
  const rawTs = [0];
  for (let i = 1; i <= nGrid; i++) {
    const frac = i / nGrid;
    if (i <= 90) {
      // 초반 0 ~ 15% 구간을 로그/제곱으로 촘촘하게 탐색
      rawTs.push(tMax * 0.15 * Math.pow(i / 90, 2.2));
    } else {
      const f2 = (i - 90) / (nGrid - 90);
      rawTs.push(tMax * (0.15 + 0.85 * f2));
    }
    if (!Number.isFinite(rawTs[rawTs.length - 1])) rawTs.pop();
    void frac;
  }
  const gridTs = [...new Set(rawTs.map(v => Number(v.toPrecision(10))))].sort((a, b) => a - b);
  const curve = gridTs.map(tb => evaluateBurnInPoint(sfFn, tb, W, costs, af));

  // 최소 필드 PPM 지점 (수율 R >= 0.05 구간)
  let minFieldPoint = curve[0];
  for (const pt of curve) {
    if (pt.survival >= 0.05 && pt.fieldUnreliability < minFieldPoint.fieldUnreliability) {
      minFieldPoint = pt;
    }
  }

  // 적합성 가드레일 판정
  let eligible = false;
  let ineligibleReason = null;
  if (distribution === 'weibull') {
    if (params.beta < 1) {
      eligible = true;
    } else if (Math.abs(params.beta - 1) < 0.05) {
      ineligibleReason = `Weibull 형상모수 β = ${params.beta.toFixed(3)} (우발 고장형)으로, 번인을 적용해도 필드 보증 고장률이 개선되지 않습니다.`;
    } else {
      ineligibleReason = `Weibull 형상모수 β = ${params.beta.toFixed(3)} ≥ 1 (마모 고장형)으로, 번인을 적용하면 오히려 수명만 소모하고 필드 고장률이 증가(역효과)합니다.`;
    }
  } else if (distribution === 'weibull_mixture') {
    const hasInfant = params.beta1 < 1 || params.beta2 < 1;
    const hasDrop = minFieldPoint.fieldUnreliability < baseline.fieldUnreliability * (1 - 1e-4);
    if (hasInfant || hasDrop) {
      eligible = true;
    } else {
      ineligibleReason = `Weibull Mixture의 두 성분(β₁=${params.beta1.toFixed(2)}, β₂=${params.beta2.toFixed(2)}) 모두 마모형이며 조기 결함 분리 효과가 없어 번인이 역효과를 냅니다.`;
    }
  } else if (distribution === 'competing_system') {
    const hasDrop = minFieldPoint.fieldUnreliability < baseline.fieldUnreliability * (1 - 1e-4);
    if (hasDrop) {
      eligible = true;
    } else {
      ineligibleReason = '현재 활성 고장모드 조합에서는 번인 시 시스템 필드 고장률이 감소하지 않습니다. 초기고장형 모드가 지배적이지 않거나 마모형 모드 소모가 더 큽니다.';
    }
  } else if (distribution === 'exponential') {
    ineligibleReason = 'Exponential(지수분포)은 무기억성(고장률 일정)을 가지므로 번인 스크리닝 효과가 전혀 없습니다.';
  } else if (distribution === 'weibull3p') {
    ineligibleReason = 'Weibull 3P는 최소수명 γ 이후 마모 고장형(β ≥ 1)으로 가정되므로 번인 적용 시 수명만 감소(역효과)합니다.';
  } else {
    ineligibleReason = `${distribution} 단일 분포는 초기고장형(DFR) 번인 최적화 표준 대상이 아닙니다. Weibull 2P(β < 1) 또는 Weibull Mixture(이중 고장 모드)로 전환해 검토하세요.`;
  }

  // 최적 번인 시간 탐색 (eligible && R >= 0.05 구간)
  let optimal = baseline;
  let economicallyBeneficial = false;
  if (eligible) {
    const validIdxs = [];
    for (let i = 1; i < curve.length; i++) {
      if (curve[i].survival >= 0.05 && Number.isFinite(curve[i].totalCost)) {
        validIdxs.push(i);
      }
    }
    const localMinIdxs = [];
    for (let k = 0; k < validIdxs.length; k++) {
      const i = validIdxs[k];
      const prev = curve[i - 1]?.totalCost ?? Infinity;
      const curr = curve[i].totalCost;
      const next = curve[i + 1]?.totalCost ?? Infinity;
      if (curr <= prev && curr <= next) localMinIdxs.push(i);
    }
    if (validIdxs.length > 0) {
      let bestIdx = validIdxs[0];
      for (const i of validIdxs) {
        if (curve[i].totalCost < curve[bestIdx].totalCost) bestIdx = i;
      }
      if (!localMinIdxs.includes(bestIdx)) localMinIdxs.unshift(bestIdx);
    }
    const topCandidates = localMinIdxs
      .sort((a, b) => curve[a].totalCost - curve[b].totalCost)
      .slice(0, 3);

    const costFn = (t) => evaluateBurnInPoint(sfFn, t, W, costs, af).totalCost;
    let bestPoint = baseline;
    for (const idx of topCandidates) {
      const left = idx > 1 ? curve[idx - 1].tBurnIn : Math.max(1e-9, curve[idx].tBurnIn * 0.1);
      const right = idx + 1 < curve.length ? curve[idx + 1].tBurnIn : curve[idx].tBurnIn;
      const refined = right > left ? goldenMin(costFn, left, right, 45) : { x: curve[idx].tBurnIn, y: curve[idx].totalCost };
      const pt = evaluateBurnInPoint(sfFn, refined.x, W, costs, af);
      if (pt.survival >= 0.05 && Number.isFinite(pt.totalCost) && pt.totalCost < bestPoint.totalCost) {
        bestPoint = pt;
      }
    }
    // 끝단 경계값 비교
    const lastValid = validIdxs.length > 0 ? curve[validIdxs[validIdxs.length - 1]] : null;
    if (lastValid && lastValid.totalCost < bestPoint.totalCost) {
      bestPoint = lastValid;
    }

    if (bestPoint.tBurnIn > 0 && bestPoint.totalCost < baseline.totalCost - 1e-9) {
      optimal = bestPoint;
      economicallyBeneficial = true;
    }
  }

  // 목표 보증 PPM 달성 최소 번인 시간 탐색
  let targetPpmResult = null;
  if (targetFieldPpm !== null) {
    if (baseline.fieldPpm <= targetFieldPpm) {
      targetPpmResult = {
        status: 'already_met',
        targetPpm: targetFieldPpm,
        tBurnIn: 0,
        chamberTime: 0,
        point: baseline,
      };
    } else if (!eligible) {
      targetPpmResult = {
        status: 'ineligible',
        targetPpm: targetFieldPpm,
        minAchievablePpm: minFieldPoint.fieldPpm,
        tAtMinPpm: minFieldPoint.tBurnIn,
      };
    } else {
      let bracket = null;
      for (let i = 1; i < curve.length; i++) {
        if (curve[i].survival < 0.05) break;
        if (curve[i].fieldPpm <= targetFieldPpm) {
          bracket = [curve[i - 1].tBurnIn, curve[i].tBurnIn];
          break;
        }
      }
      if (bracket) {
        let [lo, hi] = bracket;
        for (let it = 0; it < 50; it++) {
          const mid = 0.5 * (lo + hi);
          const pm = evaluateBurnInPoint(sfFn, mid, W, costs, af).fieldPpm;
          if (pm <= targetFieldPpm) hi = mid;
          else lo = mid;
        }
        const pt = evaluateBurnInPoint(sfFn, hi, W, costs, af);
        targetPpmResult = {
          status: 'achievable',
          targetPpm: targetFieldPpm,
          tBurnIn: pt.tBurnIn,
          chamberTime: pt.chamberTime,
          point: pt,
        };
      } else {
        targetPpmResult = {
          status: 'unachievable',
          targetPpm: targetFieldPpm,
          minAchievablePpm: minFieldPoint.fieldPpm,
          tAtMinPpm: minFieldPoint.tBurnIn,
        };
      }
    }
  }

  // 시나리오 요약 표 (중복 제거·정렬)
  const rawScenarios = [
    { tag: '번인 미적용', ...baseline },
    ...(optimal.tBurnIn > 0 ? [{ tag: '최적 비용 t_b*', ...optimal }] : []),
    ...(targetPpmResult?.status === 'achievable' && targetPpmResult.tBurnIn > 0
      ? [{ tag: `목표 ${targetFieldPpm.toLocaleString('ko-KR')} PPM`, ...targetPpmResult.point }]
      : []),
    ...[0.25, 0.5, 0.75, 1.0].map(f => ({
      tag: `탐색 ${Math.round(f * 100)}%`,
      ...evaluateBurnInPoint(sfFn, tMax * f, W, costs, af),
    })),
  ];
  const deduped = [];
  for (const sc of rawScenarios) {
    const dup = deduped.find(d => Math.abs(d.tBurnIn - sc.tBurnIn) <= Math.max(1e-6, tMax * 0.005));
    if (dup) {
      if (!dup.tag.includes('최적') && sc.tag.includes('최적')) dup.tag = sc.tag;
      else if (!dup.tag.includes('최적') && !dup.tag.includes('목표') && sc.tag.includes('목표')) dup.tag = sc.tag;
    } else {
      deduped.push(sc);
    }
  }
  deduped.sort((a, b) => a.tBurnIn - b.tBurnIn);

  const costPerUnit = baseline.totalCost - optimal.totalCost;
  const ppmReduction = baseline.fieldPpm - optimal.fieldPpm;

  // β 신뢰구간 불확실성 점검 (점추정 < 1 이지만 CI 상한 ≥ 1.0 인 경우)
  // 주의: computeProfileLRCI / computeFisherCI 는 평탄 키(betaLower, betaUpper)를 반환함
  const lr = analysisResult.profileLRCI;
  const fi = analysisResult.fisherCI;
  let betaCI = null;
  if (lr && Number.isFinite(lr.betaLower) && Number.isFinite(lr.betaUpper)) {
    betaCI = [lr.betaLower, lr.betaUpper];
  } else if (fi && Number.isFinite(fi.betaLower) && Number.isFinite(fi.betaUpper)) {
    betaCI = [fi.betaLower, fi.betaUpper];
  }
  const betaUncertain = Boolean(
    distribution === 'weibull' &&
    params.beta < 1 &&
    betaCI &&
    Number.isFinite(betaCI[1]) &&
    betaCI[1] >= 1.0
  );

  return {
    eligible,
    ineligibleReason,
    economicallyBeneficial,
    distribution,
    params,
    confidence: analysisResult.confidence ?? 0.95,
    betaCI,
    betaUncertain,
    inputs: {
      warrantyPeriod: W,
      afBurnIn: af,
      fixedCost,
      burnInCostPerUnitTime,
      scrapCost,
      warrantyCost,
      targetFieldPpm,
      maxBurnInTime: userMaxT,
    },
    tMax,
    baseline,
    optimal,
    minFieldPoint,
    targetPpmResult,
    savings: {
      costPerUnit,
      costPct: baseline.totalCost > 0 ? (costPerUnit / baseline.totalCost) * 100 : 0,
      ppmReduction,
      ppmReductionPct: baseline.fieldPpm > 0 ? (ppmReduction / baseline.fieldPpm) * 100 : 0,
    },
    curve,
    scenarios: deduped,
  };
}

export { normalPPF, normalCDF };
