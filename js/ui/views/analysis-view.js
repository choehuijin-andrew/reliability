/**
 * analysis-view.js — 신뢰성 수명 데이터 분석 탭
 * JMP 기준 95% 기본 CI, Wald vs Likelihood(Profile LR), Weibull 이중 모수화,
 * 다중 그룹 A/B 비교 + Contour 겹침 유의차 판정, 확률지 % 눈금
 */

import { analyze, customCalculate, compareGroups, analyzeCompetingRisks, evaluateCompetingSystem } from '../../engines/life-analysis.js';
import { parseTabularText, parseNumericCell, normalizeEventCode, convertDateRowsToLife } from '../../core/parser.js';
import { explainLifeAnalysis, explainGroupComparison, explainCompetingRisks } from '../../insights/explainer.js';
import {
  escHtml,
  fmtNum,
  fmtPct,
  fmtCI,
  labelWithHelp,
  termHelp,
  renderBetaBadge,
  downloadCSV,
  renderMetricStrip,
  renderInsightCard,
  renderConfidenceBar,
  bindConfidenceBar,
  initSegmentTabs,
  renderKaTeX,
  formulaStep,
  renderInlineError,
  clearInlineError,
  bindCommonInteractions,
  openPasteModal,
  showToast,
} from '../components.js';
import { Charts } from '../charts.js';

let _hot = null;

const DIST_LABELS = {
  weibull: 'Weibull 2P',
  lognormal: 'Lognormal 2P',
  normal: 'Normal 2P',
  exponential: 'Exponential 1P',
  weibull_mixture: 'Weibull Mixture (이중고장)',
};

const SAMPLES = {
  electronic: {
    label: '전자부품 (우측 중단 포함)',
    mode: 'standard',
    useGroups: false,
    rows: [
      [100, 'F', 1], [150, 'F', 1], [220, 'F', 1], [310, 'F', 1],
      [400, 'F', 1], [520, 'F', 1], [680, 'F', 1], [850, 'F', 1],
      [900, 'C', 4],
    ],
  },
  bearing: {
    label: '베어링 마모 수명 (완전 표본)',
    mode: 'standard',
    useGroups: false,
    rows: [
      [120, 'F', 1], [185, 'F', 1], [240, 'F', 1], [310, 'F', 1],
      [385, 'F', 1], [460, 'F', 1], [540, 'F', 1], [650, 'F', 1],
      [790, 'F', 1], [950, 'F', 1], [1180, 'F', 1], [1450, 'F', 1],
    ],
  },
  interval: {
    label: '정기 점검 (구간 관측중단)',
    mode: 'interval',
    useGroups: false,
    rows: [
      [0, 100, 3], [100, 200, 7], [200, 400, 12], [400, 700, 9], [700, '*', 19],
    ],
  },
  mixture: {
    label: '이중 고장 모드 (초기 + 마모)',
    mode: 'standard',
    useGroups: false,
    rows: [
      [12, 'F', 2], [28, 'F', 3], [45, 'F', 4], [75, 'F', 3], [110, 'F', 2],
      [480, 'F', 2], [560, 'F', 4], [640, 'F', 6], [710, 'F', 5], [780, 'F', 4], [850, 'F', 3], [940, 'F', 2],
    ],
  },
  ab_compare: {
    label: 'A/B 설계 비교 (기존 vs 개선)',
    mode: 'standard',
    useGroups: true,
    rows: [
      [110, 'F', 1, '기존(A)'], [160, 'F', 1, '기존(A)'], [210, 'F', 1, '기존(A)'], [260, 'F', 1, '기존(A)'],
      [310, 'F', 1, '기존(A)'], [360, 'F', 1, '기존(A)'], [420, 'F', 1, '기존(A)'], [480, 'C', 2, '기존(A)'],
      [420, 'F', 1, '개선(B)'], [520, 'F', 1, '개선(B)'], [610, 'F', 1, '개선(B)'], [700, 'F', 1, '개선(B)'],
      [790, 'F', 1, '개선(B)'], [880, 'F', 1, '개선(B)'], [980, 'F', 1, '개선(B)'], [1100, 'C', 2, '개선(B)'],
    ],
  },
  multi_group: {
    label: '3개 공급사 비교 (A / B / C)',
    mode: 'standard',
    useGroups: true,
    rows: [
      [140, 'F', 1, '공급사A'], [190, 'F', 1, '공급사A'], [240, 'F', 1, '공급사A'], [290, 'F', 1, '공급사A'],
      [330, 'F', 1, '공급사A'], [380, 'F', 1, '공급사A'], [430, 'F', 1, '공급사A'], [470, 'C', 2, '공급사A'],
      [420, 'F', 1, '공급사B'], [510, 'F', 1, '공급사B'], [600, 'F', 1, '공급사B'], [690, 'F', 1, '공급사B'],
      [780, 'F', 1, '공급사B'], [870, 'F', 1, '공급사B'], [960, 'F', 1, '공급사B'], [1080, 'C', 2, '공급사B'],
      [900, 'F', 1, '공급사C'], [1050, 'F', 1, '공급사C'], [1200, 'F', 1, '공급사C'], [1360, 'F', 1, '공급사C'],
      [1520, 'F', 1, '공급사C'], [1690, 'F', 1, '공급사C'], [1880, 'F', 1, '공급사C'], [2050, 'C', 2, '공급사C'],
    ],
  },
  competing: {
    label: '경쟁 위험 (3종 고장모드)',
    mode: 'competing',
    useGroups: false,
    rows: [
      [180, 'F', 1, '솔더크랙', false], [240, 'F', 1, '솔더크랙', false], [310, 'F', 1, '솔더크랙', false],
      [390, 'F', 1, '솔더크랙', false], [470, 'F', 1, '솔더크랙', false], [560, 'F', 1, '솔더크랙', false],
      [320, 'F', 1, 'MLCC크랙', false], [480, 'F', 1, 'MLCC크랙', false], [640, 'F', 1, 'MLCC크랙', false],
      [790, 'F', 1, 'MLCC크랙', false],
      [510, 'F', 1, 'IC소손', false], [710, 'F', 1, 'IC소손', false], [880, 'F', 1, 'IC소손', false],
      [950, 'C', 5, '', false],
    ],
  },
};

const localState = {
  subTab: 'input',
  dataMode: 'standard',
  sampleKey: 'electronic',
  useGroups: false,
  activeGroupIdx: 0,
  activeModeIdx: 0,
  confidence: 95,
  ciMethod: 'wald',
  selectedDist: 'auto',
  targetB10: '',
  showProbCI: true,
  groupViewMode: 'overlay',
  selectedGroupNames: null,
  refGroupName: null,
  showMultiCI: false,
  calcBxRows: [1, 5, 10, 50],
  calcTimeRows: null,
  calcTimeMetric: 'F',
  rawRows: SAMPLES.electronic.rows.map(r => r.slice()),
  result: null,
  groupResult: null,
  competingResult: null,
  activeModes: null,
};

function recomputeFromState() {
  if (localState.dataMode === 'competing') {
    const { single } = toObservationRows(localState.rawRows, 'competing', false);
    localState.competingResult = analyzeCompetingRisks(single, {
      distribution: localState.selectedDist === 'auto' ? 'weibull' : localState.selectedDist,
      confidence: localState.confidence / 100,
    });
    localState.activeModes = localState.competingResult.activeDefault.slice();
    localState.groupResult = null;
    localState.result = localState.competingResult.modes.find(m => m.estimable)?.result || null;
    return;
  }
  localState.competingResult = null;
  const { single, groups } = toObservationRows(localState.rawRows, localState.dataMode, localState.useGroups);
  if (localState.useGroups && Object.keys(groups).length >= 2) {
    localState.groupResult = compareGroups(groups, {
      distribution: localState.selectedDist === 'auto' ? 'weibull' : localState.selectedDist,
      confidence: localState.confidence / 100,
      ciMethod: localState.ciMethod,
    });
    localState.result = localState.groupResult.groups[0].result;
  } else {
    localState.groupResult = null;
    localState.result = analyze(single, {
      distribution: localState.selectedDist,
      confidence: localState.confidence / 100,
      ciMethod: localState.ciMethod,
    });
  }
}

function renderConfControlHtml(idPrefix, currentConf) {
  return renderConfidenceBar(idPrefix, currentConf);
}

function bindConfControl(root, idPrefix, onUpdate) {
  bindConfidenceBar(root, idPrefix, (num) => {
    localState.confidence = num;
    try {
      recomputeFromState();
      onUpdate();
    } catch (e) {
      showToast(`신뢰수준 재계산 오류: ${e.message}`);
    }
  });
}

function formatParamSummary(r) {
  const p = r?.params || {};
  const b10 = r?.bxLife?.B10?.estimate;
  const b10Txt = Number.isFinite(b10) ? ` · B10=${fmtNum(b10, 1)}` : '';
  if (r.distribution === 'weibull') return `η=${fmtNum(p.alpha, 1)}, β=${fmtNum(p.beta, 2)}${b10Txt}`;
  if (r.distribution === 'lognormal' || r.distribution === 'normal') return `μ=${fmtNum(p.mu, 2)}, σ=${fmtNum(p.sigma, 2)}${b10Txt}`;
  if (r.distribution === 'exponential') return `λ=${p.lambda ? p.lambda.toExponential(2) : '—'} · MTTF=${fmtNum(r.mttf, 1)}`;
  if (r.distribution === 'weibull_mixture') return `p=${(p.p * 100).toFixed(0)}%, η₁=${fmtNum(p.alpha1, 1)}, η₂=${fmtNum(p.alpha2, 1)}`;
  return '';
}

function getGroupContext() {
  if (!localState.useGroups || !localState.groupResult?.groups || localState.groupResult.groups.length < 2) {
    return { isMulti: false, allGroups: [], activeGroups: [], isOverlay: false, activeSingle: null };
  }
  const allGroups = localState.groupResult.groups.map((g, idx) => ({ ...g, colorIndex: idx }));
  const allNames = allGroups.map(g => g.name);
  if (!Array.isArray(localState.selectedGroupNames) || !localState.selectedGroupNames.some(n => allNames.includes(n))) {
    localState.selectedGroupNames = allNames.slice();
  }
  const activeGroups = allGroups.filter(g => localState.selectedGroupNames.includes(g.name));
  const safeActive = activeGroups.length > 0 ? activeGroups : allGroups;
  const isOverlay = localState.groupViewMode === 'overlay' && safeActive.length >= 2;
  const idx = Math.max(0, Math.min(localState.activeGroupIdx, safeActive.length - 1));
  const activeSingle = safeActive[idx] || safeActive[0];
  return { isMulti: true, allGroups, activeGroups: safeActive, isOverlay, activeSingle };
}

function findPairMetrics(gr, refName, targetName) {
  const list = gr?.pairwise || [];
  for (const pw of list) {
    if (pw.groupA === refName && pw.groupB === targetName) {
      return { lrt: pw.lrt, b10Ratio: pw.b10Ratio, b10RatioCI: pw.b10RatioCI, contourOverlap: pw.contourOverlap };
    }
    if (pw.groupB === refName && pw.groupA === targetName) {
      const invRatio = pw.b10Ratio ? 1 / pw.b10Ratio : null;
      const invCI = (pw.b10RatioCI && pw.b10RatioCI[0] > 0 && pw.b10RatioCI[1] > 0)
        ? [1 / pw.b10RatioCI[1], 1 / pw.b10RatioCI[0]]
        : null;
      return { lrt: pw.lrt, b10Ratio: invRatio, b10RatioCI: invCI, contourOverlap: pw.contourOverlap };
    }
  }
  return null;
}

