/**
 * distributions.js — 신뢰성 수명 분포 및 정규화 관측 데이터 라이브러리
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Meeker & Escobar (1998), Statistical Methods for Reliability Data, Wiley
 * Ref: ReliaSoft Weibull++ v21 Reference Manual
 * Ref: Burnham & Anderson (2002), Model Selection and Multimodel Inference
 */

import { gamma, normalCDF, normalSF, normalPPF, normalPDF } from './special-math.js';
import { brentq } from './optimizer.js';

const LOG2PI = Math.log(2 * Math.PI);
const MIN_PROB = 1e-300;

function logSafe(p) {
  return Math.log(Math.max(p, MIN_PROB));
}

function log1mExpNeg(h) {
  // Returns ln(1 - exp(-h)) for h >= 0 without cancellation
  if (h <= 0) return Math.log(MIN_PROB);
  if (h > 37) return 0; // exp(-37) < 1e-16
  return Math.log(-Math.expm1(-h));
}

/**
 * 다양한 입력 행을 정규화된 그룹 관측 배열로 변환
 * 지원 형식:
 *   1) { time, event: 'F'|'C', count? }
 *   2) { type: 'exact'|'right'|'left'|'interval', start, end, count? }
 *
 * 반환: { obs, nTotal, nExact, nRight, nLeft, nInterval, nFailuresEffective }
 */
export function normalizeObservations(rows) {
  const map = new Map();
  let nTotal = 0;
  let nExact = 0;
  let nRight = 0;
  let nLeft = 0;
  let nInterval = 0;

  const add = (type, start, end, count) => {
    const c = Number(count ?? 1);
    if (!Number.isFinite(c) || c <= 0) return;
    const key = `${type}|${start}|${end}`;
    const prev = map.get(key);
    if (prev) {
      prev.count += c;
    } else {
      map.set(key, { type, start, end, count: c });
    }
    nTotal += c;
    if (type === 'exact') nExact += c;
    else if (type === 'right') nRight += c;
    else if (type === 'left') nLeft += c;
    else if (type === 'interval') nInterval += c;
  };

  for (const r of rows || []) {
    if (!r) continue;
    const count = Number(r.count ?? 1);
    if (!Number.isFinite(count) || count <= 0) continue;

    if (r.type === 'exact' || r.type === 'right' || r.type === 'left' || r.type === 'interval') {
      const start = Number(r.start);
      const rawEnd = r.end;
      const isInf = rawEnd === Infinity || rawEnd === '*' || rawEnd === null || rawEnd === undefined || rawEnd === '';
      const end = isInf ? Infinity : Number(rawEnd);

      if (r.type === 'exact') {
        if (Number.isFinite(start) && start > 0) add('exact', start, start, count);
      } else if (r.type === 'right') {
        if (Number.isFinite(start) && start > 0) add('right', start, Infinity, count);
      } else if (r.type === 'left') {
        if (Number.isFinite(end) && end > 0) add('left', 0, end, count);
      } else {
        // interval
        if (!Number.isFinite(start) || start < 0) continue;
        if (end === Infinity) {
          if (start > 0) add('right', start, Infinity, count);
        } else if (Number.isFinite(end) && end === start && start > 0) {
          add('exact', start, start, count);
        } else if (Number.isFinite(end) && end > start) {
          if (start === 0) add('left', 0, end, count);
          else add('interval', start, end, count);
        }
      }
    } else if ('start' in r && 'end' in r) {
      const start = Number(r.start);
      const rawEnd = r.end;
      const isInf = rawEnd === Infinity || rawEnd === '*' || rawEnd === null || rawEnd === undefined || rawEnd === '';
      const end = isInf ? Infinity : Number(rawEnd);
      if (!Number.isFinite(start) || start < 0) continue;
      if (end === Infinity) {
        if (start > 0) add('right', start, Infinity, count);
      } else if (Number.isFinite(end) && end === start && start > 0) {
        add('exact', start, start, count);
      } else if (Number.isFinite(end) && end > start) {
        if (start === 0) add('left', 0, end, count);
        else add('interval', start, end, count);
      }
    } else {
      const t = Number(r.time);
      if (!Number.isFinite(t) || t <= 0) continue;
      const ev = String(r.event ?? 'F').toUpperCase();
      if (ev === 'C' || ev === 'S' || ev === 'R') {
        add('right', t, Infinity, count);
      } else if (ev === 'L') {
        add('left', 0, t, count);
      } else {
        add('exact', t, t, count);
      }
    }
  }

  return {
    obs: Array.from(map.values()),
    nTotal,
    nExact,
    nRight,
    nLeft,
    nInterval,
    nFailuresEffective: nExact + nLeft + nInterval,
  };
}

