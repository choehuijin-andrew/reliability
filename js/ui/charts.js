/**
 * charts.js — Chart.js 4 테마 연동 차트 관리자
 */

import { CONSTANTS } from '../core/constants.js';
import { normalPPF, normalCDF } from '../core/special-math.js';

const _charts = new Map();
const _chartConfigs = new Map();
const _touchZoomActive = new Map();

function fmtLinearTickVal(val) {
  if (!Number.isFinite(val)) return '';
  if (Math.abs(val) < 1e-12) return '0';
  if (Math.abs(val) >= 1000) return Math.round(val).toLocaleString('ko-KR');
  if (Math.abs(val) >= 1) return Number.isInteger(Math.round(val * 100) / 100) ? String(Math.round(val)) : String(Number(val.toFixed(1)));
  return Number(val.toPrecision(2)).toString();
}

function fmtClippedRawVal(val) {
  if (!Number.isFinite(val)) return '∞';
  const a = Math.abs(val);
  if (a === 0) return '0';
  if (a >= 1e5 || a < 1e-3) return val.toExponential(2);
  if (a >= 1000) return Math.round(val).toLocaleString('ko-KR');
  return Number(val.toPrecision(3)).toString();
}

function dynamicLogTickCallback(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return '';
  const lo = this?.min;
  const hi = this?.max;
  const decades = (Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 && hi > lo)
    ? Math.log10(hi / lo)
    : 2.0;
  const m = n / Math.pow(10, Math.floor(Math.log10(n)));
  if (decades <= 0.7) {
    return fmtNiceLogVal(n);
  }
  if (decades <= 1.6) {
    const allowed = [1, 1.5, 2, 3, 5, 7];
    return allowed.some(a => Math.abs(m - a) < 0.05) ? fmtNiceLogVal(n) : '';
  }
  return fmtSparseLogTick(n);
}

function fmtProbPercentTick(f) {
  if (!Number.isFinite(f)) return '';
  const pct = f * 100;
  if (pct <= 0.05) return '<0.1%';
  if (pct >= 99.95) return '>99.9%';
  if (pct < 1) return `${pct.toFixed(2)}%`;
  if (pct < 10) return `${pct.toFixed(1)}%`;
  if (pct > 99) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}

function isCoarsePointer() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches;
}

function buildNarrowLogTicks(minVal, maxVal) {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || minVal <= 0 || maxVal <= minVal) return [];
  const span = maxVal - minVal;
  const roughStep = span / 5;
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(roughStep, 1e-9))));
  const niceBases = [1, 2, 2.5, 5, 10];
  let step = mag;
  for (const b of niceBases) {
    if (b * mag >= roughStep * 0.85) {
      step = b * mag;
      break;
    }
  }
  const first = Math.ceil((minVal * 0.9999) / step) * step;
  const ticks = [];
  for (let v = first; v <= maxVal * 1.0001; v += step) {
    ticks.push({ value: Number(v.toPrecision(6)) });
    if (ticks.length >= 8) break;
  }
  return ticks;
}

const WHITE_SERIES = ['#1e3a8a', '#15803d', '#dc2626', '#d97706', '#7c3aed', '#0284c7', '#be185d', '#0f766e'];
const BLACK_SERIES = ['#60a5fa', '#34d399', '#f87171', '#fbbf24', '#c084fc', '#2dd4bf', '#f472b6', '#fb923c'];
const WHITE_EXTRAS = ['#16a34a', '#d97706', '#7c3aed', '#64748b', '#4338ca', '#ef4444', '#0f766e'];
const BLACK_EXTRAS = ['#34d399', '#fbbf24', '#a78bfa', '#8b949e', '#818cf8', '#f87171', '#38bdf8'];

function normalizeColorForTheme(val, toBlack) {
  if (typeof val !== 'string') return val;
  const prevPalette = toBlack ? WHITE_SERIES : BLACK_SERIES;
  const nextPalette = toBlack ? BLACK_SERIES : WHITE_SERIES;
  const prevExtras = toBlack ? WHITE_EXTRAS : BLACK_EXTRAS;
  const nextExtras = toBlack ? BLACK_EXTRAS : WHITE_EXTRAS;
  const prevAccent = toBlack ? '#1e3a8a' : '#60a5fa';
  const nextAccent = toBlack ? '#60a5fa' : '#1e3a8a';
  const prevAccentBg = toBlack ? 'rgba(30,58,138,0.12)' : 'rgba(96,165,250,0.16)';
  const nextAccentBg = toBlack ? 'rgba(96,165,250,0.16)' : 'rgba(30,58,138,0.12)';
  const lower = val.toLowerCase();
  const idx = prevPalette.indexOf(lower);
  if (idx !== -1) return nextPalette[idx];
  if (lower === prevAccent) return nextAccent;
  if (lower === prevAccentBg.toLowerCase()) return nextAccentBg;
  if (lower === (toBlack ? '#1e293b' : '#e2e8f0')) return toBlack ? '#e2e8f0' : '#1e293b';
  const exIdx = prevExtras.indexOf(lower);
  if (exIdx !== -1) return nextExtras[exIdx];
  // 8자리 hex+alpha (#rrggbbaa) 앞 6자리 스왑 지원
  if (/^#[0-9a-f]{8}$/.test(lower)) {
    const base6 = lower.slice(0, 7);
    const alpha2 = lower.slice(7);
    const ai = prevPalette.indexOf(base6);
    if (ai !== -1) return `${nextPalette[ai]}${alpha2}`;
    if (base6 === prevAccent) return `${nextAccent}${alpha2}`;
    const aei = prevExtras.indexOf(base6);
    if (aei !== -1) return `${nextExtras[aei]}${alpha2}`;
  }
  return val;
}

function seriesPalette() {
  const isBlack = document.body.getAttribute('data-theme') === 'black';
  return isBlack ? BLACK_SERIES : WHITE_SERIES;
}

function formatTimeAxis(unit = '시간') {
  if (unit === '시간') return '시간 (h)';
  if (unit === '사이클') return '사이클';
  if (unit === '월' || unit === '개월') return '경과 기간 (월)';
  if (unit === '일') return '경과 일수 (일)';
  if (unit === 'km') return '주행거리 (km)';
  return `경과 (${unit})`;
}

function fmtNiceLogVal(real) {
  if (!Number.isFinite(real) || real <= 0) return '';
  if (real >= 1000) return Math.round(real).toLocaleString('ko-KR');
  if (real >= 1) return Number.isInteger(Math.round(real * 100) / 100) ? String(Math.round(real)) : String(Number(real.toFixed(1)));
  return Number(real.toPrecision(2)).toString();
}

function buildNiceLogTicks(minLog, maxLog) {
  if (!Number.isFinite(minLog) || !Number.isFinite(maxLog) || maxLog <= minLog) return [];
  const loLog = Math.max(-25, minLog);
  const hiLog = Math.min(35, maxLog);
  if (hiLog <= loLog) return [];
  const minReal = Math.exp(loLog);
  const maxReal = Math.exp(hiLog);
  const startExp = Math.floor(Math.log10(Math.max(minReal, 1e-10)));
  const endExp = Math.ceil(Math.log10(Math.max(maxReal, 1e-9)));
  if (!Number.isFinite(startExp) || !Number.isFinite(endExp) || endExp - startExp > 60) return [];
  const ticks = [];
  for (let e = startExp; e <= endExp; e++) {
    const base = Math.pow(10, e);
    for (const m of [1, 2, 5]) {
      const v = base * m;
      if (v >= minReal * 0.999 && v <= maxReal * 1.001) {
        ticks.push({ value: Math.log(v), label: fmtNiceLogVal(v) });
      }
    }
  }
  return ticks;
}

function fmtSparseLogTick(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return '';
  const exp = Math.floor(Math.log10(n));
  const m = n / Math.pow(10, exp);
  if (Math.abs(m - 1) < 0.05 || Math.abs(m - 2) < 0.05 || Math.abs(m - 5) < 0.05) {
    return fmtNiceLogVal(n);
  }
  return '';
}

function makeAdaptiveLogTickCallback(minVal, maxVal) {
  const decades = (Number.isFinite(minVal) && Number.isFinite(maxVal) && minVal > 0 && maxVal > minVal)
    ? Math.log10(maxVal / minVal)
    : 2.0;
  if (decades <= 0.7) {
    const allowed = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9];
    return (v) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0) return '';
      const m = n / Math.pow(10, Math.floor(Math.log10(n)));
      return allowed.some(a => Math.abs(m - a) < 0.04) ? fmtNiceLogVal(n) : '';
    };
  }
  if (decades <= 1.6) {
    const allowed = [1, 1.5, 2, 3, 5, 7];
    return (v) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0) return '';
      const m = n / Math.pow(10, Math.floor(Math.log10(n)));
      return allowed.some(a => Math.abs(m - a) < 0.05) ? fmtNiceLogVal(n) : '';
    };
  }
  return fmtSparseLogTick;
}

function selectNonOverlappingProbTicks(tickObjs, minV, maxV) {
  const inRange = tickObjs.filter(t => t.value >= minV && t.value <= maxV);
  if (inRange.length <= 2) return inRange;
  const span = Math.max(0.2, maxV - minV);
  const minGap = span * 0.078;
  const priorityOrder = ['10%', '63.2%', '50%', '1%', '90%', '99%', '25%', '80%', '5%', '95%'];
  const rank = (lbl) => {
    const idx = priorityOrder.indexOf(lbl);
    return idx === -1 ? 99 : idx;
  };
  const chosen = [];
  const sortedByPrio = [...inRange].sort((a, b) => rank(a.label) - rank(b.label));
  for (const cand of sortedByPrio) {
    if (chosen.every(c => Math.abs(c.value - cand.value) >= minGap)) {
      chosen.push(cand);
    }
  }
  chosen.sort((a, b) => a.value - b.value);
  return chosen.length >= 2 ? chosen : inRange;
}

function altLinePalette(isBlack) {
  // 빨강(고장점), 주황(중단 중점), 초록(사용조건 마커)와 겹치지 않는 전용 팔레트
  return isBlack
    ? ['#60a5fa', '#c084fc', '#2dd4bf', '#f472b6', '#818cf8', '#38bdf8']
    : ['#1e3a8a', '#7c3aed', '#0284c7', '#be185d', '#4338ca', '#0f766e'];
}

function computeTailMaxX(plotDatas = []) {
  let maxEff = 0;
  for (const pd of plotDatas) {
    if (!pd?.x || !pd?.cdf) continue;
    let lastX = 0;
    for (let i = 0; i < pd.x.length; i++) {
      if (Number.isFinite(pd.cdf[i]) && pd.cdf[i] <= 0.99) lastX = pd.x[i];
    }
    if (lastX > maxEff) maxEff = lastX;
  }
  return maxEff > 0 ? maxEff * 1.15 : null;
}

function themePalette() {
  const isBlack = document.body.getAttribute('data-theme') === 'black';
  return {
    isBlack,
    text: isBlack ? '#c9d1d9' : '#334155',
    muted: isBlack ? '#8b949e' : '#64748b',
    grid: isBlack ? 'rgba(240,246,252,0.08)' : 'rgba(15,23,42,0.08)',
    accent: isBlack ? '#60a5fa' : '#1e3a8a',
    accentBg: isBlack ? 'rgba(96,165,250,0.16)' : 'rgba(30,58,138,0.12)',
    green: isBlack ? '#34d399' : '#16a34a',
    red: isBlack ? '#f87171' : '#ef4444',
    amber: isBlack ? '#fbbf24' : '#d97706',
    purple: isBlack ? '#a78bfa' : '#7c3aed',
  };
}

function baseOptions(xTitle, yTitle, extra = {}) {
  const p = themePalette();
  const isNarrow = typeof window !== 'undefined' && window.innerWidth <= 768;
  const baseLegend = {
    labels: isNarrow
      ? { color: p.text, boxWidth: 12, boxHeight: 8, padding: 6, font: { family: "'Inter', sans-serif", size: 10 } }
      : { color: p.text, font: { family: "'Inter', sans-serif", size: 11 } },
  };
  const baseTooltip = {
    backgroundColor: p.isBlack ? 'rgba(22,27,34,0.95)' : 'rgba(255,255,255,0.95)',
    titleColor: p.isBlack ? '#f0f6fc' : '#0f172a',
    bodyColor: p.isBlack ? '#c9d1d9' : '#334155',
    borderColor: p.grid,
    borderWidth: 1,
  };
  const baseZoom = isCoarsePointer()
    ? {
        pan: { enabled: false, mode: 'xy' },
        zoom: { wheel: { enabled: false }, pinch: { enabled: false }, mode: 'xy' },
      }
    : {
        pan: { enabled: true, mode: 'xy', modifierKey: 'ctrl' },
        zoom: { wheel: { enabled: true, modifierKey: 'ctrl' }, pinch: { enabled: false }, mode: 'xy' },
      };
  const exPlugins = extra.plugins || {};
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'nearest', intersect: false },
    plugins: {
      ...exPlugins,
      legend: {
        ...baseLegend,
        ...(exPlugins.legend || {}),
        labels: { ...baseLegend.labels, ...(exPlugins.legend?.labels || {}) },
      },
      tooltip: {
        ...baseTooltip,
        ...(exPlugins.tooltip || {}),
        callbacks: { ...(exPlugins.tooltip?.callbacks || {}) },
      },
      zoom: { ...baseZoom, ...(exPlugins.zoom || {}) },
    },
    scales: {
      x: {
        type: 'linear',
        title: { display: Boolean(xTitle), text: xTitle || '', color: p.muted },
        ticks: { color: p.muted },
        grid: { color: p.grid },
        ...(extra.xScale || {}),
      },
      y: {
        title: { display: Boolean(yTitle), text: yTitle || '', color: p.muted },
        ticks: { color: p.muted },
        grid: { color: p.grid },
        ...(extra.yScale || {}),
      },
    },
    ...(extra.root || {}),
  };
}

function syncZoomToggleUI(canvas, canvasId, active) {
  if (canvas) {
    canvas.classList.toggle('chart-touch-zoom-on', Boolean(active));
    canvas.parentElement?.classList.toggle('chart-zoom-active', Boolean(active));
  }
  const parent = canvas?.parentElement?.parentElement;
  const btn = parent?.querySelector(`[data-toolbar="tb-${canvasId}"] .js-zoom-toggle`);
  if (btn) {
    btn.classList.toggle('active', Boolean(active));
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.textContent = active ? '🔍 확대/이동 ON (끄기)' : '🔍 차트 확대/이동';
  }
}