function renderContextBarHtml(r, { extraLeft = '', idPrefix = 'ctx' } = {}) {
  const gctx = getGroupContext();
  const hasMixture = !(localState.useGroups || localState.dataMode === 'competing')
    && r.comparison?.some(c => c.dist === 'weibull_mixture');
  const distKeys = hasMixture
    ? ['weibull', 'lognormal', 'normal', 'exponential', 'weibull_mixture']
    : ['weibull', 'lognormal', 'normal', 'exponential'];
  const summaryChipText = gctx.isOverlay
    ? `${gctx.activeGroups.length}/${gctx.allGroups.length}개 그룹 동시 비교`
    : formatParamSummary(r);

  const groupBarHtml = gctx.isMulti ? `
    <div class="context-group-bar">
      <div class="seg-tabs" style="margin:0">
        <button type="button" class="seg-btn${localState.groupViewMode === 'overlay' ? ' active' : ''}" data-gmode="overlay">전체 겹쳐보기</button>
        <button type="button" class="seg-btn${localState.groupViewMode === 'single' ? ' active' : ''}" data-gmode="single">개별 보기</button>
      </div>
      ${localState.groupViewMode === 'overlay' ? `
      <div class="group-chip-list">
        ${gctx.allGroups.map(g => {
          const checked = gctx.activeGroups.some(a => a.name === g.name);
          const color = Charts.getGroupColor(g.colorIndex);
          return `<label class="group-chip${checked ? ' active' : ''}">
            <input type="checkbox" class="js-grp-chk" data-gname="${escHtml(g.name)}"${checked ? ' checked' : ''}>
            <span class="group-chip-dot" style="background:${color}"></span>
            <span>${escHtml(g.name)} (${g.result.dataSummary.nFailures}F/${g.result.dataSummary.nCensored}C)</span>
          </label>`;
        }).join('')}
      </div>` : renderGroupSwitcherHtml()}
    </div>` : '';

  return `<div class="glass-card context-bar">
    <div class="context-bar-left">
      <label for="${idPrefix}-dist-sel" class="muted-text" style="margin:0;font-size:0.78rem;white-space:nowrap">분포:</label>
      <select id="${idPrefix}-dist-sel" class="js-ctx-dist" style="width:auto;height:32px;padding:0.2rem 0.6rem;font-size:0.82rem">
        ${distKeys.map(k => `<option value="${k}"${r.distribution === k ? ' selected' : ''}>${escHtml(DIST_LABELS[k] || k)}</option>`).join('')}
      </select>
      <span class="param-summary-chip">${escHtml(summaryChipText)}</span>
      ${extraLeft}
    </div>
    <div class="context-bar-right">
      ${renderConfControlHtml(idPrefix, localState.confidence)}
      ${!gctx.isMulti ? renderGroupSwitcherHtml() : ''}
    </div>
    ${groupBarHtml}
  </div>`;
}

function bindContextBar(body, idPrefix, onUpdate) {
  const distSel = body.querySelector(`#${idPrefix}-dist-sel`);
  if (distSel) {
    distSel.addEventListener('change', () => {
      localState.selectedDist = distSel.value;
      try {
        recomputeFromState();
        onUpdate();
      } catch (e) {
        showToast(`분포 전환 오류: ${e.message}`);
      }
    });
  }
  body.querySelectorAll('[data-gmode]').forEach(btn => {
    btn.addEventListener('click', () => {
      localState.groupViewMode = btn.dataset.gmode;
      onUpdate();
    });
  });
  body.querySelectorAll('.js-grp-chk').forEach(chk => {
    chk.addEventListener('change', () => {
      const checked = Array.from(body.querySelectorAll('.js-grp-chk'))
        .filter(c => c.checked)
        .map(c => c.dataset.gname);
      if (checked.length === 0) {
        chk.checked = true;
        showToast('최소 1개 이상의 그룹은 선택되어야 합니다.');
        return;
      }
      localState.selectedGroupNames = checked;
      onUpdate();
    });
  });
  bindConfControl(body, idPrefix, onUpdate);
  bindGroupSwitcher(body, onUpdate);
}

function flushGrid() {
  if (_hot) {
    try {
      localState.rawRows = _hot.getData().map(r => r.slice());
    } catch {
      // 그리드 정리 중 오류 무시
    }
  }
}

export function getSessionSnapshot() {
  flushGrid();
  const { result, groupResult, competingResult, ...rest } = localState;
  return {
    ...rest,
    rawRows: localState.rawRows.map(r => r.slice()),
  };
}

export function restoreSessionSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  const { result, groupResult, competingResult, rawRows, ...rest } = snap;
  Object.assign(localState, rest);
  if (Array.isArray(rawRows) && rawRows.length > 0) {
    localState.rawRows = rawRows.map(r => r.slice());
  }
  localState.result = null;
  localState.groupResult = null;
  localState.competingResult = null;
}

function getActiveResult() {
  if (localState.dataMode === 'competing' && localState.competingResult?.modes?.length) {
    const estModes = localState.competingResult.modes.filter(m => m.estimable && m.result);
    if (estModes.length > 0) {
      const idx = Math.max(0, Math.min(localState.activeModeIdx, estModes.length - 1));
      localState.activeModeIdx = idx;
      return estModes[idx].result;
    }
  }
  const gctx = getGroupContext();
  if (gctx.isMulti) return gctx.activeSingle.result;
  return localState.result;
}

function renderGroupSwitcherHtml() {
  if (localState.dataMode === 'competing' && localState.competingResult?.modes?.length) {
    const estModes = localState.competingResult.modes.filter(m => m.estimable && m.result);
    if (estModes.length === 0) return '';
    const idx = Math.max(0, Math.min(localState.activeModeIdx, estModes.length - 1));
    return `<div class="group-switch-bar">
      <span class="muted-text">표시 고장모드 (경쟁 위험):</span>
      <select class="js-ana-mode-sel" style="width:auto">
        ${estModes.map((m, i) => `<option value="${i}"${i === idx ? ' selected' : ''}>${escHtml(m.mode)} (${m.nFailures}건 / 비중 ${m.sharePct.toFixed(0)}%)</option>`).join('')}
      </select>
    </div>`;
  }
  if (!localState.useGroups || !localState.groupResult?.groups || localState.groupResult.groups.length < 2) {
    return '';
  }
  const idx = Math.max(0, Math.min(localState.activeGroupIdx, localState.groupResult.groups.length - 1));
  return `<div class="group-switch-bar">
    <span class="muted-text">표시 그룹 (A/B 비교 결과):</span>
    <select class="js-ana-group-sel" style="width:auto">
      ${localState.groupResult.groups.map((g, i) => `<option value="${i}"${i === idx ? ' selected' : ''}>그룹 ${escHtml(g.name)} (${g.result.dataSummary.nFailures}F / ${g.result.dataSummary.nCensored}C)</option>`).join('')}
    </select>
  </div>`;
}

function bindGroupSwitcher(body, onChange) {
  const modeSel = body.querySelector('.js-ana-mode-sel');
  if (modeSel) {
    modeSel.addEventListener('change', (e) => {
      localState.activeModeIdx = parseInt(e.target.value, 10) || 0;
      onChange();
    });
  }
  const sel = body.querySelector('.js-ana-group-sel');
  if (!sel) return;
  sel.addEventListener('change', (e) => {
    localState.activeGroupIdx = parseInt(e.target.value, 10) || 0;
    onChange();
  });
}

const SUB_TABS = [
  { id: 'input', label: '1. 데이터 입력 & 요약' },
  { id: 'charts', label: '2. 신뢰성 곡선 & 확률지' },
  { id: 'advanced', label: '3. 고급 추론 (JMP CI · Contour)' },
  { id: 'calculator', label: '4. Bx · 신뢰도 계산기' },
];

export function mountAnalysisView(container, ctx, subTab = null, payload = null) {
  if (subTab && SUB_TABS.some(t => t.id === subTab)) localState.subTab = subTab;
  const handoff = payload?.fromDegradation || (typeof window !== 'undefined' && window.__reaHandoff?.target === 'analysis' ? window.__reaHandoff : null);
  if (handoff && Array.isArray(handoff.rows) && handoff.rows.length > 0) {
    if (typeof window !== 'undefined' && window.__reaHandoff?.target === 'analysis') window.__reaHandoff = null;
    localState.dataMode = 'standard';
    localState.useGroups = false;
    localState.selectedDist = 'auto';
    localState.rawRows = handoff.rows.map(r => r.slice());
    localState.subTab = 'input';
    setTimeout(() => showToast(`${handoff.sourceLabel || '열화 분석'}에서 추정 수명 ${handoff.rows.length}건을 불러왔습니다.`), 80);
  }
  renderShell(container, ctx);
}

export function unmountAnalysisView() {
  flushGrid();
  if (_hot) { _hot.destroy(); _hot = null; }
  Charts.destroyAll();
}

function renderShell(container, ctx) {
  flushGrid();
  if (_hot) { _hot.destroy(); _hot = null; }
  Charts.destroyAll();

  container.innerHTML = `
    <div class="sub-tabs">
      ${SUB_TABS.map(t => `
        <button type="button" class="sub-tab-btn${localState.subTab === t.id ? ' active' : ''}" data-sub="${t.id}">
          ${escHtml(t.label)}
        </button>`).join('')}
    </div>
    <div id="ana-body"></div>
  `;
  container.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      flushGrid();
      localState.subTab = btn.dataset.sub;
      if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
      renderShell(container, ctx);
    });
  });

  const body = container.querySelector('#ana-body');
  if (localState.subTab === 'input') renderInputTab(body, container, ctx);
  else if (localState.subTab === 'charts') renderChartsTab(body, ctx);
  else if (localState.subTab === 'advanced') renderAdvancedTab(body, ctx);
  else renderCalculatorTab(body, ctx);
}

function readRowsFromGrid() {
  if (!_hot) return localState.rawRows;
  return _hot.getData();
}

function getExcludeColIdx(mode, useGroups) {
  if (mode === 'competing') return 4;
  return useGroups ? 4 : 3;
}

function toObservationRows(gridRows, mode, useGroups) {
  const groups = {};
  const single = [];
  let excludedCount = 0;
  const exIdx = getExcludeColIdx(mode, useGroups);

  for (const r of gridRows) {
    if (!r || r[0] === null || r[0] === '') continue;
    if (r[exIdx] === true || r[exIdx] === 'true') {
      excludedCount++;
      continue;
    }
    let obs = null;
    let grpIdx = 3;

    if (mode === 'interval') {
      const start = parseNumericCell(r[0]);
      const endRaw = r[1];
      const count = parseNumericCell(r[2]) || 1;
      if (!Number.isFinite(start) || start < 0 || count <= 0) continue;
      if (endRaw === '*' || endRaw === '' || endRaw === null || endRaw === undefined) {
        obs = { type: 'right', start, end: Infinity, count };
      } else {
        const end = parseNumericCell(endRaw);
        if (Number.isFinite(end) && end > start) {
          obs = { type: start === 0 ? 'left' : 'interval', start, end, count };
        }
      }
    } else if (mode === 'competing') {
      const time = parseNumericCell(r[0]);
      const event = normalizeEventCode(r[1]);
      const count = parseNumericCell(r[2]) || 1;
      const modeName = String(r[3] ?? '').trim();
      if (!Number.isFinite(time) || time <= 0 || count <= 0) continue;
      obs = { time, event, count, mode: event === 'F' ? (modeName || '미지정') : '' };
    } else {
      const time = parseNumericCell(r[0]);
      const event = normalizeEventCode(r[1]);
      const count = parseNumericCell(r[2]) || 1;
      if (!Number.isFinite(time) || time <= 0 || count <= 0) continue;
      obs = { time, event, count };
    }
    if (!obs) continue;
    single.push(obs);
    if (useGroups && mode !== 'competing') {
      const gName = String(r[grpIdx] || 'A').trim() || 'A';
      if (!groups[gName]) groups[gName] = [];
      groups[gName].push(obs);
    }
  }
  return { single, groups, excludedCount };
}