/**
 * 대표 실패/중단 시간 배열 추출 (초기값 추정·플롯용)
 */
export function extractRepresentativeTimes(obs) {
  const failures = [];
  const censored = [];
  for (const row of obs) {
    const c = row.count;
    if (row.type === 'exact') {
      failures.push({ t: row.start, count: c });
    } else if (row.type === 'left') {
      failures.push({ t: 0.5 * row.end, count: c });
    } else if (row.type === 'interval') {
      failures.push({ t: 0.5 * (row.start + row.end), count: c });
    } else if (row.type === 'right') {
      censored.push({ t: row.start, count: c });
    }
  }
  return { failures, censored };
}

function weightedMean(items, fn = x => x) {
  let num = 0;
  let den = 0;
  for (const it of items) {
    num += it.count * fn(it.t);
    den += it.count;
  }
  return den > 0 ? num / den : 0;
}

function weightedVar(items, mean, fn = x => x) {
  let num = 0;
  let den = 0;
  for (const it of items) {
    const d = fn(it.t) - mean;
    num += it.count * d * d;
    den += it.count;
  }
  return den > 0 ? num / den : 0;
}

function weibullLogH(t, lnAlpha, beta) {
  const u = beta * (Math.log(t) - lnAlpha);
  if (u > 700) return Infinity;
  if (u < -700) return 0;
  return Math.exp(u);
}

