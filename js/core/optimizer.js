/**
 * optimizer.js — 수치 최적화, 근 탐색 및 선형대수 엔진
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: Nocedal & Wright (2006), Numerical Optimization, Springer, Ch. 6 & Ch. 8
 * Ref: Nelder & Mead (1965), CompJ 7(4):308-313
 * Ref: Brent (1973), Algorithms for Minimization without Derivatives, Ch. 4
 */

const DEFAULT_FINITE_GUARD = 1e30;

function isFiniteVal(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * 행렬-벡터 곱 (M @ v)
 */
export function matVec(M, v) {
  const rows = M.length;
  const cols = v.length;
  const out = new Array(rows).fill(0);
  for (let i = 0; i < rows; i++) {
    let s = 0;
    for (let j = 0; j < cols; j++) s += M[i][j] * v[j];
    out[i] = s;
  }
  return out;
}

/**
 * 행렬 전치 (M^T)
 */
export function matTranspose(M) {
  const rows = M.length;
  const cols = M[0].length;
  const T = Array.from({ length: cols }, () => new Array(rows).fill(0));
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) T[j][i] = M[i][j];
  }
  return T;
}

/**
 * 행렬 곱 (A @ B)
 */
export function matMul(A, B) {
  const m = A.length;
  const kLen = A[0].length;
  const n = B[0].length;
  const C = Array.from({ length: m }, () => new Array(n).fill(0));
  for (let i = 0; i < m; i++) {
    for (let k = 0; k < kLen; k++) {
      const aik = A[i][k];
      if (aik === 0) continue;
      for (let j = 0; j < n; j++) {
        C[i][j] += aik * B[k][j];
      }
    }
  }
  return C;
}

/**
 * Gauss-Jordan 부분 피벗 역행렬 (N × N)
 */
export function invMatrix(M) {
  const n = M.length;
  if (n === 0) return null;
  const A = M.map(row => row.slice());
  const I = Array.from({ length: n }, (_, i) => {
    const r = new Array(n).fill(0);
    r[i] = 1;
    return r;
  });

  for (let i = 0; i < n; i++) {
    let maxRow = i;
    let maxVal = Math.abs(A[i][i]);
    for (let r = i + 1; r < n; r++) {
      const v = Math.abs(A[r][i]);
      if (v > maxVal) {
        maxVal = v;
        maxRow = r;
      }
    }
    if (!isFiniteVal(maxVal) || maxVal < 1e-18) return null;

    if (maxRow !== i) {
      [A[i], A[maxRow]] = [A[maxRow], A[i]];
      [I[i], I[maxRow]] = [I[maxRow], I[i]];
    }

    const pivot = A[i][i];
    for (let j = 0; j < n; j++) {
      A[i][j] /= pivot;
      I[i][j] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const factor = A[r][i];
      if (factor === 0) continue;
      for (let j = 0; j < n; j++) {
        A[r][j] -= factor * A[i][j];
        I[r][j] -= factor * I[i][j];
      }
    }
  }
  return I;
}

/**
 * Gauss 부분 피벗 선형 연립방정식 풀이 (A @ x = b)
 */
export function solveLinear(A, b) {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let i = 0; i < n; i++) {
    let maxRow = i;
    let maxVal = Math.abs(M[i][i]);
    for (let r = i + 1; r < n; r++) {
      const v = Math.abs(M[r][i]);
      if (v > maxVal) {
        maxVal = v;
        maxRow = r;
      }
    }
    if (!isFiniteVal(maxVal) || maxVal < 1e-18) return null;
    if (maxRow !== i) [M[i], M[maxRow]] = [M[maxRow], M[i]];

    const pivot = M[i][i];
    for (let r = i + 1; r < n; r++) {
      const factor = M[r][i] / pivot;
      for (let j = i; j <= n; j++) {
        M[r][j] -= factor * M[i][j];
      }
    }
  }

  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
    x[i] = s / M[i][i];
  }
  return x;
}

/**
 * 일반 N × N 하삼각 Cholesky 분해 (A = L @ L^T)
 * 양의 반정치(PSD)가 아니면 null 반환
 */
