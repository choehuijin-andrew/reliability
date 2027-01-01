/**
 * special-math.js — 고정밀 특수함수 및 확률분포 라이브러리
 * REA v2.0 (Pure ES Module, Zero external math dependency)
 *
 * Ref: Press et al. (2007), Numerical Recipes, 3rd ed., Ch. 6
 * Ref: Abramowitz & Stegun (1964), Handbook of Mathematical Functions
 * Ref: Acklam, P. J. (2003), An algorithm for computing the inverse normal CDF
 * Ref: Wilson & Hilferty (1931), PNAS 17(12):684-688
 */

const SQRT2PI = Math.sqrt(2 * Math.PI);
const LOG_SQRT2PI = 0.5 * Math.log(2 * Math.PI);
const MAX_ITER = 500;
const EPS = 1e-14;
const TINY = 1e-300;

// Lanczos g=7, n=9 계수 (error < 1e-14 for Re(z) >= 0.5)
const LANCZOS_G = 7;
const LANCZOS_C = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

/**
 * ln(Γ(z)) — Lanczos 근사 + 반사 공식
 * Ref: Numerical Recipes (2007), Eq. 6.1.4
 */
export function logGamma(z) {
  if (z <= 0 && Number.isInteger(z)) return Infinity;
  if (z < 0.5) {
    const sinVal = Math.sin(Math.PI * z);
    if (sinVal === 0) return Infinity;
    return Math.log(Math.PI / Math.abs(sinVal)) - logGamma(1 - z);
  }
  const zm1 = z - 1;
  let x = LANCZOS_C[0];
  for (let i = 1; i < LANCZOS_C.length; i++) {
    x += LANCZOS_C[i] / (zm1 + i);
  }
  const t = zm1 + LANCZOS_G + 0.5;
  return LOG_SQRT2PI + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
}

/**
 * Γ(z) — 감마 함수
 */
export function gamma(z) {
  if (z <= 0 && Number.isInteger(z)) return Infinity;
  if (z < 0.5) {
    const sinVal = Math.sin(Math.PI * z);
    if (sinVal === 0) return Infinity;
    return Math.PI / (sinVal * gamma(1 - z));
  }
  return Math.exp(logGamma(z));
}

/**
 * 급수 전개 기반 P(a, x) (x < a + 1)
 */
function gammaPSeries(a, x) {
  const gln = logGamma(a);
  const maxIter = Math.min(10000, Math.max(MAX_ITER, Math.ceil(a + 20 * Math.sqrt(Math.max(1, a)))));
  let ap = a;
  let sum = 1 / a;
  let del = sum;
  for (let n = 1; n <= maxIter; n++) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) <= Math.abs(sum) * EPS) break;
  }
  const logVal = -x + a * Math.log(x) - gln;
  if (logVal < -745) return 0;
  return Math.min(1, Math.max(0, sum * Math.exp(logVal)));
}

/**
 * 수정 Lentz 연분수 기반 Q(a, x) (x >= a + 1)
 */
function gammaQCF(a, x) {
  const gln = logGamma(a);
  const maxIter = Math.min(10000, Math.max(MAX_ITER, Math.ceil(a + 20 * Math.sqrt(Math.max(1, a)))));
  let b = x + 1 - a;
  let c = 1 / TINY;
  let d = Math.abs(b) < TINY ? 1 / TINY : 1 / b;
  let h = d;
  for (let i = 1; i <= maxIter; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < TINY) d = TINY;
    c = b + an / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) <= EPS) break;
  }
  const logVal = -x + a * Math.log(x) - gln;
  if (logVal < -745) return 0;
  return Math.min(1, Math.max(0, Math.exp(logVal) * h));
}

/**
 * 정규화된 하부 불완전 감마 함수 P(a, x) = γ(a, x) / Γ(a)
 */
export function regularizedGammaP(a, x) {
  if (a <= 0 || Number.isNaN(a) || Number.isNaN(x)) return NaN;
  if (x <= 0) return 0;
  if (!Number.isFinite(x)) return 1;
  if (x < a + 1) return gammaPSeries(a, x);
  return 1 - gammaQCF(a, x);
}

/**
 * 정규화된 상부 불완전 감마 함수 Q(a, x) = Γ(a, x) / Γ(a) = 1 - P(a, x)
 */
export function regularizedGammaQ(a, x) {
  if (a <= 0 || Number.isNaN(a) || Number.isNaN(x)) return NaN;
  if (x <= 0) return 1;
  if (!Number.isFinite(x)) return 0;
  if (x < a + 1) return 1 - gammaPSeries(a, x);
  return gammaQCF(a, x);
}

/**
 * 수정 Lentz 연분수 for Incomplete Beta
 * Ref: Numerical Recipes (2007), betacf, Section 6.4
 */
function betacf(a, b, x) {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= MAX_ITER; m++) {
    const m2 = 2 * m;
    // Even step
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    h *= d * c;

    // Odd step
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;

    if (Math.abs(del - 1) <= EPS) break;
  }
  return h;
}