// ═══════════════════════════════════════════════════════════════
// 1. Weibull 2P: F(t) = 1 - exp(-(t/α)^β)
// Ref: Meeker & Escobar (1998), Ch. 3
// ═══════════════════════════════════════════════════════════════
export const Weibull = {
  cdf(t, alpha, beta) {
    if (t <= 0 || alpha <= 0 || beta <= 0) return 0;
    const h = weibullLogH(t, Math.log(alpha), beta);
    return h === Infinity ? 1 : -Math.expm1(-h);
  },
  sf(t, alpha, beta) {
    if (t <= 0 || alpha <= 0 || beta <= 0) return 1;
    const h = weibullLogH(t, Math.log(alpha), beta);
    return h === Infinity ? 0 : Math.exp(-h);
  },
  pdf(t, alpha, beta) {
    if (t <= 0 || alpha <= 0 || beta <= 0) return 0;
    const lnAlpha = Math.log(alpha);
    const lnz = Math.log(t) - lnAlpha;
    const u = beta * lnz;
    if (u > 700) return 0;
    const h = u < -700 ? 0 : Math.exp(u);
    const logPdf = Math.log(beta) - lnAlpha + (beta - 1) * lnz - h;
    if (logPdf < -745) return 0;
    return Math.exp(logPdf);
  },
  hf(t, alpha, beta) {
    if (t <= 0 || alpha <= 0 || beta <= 0) return 0;
    const lnAlpha = Math.log(alpha);
    const logH = Math.log(beta) - lnAlpha + (beta - 1) * (Math.log(t) - lnAlpha);
    if (logH > 700) return Infinity;
    if (logH < -745) return 0;
    return Math.exp(logH);
  },
  quantile(p, alpha, beta) {
    if (p <= 0) return 0;
    if (p >= 1) return Infinity;
    return alpha * Math.pow(-Math.log1p(-p), 1 / beta);
  },
  mttf(alpha, beta) {
    return alpha * gamma(1 + 1 / beta);
  },
  median(alpha, beta) {
    return alpha * Math.pow(Math.LN2, 1 / beta);
  },
  logLikelihood(obs, alpha, beta) {
    if (!Number.isFinite(alpha) || !Number.isFinite(beta) || alpha <= 0 || beta <= 0) {
      return -Infinity;
    }
    const lnAlpha = Math.log(alpha);
    const lnBeta = Math.log(beta);
    let ll = 0;

    for (let i = 0; i < obs.length; i++) {
      const { type, start, end, count } = obs[i];
      if (type === 'exact') {
        if (start <= 0) return -Infinity;
        const lnz = Math.log(start) - lnAlpha;
        const u = beta * lnz;
        if (u > 700) return -Infinity;
        const h = u < -700 ? 0 : Math.exp(u);
        ll += count * (lnBeta - lnAlpha + (beta - 1) * lnz - h);
      } else if (type === 'right') {
        const h = weibullLogH(start, lnAlpha, beta);
        if (h === Infinity) return -Infinity;
        ll -= count * h;
      } else if (type === 'left') {
        const h = weibullLogH(end, lnAlpha, beta);
        ll += count * log1mExpNeg(h);
      } else {
        // interval: [start, end]
        const h1 = start <= 0 ? 0 : weibullLogH(start, lnAlpha, beta);
        const h2 = weibullLogH(end, lnAlpha, beta);
        if (h1 === Infinity) return -Infinity;
        const dh = h2 - h1;
        if (dh <= 0) {
          ll += count * Math.log(MIN_PROB);
        } else {
          ll += count * (-h1 + log1mExpNeg(dh));
        }
      }
      if (!Number.isFinite(ll)) return -Infinity;
    }
    return ll;
  },
  negLL(obs) {
    return (x) => {
      if (x[0] > 50 || x[0] < -50 || x[1] > 10 || x[1] < -10) return 1e30;
      const alpha = Math.exp(x[0]);
      const beta = Math.exp(x[1]);
      const ll = Weibull.logLikelihood(obs, alpha, beta);
      return Number.isFinite(ll) ? -ll : 1e30;
    };
  },
};

// ═══════════════════════════════════════════════════════════════
// 2. Lognormal 2P: F(t) = Φ((ln(t) - μ) / σ)
// Ref: Meeker & Escobar (1998), Ch. 5
// ═══════════════════════════════════════════════════════════════
export const Lognormal = {
  cdf(t, mu, sigma) {
    if (t <= 0 || sigma <= 0) return 0;
    return normalCDF((Math.log(t) - mu) / sigma);
  },
  sf(t, mu, sigma) {
    if (t <= 0 || sigma <= 0) return 1;
    return normalSF((Math.log(t) - mu) / sigma);
  },
  pdf(t, mu, sigma) {
    if (t <= 0 || sigma <= 0) return 0;
    const z = (Math.log(t) - mu) / sigma;
    return normalPDF(z) / (t * sigma);
  },
  hf(t, mu, sigma) {
    const s = Lognormal.sf(t, mu, sigma);
    return s > 1e-300 ? Lognormal.pdf(t, mu, sigma) / s : 0;
  },
  quantile(p, mu, sigma) {
    if (p <= 0) return 0;
    if (p >= 1) return Infinity;
    return Math.exp(mu + sigma * normalPPF(p));
  },
  mttf(mu, sigma) {
    return Math.exp(mu + 0.5 * sigma * sigma);
  },
  median(mu) {
    return Math.exp(mu);
  },
  logLikelihood(obs, mu, sigma) {
    if (!Number.isFinite(mu) || !Number.isFinite(sigma) || sigma <= 0) return -Infinity;
    const lnSigma = Math.log(sigma);
    let ll = 0;

    for (let i = 0; i < obs.length; i++) {
      const { type, start, end, count } = obs[i];
      if (type === 'exact') {
        if (start <= 0) return -Infinity;
        const lnT = Math.log(start);
        const z = (lnT - mu) / sigma;
        ll += count * (-lnT - lnSigma - 0.5 * (LOG2PI + z * z));
      } else if (type === 'right') {
        const z = (Math.log(start) - mu) / sigma;
        ll += count * logSafe(normalSF(z));
      } else if (type === 'left') {
        const z = (Math.log(end) - mu) / sigma;
        ll += count * logSafe(normalCDF(z));
      } else {
        const z1 = (Math.log(start) - mu) / sigma;
        const z2 = (Math.log(end) - mu) / sigma;
        const p = z1 > 0
          ? normalSF(z1) - normalSF(z2)
          : normalCDF(z2) - normalCDF(z1);
        ll += count * logSafe(p);
      }
      if (!Number.isFinite(ll)) return -Infinity;
    }
    return ll;
  },
  negLL(obs) {
    return (x) => {
      if (x[1] > 10 || x[1] < -15) return 1e30;
      const mu = x[0];
      const sigma = Math.exp(x[1]);
      const ll = Lognormal.logLikelihood(obs, mu, sigma);
      return Number.isFinite(ll) ? -ll : 1e30;
    };
  },
};