export function cholesky(A) {
  const n = A.length;
  const maxDiag = Math.max(1, ...A.map((r, idx) => Math.abs(r[idx] || 0)));
  const L = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = 0;
      for (let k = 0; k < j; k++) s += L[i][k] * L[j][k];
      if (i === j) {
        const val = A[i][i] - s;
        if (val < -1e-12 * maxDiag || Number.isNaN(val)) return null;
        L[i][j] = Math.sqrt(Math.max(val, 0));
      } else {
        if (L[j][j] === 0) {
          L[i][j] = 0;
        } else {
          L[i][j] = (A[i][j] - s) / L[j][j];
        }
      }
    }
  }
  return L;
}

/**
 * 대칭 중앙차분 기울기 벡터 (O(h²))
 */
export function centralGradient(f, x, relEps = 1e-6) {
  const n = x.length;
  const g = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const h = relEps * Math.max(1, Math.abs(x[i]));
    const xp = x.slice();
    const xm = x.slice();
    xp[i] += h;
    xm[i] -= h;
    const fp = f(xp);
    const fm = f(xm);
    if (!isFiniteVal(fp) || !isFiniteVal(fm)) {
      g[i] = NaN;
    } else {
      g[i] = (fp - fm) / (2 * h);
    }
  }
  return g;
}

/**
 * 대칭 중앙차분 Hessian 행렬 (O(h²))
 * Ref: Nocedal & Wright (2006), Ch. 8
 */
export function centralHessian(f, x, relEps = 1e-4) {
  const n = x.length;
  const H = Array.from({ length: n }, () => new Array(n).fill(0));
  const f0 = f(x);
  const hs = x.map(xi => relEps * Math.max(1, Math.abs(xi)));

  for (let i = 0; i < n; i++) {
    const hi = hs[i];
    const xp = x.slice();
    const xm = x.slice();
    xp[i] += hi;
    xm[i] -= hi;
    H[i][i] = (f(xp) - 2 * f0 + f(xm)) / (hi * hi);

    for (let j = i + 1; j < n; j++) {
      const hj = hs[j];
      const xpp = x.slice();
      const xpm = x.slice();
      const xmp = x.slice();
      const xmm = x.slice();
      xpp[i] += hi; xpp[j] += hj;
      xpm[i] += hi; xpm[j] -= hj;
      xmp[i] -= hi; xmp[j] += hj;
      xmm[i] -= hi; xmm[j] -= hj;
      const hij = (f(xpp) - f(xpm) - f(xmp) + f(xmm)) / (4 * hi * hj);
      H[i][j] = hij;
      H[j][i] = hij;
    }
  }
  return H;
}

/**
 * BFGS 준뉴턴 최소화 (Armijo 백트래킹 선탐색)
 * Ref: Nocedal & Wright (2006), Algorithm 6.1
 */