/**
 * 정규화된 불완전 베타 함수 I_x(a, b)
 * Ref: Numerical Recipes (2007), Section 6.4
 */
export function regularizedBeta(x, a, b) {
  if (Number.isNaN(x) || a <= 0 || b <= 0) return NaN;
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  // 대칭 변환으로 수렴 가속
  if (x > (a + 1) / (a + b + 2)) {
    return 1 - regularizedBeta(1 - x, b, a);
  }

  const logBt =
    logGamma(a + b) -
    logGamma(a) -
    logGamma(b) +
    a * Math.log(x) +
    b * Math.log(1 - x);
  if (logBt < -745) return 0;
  const bt = Math.exp(logBt);
  return Math.min(1, Math.max(0, (bt * betacf(a, b, x)) / a));
}

/**
 * 표준정규분포 PDF φ(x)
 */
export function normalPDF(x) {
  const z2 = 0.5 * x * x;
  if (z2 > 745) return 0;
  return Math.exp(-z2) / SQRT2PI;
}

/**
 * 표준정규분포 CDF Φ(x) — 꼬리 상쇄 오차 방지
 */
export function normalCDF(x) {
  if (Number.isNaN(x)) return NaN;
  if (x === 0) return 0.5;
  if (x > 0) {
    if (x > 38) return 1;
    return 0.5 * (1 + regularizedGammaP(0.5, 0.5 * x * x));
  }
  if (x < -38) return 0;
  return 0.5 * regularizedGammaQ(0.5, 0.5 * x * x);
}

/**
 * 표준정규분포 생존함수 SF(x) = 1 - Φ(x) = Φ(-x)
 */
export function normalSF(x) {
  return normalCDF(-x);
}

/**
 * 표준정규분포 역 CDF Φ⁻¹(p) — Acklam 근사 + 2회 Newton-Halley 보정
 * Accuracy < 1e-14
 */
export function normalPPF(p) {
  if (Number.isNaN(p) || p < 0 || p > 1) return NaN;
  if (p === 0) return -Infinity;
  if (p === 1) return Infinity;
  if (p === 0.5) return 0;

  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1,
    2.445134137142996, 3.754408661907416,
  ];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let x;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    x = ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
        (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
         ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }

  // Halley 정밀화 2회 (tail 정확도 극대화)
  for (let i = 0; i < 2; i++) {
    const err = (p <= 0.5)
      ? normalCDF(x) - p
      : (1 - p) - normalSF(x);
    const pdf = normalPDF(x);
    if (pdf < TINY) break;
    const u = err / pdf;
    x -= u / (1 + 0.5 * x * u);
  }
  return x;
}

/**
 * 카이제곱 분포 CDF F(x; df)
 */
export function chi2CDF(x, df) {
  if (df <= 0 || Number.isNaN(x) || Number.isNaN(df)) return NaN;
  if (x <= 0) return 0;
  return regularizedGammaP(df / 2, x / 2);
}

/**
 * 카이제곱 분포 PDF f(x; df)
 */
export function chi2PDF(x, df) {
  if (x <= 0 || df <= 0) return 0;
  const k = df / 2;
  const logVal = (k - 1) * Math.log(x) - x / 2 - k * Math.LN2 - logGamma(k);
  if (logVal < -745) return 0;
  return Math.exp(logVal);
}

/**
 * 카이제곱 분포 역 CDF χ²⁻¹(p; df)
 * df === 2 는 닫힌 해(-2 ln(1-p)) 사용
 * 일반 df 는 Wilson-Hilferty 초기값 + safeguarded Newton-Raphson
 */
export function chi2PPF(p, df) {
  if (df <= 0 || Number.isNaN(p) || p < 0 || p > 1) return NaN;
  if (p === 0) return 0;
  if (p === 1) return Infinity;
  if (df === 2) return -2 * Math.log(1 - p);

  // Wilson-Hilferty 초기값
  const z = normalPPF(p);
  const w = 2 / (9 * df);
  const cube = Math.max(0.01, 1 - w + z * Math.sqrt(w));
  let x = Math.max(1e-8, df * cube * cube * cube);

  // 브래킷 설정 (상단 꼬리에서는 Q(a, x) 기반 비교로 소거 오차 회피)
  const isUpper = p > 0.5;
  const qTarget = 1 - p;
  let lo = 0;
  let hi = Math.max(x * 2, df + 10);
  while ((isUpper ? regularizedGammaQ(df / 2, hi / 2) > qTarget : chi2CDF(hi, df) < p) && hi < 1e12) hi *= 2;

  for (let iter = 0; iter < 120; iter++) {
    const f = isUpper ? (qTarget - regularizedGammaQ(df / 2, x / 2)) : (chi2CDF(x, df) - p);
    const tolF = isUpper ? 1e-14 * Math.max(1e-14, qTarget) : 1e-14 * Math.max(1e-14, p);
    if (Math.abs(f) <= tolF) return x;
    if (f < 0) lo = x;
    else hi = x;

    const dfx = chi2PDF(x, df);
    let xNew = dfx > TINY ? x - f / dfx : 0.5 * (lo + hi);
    if (xNew <= lo || xNew >= hi || !Number.isFinite(xNew)) {
      xNew = 0.5 * (lo + hi);
    }
    if (Math.abs(xNew - x) <= 1e-12 * Math.max(1e-30, Math.abs(x))) return xNew;
    x = xNew;
  }
  return x;
}