// ═══════════════════════════════════════════════════════════════
// 3. Normal 2P: F(t) = Φ((t - μ) / σ)
// Ref: Meeker & Escobar (1998), Ch. 4
// ═══════════════════════════════════════════════════════════════
export const Normal = {
  cdf(t, mu, sigma) {
    if (sigma <= 0) return 0;
    return normalCDF((t - mu) / sigma);
  },
  sf(t, mu, sigma) {
    if (sigma <= 0) return 1;
    return normalSF((t - mu) / sigma);
  },
  pdf(t, mu, sigma) {
    if (sigma <= 0) return 0;
    return normalPDF((t - mu) / sigma) / sigma;
  },
  hf(t, mu, sigma) {
    const s = Normal.sf(t, mu, sigma);
    return s > 1e-300 ? Normal.pdf(t, mu, sigma) / s : 0;
  },
  quantile(p, mu, sigma) {
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    return mu + sigma * normalPPF(p);
  },
  mttf(mu) {
    return mu;
  },
  median(mu) {
    return mu;
  },
  logLikelihood(obs, mu, sigma) {
    if (!Number.isFinite(mu) || !Number.isFinite(sigma) || sigma <= 0) return -Infinity;
    const lnSigma = Math.log(sigma);
    let ll = 0;

    for (let i = 0; i < obs.length; i++) {
      const { type, start, end, count } = obs[i];
      if (type === 'exact') {
        const z = (start - mu) / sigma;
        ll += count * (-lnSigma - 0.5 * (LOG2PI + z * z));
      } else if (type === 'right') {
        const z = (start - mu) / sigma;
        ll += count * logSafe(normalSF(z));
      } else if (type === 'left') {
        const z = (end - mu) / sigma;
        ll += count * logSafe(normalCDF(z));
      } else {
        const z1 = (start - mu) / sigma;
        const z2 = (end - mu) / sigma;
        const p = z1 > 0
          ? normalSF(z1) - normalSF(z2)
          : normalCDF(z2) - normalCDF(z1);
        ll += count * logSafe(p);
      }
      if (!Number.isFinite(ll)) return -Infinity;
    }
    return ll;
  },
  negLL(obs) {
    return (x) => {
      if (x[1] > 20 || x[1] < -15) return 1e30;
      const mu = x[0];
      const sigma = Math.exp(x[1]);
      const ll = Normal.logLikelihood(obs, mu, sigma);
      return Number.isFinite(ll) ? -ll : 1e30;
    };
  },
};

