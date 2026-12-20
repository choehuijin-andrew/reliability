/**
 * charts.js — Chart.js 4 테마 연동 차트 관리자
 */

import { CONSTANTS } from '../core/constants.js';
import { normalPPF, normalCDF } from '../core/special-math.js';

const _charts = new Map();

function seriesPalette() {
  const isBlack = document.body.getAttribute('data-theme') === 'black';
  return isBlack
    ? ['#38bdf8', '#4ade80', '#f87171', '#fbbf24', '#c084fc', '#2dd4bf', '#f472b6', '#fb923c']
    : ['#1e3a8a', '#15803d', '#dc2626', '#d97706', '#7c3aed', '#0284c7', '#be185d', '#0f766e'];
}

function formatTimeAxis(unit = '시간') {
  if (unit === '시간') return '시간 (h)';
  if (unit === '사이클') return '사이클';
  if (unit === '개월') return '경과 기간 (개월)';
  return `시간 (${unit})`;
}

function themePalette() {
  const isBlack = document.body.getAttribute('data-theme') === 'black';
  return {
    isBlack,
    text: isBlack ? '#cbd5e1' : '#334155',
    muted: isBlack ? '#94a3b8' : '#64748b',
    grid: isBlack ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
    accent: isBlack ? '#66fcf1' : '#1e3a8a',
    accentBg: isBlack ? 'rgba(102,252,241,0.14)' : 'rgba(30,58,138,0.12)',
    green: isBlack ? '#22c55e' : '#16a34a',
    red: '#ef4444',
    amber: isBlack ? '#f59e0b' : '#d97706',
    purple: isBlack ? '#a78bfa' : '#7c3aed',
  };
}

function baseOptions(xTitle, yTitle, extra = {}) {
  const p = themePalette();
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'nearest', intersect: false },
    plugins: {
      legend: { labels: { color: p.text, font: { family: "'Inter', sans-serif", size: 11 } } },
      tooltip: {
        backgroundColor: p.isBlack ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.95)',
        titleColor: p.isBlack ? '#f8fafc' : '#0f172a',
        bodyColor: p.isBlack ? '#e2e8f0' : '#334155',
        borderColor: p.grid,
        borderWidth: 1,
      },
      zoom: {
        pan: { enabled: true, mode: 'xy', modifierKey: 'ctrl' },
        zoom: { wheel: { enabled: true, modifierKey: 'ctrl' }, pinch: { enabled: false }, mode: 'xy' },
      },
      ...(extra.plugins || {}),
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

function attachChartToolbar(canvas, canvasId) {
  const parent = canvas.parentElement;
  if (!parent || !parent.parentElement) return;
  const host = parent.parentElement;
  const toolbarId = `tb-${canvasId}`;
  if (host.querySelector(`[data-toolbar="${toolbarId}"]`)) return;

  const bar = document.createElement('div');
  bar.className = 'chart-toolbar';
  bar.setAttribute('data-toolbar', toolbarId);
  bar.innerHTML = `<span class="chart-hint">Ctrl+휠 줌 · Ctrl+드래그 이동</span><button type="button" class="js-zoom-reset">줌 초기화</button><button type="button" class="js-png-save">PNG 저장</button>`;
  host.insertBefore(bar, parent);

  bar.querySelector('.js-zoom-reset').addEventListener('click', () => Charts.resetZoom(canvasId));
  bar.querySelector('.js-png-save').addEventListener('click', () => Charts.downloadPNG(canvasId));
}