/**
 * 이항분포 PMF P(X = k | n, p)
 */
export function binomialPMF(k, n, p) {
  const kf = Math.floor(k);
  if (n < 0 || kf < 0 || kf > n || p < 0 || p > 1) return 0;
  if (p === 0) return kf === 0 ? 1 : 0;
  if (p === 1) return kf === n ? 1 : 0;
  const logProb =
    logGamma(n + 1) -
    logGamma(kf + 1) -
    logGamma(n - kf + 1) +
    kf * Math.log(p) +
    (n - kf) * Math.log(1 - p);
  if (logProb < -745) return 0;
  return Math.exp(logProb);
}

/**
 * 이항분포 CDF P(X <= k | n, p) — 불완전 베타 함수 기반 O(1) 정밀 계산
 * Ref: Press et al. (2007), Eq. 6.4.8 — I_{1-p}(n-k, k+1)
 */
export function binomialCDF(k, n, p) {
  if (Number.isNaN(k) || Number.isNaN(n) || Number.isNaN(p)) return NaN;
  if (p < 0 || p > 1 || n < 0) return NaN;
  const kf = Math.floor(k);
  if (kf < 0) return 0;
  if (kf >= n) return 1;
  if (p === 0) return 1;
  if (p === 1) return kf >= n ? 1 : 0;
  return regularizedBeta(1 - p, n - kf, kf + 1);
}

/**
 * 포아송 분포 CDF P(X <= k | λ) = Q(floor(k)+1, λ)
 */
export function poissonCDF(k, lambda) {
  if (Number.isNaN(k) || Number.isNaN(lambda) || lambda < 0) return NaN;
  const kf = Math.floor(k);
  if (kf < 0) return 0;
  if (lambda === 0) return 1;
  return regularizedGammaQ(kf + 1, lambda);
}

/**
 * Fisher-Snedecor F-분포 CDF F(x; df1, df2)
 */
export function fCDF(x, df1, df2) {
  if (df1 <= 0 || df2 <= 0 || Number.isNaN(x)) return NaN;
  if (x <= 0) return 0;
  if (!Number.isFinite(x)) return 1;
  const z = (df1 * x) / (df1 * x + df2);
  return regularizedBeta(z, 0.5 * df1, 0.5 * df2);
}

/**
 * Fisher-Snedecor F-분포 생존함수(우측 p-value) S(x; df1, df2) = P(F >= x)
 */
export function fSF(x, df1, df2) {
  if (df1 <= 0 || df2 <= 0 || Number.isNaN(x)) return NaN;
  if (x <= 0) return 1;
  if (!Number.isFinite(x)) return 0;
  const z = df2 / (df2 + df1 * x);
  return regularizedBeta(z, 0.5 * df2, 0.5 * df1);
}

/**
 * Student-t 분포 CDF F(t; df)
 */
export function tCDF(t, df) {
  if (df <= 0 || Number.isNaN(t)) return NaN;
  if (t === 0) return 0.5;
  const x = df / (df + t * t);
  const ib = regularizedBeta(x, 0.5 * df, 0.5);
  return t > 0 ? 1 - 0.5 * ib : 0.5 * ib;
}

/**
 * Student-t 분포 역 CDF t⁻¹(p; df)
 */
export function tPPF(p, df) {
  if (df <= 0 || Number.isNaN(p) || p < 0 || p > 1) return NaN;
  if (p === 0) return -Infinity;
  if (p === 1) return Infinity;
  if (p === 0.5) return 0;

  const sign = p < 0.5 ? -1 : 1;
  const pUpper = p < 0.5 ? 1 - p : p;

  // 정규 근사 초기값 + Cornish-Fisher 1차 보정
  const z = normalPPF(pUpper);
  let t = z + (z * z * z + z) / (4 * df);

  // 단조 브래킷 탐색 (상단 꼬리 qUpper = 1 - pUpper 직접 비교로 소거 오차 회피)
  const qUpper = 1 - pUpper;
  let lo = 0;
  let hi = Math.max(t * 2, 2);
  while (0.5 * regularizedBeta(df / (df + hi * hi), 0.5 * df, 0.5) > qUpper && hi < 1e9) hi *= 2;

  for (let i = 0; i < 120; i++) {
    const mid = 0.5 * (lo + hi);
    const tail = 0.5 * regularizedBeta(df / (df + mid * mid), 0.5 * df, 0.5);
    const f = qUpper - tail;
    if (Math.abs(f) <= 1e-14 * Math.max(1e-14, qUpper) || (hi - lo) <= 1e-12 * Math.max(1e-12, mid)) {
      t = mid;
      break;
    }
    if (f < 0) lo = mid;
    else hi = mid;
    t = mid;
  }
  return sign * t;
}