// ═══════════════════════════════════════════════════════════════
// 4. Exponential 1P: F(t) = 1 - exp(-λt)
// Ref: Meeker & Escobar (1998), Ch. 4
// ═══════════════════════════════════════════════════════════════
export const Exponential = {
  cdf(t, lambda) {
    if (t <= 0 || lambda <= 0) return 0;
    return -Math.expm1(-lambda * t);
  },
  sf(t, lambda) {
    if (t <= 0 || lambda <= 0) return 1;
    return Math.exp(-lambda * t);
  },
  pdf(t, lambda) {
    if (t <= 0 || lambda <= 0) return 0;
    return lambda * Math.exp(-lambda * t);
  },
  hf(_t, lambda) {
    return lambda;
  },
  quantile(p, lambda) {
    if (p <= 0) return 0;
    if (p >= 1) return Infinity;
    return -Math.log1p(-p) / lambda;
  },
  mttf(lambda) {
    return 1 / lambda;
  },
  median(lambda) {
    return Math.LN2 / lambda;
  },
  logLikelihood(obs, lambda) {
    if (!Number.isFinite(lambda) || lambda <= 0) return -Infinity;
    const lnLambda = Math.log(lambda);
    let ll = 0;

    for (let i = 0; i < obs.length; i++) {
      const { type, start, end, count } = obs[i];
      if (type === 'exact') {
        if (start <= 0) return -Infinity;
        ll += count * (lnLambda - lambda * start);
      } else if (type === 'right') {
        ll -= count * lambda * start;
      } else if (type === 'left') {
        ll += count * log1mExpNeg(lambda * end);
      } else {
        ll += count * (-lambda * start + log1mExpNeg(lambda * (end - start)));
      }
      if (!Number.isFinite(ll)) return -Infinity;
    }
    return ll;
  },
  negLL(obs) {
    return (x) => {
      if (x[0] > 30 || x[0] < -40) return 1e30;
      const lambda = Math.exp(x[0]);
      const ll = Exponential.logLikelihood(obs, lambda);
      return Number.isFinite(ll) ? -ll : 1e30;
    };
  },
};