function buildLifeDerivationLatex(r) {
  const p = r.params;
  if (r.distribution === 'weibull') {
    const loc = Math.log(p.alpha);
    const sc = 1 / p.beta;
    return formulaStep('Weibull 2P CDF & 이중 모수화 (JMP 기준)',
      `F(t) = 1 - \\exp\\!\\left[-\\left(\\frac{t}{${p.alpha.toFixed(3)}}\\right)^{${p.beta.toFixed(4)}}\\right],\\quad \\lambda=\\ln\\alpha=${loc.toFixed(4)},\\; \\delta=\\frac{1}{\\beta}=${sc.toFixed(4)}`) +
      formulaStep('B10 수명 & MTTF',
        `B_{10} = \\alpha(-\\ln 0.9)^{1/\\beta} = ${(r.bxLife?.B10?.estimate ?? 0).toFixed(2)},\\quad \\text{MTTF} = \\alpha\\Gamma\\!\\left(1+\\frac{1}{\\beta}\\right) = ${r.mttf.toFixed(2)}`);
  }
  if (r.distribution === 'lognormal') {
    return formulaStep('Lognormal 2P CDF & 파라미터',
      `F(t) = \\Phi\\!\\left(\\frac{\\ln t - ${p.mu.toFixed(4)}}{${p.sigma.toFixed(4)}}\\right),\\quad \\text{Median} = e^{\\mu} = ${Math.exp(p.mu).toFixed(2)},\\quad \\text{MTTF} = ${r.mttf.toFixed(2)}`);
  }
  if (r.distribution === 'normal') {
    return formulaStep('Normal 2P CDF', `F(t) = \\Phi\\!\\left(\\frac{t - ${p.mu.toFixed(3)}}{${p.sigma.toFixed(3)}}\\right),\\quad \\text{MTTF} = ${r.mttf.toFixed(2)}`);
  }
  if (r.distribution === 'exponential') {
    return formulaStep('Exponential 1P CDF', `F(t) = 1 - e^{-${p.lambda.toExponential(4)} t},\\quad \\text{MTTF} = \\frac{1}{\\lambda} = ${r.mttf.toFixed(2)}`);
  }
  return formulaStep('Weibull Mixture 로그우도', `\\ell(\\hat{\\theta}) = ${r.ll.toFixed(4)}`);
}