export const Charts = {
  getAccentColor() {
    return themePalette().accent;
  },

  applyTheme() {
    const p = themePalette();
    const whiteSeries = ['#1e3a8a', '#15803d', '#dc2626', '#d97706', '#7c3aed', '#0284c7', '#be185d', '#0f766e'];
    const blackSeries = ['#38bdf8', '#4ade80', '#f87171', '#fbbf24', '#c084fc', '#2dd4bf', '#f472b6', '#fb923c'];
    const prevPalette = p.isBlack ? whiteSeries : blackSeries;
    const nextPalette = p.isBlack ? blackSeries : whiteSeries;
    const prevAccent = p.isBlack ? '#1e3a8a' : '#66fcf1';
    const prevAccentBg = p.isBlack ? 'rgba(30,58,138,0.12)' : 'rgba(102,252,241,0.14)';
    const swapColor = (val) => {
      if (typeof val !== 'string') return val;
      const lower = val.toLowerCase();
      if (lower === prevAccent) return p.accent;
      if (lower === prevAccentBg.toLowerCase()) return p.accentBg;
      const idx = prevPalette.indexOf(lower);
      if (idx !== -1) return nextPalette[idx];
      return val;
    };

    for (const chart of _charts.values()) {
      try {
        if (chart.options?.plugins?.legend?.labels) {
          chart.options.plugins.legend.labels.color = p.text;
        }
        if (chart.options?.plugins?.tooltip) {
          const tt = chart.options.plugins.tooltip;
          tt.backgroundColor = p.isBlack ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.95)';
          tt.titleColor = p.isBlack ? '#f8fafc' : '#0f172a';
          tt.bodyColor = p.isBlack ? '#e2e8f0' : '#334155';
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
          for (const ds of chart.data.datasets) {
            if (!ds || typeof ds !== 'object') continue;
            if (typeof ds.borderColor === 'string') ds.borderColor = swapColor(ds.borderColor);
            if (typeof ds.backgroundColor === 'string') ds.backgroundColor = swapColor(ds.backgroundColor);
            if (typeof ds.pointBackgroundColor === 'string') ds.pointBackgroundColor = swapColor(ds.pointBackgroundColor);
            if (typeof ds.pointBorderColor === 'string') ds.pointBorderColor = swapColor(ds.pointBorderColor);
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
    const chart = new window.Chart(canvas, config);
    _charts.set(canvasId, chart);
    attachChartToolbar(canvas, canvasId);
    return chart;
  },

  destroy(canvasId) {
    const old = _charts.get(canvasId);
    if (old) {
      old.destroy();
      _charts.delete(canvasId);
    }
  },

  destroyAll() {
    for (const c of _charts.values()) c.destroy();
    _charts.clear();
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
    tmp.width = canvas.width;
    tmp.height = canvas.height;
    const ctx = tmp.getContext('2d');
    ctx.fillStyle = isBlack ? '#1f2833' : '#ffffff';
    ctx.fillRect(0, 0, tmp.width, tmp.height);
    ctx.drawImage(canvas, 0, 0);
    const a = document.createElement('a');
    a.href = tmp.toDataURL('image/png');
    a.download = `REA-${canvasId}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  },

  drawOCCurve(canvasId, data, n, c, targetP = null, targetBeta = null) {
    const p = themePalette();
    const datasets = [{
      label: `OC 곡선 (n=${n}, c=${c})`,
      data: data.map(d => ({ x: d.p * 100, y: d.pa * 100 })),
      borderColor: p.accent,
      backgroundColor: p.accentBg,
      fill: true,
      tension: 0.25,
      pointRadius: 0,
      borderWidth: 2.2,
    }];
    if (targetP !== null && targetBeta !== null) {
      datasets.push({
        label: `기준점 (p=${targetP.toFixed(2)}%, Pa=${(targetBeta * 100).toFixed(1)}%)`,
        data: [{ x: targetP, y: targetBeta * 100 }],
        borderColor: p.red,
        backgroundColor: p.red,
        pointRadius: 6,
        showLine: false,
      });
    }
    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions('로트 불량률 (%)', '합격 확률 Pa (%)', {
        yScale: { min: 0, max: 100 },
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
      borderWidth: 2.4,
    }];
    if (highlightPoint) {
      datasets.push({
        label: '현재 설정 조건',
        data: [highlightPoint],
        borderColor: p.red,
        backgroundColor: p.red,
        pointRadius: 7,
        showLine: false,
      });
    }
    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(xLabel, yLabel, { yScale: { grace: '12%' } }),
    });
  },

  drawAFvsStress(canvasId, data, xLabel) {
    const p = themePalette();
    this.createOrUpdate(canvasId, {
      type: 'line',
      data: {
        datasets: [{
          label: '가속계수 (AF)',
          data: data.map(d => ({ x: d.stress, y: d.af })),
          borderColor: p.amber,
          backgroundColor: `${p.amber}22`,
          fill: true,
          tension: 0.25,
          pointRadius: 2.5,
          borderWidth: 2.2,
        }],
      },
      options: baseOptions(xLabel, '가속계수 AF (×)'),
    });
  },

  drawLifeCurve(canvasId, { x, y, lower = null, upper = null, label, color, unit = '시간', yAsPercent = false, yTitle = '', empiricalPoints = null, verticalMarker = null, yMaxAuto = false }) {
    const p = themePalette();
    const scaleY = yAsPercent ? 100 : 1;
    const pts = (arr) => x.map((xv, i) => ({ x: xv, y: arr[i] === null ? null : arr[i] * scaleY })).filter(pt => pt.y !== null && Number.isFinite(pt.y));

    const datasets = [];
    const hasCI = lower && upper && lower.some(v => v !== null);
    if (hasCI) {
      datasets.push({
        label: '상한 CI',
        data: pts(upper),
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
    if (yAsPercent && yMaxAuto) {
      const vals = [
        ...pts(y).map(pt => pt.y),
        ...(hasCI ? pts(upper).map(pt => pt.y) : []),
        ...(Array.isArray(empiricalPoints) ? empiricalPoints.map(pt => pt.y * scaleY) : []),
      ].filter(v => Number.isFinite(v) && v >= 0);
      const maxVal = vals.length > 0 ? Math.max(...vals) : 100;
      yScaleCfg = { min: 0, max: Math.min(100, Math.max(1, maxVal * 1.25)) };
    }

    this.createOrUpdate(canvasId, {
      type: 'line',
      data: { datasets },
      options: baseOptions(formatTimeAxis(unit), yTitle || label, {
        xScale: { type: 'logarithmic' },
        yScale: yScaleCfg,
      }),
    });
  },

  drawProbabilityPlot(canvasId, probPlot, distName, unit = '시간', { plotData = null, showCI = false, confidence = 0.95 } = {}) {
    if (!probPlot) return;
    const p = themePalette();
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
    const tickObjs = probTicks.map(f => ({ value: toY(f), label: f === 0.632 ? '63.2%' : `${Math.round(f * 100)}%` }));

    const isLogX = isWeibull || isLogN;
    const fmtTickTime = (v) => {
      const real = isLogX ? Math.exp(v) : v;
      if (!Number.isFinite(real)) return '';
      if (real >= 1000) return Math.round(real).toLocaleString('ko-KR');
      if (real >= 10) return real.toFixed(0);
      return real.toFixed(1);
    };

    const opts = baseOptions(
      isLogX ? `수명 (${unit}, 로그 눈금)` : `수명 (${unit})`,
      '누적 고장 확률 F(t) (%)',
      {
        xScale: {
          ticks: {
            color: p.muted,
            callback: (val) => fmtTickTime(val),
          },
        },
        yScale: {
          afterBuildTicks: (axis) => {
            const minV = axis.min;
            const maxV = axis.max;
            const filtered = tickObjs.filter(t => t.value >= minV - 0.3 && t.value <= maxV + 0.3);
            if (filtered.length >= 2) axis.ticks = filtered.map(t => ({ value: t.value }));
          },
          ticks: {
            color: p.muted,
            callback: (val) => {
              const hit = tickObjs.find(t => Math.abs(t.value - val) < 0.03);
              return hit ? hit.label : val.toFixed(1);
            },
          },
        },
        plugins: {
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const tReal = isLogX ? Math.exp(ctx.parsed.x) : ctx.parsed.x;
                const y = ctx.parsed.y;
                const fPct = isWeibull
                  ? (1 - Math.exp(-Math.exp(y))) * 100
                  : isExp
                  ? (1 - Math.exp(-y)) * 100
                  : normalCDF(y) * 100;
                const fStr = Number.isFinite(fPct) ? `${fPct.toFixed(2)}%` : `y=${y.toFixed(2)}`;
                return `${ctx.dataset.label}: ${fmtTickTime(ctx.parsed.x)} ${unit} (${fStr})`;
              },
            },
          },
        },
      }
    );

    const datasets = [
      {
        label: '관측 데이터 (Median Ranks)',
        data: probPlot.xPts.map((x, i) => ({ x, y: probPlot.yPts[i] })),
        borderColor: p.red,
        backgroundColor: p.red,
        pointRadius: 4.5,
        showLine: false,
      },
      {
        label: `${distName} 적합 직선`,
        data: probPlot.xLine.map((x, i) => ({ x, y: probPlot.yLine[i] })),
        borderColor: p.accent,
        borderWidth: 2,
        pointRadius: 0,
        showLine: true,
        fill: false,
      },
    ];

    if (showCI && plotData?.x && plotData?.cdfLower && plotData?.cdfUpper) {
      const cPct = Math.round(confidence * 100);
      const mapBand = (arr) => plotData.x
        .map((t, i) => {
          const f = arr[i];
          if (f === null || f === undefined || !Number.isFinite(f)) return null;
          if (isLogX && t <= 0) return null;
          const fc = Math.min(0.999, Math.max(0.001, f));
          const yv = toY(fc);
          if (!Number.isFinite(yv)) return null;
          return { x: isLogX ? Math.log(t) : t, y: yv };
        })
        .filter(Boolean);
      const loPts = mapBand(plotData.cdfLower);
      const hiPts = mapBand(plotData.cdfUpper);
      if (loPts.length >= 2 && hiPts.length >= 2) {
        datasets.push({
          label: `${cPct}% CI 상한`,
          data: hiPts,
          borderColor: `${p.accent}66`,
          borderWidth: 1.2,
          borderDash: [5, 4],
          pointRadius: 0,
          showLine: true,
          fill: false,
        });
        datasets.push({
          label: `${cPct}% CI 하한`,
          data: loPts,
          borderColor: `${p.accent}66`,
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
      const color = palette[idx % palette.length];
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

  drawMultiGroupContour(canvasId, groupItems) {
    const palette = seriesPalette();
    const datasets = [];
    let labelX = '척도 모수 (η)';
    let labelY = '형상 모수 (β)';
    groupItems.forEach((g, idx) => {
      const cd = g.result.contourData;
      if (!cd) return;
      labelX = cd.labelX;
      labelY = cd.labelY;
      const color = palette[idx % palette.length];
      datasets.push({
        label: `그룹 ${g.name} (${Math.round(cd.confidence * 100)}%)`,
        data: cd.contourPoints,
        borderColor: color,
        backgroundColor: `${color}22`,
        showLine: true,
        fill: true,
        pointRadius: 0,
        borderWidth: 2.1,
      });
      datasets.push({
        label: `${g.name} MLE`,
        data: [{ x: cd.mleX, y: cd.mleY }],
        borderColor: color,
        backgroundColor: color,
        pointRadius: 6,
        pointStyle: 'star',
        showLine: false,
      });
    });
    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOptions(labelX, labelY),
    });
  },

  drawContourPlot(canvasId, contourData) {
    if (!contourData) return;
    const p = themePalette();
    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: {
        datasets: [
          {
            label: `${Math.round(contourData.confidence * 100)}% 공동 신뢰영역`,
            data: contourData.contourPoints,
            borderColor: p.accent,
            backgroundColor: p.accentBg,
            showLine: true,
            fill: true,
            pointRadius: 0,
            borderWidth: 2,
          },
          {
            label: `MLE 추정치`,
            data: [{ x: contourData.mleX, y: contourData.mleY }],
            borderColor: p.red,
            backgroundColor: p.red,
            pointRadius: 6,
            pointStyle: 'star',
            showLine: false,
          },
        ],
      },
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
    for (const g of altResult.groups) {
      const xv = transform(g.rawStresses[0]);
      for (const t of g.failures) failPts.push({ x: xv, y: Math.log(t) });
    }

    const linePts = (altResult.useCondition?.groupAFs || []).map(g => ({
      x: transform(g.rawStresses[0]),
      y: Math.log(g.scale),
    })).sort((a, b) => a.x - b.x);

    const datasets = [
      {
        label: '실측 고장 시간 (ln t)',
        data: failPts,
        borderColor: p.red,
        backgroundColor: `${p.red}aa`,
        pointRadius: 3.5,
        showLine: false,
      },
    ];
    const groupAFs = altResult.useCondition?.groupAFs || [];
    if (altResult.stressSpecs.length >= 2 && groupAFs.length >= 2) {
      const palette = seriesPalette();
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
          label: `${altResult.distribution === 'weibull' ? 'ln(η)' : 'μ'} (${altResult.stressSpecs.slice(1).map(s => s.name).join('/')}=${secKey})`,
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
        label: altResult.distribution === 'weibull' ? '추정 특성수명 ln(η)' : '추정 로그평균 (μ)',
        data: linePts,
        borderColor: p.accent,
        borderWidth: 2.2,
        pointRadius: 4,
        showLine: true,
        fill: false,
      });
    }
    if (altResult.useCondition) {
      datasets.push({
        label: `사용 조건 (${altResult.useCondition.useValues[0]})`,
        data: [{ x: transform(altResult.useCondition.useValues[0]), y: altResult.useCondition.locationLog }],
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
      options: baseOptions(xLabel, `ln(수명, ${unit})`),
    });
  },

  drawWarrantyForecast(canvasId, monthly, mode = 'failures', intervalType = 'prediction') {
    const p = themePalette();
    const keyMap = {
      failures: { v: 'failures', ci: 'failures_CI', pi: 'failures_PI', pg: 'failures_Plugin', title: '월별 예상 고장 (건)' },
      cost: { v: 'cost', ci: 'cost_CI', pi: 'cost_PI', pg: 'cost_Plugin', title: '월별 예상 비용 (원)' },
      cumFailures: { v: 'cumulativeFailures', ci: 'cumulativeFailures_CI', pi: 'cumulativeFailures_PI', pg: 'cumulativeFailures_Plugin', title: '누적 예상 고장 (건)' },
      cumCost: { v: 'cumulativeCost', ci: 'cumulativeCost_CI', pi: 'cumulativeCost_PI', pg: 'cumulativeCost_Plugin', title: '누적 예상 비용 (원)' },
    };
    const cfg = keyMap[mode] || keyMap.failures;
    const labels = monthly.map(m => `${m.month}개월`);

    const bandKey = intervalType === 'plugin' ? cfg.pg : intervalType === 'expected_ci' ? cfg.ci : cfg.pi;
    const bandLabel = intervalType === 'plugin' ? 'Plug-in 구간 (분포고정)' : intervalType === 'expected_ci' ? '기대값 CI' : 'Prediction Interval (JMP)';

    const datasets = [];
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
        yScale: { beginAtZero: true },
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
        const pred = predictFn(u.bestModel, u.bestModel.model, tMax, 60);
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
    datasets.push({
      label: `임계값 (${threshold})`,
      data: [{ x: 0, y: threshold }, { x: tMax, y: threshold }],
      borderColor: CONSTANTS.CHART_COLORS.failure,
      borderWidth: 2,
      borderDash: [6, 4],
      pointRadius: 0,
      showLine: true,
      fill: false,
    });

    this.createOrUpdate(canvasId, {
      type: 'scatter',
      data: { datasets },
      options: baseOptions(formatTimeAxis(unit), '측정 열화량'),
    });
  },

  drawADTRawPaths(canvasId, adtResult, unit = '시간') {
    const palette = seriesPalette();
    const temps = [...new Set(adtResult.pathResults.map(pr => pr.stress))].sort((a, b) => a - b);
    const tempColor = (t) => palette[Math.max(0, temps.indexOf(t)) % palette.length];
    const tMaxObs = Math.max(...adtResult.pathResults.flatMap(pr => pr.points.map(pt => pt.time)), 1);
    const tMax = tMaxObs * 1.1;
    const seenTemp = new Set();
    const datasets = [];

    for (const pr of adtResult.pathResults) {
      const color = tempColor(pr.stress);
      const isFirst = !seenTemp.has(pr.stress);
      seenTemp.add(pr.stress);
      datasets.push({
        label: isFirst ? `${pr.stress}°C 관측` : `${pr.id}`,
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
        label: `${pr.id} (${pr.stress}°C)`,
        data: linePts,
        borderColor: color,
        borderWidth: 1.4,
        pointRadius: 0,
        showLine: true,
        fill: false,
      });
    }
    datasets.push({
      label: `임계값 (${adtResult.threshold})`,
      data: [{ x: 0, y: adtResult.threshold }, { x: tMax, y: adtResult.threshold }],
      borderColor: CONSTANTS.CHART_COLORS.failure,
      borderWidth: 1.8,
      borderDash: [6, 4],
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
    const unitPts = adtResult.pathResults.map(pr => ({
      x: 1000 / pr.tempK,
      y: Math.log(pr.absB),
    }));
    const useX = 1000 / (adtResult.useTemp + 273.15);
    const minX = Math.min(useX, ...unitPts.map(pt => pt.x));
    const maxX = Math.max(useX, ...unitPts.map(pt => pt.x));
    const linePts = [
      { x: minX, y: adtResult.intercept + adtResult.slope * minX },
      { x: maxX, y: adtResult.intercept + adtResult.slope * maxX },
    ];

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
            label: 'Arrhenius 회귀선',
            data: linePts,
            borderColor: p.accent,
            borderWidth: 2,
            pointRadius: 0,
            showLine: true,
            fill: false,
          },
          {
            label: `사용 온도 (${adtResult.useTemp}°C)`,
            data: [{ x: useX, y: adtResult.intercept + adtResult.slope * useX }],
            borderColor: p.green,
            backgroundColor: p.green,
            pointRadius: 7,
            pointStyle: 'triangle',
            showLine: false,
          },
        ],
      },
      options: baseOptions('1000 / T (K⁻¹)', 'ln(|열화 속도 b|)'),
    });
  },
};

export { normalPPF };
