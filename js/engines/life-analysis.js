/**
 * life-analysis.js — 신뢰성 수명 데이터 분석 통합 파이프라인
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Meeker & Escobar (1998), Statistical Methods for Reliability Data
 * Ref: ReliaSoft Weibull++ v21 Reference Manual
 */

import { CONSTANTS } from '../core/constants.js';
import { normalPPF } from '../core/special-math.js';
import { multiStartMinimize } from '../core/optimizer.js';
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

  fits.sort((a, b) => {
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
  const fisherCI = (nFailuresEffective >= CONSTANTS.MIN_SAMPLE_FOR_MLE && isSingleOrTwoParam)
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
    const rep = extractRepresentativeTimes(obs);
    const allTimes = [...rep.failures.map(f => f.t), ...rep.censored.map(c => c.t)];
    const rawMin = Math.max(Math.min(...allTimes), 1e-6);
    const rawMax = Math.max(...allTimes, rawMin * 10);
    const logMin = Math.log(rawMin * 0.1);
    const logMax = Math.log(rawMax * 3);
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

    plotData = {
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
      normalizedObs: obs,
    },
    confidence,
    ciMethod,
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
 * 다중 그룹(A/B) 수명 비교 분석 및 2모수 Contour 겹침 유의차 검정
 */
export function compareGroups(groupRowsMap, options = {}) {
  const entries = Object.entries(groupRowsMap).filter(([, rows]) => Array.isArray(rows) && rows.length > 0);
  if (entries.length < 2) {
    throw new Error('그룹 비교 분석을 위해 최소 2개 이상의 그룹 데이터가 필요합니다.');
  }

  const distChoice = options.distribution && options.distribution !== 'auto'
    ? options.distribution
    : 'weibull';
  const confidence = options.confidence ?? 0.95;
  const ciMethod = options.ciMethod ?? 'wald';

  const groups = entries.map(([name, rows]) => {
    const res = analyze(rows, {
      distribution: distChoice,
      confidence,
      ciMethod,
      includeMixture: false,
      computeProfileLR: true,
      generatePlots: true,
    });
    return { name, result: res };
  });

  // 2개 그룹 Contour 겹침 판정
  let contourOverlap = null;
  const pairwise = [];
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const cA = groups[i].result.contourData?.contourPoints;
      const cB = groups[j].result.contourData?.contourPoints;
      const ov = (cA && cB) ? polygonsOverlap(cA, cB) : null;
      const b10A = groups[i].result.bxLife?.B10?.estimate ?? null;
      const b10B = groups[j].result.bxLife?.B10?.estimate ?? null;
      const ratio = (b10A && b10B) ? b10B / b10A : null;
      pairwise.push({
        groupA: groups[i].name,
        groupB: groups[j].name,
        contourOverlap: ov,
        b10A,
        b10B,
        b10Ratio: ratio,
      });
    }
  }
  if (pairwise.length > 0) contourOverlap = pairwise[0].contourOverlap;

  return {
    distribution: distChoice,
    confidence,
    ciMethod,
    groups,
    pairwise,
    contourOverlap,
  };
}

export { normalPPF };