export function bfgs(f, x0, options = {}) {
  const maxIter = options.maxIter ?? 500;
  const gTol = options.gTol ?? 1e-8;
  const c1 = 1e-4;
  const n = x0.length;

  let x = x0.slice();
  let fx = f(x);
  if (!isFiniteVal(fx)) {
    return { x, fval: DEFAULT_FINITE_GUARD, iterations: 0, converged: false };
  }

  let grad = centralGradient(f, x);
  if (grad.some(v => !isFiniteVal(v))) {
    return { x, fval: fx, iterations: 0, converged: false };
  }

  // 역 Hessian 근사 H_inv = I
  let Hinv = Array.from({ length: n }, (_, i) => {
    const r = new Array(n).fill(0);
    r[i] = 1;
    return r;
  });

  let converged = false;
  let iter = 0;

  while (iter < maxIter) {
    let gInf = 0;
    for (let i = 0; i < n; i++) gInf = Math.max(gInf, Math.abs(grad[i]));
    if (gInf < gTol) {
      converged = true;
      break;
    }

    // 탐색 방향 p = -Hinv @ grad
    let p = matVec(Hinv, grad).map(v => -v);
    let directional = 0;
    for (let i = 0; i < n; i++) directional += grad[i] * p[i];

    // 하강 방향이 아니면 steepest descent로 리셋
    if (!isFiniteVal(directional) || directional >= 0) {
      Hinv = Array.from({ length: n }, (_, i) => {
        const r = new Array(n).fill(0);
        r[i] = 1;
        return r;
      });
      p = grad.map(v => -v);
      directional = 0;
      for (let i = 0; i < n; i++) directional += grad[i] * p[i];
    }

    // 과도한 스텝 길이 제한
    let pNorm = 0;
    for (let i = 0; i < n; i++) pNorm += p[i] * p[i];
    pNorm = Math.sqrt(pNorm);
    const maxStep = options.maxStep ?? 10;
    if (pNorm > maxStep) {
      const scale = maxStep / pNorm;
      p = p.map(v => v * scale);
      directional *= scale;
    }

    // Armijo 백트래킹
    let alpha = 1.0;
    let xNew = x;
    let fNew = fx;
    let accepted = false;
    for (let ls = 0; ls < 40; ls++) {
      const cand = x.map((xi, i) => xi + alpha * p[i]);
      const fc = f(cand);
      if (isFiniteVal(fc) && fc <= fx + c1 * alpha * directional) {
        xNew = cand;
        fNew = fc;
        accepted = true;
        break;
      }
      alpha *= 0.5;
    }

    if (!accepted) break;

    const s = xNew.map((v, i) => v - x[i]);
    const gradNew = centralGradient(f, xNew);
    if (gradNew.some(v => !isFiniteVal(v))) {
      x = xNew;
      fx = fNew;
      break;
    }

    const y = gradNew.map((v, i) => v - grad[i]);
    let sy = 0;
    for (let i = 0; i < n; i++) sy += s[i] * y[i];

    // BFGS 업데이트 (curvature condition sy > 1e-12)
    if (sy > 1e-12) {
      const rho = 1 / sy;
      // Hinv <- (I - rho s y^T) Hinv (I - rho y s^T) + rho s s^T
      const Hy = matVec(Hinv, y);
      let yHy = 0;
      for (let i = 0; i < n; i++) yHy += y[i] * Hy[i];
      const coef = (1 + rho * yHy) * rho;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          Hinv[i][j] += coef * s[i] * s[j] - rho * (s[i] * Hy[j] + Hy[i] * s[j]);
        }
      }
    }

    x = xNew;
    fx = fNew;
    grad = gradNew;
    iter++;
  }

  return { x, fval: fx, iterations: iter, converged };
}

/**
 * Nelder-Mead Simplex 최소화
 * Ref: Nelder & Mead (1965)
 */
export function nelderMead(f, x0, options = {}) {
  const maxIter = options.maxIter ?? 8000;
  const tolFun = options.tolFun ?? 1e-12;
  const tolX = options.tolX ?? 1e-12;
  const alpha = 1.0;
  const gamma = 2.0;
  const rho = 0.5;
  const sigma = 0.5;

  const n = x0.length;
  let simplex = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const x = x0.slice();
    const step = 0.05 * Math.max(1, Math.abs(x[i]));
    x[i] += step;
    simplex.push(x);
  }

  const safeF = (pt) => {
    const v = f(pt);
    return isFiniteVal(v) ? v : DEFAULT_FINITE_GUARD;
  };

  let fval = simplex.map(safeF);
  let iter = 0;
  let converged = false;

  while (iter < maxIter) {
    const idx = Array.from({ length: n + 1 }, (_, i) => i).sort((a, b) => fval[a] - fval[b]);
    simplex = idx.map(i => simplex[i]);
    fval = idx.map(i => fval[i]);

    const fRange = Math.abs(fval[n] - fval[0]);
    let xRange = 0;
    for (let i = 1; i <= n; i++) {
      for (let j = 0; j < n; j++) {
        xRange = Math.max(xRange, Math.abs(simplex[i][j] - simplex[0][j]));
      }
    }
    if (fRange < tolFun && xRange < tolX) {
      converged = true;
      break;
    }

    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) centroid[j] += simplex[i][j] / n;
    }

    const xWorst = simplex[n];
    const fWorst = fval[n];
    const fBest = fval[0];
    const fSecondWorst = fval[n - 1];

    const xRef = centroid.map((c, j) => c + alpha * (c - xWorst[j]));
    const fRef = safeF(xRef);

    if (fRef < fBest) {
      const xExp = centroid.map((c, j) => c + gamma * (xRef[j] - c));
      const fExp = safeF(xExp);
      if (fExp < fRef) {
        simplex[n] = xExp;
        fval[n] = fExp;
      } else {
        simplex[n] = xRef;
        fval[n] = fRef;
      }
    } else if (fRef < fSecondWorst) {
      simplex[n] = xRef;
      fval[n] = fRef;
    } else if (fRef < fWorst) {
      const xCon = centroid.map((c, j) => c + rho * (xRef[j] - c));
      const fCon = safeF(xCon);
      if (fCon <= fRef) {
        simplex[n] = xCon;
        fval[n] = fCon;
      } else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[0].map((b, j) => b + sigma * (simplex[i][j] - b));
          fval[i] = safeF(simplex[i]);
        }
      }
    } else {
      const xCon = centroid.map((c, j) => c + rho * (xWorst[j] - c));
      const fCon = safeF(xCon);
      if (fCon < fWorst) {
        simplex[n] = xCon;
        fval[n] = fCon;
      } else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[0].map((b, j) => b + sigma * (simplex[i][j] - b));
          fval[i] = safeF(simplex[i]);
        }
      }
    }
    iter++;
  }

  return { x: simplex[0], fval: fval[0], iterations: iter, converged };
}