// ═══════════════════════════════════════════════════════════════
// 5. Weibull Mixture (2-component, 5P):
//    F(t) = p * F1(t; α1, β1) + (1 - p) * F2(t; α2, β2)
// Ref: ReliaSoft Weibull++ v21 Reference Manual (Mixed Weibull)
// ═══════════════════════════════════════════════════════════════
export const WeibullMixture = {
  cdf(t, p, alpha1, beta1, alpha2, beta2) {
    if (t <= 0) return 0;
    return p * Weibull.cdf(t, alpha1, beta1) + (1 - p) * Weibull.cdf(t, alpha2, beta2);
  },
  sf(t, p, alpha1, beta1, alpha2, beta2) {
    if (t <= 0) return 1;
    return p * Weibull.sf(t, alpha1, beta1) + (1 - p) * Weibull.sf(t, alpha2, beta2);
  },
  pdf(t, p, alpha1, beta1, alpha2, beta2) {
    if (t <= 0) return 0;
    return p * Weibull.pdf(t, alpha1, beta1) + (1 - p) * Weibull.pdf(t, alpha2, beta2);
  },
  hf(t, p, alpha1, beta1, alpha2, beta2) {
    const s = WeibullMixture.sf(t, p, alpha1, beta1, alpha2, beta2);
    return s > 1e-15 ? WeibullMixture.pdf(t, p, alpha1, beta1, alpha2, beta2) / s : 0;
  },
  mttf(p, alpha1, beta1, alpha2, beta2) {
    return p * Weibull.mttf(alpha1, beta1) + (1 - p) * Weibull.mttf(alpha2, beta2);
  },
  median(p, alpha1, beta1, alpha2, beta2) {
    return WeibullMixture.quantile(0.5, p, alpha1, beta1, alpha2, beta2);
  },
  quantile(q, p, alpha1, beta1, alpha2, beta2) {
    if (q <= 0) return 0;
    if (q >= 1) return Infinity;
    const minBeta = Math.max(0.05, Math.min(beta1, beta2));
    const maxAlpha = Math.max(alpha1, alpha2);
    let hi = maxAlpha * Math.pow(-Math.log1p(-q), 1 / minBeta) * 2;
    hi = Math.max(hi, maxAlpha * 2, 1e-3);
    while (WeibullMixture.cdf(hi, p, alpha1, beta1, alpha2, beta2) < q && hi < 1e18) {
      hi *= 2;
    }
    const root = brentq(
      t => WeibullMixture.cdf(t, p, alpha1, beta1, alpha2, beta2) - q,
      0,
      hi,
      1e-10,
      200
    );
    return root ?? NaN;
  },
  logLikelihood(obs, p, alpha1, beta1, alpha2, beta2) {
    if (
      !Number.isFinite(p) || p <= 0 || p >= 1 ||
      alpha1 <= 0 || beta1 <= 0 || alpha2 <= 0 || beta2 <= 0
    ) {
      return -Infinity;
    }
    let ll = 0;
    for (let i = 0; i < obs.length; i++) {
      const { type, start, end, count } = obs[i];
      if (type === 'exact') {
        ll += count * logSafe(WeibullMixture.pdf(start, p, alpha1, beta1, alpha2, beta2));
      } else if (type === 'right') {
        ll += count * logSafe(WeibullMixture.sf(start, p, alpha1, beta1, alpha2, beta2));
      } else if (type === 'left') {
        ll += count * logSafe(WeibullMixture.cdf(end, p, alpha1, beta1, alpha2, beta2));
      } else {
        const diff =
          WeibullMixture.cdf(end, p, alpha1, beta1, alpha2, beta2) -
          WeibullMixture.cdf(start, p, alpha1, beta1, alpha2, beta2);
        ll += count * logSafe(diff);
      }
      if (!Number.isFinite(ll)) return -Infinity;
    }
    return ll;
  },
  negLL(obs) {
    return (x) => {
      // logit(p) 경계 보호, shape/scale 범위 보호
      if (Math.abs(x[0]) > 10) return 1e30;
      if (x[2] < -4 || x[2] > 4 || x[4] < -4 || x[4] > 4) return 1e30;
      if (Math.abs(x[1]) > 40 || Math.abs(x[3]) > 40) return 1e30;
      const p = 1 / (1 + Math.exp(-x[0]));
      const alpha1 = Math.exp(x[1]);
      const beta1 = Math.exp(x[2]);
      const alpha2 = Math.exp(x[3]);
      const beta2 = Math.exp(x[4]);
      const ll = WeibullMixture.logLikelihood(obs, p, alpha1, beta1, alpha2, beta2);
      return Number.isFinite(ll) ? -ll : 1e30;
    };
  },
};

/**
 * AICc (소표본 보정 아카이케 정보 기준)
 * Ref: Burnham & Anderson (2002), Eq. 2.4
 * AICc = -2*LL + 2k + 2k(k+1)/(n-k-1)
 */
export function computeAICc(ll, k, n) {
  if (n - k - 1 <= 0) return Infinity;
  const aic = -2 * ll + 2 * k;
  const corr = (2 * k * (k + 1)) / (n - k - 1);
  return aic + corr;
}

/**
 * BIC (베이지안 정보 기준)
 */
export function computeBIC(ll, k, n) {
  return -2 * ll + k * Math.log(Math.max(n, 1));
}

/**
 * Weibull 형상모수 β 공학적 해석
 */
