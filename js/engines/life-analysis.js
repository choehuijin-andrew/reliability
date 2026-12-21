/**
 * life-analysis.js — 신뢰성 수명 데이터 분석 통합 파이프라인
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Meeker & Escobar (1998), Statistical Methods for Reliability Data
 * Ref: ReliaSoft Weibull++ v21 Reference Manual
 */

import { CONSTANTS } from '../core/constants.js';
import { normalPPF, chi2CDF } from '../core/special-math.js';
import { multiStartMinimize, brentq } from '../core/optimizer.js';
import {
  normalizeObservations,
  extractRepresentativeTimes,
  DISTRIBUTIONS,
  Weibull,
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
  lognormal: 2,
  normal: 2,
  exponential: 1,
  weibull_mixture: 5,
};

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
 * 전체 수명 분석 파이프라인
 */
export function analyze(dataRows, options = {}) {
  const confidence = options.confidence ?? 0.95;
  const ciMethod = options.ciMethod === 'likelihood' ? 'likelihood' : 'wald';
  const distChoice = options.distribution ?? 'auto';
  const includeMixture = options.includeMixture ?? true;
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

  const candidates = ['weibull', 'lognormal', 'normal', 'exponential'];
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

  const selectedFit = distChoice === 'auto'
    ? fits[0]
    : (fits.find(f => f.dist === distChoice) || fits[0]);

  const isSingleOrTwoParam = selectedFit.dist !== 'weibull_mixture';
  const minFailForCI = selectedFit.dist === 'exponential' ? 1 : 2;
  const fisherCI = (nFailuresEffective >= minFailForCI && isSingleOrTwoParam)
    ? computeFisherCI(obs, selectedFit.dist, selectedFit.params, confidence)
    : null;

  const profileLRCI = (computeProfileLR && fisherCI && isSingleOrTwoParam)
    ? computeProfileLRCI(obs, selectedFit.dist, selectedFit.params, selectedFit.ll, confidence, fisherCI.covMatrix)
    : null;

  const contourData = (generatePlots && nFailuresEffective >= 3 && ['weibull', 'lognormal', 'normal'].includes(selectedFit.dist))
    ? computeContourPlot(obs, selectedFit.dist, selectedFit.params, fisherCI?.covMatrix ?? null, confidence)
    : null;

  // Bx Life (B1, B5, B10, B50) — Wald 및 Likelihood(Profile LR) 모두 지원
  const bxLevels = [0.01, 0.05, 0.1, 0.5];
  const bxLife = {};
  for (const frac of bxLevels) {
    const key = `B${Math.round(frac * 100)}`;
    const est = selectedFit.qFn(frac);
    if (Number.isFinite(est)) {
      const waldCI = fisherCI?.covMatrix
        ? computeDeltaBxCI(selectedFit.dist, selectedFit.params, fisherCI.covMatrix, frac, confidence)
        : null;
      let lrCI = null;
      if (isSingleOrTwoParam && (ciMethod === 'likelihood' || (computeProfileLR && key === 'B10'))) {
        lrCI = computeProfileLRBxCI(obs, selectedFit.dist, selectedFit.params, selectedFit.ll, frac, confidence, fisherCI?.covMatrix ?? null);
      }
      const primaryLo = ciMethod === 'likelihood' ? (lrCI?.lower ?? waldCI?.lower ?? null) : (waldCI?.lower ?? null);
      const primaryHi = ciMethod === 'likelihood' ? (lrCI?.upper ?? waldCI?.upper ?? null) : (waldCI?.upper ?? null);
      bxLife[key] = {
        estimate: est,
        lower: primaryLo,
        upper: primaryHi,
        waldLower: waldCI?.lower ?? null,
        waldUpper: waldCI?.upper ?? null,
        lrLower: lrCI?.lower ?? null,
        lrUpper: lrCI?.upper ?? null,
        method: ciMethod === 'likelihood' && lrCI?.lower !== null ? 'likelihood' : 'wald',
      };
    } else {
      bxLife[key] = null;
    }
  }

  // 플롯 데이터 & Probability Plot (Median Ranks)
  let plotData = null;
  let probPlot = null;

  if (generatePlots) {
    plotData = buildPlotDataForFit(selectedFit, obs, fisherCI, confidence, xGridBounds);

    const mr = computeMedianRanks(obs);
    const pp = getProbPlotCoords(selectedFit.dist, mr.times, mr.fValues);
    if (pp.x.length >= 2) {
      const xMin = Math.min(...pp.x) - 0.3;
      const xMax = Math.max(...pp.x) + 0.3;
      const xLine = Array.from({ length: 50 }, (_, i) => xMin + ((xMax - xMin) * i) / 49);
      let yLine, xLabel, yLabel;
      if (selectedFit.dist === 'weibull') {
        const { alpha, beta } = selectedFit.params;
        yLine = xLine.map(x => beta * (x - Math.log(alpha)));
        xLabel = 'ln(t)'; yLabel = 'ln(-ln(1-F))';
      } else if (selectedFit.dist === 'lognormal') {
        const { mu, sigma } = selectedFit.params;
        yLine = xLine.map(x => (x - mu) / sigma);
        xLabel = 'ln(t)'; yLabel = 'Φ⁻¹(F)';
      } else if (selectedFit.dist === 'normal') {
        const { mu, sigma } = selectedFit.params;
        yLine = xLine.map(x => (x - mu) / sigma);
        xLabel = '시간 (t)'; yLabel = 'Φ⁻¹(F)';
      } else if (selectedFit.dist === 'exponential') {
        const { lambda } = selectedFit.params;
        yLine = xLine.map(x => lambda * x);
        xLabel = '시간 (t)'; yLabel = '-ln(1-F)';
      } else {
        yLine = xLine.map(x => {
          const t = Math.exp(x);
          const f = Math.max(1e-12, Math.min(1 - 1e-12, selectedFit.cdfFn(t)));
          return Math.log(-Math.log1p(-f));
        });
        xLabel = 'ln(t)'; yLabel = 'ln(-ln(1-F))';
      }
      probPlot = {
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
  }

  return {
    distribution: selectedFit.dist,
    params: selectedFit.params,
    ll: selectedFit.ll,
    mttf: selectedFit.mttf,
    median: selectedFit.median,
    mttfF: selectedFit.cdfFn(selectedFit.mttf),
    bxLife,
    betaInterpretation: selectedFit.dist === 'weibull' ? interpretBeta(selectedFit.params.beta) : null,
    comparison: fits.map(f => ({
      dist: f.dist,
      aic_c: f.aic_c,
      bic: f.bic,
      ad: f.ad,
      ll: f.ll,
      minus2ll: f.minus2ll,
      best: Boolean(f.best),
    })),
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
  };
}

function buildPlotDataForFit(selectedFit, obs, fisherCI, confidence, xGridBounds = null) {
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

  const cdfCI = fisherCI?.covMatrix
    ? computeDeltaCDFCI(selectedFit.dist, selectedFit.params, fisherCI.covMatrix, xVals, confidence)
    : { lower: xVals.map(() => null), upper: xVals.map(() => null) };
  const hfCI = fisherCI?.covMatrix
    ? computeDeltaHazardCI(selectedFit.dist, selectedFit.params, fisherCI.covMatrix, xVals, confidence)
    : { lower: xVals.map(() => null), upper: xVals.map(() => null) };

  return {
    x: xVals,
    cdf: cdfVals,
    cdfLower: cdfCI.lower,
    cdfUpper: cdfCI.upper,
    sf: sfVals,
    relLower: cdfCI.upper.map(v => (v === null ? null : 1 - v)),
    relUpper: cdfCI.lower.map(v => (v === null ? null : 1 - v)),
    pdf: pdfVals,
    hf: hfVals,
    hfLower: hfCI.lower,
    hfUpper: hfCI.upper,
  };
}

/**
 * 커스텀 계산 (Bx 수명 / F(t) / R(t)) — Wald & Profile LR 모두 일관 지원
 */
export function customCalculate(analysisResult, queries, options = {}) {
  const { distribution, params, dataSummary, confidence, fisherCI } = analysisResult;
  const ciMethod = options.ciMethod ?? analysisResult.ciMethod ?? 'wald';
  const obs = dataSummary?.normalizedObs ?? null;
  const cov = fisherCI?.covMatrix ?? (
    distribution !== 'weibull_mixture' && obs
      ? computeFisherCI(obs, distribution, params, confidence)?.covMatrix ?? null
      : null
  );
  const wrapped = makeWrapper(distribution, params, analysisResult.ll);
  if (!wrapped) throw new Error(`알 수 없는 분포: ${distribution}`);

  return queries.map(q => {
    if (q.type === 'B-life') {
      const frac = q.value / 100;
      const est = wrapped.qFn(frac);
      if (ciMethod === 'likelihood' && obs && distribution !== 'weibull_mixture') {
        const lr = computeProfileLRBxCI(obs, distribution, params, analysisResult.ll, frac, confidence, cov);
        if (lr) return { type: q.type, input: q.value, result: est, lower: lr.lower, upper: lr.upper, method: 'likelihood' };
      }
      const ci = cov ? computeDeltaBxCI(distribution, params, cov, frac, confidence) : null;
      return { type: q.type, input: q.value, result: est, lower: ci?.lower ?? null, upper: ci?.upper ?? null, method: 'wald' };
    }
    if (q.type === 'Probability') {
      const p = wrapped.cdfFn(q.value);
      if (ciMethod === 'likelihood' && obs && distribution !== 'weibull_mixture') {
        const lr = computeProfileLRCDFCI(obs, distribution, params, analysisResult.ll, q.value, confidence, cov);
        if (lr) return { type: q.type, input: q.value, result: p, lower: lr.lower, upper: lr.upper, method: 'likelihood' };
      }
      const ci = cov ? computeDeltaCDFCI(distribution, params, cov, [q.value], confidence) : null;
      return { type: q.type, input: q.value, result: p, lower: ci?.lower[0] ?? null, upper: ci?.upper[0] ?? null, method: 'wald' };
    }
    if (q.type === 'Reliability') {
      const r = wrapped.sfFn(q.value);
      if (ciMethod === 'likelihood' && obs && distribution !== 'weibull_mixture') {
        const lr = computeProfileLRCDFCI(obs, distribution, params, analysisResult.ll, q.value, confidence, cov);
        if (lr) return { type: q.type, input: q.value, result: r, lower: lr.relLower, upper: lr.relUpper, method: 'likelihood' };
      }
      const ci = cov ? computeDeltaCDFCI(distribution, params, cov, [q.value], confidence) : null;
      return {
        type: q.type,
        input: q.value,
        result: r,
        lower: ci ? 1 - ci.upper[0] : null,
        upper: ci ? 1 - ci.lower[0] : null,
        method: 'wald',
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
  const confidence = options.confidence ?? 0.95;
  const ciMethod = options.ciMethod ?? 'wald';

  const groups = entries.map(([name, rows]) => {
    const gDist = perGroupDistributions?.[name] || distChoice;
    const res = analyze(rows, {
      distribution: gDist,
      confidence,
      ciMethod,
      includeMixture: false,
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
        g.result.plotData = buildPlotDataForFit(wrapped, obsList, g.result.fisherCI, confidence, [commonMin, commonMax]);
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

      // B10 개선 배수 신뢰구간 (로그 정규 근사, 양수 CI 기준)
      let pairRatioCI = null;
      let pairRatioSig = null;
      if (
        ratio !== null && ratio > 0 &&
        b10ObjA?.lower > 0 && b10ObjA?.upper > 0 &&
        b10ObjB?.lower > 0 && b10ObjB?.upper > 0 &&
        zCrit > 0
      ) {
        const seLogA = (Math.log(b10ObjA.upper) - Math.log(b10ObjA.lower)) / (2 * zCrit);
        const seLogB = (Math.log(b10ObjB.upper) - Math.log(b10ObjB.lower)) / (2 * zCrit);
        const seDiff = Math.hypot(seLogA, seLogB);
        const logR = Math.log(ratio);
        pairRatioCI = [Math.exp(logR - zCrit * seDiff), Math.exp(logR + zCrit * seDiff)];
        pairRatioSig = pairRatioCI[0] > 1 || pairRatioCI[1] < 1;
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

      pairwise.push({
        groupA: gA.name,
        groupB: gB.name,
        contourOverlap: ov,
        b10A,
        b10B,
        b10Ratio: ratio,
        b10RatioCI: pairRatioCI,
        ratioSignificant: pairRatioSig,
        lrt: pairLRT,
      });
    }
  }
  if (pairwise.length > 0) {
    contourOverlap = pairwise[0].contourOverlap;
    lrt = pairwise[0].lrt;
    b10RatioCI = pairwise[0].b10RatioCI;
    ratioSignificant = pairwise[0].ratioSignificant;
  }

  return {
    distribution: sameDistribution ? uniqueDists[0] : 'mixed',
    sameDistribution,
    groupDistributions,
    confidence,
    ciMethod,
    groups: groups.map(({ name, result }) => ({ name, result })),
    pairwise,
    contourOverlap,
    lrt,
    b10RatioCI,
    ratioSignificant,
  };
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
    case 'lognormal':   return Lognormal.sf(t, p.mu, p.sigma);
    case 'normal':      return Normal.sf(t, p.mu, p.sigma);
    case 'exponential': return Exponential.sf(t, p.lambda);
    default:            return 1;
  }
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
      .map(m => m.result.bxLife?.B90?.estimate ?? m.result.bxLife?.B50?.estimate ?? m.result.mttf)
      .filter(v => Number.isFinite(v) && v > 0);
    const tMax = maxCandidates.length > 0 ? Math.max(...maxCandidates) * 1.1 : (b50 ? b50 * 2.5 : tRef * 3);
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
  const confidence = options.confidence ?? 0.90;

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
        includeMixture: false,
        computeProfileLR: false,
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

export { normalPPF };