function attachChartToolbar(canvas, canvasId) {
  const parent = canvas.parentElement;
  if (!parent || !parent.parentElement) return;
  const host = parent.parentElement;
  const toolbarId = `tb-${canvasId}`;
  if (host.querySelector(`[data-toolbar="${toolbarId}"]`)) {
    syncZoomToggleUI(canvas, canvasId, false);
    return;
  }

  const hintText = isCoarsePointer()
    ? '터치로 수치 확인 · 🔍 버튼으로 확대/이동'
    : 'Ctrl+휠 줌 · Ctrl+드래그 이동';
  const bar = document.createElement('div');
  bar.className = 'chart-toolbar';
  bar.setAttribute('data-toolbar', toolbarId);
  bar.innerHTML = `<span class="chart-hint">${hintText}</span><button type="button" class="js-zoom-toggle" aria-pressed="false" title="차트 확대/이동 모드 켜기·끄기">🔍 차트 확대/이동</button><button type="button" class="js-zoom-reset">줌 초기화</button><button type="button" class="js-png-save">PNG 저장</button>`;
  host.insertBefore(bar, parent);

  bar.querySelector('.js-zoom-toggle').addEventListener('click', () => {
    const chart = _charts.get(canvasId);
    const cfg = _chartConfigs.get(canvasId);
    const next = !_touchZoomActive.get(canvasId);
    _touchZoomActive.set(canvasId, next);
    const targetCanvas = document.getElementById(canvasId);
    syncZoomToggleUI(targetCanvas, canvasId, next);
    if (cfg?.options?.plugins?.zoom) {
      const z = cfg.options.plugins.zoom;
      if (next) {
        z.pan = { enabled: true, mode: 'xy', modifierKey: undefined };
        z.zoom = { wheel: { enabled: true, modifierKey: undefined }, pinch: { enabled: true }, mode: 'xy' };
      } else if (isCoarsePointer()) {
        z.pan = { enabled: false, mode: 'xy' };
        z.zoom = { wheel: { enabled: false }, pinch: { enabled: false }, mode: 'xy' };
      } else {
        z.pan = { enabled: true, mode: 'xy', modifierKey: 'ctrl' };
        z.zoom = { wheel: { enabled: true, modifierKey: 'ctrl' }, pinch: { enabled: false }, mode: 'xy' };
      }
      // chartjs-plugin-zoom은 Hammer 인식기를 최초 생성 시 1회만 등록하므로 재생성해야 핀치/터치 팬이 실제 동작함
      // 재생성 직전 줌/팬 범위 및 숨겨진 범례 상태를 스냅샷으로 보존 후 복원
      if (targetCanvas && typeof window.Chart !== 'undefined') {
        const savedBounds = {};
        const isZoomed = Boolean(chart?.isZoomedOrPanned?.());
        if (isZoomed && chart?.scales) {
          for (const [k, sc] of Object.entries(chart.scales)) {
            if (sc && Number.isFinite(sc.min) && Number.isFinite(sc.max) && sc.max > sc.min) {
              savedBounds[k] = { min: sc.min, max: sc.max };
            }
          }
        }
        const visList = Array.isArray(chart?.data?.datasets)
          ? chart.data.datasets.map((_, i) => chart.isDatasetVisible(i))
          : null;
        if (chart) chart.destroy();
        const nextChart = new window.Chart(targetCanvas, cfg);
        _charts.set(canvasId, nextChart);
        if (visList) {
          visList.forEach((vis, i) => { if (!vis) nextChart.setDatasetVisibility(i, false); });
        }
        if (Object.keys(savedBounds).length > 0 && typeof nextChart.zoomScale === 'function') {
          for (const [k, b] of Object.entries(savedBounds)) {
            try { nextChart.zoomScale(k, b, 'none'); } catch { /* 무시 */ }
          }
        }
        try { nextChart.update('none'); } catch { /* 무시 */ }
        syncZoomToggleUI(targetCanvas, canvasId, next);
      }
    } else if (chart?.options?.plugins?.zoom) {
      try { chart.update('none'); } catch { /* 무시 */ }
    }
  });
  bar.querySelector('.js-zoom-reset').addEventListener('click', () => Charts.resetZoom(canvasId));
  bar.querySelector('.js-png-save').addEventListener('click', () => Charts.downloadPNG(canvasId));
}