export function interpretBeta(beta) {
  if (beta < 0.9) {
    return {
      type: 'infant',
      label: '초기 고장 (Infant Mortality)',
      message: `β = ${beta.toFixed(3)} (< 1): 고장률이 시간에 따라 감소합니다. 제조 결함·초기 조립 불량 가능성이 높으므로 Burn-in(에이징) 선별 및 공정 품질 점검이 효과적입니다.`,
    };
  }
  if (beta <= 1.1) {
    return {
      type: 'random',
      label: '우발 고장 (Random Failure)',
      message: `β = ${beta.toFixed(3)} (≈ 1): 고장률이 시간에 무관하게 거의 일정합니다(지수분포와 유사). 외부 충격·과전압 등 무작위 스트레스 관리가 핵심입니다.`,
    };
  }
  return {
    type: 'wearout',
    label: '마모 고장 (Wear-out Failure)',
    message: `β = ${beta.toFixed(3)} (> 1): 고장률이 시간에 따라 증가합니다. 열화·피로·마모에 의한 수명 한계이므로 예방 교체 주기 설정 및 내구성 설계 개선이 효과적입니다.`,
  };
}

/**
 * 분포별 초기값 추정 헬퍼
 */
export function getInitialParams(distName, obs) {
  const { failures, censored } = extractRepresentativeTimes(obs);
  const pool = failures.length > 0 ? failures : censored;
  const meanLog = weightedMean(pool, t => Math.log(Math.max(t, 1e-12)));
  const varLog = Math.max(weightedVar(pool, meanLog, t => Math.log(Math.max(t, 1e-12))), 0.04);
  const stdLog = Math.sqrt(varLog);
  const meanLin = Math.max(weightedMean(pool, t => t), 1e-6);
  const stdLin = Math.max(Math.sqrt(weightedVar(pool, meanLin, t => t)), meanLin * 0.25);

  // 총 시간 & 고장 수 (지수 초기값 + 고중단율 누적고장률 초기값)
  let totalF = 0;
  let totalCensored = 0;
  let totalT = 0;
  for (const row of obs) {
    if (row.type === 'right') {
      totalCensored += row.count;
      totalT += row.count * row.start;
    } else if (row.type === 'exact') {
      totalF += row.count;
      totalT += row.count * row.start;
    } else if (row.type === 'left') {
      totalF += row.count;
      totalT += row.count * 0.5 * row.end;
    } else {
      totalF += row.count;
      totalT += row.count * 0.5 * (row.start + row.end);
    }
  }
  const totalN = totalF + totalCensored;
  const pHat = totalN > 0 ? Math.min(Math.max(totalF / totalN, 1e-9), 0.99) : 0.5;
  const tRef = totalT > 0 && totalN > 0 ? totalT / totalN : meanLin;
  const lambdaInit = totalT > 0 && totalF > 0 ? totalF / totalT : 1 / meanLin;

  switch (distName) {
    case 'weibull': {
      // Moment approximation from log-times: std(ln T) ≈ π / (√6 β)
      const betaMom = Math.min(Math.max((Math.PI / Math.sqrt(6)) / stdLog, 0.3), 10);
      const alphaMom = Math.exp(meanLog + 0.5772156649 / betaMom);
      const weibSeeds = [
        [Math.log(alphaMom), Math.log(betaMom)],
        [Math.log(Math.exp(meanLog)), Math.log(1.0)],
        [Math.log(meanLin), Math.log(2.0)],
      ];
      if (totalCensored > totalF && totalF > 0) {
        const expAlpha = Math.max(1 / lambdaInit, meanLin);
        weibSeeds.push([Math.log(expAlpha), Math.log(1.0)]);
        const negLogS = -Math.log1p(-pHat);
        for (const b of [1.5, 2.0, 2.5]) {
          const aEst = tRef / Math.pow(negLogS, 1 / b);
          if (Number.isFinite(aEst) && aEst > 0) {
            weibSeeds.push([Math.log(aEst), Math.log(b)]);
          }
        }
      }
      return weibSeeds;
    }
    case 'lognormal': {
      const lnSeeds = [
        [meanLog, Math.log(stdLog)],
        [meanLog, Math.log(Math.max(stdLog * 0.5, 0.1))],
        [meanLog, Math.log(stdLog * 1.5)],
      ];
      if (totalCensored > totalF && totalF > 0) {
        const zP = normalPPF(pHat);
        const logTRef = Math.log(Math.max(tRef, 1e-6));
        for (const s of [0.6, 1.0, 1.5]) {
          const muEst = logTRef - s * zP;
          if (Number.isFinite(muEst)) {
            lnSeeds.push([muEst, Math.log(s)]);
          }
        }
      }
      return lnSeeds;
    }
    case 'normal':
      return [
        [meanLin, Math.log(stdLin)],
        [meanLin, Math.log(Math.max(stdLin * 0.5, 1e-4))],
      ];
    case 'exponential':
      return [[Math.log(Math.max(lambdaInit, 1e-15))]];
    default:
      return [];
  }
}