/**
 * 멀티스타트 전역 최소화: 각 초기값에 BFGS 실행 후 Nelder-Mead 정밀화
 */
export function multiStartMinimize(f, initialGuesses, options = {}) {
  let best = null;
  for (const x0 of initialGuesses) {
    if (!x0 || x0.some(v => !isFiniteVal(v))) continue;
    const rBfgs = bfgs(f, x0, options);
    let cand = rBfgs;
    if (isFiniteVal(rBfgs.fval)) {
      const rNm = nelderMead(f, rBfgs.x, {
        maxIter: options.nmMaxIter ?? 4000,
        tolFun: options.tolFun ?? 1e-12,
        tolX: options.tolX ?? 1e-12,
      });
      if (isFiniteVal(rNm.fval) && rNm.fval < cand.fval) {
        cand = rNm;
      }
    } else {
      const rNm = nelderMead(f, x0, {
        maxIter: options.nmMaxIter ?? 6000,
        tolFun: options.tolFun ?? 1e-12,
        tolX: options.tolX ?? 1e-12,
      });
      if (isFiniteVal(rNm.fval)) cand = rNm;
    }

    if (isFiniteVal(cand.fval) && cand.fval < DEFAULT_FINITE_GUARD / 10) {
      if (!best || cand.fval < best.fval) best = cand;
    }
  }
  return best;
}

/**
 * Brent 근 탐색 (단변수)
 * Ref: Brent (1973), Ch. 4
 */
export function brentq(f, a, b, tol = 1e-11, maxIter = 200) {
  let fa = f(a);
  let fb = f(b);
  if (!isFiniteVal(fa) || !isFiniteVal(fb)) return null;
  if (fa === 0) return a;
  if (fb === 0) return b;
  if (fa * fb > 0) return null;

  if (Math.abs(fa) < Math.abs(fb)) {
    [a, b] = [b, a];
    [fa, fb] = [fb, fa];
  }

  let c = a;
  let fc = fa;
  let d = 0;
  let mflag = true;

  for (let i = 0; i < maxIter; i++) {
    if (fb === 0 || Math.abs(b - a) <= tol * Math.max(1, Math.abs(b))) {
      return b;
    }

    let s;
    if (fa !== fc && fb !== fc) {
      s =
        (a * fb * fc) / ((fa - fb) * (fa - fc)) +
        (b * fa * fc) / ((fb - fa) * (fb - fc)) +
        (c * fa * fb) / ((fc - fa) * (fc - fb));
    } else {
      s = b - (fb * (b - a)) / (fb - fa);
    }

    const lo = (3 * a + b) / 4;
    const hi = b;
    const outsideBracket = (lo < hi) ? (s < lo || s > hi) : (s < hi || s > lo);
    const cond2 = mflag && Math.abs(s - b) >= Math.abs(b - c) / 2;
    const cond3 = !mflag && Math.abs(s - b) >= Math.abs(c - d) / 2;
    const cond4 = mflag && Math.abs(b - c) < tol;
    const cond5 = !mflag && Math.abs(c - d) < tol;

    if (outsideBracket || cond2 || cond3 || cond4 || cond5 || !isFiniteVal(s)) {
      s = 0.5 * (a + b);
      mflag = true;
    } else {
      mflag = false;
    }

    const fs = f(s);
    if (!isFiniteVal(fs)) return null;
    d = c;
    c = b;
    fc = fb;

    if (fa * fs < 0) {
      b = s;
      fb = fs;
    } else {
      a = s;
      fa = fs;
    }

    if (Math.abs(fa) < Math.abs(fb)) {
      [a, b] = [b, a];
      [fa, fb] = [fb, fa];
    }
  }
  return b;
}