function renderInputTab(body, shellContainer, ctx) {
  const unit = ctx.state.unit;
  const unitShort = unit === '시간' ? 'h' : unit;
  const modeTxt = localState.dataMode === 'interval' ? '구간 중단' : localState.dataMode === 'competing' ? '경쟁 위험' : '일반 F/C';
  const ciTxt = localState.ciMethod === 'likelihood' ? 'Profile LR' : 'Wald';
  const advSummary = `${modeTxt} · ${localState.confidence}% · ${ciTxt}${localState.useGroups ? ' · A/B 비교' : ''}`;

  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <h3 class="section-title">수명 데이터 입력</h3>
      <div class="toolbar-compact" style="margin-top:0">
        <select id="ana-sample-sel" class="toolbar-select">
          ${Object.entries(SAMPLES).map(([k, s]) => `<option value="${k}"${k === localState.sampleKey ? ' selected' : ''}>${escHtml(s.label)}</option>`).join('')}
        </select>
        <button type="button" id="ana-load-sample" class="btn btn-secondary btn-xs">적용</button>
        <details class="compact-menu">
          <summary class="btn btn-secondary btn-xs">가져오기 ▾</summary>
          <div class="menu-popover">
            <button type="button" id="ana-paste" class="menu-item">클립보드 붙여넣기</button>
            <button type="button" id="ana-date-paste" class="menu-item">날짜 원본(시작일~고장일) 변환</button>
            <label class="menu-item">Excel / CSV 파일<input type="file" id="ana-file" accept=".xlsx,.xls,.csv" style="display:none"></label>
            <button type="button" id="ana-csv-tpl" class="menu-item">샘플 양식(CSV) 다운로드</button>
          </div>
        </details>
        <div class="btn-group-inline">
          <button type="button" id="ana-add-row" class="btn btn-secondary btn-xs">행 +</button>
          <button type="button" id="ana-del-row" class="btn btn-secondary btn-xs">행 −</button>
        </div>
      </div>

      <details class="adv-panel">
        <summary>분석 옵션 (<span id="ana-adv-sum">${escHtml(advSummary)}</span>)</summary>
        <div class="adv-panel-body">
          <div class="grid-2">
            <div>
              ${labelWithHelp('데이터 형식', '정확 고장/우측 중단(일반), 점검 구간(Interval), 다중 고장모드(경쟁 위험)를 선택합니다.', 'ana-mode')}
              <select id="ana-mode">
                <option value="standard"${localState.dataMode === 'standard' ? ' selected' : ''}>일반 (고장 F / 중단 C)</option>
                <option value="interval"${localState.dataMode === 'interval' ? ' selected' : ''}>구간 관측중단 (Start ~ End)</option>
                <option value="competing"${localState.dataMode === 'competing' ? ' selected' : ''}>경쟁 위험 (고장모드 분리)</option>
              </select>
            </div>
            <div>
              ${labelWithHelp('신뢰수준 (JMP 기본 95%)', '파라미터 및 B10 수명 신뢰구간 수준입니다.', 'ana-conf')}
              <div class="input-with-unit"><input type="number" id="ana-conf" value="${localState.confidence}" min="50" max="99.9" step="1"><span class="input-unit">%</span></div>
            </div>
          </div>
          <div class="grid-2" style="margin-top:0.65rem">
            <div>
              ${labelWithHelp('신뢰구간 방식 (JMP)', 'Wald는 JMP 기본값, Likelihood는 소표본에 정확한 Profile LR CI입니다.', 'ana-cimethod')}
              <select id="ana-cimethod">
                <option value="wald"${localState.ciMethod === 'wald' ? ' selected' : ''}>Wald (JMP 기본)</option>
                <option value="likelihood"${localState.ciMethod === 'likelihood' ? ' selected' : ''}>Likelihood (Profile LR)</option>
              </select>
            </div>
            <div style="display:flex;align-items:end;padding-bottom:0.35rem">
              <label style="display:flex;align-items:center;gap:0.4rem;font-size:0.82rem;cursor:pointer;margin:0${localState.dataMode === 'competing' ? ';opacity:0.5' : ''}">
                <input type="checkbox" id="ana-use-groups"${localState.useGroups && localState.dataMode !== 'competing' ? ' checked' : ''}${localState.dataMode === 'competing' ? ' disabled' : ''} style="width:auto">
                그룹(A/B) 비교 모드
              </label>
            </div>
          </div>
          <div style="margin-top:0.65rem">
            ${labelWithHelp('목표 B10 수명 (선택 판정)', '값을 입력하면 추정 B10 및 하한 기준으로 충족/주의/미달 배지를 표시합니다.', 'ana-target-b10')}
            <div class="input-with-unit"><input type="number" id="ana-target-b10" value="${escHtml(localState.targetB10)}" min="0.01" step="10" placeholder="비워두면 미판정"><span class="input-unit">${escHtml(unitShort)}</span></div>
          </div>
        </div>
      </details>

      ${localState.dataMode === 'interval'
        ? `<div class="muted-text" style="font-size:0.74rem;margin-top:0.55rem">※ <code>Start = 0</code> 입력 시 좌측 관측중단(<code>[0, End]</code>), <code>End = *</code> 또는 빈칸은 우측 관측중단으로 처리됩니다.</div>`
        : ''}
      <div id="ana-hot" style="margin-top:0.55rem;max-width:100%;overflow:hidden"></div>
      <div id="ana-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="ana-run" class="btn btn-primary" style="width:100%;margin-top:0.9rem">신뢰성 분포 적합 분석 실행</button>
    </div>

    <div id="ana-summary" class="glass-card">
      <div class="empty-state">데이터를 입력하고 "신뢰성 분포 적합 분석 실행"을 클릭하세요.</div>
    </div>
  </div>`;

  const initGrid = (rows) => {
    if (_hot) { _hot.destroy(); _hot = null; }
    const el = body.querySelector('#ana-hot');
    if (typeof window.Handsontable === 'undefined') {
      el.innerHTML = `<div class="muted-text">그리드 라이브러리를 불러오지 못했습니다.</div>`;
      return;
    }
    const isInt = localState.dataMode === 'interval';
    const isCR = localState.dataMode === 'competing';
    const headers = isInt
      ? [`시작 (${unitShort})`, `종료 (${unitShort}, *=중단)`, '개수']
      : [`시간 (${unitShort})`, '이벤트(F/C)', '개수'];
    const cols = isInt
      ? [{ type: 'numeric' }, { type: 'text' }, { type: 'numeric' }]
      : [{ type: 'numeric' }, { type: 'dropdown', source: ['F', 'C'] }, { type: 'numeric' }];
    if (isCR) {
      headers.push('고장모드');
      cols.push({ type: 'text' });
    } else if (localState.useGroups) {
      headers.push('그룹');
      cols.push({ type: 'text' });
    }
    const exCol = cols.length;
    headers.push('제외');
    cols.push({ type: 'checkbox' });

    const normData = rows.map(r => {
      const copy = r.slice();
      while (copy.length < cols.length) copy.push(copy.length === exCol ? false : '');
      if (typeof copy[exCol] !== 'boolean') copy[exCol] = copy[exCol] === true || copy[exCol] === 'true';
      return copy.slice(0, cols.length);
    });

    _hot = new window.Handsontable(el, {
      data: normData,
      colHeaders: headers,
      rowHeaders: true,
      height: 290,
      width: '100%',
      stretchH: 'all',
      minSpareRows: 2,
      licenseKey: 'non-commercial-and-evaluation',
      columns: cols,
      cells(row, col) {
        const inst = this.instance;
        const val = inst.getDataAtCell(row, exCol);
        if (val === true && col !== exCol) {
          return { className: 'excluded-cell' };
        }
        return {};
      },
      afterChange(changes, source) {
        if (source === 'loadData' || !changes) return;
        if (changes.some(([, col]) => col === exCol)) {
          this.render();
        }
      },
    });
  };

  initGrid(localState.rawRows);

  const renderSummary = () => {
    const advSumEl = body.querySelector('#ana-adv-sum');
    if (advSumEl) {
      const mTxt = localState.dataMode === 'interval' ? '구간 중단' : localState.dataMode === 'competing' ? '경쟁 위험' : '일반 F/C';
      const cTxt = localState.ciMethod === 'likelihood' ? 'Profile LR' : 'Wald';
      advSumEl.textContent = `${mTxt} · ${localState.confidence}% · ${cTxt}${localState.useGroups && localState.dataMode !== 'competing' ? ' · A/B 비교' : ''}`;
    }

    const sumEl = body.querySelector('#ana-summary');
    if (localState.dataMode === 'competing' && localState.competingResult) {
      const cr = localState.competingResult;
      const activeNames = Array.isArray(localState.activeModes) && localState.activeModes.length > 0
        ? localState.activeModes
        : cr.activeDefault;
      const sysNow = evaluateCompetingSystem(cr.modes, activeNames);
      const insight = explainCompetingRisks(cr, unit);
      const baseB10 = cr.systemAll.b10;
      const deltaTxt = (baseB10 && sysNow.b10 && sysNow.b10 !== baseB10)
        ? `${(sysNow.b10 / baseB10).toFixed(2)}배 (+${fmtNum(sysNow.b10 - baseB10, 1)}${unitShort})`
        : '기준 (전체 활성)';

      sumEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.65rem">
          <h3 class="section-title" style="margin:0">경쟁 위험(Competing Risks) — ${escHtml(DIST_LABELS[cr.distribution] || cr.distribution)}</h3>
          <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
            ${renderConfidenceBar('sum-res', localState.confidence)}
            <select id="cr-dist-sel" style="width:auto;height:30px;font-size:0.8rem">
              ${['weibull', 'lognormal', 'normal', 'exponential'].map(k => `<option value="${k}"${cr.distribution === k ? ' selected' : ''}>${escHtml(DIST_LABELS[k])}</option>`).join('')}
            </select>
          </div>
        </div>
        ${renderMetricStrip([
          { label: '시스템 B10 (현재)', value: sysNow.b10 ? `${fmtNum(sysNow.b10, 1)}${unitShort}` : '—', tone: 'accent', sub: deltaTxt },
          { label: '시스템 B50 (중앙)', value: sysNow.b50 ? `${fmtNum(sysNow.b50, 1)}${unitShort}` : '—' },
          { label: '고장모드 수', value: `${cr.summary.nEstimableModes} / ${cr.summary.nModes}`, sub: `고장 ${cr.summary.totalFailures}F / 중단 ${cr.summary.totalCensored}C` },
        ])}
        ${renderInsightCard(insight, 'competing-risks')}
        <div class="whatif-chip-bar">
          <span class="muted-text" style="font-size:0.78rem;margin-right:0.25rem">What-if 모드 제거 시뮬레이션:</span>
          ${cr.modes.filter(m => m.estimable).map(m => `
            <label class="whatif-chip${activeNames.includes(m.mode) ? ' active' : ''}">
              <input type="checkbox" class="js-cr-toggle" data-mode="${escHtml(m.mode)}"${activeNames.includes(m.mode) ? ' checked' : ''}>
              <span>${escHtml(m.mode)} (${m.nFailures}건)</span>
            </label>`).join('')}
        </div>
        <div class="chart-container" style="height:260px;margin:0.75rem 0"><canvas id="cr-chart"></canvas></div>
        <div class="table-wrapper">
          <table data-export-table="competing-risks.csv">
            <thead>
              <tr><th>고장모드</th><th>고장(비중)</th><th>단독 B10</th><th>MTTF</th><th>제거 시 시스템 B10</th><th>개선 배수</th></tr>
            </thead>
            <tbody>
              ${cr.modes.map(m => {
                const w = cr.whatIfByMode.find(x => x.mode === m.mode);
                const mB10 = m.result?.bxLife?.B10?.estimate;
                return `<tr>
                  <td><strong>${escHtml(m.mode)}</strong>${w?.dominant ? ' <span class="badge-star">지배</span>' : ''}</td>
                  <td class="nowrap-cell">${m.nFailures}건 (${m.sharePct.toFixed(1)}%)</td>
                  <td class="nowrap-cell">${m.estimable && mB10 ? fmtNum(mB10, 1) + unitShort : (m.reason || '—')}</td>
                  <td class="nowrap-cell">${m.estimable ? fmtNum(m.result.mttf, 1) + unitShort : '—'}</td>
                  <td class="nowrap-cell">${w?.b10Without ? fmtNum(w.b10Without, 1) + unitShort : '—'}</td>
                  <td class="nowrap-cell">${w?.ratio ? `<strong>${w.ratio.toFixed(2)}배</strong>` : '—'}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
      bindConfidenceBar(sumEl, 'sum-res', (num) => {
        localState.confidence = num;
        const cIn = body.querySelector('#ana-conf');
        if (cIn) cIn.value = String(num);
        run(false);
      });
      bindCommonInteractions(sumEl);
      Charts.drawCompetingRisks('cr-chart', cr, sysNow, unit);
      sumEl.querySelector('#cr-dist-sel')?.addEventListener('change', (e) => {
        localState.selectedDist = e.target.value;
        run(false);
      });
      sumEl.querySelectorAll('.js-cr-toggle').forEach(chk => {
        chk.addEventListener('change', () => {
          const checked = Array.from(sumEl.querySelectorAll('.js-cr-toggle'))
            .filter(c => c.checked)
            .map(c => c.dataset.mode);
          if (checked.length === 0) {
            chk.checked = true;
            showToast('최소 1개 이상의 고장모드는 활성 상태여야 합니다.');
            return;
          }
          localState.activeModes = checked;
          renderSummary();
        });
      });
      return;
    }

    if (localState.useGroups && localState.groupResult) {
      const gr = localState.groupResult;
      const insight = explainGroupComparison(gr, unit);
      const ov = gr.contourOverlap;
      const lrt = gr.lrt;
      const rCI = gr.b10RatioCI;
      const pair = gr.pairwise?.[0];
      const badge = (lrt?.significant || ov === false)
        ? '<span class="ab-badge ab-diff">통계적 유의차 있음</span>'
        : '<span class="ab-badge ab-same">신뢰영역 중첩 / 미확정</span>';

      sumEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.7rem">
          <h3 class="section-title" style="margin:0">그룹(A/B) 수명 비교 — ${escHtml(DIST_LABELS[gr.distribution] || gr.distribution)}</h3>
          <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
            ${renderConfidenceBar('sum-res', localState.confidence)}
            ${badge}
          </div>
        </div>
        ${renderMetricStrip([
          { label: '우도비 검정 (LRT p)', value: lrt ? (lrt.pValue < 0.0001 ? '< 0.0001' : lrt.pValue.toFixed(4)) : '—', tone: lrt?.significant ? 'success' : 'warning', sub: lrt ? `D=${lrt.stat.toFixed(2)}, df=${lrt.df}` : '' },
          { label: pair ? `B10 배수 (${pair.groupB}/${pair.groupA})` : 'B10 개선 배수', value: pair?.b10Ratio ? `${pair.b10Ratio.toFixed(2)}배` : '—', tone: 'accent', sub: rCI ? `${Math.round(gr.confidence * 100)}% CI: ${rCI[0].toFixed(2)}~${rCI[1].toFixed(2)}` : '' },
          { label: 'Contour 겹침', value: ov === false ? '분리됨' : ov === true ? '겹침' : '—' },
        ])}
        ${renderInsightCard(insight, 'ab-compare')}
        <div class="seg-tabs">
          <button type="button" class="seg-btn active" data-pane="cdf">비교표 · F(t) 곡선</button>
          <button type="button" class="seg-btn" data-pane="prob">확률지 오버레이</button>
          <button type="button" class="seg-btn" data-pane="contour">Contour 겹침 검정</button>
        </div>
        <div class="seg-pane active" data-pane="cdf">
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table data-export-table="ab-comparison.csv">
              <thead><tr><th>그룹</th><th>B10 (${Math.round(gr.confidence * 100)}% CI)</th><th>MTTF</th><th>데이터</th></tr></thead>
              <tbody>${gr.groups.map(g => {
                const b10 = g.result.bxLife?.B10;
                return `<tr>
                  <td><strong>${escHtml(g.name)}</strong></td>
                  <td>${b10 ? `${fmtNum(b10.estimate, 1)} ${fmtCI(b10.lower, b10.upper, 1)}` : '—'}</td>
                  <td>${fmtNum(g.result.mttf, 1)}</td>
                  <td>${g.result.dataSummary.nFailures}F / ${g.result.dataSummary.nCensored}C</td>
                </tr>`;
              }).join('')}</tbody>
            </table>
          </div>
          ${gr.pairwise && gr.pairwise.length > 1 ? `
          <h4 class="chart-title" style="margin-top:0.4rem">전체 쌍별 비교 (${gr.pairwise.length}쌍)</h4>
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table data-export-table="ab-pairwise.csv">
              <thead><tr><th>비교 쌍</th><th>LRT (D)</th><th>p-value</th><th>B10 배수 (${Math.round(gr.confidence * 100)}% CI)</th><th>판정</th></tr></thead>
              <tbody>${gr.pairwise.map(pw => {
                const pTxt = pw.lrt ? (pw.lrt.pValue < 0.0001 ? '< 0.0001' : pw.lrt.pValue.toFixed(4)) : '—';
                const ratioTxt = pw.b10Ratio
                  ? `${pw.b10Ratio.toFixed(2)}배${pw.b10RatioCI ? ` ${fmtCI(pw.b10RatioCI[0], pw.b10RatioCI[1], 2)}` : ''}`
                  : '—';
                const verdict = (pw.lrt?.significant || pw.contourOverlap === false) ? '유의차' : '중첩';
                return `<tr>
                  <td class="nowrap-cell"><strong>${escHtml(pw.groupA)} vs ${escHtml(pw.groupB)}</strong></td>
                  <td class="nowrap-cell">${pw.lrt ? pw.lrt.stat.toFixed(2) : '—'}</td>
                  <td class="nowrap-cell">${pTxt}</td>
                  <td class="nowrap-cell">${ratioTxt}</td>
                  <td class="nowrap-cell">${verdict}</td>
                </tr>`;
              }).join('')}</tbody>
            </table>
          </div>` : ''}
          <div class="chart-container" style="height:250px"><canvas id="ab-cdf"></canvas></div>
        </div>
        <div class="seg-pane" data-pane="prob">
          <div class="chart-container" style="height:290px"><canvas id="ab-prob"></canvas></div>
        </div>
        <div class="seg-pane" data-pane="contour">
          <div class="chart-container" style="height:290px"><canvas id="ab-contour"></canvas></div>
        </div>
      `;
      bindConfidenceBar(sumEl, 'sum-res', (num) => {
        localState.confidence = num;
        const cIn = body.querySelector('#ana-conf');
        if (cIn) cIn.value = String(num);
        run(false);
      });
      bindCommonInteractions(sumEl);
      initSegmentTabs(sumEl, () => Charts.resizeAll());
      Charts.drawMultiGroupCDF('ab-cdf', gr.groups, unit);
      Charts.drawMultiGroupProbPlot('ab-prob', gr.groups, DIST_LABELS[gr.distribution] || gr.distribution, unit);
      Charts.drawMultiGroupContour('ab-contour', gr.groups);
      return;
    }

    const r = localState.result;
    if (!r) return;
    const insight = explainLifeAnalysis(r, unit);
    const b10 = r.bxLife?.B10;
    const ciTag = r.ciMethod === 'likelihood' ? 'LR' : 'Wald';

    const compRows = r.comparison.map(c => {
      const sel = c.dist === r.distribution;
      return `<tr class="js-pick-dist${sel ? ' row-selected' : ''}" data-dist="${escHtml(c.dist)}" style="cursor:pointer">
        <td><strong>${escHtml(DIST_LABELS[c.dist] || c.dist)}</strong>${c.best ? ' <span class="badge-star">최적</span>' : ''}${sel ? ' <span class="badge-sel">선택</span>' : ''}</td>
        <td>${fmtNum(c.aic_c, 2)}</td>
        <td>${fmtNum(c.bic, 2)}</td>
        <td>${fmtNum(c.ad, 4)}</td>
        <td>${fmtNum(c.minus2ll, 2)}</td>
      </tr>`;
    }).join('');

    const targetVal = parseFloat(localState.targetB10);
    let goalBadge = '';
    if (b10 && Number.isFinite(targetVal) && targetVal > 0) {
      if (Number.isFinite(b10.lower) && b10.lower >= targetVal) {
        goalBadge = `<span class="goal-badge goal-pass">목표 B10 충족 (Pass)</span>`;
      } else if (b10.estimate >= targetVal) {
        goalBadge = `<span class="goal-badge goal-warn">추정치 충족 · 하한 미달 (주의)</span>`;
      } else {
        goalBadge = `<span class="goal-badge goal-fail">목표 B10 미달 (Fail)</span>`;
      }
    }
    const betaBadge = r.distribution === 'weibull' ? renderBetaBadge(r.params?.beta) : '';
    const badgesBar = (betaBadge || goalBadge)
      ? `<div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin:-0.35rem 0 0.65rem">${betaBadge}${goalBadge}</div>`
      : '';

    sumEl.innerHTML = `
      <div style="display:flex;justify-content:flex-end;margin-bottom:0.55rem">${renderConfidenceBar('sum-res', localState.confidence)}</div>
      ${renderMetricStrip([
        { label: '선택 분포', value: DIST_LABELS[r.distribution] || r.distribution, tone: 'accent' },
        {
          label: `B10 (${Math.round(r.confidence * 100)}% ${ciTag})`,
          value: b10 ? fmtNum(b10.estimate, 1) : '—',
          tone: 'success',
          sub: b10 ? fmtCI(b10.lower, b10.upper, 1) : '',
        },
        { label: 'MTTF', value: fmtNum(r.mttf, 1), sub: `F(MTTF) = ${fmtPct(r.mttfF, 1)}` },
        { label: '데이터 구성', value: `${r.dataSummary.nFailures}F / ${r.dataSummary.nCensored}C` },
      ])}
      ${badgesBar}
      ${renderInsightCard(insight, 'life')}
      <div class="seg-tabs">
        <button type="button" class="seg-btn active" data-pane="comp">분포 적합도 비교</button>
        <button type="button" class="seg-btn" data-pane="formula">수식 (KaTeX)</button>
      </div>
      <div class="seg-pane active" data-pane="comp">
        <div class="table-wrapper">
          <table data-export-table="life-distribution-comparison.csv">
            <thead><tr><th>분포 (행 클릭으로 변경)</th><th>${termHelp('AICc ↓', '표본 크기를 보정한 정보량 기준입니다. 값이 작을수록 적합도가 높습니다.')}</th><th>BIC ↓</th><th>${termHelp('수정 AD ↓', 'Anderson-Darling 적합도 통계량(꼬리 가중). 작을수록 적합합니다.')}</th><th>-2LL</th></tr></thead>
            <tbody>${compRows}</tbody>
          </table>
        </div>
      </div>
      <div class="seg-pane" data-pane="formula">
        <div class="formula-section">${buildLifeDerivationLatex(r)}</div>
      </div>
      <div style="display:flex;gap:0.5rem;margin-top:0.9rem;flex-wrap:wrap">
        <button type="button" id="ana-go-charts" class="btn btn-primary btn-sm" style="flex:1">곡선 및 확률지 →</button>
        <button type="button" id="ana-go-adv" class="btn btn-secondary btn-sm" style="flex:1">JMP CI · Contour →</button>
        <button type="button" id="ana-go-calc" class="btn btn-secondary btn-sm" style="flex:1">Bx 계산기 →</button>
        ${r.distribution === 'weibull' ? `<button type="button" id="ana-to-wbx" class="btn btn-secondary btn-sm" style="flex:1">추정 β로 Bx 계획 →</button>` : ''}
      </div>
    `;
    bindConfidenceBar(sumEl, 'sum-res', (num) => {
      localState.confidence = num;
      const cIn = body.querySelector('#ana-conf');
      if (cIn) cIn.value = String(num);
      run(false);
    });
    bindCommonInteractions(sumEl);
    initSegmentTabs(sumEl, (paneId) => {
      if (paneId === 'formula') renderKaTeX(sumEl);
    });
    sumEl.querySelectorAll('.js-pick-dist').forEach(tr => {
      tr.addEventListener('click', () => {
        localState.selectedDist = tr.dataset.dist;
        run(false);
      });
    });
    sumEl.querySelector('#ana-go-charts').addEventListener('click', () => {
      flushGrid();
      localState.subTab = 'charts';
      if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
      renderShell(shellContainer, ctx);
    });
    sumEl.querySelector('#ana-go-adv').addEventListener('click', () => {
      flushGrid();
      localState.subTab = 'advanced';
      if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
      renderShell(shellContainer, ctx);
    });
    sumEl.querySelector('#ana-go-calc').addEventListener('click', () => {
      flushGrid();
      localState.subTab = 'calculator';
      if (ctx.syncSubTab) ctx.syncSubTab('analysis', localState.subTab);
      renderShell(shellContainer, ctx);
    });
    sumEl.querySelector('#ana-to-wbx')?.addEventListener('click', () => {
      ctx.navigateTo('planning', 'weibull_bx', {
        fromLife: {
          beta: r.params?.beta,
          targetLife: b10?.estimate,
        },
      });
    });
  };

  const run = (readGrid = true) => {
    const errEl = body.querySelector('#ana-err');
    clearInlineError(errEl);
    try {
      if (readGrid) localState.rawRows = readRowsFromGrid();
      localState.confidence = parseFloat(body.querySelector('#ana-conf').value) || 95;
      localState.ciMethod = body.querySelector('#ana-cimethod').value;
      localState.targetB10 = (body.querySelector('#ana-target-b10')?.value ?? '').trim();
      const { single, groups, excludedCount } = toObservationRows(localState.rawRows, localState.dataMode, localState.useGroups);

      if (localState.dataMode === 'competing') {
        localState.competingResult = analyzeCompetingRisks(single, {
          distribution: localState.selectedDist === 'auto' ? 'weibull' : localState.selectedDist,
          confidence: localState.confidence / 100,
        });
        localState.activeModes = localState.competingResult.activeDefault.slice();
        localState.groupResult = null;
        localState.result = localState.competingResult.modes.find(m => m.estimable)?.result || null;
      } else if (localState.useGroups && Object.keys(groups).length >= 2) {
        localState.competingResult = null;
        localState.groupResult = compareGroups(groups, {
          distribution: localState.selectedDist === 'auto' ? 'weibull' : localState.selectedDist,
          confidence: localState.confidence / 100,
          ciMethod: localState.ciMethod,
        });
        localState.result = localState.groupResult.groups[0].result;
      } else {
        localState.competingResult = null;
        localState.groupResult = null;
        localState.result = analyze(single, {
          distribution: localState.selectedDist,
          confidence: localState.confidence / 100,
          ciMethod: localState.ciMethod,
        });
      }
      if (excludedCount > 0) {
        showToast(`제외 체크된 ${excludedCount}개 행을 건너뛰고 분석했습니다.`);
      }
      renderSummary();
    } catch (e) {
      renderInlineError(errEl, e.message, {
        resetLabel: '기본 샘플로 초기화',
        onReset: () => {
          localState.sampleKey = 'electronic';
          localState.dataMode = 'standard';
          localState.useGroups = false;
          localState.selectedDist = 'auto';
          localState.rawRows = SAMPLES.electronic.rows.map(r => r.slice());
          body.querySelector('#ana-mode').value = 'standard';
          body.querySelector('#ana-use-groups').checked = false;
          initGrid(localState.rawRows);
          run(false);
        },
      });
    }
  };

  body.querySelector('#ana-mode').addEventListener('change', (e) => {
    localState.dataMode = e.target.value;
    const grpChk = body.querySelector('#ana-use-groups');
    if (localState.dataMode === 'interval') {
      localState.rawRows = SAMPLES.interval.rows.map(r => r.slice());
      if (grpChk) grpChk.disabled = false;
    } else if (localState.dataMode === 'competing') {
      localState.useGroups = false;
      localState.activeModeIdx = 0;
      if (grpChk) { grpChk.checked = false; grpChk.disabled = true; }
      localState.rawRows = SAMPLES.competing.rows.map(r => r.slice());
    } else {
      localState.rawRows = SAMPLES.electronic.rows.map(r => r.slice());
      if (grpChk) grpChk.disabled = false;
    }
    localState.selectedDist = 'auto';
    initGrid(localState.rawRows);
    run(false);
  });
  body.querySelector('#ana-use-groups').addEventListener('change', (e) => {
    localState.useGroups = e.target.checked;
    if (localState.useGroups) {
      if (localState.dataMode === 'competing') {
        localState.dataMode = 'standard';
        body.querySelector('#ana-mode').value = 'standard';
      }
      const curRows = _hot ? _hot.getData() : localState.rawRows;
      const hasValidGroupCol = curRows.some(r => r && r.length >= 5 && typeof r[3] === 'string' && r[3].trim() !== '' && r[3] !== 'true' && r[3] !== 'false');
      if (!hasValidGroupCol) {
        localState.rawRows = SAMPLES.ab_compare.rows.map(r => r.slice());
      } else {
        localState.rawRows = curRows.map(r => r.slice());
      }
      localState.activeGroupIdx = 0;
    }
    initGrid(localState.rawRows);
    run(false);
  });
  body.querySelector('#ana-cimethod').addEventListener('change', () => run(false));
  body.querySelector('#ana-conf').addEventListener('change', () => run(false));
  body.querySelector('#ana-target-b10').addEventListener('change', () => run(false));
  body.querySelector('#ana-csv-tpl').addEventListener('click', () => {
    const isInt = localState.dataMode === 'interval';
    const isCR = localState.dataMode === 'competing';
    const headers = isInt
      ? [`시작(${unitShort})`, `종료(${unitShort})`, '개수']
      : [`시간(${unitShort})`, '이벤트(F/C)', '개수'];
    if (isCR) headers.push('고장모드');
    else if (localState.useGroups) headers.push('그룹');
    const rawSample = isInt
      ? SAMPLES.interval.rows
      : (isCR ? SAMPLES.competing.rows : (localState.useGroups ? SAMPLES.ab_compare.rows : SAMPLES.electronic.rows));
    downloadCSV('rea-life-data-template.csv', headers, rawSample.map(r => r.slice(0, headers.length)));
    showToast('수명 분석 CSV 샘플 양식을 다운로드했습니다.');
  });
  body.querySelector('#ana-load-sample').addEventListener('click', () => {
    const key = body.querySelector('#ana-sample-sel').value;
    localState.sampleKey = key;
    const sample = SAMPLES[key];
    localState.dataMode = sample.mode;
    localState.useGroups = sample.useGroups;
    localState.activeGroupIdx = 0;
    localState.activeModeIdx = 0;
    body.querySelector('#ana-mode').value = sample.mode;
    const grpChk = body.querySelector('#ana-use-groups');
    grpChk.checked = sample.useGroups;
    grpChk.disabled = sample.mode === 'competing';
    localState.rawRows = sample.rows.map(r => r.slice());
    localState.selectedDist = 'auto';
    initGrid(localState.rawRows);
    run(false);
  });
  body.querySelector('#ana-add-row').addEventListener('click', () => {
    if (!_hot) return;
    const cols = _hot.countCols();
    const empty = Array(cols).fill('');
    empty[cols - 1] = false;
    localState.rawRows = [..._hot.getData(), empty];
    initGrid(localState.rawRows);
  });
  body.querySelector('#ana-del-row').addEventListener('click', () => {
    if (!_hot || _hot.countRows() <= 2) return;
    localState.rawRows = _hot.getData().slice(0, -1);
    initGrid(localState.rawRows);
  });
  body.querySelector('#ana-date-paste').addEventListener('click', () => {
    const effectiveDateUnit = ['시간', '일', '월'].includes(unit) ? unit : '일';
    openPasteModal({
      title: `날짜 원본 데이터 변환 (변환 단위: ${effectiveDateUnit})`,
      placeholder: '2024-01-10\t2024-04-15\tF\t1\n2024-01-15\t2024-06-20\tF\t1\n2024-02-01\t2024-09-01\tC\t3',
      onApply: (text) => {
        const res = convertDateRowsToLife(text, effectiveDateUnit);
        if (res.rows.length === 0) {
          showToast('변환 가능한 유효 날짜 행(시작일, 고장/기준일)이 없습니다.');
          return;
        }
        const rows = res.rows.map(r => {
          if (localState.dataMode === 'competing') return [r.time, r.event, r.count, r.extra || '미지정', false];
          if (localState.useGroups) return [r.time, r.event, r.count, r.extra || 'A', false];
          return [r.time, r.event, r.count, false];
        });
        if (localState.dataMode === 'interval') {
          localState.dataMode = 'standard';
          body.querySelector('#ana-mode').value = 'standard';
        }
        const loadedCount = rows.length;
        const copy = rows.map(r => r.slice());
        localState.rawRows = copy.map(r => r.slice());
        initGrid(copy);
        showToast(`${loadedCount}개 날짜 행을 ${effectiveDateUnit} 단위로 변환해 분석했습니다.${res.skippedCount > 0 ? ` (${res.skippedCount}행 스킵)` : ''}`);
        run(false);
      },
    });
  });
  body.querySelector('#ana-paste').addEventListener('click', () => {
    openPasteModal({
      title: '수명 데이터 붙여넣기',
      placeholder: localState.dataMode === 'interval' ? '0\t100\t3\n100\t200\t7\n200\t*\t10' : '120\tF\t1\n180\tF\t1\n300\tC\t2',
      onApply: (text) => {
        const parsed = parseTabularText(text);
        if (parsed.rows.length > 0 && _hot) {
          const loadedCount = parsed.rows.length;
          const exIdx = getExcludeColIdx(localState.dataMode, localState.useGroups);
          const copy = parsed.rows.map(r => {
            const next = r.slice();
            while (next.length <= exIdx) next.push(next.length === exIdx ? false : '');
            return next;
          });
          localState.rawRows = copy.map(r => r.slice());
          initGrid(copy);
          showToast(`${loadedCount}개 행을 불러와 분석했습니다.`);
          run(false);
        }
      },
    });
  });
  body.querySelector('#ana-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || typeof window.XLSX === 'undefined') {
      e.target.value = '';
      return;
    }
    const wb = window.XLSX.read(await file.arrayBuffer());
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const dataOnly = rows.filter(r => r.length >= 2 && Number.isFinite(parseNumericCell(r[0])));
    if (dataOnly.length > 0 && _hot) {
      const loadedCount = dataOnly.length;
      const exIdx = getExcludeColIdx(localState.dataMode, localState.useGroups);
      const copy = dataOnly.map(r => {
        const next = r.slice();
        while (next.length <= exIdx) next.push(next.length === exIdx ? false : '');
        return next;
      });
      localState.rawRows = copy.map(r => r.slice());
      initGrid(copy);
      showToast(`${file.name}에서 ${loadedCount}개 행을 불러와 분석했습니다.`);
      run(false);
    }
    e.target.value = '';
  });
  body.querySelector('#ana-run').addEventListener('click', () => {
    localState.selectedDist = 'auto';
    run(true);
  });
  bindCommonInteractions(body);
  run(false);
}