export const DISTRIBUTIONS = {
  weibull: Weibull,
  lognormal: Lognormal,
  normal: Normal,
  exponential: Exponential,
  weibull_mixture: WeibullMixture,
};

// ═══════════════════════════════════════════════════════════════
// 6. Weibull 3-Parameter (Location γ ≥ 0, 최소보증수명)
//    F(t) = 1 - exp(-((t - γ)/α)^β),  t > γ
// Ref: Meeker & Escobar (1998), Section 4.10 & ReliaSoft Weibull++ v21
// ═══════════════════════════════════════════════════════════════
export const Weibull3P = {
  shiftObs(obs, gamma) {
    if (!Number.isFinite(gamma) || gamma < 0) return null;
    const out = [];
    for (let i = 0; i < obs.length; i++) {
      const { type, start, end, count } = obs[i];
      if (type === 'exact') {
        if (start <= gamma) return null;
        out.push({ type: 'exact', start: start - gamma, end: start - gamma, count });
      } else if (type === 'right') {
        // t <= γ 구간은 생존확률 R(t)=1 (ln R = 0)이므로 우도에 기여하지 않음
        if (start > gamma) {
          out.push({ type: 'right', start: start - gamma, end: Infinity, count });
        }
      } else if (type === 'left') {
        if (end <= gamma) return null;
        out.push({ type: 'left', start: 0, end: end - gamma, count });
      } else {
        if (end <= gamma) return null;
        if (start <= gamma) {
          out.push({ type: 'left', start: 0, end: end - gamma, count });
        } else {
          out.push({ type: 'interval', start: start - gamma, end: end - gamma, count });
        }
      }
    }
    return out;
  },
  cdf(t, alpha, beta, gamma = 0) {
    if (t <= gamma) return 0;
    return Weibull.cdf(t - gamma, alpha, beta);
  },
  sf(t, alpha, beta, gamma = 0) {
    if (t <= gamma) return 1;
    return Weibull.sf(t - gamma, alpha, beta);
  },
  pdf(t, alpha, beta, gamma = 0) {
    if (t <= gamma) return 0;
    return Weibull.pdf(t - gamma, alpha, beta);
  },
  hf(t, alpha, beta, gamma = 0) {
    if (t <= gamma) return 0;
    return Weibull.hf(t - gamma, alpha, beta);
  },
  quantile(p, alpha, beta, gamma = 0) {
    if (p <= 0) return gamma;
    if (p >= 1) return Infinity;
    return gamma + Weibull.quantile(p, alpha, beta);
  },
  mttf(alpha, beta, gamma = 0) {
    return gamma + Weibull.mttf(alpha, beta);
  },
  median(alpha, beta, gamma = 0) {
    return gamma + Weibull.median(alpha, beta);
  },
  logLikelihood(obs, alpha, beta, gamma = 0) {
    if (!Number.isFinite(gamma) || gamma < 0 || alpha <= 0 || beta <= 0) return -Infinity;
    const shifted = Weibull3P.shiftObs(obs, gamma);
    if (!shifted) return -Infinity;
    return Weibull.logLikelihood(shifted, alpha, beta);
  },
};

DISTRIBUTIONS.weibull3p = Weibull3P;