export const Charts = {
  getAccentColor() {
    return themePalette().accent;
  },

  getGroupColor(idx = 0) {
    const palette = seriesPalette();
    return palette[idx % palette.length];
  },

  applyTheme() {
    const p = themePalette();
    const swapColor = (val) => normalizeColorForTheme(val, p.isBlack);

    for (const chart of _charts.values()) {
      try {
        if (chart.options?.plugins?.legend?.labels) {
          chart.options.plugins.legend.labels.color = p.text;
        }
        if (chart.options?.plugins?.tooltip) {
          const tt = chart.options.plugins.tooltip;
          tt.backgroundColor = p.isBlack ? 'rgba(22,27,34,0.95)' : 'rgba(255,255,255,0.95)';
          tt.titleColor = p.isBlack ? '#f0f6fc' : '#0f172a';
          tt.bodyColor = p.isBlack ? '#c9d1d9' : '#334155';
          tt.borderColor = p.grid;
        }
        if (chart.options?.scales) {
          for (const scale of Object.values(chart.options.scales)) {
            if (!scale || typeof scale !== 'object') continue;
            if (scale.title) scale.title.color = p.muted;
            if (scale.ticks) scale.ticks.color = p.muted;
            if (scale.grid) scale.grid.color = p.grid;
          }
        }
        if (Array.isArray(chart.data?.datasets)) {
          const swapVal = (v) => Array.isArray(v) ? v.map(swapColor) : swapColor(v);
          for (const ds of chart.data.datasets) {
            if (!ds || typeof ds !== 'object') continue;
            if (typeof ds.borderColor === 'string' || Array.isArray(ds.borderColor)) ds.borderColor = swapVal(ds.borderColor);
            if (typeof ds.backgroundColor === 'string' || Array.isArray(ds.backgroundColor)) ds.backgroundColor = swapVal(ds.backgroundColor);
            if (typeof ds.pointBackgroundColor === 'string' || Array.isArray(ds.pointBackgroundColor)) ds.pointBackgroundColor = swapVal(ds.pointBackgroundColor);
            if (typeof ds.pointBorderColor === 'string' || Array.isArray(ds.pointBorderColor)) ds.pointBorderColor = swapVal(ds.pointBorderColor);
          }
        }
        chart.update('none');
      } catch {
        // 개별 차트 갱신 오류 무시
      }
    }
  },

  createOrUpdate(canvasId, config) {
    this.destroy(canvasId);
    const canvas = document.getElementById(canvasId);
    if (!canvas || typeof window.Chart === 'undefined') return null;
    // 로그 축 줌 아웃 시 min <= 0 -> NaN 백지화 방지: limits 자동 보강
    const scales = config?.options?.scales;
    const zoomCfg = config?.options?.plugins?.zoom;
    if (scales && zoomCfg) {
      const limits = { ...(zoomCfg.limits || {}) };
      for (const [key, sc] of Object.entries(scales)) {
        if (sc && sc.type === 'logarithmic' && !limits[key]) {
          limits[key] = { min: 1e-6, minRange: 1e-6 };
        }
      }
      if (Object.keys(limits).length > 0) zoomCfg.limits = limits;
    }
    _touchZoomActive.set(canvasId, false);
    _chartConfigs.set(canvasId, config);
    const chart = new window.Chart(canvas, config);
    _charts.set(canvasId, chart);
    attachChartToolbar(canvas, canvasId);
    syncZoomToggleUI(canvas, canvasId, false);
    return chart;
  },

  destroy(canvasId) {
    _touchZoomActive.delete(canvasId);
    _chartConfigs.delete(canvasId);
    const old = _charts.get(canvasId);
    if (old) {
      old.destroy();
      _charts.delete(canvasId);
    }
  },

  destroyAll() {
    for (const c of _charts.values()) c.destroy();
    _charts.clear();
    _chartConfigs.clear();
    _touchZoomActive.clear();
  },

  resizeAll() {
    for (const c of _charts.values()) {
      try {
        c.resize();
      } catch {
        // 숨겨진 캔버스 무시
      }
    }
  },

  resetZoom(canvasId) {
    const c = _charts.get(canvasId);
    if (c && typeof c.resetZoom === 'function') c.resetZoom();
  },

  downloadPNG(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const isBlack = document.body.getAttribute('data-theme') === 'black';
    const tmp = document.createElement('canvas');
    try {
      if (isBlack) {
        document.body.setAttribute('data-theme', 'white');
        this.applyTheme();
      }
      tmp.width = canvas.width;
      tmp.height = canvas.height;
      const ctx = tmp.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, tmp.width, tmp.height);
      ctx.drawImage(canvas, 0, 0);
      const a = document.createElement('a');
      a.href = tmp.toDataURL('image/png');
      a.download = `REA-${canvasId}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      if (isBlack) {
        document.body.setAttribute('data-theme', 'black');
        this.applyTheme();
      }
    }
  },

  drawOCCurve(canvasId, data, n, c, targetP = null, targetBeta = null) {
    const p = themePalette();
    const maxP = data.length > 0 ? Number((data[data.length - 1].p * 100).toFixed(4)) : undefined;
    const datasets = [{
      label: `OC 곡선 (n=${n}, c=${c})`,
      data: data.map(d => ({ x: d.p * 100, y: d.pa * 100 })),
      borderColor: p.accent,
      backgroundColor: p.accentBg,
      fill: true,
      tension: 0.25,
      pointRadius: 0,
      pointStyle: 'line',
      borderWidth: 2.2,
    }];
    if (targetP !== null && targetBeta !== null) {
      datasets.push({
        label: `기준점 (p=${targetP.toFixed(2)}%, Pa=${(targetBeta * 100).toFixed(1)}%)`,
        data: [{ x: targetP, y: targetBeta * 100 }],
        borderColor: p.red,
        backgroundColor: p.red,
        pointRadius: 6,
        pointStyle: 'circle',
        showLine: false,
      });
    }
    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions('로트 불량률 (%)', '합격 확률 Pa (%)', {
        xScale: { min: 0, ...(Number.isFinite(maxP) && maxP > 0 ? { max: maxP } : {}) },
        yScale: { min: 0, max: 100 },
        plugins: { legend: { labels: { color: p.text, font: { family: "'Inter', sans-serif", size: 11 }, usePointStyle: true } } },
      }),
    });
  },

  drawAOQCurve(canvasId, aoqResult, aqlPct = null) {
    if (!aoqResult || !Array.isArray(aoqResult.curve) || aoqResult.curve.length === 0) return;
    const p = themePalette();
    const maxP = Number((aoqResult.curve[aoqResult.curve.length - 1].p * 100).toFixed(4));
    const datasets = [
      {
        label: `AOQ 곡선 (n=${aoqResult.n}, Ac=${aoqResult.c})`,
        data: aoqResult.curve.map(d => ({ x: d.p * 100, y: d.aoq * 100 })),
        borderColor: p.accent,
        backgroundColor: p.accentBg,
        fill: true,
        tension: 0.25,
        pointRadius: 0,
        pointStyle: 'line',
        borderWidth: 2.2,
      },
      {
        label: `AOQL 상한선 (${aoqResult.aoqlPct.toFixed(2)}%)`,
        data: [{ x: 0, y: aoqResult.aoqlPct }, { x: maxP, y: aoqResult.aoqlPct }],
        borderColor: p.amber,
        borderDash: [5, 4],
        borderWidth: 1.5,
        pointRadius: 0,
        pointStyle: 'line',
        fill: false,
      },
      {
        label: `AOQL 피크 (p=${aoqResult.pAtAoqlPct.toFixed(2)}%, ${aoqResult.aoqlPct.toFixed(2)}%)`,
        data: [{ x: aoqResult.pAtAoqlPct, y: aoqResult.aoqlPct }],
        borderColor: p.red,
        backgroundColor: p.red,
        pointRadius: 5.5,
        pointStyle: 'circle',
        showLine: false,
      },
    ];
    if (Number.isFinite(aqlPct) && aqlPct > 0 && aqlPct <= maxP) {
      const hit = aoqResult.curve.reduce((best, cur) =>
        Math.abs(cur.p * 100 - aqlPct) < Math.abs(best.p * 100 - aqlPct) ? cur : best
      );
      datasets.push({
        label: `AQL (${aqlPct}%, AOQ≈${(hit.aoq * 100).toFixed(2)}%)`,
        data: [{ x: aqlPct, y: hit.aoq * 100 }],
        borderColor: p.green,
        backgroundColor: p.green,
        pointRadius: 5,
        pointStyle: 'rectRot',
        showLine: false,
      });
    }
    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions('로트 불량률 (%)', '평균 유출 불량률 AOQ (%)', {
        xScale: { min: 0, ...(Number.isFinite(maxP) && maxP > 0 ? { max: maxP } : {}) },
        yScale: { beginAtZero: true },
        plugins: { legend: { labels: { color: p.text, font: { family: "'Inter', sans-serif", size: 11 }, usePointStyle: true } } },
      }),
    });
  },

  drawTradeoff(canvasId, data, { xLabel, yLabel, highlightPoint = null } = {}) {
    const p = themePalette();
    const datasets = [{
      label: yLabel || '트레이드오프',
      data: data.map(d => ({ x: d.x, y: d.y })),
      borderColor: p.accent,
      backgroundColor: p.accentBg,
      fill: false,
      tension: 0.25,
      pointRadius: 0,
      pointStyle: 'line',
      borderWidth: 2.4,
    }];
    if (highlightPoint) {
      datasets.push({
        label: '현재 설정 조건',
        data: [highlightPoint],
        borderColor: p.red,
        backgroundColor: p.red,
        pointRadius: 7,
        pointStyle: 'circle',
        showLine: false,
      });
    }
    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(xLabel, yLabel, {
        yScale: { min: 0, grace: '12%' },
        plugins: { legend: { labels: { color: p.text, font: { family: "'Inter', sans-serif", size: 11 }, usePointStyle: true } } },
      }),
    });
  },

  drawAFvsStress(canvasId, data, xLabel, { currentPoint = null, seriesLabel = '가속계수 (AF)', yTitle = '가속계수 AF (×)' } = {}) {
    const p = themePalette();
    const datasets = [{
      label: seriesLabel,
      data: data.map(d => ({ x: d.stress, y: d.af })),
      borderColor: p.amber,
      backgroundColor: `${p.amber}22`,
      fill: true,
      tension: 0.25,
      pointRadius: 2.5,
      pointStyle: 'line',
      borderWidth: 2.2,
    }];
    if (currentPoint && Number.isFinite(currentPoint.x) && Number.isFinite(currentPoint.y)) {
      datasets.push({
        label: '현재 시험 조건',
        data: [{ x: currentPoint.x, y: currentPoint.y }],
        borderColor: p.red,
        backgroundColor: p.red,
        pointRadius: 6.5,
        pointStyle: 'circle',
        showLine: false,
      });
    }
    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(xLabel, yTitle, {
        plugins: { legend: { labels: { color: p.text, font: { family: "'Inter', sans-serif", size: 11 }, usePointStyle: true } } },
      }),
    });
  },

  drawLifeCurve(canvasId, { x, y, lower = null, upper = null, label, color, unit = '시간', yAsPercent = false, yTitle = '', empiricalPoints = null, kmStep = null, verticalMarker = null, yMaxAuto = false, clipTailByCdf = false, cdf = null, showB10Line = false, targetB10 = null, xMin = null, clipUpperToMainFactor = null }) {
    const p = themePalette();
    color = p.isBlack ? normalizeColorForTheme(color, true) : color;
    const scaleY = yAsPercent ? 100 : 1;
    const xMaxCap = clipTailByCdf && Array.isArray(cdf) ? computeTailMaxX([{ x, cdf }]) : null;
    const pts = (arr) => x
      .map((xv, i) => ({ x: xv, y: arr[i] === null ? null : arr[i] * scaleY }))
      .filter(pt => pt.y !== null && Number.isFinite(pt.y) && (xMaxCap === null || pt.x <= xMaxCap));
    const mainPts = pts(y);
    const mainMaxY = mainPts.length ? Math.max(...mainPts.map(pt => pt.y).filter(v => Number.isFinite(v) && v >= 0), 0) : 0;
    const hasLo = Array.isArray(lower) && lower.some(v => v !== null && v !== undefined && Number.isFinite(v));
    const hasHi = Array.isArray(upper) && upper.some(v => v !== null && v !== undefined && Number.isFinite(v));
    const yCap = (!yAsPercent && Number.isFinite(clipUpperToMainFactor) && clipUpperToMainFactor > 0 && mainMaxY > 0)
      ? mainMaxY * clipUpperToMainFactor
      : null;
    let clippedUpper = false;
    const clampHiPts = (arr) => pts(arr).map(pt => {
      if (yCap !== null && pt.y > yCap) {
        clippedUpper = true;
        return { x: pt.x, y: yCap * 1.02, _rawY: pt.y, _clipped: true };
      }
      return pt;
    });

    const datasets = [];
    if (hasLo && hasHi) {
      datasets.push({
        label: '상한 CI',
        data: clampHiPts(upper),
        borderColor: `${color}55`,
        borderDash: [4, 4],
        borderWidth: 1,
        pointRadius: 0,
        fill: '+1',
        backgroundColor: `${color}1f`,
      });
      datasets.push({
        label: '하한 CI',
        data: pts(lower),
        borderColor: `${color}55`,
        borderDash: [4, 4],
        borderWidth: 1,
        pointRadius: 0,
        fill: false,
      });
    } else if (hasHi) {
      datasets.push({
        label: '단측 상한 (UCB)',
        data: clampHiPts(upper),
        borderColor: `${color}88`,
        borderDash: [5, 4],
        borderWidth: 1.4,
        pointRadius: 0,
        fill: '+1',
        backgroundColor: `${color}18`,
      });
    } else if (hasLo) {
      datasets.push({
        label: '단측 하한 (LCB)',
        data: pts(lower),
        borderColor: `${color}88`,
        borderDash: [5, 4],
        borderWidth: 1.4,
        pointRadius: 0,
        fill: '+1',
        backgroundColor: `${color}18`,
      });
    }
    datasets.push({
      label,
      data: pts(y),
      borderColor: color,
      backgroundColor: color,
      borderWidth: 2.4,
      pointRadius: 0,
      fill: false,
    });
    if (Array.isArray(kmStep) && kmStep.length > 0) {
      const kmPts = kmStep
        .filter(pt => pt && pt.x > 0 && Number.isFinite(pt.y))
        .map(pt => ({ x: pt.x, y: pt.y * scaleY }));
      if (kmPts.length > 0) {
        datasets.push({
          label: 'Kaplan-Meier 실측',
          data: kmPts,
          borderColor: p.accent,
          backgroundColor: p.accent,
          borderWidth: 1.8,
          pointRadius: 2.5,
          stepped: 'before',
          showLine: true,
          fill: false,
        });
      }
    }
    if (yAsPercent && showB10Line) {
      const isSurvival = yTitle.includes('R(t)') || /^R[_(\s]/.test(yTitle.trim());
      const b10Y = isSurvival ? 90 : 10;
      const xVals = pts(y).map(pt => pt.x);
      if (xVals.length >= 2) {
        const startX = (Number.isFinite(xMin) && xMin > 0) ? Math.max(xVals[0], xMin) : xVals[0];
        datasets.push({
          label: isSurvival ? 'B10 기준 (R=90%)' : 'B10 기준 (F=10%)',
          data: [{ x: startX, y: b10Y }, { x: xVals[xVals.length - 1], y: b10Y }],
          borderColor: `${p.muted}99`,
          borderWidth: 1.2,
          borderDash: [5, 5],
          pointRadius: 0,
          showLine: true,
          fill: false,
        });
      }
    }
    if (Number.isFinite(targetB10) && targetB10 > 0) {
      const yMaxT = yAsPercent ? 100 : Math.max(...pts(y).map(pt => pt.y), 1);
      datasets.push({
        label: `목표 B10 (${fmtNiceLogVal(targetB10)}${unit === '시간' ? 'h' : unit})`,
        data: [{ x: targetB10, y: 0 }, { x: targetB10, y: yMaxT }],
        borderColor: p.amber,
        borderWidth: 1.6,
        borderDash: [6, 4],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }
    if (Array.isArray(empiricalPoints) && empiricalPoints.length > 0) {
      datasets.push({
        label: '경험적 누적고장률 (실측)',
        data: empiricalPoints
          .filter(pt => pt.x > 0 && Number.isFinite(pt.y))
          .map(pt => ({ x: pt.x, y: pt.y * scaleY })),
        borderColor: p.accent,
        backgroundColor: p.accent,
        pointRadius: 4.5,
        showLine: false,
        fill: false,
      });
    }
    if (verticalMarker && Number.isFinite(verticalMarker.x) && verticalMarker.x > 0) {
      const yMax = yAsPercent ? 100 : Math.max(...pts(y).map(pt => pt.y), 1);
      datasets.push({
        label: verticalMarker.label || `기준선 (${verticalMarker.x}${unit})`,
        data: [{ x: verticalMarker.x, y: 0 }, { x: verticalMarker.x, y: yMax }],
        borderColor: p.amber,
        borderWidth: 1.8,
        borderDash: [6, 4],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }

    let yScaleCfg = yAsPercent ? { min: 0, max: 100 } : { beginAtZero: true };
    if (clippedUpper && yCap !== null) {
      yScaleCfg = { min: 0, max: yCap };
    } else if (yAsPercent && yMaxAuto) {
      const vals = [
        ...pts(y).map(pt => pt.y),
        ...(hasHi ? pts(upper).map(pt => pt.y) : []),
        ...(Array.isArray(empiricalPoints) ? empiricalPoints.map(pt => pt.y * scaleY) : []),
      ].filter(v => Number.isFinite(v) && v >= 0);
      const maxVal = vals.length > 0 ? Math.max(...vals) : 100;
      yScaleCfg = { min: 0, max: Math.min(100, Math.max(1, maxVal * 1.25)) };
    }

    const xDataPts = pts(y).map(pt => pt.x).filter(v => Number.isFinite(v) && v > 0);
    const xDataMin = (Number.isFinite(xMin) && xMin > 0) ? xMin : (xDataPts.length ? Math.min(...xDataPts) : 1);
    const xDataMax = xDataPts.length ? Math.max(...xDataPts) : 100;
    const xScaleCfg = {
      type: 'logarithmic',
      afterBuildTicks(axis) {
        const lo = Number.isFinite(axis.min) && axis.min > 0 ? axis.min : xDataMin;
        const hi = Number.isFinite(axis.max) && axis.max > lo ? axis.max : xDataMax;
        const dec = (lo > 0 && hi > lo) ? Math.log10(hi / lo) : 2;
        if (dec <= 0.85) {
          const custom = buildNarrowLogTicks(lo, hi);
          if (custom.length >= 3) axis.ticks = custom;
        }
      },
      ticks: {
        color: p.muted,
        autoSkip: true,
        autoSkipPadding: 14,
        maxTicksLimit: 8,
        maxRotation: 0,
        callback: dynamicLogTickCallback,
      },
    };
    if (Number.isFinite(xMin) && xMin > 0) xScaleCfg.min = xMin;

    const lifeExtra = {
      xScale: xScaleCfg,
      yScale: yScaleCfg,
      plugins: {
        tooltip: {
          callbacks: {
            label: (ctx) => {
              if (ctx.raw && ctx.raw._clipped) {
                return `${ctx.dataset.label}: ${fmtClippedRawVal(ctx.raw._rawY)} (Y축 상한 ${fmtClippedRawVal(yCap)}에서 표시 제한)`;
              }
              const val = ctx.parsed.y;
              if (yAsPercent) return `${ctx.dataset.label}: ${Number.isFinite(val) ? val.toFixed(2) : '—'}%`;
              return `${ctx.dataset.label}: ${fmtClippedRawVal(val)}`;
            },
          },
        },
      },
    };

    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(formatTimeAxis(unit), yTitle || label, lifeExtra),
    });
    return { clippedUpper, yCap: clippedUpper ? yCap : null };
  },

  drawProbabilityPlot(canvasId, probPlot, distName, unit = '시간', { plotData = null, showCI = false, confidence = 0.95, accentColor = null, groupName = null, targetB10 = null } = {}) {
    if (!probPlot) return;
    const p = themePalette();
    const normAccent = accentColor ? (p.isBlack ? normalizeColorForTheme(accentColor, true) : accentColor) : null;
    const lineColor = normAccent || p.accent;
    const ptColor = normAccent || p.red;
    const distKey = String(distName || '').toLowerCase();
    const isWeibull = distKey.includes('weibull') || distKey.includes('mixture');
    const isLogN = distKey.includes('lognormal');
    const isExp = distKey.includes('exponential');

    const probTicks = [0.01, 0.05, 0.1, 0.25, 0.5, 0.632, 0.8, 0.9, 0.95, 0.99];
    const toY = (f) => {
      if (isWeibull) return Math.log(-Math.log(1 - f));
      if (isExp) return -Math.log(1 - f);
      return normalPPF(f);
    };
    const fromY = (y) => {
      if (isWeibull) return 1 - Math.exp(-Math.exp(y));
      if (isExp) return 1 - Math.exp(-y);
      return normalCDF(y);
    };
    const tickObjs = probTicks.map(f => ({ value: toY(f), label: f === 0.632 ? '63.2%' : `${Math.round(f * 100)}%` }));

    const isLogX = isWeibull || isLogN;
    const fmtTickTime = (v) => isLogX ? fmtNiceLogVal(Math.exp(v)) : fmtLinearTickVal(v);

    let xLineMin = Math.min(...probPlot.xLine, ...probPlot.xPts);
    let xLineMax = Math.max(...probPlot.xLine, ...probPlot.xPts);
    if (Number.isFinite(targetB10) && targetB10 > 0) {
      const txRange = isLogX ? Math.log(targetB10) : targetB10;
      if (Number.isFinite(txRange)) {
        if (txRange < xLineMin) xLineMin = txRange;
        if (txRange > xLineMax) xLineMax = txRange;
      }
    }
    const spanX = Math.max(0.2, xLineMax - xLineMin);
    const bandMinX = xLineMin - spanX * 0.05;
    const bandMaxX = xLineMax + spanX * 0.05;

    const opts = baseOptions(
      isLogX ? `수명 (${unit}, 로그 눈금)` : `수명 (${unit})`,
      '누적 고장 확률 F(t) (%)',
      {
        xScale: {
          min: isExp ? Math.max(0, xLineMin - spanX * 0.12) : xLineMin - spanX * 0.12,
          max: xLineMax + spanX * 0.12,
          ...(isLogX ? {
            afterBuildTicks: (axis) => {
              const nice = buildNiceLogTicks(axis.min, axis.max);
              if (nice.length >= 2) axis.ticks = nice.map(t => ({ value: t.value }));
            },
          } : {}),
          ticks: {
            color: p.muted,
            callback: (val) => fmtTickTime(val),
          },
        },
        yScale: {
          ...(isExp ? { min: 0 } : {}),
          afterBuildTicks: (axis) => {
            const filtered = selectNonOverlappingProbTicks(tickObjs, axis.min, axis.max);
            if (filtered.length >= 2) axis.ticks = filtered.map(t => ({ value: t.value }));
          },
          ticks: {
            color: p.muted,
            autoSkip: false,
            callback: (val) => {
              const hit = tickObjs.find(t => Math.abs(t.value - val) < 0.03);
              if (hit) return hit.label;
              const f = Math.max(0, Math.min(1, fromY(val)));
              return fmtProbPercentTick(f);
            },
          },
        },
        plugins: {
          zoom: {
            pan: isCoarsePointer() ? { enabled: false, mode: 'xy' } : { enabled: true, mode: 'xy', modifierKey: 'ctrl' },
            zoom: isCoarsePointer()
              ? { wheel: { enabled: false }, pinch: { enabled: false }, mode: 'xy' }
              : { wheel: { enabled: true, modifierKey: 'ctrl' }, pinch: { enabled: false }, mode: 'xy' },
            limits: {
              x: isLogX ? { min: -25, max: 35, minRange: 0.05 } : { min: isExp ? 0 : undefined, minRange: 1e-6 },
              y: { min: isExp ? 0 : -10, max: 10, minRange: 0.05 },
            },
          },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const y = ctx.parsed.y;
                const fPct = Math.max(0, Math.min(1, fromY(y))) * 100;
                const fStr = Number.isFinite(fPct) ? `${fPct.toFixed(2)}%` : `y=${y.toFixed(2)}`;
                return `${ctx.dataset.label}: ${fmtTickTime(ctx.parsed.x)} ${unit} (${fStr})`;
              },
            },
          },
        },
      }
    );

    const isCurvedDist = distKey === 'weibull3p' || distKey === 'weibull_mixture';
    const fitLineWord = isCurvedDist ? '적합 곡선' : '적합 직선';
    const datasets = [
      {
        label: groupName ? `${groupName} 관측점` : '관측 데이터 (Median Ranks)',
        data: probPlot.xPts.map((x, i) => ({ x, y: probPlot.yPts[i] })),
        borderColor: ptColor,
        backgroundColor: ptColor,
        pointRadius: 4.5,
        showLine: false,
      },
      {
        label: groupName ? `${groupName} ${fitLineWord}` : `${distName} ${fitLineWord}`,
        data: probPlot.xLine.map((x, i) => ({ x, y: probPlot.yLine[i] })),
        borderColor: lineColor,
        borderWidth: 2.2,
        pointRadius: 0,
        showLine: true,
        fill: false,
      },
      {
        label: 'B10 기준 (10%)',
        data: [{ x: xLineMin - spanX * 0.1, y: toY(0.10) }, { x: xLineMax + spanX * 0.1, y: toY(0.10) }],
        borderColor: `${p.muted}88`,
        borderWidth: 1.2,
        borderDash: [5, 5],
        pointRadius: 0,
        showLine: true,
        fill: false,
      },
    ];

    if (Number.isFinite(targetB10) && targetB10 > 0) {
      const tx = isLogX ? Math.log(targetB10) : targetB10;
      const yMinV = Math.min(...probPlot.yLine, ...probPlot.yPts);
      const yMaxV = Math.max(...probPlot.yLine, ...probPlot.yPts);
      datasets.push({
        label: `목표 B10 (${fmtNiceLogVal(targetB10)}${unit === '시간' ? 'h' : unit})`,
        data: [{ x: tx, y: yMinV }, { x: tx, y: yMaxV }],
        borderColor: p.amber,
        borderWidth: 1.6,
        borderDash: [6, 4],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }

    if (showCI && plotData?.x && plotData?.cdfLower && plotData?.cdfUpper) {
      const cPct = Math.round(confidence * 100);
      const mapBand = (arr) => plotData.x
        .map((t, i) => {
          const f = arr[i];
          if (f === null || f === undefined || !Number.isFinite(f)) return null;
          if (f < 0.005 || f > 0.995) return null;
          if (isLogX && t <= 0) return null;
          const xv = isLogX ? Math.log(t) : t;
          if (xv < bandMinX || xv > bandMaxX) return null;
          const yv = toY(f);
          if (!Number.isFinite(yv)) return null;
          return { x: xv, y: yv };
        })
        .filter(Boolean);
      const loPts = mapBand(plotData.cdfLower);
      const hiPts = mapBand(plotData.cdfUpper);
      const oneSidedUpper = loPts.length === 0 && hiPts.length >= 2;
      if (loPts.length >= 2) {
        datasets.push({
          label: `${cPct}% CI 하한`,
          data: loPts,
          borderColor: `${lineColor}77`,
          borderWidth: 1.2,
          borderDash: [5, 4],
          pointRadius: 0,
          showLine: true,
          fill: false,
        });
      }
      if (hiPts.length >= 2) {
        datasets.push({
          label: oneSidedUpper ? `${cPct}% 단측 상한(UCB)` : `${cPct}% CI 상한`,
          data: hiPts,
          borderColor: `${lineColor}77`,
          borderWidth: 1.2,
          borderDash: [5, 4],
          pointRadius: 0,
          showLine: true,
          fill: false,
        });
      }
    }

    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: opts,
    });
  },

  drawMultiGroupCDF(canvasId, groupItems, unit = '시간') {
    const palette = seriesPalette();
    const datasets = groupItems.map((g, idx) => {
      const pd = g.result.plotData;
      const color = palette[(g.colorIndex ?? idx) % palette.length];
      return {
        label: `그룹 ${g.name}`,
        data: pd.x.map((xv, i) => ({ x: xv, y: pd.cdf[i] * 100 })),
        borderColor: color,
        backgroundColor: `${color}1f`,
        borderWidth: 2.4,
        pointRadius: 0,
        fill: false,
      };
    });
    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(`시간 (${unit})`, '불신뢰도 F(t) (%)', {
        xScale: { type: 'logarithmic' },
        yScale: { min: 0, max: 100 },
      }),
    });
  },

  drawMultiGroupCurve(canvasId, groupItems, { metric = 'cdf', yTitle = '', unit = '시간', yAsPercent = false, showCI = false, clipTailByCdf = false, showB10Line = false, targetB10 = null } = {}) {
    if (!Array.isArray(groupItems) || groupItems.length === 0) return;
    const p = themePalette();
    const palette = seriesPalette();
    const scaleY = yAsPercent ? 100 : 1;
    const xMaxCap = clipTailByCdf ? computeTailMaxX(groupItems.map(g => g.result?.plotData).filter(Boolean)) : null;
    const datasets = [];
    let globalMinX = Infinity;
    let globalMaxX = 0;
    let globalMaxY = 0;
    let clippedUpper = false;
    const rawHiDs = [];
    groupItems.forEach((g, idx) => {
      const pd = g.result?.plotData;
      if (!pd) return;
      const arr = pd[metric];
      if (!Array.isArray(arr)) return;
      const color = palette[(g.colorIndex ?? idx) % palette.length];
      const pts = (src) => pd.x
        .map((xv, i) => ({ x: xv, y: src[i] === null || src[i] === undefined ? null : src[i] * scaleY }))
        .filter(pt => pt.y !== null && Number.isFinite(pt.y) && (xMaxCap === null || pt.x <= xMaxCap));
      const mainPts = pts(arr);
      for (const pt of mainPts) {
        if (pt.x < globalMinX) globalMinX = pt.x;
        if (pt.x > globalMaxX) globalMaxX = pt.x;
        if (pt.y > globalMaxY) globalMaxY = pt.y;
      }

      datasets.push({
        label: `그룹 ${g.name}`,
        data: mainPts,
        borderColor: color,
        backgroundColor: color,
        borderWidth: 2.4,
        pointRadius: 0,
        fill: false,
      });

      if (showCI) {
        const lo = metric === 'cdf' ? pd.cdfLower : metric === 'sf' ? pd.relLower : metric === 'hf' ? pd.hfLower : null;
        const hi = metric === 'cdf' ? pd.cdfUpper : metric === 'sf' ? pd.relUpper : metric === 'hf' ? pd.hfUpper : null;
        const hasLo = Array.isArray(lo) && lo.some(v => v !== null && Number.isFinite(v));
        const hasHi = Array.isArray(hi) && hi.some(v => v !== null && Number.isFinite(v));
        if (hasHi) {
          const ds = {
            label: hasLo ? `${g.name} 상한 CI` : `${g.name} 단측 상한(UCB)`,
            data: pts(hi),
            borderColor: `${color}77`,
            borderDash: [4, 4],
            borderWidth: 1.15,
            pointRadius: 0,
            fill: false,
          };
          datasets.push(ds);
          rawHiDs.push(ds);
        }
        if (hasLo) {
          datasets.push({
            label: hasHi ? `${g.name} 하한 CI` : `${g.name} 단측 하한(LCB)`,
            data: pts(lo),
            borderColor: `${color}77`,
            borderDash: [4, 4],
            borderWidth: 1.15,
            pointRadius: 0,
            fill: false,
          });
        }
      }
    });
    const yCap = (metric === 'hf' && showCI && !yAsPercent && globalMaxY > 0) ? globalMaxY * 5 : null;
    if (yCap !== null) {
      for (const ds of rawHiDs) {
        ds.data = ds.data.map(pt => {
          if (pt.y > yCap) {
            clippedUpper = true;
            return { x: pt.x, y: yCap * 1.02, _rawY: pt.y, _clipped: true };
          }
          return pt;
        });
      }
    }
    if (yAsPercent && showB10Line && globalMaxX > globalMinX) {
      const b10Y = metric === 'sf' ? 90 : 10;
      datasets.push({
        label: metric === 'sf' ? 'B10 기준 (R=90%)' : 'B10 기준 (F=10%)',
        data: [{ x: globalMinX, y: b10Y }, { x: globalMaxX, y: b10Y }],
        borderColor: `${p.muted}99`,
        borderWidth: 1.2,
        borderDash: [5, 5],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }
    if (Number.isFinite(targetB10) && targetB10 > 0) {
      const yMaxT = yAsPercent ? 100 : (clippedUpper && yCap !== null ? yCap : Math.max(globalMaxY, 1));
      datasets.push({
        label: `목표 B10 (${fmtNiceLogVal(targetB10)}${unit === '시간' ? 'h' : unit})`,
        data: [{ x: targetB10, y: 0 }, { x: targetB10, y: yMaxT }],
        borderColor: p.amber,
        borderWidth: 1.6,
        borderDash: [6, 4],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }
    const mgExtra = {
      xScale: {
        type: 'logarithmic',
        ticks: {
          color: p.muted,
          autoSkip: true,
          autoSkipPadding: 14,
          maxTicksLimit: 8,
          maxRotation: 0,
          callback: dynamicLogTickCallback,
        },
      },
      yScale: yAsPercent ? { min: 0, max: 100 } : (clippedUpper && yCap !== null ? { min: 0, max: yCap } : { beginAtZero: true }),
      plugins: {
        legend: {
          labels: {
            filter: (item) => !String(item.text || '').includes('하한 CI'),
          },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              if (ctx.raw && ctx.raw._clipped) {
                return `${ctx.dataset.label}: ${fmtClippedRawVal(ctx.raw._rawY)} (Y축 상한 ${fmtClippedRawVal(yCap)}에서 표시 제한)`;
              }
              const val = ctx.parsed.y;
              if (yAsPercent) return `${ctx.dataset.label}: ${Number.isFinite(val) ? val.toFixed(2) : '—'}%`;
              return `${ctx.dataset.label}: ${fmtClippedRawVal(val)}`;
            },
          },
        },
      },
    };
    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(formatTimeAxis(unit), yTitle, mgExtra),
    });
    return { clippedUpper, yCap: clippedUpper ? yCap : null };
  },

  drawMultiGroupContour(canvasId, groupItems) {
    const p = themePalette();
    const palette = seriesPalette();
    const datasets = [];
    let labelX = '척도 모수 (η)';
    let labelY = '형상 모수 (β)';
    let xMin = Infinity;
    let xMax = -Infinity;
    groupItems.forEach((g, idx) => {
      const cd = g.result.contourData;
      if (!cd) return;
      labelX = cd.labelX;
      labelY = cd.labelY;
      for (const pt of cd.contourPoints || []) {
        if (Number.isFinite(pt.x)) {
          if (pt.x < xMin) xMin = pt.x;
          if (pt.x > xMax) xMax = pt.x;
        }
      }
      if (Number.isFinite(cd.mleX)) {
        if (cd.mleX < xMin) xMin = cd.mleX;
        if (cd.mleX > xMax) xMax = cd.mleX;
      }
      const color = palette[(g.colorIndex ?? idx) % palette.length];
      datasets.push({
        label: `그룹 ${g.name} (${Math.round(cd.confidence * 100)}%)`,
        data: cd.contourPoints,
        borderColor: color,
        backgroundColor: `${color}1f`,
        showLine: true,
        fill: 'shape',
        pointRadius: 0,
        borderWidth: 2.3,
      });
      datasets.push({
        label: `${g.name} MLE`,
        data: [{ x: cd.mleX, y: cd.mleY }],
        borderColor: color,
        backgroundColor: color,
        pointRadius: 6.5,
        pointStyle: 'star',
        showLine: false,
      });
    });
    if (String(labelY || '').includes('β') && Number.isFinite(xMin) && Number.isFinite(xMax)) {
      const pad = Math.max((xMax - xMin) * 0.05, Math.abs(xMax) * 0.02, 1e-6);
      datasets.push({
        label: 'β = 1 (우발/마모 경계)',
        data: [{ x: xMin - pad, y: 1 }, { x: xMax + pad, y: 1 }],
        borderColor: p.amber,
        borderWidth: 1.5,
        borderDash: [6, 4],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }
    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOptions(labelX, labelY),
    });
  },

  drawContourPlot(canvasId, contourData, { color = null, groupName = null, pointLabel = null } = {}) {
    if (!contourData) return;
    const p = themePalette();
    const normColor = color ? (p.isBlack ? normalizeColorForTheme(color, true) : color) : null;
    const stroke = normColor || p.accent;
    const fill = normColor ? `${normColor}22` : p.accentBg;
    const star = normColor || p.red;
    const datasets = [
      {
        label: groupName ? `그룹 ${groupName} (${Math.round(contourData.confidence * 100)}%)` : `${Math.round(contourData.confidence * 100)}% 공동 신뢰영역`,
        data: contourData.contourPoints,
        borderColor: stroke,
        backgroundColor: fill,
        showLine: true,
        fill: 'shape',
        pointRadius: 0,
        borderWidth: 2.2,
      },
      {
        label: pointLabel || (groupName ? `${groupName} MLE` : 'MLE 추정치'),
        data: [{ x: contourData.mleX, y: contourData.mleY }],
        borderColor: star,
        backgroundColor: star,
        pointRadius: 6.5,
        pointStyle: 'star',
        showLine: false,
      },
    ];
    if (String(contourData.labelY || '').includes('β')) {
      const xs = [...(contourData.contourPoints || []).map(pt => pt.x), contourData.mleX].filter(Number.isFinite);
      if (xs.length > 0) {
        const xMin = Math.min(...xs);
        const xMax = Math.max(...xs);
        const pad = Math.max((xMax - xMin) * 0.05, Math.abs(xMax) * 0.02, 1e-6);
        datasets.push({
          label: 'β = 1 (우발/마모 경계)',
          data: [{ x: xMin - pad, y: 1 }, { x: xMax + pad, y: 1 }],
          borderColor: p.amber,
          borderWidth: 1.5,
          borderDash: [6, 4],
          pointRadius: 0,
          showLine: true,
          fill: false,
        });
      }
    }
    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOptions(contourData.labelX, contourData.labelY),
    });
  },

  drawALTPlot(canvasId, altResult, unit = '시간') {
    const p = themePalette();
    const spec0 = altResult.stressSpecs[0];
    const transform = (val) => {
      if (spec0.type === 'reciprocal_k') return 1000 / (val + 273.15);
      if (spec0.type === 'log') return Math.log(val);
      if (spec0.type === 'reciprocal') return 1 / val;
      return val;
    };
    const xLabel = spec0.type === 'reciprocal_k' ? '1000 / T (K⁻¹)'
      : spec0.type === 'log' ? `ln(${spec0.name})`
      : spec0.type === 'reciprocal' ? `1 / ${spec0.name}`
      : spec0.name;

    const failPts = [];
    const ivPts = [];
    for (const g of altResult.groups) {
      const xv = transform(g.rawStresses[0]);
      for (const t of g.failures) failPts.push({ x: xv, y: Math.log(t) });
      for (const iv of (g.intervals || [])) {
        const mid = 0.5 * (iv.start + iv.end);
        if (mid > 0) ivPts.push({ x: xv, y: Math.log(mid) });
      }
      for (const end of (g.lefts || [])) {
        if (end > 0) ivPts.push({ x: xv, y: Math.log(0.5 * end) });
      }
    }

    const transformWithSpec = (spec, val) => {
      if (spec.type === 'reciprocal_k') return 1000 / (val + 273.15);
      if (spec.type === 'log') return Math.log(val);
      if (spec.type === 'reciprocal') return 1 / val;
      return val;
    };

    const rawGroupAFs = altResult.useCondition?.groupAFs || [];
    const fallbackLinePts = (!rawGroupAFs.length && Number.isFinite(altResult.a0) && Array.isArray(altResult.aCoefs))
      ? (altResult.groups || []).map(g => {
          const loc = altResult.a0 + altResult.stressSpecs.reduce(
            (sum, sp, i) => sum + altResult.aCoefs[i] * transformWithSpec(sp, g.rawStresses[i]),
            0
          );
          return { x: transform(g.rawStresses[0]), y: loc, rawStresses: g.rawStresses };
        }).filter(pt => Number.isFinite(pt.x) && Number.isFinite(pt.y))
      : [];
    const linePts = (rawGroupAFs.length > 0
      ? rawGroupAFs.map(g => ({
          x: transform(g.rawStresses[0]),
          y: Math.log(g.scale),
        }))
      : fallbackLinePts.map(pt => ({ x: pt.x, y: pt.y }))
    ).sort((a, b) => a.x - b.x);

    const datasets = [];
    if (failPts.length > 0) {
      datasets.push({
        label: '실측 고장 시간 (ln t)',
        data: failPts,
        borderColor: p.red,
        backgroundColor: `${p.red}aa`,
        pointRadius: 3.5,
        showLine: false,
      });
    }
    if (ivPts.length > 0) {
      datasets.push({
        label: '구간/좌측 관측중단 중점 (ln t)',
        data: ivPts,
        borderColor: p.amber,
        backgroundColor: `${p.amber}bb`,
        pointRadius: 4.5,
        pointStyle: 'rectRot',
        showLine: false,
      });
    }
    const groupAFs = rawGroupAFs.length > 0
      ? rawGroupAFs
      : fallbackLinePts.map(pt => ({ rawStresses: pt.rawStresses, scale: Math.exp(pt.y) }));
    if (altResult.stressSpecs.length >= 2 && groupAFs.length >= 2) {
      const palette = altLinePalette(p.isBlack);
      const bySec = new Map();
      for (const g of groupAFs) {
        const key = g.rawStresses.slice(1).join(' / ');
        if (!bySec.has(key)) bySec.set(key, []);
        bySec.get(key).push({ x: transform(g.rawStresses[0]), y: Math.log(g.scale) });
      }
      let idx = 0;
      for (const [secKey, pts] of bySec.entries()) {
        pts.sort((a, b) => a.x - b.x);
        const color = palette[idx % palette.length];
        datasets.push({
          label: `${altResult.distribution !== 'lognormal' ? 'ln(η)' : 'μ'} (${altResult.stressSpecs.slice(1).map(s => s.name).join('/')}=${secKey})`,
          data: pts,
          borderColor: color,
          backgroundColor: color,
          borderWidth: 2.2,
          pointRadius: 4,
          showLine: pts.length >= 2,
          fill: false,
        });
        idx++;
      }
    } else if (linePts.length >= 2) {
      datasets.push({
        label: altResult.distribution !== 'lognormal' ? '추정 특성수명 ln(η)' : '추정 로그평균 (μ)',
        data: linePts,
        borderColor: p.accent,
        borderWidth: 2.2,
        pointRadius: 4,
        showLine: true,
        fill: false,
      });
    }
    if (altResult.useCondition) {
      const xUse = transform(altResult.useCondition.useValues[0]);
      const yUse = altResult.useCondition.locationLog;
      if (altResult.stressSpecs.length === 1 && linePts.length >= 2) {
        const nearest = Math.abs(linePts[0].x - xUse) <= Math.abs(linePts[linePts.length - 1].x - xUse)
          ? linePts[0]
          : linePts[linePts.length - 1];
        datasets.push({
          label: '사용 조건 외삽',
          data: [nearest, { x: xUse, y: yUse }],
          borderColor: p.green,
          borderWidth: 1.8,
          borderDash: [6, 4],
          pointRadius: 0,
          showLine: true,
          fill: false,
        });
      } else if (altResult.stressSpecs.length >= 2 && Number.isFinite(altResult.a0) && Array.isArray(altResult.aCoefs)) {
        const testXs = linePts.map(pt => pt.x);
        const secContrib = altResult.stressSpecs.slice(1).reduce((sum, sp, i) => {
          const uv = altResult.useCondition.useValues[i + 1];
          return sum + altResult.aCoefs[i + 1] * transformWithSpec(sp, uv);
        }, 0);
        const xNodes = [...new Set([Math.min(...testXs), Math.max(...testXs), xUse])].sort((a, b) => a - b);
        const extrapPts = xNodes.map(xv => ({
          x: xv,
          y: altResult.a0 + altResult.aCoefs[0] * xv + secContrib,
        }));
        datasets.push({
          label: '사용 조건 외삽선',
          data: extrapPts,
          borderColor: p.green,
          borderWidth: 1.8,
          borderDash: [6, 4],
          pointRadius: 0,
          showLine: true,
          fill: false,
        });
      }
      datasets.push({
        label: `사용 조건 (${altResult.useCondition.useValues[0]})`,
        data: [{ x: xUse, y: yUse }],
        borderColor: p.green,
        backgroundColor: p.green,
        pointRadius: 7,
        pointStyle: 'triangle',
        showLine: false,
      });
    }

    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOptions(xLabel, `ln(수명, ${unit})`, {
        plugins: {
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const xv = ctx.parsed.x;
                const yv = ctx.parsed.y;
                const lifeReal = Math.exp(yv);
                const xReal = spec0.type === 'reciprocal_k'
                  ? `${(1000 / xv - 273.15).toFixed(1)}°C`
                  : spec0.type === 'log'
                  ? `${fmtNiceLogVal(Math.exp(xv))} (ln=${xv.toFixed(2)})`
                  : spec0.type === 'reciprocal'
                  ? `${fmtNiceLogVal(1 / xv)}`
                  : `${xv.toFixed(3)}`;
                const txt = `${ctx.dataset.label}: ${xReal} · 수명 ${fmtNiceLogVal(lifeReal)}${unit === '시간' ? 'h' : unit}`;
                return (typeof window !== 'undefined' && window.innerWidth <= 768 && txt.length > 26)
                  ? [`${ctx.dataset.label}: ${xReal}`, `수명 ${fmtNiceLogVal(lifeReal)}${unit === '시간' ? 'h' : unit}`]
                  : txt;
              },
            },
          },
        },
      }),
    });
  },

  drawALTProbPlot(canvasId, altResult, unit = '시간', { showFreeLines = true, showUseLine = true } = {}) {
    const groups = altResult?.probPlotGroups || [];
    if (!groups.length) return;
    const p = themePalette();
    const palette = seriesPalette();
    const isWeibull = altResult.distribution === 'weibull' || altResult.distribution === 'exponential';
    const shapeSym = isWeibull ? 'β' : 'σ';
    const probTicks = [0.01, 0.05, 0.1, 0.25, 0.5, 0.632, 0.8, 0.9, 0.95, 0.99];
    const toY = (f) => isWeibull ? Math.log(-Math.log(1 - f)) : normalPPF(f);
    const toF = (y) => isWeibull ? (1 - Math.exp(-Math.exp(y))) : normalCDF(y);
    const toX = (loc, shape, y) => isWeibull ? (loc + y / shape) : (loc + y * shape);
    const tickObjs = probTicks.map(f => ({ value: toY(f), label: f === 0.632 ? '63.2%' : `${Math.round(f * 100)}%` }));
    const yLo = toY(0.01);
    const yHi = toY(0.98);
    const unitShort = unit === '시간' ? 'h' : unit;

    let xMin = Infinity;
    let xMax = -Infinity;
    const datasets = [];

    groups.forEach((g, idx) => {
      const color = palette[idx % palette.length];
      const obsPts = [];
      for (let i = 0; i < (g.times || []).length; i++) {
        const t = g.times[i];
        const f = g.fValues[i];
        if (!Number.isFinite(t) || t <= 0 || !Number.isFinite(f) || f <= 0 || f >= 1) continue;
        const xv = Math.log(t);
        const yv = toY(f);
        if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
        obsPts.push({ x: xv, y: yv });
        if (xv < xMin) xMin = xv;
        if (xv > xMax) xMax = xv;
      }
      if (obsPts.length > 0) {
        datasets.push({
          label: `${g.label} 관측점`,
          data: obsPts,
          borderColor: color,
          backgroundColor: color,
          pointRadius: 4,
          showLine: false,
        });
      }
      if (Number.isFinite(g.commonLoc) && Number.isFinite(g.commonShape) && g.commonShape > 0) {
        const x1 = toX(g.commonLoc, g.commonShape, yLo);
        const x2 = toX(g.commonLoc, g.commonShape, yHi);
        if (Number.isFinite(x1) && Number.isFinite(x2)) {
          datasets.push({
            label: `${g.label} 공통 ${shapeSym}=${g.commonShape.toFixed(2)}`,
            data: [{ x: x1, y: yLo }, { x: x2, y: yHi }],
            borderColor: color,
            borderWidth: 2.1,
            pointRadius: 0,
            showLine: true,
            fill: false,
          });
          xMin = Math.min(xMin, x1, x2);
          xMax = Math.max(xMax, x1, x2);
        }
      }
      if (showFreeLines && Number.isFinite(g.freeLoc) && Number.isFinite(g.freeShape) && g.freeShape > 0) {
        const x1 = toX(g.freeLoc, g.freeShape, yLo);
        const x2 = toX(g.freeLoc, g.freeShape, yHi);
        if (Number.isFinite(x1) && Number.isFinite(x2)) {
          datasets.push({
            label: `${g.label} 개별 ${shapeSym}=${g.freeShape.toFixed(2)}`,
            data: [{ x: x1, y: yLo }, { x: x2, y: yHi }],
            borderColor: `${color}bb`,
            borderWidth: 1.4,
            borderDash: [5, 4],
            pointRadius: 0,
            showLine: true,
            fill: false,
          });
        }
      }
    });

    if (showUseLine && altResult.useCondition && Number.isFinite(altResult.useCondition.locationLog) && Number.isFinite(altResult.shape) && altResult.shape > 0) {
      const uLoc = altResult.useCondition.locationLog;
      const x1 = toX(uLoc, altResult.shape, yLo);
      const x2 = toX(uLoc, altResult.shape, yHi);
      if (Number.isFinite(x1) && Number.isFinite(x2)) {
        datasets.push({
          label: `사용 조건 외삽 (${altResult.useCondition.useValues.join(' / ')})`,
          data: [{ x: x1, y: yLo }, { x: x2, y: yHi }],
          borderColor: p.green,
          borderWidth: 2.6,
          borderDash: [8, 4],
          pointRadius: 0,
          showLine: true,
          fill: false,
        });
        xMin = Math.min(xMin, x1, x2);
        xMax = Math.max(xMax, x1, x2);
      }
    }

    if (Number.isFinite(xMin) && Number.isFinite(xMax) && xMax > xMin) {
      const pad = Math.max(0.1, (xMax - xMin) * 0.04);
      datasets.push({
        label: 'B10 기준 (F=10%)',
        data: [{ x: xMin - pad, y: toY(0.10) }, { x: xMax + pad, y: toY(0.10) }],
        borderColor: `${p.muted}99`,
        borderWidth: 1.2,
        borderDash: [5, 5],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }

    const baseOpts = baseOptions(`수명 (${unitShort}, 로그 눈금)`, '누적 고장률 F(t) (%)', {
      xScale: {
        afterBuildTicks: (axis) => {
          const nice = buildNiceLogTicks(axis.min, axis.max);
          if (nice.length >= 2) axis.ticks = nice.map(t => ({ value: t.value }));
        },
        ticks: {
          color: p.muted,
          maxRotation: 0,
          autoSkip: true,
          maxTicksLimit: 7,
          callback: (v) => fmtNiceLogVal(Math.exp(v)),
        },
      },
      yScale: {
        min: toY(0.008),
        max: toY(0.985),
        afterBuildTicks: (axis) => {
          const filtered = selectNonOverlappingProbTicks(tickObjs, axis.min, axis.max);
          if (filtered.length >= 2) axis.ticks = filtered.map(t => ({ value: t.value }));
        },
        ticks: {
          color: p.muted,
          callback: (v) => {
            const hit = tickObjs.find(t => Math.abs(t.value - v) < 0.03);
            if (hit) return hit.label;
            return fmtProbPercentTick(toF(v));
          },
        },
      },
      plugins: {
        zoom: {
          pan: isCoarsePointer() ? { enabled: false, mode: 'xy' } : { enabled: true, mode: 'xy', modifierKey: 'ctrl' },
          zoom: isCoarsePointer()
            ? { wheel: { enabled: false }, pinch: { enabled: false }, mode: 'xy' }
            : { wheel: { enabled: true, modifierKey: 'ctrl' }, pinch: { enabled: false }, mode: 'xy' },
          limits: {
            x: { min: -25, max: 35, minRange: 0.05 },
            y: { min: -10, max: 10, minRange: 0.05 },
          },
        },
      },
    });
    baseOpts.plugins.legend = {
      ...baseOpts.plugins.legend,
      labels: {
        ...baseOpts.plugins.legend.labels,
        font: { size: 10.5 },
        boxWidth: 12,
        padding: 6,
        usePointStyle: false,
        filter: (item) => {
          const t = String(item.text || '');
          return !t.includes('관측점') && !t.includes('개별 β') && !t.includes('개별 σ');
        },
      },
    };
    baseOpts.plugins.tooltip = {
      ...baseOpts.plugins.tooltip,
      callbacks: {
        label: (ctx) => {
          const fPct = Math.max(0, Math.min(100, toF(ctx.parsed.y) * 100));
          return `${ctx.dataset.label}: ${fmtNiceLogVal(Math.exp(ctx.parsed.x))}${unitShort} (${fPct.toFixed(2)}%)`;
        },
      },
    };

    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOpts,
    });
  },

  drawWarrantyForecast(canvasId, monthly, mode = 'failures', intervalType = 'prediction', { autoZoomY = false } = {}) {
    const p = themePalette();
    const keyMap = {
      failures: { v: 'failures', ci: 'failures_CI', pi: 'failures_PI', pg: 'failures_Plugin', title: '월별 예상 고장 (건)' },
      cost: { v: 'cost', ci: 'cost_CI', pi: 'cost_PI', pg: 'cost_Plugin', title: '월별 예상 비용 (원)' },
      cumFailures: { v: 'cumulativeFailures', ci: 'cumulativeFailures_CI', pi: 'cumulativeFailures_PI', pg: 'cumulativeFailures_Plugin', title: '누적 예상 고장 (건)' },
      cumCost: { v: 'cumulativeCost', ci: 'cumulativeCost_CI', pi: 'cumulativeCost_PI', pg: 'cumulativeCost_Plugin', title: '누적 예상 비용 (원)' },
    };
    const cfg = keyMap[mode] || keyMap.failures;
    const labels = monthly.map(m => m.calendarLabel || `${m.month}개월`);

    const bandKey = intervalType === 'plugin' ? cfg.pg : intervalType === 'expected_ci' ? cfg.ci : cfg.pi;
    const bandLabel = intervalType === 'plugin' ? 'Plug-in 구간 (분포고정)' : intervalType === 'expected_ci' ? '기대값 CI' : 'Prediction Interval (JMP)';

    const hasSplitBars = mode === 'failures' && monthly.some(m => (m.futureFailures || 0) > 0);
    const datasets = [];
    if (hasSplitBars) {
      datasets.push(
        {
          type: 'bar',
          label: '기출하 확정분',
          data: monthly.map(m => Number((m.existingFailures ?? 0).toFixed(2))),
          backgroundColor: `${p.accent}33`,
          borderColor: `${p.accent}66`,
          borderWidth: 1,
          stack: 'fc',
          order: 10,
        },
        {
          type: 'bar',
          label: '신규 출하분',
          data: monthly.map(m => Number((m.futureFailures ?? 0).toFixed(2))),
          backgroundColor: `${p.amber}55`,
          borderColor: `${p.amber}99`,
          borderWidth: 1,
          stack: 'fc',
          order: 10,
        }
      );
    }
    if (intervalType !== 'expected_ci') {
      datasets.push({
        label: `${bandLabel} 상한`,
        data: monthly.map(m => m[bandKey]?.[1] ?? m[cfg.v]),
        borderColor: `${p.red}88`,
        borderDash: [6, 4],
        borderWidth: 1.6,
        pointRadius: 0,
        fill: false,
      });
    }
    datasets.push(
      {
        label: '기대값 CI 상한',
        data: monthly.map(m => m[cfg.ci]?.[1] ?? m[cfg.v]),
        borderColor: `${p.accent}55`,
        borderWidth: 1,
        pointRadius: 0,
        fill: '+1',
        backgroundColor: p.accentBg,
      },
      {
        label: '기대값 CI 하한',
        data: monthly.map(m => m[cfg.ci]?.[0] ?? m[cfg.v]),
        borderColor: `${p.accent}55`,
        borderWidth: 1,
        pointRadius: 0,
        fill: false,
      },
      {
        label: '기대 예측치',
        data: monthly.map(m => m[cfg.v]),
        borderColor: p.accent,
        backgroundColor: p.accent,
        borderWidth: 2.5,
        pointRadius: 2.5,
        fill: false,
      }
    );
    if (intervalType !== 'expected_ci') {
      datasets.push({
        label: `${bandLabel} 하한`,
        data: monthly.map(m => m[bandKey]?.[0] ?? m[cfg.v]),
        borderColor: `${p.red}66`,
        borderDash: [6, 4],
        borderWidth: 1.2,
        pointRadius: 0,
        fill: false,
      });
    }

    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { labels, datasets },
      options: baseOptions('예측 월', cfg.title, {
        xScale: { type: 'category' },
        yScale: autoZoomY ? { beginAtZero: false, grace: '10%' } : { beginAtZero: true },
        plugins: {
          legend: {
            labels: {
              filter: (item) => !String(item.text || '').includes('하한'),
            },
          },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const v = ctx.parsed.y;
                const isCost = mode === 'cost' || mode === 'cumCost';
                const valStr = isCost
                  ? `${Math.round(v).toLocaleString('ko-KR')}원`
                  : `${Number(v.toFixed(2)).toLocaleString('ko-KR')}건`;
                const txt = `${ctx.dataset.label}: ${valStr}`;
                return (typeof window !== 'undefined' && window.innerWidth <= 768 && txt.length > 26)
                  ? [`${ctx.dataset.label}:`, valStr]
                  : txt;
              },
            },
          },
        },
      }),
    });
  },

  drawSeasonality(canvasId, seasonality) {
    const p = themePalette();
    const labels = Array.from({ length: 12 }, (_, i) => `${i + 1}월`);
    this.createOrUpdate(canvasId, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: seasonality.method === 'age_adjusted_oe' ? '연령 보정 계절 지수 (O/E)' : '비보정 계절 지수',
            data: seasonality.seasonalIndices,
            backgroundColor: seasonality.seasonalIndices.map(v => v > 1.2 ? `${p.red}bb` : `${p.accent}aa`),
            borderRadius: 4,
          },
          {
            label: '기준선 (1.0)',
            type: 'line',
            data: Array(12).fill(1.0),
            borderColor: p.amber,
            borderDash: [5, 5],
            borderWidth: 1.5,
            pointRadius: 0,
          },
        ],
      },
      options: baseOptions('월', '계절 지수', {
        xScale: { type: 'category' },
        yScale: { beginAtZero: true },
      }),
    });
  },

  drawDegradationPaths(canvasId, units, threshold, tMax, predictFn, unit = '시간') {
    const palette = seriesPalette();
    const obsVals = units.flatMap(u => u.points.map(pt => pt.value)).filter(Number.isFinite);
    const yObsMin = Math.min(...obsVals, threshold);
    const yObsMax = Math.max(...obsVals, threshold);
    const span = Math.max(yObsMax - yObsMin, Math.abs(yObsMax) * 0.1, 1);
    const yClipLo = yObsMin - span * 0.35;
    const yClipHi = yObsMax + span * 0.35;

    const datasets = [];
    units.forEach((u, idx) => {
      const color = palette[idx % palette.length];
      datasets.push({
        label: u.id,
        data: u.points.map(pt => ({ x: pt.time, y: pt.value })),
        borderColor: color,
        backgroundColor: color,
        pointRadius: 4,
        showLine: false,
      });
      if (u.bestModel && predictFn) {
        const tMinObs = u.points.length ? Math.min(...u.points.map(pt => pt.time)) : 0;
        const pred = predictFn(u.bestModel, u.bestModel.model, tMax, 60, tMinObs)
          .filter(pt => Number.isFinite(pt.value) && pt.value >= yClipLo && pt.value <= yClipHi);
        datasets.push({
          label: `${u.id} 적합`,
          data: pred.map(pt => ({ x: pt.time, y: pt.value })),
          borderColor: color,
          borderWidth: 1.6,
          borderDash: [4, 3],
          pointRadius: 0,
          showLine: true,
          fill: false,
        });
      }
    });
    const p = themePalette();
    datasets.push({
      label: `임계값 (${threshold})`,
      data: [{ x: 0, y: threshold }, { x: tMax, y: threshold }],
      borderColor: p.isBlack ? '#e2e8f0' : '#1e293b',
      borderWidth: 2,
      borderDash: [8, 4],
      pointRadius: 0,
      showLine: true,
      fill: false,
    });

    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOptions(formatTimeAxis(unit), '측정 열화량', {
        plugins: {
          legend: {
            labels: {
              filter: (item) => {
                const t = String(item.text || '');
                if (t.includes('임계값')) return true;
                if (units.length > 8) return false;
                return !t.includes(' 적합');
              },
            },
          },
        },
      }),
    });
  },

  drawADTRawPaths(canvasId, adtResult, unit = '시간', options = {}) {
    const { showThreshold = true } = options;
    const p = themePalette();
    const palette = seriesPalette();
    const fmtStress = (pr) => {
      if (Array.isArray(pr.rawStresses) && pr.rawStresses.length > 1) {
        return pr.rawStresses.map((v, j) => {
          const nm = adtResult.stressSpecs?.[j]?.name || `S${j + 1}`;
          return `${nm}=${v}`;
        }).join(' / ');
      }
      const sp0 = adtResult.stressSpecs?.[0];
      if (!sp0 || sp0.type === 'reciprocal_k') return `${pr.stress}°C`;
      return `${sp0.name}=${pr.stress}`;
    };
    const levelKeys = [...new Set(adtResult.pathResults.map(pr => fmtStress(pr)))].sort();
    const levelColor = (k) => palette[Math.max(0, levelKeys.indexOf(k)) % palette.length];
    const tMaxObs = Math.max(...adtResult.pathResults.flatMap(pr => pr.points.map(pt => pt.time)), 1);
    const tMax = tMaxObs * 1.1;
    const seenLevel = new Set();
    const datasets = [];

    for (const pr of adtResult.pathResults) {
      const key = fmtStress(pr);
      const color = levelColor(key);
      const isFirst = !seenLevel.has(key);
      seenLevel.add(key);
      datasets.push({
        label: isFirst ? `${key} 관측` : `${pr.id}`,
        data: pr.points.map(pt => ({ x: pt.time, y: pt.value })),
        borderColor: color,
        backgroundColor: color,
        pointRadius: 3.5,
        showLine: false,
      });
      const linePts = [];
      for (let i = 0; i <= 25; i++) {
        const t = (tMax * i) / 25;
        let y;
        if (adtResult.pathModel === 'exponential') y = Math.exp(pr.aRaw + pr.b * t);
        else if (adtResult.pathModel === 'sqrt') y = pr.a + pr.b * Math.sqrt(Math.max(t, 0));
        else y = pr.a + pr.b * t;
        if (Number.isFinite(y)) linePts.push({ x: t, y });
      }
      datasets.push({
        label: `${pr.id} (${key})`,
        data: linePts,
        borderColor: color,
        borderWidth: 1.4,
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }
    if (showThreshold) {
      datasets.push({
        label: `임계값 (${adtResult.threshold})`,
        data: [{ x: 0, y: adtResult.threshold }, { x: tMax, y: adtResult.threshold }],
        borderColor: p.red,
        borderWidth: 1.8,
        borderDash: [6, 4],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }

    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOptions(formatTimeAxis(unit), '측정 열화량', {
        yScale: showThreshold ? {} : { grace: '10%' },
        plugins: {
          legend: {
            labels: {
              color: themePalette().text,
              font: { family: "'Inter', sans-serif", size: 10 },
              filter: (item) => item.text.includes('관측') || item.text.startsWith('임계값'),
            },
          },
        },
      }),
    });
  },

  drawADTArrhenius(canvasId, adtResult) {
    const p = themePalette();
    const specs = adtResult.stressSpecs || [{ name: '온도 (°C)', type: 'reciprocal_k', useVal: adtResult.useTemp }];

    // 다요인(p >= 2) GLL: 관측 ln|b| vs 예측 ln|b| 적합 진단 플롯
    if (specs.length >= 2) {
      const pts = adtResult.pathResults.map(pr => ({
        x: pr.predLnB ?? Math.log(pr.absB),
        y: Math.log(pr.absB),
      }));
      const vals = pts.flatMap(pt => [pt.x, pt.y]).filter(Number.isFinite);
      const minV = vals.length > 0 ? Math.min(...vals) : 0;
      const maxV = vals.length > 0 ? Math.max(...vals) : 1;
      const pad = (maxV - minV) * 0.1 || 0.5;
      this.createOrUpdate(canvasId, {
        type: 'scatter',
        data: {
          datasets: [
            {
              label: '개별 시료 (예측 vs 관측)',
              data: pts,
              borderColor: p.red,
              backgroundColor: p.red,
              pointRadius: 4.5,
              showLine: false,
            },
            {
              label: '완벽 적합선 (y = x)',
              data: [{ x: minV - pad, y: minV - pad }, { x: maxV + pad, y: maxV + pad }],
              borderColor: p.accent,
              borderWidth: 2,
              borderDash: [5, 4],
              pointRadius: 0,
              showLine: true,
              fill: false,
            },
          ],
        },
        options: baseOptions('예측 ln(|열화 속도 b|)', '관측 ln(|열화 속도 b|)'),
      });
      return;
    }

    const sp0 = specs[0];
    const xLabel = sp0.type === 'reciprocal_k'
      ? '1000 / T (K⁻¹)'
      : sp0.type === 'log'
      ? `ln(${sp0.name})`
      : sp0.type === 'reciprocal'
      ? `1 / (${sp0.name})`
      : sp0.name;
    const xTransform = (val) => {
      if (sp0.type === 'reciprocal_k') return 1000 / (val + 273.15);
      if (sp0.type === 'log') return Math.log(val);
      if (sp0.type === 'reciprocal') return 1 / val;
      return val;
    };
    const unitPts = adtResult.pathResults.map(pr => ({
      x: Array.isArray(pr.xVals) ? pr.xVals[0] : (1000 / pr.tempK),
      y: Math.log(pr.absB),
    }));
    const useVal = sp0.useVal ?? adtResult.useTemp;
    const useX = xTransform(useVal);
    const minX = Math.min(useX, ...unitPts.map(pt => pt.x));
    const maxX = Math.max(useX, ...unitPts.map(pt => pt.x));
    const b0 = adtResult.intercept;
    const b1 = adtResult.slope;
    const linePts = [
      { x: minX, y: b0 + b1 * minX },
      { x: maxX, y: b0 + b1 * maxX },
    ];
    const useLabel = sp0.type === 'reciprocal_k' ? `사용 조건 (${useVal}°C)` : `사용 조건 (${useVal})`;

    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: {
        datasets: [
          {
            label: '개별 시료 ln|b|',
            data: unitPts,
            borderColor: p.red,
            backgroundColor: p.red,
            pointRadius: 4.5,
            showLine: false,
          },
          {
            label: sp0.type === 'reciprocal_k' ? 'Arrhenius 회귀선' : '가속 회귀선',
            data: linePts,
            borderColor: p.accent,
            borderWidth: 2,
            pointRadius: 0,
            showLine: true,
            fill: false,
          },
          {
            label: useLabel,
            data: [{ x: useX, y: b0 + b1 * useX }],
            borderColor: p.green,
            backgroundColor: p.green,
            pointRadius: 7,
            pointStyle: 'triangle',
            showLine: false,
          },
        ],
      },
      options: baseOptions(xLabel, 'ln(|열화 속도 b|)', {
        plugins: {
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const xv = ctx.parsed.x;
                const yv = ctx.parsed.y;
                const xReal = sp0.type === 'reciprocal_k'
                  ? `${(1000 / xv - 273.15).toFixed(1)}°C`
                  : `${xv.toFixed(3)}`;
                return `${ctx.dataset.label}: ${xReal} · |b|=${fmtClippedRawVal(Math.exp(yv))}`;
              },
            },
          },
        },
      }),
    });
  },

  /**
   * 경쟁 위험(Competing Risks) — 모드별 F_k(t) 및 시스템 F_sys(t) 곡선 오버레이
   */
  drawCompetingRisks(canvasId, crResult, sysState, unit = '시간') {
    if (!crResult || !sysState?.curve?.t?.length) return;
    const palette = seriesPalette();
    const p = themePalette();
    const tArr = sysState.curve.t;
    const datasets = [
      {
        label: '전체 시스템 F_sys(t)',
        data: tArr.map((t, i) => ({ x: t, y: sysState.curve.fSys[i] * 100 })),
        borderColor: p.accent,
        borderWidth: 2.8,
        pointRadius: 0,
        showLine: true,
        fill: false,
      },
    ];
    let colorIdx = 1;
    for (const [modeName, fArr] of Object.entries(sysState.curve.modes || {})) {
      const color = palette[colorIdx % palette.length];
      colorIdx++;
      datasets.push({
        label: `모드: ${modeName}`,
        data: tArr.map((t, i) => ({ x: t, y: fArr[i] * 100 })),
        borderColor: color,
        borderWidth: 1.6,
        borderDash: [5, 4],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }
    if (tArr.length >= 2) {
      datasets.push({
        label: 'B10 기준 (F=10%)',
        data: [{ x: tArr[0], y: 10 }, { x: tArr[tArr.length - 1], y: 10 }],
        borderColor: `${p.muted}99`,
        borderWidth: 1.3,
        borderDash: [5, 5],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }
    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(formatTimeAxis(unit), '누적 고장 확률 F(t) (%)', {
        yScale: { min: 0, max: 100 },
      }),
    });
  },

  /**
   * 다중 그룹(A/B) 확률지 동시 오버레이 (실제 % 눈금 + 실제 시간 눈금)
   */
  drawMultiGroupProbPlot(canvasId, groupItems, distName, unit = '시간', { showCI = false, targetB10 = null } = {}) {
    if (!Array.isArray(groupItems) || groupItems.length === 0) return;
    const p = themePalette();
    const palette = seriesPalette();
    const distKey = String(distName || '').toLowerCase();
    const isWeibull = distKey.includes('weibull') || distKey.includes('mixture');
    const isLogN = distKey.includes('lognormal');
    const isExp = distKey.includes('exponential');
    const isLogX = isWeibull || isLogN;

    const probTicks = [0.01, 0.05, 0.1, 0.25, 0.5, 0.632, 0.8, 0.9, 0.95, 0.99];
    const toY = (f) => {
      if (isWeibull) return Math.log(-Math.log(1 - f));
      if (isExp) return -Math.log(1 - f);
      return normalPPF(f);
    };
    const fromY = (y) => {
      if (isWeibull) return 1 - Math.exp(-Math.exp(y));
      if (isExp) return 1 - Math.exp(-y);
      return normalCDF(y);
    };
    const tickObjs = probTicks.map(f => ({ value: toY(f), label: f === 0.632 ? '63.2%' : `${Math.round(f * 100)}%` }));
    const fmtTickTime = (v) => isLogX ? fmtNiceLogVal(Math.exp(v)) : fmtLinearTickVal(v);

    let xMinAll = Infinity;
    let xMaxAll = -Infinity;
    let yMinAll = Infinity;
    let yMaxAll = -Infinity;
    groupItems.forEach(g => {
      const pp = g.result?.probPlot;
      if (!pp) return;
      for (const x of [...pp.xLine, ...pp.xPts]) {
        if (x < xMinAll) xMinAll = x;
        if (x > xMaxAll) xMaxAll = x;
      }
      for (const y of [...pp.yLine, ...pp.yPts]) {
        if (y < yMinAll) yMinAll = y;
        if (y > yMaxAll) yMaxAll = y;
      }
    });
    if (Number.isFinite(targetB10) && targetB10 > 0) {
      const txRange = isLogX ? Math.log(targetB10) : targetB10;
      if (Number.isFinite(txRange)) {
        if (txRange < xMinAll) xMinAll = txRange;
        if (txRange > xMaxAll) xMaxAll = txRange;
      }
    }
    const spanX = Number.isFinite(xMaxAll - xMinAll) ? Math.max(0.2, xMaxAll - xMinAll) : 1;
    const bandMinX = xMinAll - spanX * 0.05;
    const bandMaxX = xMaxAll + spanX * 0.05;

    const datasets = [];
    groupItems.forEach((g, idx) => {
      const pp = g.result?.probPlot;
      if (!pp) return;
      const color = palette[(g.colorIndex ?? idx) % palette.length];
      datasets.push({
        label: `${g.name} 관측점`,
        data: pp.xPts.map((x, i) => ({ x, y: pp.yPts[i] })),
        borderColor: color,
        backgroundColor: color,
        pointRadius: 4,
        showLine: false,
      });
      datasets.push({
        label: `${g.name} 적합선`,
        data: pp.xLine.map((x, i) => ({ x, y: pp.yLine[i] })),
        borderColor: color,
        borderWidth: 2,
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
      if (showCI && g.result?.plotData?.x && g.result?.plotData?.cdfLower && g.result?.plotData?.cdfUpper) {
        const pd = g.result.plotData;
        const mapBand = (arr) => pd.x
          .map((t, i) => {
            const f = arr[i];
            if (f === null || f === undefined || !Number.isFinite(f)) return null;
            if (f < 0.005 || f > 0.995) return null;
            if (isLogX && t <= 0) return null;
            const xv = isLogX ? Math.log(t) : t;
            if (xv < bandMinX || xv > bandMaxX) return null;
            const yv = toY(f);
            if (!Number.isFinite(yv)) return null;
            return { x: xv, y: yv };
          })
          .filter(Boolean);
        const loPts = mapBand(pd.cdfLower);
        const hiPts = mapBand(pd.cdfUpper);
        if (loPts.length >= 2) {
          datasets.push({
            label: `${g.name} CI 하한`,
            data: loPts,
            borderColor: `${color}66`,
            borderWidth: 1.1,
            borderDash: [5, 4],
            pointRadius: 0,
            showLine: true,
            fill: false,
          });
        }
        if (hiPts.length >= 2) {
          datasets.push({
            label: `${g.name} CI 상한`,
            data: hiPts,
            borderColor: `${color}66`,
            borderWidth: 1.1,
            borderDash: [5, 4],
            pointRadius: 0,
            showLine: true,
            fill: false,
          });
        }
      }
    });

    if (Number.isFinite(xMinAll) && Number.isFinite(xMaxAll)) {
      datasets.push({
        label: 'B10 기준 (10%)',
        data: [{ x: xMinAll - spanX * 0.1, y: toY(0.10) }, { x: xMaxAll + spanX * 0.1, y: toY(0.10) }],
        borderColor: `${p.muted}88`,
        borderWidth: 1.2,
        borderDash: [5, 5],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }
    if (Number.isFinite(targetB10) && targetB10 > 0 && Number.isFinite(yMinAll) && Number.isFinite(yMaxAll)) {
      const tx = isLogX ? Math.log(targetB10) : targetB10;
      datasets.push({
        label: `목표 B10 (${fmtNiceLogVal(targetB10)}${unit === '시간' ? 'h' : unit})`,
        data: [{ x: tx, y: yMinAll }, { x: tx, y: yMaxAll }],
        borderColor: p.amber,
        borderWidth: 1.6,
        borderDash: [6, 4],
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }

    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOptions(
        isLogX ? `수명 (${unit}, 로그 눈금)` : `수명 (${unit})`,
        '누적 고장 확률 F(t) (%)',
        {
          xScale: {
            ...(Number.isFinite(xMinAll) && Number.isFinite(xMaxAll)
              ? { min: isExp ? Math.max(0, xMinAll - spanX * 0.12) : xMinAll - spanX * 0.12, max: xMaxAll + spanX * 0.12 }
              : {}),
            ...(isLogX ? {
              afterBuildTicks: (axis) => {
                const nice = buildNiceLogTicks(axis.min, axis.max);
                if (nice.length >= 2) axis.ticks = nice.map(t => ({ value: t.value }));
              },
            } : {}),
            ticks: { color: p.muted, callback: (val) => fmtTickTime(val) },
          },
          yScale: {
            ...(isExp ? { min: 0 } : {}),
            afterBuildTicks: (axis) => {
              const filtered = selectNonOverlappingProbTicks(tickObjs, axis.min, axis.max);
              if (filtered.length >= 2) axis.ticks = filtered.map(t => ({ value: t.value }));
            },
            ticks: {
              color: p.muted,
              autoSkip: false,
              callback: (val) => {
                const hit = tickObjs.find(t => Math.abs(t.value - val) < 0.03);
                if (hit) return hit.label;
                return fmtProbPercentTick(Math.max(0, Math.min(1, fromY(val))));
              },
            },
          },
          plugins: {
            legend: {
              labels: {
                filter: (item) => {
                  const t = String(item.text || '');
                  return !t.includes('관측점') && !t.includes('CI 하한');
                },
              },
            },
            zoom: {
              pan: isCoarsePointer() ? { enabled: false, mode: 'xy' } : { enabled: true, mode: 'xy', modifierKey: 'ctrl' },
              zoom: isCoarsePointer()
                ? { wheel: { enabled: false }, pinch: { enabled: false }, mode: 'xy' }
                : { wheel: { enabled: true, modifierKey: 'ctrl' }, pinch: { enabled: false }, mode: 'xy' },
              limits: {
                x: isLogX ? { min: -25, max: 35, minRange: 0.05 } : { min: isExp ? 0 : undefined, minRange: 1e-6 },
                y: { min: isExp ? 0 : -10, max: 10, minRange: 0.05 },
              },
            },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const y = ctx.parsed.y;
                  const fPct = Math.max(0, Math.min(1, fromY(y))) * 100;
                  const fStr = Number.isFinite(fPct) ? `${fPct.toFixed(2)}%` : `y=${y.toFixed(2)}`;
                  return `${ctx.dataset.label}: ${fmtTickTime(ctx.parsed.x)} ${unit} (${fStr})`;
                },
              },
            },
          },
        }
      ),
    });
  },
  drawBurnInTradeoff(canvasId, biResult, unit = '시간') {
    if (!biResult?.curve?.length) return;
    const p = themePalette();
    const curve = biResult.curve;
    const ppmPts = curve.map(pt => ({ x: pt.tBurnIn, y: pt.fieldPpm }));
    const scrapPts = curve.map(pt => ({ x: pt.tBurnIn, y: pt.scrapPct }));
    const maxPpm = Math.max(1, ...ppmPts.map(d => d.y));

    const datasets = [
      {
        label: '필드 보증 불량률 (PPM)',
        data: ppmPts,
        borderColor: p.accent,
        backgroundColor: p.accentBg,
        borderWidth: 2.4,
        pointRadius: 0,
        pointStyle: 'line',
        yAxisID: 'y',
        fill: false,
      },
      {
        label: '공장 폐기율 (%)',
        data: scrapPts,
        borderColor: p.red,
        backgroundColor: p.red,
        borderWidth: 2.0,
        borderDash: [6, 4],
        pointRadius: 0,
        pointStyle: 'line',
        yAxisID: 'y1',
        fill: false,
      },
    ];

    const targetPpm = biResult.inputs?.targetFieldPpm;
    if (Number.isFinite(targetPpm) && targetPpm > 0) {
      datasets.push({
        label: `목표 불량률 (${Math.round(targetPpm).toLocaleString('ko-KR')} ppm)`,
        data: [{ x: 0, y: targetPpm }, { x: biResult.tMax, y: targetPpm }],
        borderColor: p.amber,
        borderWidth: 1.5,
        borderDash: [5, 5],
        pointRadius: 0,
        pointStyle: 'line',
        yAxisID: 'y',
        fill: false,
      });
    }

    if (biResult.eligible && biResult.optimal.tBurnIn > 0) {
      const opt = biResult.optimal;
      datasets.push({
        label: `최적 번인 t_b* (${Math.round(opt.tBurnIn).toLocaleString('ko-KR')})`,
        data: [{ x: opt.tBurnIn, y: 0 }, { x: opt.tBurnIn, y: maxPpm * 1.05 }],
        borderColor: p.green,
        borderWidth: 1.6,
        borderDash: [4, 4],
        pointRadius: 0,
        pointStyle: 'line',
        yAxisID: 'y',
        fill: false,
      });
      datasets.push({
        label: '최적점 PPM',
        data: [{ x: opt.tBurnIn, y: opt.fieldPpm }],
        borderColor: p.green,
        backgroundColor: p.green,
        pointRadius: 7,
        pointStyle: 'circle',
        showLine: false,
        yAxisID: 'y',
      });
    }

    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(`등가 번인 시간 t_b (${unit === '시간' ? 'h' : unit})`, '필드 보증 불량률 (PPM)', {
        xScale: { min: 0, max: biResult.tMax },
        yScale: {
          min: 0,
          grace: '8%',
          ticks: {
            color: p.muted,
            callback: (v) => Math.round(v).toLocaleString('ko-KR'),
          },
        },
        plugins: {
          legend: { labels: { color: p.text, font: { family: "'Inter', sans-serif", size: 11 }, usePointStyle: true } },
        },
        root: {
          scales: {
            x: {
              type: 'linear',
              min: 0,
              max: biResult.tMax,
              title: { display: true, text: `등가 번인 시간 t_b (${unit === '시간' ? 'h' : unit})`, color: p.muted },
              ticks: { color: p.muted, callback: (v) => Number(v).toLocaleString('ko-KR') },
              grid: { color: p.grid },
            },
            y: {
              position: 'left',
              min: 0,
              grace: '8%',
              title: { display: true, text: '필드 보증 불량률 (PPM)', color: p.muted },
              ticks: { color: p.muted, callback: (v) => Math.round(v).toLocaleString('ko-KR') },
              grid: { color: p.grid },
            },
            y1: {
              position: 'right',
              min: 0,
              grace: '8%',
              title: { display: true, text: '공장 폐기율 (%)', color: p.muted },
              ticks: { color: p.muted, callback: (v) => `${Number(v).toFixed(1)}%` },
              grid: { drawOnChartArea: false },
            },
          },
        },
      }),
    });
  },

  drawBurnInCost(canvasId, biResult, unit = '시간') {
    if (!biResult?.curve?.length) return;
    const p = themePalette();
    const valid = biResult.curve.filter(pt => Number.isFinite(pt.totalCost) && pt.survival >= 0.05);
    if (valid.length === 0) return;

    const datasets = [
      {
        label: '총 기대비용 C(t_b)',
        data: valid.map(pt => ({ x: pt.tBurnIn, y: pt.totalCost })),
        borderColor: p.accent,
        backgroundColor: p.accentBg,
        borderWidth: 2.5,
        pointRadius: 0,
        pointStyle: 'line',
        fill: false,
      },
      {
        label: '필드 보증 비용',
        data: valid.map(pt => ({ x: pt.tBurnIn, y: pt.fieldCostPerGood })),
        borderColor: p.amber,
        borderWidth: 1.8,
        borderDash: [6, 4],
        pointRadius: 0,
        pointStyle: 'line',
        fill: false,
      },
      {
        label: '공장 번인·폐기 비용',
        data: valid.map(pt => ({ x: pt.tBurnIn, y: pt.factoryCostPerGood })),
        borderColor: p.purple,
        borderWidth: 1.8,
        borderDash: [4, 4],
        pointRadius: 0,
        pointStyle: 'line',
        fill: false,
      },
    ];

    if (biResult.eligible && biResult.optimal.tBurnIn > 0) {
      datasets.push({
        label: `최적 비용 t_b* (${Math.round(biResult.optimal.tBurnIn).toLocaleString('ko-KR')})`,
        data: [{ x: biResult.optimal.tBurnIn, y: biResult.optimal.totalCost }],
        borderColor: p.red,
        backgroundColor: p.red,
        pointRadius: 7,
        pointStyle: 'circle',
        showLine: false,
      });
    }

    const validMaxX = valid.length > 0 ? valid[valid.length - 1].tBurnIn : biResult.tMax;
    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(`등가 번인 시간 t_b (${unit === '시간' ? 'h' : unit})`, '양품 1대당 기대비용 (원)', {
        xScale: { min: 0, max: Math.max(1e-6, validMaxX), ticks: { color: p.muted, callback: (v) => Number(v).toLocaleString('ko-KR') } },
        yScale: {
          beginAtZero: true,
          grace: '8%',
          ticks: { color: p.muted, callback: (v) => Math.round(v).toLocaleString('ko-KR') },
        },
        plugins: {
          legend: { labels: { color: p.text, font: { family: "'Inter', sans-serif", size: 11 }, usePointStyle: true } },
        },
      }),
    });
  },

  drawDestructivePaths(canvasId, destResult, unit = '시간', { showThreshold = true, showBands = true } = {}) {
    if (!destResult?.scatterGroups?.length) return;
    const p = themePalette();
    const palette = seriesPalette();
    const datasets = [];
    let maxT = 0;

    const fmtGroupLabel = (g) => {
      if (!destResult.stressSpecs?.length) return '관측 조건';
      return g.rawStresses.map((v, j) => {
        const sp = destResult.stressSpecs[j];
        if (sp?.type === 'reciprocal_k') return `${v}°C`;
        return `${sp?.name || `S${j + 1}`}=${v}`;
      }).join(' / ');
    };

    destResult.scatterGroups.forEach((g, idx) => {
      const color = palette[idx % palette.length];
      const lbl = fmtGroupLabel(g);
      for (const pt of g.points) if (pt.time > maxT) maxT = pt.time;
      datasets.push({
        label: `${lbl} 실측`,
        data: g.points.map(pt => ({ x: pt.time, y: pt.value })),
        borderColor: color,
        backgroundColor: `${color}bb`,
        pointRadius: 3.8,
        pointStyle: 'circle',
        showLine: false,
      });
      const isLnDist = destResult.responseDist === 'lognormal';
      datasets.push({
        label: isLnDist ? `${lbl} 중앙값 exp(μ)` : `${lbl} μ(t)`,
        data: g.curve.map(c => ({ x: c.time, y: c.mean })),
        borderColor: color,
        borderWidth: 2.2,
        pointRadius: 0,
        pointStyle: 'line',
        showLine: true,
        fill: false,
      });
      if (showBands) {
        datasets.push({
          label: isLnDist ? `${lbl} exp(μ+2σ)` : `${lbl} +2σ`,
          data: g.curve.map(c => ({ x: c.time, y: c.upper2s })),
          borderColor: `${color}66`,
          borderWidth: 1.1,
          borderDash: [4, 3],
          pointRadius: 0,
          showLine: true,
          fill: '+1',
          backgroundColor: `${color}14`,
        });
        datasets.push({
          label: isLnDist ? `${lbl} exp(μ-2σ)` : `${lbl} -2σ`,
          data: g.curve.map(c => ({ x: c.time, y: c.lower2s })),
          borderColor: `${color}66`,
          borderWidth: 1.1,
          borderDash: [4, 3],
          pointRadius: 0,
          showLine: true,
          fill: false,
        });
      }
    });

    if (showThreshold && Number.isFinite(destResult.threshold)) {
      datasets.push({
        label: `임계값 (${destResult.threshold})`,
        data: [{ x: 0, y: destResult.threshold }, { x: Math.max(1, maxT * 1.05), y: destResult.threshold }],
        borderColor: p.isBlack ? '#e2e8f0' : '#1e293b',
        borderWidth: 2,
        borderDash: [8, 4],
        pointRadius: 0,
        pointStyle: 'line',
        showLine: true,
        fill: false,
      });
    }

    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOptions(formatTimeAxis(unit), '측정 강도 / 열화량', {
        plugins: {
          legend: {
            labels: {
              color: p.text,
              font: { family: "'Inter', sans-serif", size: 10.5 },
              usePointStyle: true,
              filter: (item) => !String(item.text || '').endsWith('+2σ') && !String(item.text || '').endsWith('-2σ'),
            },
          },
        },
      }),
    });
  },

  drawRbdCurves(canvasId, rbdResult, unit = '시간') {
    if (!rbdResult?.curve?.t?.length) return;
    const p = themePalette();
    const palette = seriesPalette();
    const tArr = rbdResult.curve.t;
    const datasets = [
      {
        label: '시스템 전체 R_sys(t)',
        data: tArr.map((t, i) => ({ x: t, y: rbdResult.curve.rSys[i] * 100 })),
        borderColor: p.accent,
        backgroundColor: p.accentBg,
        borderWidth: 2.8,
        pointRadius: 0,
        pointStyle: 'line',
        fill: false,
      },
    ];
    rbdResult.stages.forEach((st, idx) => {
      const color = palette[(idx + 1) % palette.length];
      datasets.push({
        label: st.name,
        data: tArr.map((t, i) => ({ x: t, y: rbdResult.curve.rStages[idx][i] * 100 })),
        borderColor: color,
        borderWidth: 1.6,
        borderDash: [5, 4],
        pointRadius: 0,
        pointStyle: 'line',
        fill: false,
      });
    });
    const tMax = tArr[tArr.length - 1];
    datasets.push({
      label: `목표 R_sys* (${(rbdResult.targetSysR * 100).toFixed(1)}%)`,
      data: [{ x: 0, y: rbdResult.targetSysR * 100 }, { x: tMax, y: rbdResult.targetSysR * 100 }],
      borderColor: p.green,
      borderWidth: 1.5,
      borderDash: [6, 4],
      pointRadius: 0,
      pointStyle: 'line',
      fill: false,
    });
    datasets.push({
      label: `임무시간 t_M (${Math.round(rbdResult.missionTime).toLocaleString('ko-KR')})`,
      data: [{ x: rbdResult.missionTime, y: 0 }, { x: rbdResult.missionTime, y: 100 }],
      borderColor: p.amber,
      borderWidth: 1.5,
      borderDash: [4, 4],
      pointRadius: 0,
      pointStyle: 'line',
      fill: false,
    });

    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(formatTimeAxis(unit), '신뢰도 R(t) (%)', {
        xScale: { min: 0, max: tMax, ticks: { color: p.muted, callback: (v) => Number(v).toLocaleString('ko-KR') } },
        yScale: { min: 0, max: 100 },
        plugins: {
          legend: { labels: { color: p.text, font: { family: "'Inter', sans-serif", size: 11 }, usePointStyle: true } },
        },
      }),
    });
  },

  drawRbdImportance(canvasId, rbdResult) {
    if (!rbdResult?.stages?.length) return;
    const p = themePalette();
    const labels = rbdResult.stages.map(s => s.name);
    this.createOrUpdate(canvasId, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Criticality 중요도 I_CR (%)',
            data: rbdResult.stages.map(s => Number((s.criticalityStage * 100).toFixed(2))),
            backgroundColor: rbdResult.stages.map(s => s.isBottleneck ? `${p.red}cc` : `${p.accent}aa`),
            borderRadius: 4,
          },
          {
            label: 'Birnbaum 중요도 I_B (%)',
            data: rbdResult.stages.map(s => Number((s.birnbaumStage * 100).toFixed(2))),
            backgroundColor: `${p.amber}99`,
            borderRadius: 4,
          },
        ],
      },
      options: baseOptions('중요도 (%)', '', {
        root: { indexAxis: 'y' },
        xScale: { type: 'linear', min: 0, max: 100 },
        yScale: { type: 'category' },
        plugins: {
          legend: { labels: { color: p.text, font: { family: "'Inter', sans-serif", size: 11 } } },
        },
      }),
    });
  },

  drawDuanePlot(canvasId, growthResult, unit = '시간') {
    if (!growthResult?.duaneCurve?.length) return;
    const p = themePalette();
    const uShort = unit === '시간' ? 'h' : unit;
    const rawCurve = growthResult.duaneCurve;
    const tMin = rawCurve[0].t;
    let tMax = rawCurve[rawCurve.length - 1].t;
    const proj = growthResult.projection;
    const hasReachableGoal = proj?.status === 'projected' && Number.isFinite(proj.tGoal) && proj.tGoal > tMin;
    if (hasReachableGoal && proj.tGoal > tMax && proj.tGoal <= Math.max(growthResult.totalTime, tMax) * 50) {
      tMax = proj.tGoal * 1.15;
    }
    const curve = (tMax > rawCurve[rawCurve.length - 1].t && growthResult.lambdaMLE > 0 && growthResult.betaMLE > 0)
      ? Array.from({ length: 60 }, (_, i) => {
          const t = tMin * Math.pow(tMax / tMin, i / 59);
          const cumMTBF = Math.pow(t, 1 - growthResult.betaMLE) / growthResult.lambdaMLE;
          const instMTBF = cumMTBF / growthResult.betaMLE;
          return { t, cumMTBF, instMTBF };
        })
      : rawCurve;

    const datasets = [
      {
        label: '실측 누적 MTBF (t_i / i)',
        data: growthResult.duanePoints.map(pt => ({ x: pt.t, y: pt.cumMTBF })),
        borderColor: p.red,
        backgroundColor: p.red,
        pointRadius: 4.5,
        pointStyle: 'circle',
        showLine: false,
      },
      {
        label: 'Crow-AMSAA 순간 MTBF',
        data: curve.map(pt => ({ x: pt.t, y: pt.instMTBF })),
        borderColor: p.accent,
        borderWidth: 2.5,
        pointRadius: 0,
        pointStyle: 'line',
        showLine: true,
        fill: false,
      },
      {
        label: 'Crow-AMSAA 누적 MTBF',
        data: curve.map(pt => ({ x: pt.t, y: pt.cumMTBF })),
        borderColor: p.purple,
        borderWidth: 1.8,
        borderDash: [5, 4],
        pointRadius: 0,
        pointStyle: 'line',
        showLine: true,
        fill: false,
      },
    ];

    if (growthResult.projection?.targetMTBF > 0) {
      const mGoal = growthResult.projection.targetMTBF;
      datasets.push({
        label: `목표 MTBF (${Math.round(mGoal).toLocaleString('ko-KR')})`,
        data: [{ x: tMin, y: mGoal }, { x: tMax, y: mGoal }],
        borderColor: p.green,
        borderWidth: 1.6,
        borderDash: [6, 4],
        pointRadius: 0,
        pointStyle: 'line',
        showLine: true,
        fill: false,
      });
      if (growthResult.projection.status === 'projected' && growthResult.projection.tGoal <= tMax) {
        datasets.push({
          label: `예상 도달점 (${Math.round(growthResult.projection.tGoal).toLocaleString('ko-KR')})`,
          data: [{ x: growthResult.projection.tGoal, y: mGoal }],
          borderColor: p.green,
          backgroundColor: p.green,
          pointRadius: 7,
          pointStyle: 'triangle',
          showLine: false,
        });
      }
    }

    const yValsAll = [
      ...growthResult.duanePoints.map(pt => pt.cumMTBF),
      ...curve.map(pt => pt.instMTBF),
      ...curve.map(pt => pt.cumMTBF),
      ...(growthResult.projection?.targetMTBF > 0 ? [growthResult.projection.targetMTBF] : []),
    ].filter(v => Number.isFinite(v) && v > 0);
    const yMin = yValsAll.length ? Math.min(...yValsAll) : 1;
    const yMax = yValsAll.length ? Math.max(...yValsAll) : 1000;

    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOptions(`누적 시험 시간 (${uShort}, 로그 눈금)`, `MTBF (${uShort}, 로그 눈금)`, {
        xScale: {
          type: 'logarithmic',
          ticks: {
            color: p.muted,
            autoSkip: true,
            autoSkipPadding: 14,
            maxTicksLimit: 8,
            maxRotation: 0,
            callback: dynamicLogTickCallback,
          },
        },
        yScale: {
          type: 'logarithmic',
          ticks: {
            color: p.muted,
            autoSkip: true,
            autoSkipPadding: 14,
            maxTicksLimit: 8,
            maxRotation: 0,
            callback: dynamicLogTickCallback,
          },
        },
        plugins: {
          legend: { labels: { color: p.text, font: { family: "'Inter', sans-serif", size: 11 }, usePointStyle: true } },
        },
      }),
    });
  },

  drawGrowthCumulative(canvasId, growthResult, unit = '시간') {
    if (!growthResult?.cumCurve?.length) return;
    const p = themePalette();
    const uShort = unit === '시간' ? 'h' : unit;
    const isGrouped = growthResult.dataMode === 'grouped';
    const datasets = [
      {
        label: isGrouped ? '구간 누적 고장수 N(t)' : '실측 누적 고장수 N(t)',
        data: growthResult.stepPoints.map(pt => ({ x: pt.t, y: pt.n })),
        borderColor: p.red,
        backgroundColor: p.red,
        borderWidth: 2,
        pointRadius: isGrouped ? 3.5 : 2.5,
        stepped: 'before',
        showLine: true,
        fill: false,
      },
      {
        label: 'NHPP 적합선 (λ t^β)',
        data: growthResult.cumCurve.map(pt => ({ x: pt.t, y: pt.expectedN })),
        borderColor: p.accent,
        borderWidth: 2.4,
        pointRadius: 0,
        showLine: true,
        fill: false,
      },
    ];

    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(`누적 시험 시간 (${uShort})`, '누적 고장수 N(t)', {
        xScale: { min: 0, max: growthResult.totalTime, ticks: { color: p.muted, callback: (v) => Number(v).toLocaleString('ko-KR') } },
        yScale: { beginAtZero: true },
        plugins: {
          legend: { labels: { color: p.text, font: { family: "'Inter', sans-serif", size: 11 } } },
        },
      }),
    });
  },

  drawResidualPlot(canvasId, points = [], { xLabel = '예측값', yLabel = '표준화 잔차', bound = 3, lowerBound = null, upperBound = null } = {}) {
    const p = themePalette();
    if (!points.length) return;
    const loB = Number.isFinite(lowerBound) ? lowerBound : -bound;
    const hiB = Number.isFinite(upperBound) ? upperBound : bound;
    const isSym = Math.abs(loB + hiB) < 1e-6;
    const boundLabel = isSym ? `±${hiB} 경고선` : `경고선 [${loB.toFixed(2)}, +${hiB.toFixed(2)}]`;
    const normalPts = points.filter(pt => !pt.isOutlier).map(pt => ({ x: pt.x, y: pt.y, label: pt.label }));
    const outlierPts = points.filter(pt => pt.isOutlier).map(pt => ({ x: pt.x, y: pt.y, label: pt.label }));
    const xs = points.map(pt => pt.x).filter(Number.isFinite);
    const xMin = Math.min(...xs);
    const xMax = Math.max(...xs);
    const pad = xMax > xMin ? (xMax - xMin) * 0.08 : Math.max(1, Math.abs(xMin) * 0.1);
    const loX = xMin - pad;
    const hiX = xMax + pad;
    const datasets = [
      {
        label: '정상 관측치',
        data: normalPts,
        borderColor: p.accent,
        backgroundColor: `${p.accent}aa`,
        pointRadius: 3.5,
        showLine: false,
      },
      {
        label: '기준선 (0)',
        data: [{ x: loX, y: 0 }, { x: hiX, y: 0 }],
        borderColor: `${p.muted}aa`,
        borderWidth: 1.2,
        pointRadius: 0,
        showLine: true,
        fill: false,
      },
      {
        label: boundLabel,
        data: [{ x: loX, y: hiB }, { x: hiX, y: hiB }, { x: NaN, y: NaN }, { x: loX, y: loB }, { x: hiX, y: loB }],
        borderColor: `${p.red}99`,
        borderDash: [5, 4],
        borderWidth: 1.2,
        pointRadius: 0,
        showLine: true,
        fill: false,
        spanGaps: false,
      },
    ];
    if (outlierPts.length > 0) {
      datasets.push({
        label: `이상치 의심 (${outlierPts.length}건)`,
        data: outlierPts,
        borderColor: p.red,
        backgroundColor: p.red,
        pointRadius: 5.5,
        pointStyle: 'triangle',
        showLine: false,
      });
    }
    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOptions(xLabel, yLabel, {
        plugins: {
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const lbl = ctx.raw?.label || ctx.dataset.label;
                return `${lbl}: 잔차 ${Number.isFinite(ctx.parsed.y) ? ctx.parsed.y.toFixed(2) : '—'}`;
              },
            },
          },
        },
      }),
    });
  },
};

export { normalPPF };