function renderChartsTab(body, ctx) {
  const r = getActiveResult();
  if (!r || !r.plotData) {
    body.innerHTML = `<div class="glass-card empty-state">먼저 "1. 데이터 입력 &amp; 요약"에서 분석을 실행해 주세요.</div>`;
    return;
  }
  const gctx = getGroupContext();
  const unit = ctx.state.unit;
  const distName = DIST_LABELS[r.distribution] || r.distribution;
  const cPct = Math.round(r.confidence * 100);
  const ciToggleHtml = gctx.isOverlay
    ? `<label style="display:flex;align-items:center;gap:0.35rem;font-size:0.78rem;cursor:pointer;margin:0;white-space:nowrap">
        <input type="checkbox" id="charts-show-multi-ci"${localState.showMultiCI ? ' checked' : ''} style="width:auto">
        다중 ${cPct}% CI 밴드 (2그룹 이하 권장)
      </label>`
    : `<label style="display:flex;align-items:center;gap:0.35rem;font-size:0.78rem;cursor:pointer;margin:0;white-space:nowrap">
        <input type="checkbox" id="charts-show-ci"${localState.showProbCI ? ' checked' : ''} style="width:auto">
        확률지 ${cPct}% CI 밴드
      </label>`;

  const showCI = gctx.isOverlay ? localState.showMultiCI : localState.showProbCI;
  body.innerHTML = `
    ${renderContextBarHtml(r, { idPrefix: 'charts', extraLeft: ciToggleHtml })}
    <div class="glass-card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.65rem;margin-bottom:0.85rem">
        <h3 class="section-title" style="margin:0">${escHtml(distName)} — ${gctx.isOverlay ? `다중 그룹(${gctx.activeGroups.length}개) 동시 오버레이` : '신뢰성 곡선 &amp; 확률지'}</h3>
      </div>
      <div style="margin-bottom:1rem">
        <h4 class="chart-title">확률지 (실제 수명 · 누적고장 % 눈금 — ${termHelp('Median Ranks', 'Benard 근사로 산출한 관측 고장점의 비모수 누적고장 확률 추정치입니다.')}${showCI ? ` · ${cPct}% CI` : ''})</h4>
        <div class="chart-container" style="height:290px"><canvas id="ana-prob"></canvas></div>
      </div>
      <div class="grid-2" style="margin-bottom:1rem">
        <div><h4 class="chart-title">고장밀도 f(t)</h4><div class="chart-container" style="height:250px"><canvas id="ana-pdf"></canvas></div></div>
        <div><h4 class="chart-title">고장률 h(t)</h4><div class="chart-container" style="height:250px"><canvas id="ana-hf"></canvas></div></div>
      </div>
      <div class="grid-2">
        <div><h4 class="chart-title">불신뢰도 F(t) (%)</h4><div class="chart-container" style="height:250px"><canvas id="ana-cdf"></canvas></div></div>
        <div><h4 class="chart-title">신뢰도 R(t) (%)</h4><div class="chart-container" style="height:250px"><canvas id="ana-sf"></canvas></div></div>
      </div>
    </div>
  `;

  bindContextBar(body, 'charts', () => renderChartsTab(body, ctx));
  body.querySelector('#charts-show-ci')?.addEventListener('change', (e) => {
    localState.showProbCI = Boolean(e.target.checked);
    renderChartsTab(body, ctx);
  });
  body.querySelector('#charts-show-multi-ci')?.addEventListener('change', (e) => {
    localState.showMultiCI = Boolean(e.target.checked);
    renderChartsTab(body, ctx);
  });
  if (gctx.isOverlay) {
    Charts.drawMultiGroupProbPlot('ana-prob', gctx.activeGroups, distName, unit, { showCI: localState.showMultiCI });
    Charts.drawMultiGroupCurve('ana-pdf', gctx.activeGroups, { metric: 'pdf', yTitle: 'f(t)', unit, yAsPercent: false });
    Charts.drawMultiGroupCurve('ana-hf', gctx.activeGroups, { metric: 'hf', yTitle: 'h(t)', unit, yAsPercent: false, showCI: localState.showMultiCI });
    Charts.drawMultiGroupCurve('ana-cdf', gctx.activeGroups, { metric: 'cdf', yTitle: 'F(t) (%)', unit, yAsPercent: true, showCI: localState.showMultiCI });
    Charts.drawMultiGroupCurve('ana-sf', gctx.activeGroups, { metric: 'sf', yTitle: 'R(t) (%)', unit, yAsPercent: true, showCI: localState.showMultiCI });
  } else {
    const pd = r.plotData;
    Charts.drawLifeCurve('ana-cdf', { x: pd.x, y: pd.cdf, lower: pd.cdfLower, upper: pd.cdfUpper, label: `F(t) 불신뢰도 (${cPct}% CI)`, color: '#ef4444', unit, yAsPercent: true, yTitle: 'F(t) (%)' });
    Charts.drawLifeCurve('ana-sf', { x: pd.x, y: pd.sf, lower: pd.relLower, upper: pd.relUpper, label: `R(t) 신뢰도 (${cPct}% CI)`, color: '#16a34a', unit, yAsPercent: true, yTitle: 'R(t) (%)' });
    Charts.drawLifeCurve('ana-pdf', { x: pd.x, y: pd.pdf, label: 'f(t) 고장밀도', color: '#d97706', unit, yTitle: 'f(t)' });
    Charts.drawLifeCurve('ana-hf', { x: pd.x, y: pd.hf, lower: pd.hfLower, upper: pd.hfUpper, label: `h(t) 고장률 (${cPct}% CI)`, color: '#7c3aed', unit, yTitle: 'h(t)' });
    Charts.drawProbabilityPlot('ana-prob', r.probPlot, distName, unit, {
      plotData: pd,
      showCI: localState.showProbCI,
      confidence: r.confidence,
    });
  }
}

function renderAdvancedTab(body, ctx) {
  const r = getActiveResult();
  if (!r) {
    body.innerHTML = `<div class="glass-card empty-state">먼저 분석을 실행해 주세요.</div>`;
    return;
  }
  const gctx = getGroupContext();
  const cPct = Math.round(r.confidence * 100);
  const canSwitchWeibull = !r.contourData && r.distribution !== 'weibull';

  if (gctx.isOverlay) {
    const gr = localState.groupResult;
    const activeNames = gctx.activeGroups.map(g => g.name);
    const refName = activeNames.includes(localState.refGroupName) ? localState.refGroupName : activeNames[0];
    localState.refGroupName = refName;

    const headCols = r.distribution === 'weibull'
      ? `<th>그룹</th><th>η (${cPct}% CI)</th><th>β (${cPct}% CI)</th><th>B10 (${cPct}% CI)</th><th>기준 대비 (배수 · LRT p)</th>`
      : (r.distribution === 'lognormal' || r.distribution === 'normal')
      ? `<th>그룹</th><th>μ (${cPct}% CI)</th><th>σ (${cPct}% CI)</th><th>B10 (${cPct}% CI)</th><th>기준 대비 (배수 · LRT p)</th>`
      : `<th>그룹</th><th>λ (${cPct}% CI)</th><th>MTTF</th><th>B10 (${cPct}% CI)</th><th>기준 대비 (배수 · LRT p)</th>`;

    const multiRows = gctx.activeGroups.map(g => {
      const gp = g.result.params;
      const gfi = g.result.fisherCI;
      const gb10 = g.result.bxLife?.B10;
      const dot = `<span class="group-chip-dot" style="background:${Charts.getGroupColor(g.colorIndex)};margin-right:0.35rem;vertical-align:middle"></span>`;
      const pm = g.name === refName ? null : findPairMetrics(gr, refName, g.name);
      const refCell = g.name === refName
        ? '<span class="muted-text">기준 (Ref)</span>'
        : pm
        ? `${pm.b10Ratio ? `<strong>${pm.b10Ratio.toFixed(2)}배</strong>` : '—'} · p=${pm.lrt ? (pm.lrt.pValue < 0.0001 ? '<0.0001' : pm.lrt.pValue.toFixed(4)) : '—'}`
        : '—';
      const b10Cell = gb10 ? `${fmtNum(gb10.estimate, 1)}<div class="muted-text" style="font-size:0.72rem">${fmtCI(gb10.lower, gb10.upper, 1)}</div>` : '—';
      if (r.distribution === 'weibull') {
        return `<tr>
          <td class="nowrap-cell">${dot}<strong>${escHtml(g.name)}</strong></td>
          <td class="nowrap-cell">${fmtNum(gp.alpha, 2)}<div class="muted-text" style="font-size:0.72rem">${gfi ? fmtCI(gfi.alphaLower, gfi.alphaUpper, 1) : '—'}</div></td>
          <td class="nowrap-cell">${fmtNum(gp.beta, 3)}<div class="muted-text" style="font-size:0.72rem">${gfi ? fmtCI(gfi.betaLower, gfi.betaUpper, 2) : '—'}</div></td>
          <td class="nowrap-cell">${b10Cell}</td>
          <td class="nowrap-cell">${refCell}</td>
        </tr>`;
      }
      if (r.distribution === 'lognormal' || r.distribution === 'normal') {
        return `<tr>
          <td class="nowrap-cell">${dot}<strong>${escHtml(g.name)}</strong></td>
          <td class="nowrap-cell">${fmtNum(gp.mu, 3)}<div class="muted-text" style="font-size:0.72rem">${gfi ? fmtCI(gfi.muLower, gfi.muUpper, 2) : '—'}</div></td>
          <td class="nowrap-cell">${fmtNum(gp.sigma, 3)}<div class="muted-text" style="font-size:0.72rem">${gfi ? fmtCI(gfi.sigmaLower, gfi.sigmaUpper, 2) : '—'}</div></td>
          <td class="nowrap-cell">${b10Cell}</td>
          <td class="nowrap-cell">${refCell}</td>
        </tr>`;
      }
      return `<tr>
        <td class="nowrap-cell">${dot}<strong>${escHtml(g.name)}</strong></td>
        <td class="nowrap-cell">${fmtNum(gp.lambda, 6)}<div class="muted-text" style="font-size:0.72rem">${gfi ? fmtCI(gfi.lambdaLower, gfi.lambdaUpper, 5) : '—'}</div></td>
        <td class="nowrap-cell">${fmtNum(g.result.mttf, 1)}</td>
        <td class="nowrap-cell">${b10Cell}</td>
        <td class="nowrap-cell">${refCell}</td>
      </tr>`;
    }).join('');

    const activePairs = (gr.pairwise || []).filter(pw => activeNames.includes(pw.groupA) && activeNames.includes(pw.groupB));
    const hasContours = gctx.activeGroups.some(g => Boolean(g.result.contourData));
    const overlapHtml = hasContours && activePairs.length > 0
      ? `<div class="overlap-badge-bar">${activePairs.map(pw => {
          const isSep = pw.contourOverlap === false;
          const isOvl = pw.contourOverlap === true;
          if (!isSep && !isOvl) return '';
          return `<span class="overlap-pill ${isSep ? 'sep' : 'ovl'}">${escHtml(pw.groupA)}↔${escHtml(pw.groupB)}: ${isSep ? '분리 (유의차)' : '중첩'}</span>`;
        }).join('')}</div>`
      : '';

    body.innerHTML = `
      ${renderContextBarHtml(r, { idPrefix: 'adv' })}
      <div class="grid-2">
        <div class="glass-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.65rem">
            <h3 class="section-title" style="margin:0">다중 그룹 모수 · CI 비교 (${cPct}%)</h3>
            <div style="display:flex;align-items:center;gap:0.35rem;font-size:0.78rem">
              <label for="adv-ref-group" style="margin:0;white-space:nowrap">기준 그룹:</label>
              <select id="adv-ref-group" style="width:auto;height:30px;padding:0.15rem 0.5rem;font-size:0.78rem">
                ${activeNames.map(n => `<option value="${escHtml(n)}"${n === refName ? ' selected' : ''}>${escHtml(n)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="table-wrapper">
            <table class="compact-ci-table" data-export-table="life-multi-params.csv">
              <thead><tr>${headCols}</tr></thead>
              <tbody>${multiRows}</tbody>
            </table>
          </div>
          ${activePairs.length > 0 ? `
          <details class="adv-panel" style="margin-top:0.85rem">
            <summary>전체 쌍별 비교 행렬 (${activePairs.length}쌍)</summary>
            <div class="adv-panel-body">
              <div class="table-wrapper">
                <table class="compact-ci-table" data-export-table="life-multi-pairwise.csv">
                  <thead><tr><th>비교 쌍</th><th>LRT (D)</th><th>p-value</th><th>B10 배수 CI</th><th>Contour</th></tr></thead>
                  <tbody>${activePairs.map(pw => `<tr>
                    <td class="nowrap-cell"><strong>${escHtml(pw.groupA)} vs ${escHtml(pw.groupB)}</strong></td>
                    <td class="nowrap-cell">${pw.lrt ? pw.lrt.stat.toFixed(2) : '—'}</td>
                    <td class="nowrap-cell">${pw.lrt ? (pw.lrt.pValue < 0.0001 ? '< 0.0001' : pw.lrt.pValue.toFixed(4)) : '—'}</td>
                    <td class="nowrap-cell">${pw.b10Ratio ? `${pw.b10Ratio.toFixed(2)}배${pw.b10RatioCI ? ` ${fmtCI(pw.b10RatioCI[0], pw.b10RatioCI[1], 2)}` : ''}` : '—'}</td>
                    <td class="nowrap-cell">${pw.contourOverlap === false ? '분리' : pw.contourOverlap === true ? '중첩' : '—'}</td>
                  </tr>`).join('')}</tbody>
                </table>
              </div>
            </div>
          </details>` : ''}
        </div>
        <div class="glass-card">
          <h3 class="section-title">다중 그룹 공동 신뢰영역 Contour Plot (${escHtml(DIST_LABELS[r.distribution] || r.distribution)} · ${cPct}%)</h3>
          <p class="muted-text" style="margin-bottom:0.65rem;font-size:0.78rem">타원이 서로 분리될수록 통계적으로 유의한 수명/형상 차이가 있습니다. 상단 칩으로 원하는 그룹만 선택해 비교할 수 있습니다.</p>
          ${hasContours
            ? `<div class="chart-container" style="height:310px"><canvas id="ana-contour"></canvas></div>${overlapHtml}`
            : `<div class="empty-state">
                <div>현재 분포는 2모수 Contour Plot을 지원하지 않거나 데이터가 부족합니다.</div>
                ${canSwitchWeibull ? `<button type="button" id="ana-switch-weibull" class="btn btn-secondary btn-sm" style="margin-top:0.75rem">Weibull 2P로 전환하여 Contour 보기</button>` : ''}
              </div>`}
        </div>
      </div>`;

    bindContextBar(body, 'adv', () => renderAdvancedTab(body, ctx));
    body.querySelector('#adv-ref-group')?.addEventListener('change', (e) => {
      localState.refGroupName = e.target.value;
      renderAdvancedTab(body, ctx);
    });
    const swBtn = body.querySelector('#ana-switch-weibull');
    if (swBtn) {
      swBtn.addEventListener('click', () => {
        try {
          localState.selectedDist = 'weibull';
          recomputeFromState();
          renderAdvancedTab(body, ctx);
          showToast('Weibull 2P로 전환하여 Contour Plot을 표시했습니다.');
        } catch (e) {
          showToast(`Weibull 2P 전환 실패: ${e.message}`);
        }
      });
    }
    bindCommonInteractions(body);
    if (hasContours) Charts.drawMultiGroupContour('ana-contour', gctx.activeGroups);
    return;
  }

  const fi = r.fisherCI;
  const lr = r.profileLRCI;
  const p = r.params;

  let rows = '';
  let evRows = '';
  if (r.distribution === 'weibull') {
    rows = `
      <tr><td>α / η (척도)</td><td>${fmtNum(p.alpha, 4)}</td><td>${fi ? fmtCI(fi.alphaLower, fi.alphaUpper, 3) : '—'}</td><td>${lr ? fmtCI(lr.alphaLower, lr.alphaUpper, 3) : '—'}</td></tr>
      <tr><td>β (형상)</td><td>${fmtNum(p.beta, 4)}</td><td>${fi ? fmtCI(fi.betaLower, fi.betaUpper, 3) : '—'}</td><td>${lr ? fmtCI(lr.betaLower, lr.betaUpper, 3) : '—'}</td></tr>`;
    evRows = `
      <div style="margin-top:1rem">
        <h4 class="chart-title">JMP Extreme Value 이중 모수화 (Location-Scale)</h4>
        <div class="table-wrapper"><table class="compact-ci-table">
          <thead><tr><th>모수</th><th>추정치</th><th>Wald CI (${cPct}%)</th><th>Profile LR CI (${cPct}%)</th></tr></thead>
          <tbody>
            <tr><td>Location (λ = ln α)</td><td>${fi ? fmtNum(fi.evLocation, 4) : '—'}</td><td>${fi ? fmtCI(fi.evLocationLower, fi.evLocationUpper, 4) : '—'}</td><td>${lr ? fmtCI(lr.evLocationLower, lr.evLocationUpper, 4) : '—'}</td></tr>
            <tr><td>Scale (δ = 1/β)</td><td>${fi ? fmtNum(fi.evScale, 4) : '—'}</td><td>${fi ? fmtCI(fi.evScaleLower, fi.evScaleUpper, 4) : '—'}</td><td>${lr ? fmtCI(lr.evScaleLower, lr.evScaleUpper, 4) : '—'}</td></tr>
          </tbody>
        </table></div>
      </div>`;
  } else if (r.distribution === 'lognormal' || r.distribution === 'normal') {
    rows = `
      <tr><td>μ (위치/평균)</td><td>${fmtNum(p.mu, 4)}</td><td>${fi ? fmtCI(fi.muLower, fi.muUpper, 3) : '—'}</td><td>${lr ? fmtCI(lr.muLower, lr.muUpper, 3) : '—'}</td></tr>
      <tr><td>σ (척도/표준편차)</td><td>${fmtNum(p.sigma, 4)}</td><td>${fi ? fmtCI(fi.sigmaLower, fi.sigmaUpper, 3) : '—'}</td><td>${lr ? fmtCI(lr.sigmaLower, lr.sigmaUpper, 3) : '—'}</td></tr>`;
  } else if (r.distribution === 'exponential') {
    rows = `<tr><td>λ (고장률)</td><td>${fmtNum(p.lambda, 6)}</td><td>${fi ? fmtCI(fi.lambdaLower, fi.lambdaUpper, 6) : '—'}</td><td>${lr ? fmtCI(lr.lambdaLower, lr.lambdaUpper, 6) : '—'}</td></tr>`;
  } else {
    rows = `<tr><td colspan="4" class="muted-text" style="white-space:normal">혼합 분포(5모수)는 단일 모수 신뢰구간 및 Contour 플롯 대상이 아닙니다.</td></tr>`;
  }

  body.innerHTML = `
    ${renderContextBarHtml(r, { idPrefix: 'adv' })}
    <div class="grid-2">
    <div class="glass-card">
      <h3 class="section-title">JMP Wald vs Profile LR 신뢰구간 (${cPct}%)</h3>
      <p class="muted-text" style="margin-bottom:0.75rem">표본이 적을수록(15건 이하) 대칭 근사(Wald)보다 우도비 기반 <strong>Profile LR CI</strong>가 정확합니다.</p>
      <div class="table-wrapper">
        <table class="compact-ci-table">
          <thead><tr><th>모수</th><th>MLE 추정치</th><th>${termHelp('Wald CI', 'Fisher 정보행렬 기반 점근 정규 근사 신뢰구간(JMP 기본값).')}</th><th>${termHelp('Profile LR CI', '우도비(Likelihood Ratio) 기반 정밀 신뢰구간으로 소표본·고중단율에서 더 정확합니다.')}</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${evRows}
    </div>
    <div class="glass-card">
      <h3 class="section-title">공동 신뢰영역 Contour Plot (${escHtml(DIST_LABELS[r.distribution] || r.distribution)} · ${cPct}%)</h3>
      <p class="muted-text" style="margin-bottom:0.65rem;font-size:0.78rem">신뢰영역이 좁을수록 모수 추정이 정밀하며, 두 설계의 영역이 겹치지 않으면 유의차가 있습니다.</p>
      ${r.contourData
        ? `<div class="chart-container" style="height:310px"><canvas id="ana-contour"></canvas></div>`
        : `<div class="empty-state">
            <div>현재 분포는 2모수 Contour Plot을 지원하지 않거나 데이터가 부족합니다.</div>
            ${canSwitchWeibull ? `<button type="button" id="ana-switch-weibull" class="btn btn-secondary btn-sm" style="margin-top:0.75rem">Weibull 2P로 전환하여 Contour 보기</button>` : ''}
          </div>`}
    </div>
  </div>`;

  bindContextBar(body, 'adv', () => renderAdvancedTab(body, ctx));
  const swBtn = body.querySelector('#ana-switch-weibull');
  if (swBtn) {
    swBtn.addEventListener('click', () => {
      try {
        localState.selectedDist = 'weibull';
        recomputeFromState();
        renderAdvancedTab(body, ctx);
        showToast('Weibull 2P로 전환하여 Contour Plot을 표시했습니다.');
      } catch (e) {
        showToast(`Weibull 2P 전환 실패: ${e.message}`);
      }
    });
  }
  if (r.contourData) Charts.drawContourPlot('ana-contour', r.contourData);
}

function renderCalculatorTab(body, ctx) {
  const r = getActiveResult();
  if (!r) {
    body.innerHTML = `<div class="glass-card empty-state">먼저 분석을 실행해 주세요.</div>`;
    return;
  }
  const gctx = getGroupContext();
  const unit = ctx.state.unit;
  const unitShort = unit === '시간' ? 'h' : unit;
  const cPct = Math.round((r.confidence ?? localState.confidence / 100) * 100);
  const fmtPosDefault = (v) => (Number.isFinite(v) && v > 0) ? (v >= 10 ? Math.round(v) : Number(v.toPrecision(3))) : 1;
  const makeDefaultTimes = (res) => {
    const candidates = [res.bxLife?.B10?.estimate, res.bxLife?.B50?.estimate, res.mttf]
      .filter(v => Number.isFinite(v) && v > 0)
      .map(fmtPosDefault);
    const uniq = Array.from(new Set(candidates)).sort((a, b) => a - b);
    return uniq.length > 0 ? uniq : [100, 500, 1000];
  };

  if (!Array.isArray(localState.calcBxRows) || localState.calcBxRows.length === 0) {
    localState.calcBxRows = [1, 5, 10, 50];
  }
  if (!Array.isArray(localState.calcTimeRows) || localState.calcTimeRows.length === 0) {
    localState.calcTimeRows = makeDefaultTimes(r);
  }

  const ciOpt = () => ({ ciMethod: localState.ciMethod });
  const tag = () => `${cPct}% ${localState.ciMethod === 'likelihood' ? 'Profile LR' : 'Wald'}`;
  const dotFor = (g) => `<span class="group-chip-dot" style="background:${Charts.getGroupColor(g.colorIndex)};margin-right:0.3rem;vertical-align:middle"></span>`;

  const renderBxTableHtml = () => {
    const rows = localState.calcBxRows;
    const head = gctx.isOverlay
      ? `<tr><th>고장률 x (%)</th>${gctx.activeGroups.map(g => `<th class="nowrap-cell">${dotFor(g)}${escHtml(g.name)} (${tag()})</th>`).join('')}<th></th></tr>`
      : `<tr><th>고장률 x (%)</th><th>추정 수명 (${escHtml(unit)})</th><th>하한 (${tag()})</th><th>상한 (${tag()})</th><th></th></tr>`;
    const bodyRows = rows.map((xv, i) => {
      const valid = Number.isFinite(xv) && xv > 0 && xv < 100;
      const inputCell = `<td class="nowrap-cell"><div class="input-with-unit" style="width:96px"><input type="number" class="calc-inline-input js-bx-in" data-idx="${i}" value="${Number.isFinite(xv) ? xv : ''}" min="0.01" max="99.9" step="1"><span class="input-unit" style="right:0.4rem;font-size:0.75rem">%</span></div></td>`;
      const delCell = `<td style="width:40px;text-align:center"><button type="button" class="btn btn-secondary btn-xs js-bx-del" data-idx="${i}"${rows.length <= 1 ? ' disabled' : ''}>×</button></td>`;
      if (!valid) {
        const span = gctx.isOverlay ? gctx.activeGroups.length : 3;
        return `<tr>${inputCell}<td colspan="${span}" class="muted-text">0 &lt; x &lt; 100 값을 입력하세요.</td>${delCell}</tr>`;
      }
      if (gctx.isOverlay) {
        const cells = gctx.activeGroups.map(g => {
          const [res] = customCalculate(g.result, [{ type: 'B-life', value: xv }], ciOpt());
          return `<td class="nowrap-cell"><strong>${fmtNum(res.result, 1)} ${escHtml(unitShort)}</strong><div class="muted-text" style="font-size:0.72rem">${fmtCI(res.lower, res.upper, 1)}</div></td>`;
        }).join('');
        return `<tr>${inputCell}${cells}${delCell}</tr>`;
      }
      const [res] = customCalculate(r, [{ type: 'B-life', value: xv }], ciOpt());
      return `<tr>${inputCell}<td class="nowrap-cell"><strong>${fmtNum(res.result, 1)}</strong></td><td class="nowrap-cell">${Number.isFinite(res.lower) ? fmtNum(res.lower, 1) : '—'}</td><td class="nowrap-cell">${Number.isFinite(res.upper) ? fmtNum(res.upper, 1) : '—'}</td>${delCell}</tr>`;
    }).join('');
    return `<div class="table-wrapper"><table class="compact-ci-table" data-export-table="life-bx-calculator.csv"><thead>${head}</thead><tbody>${bodyRows}</tbody></table></div>`;
  };

  const renderTimeTableHtml = () => {
    const rows = localState.calcTimeRows;
    const isF = localState.calcTimeMetric !== 'R';
    const qType = isF ? 'Probability' : 'Reliability';
    const head = gctx.isOverlay
      ? `<tr><th>시점 t (${escHtml(unitShort)})</th>${gctx.activeGroups.map(g => `<th class="nowrap-cell">${dotFor(g)}${escHtml(g.name)} ${isF ? 'F(t)' : 'R(t)'} (${tag()})</th>`).join('')}<th></th></tr>`
      : `<tr><th>시점 t (${escHtml(unitShort)})</th><th>불신뢰도 F(t) (${tag()})</th><th>신뢰도 R(t) (${tag()})</th><th></th></tr>`;
    const bodyRows = rows.map((tv, i) => {
      const valid = Number.isFinite(tv) && tv > 0;
      const inputCell = `<td class="nowrap-cell"><input type="number" class="calc-inline-input js-time-in" data-idx="${i}" value="${Number.isFinite(tv) ? tv : ''}" min="0.01" step="10"></td>`;
      const delCell = `<td style="width:40px;text-align:center"><button type="button" class="btn btn-secondary btn-xs js-time-del" data-idx="${i}"${rows.length <= 1 ? ' disabled' : ''}>×</button></td>`;
      if (!valid) {
        const span = gctx.isOverlay ? gctx.activeGroups.length : 2;
        return `<tr>${inputCell}<td colspan="${span}" class="muted-text">0보다 큰 시점을 입력하세요.</td>${delCell}</tr>`;
      }
      if (gctx.isOverlay) {
        const cells = gctx.activeGroups.map(g => {
          const [res] = customCalculate(g.result, [{ type: qType, value: tv }], ciOpt());
          return `<td class="nowrap-cell"><strong style="color:var(--${isF ? 'danger' : 'success'})">${fmtPct(res.result, 2)}</strong><div class="muted-text" style="font-size:0.72rem">[${fmtPct(res.lower, 2)} ~ ${fmtPct(res.upper, 2)}]</div></td>`;
        }).join('');
        return `<tr>${inputCell}${cells}${delCell}</tr>`;
      }
      const [rf, rr] = customCalculate(r, [{ type: 'Probability', value: tv }, { type: 'Reliability', value: tv }], ciOpt());
      return `<tr>${inputCell}
        <td class="nowrap-cell"><strong style="color:var(--danger)">${fmtPct(rf.result, 2)}</strong><div class="muted-text" style="font-size:0.72rem">[${fmtPct(rf.lower, 2)} ~ ${fmtPct(rf.upper, 2)}]</div></td>
        <td class="nowrap-cell"><strong style="color:var(--success)">${fmtPct(rr.result, 2)}</strong><div class="muted-text" style="font-size:0.72rem">[${fmtPct(rr.lower, 2)} ~ ${fmtPct(rr.upper, 2)}]</div></td>
        ${delCell}</tr>`;
    }).join('');
    return `<div class="table-wrapper"><table class="compact-ci-table" data-export-table="life-time-calculator.csv"><thead>${head}</thead><tbody>${bodyRows}</tbody></table></div>`;
  };

  body.innerHTML = `
    ${renderContextBarHtml(r, {
      idPrefix: 'calc',
      extraLeft: `<select id="calc-method" style="width:auto;height:32px;padding:0.2rem 0.6rem;font-size:0.8rem">
        <option value="wald"${localState.ciMethod === 'wald' ? ' selected' : ''}>Wald CI (JMP 기본)</option>
        <option value="likelihood"${localState.ciMethod === 'likelihood' ? ' selected' : ''}>Profile LR CI (정밀)</option>
      </select>`,
    })}
    <div class="glass-card" style="margin-bottom:1rem">
      <div class="calc-toolbar">
        <h3 class="section-title" style="margin:0">Bx 수명 동시 계산기 (다중 행)</h3>
        <div style="display:flex;gap:0.35rem;flex-wrap:wrap">
          <button type="button" class="btn btn-secondary btn-xs js-bx-preset" data-vals="1,5,10,50">B1 · B5 · B10 · B50</button>
          <button type="button" class="btn btn-secondary btn-xs js-bx-preset" data-vals="5,10,63.2">B5 · B10 · B63.2</button>
          <button type="button" id="btn-bx-add" class="btn btn-primary btn-xs">+ 행 추가</button>
        </div>
      </div>
      <div id="calc-bx-wrap">${renderBxTableHtml()}</div>
    </div>
    <div class="glass-card">
      <div class="calc-toolbar">
        <h3 class="section-title" style="margin:0">시점별 불신뢰도 F(t) · 신뢰도 R(t) 동시 계산기 (다중 행)</h3>
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap;align-items:center">
          ${gctx.isOverlay ? `<div class="seg-tabs" style="margin:0">
            <button type="button" class="seg-btn js-calc-metric${localState.calcTimeMetric !== 'R' ? ' active' : ''}" data-metric="F">F(t) 보기</button>
            <button type="button" class="seg-btn js-calc-metric${localState.calcTimeMetric === 'R' ? ' active' : ''}" data-metric="R">R(t) 보기</button>
          </div>` : ''}
          <button type="button" id="btn-time-reset" class="btn btn-secondary btn-xs">기본 시점 채우기</button>
          <button type="button" id="btn-time-add" class="btn btn-primary btn-xs">+ 행 추가</button>
        </div>
      </div>
      <div id="calc-time-wrap">${renderTimeTableHtml()}</div>
    </div>`;

  bindContextBar(body, 'calc', () => renderCalculatorTab(body, ctx));
  body.querySelector('#calc-method').addEventListener('change', (e) => {
    localState.ciMethod = e.target.value;
    renderCalculatorTab(body, ctx);
  });
  body.querySelectorAll('.js-bx-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      localState.calcBxRows = btn.dataset.vals.split(',').map(Number);
      renderCalculatorTab(body, ctx);
    });
  });
  body.querySelector('#btn-bx-add').addEventListener('click', () => {
    if (localState.calcBxRows.length >= 12) { showToast('최대 12행까지 추가할 수 있습니다.'); return; }
    localState.calcBxRows.push(20);
    renderCalculatorTab(body, ctx);
  });
  body.querySelectorAll('.js-bx-in').forEach(el => {
    const update = () => {
      localState.calcBxRows[Number(el.dataset.idx)] = parseFloat(el.value);
      renderCalculatorTab(body, ctx);
    };
    el.addEventListener('change', update);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); update(); } });
  });
  body.querySelectorAll('.js-bx-del').forEach(btn => {
    btn.addEventListener('click', () => {
      if (localState.calcBxRows.length <= 1) return;
      localState.calcBxRows.splice(Number(btn.dataset.idx), 1);
      renderCalculatorTab(body, ctx);
    });
  });

  body.querySelectorAll('.js-calc-metric').forEach(btn => {
    btn.addEventListener('click', () => {
      localState.calcTimeMetric = btn.dataset.metric;
      renderCalculatorTab(body, ctx);
    });
  });
  body.querySelector('#btn-time-reset').addEventListener('click', () => {
    localState.calcTimeRows = makeDefaultTimes(r);
    renderCalculatorTab(body, ctx);
  });
  body.querySelector('#btn-time-add').addEventListener('click', () => {
    if (localState.calcTimeRows.length >= 12) { showToast('최대 12행까지 추가할 수 있습니다.'); return; }
    const last = localState.calcTimeRows[localState.calcTimeRows.length - 1];
    localState.calcTimeRows.push(Number.isFinite(last) && last > 0 ? Math.round(last * 1.5) : 100);
    renderCalculatorTab(body, ctx);
  });
  body.querySelectorAll('.js-time-in').forEach(el => {
    const update = () => {
      localState.calcTimeRows[Number(el.dataset.idx)] = parseFloat(el.value);
      renderCalculatorTab(body, ctx);
    };
    el.addEventListener('change', update);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); update(); } });
  });
  body.querySelectorAll('.js-time-del').forEach(btn => {
    btn.addEventListener('click', () => {
      if (localState.calcTimeRows.length <= 1) return;
      localState.calcTimeRows.splice(Number(btn.dataset.idx), 1);
      renderCalculatorTab(body, ctx);
    });
  });
  bindCommonInteractions(body);
}
