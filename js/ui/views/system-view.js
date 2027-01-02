/**
 * system-view.js — 시스템 RBD · 목표 수명 배분 & 신뢰성 성장(Crow-AMSAA) 탭
 * REA v3.0 (Pure ES Module)
 */

import { analyzeSystemRBD } from '../../engines/system-rbd.js';
import { analyzeReliabilityGrowth, analyzeGroupedReliabilityGrowth } from '../../engines/reliability-growth.js';
import { parseTabularText, parseNumericCell } from '../../core/parser.js?v=404';
import { explainSystemRBD, explainReliabilityGrowth } from '../../insights/explainer.js?v=405';
import {
  escHtml,
  fmtNum,
  fmtInt,
  fmtCI,
  labelWithHelp,
  termHelp,
  downloadCSV,
  renderMetricStrip,
  renderInsightCard,
  renderAuditMeta,
  bindExpandGridToggle,
  renderConfidenceBar,
  bindConfidenceBar,
  formatLifeTranslation,
  getGridRowHeight,
  initSegmentTabs,
  renderKaTeX,
  formulaStep,
  renderInlineError,
  clearInlineError,
  bindCommonInteractions,
  openPasteModal,
  showToast,
  notifyDraftDirty,
  scrollToResultOnMobile,
  bindStaleResultGuard,
} from '../components.js?v=407';
import { Charts } from '../charts.js?v=407';

const RBD_PRESETS = {
  ev_inverter: {
    label: '전장 인버터 (직렬 + 병렬 + 2-of-3)',
    missionTime: 10000,
    targetSysR: 90,
    allocationMethod: 'arinc',
    stages: [
      { id: 's1', name: '제어 MCU', distribution: 'weibull', config: 'series', n: 1, k: 1, eta: 90000, beta: 1.8, weight: 1 },
      { id: 's2', name: 'DC-Link 커패시터', distribution: 'weibull', config: 'parallel', n: 2, k: 1, eta: 42000, beta: 2.2, weight: 1 },
      { id: 's3', name: '냉각 팬 모듈', distribution: 'weibull', config: 'k_of_n', n: 3, k: 2, eta: 36000, beta: 2.5, weight: 1 },
      { id: 's4', name: '파워 모듈(IGBT)', distribution: 'weibull', config: 'series', n: 1, k: 1, eta: 55000, beta: 2.0, weight: 2 },
    ],
  },
  industrial_server: {
    label: '산업용 제어 서버 (PSU 이중화)',
    missionTime: 8760,
    targetSysR: 95,
    allocationMethod: 'arinc',
    stages: [
      { id: 's1', name: '전원부(PSU)', distribution: 'exponential', config: 'parallel', n: 2, k: 1, mttf: 50000, weight: 1 },
      { id: 's2', name: '메인보드', distribution: 'exponential', config: 'series', n: 1, k: 1, mttf: 180000, weight: 1 },
      { id: 's3', name: '스토리지(SSD)', distribution: 'weibull', config: 'k_of_n', n: 3, k: 2, eta: 70000, beta: 2.0, weight: 1 },
    ],
  },
  simple_series: {
    label: '단순 직렬 3단 시스템',
    missionTime: 5000,
    targetSysR: 90,
    allocationMethod: 'arinc',
    stages: [
      { id: 's1', name: '센서 모듈', distribution: 'weibull', config: 'series', n: 1, k: 1, eta: 40000, beta: 1.6, weight: 1 },
      { id: 's2', name: 'PCB 어셈블리', distribution: 'exponential', config: 'series', n: 1, k: 1, mttf: 120000, weight: 1 },
      { id: 's3', name: '케이스/실링', distribution: 'lognormal', config: 'series', n: 1, k: 1, mu: 10.5, sigma: 0.55, weight: 1 },
    ],
  },
};

const SUB_TABS = [
  { id: 'rbd', label: '1. 시스템 RBD · 목표 배분' },
  { id: 'growth', label: '2. 신뢰성 성장 (Crow-AMSAA)' },
];

const GROWTH_GROUPED_PRESET = [
  [0, 500, 4], [500, 1000, 3], [1000, 1500, 2], [1500, 2000, 2],
  [2000, 2500, 1], [2500, 3000, 1], [3000, 3500, 2], [3500, 4000, 1],
  [4000, 4500, 1], [4500, 5000, 1],
];

const GROWTH_PRESETS = {
  dvt_growth: {
    label: '개발 DVT 성장 시험 (시간 중단 · T=5,000)',
    terminationType: 'time_terminated',
    totalTime: 5000,
    targetMTBF: 2000,
    rows: [
      [120], [290], [510], [820], [1250], [1800], [2480], [3260], [4190],
    ],
  },
  mil189_failure: {
    label: 'MIL-HDBK-189 고장 중단 예제 (β<1)',
    terminationType: 'failure_terminated',
    totalTime: 4600,
    targetMTBF: 2500,
    rows: [
      [75], [190], [340], [580], [890], [1280], [1760], [2340], [3020], [3780], [4600],
    ],
  },
  stagnant_hpp: {
    label: '정체 / 비성장 (HPP, β≈1)',
    terminationType: 'time_terminated',
    totalTime: 5000,
    targetMTBF: 2000,
    rows: [
      [480], [990], [1480], [2020], [2510], [3010], [3520], [4010], [4490],
    ],
  },
};

let _growthHot = null;

function destroyGrowthGrid() {
  if (_growthHot) {
    try { _growthHot.destroy(); } catch { /* ignore */ }
    _growthHot = null;
  }
}

const localState = {
  subTab: 'rbd',
  presetKey: 'ev_inverter',
  missionTime: 10000,
  targetSysR: 90,
  allocationMethod: 'arinc',
  rbdPane: 'curves',
  stages: RBD_PRESETS.ev_inverter.stages.map(s => ({ ...s })),
  nextId: 10,
  growthMode: 'exact',
  growthPreset: 'dvt_growth',
  growthTermType: 'time_terminated',
  growthTotalTime: 5000,
  growthTimeCensoredT: 5000,
  growthTargetMTBF: 2000,
  growthConf: 90,
  growthPane: 'duane',
  growthRows: GROWTH_PRESETS.dvt_growth.rows.map(r => r.slice()),
  growthGroupedRows: GROWTH_GROUPED_PRESET.map(r => r.slice()),
};

function flushGrowthGrid() {
  if (!_growthHot) return;
  try {
    const data = _growthHot.getData().map(r => r.slice());
    if (localState.growthMode === 'grouped') localState.growthGroupedRows = data;
    else localState.growthRows = data;
  } catch { /* ignore */ }
}

export function getSessionSnapshot() {
  flushGrowthGrid();
  return {
    ...localState,
    stages: localState.stages.map(s => ({ ...s })),
    growthRows: localState.growthRows.map(r => r.slice()),
    growthGroupedRows: localState.growthGroupedRows.map(r => r.slice()),
  };
}

export function restoreSessionSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  const { stages, growthRows, growthGroupedRows, ...rest } = snap;
  Object.assign(localState, rest);
  const isStrictNum = (v) => v !== null && v !== '' && v !== undefined && typeof v !== 'boolean' && Number.isFinite(Number(v));
  if (!SUB_TABS.some(t => t.id === localState.subTab)) localState.subTab = 'rbd';
  if (!RBD_PRESETS[localState.presetKey]) localState.presetKey = 'ev_inverter';
  if (!GROWTH_PRESETS[localState.growthPreset]) localState.growthPreset = 'dvt_growth';
  if (!['curves', 'importance', 'alloc', 'formula'].includes(localState.rbdPane)) localState.rbdPane = 'curves';
  if (!['duane', 'cum', 'table', 'formula'].includes(localState.growthPane)) localState.growthPane = 'duane';
  if (!['arinc', 'equal', 'weighted'].includes(localState.allocationMethod)) localState.allocationMethod = 'arinc';
  if (!['exact', 'grouped'].includes(localState.growthMode)) localState.growthMode = 'exact';
  if (!['time_terminated', 'failure_terminated'].includes(localState.growthTermType)) localState.growthTermType = 'time_terminated';
  const mt = isStrictNum(localState.missionTime) ? Number(localState.missionTime) : NaN;
  localState.missionTime = Number.isFinite(mt) && mt > 0 ? mt : 10000;
  const tr = isStrictNum(localState.targetSysR) ? Number(localState.targetSysR) : NaN;
  localState.targetSysR = Number.isFinite(tr) && tr > 0 && tr < 100 ? tr : 90;
  const gc = isStrictNum(localState.growthConf) ? Number(localState.growthConf) : NaN;
  localState.growthConf = Number.isFinite(gc) && gc >= 50 && gc <= 99.9 ? gc : 90;
  const gt = isStrictNum(localState.growthTotalTime) ? Number(localState.growthTotalTime) : NaN;
  localState.growthTotalTime = Number.isFinite(gt) && gt > 0 ? gt : 5000;
  const nid = isStrictNum(localState.nextId) ? Number(localState.nextId) : NaN;
  localState.nextId = Number.isInteger(nid) && nid >= 1 ? nid : 10;
  if (Array.isArray(stages) && stages.length > 0) {
    const cleanStages = stages
      .filter(s => s && typeof s === 'object')
      .map((s, idx) => {
        const config = ['series', 'parallel', 'k_of_n'].includes(s.config) ? s.config : 'series';
        const n = config === 'series'
          ? 1
          : (isStrictNum(s.n) ? Math.max(2, Math.min(20, Math.round(Number(s.n)))) : (config === 'k_of_n' ? 3 : 2));
        const k = config === 'k_of_n'
          ? (isStrictNum(s.k) ? Math.max(1, Math.min(n, Math.round(Number(s.k)))) : Math.min(n, 2))
          : 1;
        return {
          ...s,
          id: s.id !== undefined && s.id !== null && String(s.id).trim() !== '' ? String(s.id).trim() : `s${idx + 1}`,
          name: String(s.name || `블록 ${idx + 1}`),
          config,
          distribution: ['weibull', 'exponential', 'lognormal'].includes(s.distribution) ? s.distribution : 'weibull',
          n,
          k,
          eta: isStrictNum(s.eta) && Number(s.eta) > 0 ? Number(s.eta) : 100000,
          beta: isStrictNum(s.beta) && Number(s.beta) > 0 ? Number(s.beta) : 1.5,
          mttf: isStrictNum(s.mttf) && Number(s.mttf) > 0 ? Number(s.mttf) : 100000,
          mu: isStrictNum(s.mu) ? Number(s.mu) : 11,
          sigma: isStrictNum(s.sigma) && Number(s.sigma) > 0 ? Number(s.sigma) : 0.6,
          weight: isStrictNum(s.weight) && Number(s.weight) > 0 ? Number(s.weight) : 1,
          ccfBeta: isStrictNum(s.ccfBeta) ? Math.max(0, Math.min(0.5, Number(s.ccfBeta))) : 0,
        };
      });
    if (cleanStages.length > 0) localState.stages = cleanStages;
  }
  if (Array.isArray(growthRows) && growthRows.length > 0) {
    const clean = growthRows.filter(Array.isArray).map(r => r.slice());
    if (clean.length > 0) localState.growthRows = clean;
  }
  if (Array.isArray(growthGroupedRows) && growthGroupedRows.length > 0) {
    const clean = growthGroupedRows.filter(Array.isArray).map(r => r.slice());
    if (clean.length > 0) localState.growthGroupedRows = clean;
  }
}

export function mountSystemView(container, ctx, subTab = null, payload = null) {
  if (subTab && SUB_TABS.some(t => t.id === subTab)) localState.subTab = subTab;
  if (payload?.addBlock && typeof payload.addBlock === 'object') {
    if (localState.stages.length >= 12) {
      setTimeout(() => showToast('RBD는 최대 12개 스테이지까지 추가할 수 있습니다.'), 80);
    } else {
      const nb = payload.addBlock;
      if (!['weibull', 'exponential', 'lognormal'].includes(nb.distribution)) {
        setTimeout(() => showToast(`RBD에서 지원하지 않는 분포('${nb.distribution}')이므로 추가를 건너뛰었습니다.`), 80);
      } else {
        const dist = nb.distribution;
        const hasValidParams = dist === 'weibull'
          ? (Number(nb.eta) > 0 && Number(nb.beta) > 0)
          : dist === 'exponential'
          ? (Number(nb.mttf) > 0)
          : (nb.mu !== null && nb.mu !== '' && nb.mu !== undefined && Number.isFinite(Number(nb.mu)) && Number(nb.sigma) > 0);
        if (!hasValidParams) {
          setTimeout(() => showToast(`'${nb.name || '연계 부품'}'의 ${dist} 모수가 유효하지 않아 RBD 추가를 건너뛰었습니다.`), 80);
        } else {
          const id = `b-${localState.nextId++}`;
          localState.stages.push({
            id,
            name: String(nb.name || '연계 부품'),
            distribution: dist,
            config: 'series',
            n: 1,
            k: 1,
            eta: Number(nb.eta) > 0 ? Number(nb.eta) : 50000,
            beta: Number(nb.beta) > 0 ? Number(nb.beta) : 2.0,
            mttf: Number(nb.mttf) > 0 ? Number(nb.mttf) : 100000,
            mu: (nb.mu !== null && nb.mu !== '' && nb.mu !== undefined && Number.isFinite(Number(nb.mu))) ? Number(nb.mu) : 10.5,
            sigma: Number(nb.sigma) > 0 ? Number(nb.sigma) : 0.5,
            weight: 1,
          });
          localState.subTab = 'rbd';
          setTimeout(() => showToast(`'${nb.name || '연계 부품'}' 블록을 RBD 시스템에 추가했습니다.`), 80);
        }
      }
    }
  }
  renderShell(container, ctx);
}

export function unmountSystemView() {
  flushGrowthGrid();
  destroyGrowthGrid();
  Charts.destroyAll();
}

function renderShell(container, ctx) {
  flushGrowthGrid();
  destroyGrowthGrid();
  Charts.destroyAll();
  container.innerHTML = `
    <div class="sub-tabs">
      ${SUB_TABS.map(t => `
        <button type="button" class="sub-tab-btn${localState.subTab === t.id ? ' active' : ''}" data-sub="${t.id}">
          ${escHtml(t.label)}
        </button>`).join('')}
    </div>
    <div id="sys-body"></div>
  `;
  container.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      flushGrowthGrid();
      destroyGrowthGrid();
      localState.subTab = btn.dataset.sub;
      if (ctx.syncSubTab) ctx.syncSubTab('system', localState.subTab);
      renderShell(container, ctx);
    });
  });

  const body = container.querySelector('#sys-body');
  if (localState.subTab === 'rbd') renderRbdTab(body, container, ctx);
  else renderGrowthTab(body, container, ctx);
}

function renderGrowthTab(body, shellContainer, ctx) {
  const unit = ctx.state.unit;
  const unitShort = unit === '시간' ? 'h' : unit;
  const isGrouped = localState.growthMode === 'grouped';

  body.innerHTML = `
    <div class="grid-cols-1-2">
      <div class="glass-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;margin-bottom:0.65rem">
          <h3 class="section-title" style="margin:0">신뢰성 성장 (Crow-AMSAA)</h3>
          <button type="button" class="btn btn-secondary btn-xs js-expand-grid">입력표 넓게 보기 ⤢</button>
        </div>

        <div class="form-group">
          ${labelWithHelp('데이터 형식', '개별 누적 고장 시점 또는 주차·단계별 고장 건수 구간 집계(IEC 61164 §6.3)를 선택합니다.', 'rg-mode')}
          <select id="rg-mode">
            <option value="exact"${!isGrouped ? ' selected' : ''}>개별 고장 시점 (Exact Times)</option>
            <option value="grouped"${isGrouped ? ' selected' : ''}>구간 집계 (주차·단계별 건수)</option>
          </select>
        </div>

        ${!isGrouped ? `
        <div class="form-group">
          <label for="rg-preset">예제 프리셋</label>
          <select id="rg-preset">
            ${Object.entries(GROWTH_PRESETS).map(([k, v]) => `<option value="${k}"${localState.growthPreset === k ? ' selected' : ''}>${escHtml(v.label)}</option>`).join('')}
          </select>
        </div>

        <div class="form-row">
          <div class="form-group">
            ${labelWithHelp('시험 중단 유형', '시간 중단(마지막 고장 후 추가 가동 T)과 고장 중단(T=마지막 고장 시점)에 따라 IEC 61164 보정 계수와 χ² 자유도가 달라집니다.', 'rg-term')}
            <select id="rg-term">
              <option value="time_terminated"${localState.growthTermType === 'time_terminated' ? ' selected' : ''}>시간 중단 (Time)</option>
              <option value="failure_terminated"${localState.growthTermType === 'failure_terminated' ? ' selected' : ''}>고장 중단 (Failure)</option>
            </select>
          </div>
          <div class="form-group">
            ${labelWithHelp(`총 시험시간 T (${unitShort})`, '시간 중단 시 마지막 고장 시점 이상의 총 누적 시간을 입력하세요.', 'rg-total-t')}
            <input type="number" id="rg-total-t" value="${localState.growthTotalTime}" min="0.01" step="any"${localState.growthTermType === 'failure_terminated' ? ' disabled' : ''}>
          </div>
        </div>` : `
        <div class="muted-text" style="font-size:0.78rem;padding:0.45rem 0.6rem;border-radius:8px;background:var(--bg-tertiary);border:1px solid var(--border-color);margin-bottom:0.65rem">
          구간 집계 모드(IEC 61164 §6.3): 각 행에 <code>시작 · 종료 · 고장 건수</code>를 입력하면 프로파일 스코어 방정식으로 MLE 및 Pearson χ² 적합도를 계산합니다.
        </div>`}

        <div class="form-row">
          <div class="form-group">
            ${labelWithHelp(`목표 MTBF (${unitShort}, 선택)`, 'β < 1 성장 중일 때 목표 순간 MTBF 도달 예상 누적 시간(T_goal)을 역산합니다.', 'rg-goal')}
            <input type="number" id="rg-goal" value="${escHtml(String(localState.growthTargetMTBF ?? ''))}" min="0.01" step="any" placeholder="선택">
          </div>
          <div class="form-group">
            ${labelWithHelp('신뢰수준 (%)', isGrouped ? '관측 Fisher 정보 기반 Wald 로그 신뢰구간 수준입니다.' : '형상모수 β(정확 χ²) 및 달성 순간 MTBF(Fisher 로그) 신뢰구간 수준입니다.', 'rg-conf')}
            <input type="number" id="rg-conf" value="${localState.growthConf}" min="50" max="99.9" step="0.5">
          </div>
        </div>

        <div class="compact-toolbar">
          <details class="compact-menu compact-menu-left">
            <summary class="btn btn-secondary btn-xs">가져오기 ▾</summary>
            <div class="menu-popover">
              <button type="button" id="rg-paste" class="menu-item">클립보드 붙여넣기</button>
              <label class="menu-item">Excel / CSV 파일<input type="file" id="rg-file" accept=".xlsx,.xls,.csv" style="display:none"></label>
              <button type="button" id="rg-csv-tpl" class="menu-item">샘플 양식(CSV) 다운로드</button>
            </div>
          </details>
          <button type="button" id="rg-paste-top" class="btn btn-secondary btn-xs">엑셀 붙여넣기</button>
          <button type="button" id="rg-sample" class="btn btn-secondary btn-xs">예제 불러오기</button>
          <button type="button" id="rg-clear-sheet" class="btn btn-secondary btn-xs">시트 비우기</button>
          <button type="button" id="rg-add-row" class="btn btn-secondary btn-xs">행 +</button>
          <button type="button" id="rg-del-row" class="btn btn-secondary btn-xs">행 −</button>
        </div>

        <div id="rg-grid" style="height:260px;overflow:hidden;margin-bottom:0.75rem"></div>
        <button type="button" id="rg-run" class="btn btn-primary" style="width:100%">${isGrouped ? '구간 집계 Crow-AMSAA 실행' : 'Crow-AMSAA 성장 분석 실행'}</button>
        <div id="rg-err" style="display:none;margin-top:0.65rem"></div>
      </div>

      <div id="rg-result"></div>
    </div>
  `;

  bindExpandGridToggle(body, () => {
    if (_growthHot) _growthHot.render();
    Charts.resizeAll();
  });

  let rgStaleGuard = null;
  const initGrid = (rows) => {
    destroyGrowthGrid();
    const padded = isGrouped
      ? rows.map(r => [r?.[0] ?? '', r?.[1] ?? '', r?.[2] ?? ''])
      : rows.map(r => [r?.[0] ?? '']);
    _growthHot = new window.Handsontable(body.querySelector('#rg-grid'), {
      data: padded,
      colHeaders: isGrouped ? [`시작 (${unitShort})`, `종료 (${unitShort})`, '고장 건수'] : [`누적 고장 시점 (${unitShort})`],
      columns: isGrouped ? [{ type: 'numeric' }, { type: 'numeric' }, { type: 'numeric' }] : [{ type: 'numeric' }],
      colWidths: isGrouped ? [72, 72, 78] : [180],
      rowHeaders: true,
      rowHeights: getGridRowHeight(),
      width: '100%',
      height: 260,
      stretchH: 'all',
      minSpareRows: 0,
      licenseKey: 'non-commercial-and-evaluation',
      afterChange(changes, source) {
        if (source === 'loadData' || !changes) return;
        notifyDraftDirty();
        rgStaleGuard?.markStale();
      },
      afterCreateRow(index, amount, source) {
        if (source === 'loadData' || !_growthHot) return;
        const data = _growthHot.getData().map(r => r.slice());
        if (isGrouped) localState.growthGroupedRows = data;
        else localState.growthRows = data;
        notifyDraftDirty();
        rgStaleGuard?.markStale();
      },
      afterRemoveRow(index, amount, physicalRows, source) {
        if (source === 'loadData' || !_growthHot) return;
        const data = _growthHot.getData().map(r => r.slice());
        if (isGrouped) localState.growthGroupedRows = data;
        else localState.growthRows = data;
        notifyDraftDirty();
        rgStaleGuard?.markStale();
      },
    });
  };
  initGrid(isGrouped ? localState.growthGroupedRows : localState.growthRows);

  const resetGrowth = () => {
    if (isGrouped) {
      localState.growthTargetMTBF = 2000;
      localState.growthGroupedRows = GROWTH_GROUPED_PRESET.map(r => r.slice());
    } else {
      const pr = GROWTH_PRESETS[localState.growthPreset] || GROWTH_PRESETS.dvt_growth;
      localState.growthTermType = pr.terminationType;
      localState.growthTotalTime = pr.totalTime;
      localState.growthTargetMTBF = pr.targetMTBF;
      localState.growthRows = pr.rows.map(r => r.slice());
    }
    renderGrowthTab(body, shellContainer, ctx);
  };

  const run = () => {
    const errEl = body.querySelector('#rg-err');
    const resEl = body.querySelector('#rg-result');
    clearInlineError(errEl);
    try {
      const goalRaw = body.querySelector('#rg-goal').value.trim();
      localState.growthTargetMTBF = goalRaw;
      const rgConfEl = body.querySelector('#rg-conf');
      const confVal = parseFloat(rgConfEl.value);
      localState.growthConf = Number.isFinite(confVal) ? Math.min(99.9, Math.max(50, confVal)) : 90;
      if (!Number.isFinite(confVal) || confVal !== localState.growthConf) {
        rgConfEl.value = String(localState.growthConf);
        showToast(!Number.isFinite(confVal)
          ? `신뢰수준 입력이 비어 있어 기본값(${localState.growthConf}%)으로 복구되었습니다.`
          : `신뢰수준은 50% ~ 99.9% 범위로 보정되었습니다 (${localState.growthConf}%).`);
      }

      let res;
      if (isGrouped) {
        const raw = _growthHot ? _growthHot.getData() : localState.growthGroupedRows;
        localState.growthGroupedRows = raw.map(r => r.slice());
        const ivs = [];
        for (const r of raw) {
          if (!r || r[0] === '' || r[0] === null || r[1] === '' || r[1] === null || r[2] === '' || r[2] === null) continue;
          const s = parseNumericCell(r[0]);
          const e = parseNumericCell(r[1]);
          const f = parseNumericCell(r[2]);
          if (Number.isFinite(s) && Number.isFinite(e) && Number.isFinite(f)) {
            ivs.push({ start: s, end: e, failures: f });
          }
        }
        res = analyzeGroupedReliabilityGrowth(ivs, {
          targetMTBF: goalRaw === '' ? null : Number(goalRaw),
          confidence: localState.growthConf / 100,
        });
      } else {
        localState.growthTermType = body.querySelector('#rg-term').value;
        const ttRaw = body.querySelector('#rg-total-t').value;
        const ttNum = parseFloat(ttRaw);
        if (localState.growthTermType === 'time_terminated' && (!Number.isFinite(ttNum) || ttNum <= 0)) {
          throw new Error('총 시험 시간(T)은 0보다 커야 합니다.');
        }
        if (Number.isFinite(ttNum) && ttNum > 0) {
          localState.growthTotalTime = ttNum;
          if (localState.growthTermType === 'time_terminated') localState.growthTimeCensoredT = ttNum;
        }
        const raw = _growthHot ? _growthHot.getData() : localState.growthRows;
        localState.growthRows = raw.map(r => r.slice());
        const fTimes = [];
        for (const r of raw) {
          if (!r || r[0] === '' || r[0] === null || r[0] === undefined) continue;
          const v = parseNumericCell(r[0]);
          if (Number.isFinite(v)) fTimes.push(v);
        }
        res = analyzeReliabilityGrowth(fTimes, {
          terminationType: localState.growthTermType,
          totalTime: localState.growthTermType === 'time_terminated' ? localState.growthTotalTime : null,
          targetMTBF: goalRaw === '' ? null : Number(goalRaw),
          confidence: localState.growthConf / 100,
        });
        if (localState.growthTermType === 'failure_terminated') {
          localState.growthTotalTime = res.totalTime;
          const tIn = body.querySelector('#rg-total-t');
          if (tIn) tIn.value = String(res.totalTime);
        }
      }

      const insight = explainReliabilityGrowth(res, unit);
      const confPct = Math.round(res.confidence * 100);
      const activePane = localState.growthPane || 'duane';
      const growthBadge = res.growthStatus === 'deteriorating'
        ? `<span class="goal-badge goal-fail">악화 (β > 1)</span>`
        : res.growthStatus === 'stagnant'
        ? `<span class="goal-badge goal-warn">정체 (β ≈ 1)</span>`
        : res.statisticallySignificantGrowth
        ? `<span class="goal-badge goal-pass">유의한 신뢰성 성장 (β 상한 &lt; 1)</span>`
        : `<span class="goal-badge goal-warn">성장 추세 (표본 추가 권장)</span>`;

      const projSub = !res.projection
        ? `누적 MTBF ${fmtInt(res.cumMTBF)}${unitShort}`
        : res.projection.status === 'already_met'
        ? '목표 달성 완료'
        : res.projection.status === 'projected'
        ? `목표 T_goal ≈ ${fmtInt(res.projection.tGoal)}${unitShort}`
        : res.projection.status === 'unrealistic'
        ? '현실적 도달 불가 (100만 배 초과)'
        : 'β≥1 도달 불가';

      const formulaHtml = isGrouped
        ? formulaStep('NHPP 구간 기대 고장수 (IEC 61164 §6.3)', `E_j = \\lambda \\left(t_j^{\\beta} - t_{j-1}^{\\beta}\\right), \\quad \\hat{\\lambda} = \\frac{N}{T^{\\hat{\\beta}}}`) +
          formulaStep('구간 집계 프로파일 스코어 방정식 (MLE)', `\\sum_{j=1}^{K} n_j \\left[\\frac{t_j^{\\beta}\\ln t_j - t_{j-1}^{\\beta}\\ln t_{j-1}}{t_j^{\\beta} - t_{j-1}^{\\beta}} - \\ln T\\right] = 0`) +
          formulaStep('Pearson χ² 적합도 검정', `\\chi^2 = \\sum_{j=1}^{K} \\frac{(n_j - E_j)^2}{E_j} = ${res.gof.stat.toFixed(3)}, \\quad df = ${res.gof.df}, \\quad p = ${res.gof.pValue.toFixed(4)}`)
        : formulaStep('NHPP 누적 고장수 & 순간 MTBF (IEC 61164 / Crow-AMSAA)', `N(t) = \\lambda t^{\\beta}, \\quad M_I(t) = \\frac{1}{\\lambda \\beta t^{\\beta-1}} = \\frac{t}{N(t)\\beta}`) +
          formulaStep('MLE & 불편추정량', `\\hat{\\beta} = \\frac{N}{\\sum_{i=1}^{M} \\ln(T/t_i)}, \\quad \\bar{\\beta} = ${res.terminationType === 'time_terminated' ? '\\frac{N-1}{N}' : '\\frac{N-2}{N}'}\\hat{\\beta}, \\quad \\hat{\\lambda} = \\frac{N}{T^{\\hat{\\beta}}}`) +
          formulaStep('Cramér–von Mises (C_M²) 적합도 검정', `C_M^2 = \\frac{1}{12M} + \\sum_{i=1}^{M}\\left[\\left(\\frac{t_i}{T}\\right)^{\\bar{\\beta}} - \\frac{2i-1}{2M}\\right]^2 = ${res.cvm.stat.toFixed(4)}`);

      const historyTableHtml = isGrouped
        ? `<table class="compact-ci-table" data-export-table="crow-amsaa-grouped.csv">
            <thead><tr><th class="nowrap-cell">구간 (${escHtml(unitShort)})</th><th class="nowrap-cell">관측 고장 (n_j)</th><th class="nowrap-cell">기대 고장 (E_j)</th><th class="nowrap-cell">χ² 기여</th></tr></thead>
            <tbody>
              ${res.intervals.map(iv => `<tr>
                <td class="nowrap-cell">${fmtNum(iv.start, 0)} ~ ${fmtNum(iv.end, 0)}</td>
                <td class="nowrap-cell">${iv.failures}</td>
                <td class="nowrap-cell">${iv.expected.toFixed(2)}</td>
                <td class="nowrap-cell">${iv.chi2Contrib.toFixed(3)}</td>
              </tr>`).join('')}
            </tbody>
          </table>`
        : `<table class="compact-ci-table" data-export-table="crow-amsaa-history.csv">
            <thead><tr><th class="nowrap-cell">순번 (i)</th><th class="nowrap-cell">누적 고장 시점 t_i (${escHtml(unitShort)})</th><th class="nowrap-cell">누적 MTBF (t_i / i)</th><th class="nowrap-cell">예측 순간 MTBF</th></tr></thead>
            <tbody>
              ${res.duanePoints.map(pt => {
                const inst = 1 / (res.lambdaMLE * res.betaMLE * Math.pow(pt.t, res.betaMLE - 1));
                return `<tr>
                  <td class="nowrap-cell">${pt.n}</td>
                  <td class="nowrap-cell">${fmtNum(pt.t, 1)}</td>
                  <td class="nowrap-cell">${fmtNum(pt.cumMTBF, 1)}</td>
                  <td class="nowrap-cell">${fmtNum(inst, 1)}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>`;

      resEl.innerHTML = `
        <div class="glass-card">
          <div style="display:flex;justify-content:flex-end;margin-bottom:0.55rem">${renderConfidenceBar('rg-res', localState.growthConf)}</div>
          ${renderMetricStrip([
            {
              label: isGrouped ? `형상모수 β (${confPct}% Wald CI)` : `형상모수 β (${confPct}% χ² CI)`,
              value: res.betaMLE.toFixed(3),
              sub: `CI ${fmtCI(res.betaCI[0], res.betaCI[1], 3)}`,
              tone: res.growthStatus === 'growing' ? 'success' : (res.growthStatus === 'deteriorating' ? 'danger' : 'warning'),
            },
            {
              label: `달성 순간 MTBF (${confPct}% CI)`,
              value: `${fmtInt(res.achievedMTBF)} ${unitShort}`,
              sub: fmtCI(res.achievedMTBFCI[0], res.achievedMTBFCI[1], 0),
              tone: 'accent',
            },
            {
              label: '성장률 α (1 - β)',
              value: res.growthRate.toFixed(3),
              sub: projSub,
            },
            isGrouped
              ? {
                  label: `적합도 χ² (df=${res.gof.df})`,
                  value: res.gof.stat.toFixed(3),
                  sub: `임계 ${res.gof.crit05.toFixed(3)} · ${res.gof.passed ? '통과' : '기각'}`,
                  tone: res.gof.passed ? 'success' : 'warning',
                }
              : {
                  label: '적합도 C_M² (α=5%)',
                  value: res.cvm.stat.toFixed(4),
                  sub: `임계 ${res.cvm.crit05.toFixed(4)} · ${res.cvm.passed ? '통과' : '기각'}`,
                  tone: res.cvm.passed ? 'success' : 'warning',
                },
          ])}
          <div style="margin:-0.3rem 0 0.65rem">${growthBadge}</div>
          ${renderInsightCard(insight, 'system-growth')}
          <div style="margin-top:0.65rem;display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center">
            <button type="button" id="rg-to-ltfr" class="btn btn-secondary btn-xs"${res.betaMLE >= 1.0 ? ' style="border-color:var(--danger);color:var(--danger)" title="β ≥ 1 악화/정체 추세에서는 지수분포(β=1) 전제가 성립하지 않습니다."' : ''}>${res.betaMLE >= 1.0 ? '⚠ β ≥ 1 악화 추세 — LTFR 연계 주의 →' : '달성 MTBF로 LTFR 시료수 검증 →'}</button>
          </div>

          <div class="seg-tabs">
            <button type="button" class="seg-btn${activePane === 'duane' ? ' active' : ''}" data-pane="duane">Duane 로그-로그 플롯</button>
            <button type="button" class="seg-btn${activePane === 'cum' ? ' active' : ''}" data-pane="cum">누적 고장수 N(t)</button>
            <button type="button" class="seg-btn${activePane === 'table' ? ' active' : ''}" data-pane="table">${isGrouped ? '구간 집계 표' : '고장 이력 표'}</button>
            <button type="button" class="seg-btn${activePane === 'formula' ? ' active' : ''}" data-pane="formula">수식</button>
          </div>

          <div class="seg-pane${activePane === 'duane' ? ' active' : ''}" data-pane="duane">
            <h4 class="chart-title">Duane 로그-로그 플롯 (누적 · 순간 MTBF & 목표 도달 예상)</h4>
            <div class="chart-container" style="height:280px"><canvas id="rg-duane-chart"></canvas></div>
          </div>

          <div class="seg-pane${activePane === 'cum' ? ' active' : ''}" data-pane="cum">
            <h4 class="chart-title">누적 고장수 N(t) 계단선 vs Crow-AMSAA 적합 곡선</h4>
            <div class="chart-container" style="height:260px"><canvas id="rg-cum-chart"></canvas></div>
          </div>

          <div class="seg-pane${activePane === 'table' ? ' active' : ''}" data-pane="table">
            <div class="table-wrapper">${historyTableHtml}</div>
          </div>

          <div class="seg-pane${activePane === 'formula' ? ' active' : ''}" data-pane="formula">
            <div class="formula-section">${formulaHtml}</div>
          </div>

          ${renderAuditMeta([
            isGrouped
              ? `구간 수: ${res.nIntervals}개 · 총 고장: ${res.nFailures}건 · 종료 T=${fmtInt(res.totalTime)}${unitShort}`
              : `고장 건수: ${res.nFailures}건 · 종료 시점 T=${fmtInt(res.totalTime)}${unitShort} (${res.terminationType === 'time_terminated' ? '시간 중단' : '고장 중단'})`,
            isGrouped
              ? `Grouped MLE · Pearson χ² p=${res.gof.pValue < 0.0001 ? '<0.0001' : res.gof.pValue.toFixed(4)}`
              : `불편 β̄=${res.betaUnbiased.toFixed(3)} · Laplace p=${res.laplace.pValue < 0.0001 ? '<0.0001' : res.laplace.pValue.toFixed(4)}`,
            `Test-Find-Test 추적 모델 · IEC 61164 / MIL-HDBK-189C`,
          ])}
        </div>
      `;

      bindConfidenceBar(resEl, 'rg-res', (num) => {
        localState.growthConf = num;
        const cIn = body.querySelector('#rg-conf');
        if (cIn) cIn.value = String(num);
        run();
      });
      bindCommonInteractions(resEl);
      initSegmentTabs(resEl, (paneId) => {
        localState.growthPane = paneId;
        if (paneId === 'duane' || paneId === 'cum') Charts.resizeAll();
        if (paneId === 'formula') renderKaTeX(resEl);
      });
      if (activePane === 'formula') renderKaTeX(resEl);

      Charts.drawDuanePlot('rg-duane-chart', res, unit);
      Charts.drawGrowthCumulative('rg-cum-chart', res, unit);

      resEl.querySelector('#rg-to-ltfr')?.addEventListener('click', () => {
        const go = () => ctx.navigateTo('planning', 'ltfr', {
          fromGrowth: { mtbf: res.achievedMTBF, beta: res.betaMLE, deteriorating: res.betaMLE >= 1.0 },
        });
        if (res.betaMLE >= 1.0) {
          const existing = document.getElementById('rea-rg-ltfr-warn');
          if (existing) existing.remove();
          const modal = document.createElement('div');
          modal.id = 'rea-rg-ltfr-warn';
          modal.className = 'modal-backdrop';
          modal.innerHTML = `<div class="modal-dialog" style="max-width:440px">
            <div class="modal-head">
              <h3>⚠ 악화/정체 추세 연계 주의</h3>
              <button type="button" class="btn btn-secondary btn-xs js-close" aria-label="닫기">×</button>
            </div>
            <p class="muted-text" style="margin:0.65rem 0;font-size:0.84rem;line-height:1.55">
              현재 형상모수 <strong>β = ${res.betaMLE.toFixed(2)} (≥ 1.0)</strong>은 고장률이 정체 또는 악화되는 상태입니다.<br>
              LTFR 시료수 계산은 일정 고장률(지수분포 β = 1)을 전제하므로, 공식 보증 판정이 아닌 <strong>참고용</strong>으로만 사용하세요.
            </p>
            <div class="modal-actions">
              <button type="button" class="btn btn-secondary js-close">취소</button>
              <button type="button" class="btn btn-primary js-proceed">참고용으로 이동</button>
            </div>
          </div>`;
          document.body.appendChild(modal);
          const onKeyDown = (ev) => {
            if (ev.key === 'Escape') close();
          };
          const close = () => {
            document.removeEventListener('keydown', onKeyDown);
            modal.remove();
          };
          document.addEventListener('keydown', onKeyDown);
          modal.querySelectorAll('.js-close').forEach(b => b.addEventListener('click', close));
          modal.addEventListener('click', (ev) => { if (ev.target === modal) close(); });
          modal.querySelector('.js-proceed').addEventListener('click', () => { close(); go(); });
          return;
        }
        go();
      });
      rgStaleGuard?.clearStale();
    } catch (e) {
      Charts.destroyAll();
      rgStaleGuard?.clearStale();
      if (resEl) {
        resEl.innerHTML = `
          <div class="ana-empty-guide">
            <div class="ana-empty-badge" style="color:var(--danger);border-color:rgba(239,68,68,0.35);background:var(--danger-bg)">입력 오류</div>
            <h3 class="section-title" style="margin:0.5rem 0 0.35rem">신뢰성 성장 분석을 완료할 수 없습니다</h3>
            <p class="muted-text" style="margin:0 0 0.85rem;font-size:0.86rem">${escHtml(e.message)}</p>
            <button type="button" id="rg-err-reset" class="btn btn-secondary btn-sm">프리셋 기본값 복원</button>
          </div>`;
        resEl.querySelector('#rg-err-reset')?.addEventListener('click', resetGrowth);
      }
      renderInlineError(errEl, e.message, { resetLabel: '프리셋 기본값 복원', onReset: resetGrowth });
    }
  };

  body.querySelector('#rg-mode').addEventListener('change', (e) => {
    flushGrowthGrid();
    localState.growthMode = e.target.value === 'grouped' ? 'grouped' : 'exact';
    renderGrowthTab(body, shellContainer, ctx);
  });
  body.querySelector('#rg-preset')?.addEventListener('change', (e) => {
    localState.growthPreset = e.target.value;
    resetGrowth();
  });
  body.querySelector('#rg-term')?.addEventListener('change', (e) => {
    const prevTerm = localState.growthTermType;
    const tIn = body.querySelector('#rg-total-t');
    if (prevTerm === 'time_terminated' && tIn) {
      const prevT = parseFloat(tIn.value);
      if (Number.isFinite(prevT) && prevT > 0) localState.growthTimeCensoredT = prevT;
    }
    localState.growthTermType = e.target.value;
    if (tIn) {
      tIn.disabled = localState.growthTermType === 'failure_terminated';
      if (localState.growthTermType === 'time_terminated') {
        const raw = _growthHot ? _growthHot.getData() : localState.growthRows;
        const maxT = Math.max(0, ...raw.map(r => parseNumericCell(r?.[0])).filter(v => Number.isFinite(v) && v > 0));
        const restoredT = Number.isFinite(localState.growthTimeCensoredT) && localState.growthTimeCensoredT >= maxT
          ? localState.growthTimeCensoredT
          : maxT;
        if (restoredT > 0) {
          tIn.value = String(restoredT);
          localState.growthTotalTime = restoredT;
        }
      }
    }
    run();
  });
  body.querySelector('#rg-add-row').addEventListener('click', () => {
    if (!_growthHot) return;
    const lastIdx = Math.max(0, _growthHot.countRows() - 1);
    if (isGrouped) {
      const cur = _growthHot.getData();
      const lastEnd = cur.length > 0 ? parseNumericCell(cur[cur.length - 1][1]) : 0;
      const start = Number.isFinite(lastEnd) ? lastEnd : 0;
      _growthHot.alter('insert_row_below', lastIdx, 1);
      const newRow = _growthHot.countRows() - 1;
      _growthHot.setDataAtCell([[newRow, 0, start], [newRow, 1, start + 500], [newRow, 2, 0]], 'loadData');
      localState.growthGroupedRows = _growthHot.getData().map(r => r.slice());
    } else {
      _growthHot.alter('insert_row_below', lastIdx, 1);
      localState.growthRows = _growthHot.getData().map(r => r.slice());
    }
    notifyDraftDirty();
  });
  body.querySelector('#rg-del-row').addEventListener('click', () => {
    if (!_growthHot || _growthHot.countRows() <= 1) return;
    _growthHot.alter('remove_row', _growthHot.countRows() - 1, 1);
    const sliced = _growthHot.getData().map(r => r.slice());
    if (isGrouped) localState.growthGroupedRows = sliced;
    else localState.growthRows = sliced;
    notifyDraftDirty();
    run();
  });
  body.querySelector('#rg-csv-tpl').addEventListener('click', () => {
    if (isGrouped) {
      downloadCSV('rea-crow-amsaa-grouped-template.csv', [`시작(${unitShort})`, `종료(${unitShort})`, '고장건수'], GROWTH_GROUPED_PRESET);
      showToast('구간 집계 Crow-AMSAA CSV 샘플 양식을 다운로드했습니다.');
    } else {
      downloadCSV('rea-crow-amsaa-template.csv', [`누적고장시점(${unitShort})`], GROWTH_PRESETS.dvt_growth.rows);
      showToast('Crow-AMSAA CSV 샘플 양식을 다운로드했습니다.');
    }
  });
  body.querySelector('#rg-paste').addEventListener('click', () => {
    openPasteModal({
      title: isGrouped ? '구간 집계 데이터 붙여넣기 (시작, 종료, 고장수)' : '누적 고장 시점 붙여넣기',
      placeholder: isGrouped ? '0\t500\t4\n500\t1000\t3\n1000\t1500\t2' : '120\n290\n510\n820 (또는 순번\\t시간 2열)',
      onApply: (text) => {
        const parsed = parseTabularText(text);
        if (parsed.rows.length > 0 && _growthHot) {
          if (isGrouped) {
            const copy = parsed.rows.map(r => [r[0] ?? '', r[1] ?? '', r[2] ?? '']);
            localState.growthGroupedRows = copy;
            initGrid(copy);
            showToast(`구간 집계 ${copy.length}개 행을 불러와 분석했습니다.`);
            run();
          } else {
            let useCol = 0;
            const twoColRows = parsed.rows.filter(r => r.length >= 2 && Number.isFinite(parseNumericCell(r[1])) && parseNumericCell(r[1]) > 0);
            if (twoColRows.length >= Math.max(2, parsed.rows.length * 0.8)) {
              const col0Seq = twoColRows.every((r, idx) => {
                const v0 = parseNumericCell(r[0]);
                return !Number.isFinite(v0) || (Number.isInteger(v0) && Math.abs(v0 - (idx + 1)) <= 1);
              });
              if (col0Seq) useCol = 1;
            }
            const copy = parsed.rows.map(r => [r[useCol] ?? r[0]]);
            localState.growthRows = copy;
            initGrid(copy);
            showToast(useCol === 1
              ? `2열(누적 고장 시점)을 자동 인식해 ${copy.length}개 행을 불러왔습니다.`
              : `${copy.length}개 행을 불러와 분석했습니다.`);
            run();
          }
        }
      },
    });
  });
  body.querySelector('#rg-paste-top')?.addEventListener('click', () => body.querySelector('#rg-paste')?.click());
  body.querySelector('#rg-sample')?.addEventListener('click', () => {
    resetGrowth();
    showToast('기본 예제를 불러왔습니다.');
  });
  body.querySelector('#rg-clear-sheet')?.addEventListener('click', () => {
    Charts.destroyAll();
    rgStaleGuard?.clearStale();
    if (isGrouped) {
      localState.growthGroupedRows = Array.from({ length: 4 }, () => ['', '', '']);
      initGrid(localState.growthGroupedRows);
    } else {
      localState.growthRows = Array.from({ length: 5 }, () => ['']);
      initGrid(localState.growthRows);
    }
    notifyDraftDirty();
    clearInlineError(body.querySelector('#rg-err'));
    const resEl = body.querySelector('#rg-result');
    if (resEl) {
      resEl.innerHTML = `<div class="ana-empty-guide"><h3 class="section-title" style="margin:0 0 0.35rem">데이터가 비워졌습니다</h3><p class="muted-text" style="margin:0;font-size:0.86rem">엑셀 데이터를 붙여넣거나 좌측 시트에 직접 입력한 뒤 분석을 실행하세요.</p></div>`;
    }
    showToast('Crow-AMSAA 시트를 비웠습니다.');
  });
  body.querySelector('#rg-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || typeof window.XLSX === 'undefined' || !_growthHot) { e.target.value = ''; return; }
    const wb = window.XLSX.read(await file.arrayBuffer());
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    if (isGrouped) {
      const dataOnly = rows.filter(r => r.length >= 3 && Number.isFinite(parseNumericCell(r[0]))).map(r => [r[0], r[1], r[2]]);
      if (dataOnly.length > 0) {
        localState.growthGroupedRows = dataOnly;
        initGrid(dataOnly);
        showToast(`${file.name}에서 구간 ${dataOnly.length}개 행을 불러와 분석했습니다.`);
        run();
      }
    } else {
      const numRows = rows.filter(r => r.length >= 1 && (Number.isFinite(parseNumericCell(r[0])) || (r.length >= 2 && Number.isFinite(parseNumericCell(r[1])))));
      if (numRows.length > 0) {
        let useCol = 0;
        const twoColRows = numRows.filter(r => r.length >= 2 && Number.isFinite(parseNumericCell(r[1])) && parseNumericCell(r[1]) > 0);
        if (twoColRows.length >= Math.max(2, numRows.length * 0.8)) {
          const col0Seq = twoColRows.every((r, idx) => {
            const v0 = parseNumericCell(r[0]);
            return !Number.isFinite(v0) || (Number.isInteger(v0) && Math.abs(v0 - (idx + 1)) <= 1);
          });
          if (col0Seq) useCol = 1;
        }
        const dataOnly = numRows.map(r => [r[useCol] ?? r[0]]).filter(r => Number.isFinite(parseNumericCell(r[0])));
        if (dataOnly.length > 0) {
          localState.growthRows = dataOnly;
          initGrid(dataOnly);
          showToast(useCol === 1
            ? `${file.name}에서 2열(누적 고장 시점)을 자동 인식해 ${dataOnly.length}개 행을 불러왔습니다.`
            : `${file.name}에서 ${dataOnly.length}개 행을 불러와 분석했습니다.`);
          run();
        }
      }
    }
    e.target.value = '';
  });
  ['#rg-total-t', '#rg-goal', '#rg-conf'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('change', run);
    body.querySelector(sel)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); run(); }
    });
  });
  body.querySelector('#rg-run').addEventListener('click', () => { run(); rgStaleGuard?.clearStale(); scrollToResultOnMobile(body.querySelector('#rg-result')); });
  rgStaleGuard = bindStaleResultGuard(body, '#rg-run', '#rg-result', { onRun: () => { run(); rgStaleGuard?.clearStale(); } });
  bindCommonInteractions(body);
  run();
  rgStaleGuard?.clearStale();
}

function renderRbdSvg(res) {
  const stages = res.stages;
  const startX = 56;
  const endPad = 56;
  const gap = 28;
  const unitH = 34;
  const unitGap = 10;

  const getVisualCount = (st) => {
    if (st.config === 'series' || st.n <= 1) return 1;
    return st.n <= 4 ? st.n : 4; // #1, #2, ellipsis, #n
  };

  let maxRows = 1;
  for (const st of stages) {
    maxRows = Math.max(maxRows, getVisualCount(st));
  }
  const maxStackH = maxRows * unitH + (maxRows - 1) * unitGap;
  const topPad = 48;
  const botPad = 38;
  const svgH = Math.max(176, topPad + maxStackH + botPad);
  const midY = svgH / 2;

  let curX = startX;
  let prevEndX = 28;
  const parts = [];

  stages.forEach((st) => {
    const isParallel = st.config !== 'series' && st.n >= 2;
    const stroke = st.isBottleneck ? 'var(--danger)' : (st.needsImprovement ? 'var(--warning)' : 'var(--border-color-hover)');
    const fill = st.isBottleneck ? 'var(--danger-bg)' : 'var(--bg-secondary)';
    const valColor = st.isBottleneck ? 'var(--danger)' : 'var(--accent-color)';
    const shortName = st.name.length > 15 ? `${st.name.slice(0, 14)}…` : st.name;

    if (!isParallel) {
      const w = 114;
      const h = 64;
      const x = curX;
      const cx = x + w / 2;
      const singleName = st.name.length > 9 ? `${st.name.slice(0, 8)}…` : st.name;
      parts.push(`<line x1="${prevEndX}" y1="${midY}" x2="${x}" y2="${midY}" stroke="var(--text-muted)" stroke-width="2"/>`);
      if (st.isBottleneck) {
        parts.push(`<rect x="${cx - 22}" y="${midY - h / 2 - 21}" width="44" height="16" rx="8" fill="var(--danger)"/><text x="${cx}" y="${midY - h / 2 - 9.5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#fff">병목</text>`);
      }
      parts.push(`
        <g><title>${escHtml(st.name)}</title>
        <rect x="${x}" y="${midY - h / 2}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${st.isBottleneck ? 2.2 : 1.5}"/>
        <text x="${cx}" y="${midY - 11}" text-anchor="middle" font-size="11.2" font-weight="700" fill="var(--text-primary)">${escHtml(singleName)}</text>
        <text x="${cx}" y="${midY + 4}" text-anchor="middle" font-size="9.8" fill="var(--text-muted)">단일</text>
        <text x="${cx}" y="${midY + 21}" text-anchor="middle" font-size="11.2" font-weight="700" fill="${valColor}">${(st.rStageMission * 100).toFixed(2)}%</text>
        </g>
      `);
      prevEndX = x + w;
      curX = prevEndX + gap;
    } else {
      const cfgTag = st.config === 'parallel' ? `병렬 1-of-${st.n}` : `${st.k}-of-${st.n} 중복`;
      const ccfTag = st.ccfBeta > 0 ? ` · CCF ${Number((st.ccfBeta * 100).toFixed(1))}%` : '';
      const bottomText = `${cfgTag}${ccfTag} · R ${(st.rStageMission * 100).toFixed(2)}%`;
      const frameW = Math.max(184, Math.min(260, Math.ceil(bottomText.length * 6.4 + 24)));
      const boxW = Math.min(180, frameW - 38);
      const railL = curX + 10;
      const railR = curX + frameW - 10;
      const boxX = curX + (frameW - boxW) / 2;
      const cx = curX + frameW / 2;

      const items = st.n <= 4
        ? Array.from({ length: st.n }, (_, i) => ({ type: 'unit', num: i + 1 }))
        : [{ type: 'unit', num: 1 }, { type: 'unit', num: 2 }, { type: 'ellipsis' }, { type: 'unit', num: st.n }];

      const stackH = items.length * unitH + (items.length - 1) * unitGap;
      const stackTop = midY - stackH / 2;
      const frameTop = stackTop - 22;
      const frameH = stackH + 44;

      const unitLbl = st.name.length > 14 ? `${st.name.slice(0, 13)}…` : st.name;

      // 이전 스테이지 -> 좌측 분기 레일
      parts.push(`<line x1="${prevEndX}" y1="${midY}" x2="${railL}" y2="${midY}" stroke="var(--text-muted)" stroke-width="2"/>`);

      // 점선 병렬 그룹 프레임
      parts.push(`<rect x="${curX}" y="${frameTop}" width="${frameW}" height="${frameH}" rx="10" fill="none" stroke="${stroke}" stroke-width="${st.isBottleneck ? 1.8 : 1.2}" stroke-dasharray="4 3" opacity="0.88"/>`);

      // 병목 배지 / 스테이지 헤더
      if (st.isBottleneck) {
        parts.push(`<rect x="${cx - 22}" y="${frameTop - 19}" width="44" height="16" rx="8" fill="var(--danger)"/><text x="${cx}" y="${frameTop - 7.5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#fff">병목</text>`);
      }
      parts.push(`<text x="${cx}" y="${frameTop + 14}" text-anchor="middle" font-size="10.2" font-weight="700" fill="var(--text-primary)">${escHtml(shortName)}</text>`);

      // 수직 레일 (첫 행 중앙 ~ 마지막 행 중앙)
      const firstCY = stackTop + unitH / 2;
      const lastCY = stackTop + (items.length - 1) * (unitH + unitGap) + unitH / 2;
      parts.push(`<line x1="${railL}" y1="${firstCY}" x2="${railL}" y2="${lastCY}" stroke="var(--text-muted)" stroke-width="2"/>`);
      parts.push(`<line x1="${railR}" y1="${firstCY}" x2="${railR}" y2="${lastCY}" stroke="var(--text-muted)" stroke-width="2"/>`);

      // 병렬 분기 노드들
      items.forEach((it, idx) => {
        const yTop = stackTop + idx * (unitH + unitGap);
        const yMid = yTop + unitH / 2;
        if (it.type === 'ellipsis') {
          parts.push(`
            <line x1="${railL}" y1="${yMid}" x2="${railR}" y2="${yMid}" stroke="var(--border-color-hover)" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.6"/>
            <rect x="${boxX + 18}" y="${yMid - 10}" width="${boxW - 36}" height="20" rx="6" fill="var(--bg-tertiary)"/>
            <text x="${cx}" y="${yMid + 4}" text-anchor="middle" font-size="10" fill="var(--text-muted)">⋮ 총 ${st.n}대</text>
          `);
        } else {
          parts.push(`
            <line x1="${railL}" y1="${yMid}" x2="${boxX}" y2="${yMid}" stroke="var(--text-muted)" stroke-width="1.6"/>
            <line x1="${boxX + boxW}" y1="${yMid}" x2="${railR}" y2="${yMid}" stroke="var(--text-muted)" stroke-width="1.6"/>
            <rect x="${boxX}" y="${yTop}" width="${boxW}" height="${unitH}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="1.3"/>
            <text x="${cx}" y="${yTop + 13.5}" text-anchor="middle" font-size="9.4" font-weight="600" fill="var(--text-primary)">${escHtml(unitLbl)} #${it.num}</text>
            <text x="${cx}" y="${yTop + 26.5}" text-anchor="middle" font-size="9.4" fill="var(--text-muted)">r = ${(st.rUnitMission * 100).toFixed(1)}%</text>
          `);
        }
      });

      // 하단 합산 신뢰도 및 구조 표기
      parts.push(`<text x="${cx}" y="${frameTop + frameH - 7}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${valColor}">${escHtml(bottomText)}</text>`);

      prevEndX = railR;
      curX = curX + frameW + gap;
    }
  });

  const svgW = Math.max(440, curX - gap + endPad);
  const outX = svgW - 20;
  return `<div class="rbd-svg-wrap" aria-label="시스템 신뢰성 블록도">
    <svg viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" xmlns="http://www.w3.org/2000/svg">
      <circle cx="20" cy="${midY}" r="8" fill="var(--accent-color)"/>
      <text x="20" y="${midY + 22}" text-anchor="middle" font-size="9.5" fill="var(--text-muted)">IN</text>
      ${parts.join('')}
      <line x1="${prevEndX}" y1="${midY}" x2="${outX - 8}" y2="${midY}" stroke="var(--text-muted)" stroke-width="2"/>
      <circle cx="${outX}" cy="${midY}" r="8" fill="${res.meetsTarget ? 'var(--success)' : 'var(--danger)'}"/>
      <text x="${outX}" y="${midY + 22}" text-anchor="middle" font-size="9.5" fill="var(--text-muted)">OUT</text>
    </svg>
  </div>`;
}

function renderRbdTab(body, shellContainer, ctx) {
  const unit = ctx.state.unit;
  const unitShort = unit === '시간' ? 'h' : unit;

  const renderBlockEditor = (st, idx, bnIdx) => {
    const dist = st.distribution || 'weibull';
    const isDup = st.config !== 'series';
    const paramInputs = dist === 'exponential'
      ? `<label>MTTF (${escHtml(unitShort)})<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="mttf" value="${Number.isNaN(st.mttf) ? '' : (st.mttf ?? 100000)}" min="0.01" step="any"></label>`
      : dist === 'lognormal'
      ? `<label>μ (ln수명)<input type="number" data-allow-negative="1" class="js-rbd-f" data-idx="${idx}" data-field="mu" value="${Number.isNaN(st.mu) ? '' : (st.mu ?? 10.5)}" step="any"></label>
         <label>σ<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="sigma" value="${Number.isNaN(st.sigma) ? '' : (st.sigma ?? 0.5)}" min="0.01" step="any"></label>`
      : `<label>η (${escHtml(unitShort)})<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="eta" value="${Number.isNaN(st.eta) ? '' : (st.eta ?? 50000)}" min="0.01" step="any"></label>
         <label>β<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="beta" value="${Number.isNaN(st.beta) ? '' : (st.beta ?? 2.0)}" min="0.05" step="any"></label>`;

    return `<div class="rbd-block-card${idx === bnIdx ? ' is-bottleneck' : ''}" data-bidx="${idx}">
      <div class="rbd-block-head">
        <input type="text" class="js-rbd-f" data-idx="${idx}" data-field="name" value="${escHtml(st.name)}" aria-label="블록 이름">
        <button type="button" class="btn btn-secondary btn-xs js-rbd-move" data-idx="${idx}" data-dir="-1" title="위로 이동"${idx === 0 ? ' disabled' : ''}>↑</button>
        <button type="button" class="btn btn-secondary btn-xs js-rbd-move" data-idx="${idx}" data-dir="1" title="아래로 이동"${idx === localState.stages.length - 1 ? ' disabled' : ''}>↓</button>
        <button type="button" class="btn btn-secondary btn-xs js-rbd-del" data-idx="${idx}"${localState.stages.length <= 1 ? ' disabled' : ''}>삭제</button>
      </div>
      <div class="rbd-block-grid">
        <label>분포
          <select class="js-rbd-f" data-idx="${idx}" data-field="distribution">
            <option value="weibull"${dist === 'weibull' ? ' selected' : ''}>Weibull 2P</option>
            <option value="exponential"${dist === 'exponential' ? ' selected' : ''}>Exponential 1P</option>
            <option value="lognormal"${dist === 'lognormal' ? ' selected' : ''}>Lognormal 2P</option>
          </select>
        </label>
        <label>구조
          <select class="js-rbd-f" data-idx="${idx}" data-field="config">
            <option value="series"${st.config === 'series' ? ' selected' : ''}>단일 (Series)</option>
            <option value="parallel"${st.config === 'parallel' ? ' selected' : ''}>병렬 (1-of-n)</option>
            <option value="k_of_n"${st.config === 'k_of_n' ? ' selected' : ''}>k-out-of-n</option>
          </select>
        </label>
        ${paramInputs}
        ${isDup ? `<label>총 수량 (n)<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="n" value="${Number.isNaN(st.n) ? '' : (st.n ?? 2)}" min="2" max="20" step="1"></label>` : ''}
        ${st.config === 'k_of_n' ? `<label>필요 수량 (k)<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="k" value="${Number.isNaN(st.k) ? '' : (st.k ?? 2)}" min="1" max="${st.n ?? 3}" step="1"></label>` : ''}
        ${isDup ? `<label><span>CCF β<sub>ccf</sub> (%)</span><input type="number" inputmode="decimal" class="js-rbd-f" data-idx="${idx}" data-field="ccfBetaPct" value="${Math.round((st.ccfBeta || 0) * 1000) / 10}" min="0" max="50" step="0.1" title="공통원인고장(IEC 61508-6 β-factor, 0~50% · Weibull 형상모수 β와 별개)"></label>` : ''}
        ${localState.allocationMethod === 'weighted' ? `<label>배분 가중치<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="weight" value="${Number.isNaN(st.weight) ? '' : (st.weight ?? 1)}" min="0.01" step="any"></label>` : ''}
      </div>
    </div>`;
  };

  body.innerHTML = `
    <div class="grid-cols-1-2">
      <div class="glass-card">
        <h3 class="section-title">시스템 RBD 조건 · 블록 구성</h3>
        <div class="form-group">
          <label for="rbd-preset">시스템 프리셋</label>
          <select id="rbd-preset">
            ${Object.entries(RBD_PRESETS).map(([k, v]) => `<option value="${k}"${localState.presetKey === k ? ' selected' : ''}>${escHtml(v.label)}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <div class="form-group">
            ${labelWithHelp(`임무 시간 t_M (${unitShort})`, '시스템 목표 신뢰도를 평가할 보증/임무 시간입니다.', 'rbd-tm')}
            <input type="number" id="rbd-tm" value="${localState.missionTime}" min="1" step="any">
          </div>
          <div class="form-group">
            ${labelWithHelp('목표 시스템 R* (%)', '임무 시간 t_M에서 달성하려는 목표 시스템 신뢰도(%)입니다.', 'rbd-tr')}
            <div class="input-with-unit"><input type="number" id="rbd-tr" value="${localState.targetSysR}" min="1" max="99.99" step="0.1"><span class="input-unit">%</span></div>
          </div>
        </div>
        <div class="form-group">
          ${labelWithHelp('목표 배분 방식', '누적위험도 비례(ARINC 일반화)는 β=1에서 고전 ARINC와 일치하며 Weibull/Lognormal에도 그대로 적용됩니다.', 'rbd-alloc')}
          <select id="rbd-alloc">
            <option value="arinc"${localState.allocationMethod === 'arinc' ? ' selected' : ''}>ARINC 일반화 (누적위험도 비례)</option>
            <option value="weighted"${localState.allocationMethod === 'weighted' ? ' selected' : ''}>사용자 가중치 비례</option>
            <option value="equal"${localState.allocationMethod === 'equal' ? ' selected' : ''}>균등 배분</option>
          </select>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;margin:0.65rem 0 0.45rem">
          <strong id="rbd-stage-count" style="font-size:0.84rem">직렬 스테이지 목록 (${localState.stages.length}개)</strong>
          <button type="button" id="rbd-add-block" class="btn btn-secondary btn-xs">+ 블록 추가</button>
        </div>
        <div id="rbd-blocks" class="rbd-block-list"></div>
        <button type="button" id="rbd-run" class="btn btn-primary" style="width:100%">시스템 RBD · 배분 계산</button>
        <div id="rbd-err" style="display:none;margin-top:0.65rem"></div>
      </div>

      <div id="rbd-result"></div>
    </div>
  `;

  const blocksWrap = body.querySelector('#rbd-blocks');
  const bindBlockInputs = () => {
    blocksWrap.querySelectorAll('.js-rbd-f').forEach(el => {
      el.addEventListener('change', () => {
        const i = parseInt(el.dataset.idx, 10);
        const f = el.dataset.field;
        if (!localState.stages[i]) return;
        if (f === 'name') {
          localState.stages[i].name = el.value;
          run();
          return;
        }
        if (f === 'distribution' || f === 'config') {
          localState.stages[i][f] = el.value;
          if (f === 'distribution') {
            if (el.value === 'exponential' && !(localState.stages[i].mttf > 0)) localState.stages[i].mttf = 100000;
            if (el.value === 'weibull' && !(localState.stages[i].eta > 0)) { localState.stages[i].eta = 50000; localState.stages[i].beta = 2.0; }
            if (el.value === 'lognormal' && !(localState.stages[i].sigma > 0)) { localState.stages[i].mu = 10.5; localState.stages[i].sigma = 0.5; }
          }
          if (f === 'config') {
            if (el.value === 'series') { localState.stages[i].n = 1; localState.stages[i].k = 1; }
            else if (el.value === 'parallel') { localState.stages[i].n = Math.max(2, localState.stages[i].n || 2); localState.stages[i].k = 1; }
            else { localState.stages[i].n = Math.max(3, localState.stages[i].n || 3); localState.stages[i].k = Math.min(localState.stages[i].n, Math.max(2, localState.stages[i].k || 2)); }
          }
          paintBlocks();
        } else if (f === 'n') {
          const nRaw = parseFloat(el.value);
          const nVal = Number.isFinite(nRaw) ? Math.max(2, Math.min(20, Math.round(nRaw))) : 2;
          if (!Number.isFinite(nRaw) || nRaw !== nVal) {
            showToast(`병렬/k-out-of-n 총 수량(n)은 2~20 정수로 보정되었습니다 (${nVal}).`);
          }
          localState.stages[i].n = nVal;
          el.value = String(nVal);
          if (localState.stages[i].config === 'k_of_n') {
            localState.stages[i].k = Math.min(nVal, Math.max(1, localState.stages[i].k || 1));
          }
          paintBlocks();
        } else if (f === 'ccfBetaPct') {
          const pct = parseFloat(el.value);
          const clamped = Number.isFinite(pct) ? Math.max(0, Math.min(0.50, pct / 100)) : 0;
          const roundedPct = Math.round(clamped * 1000) / 10;
          if (Number.isFinite(pct) && Math.abs(pct - roundedPct) > 1e-6) {
            showToast(`CCF β는 0~50% (소수 1자리)로 보정되었습니다 (${roundedPct}%).`);
          }
          localState.stages[i].ccfBeta = clamped;
          el.value = String(roundedPct);
        } else {
          const rawStr = String(el.value ?? '').trim();
          const fv = rawStr === '' ? NaN : parseFloat(rawStr);
          localState.stages[i][f] = fv;
        }
        run();
      });
      if (el.tagName === 'INPUT' && el.type === 'number') {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); el.dispatchEvent(new Event('change')); }
        });
        if (el.dataset.field === 'ccfBetaPct') {
          el.addEventListener('blur', () => {
            const pct = parseFloat(el.value);
            const clamped = Number.isFinite(pct) ? Math.max(0, Math.min(50, pct)) : 0;
            el.value = String(Math.round(clamped * 10) / 10);
          });
        }
      }
    });
    blocksWrap.querySelectorAll('.js-rbd-move').forEach(btn => {
      btn.addEventListener('click', () => {
        const i = parseInt(btn.dataset.idx, 10);
        const dir = parseInt(btn.dataset.dir, 10);
        const j = i + dir;
        if (j < 0 || j >= localState.stages.length) return;
        const tmp = localState.stages[i];
        localState.stages[i] = localState.stages[j];
        localState.stages[j] = tmp;
        paintBlocks();
        run();
      });
    });
    blocksWrap.querySelectorAll('.js-rbd-del').forEach(btn => {
      btn.addEventListener('click', () => {
        if (localState.stages.length <= 1) return;
        localState.stages.splice(parseInt(btn.dataset.idx, 10), 1);
        notifyDraftDirty();
        paintBlocks();
        run();
      });
    });
  };

  let lastBottleneckIdx = -1;
  const paintBlocks = () => {
    const cntEl = body.querySelector('#rbd-stage-count');
    if (cntEl) cntEl.textContent = `직렬 스테이지 목록 (${localState.stages.length}개)`;
    blocksWrap.innerHTML = localState.stages.map((st, idx) => renderBlockEditor(st, idx, lastBottleneckIdx)).join('');
    bindBlockInputs();
    bindCommonInteractions(blocksWrap);
  };

  const resetPreset = () => {
    const pr = RBD_PRESETS[localState.presetKey] || RBD_PRESETS.ev_inverter;
    localState.missionTime = pr.missionTime;
    localState.targetSysR = pr.targetSysR;
    localState.allocationMethod = pr.allocationMethod;
    localState.stages = pr.stages.map(s => ({ ...s }));
    renderRbdTab(body, shellContainer, ctx);
  };

  const run = () => {
    const errEl = body.querySelector('#rbd-err');
    const resEl = body.querySelector('#rbd-result');
    clearInlineError(errEl);
    try {
      const numFieldLabels = { eta: 'η', beta: 'β', mttf: 'MTTF', mu: 'μ', sigma: 'σ', n: 'n', k: 'k', weight: '배분 가중치' };
      blocksWrap.querySelectorAll('.js-rbd-f').forEach(el => {
        const f = el.dataset.field;
        if (!(f in numFieldLabels)) return;
        const i = parseInt(el.dataset.idx, 10);
        const rawStr = String(el.value ?? '').trim();
        const fv = rawStr === '' ? NaN : parseFloat(rawStr);
        if (!Number.isFinite(fv)) {
          throw new Error(`${localState.stages[i]?.name || `블록 ${i + 1}`} 블록의 '${numFieldLabels[f]}' 값에 유효한 숫자를 입력하세요.`);
        }
        localState.stages[i][f] = fv;
      });
      localState.missionTime = parseFloat(body.querySelector('#rbd-tm').value);
      localState.targetSysR = parseFloat(body.querySelector('#rbd-tr').value);
      localState.allocationMethod = body.querySelector('#rbd-alloc').value;

      const res = analyzeSystemRBD(localState.stages, {
        missionTime: localState.missionTime,
        targetSysR: localState.targetSysR / 100,
        allocationMethod: localState.allocationMethod,
      });
      lastBottleneckIdx = res.bottleneckIndex;
      blocksWrap.querySelectorAll('.rbd-block-card').forEach((card, i) => {
        card.classList.toggle('is-bottleneck', i === lastBottleneckIdx);
      });

      const insight = explainSystemRBD(res, unit);
      const activePane = localState.rbdPane || 'curves';
      const bn = res.bottleneckStage;
      const formulaHtml =
        formulaStep('계층형 Series-Parallel 시스템 신뢰도', `R_{\\text{sys}}(t) = \\prod_{i=1}^{M} R_{\\text{stage},i}(t), \\quad R_{k\\text{-of-}n}(t) = \\sum_{j=k}^{n}\\binom{n}{j} r_i(t)^j (1-r_i(t))^{n-j}`) +
        (res.hasAnyCCF ? formulaStep('공통원인고장 CCF β-factor 모델 (IEC 61508-6 일반화)', `R_{\\text{stage}}^{\\text{CCF}}(t) = r_i(t)^{\\beta_{\\text{ccf}}} \\cdot R_{k\\text{-of-}n}\\!\\left(r_i(t)^{1-\\beta_{\\text{ccf}}}\\right)`) : '') +
        formulaStep('Birnbaum & Criticality 중요도', `I_{B,i} = \\frac{\\partial R_{\\text{sys}}}{\\partial R_i}, \\quad I_{CR,i} = I_{B,i} \\cdot \\frac{1 - R_i}{1 - R_{\\text{sys}}}`) +
        formulaStep('누적위험도 기반 목표 배분 (ARINC 일반화)', `R_{\\text{stage},i}^*(t_M) = \\left[R_{\\text{sys}}^*(t_M)\\right]^{w_i}, \\quad w_i = \\frac{-\\ln R_i(t_M)}{\\sum_m (-\\ln R_m(t_M))}`);

      resEl.innerHTML = `
        <div class="glass-card">
          ${renderMetricStrip([
            {
              label: `시스템 R(${fmtInt(res.missionTime)}${unitShort})`,
              value: `${(res.rSysMission * 100).toFixed(2)}%`,
              sub: `목표 ${(res.targetSysR * 100).toFixed(1)}% · ${res.meetsTarget ? '충족' : '미달'}`,
              tone: res.meetsTarget ? 'success' : 'danger',
            },
            {
              label: '시스템 B10 수명',
              value: `${fmtInt(res.bxLife.B10)} ${unitShort}`,
              sub: `B1 ${fmtInt(res.bxLife.B1)} · B50 ${fmtInt(res.bxLife.B50)}${formatLifeTranslation(res.bxLife.B10, unit) ? ` (${formatLifeTranslation(res.bxLife.B10, unit)})` : ''}`,
              tone: 'accent',
            },
            {
              label: '시스템 MTTF',
              value: `${fmtInt(res.mttf)} ${unitShort}`,
              sub: unit === '시간'
                ? `${fmtInt(res.ppmMission)} ppm · ${fmtInt(res.equivFitMission)} FIT`
                : `${fmtInt(res.ppmMission)} ppm (@t_M)`,
            },
            {
              label: '최우선 병목 블록',
              value: bn.name,
              sub: `I_CR ${(bn.criticalityStage * 100).toFixed(1)}%`,
              tone: bn.criticalityStage > 0.5 ? 'danger' : 'warning',
            },
          ])}
          ${(() => {
            const uToHours = unit === '시간' ? 1 : (unit === '일' ? 24 : (unit === '월' ? 730 : null));
            if (uToHours === null) {
              return `<div class="std-rate-strip">
                <span class="std-rate-item">임무시간(@${fmtInt(res.missionTime)}${escHtml(unitShort)}) 불량률: <strong>${fmtInt(res.ppmMission)} ppm</strong></span>
                <span class="rate-note">연간 사용량 미지정 — AFR·FIT 생략 (시간·일·월 단위 전환 시 표시)</span>
              </div>`;
            }
            const tHrs = res.missionTime * uToHours;
            const fitVal = tHrs > 0 ? (-Math.log(Math.max(1e-12, res.rSysMission)) / tHrs) * 1e9 : 0;
            const afrVal = (1 - Math.pow(Math.max(1e-12, res.rSysMission), 8760 / Math.max(1e-9, tHrs))) * 100;
            return `<div class="std-rate-strip">
              <span class="std-rate-item">임무시간(@${fmtInt(res.missionTime)}${escHtml(unitShort)}) 불량률: <strong>${fmtInt(res.ppmMission)} ppm</strong></span>
              <span class="std-rate-item">${termHelp('등가 평균 FIT', '임무시간(t_M) 구간 평균 등가 고장률: -ln(R(t_M))/t_M × 10⁹ (마모형 β>1은 구간 평균치로 해석)')}: <strong>${fmtInt(fitVal)} FIT</strong></span>
              <span class="std-rate-item">연환산 AFR: <strong>${afrVal.toFixed(2)}%</strong></span>
            </div>`;
          })()}
          ${renderInsightCard(insight, 'system-rbd')}
          ${renderRbdSvg(res)}

          <div class="seg-tabs">
            <button type="button" class="seg-btn${activePane === 'curves' ? ' active' : ''}" data-pane="curves">신뢰도 곡선 R(t)</button>
            <button type="button" class="seg-btn${activePane === 'importance' ? ' active' : ''}" data-pane="importance">중요도 막대</button>
            <button type="button" class="seg-btn${activePane === 'alloc' ? ' active' : ''}" data-pane="alloc">목표 배분 표</button>
            <button type="button" class="seg-btn${activePane === 'formula' ? ' active' : ''}" data-pane="formula">수식</button>
          </div>

          <div class="seg-pane${activePane === 'curves' ? ' active' : ''}" data-pane="curves">
            <h4 class="chart-title">시스템 vs 스테이지 신뢰도 곡선 R(t)</h4>
            <div class="chart-container" style="height:280px"><canvas id="rbd-curve-chart"></canvas></div>
          </div>

          <div class="seg-pane${activePane === 'importance' ? ' active' : ''}" data-pane="importance">
            <h4 class="chart-title">스테이지별 Birnbaum (I_B) · Criticality (I_CR) 중요도</h4>
            <div class="chart-container" style="height:260px"><canvas id="rbd-imp-chart"></canvas></div>
          </div>

          <div class="seg-pane${activePane === 'alloc' ? ' active' : ''}" data-pane="alloc">
            <div class="table-wrapper">
              <table class="compact-ci-table" data-export-table="system-rbd-allocation.csv">
                <thead>
                  <tr>
                    <th class="nowrap-cell">블록</th>
                    <th class="nowrap-cell">구조</th>
                    <th class="nowrap-cell">현재 R</th>
                    <th class="nowrap-cell">I_CR</th>
                    <th class="nowrap-cell">목표 R*</th>
                    <th class="nowrap-cell">현재 B10</th>
                    <th class="nowrap-cell">목표 B10*</th>
                    <th class="nowrap-cell">연계</th>
                  </tr>
                </thead>
                <tbody>
                  ${res.stages.map((s, idx) => `<tr${s.isBottleneck ? ' class="row-selected"' : ''}>
                    <td class="nowrap-cell"><strong>${escHtml(s.name)}</strong>${s.isBottleneck ? ' <span class="goal-badge goal-fail">병목</span>' : ''}</td>
                    <td class="nowrap-cell">${s.config === 'series' ? '단일' : s.config === 'parallel' ? `병렬(${s.n})` : `${s.k}-of-${s.n}`}</td>
                    <td class="nowrap-cell">${(s.rStageMission * 100).toFixed(2)}%</td>
                    <td class="nowrap-cell">${(s.criticalityStage * 100).toFixed(1)}%</td>
                    <td class="nowrap-cell">${(s.targetStageR * 100).toFixed(2)}%</td>
                    <td class="nowrap-cell">${fmtInt(s.currentUnitB10)}</td>
                    <td class="nowrap-cell"><strong>${fmtInt(s.targetUnitB10)}</strong></td>
                    <td class="nowrap-cell">
                      <div style="display:flex;flex-wrap:wrap;gap:4px">
                        <button type="button" class="btn btn-secondary btn-xs js-rbd-to-wbx" data-idx="${idx}" title="Weibull Bx 시료수 계획으로 전달">Bx →</button>
                        <button type="button" class="btn btn-secondary btn-xs js-rbd-to-acc" data-idx="${idx}" title="가속 시험 설계로 전달">가속 →</button>
                      </div>
                    </td>
                  </tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="seg-pane${activePane === 'formula' ? ' active' : ''}" data-pane="formula">
            <div class="formula-section">${formulaHtml}</div>
          </div>

          ${renderAuditMeta([
            `블록 수: ${res.stages.length}개 · 임무시간: ${fmtInt(res.missionTime)}${unitShort}`,
            `목표 R_sys*: ${(res.targetSysR * 100).toFixed(1)}% · 배분: ${res.allocationMethod === 'arinc' ? 'ARINC 비례' : res.allocationMethod === 'weighted' ? '사용자 가중치' : '균등 배분'}`,
            `MTTF: 800구간 수치적분`,
          ])}
        </div>
      `;

      bindCommonInteractions(resEl);
      initSegmentTabs(resEl, (paneId) => {
        localState.rbdPane = paneId;
        if (paneId === 'curves' || paneId === 'importance') Charts.resizeAll();
        if (paneId === 'formula') renderKaTeX(resEl);
      });
      if (activePane === 'formula') renderKaTeX(resEl);

      Charts.drawRbdCurves('rbd-curve-chart', res, unit);
      Charts.drawRbdImportance('rbd-imp-chart', res);

      resEl.querySelectorAll('.js-rbd-to-wbx').forEach(btn => {
        btn.addEventListener('click', () => {
          const st = res.stages[parseInt(btn.dataset.idx, 10)];
          if (!st) return;
          ctx.navigateTo('planning', 'weibull_bx', {
            fromLife: {
              beta: st.distribution === 'weibull' ? st.beta : 1.0,
              targetLife: st.targetUnitB10,
              bxPercent: 10,
            },
          });
        });
      });
      resEl.querySelectorAll('.js-rbd-to-acc').forEach(btn => {
        btn.addEventListener('click', () => {
          const st = res.stages[parseInt(btn.dataset.idx, 10)];
          if (!st) return;
          ctx.navigateTo('acceleration', 'design', {
            fromRbd: {
              name: st.name,
              beta: st.distribution === 'weibull' ? st.beta : 1.0,
              targetLife: st.targetUnitB10,
            },
          });
        });
      });
      rbdStaleGuard?.clearStale();
    } catch (e) {
      Charts.destroyAll();
      rbdStaleGuard?.clearStale();
      if (resEl) {
        resEl.innerHTML = `
          <div class="ana-empty-guide">
            <div class="ana-empty-badge" style="color:var(--danger);border-color:rgba(239,68,68,0.35);background:var(--danger-bg)">입력 오류</div>
            <h3 class="section-title" style="margin:0.5rem 0 0.35rem">시스템 RBD 계산을 완료할 수 없습니다</h3>
            <p class="muted-text" style="margin:0 0 0.85rem;font-size:0.86rem">${escHtml(e.message)}</p>
            <button type="button" id="rbd-err-reset" class="btn btn-secondary btn-sm">프리셋 기본값 복원</button>
          </div>`;
        resEl.querySelector('#rbd-err-reset')?.addEventListener('click', resetPreset);
      }
      renderInlineError(errEl, e.message, { resetLabel: '프리셋 기본값 복원', onReset: resetPreset });
    }
  };

  paintBlocks();
  body.querySelector('#rbd-preset').addEventListener('change', (e) => {
    localState.presetKey = e.target.value;
    resetPreset();
  });
  body.querySelector('#rbd-alloc').addEventListener('change', () => {
    localState.allocationMethod = body.querySelector('#rbd-alloc').value;
    paintBlocks();
    run();
  });
  body.querySelector('#rbd-add-block').addEventListener('click', () => {
    if (localState.stages.length >= 12) { showToast('최대 12개 스테이지까지 추가할 수 있습니다.'); return; }
    localState.stages.push({
      id: `b-${localState.nextId++}`,
      name: `추가 블록 ${localState.stages.length + 1}`,
      distribution: 'weibull',
      config: 'series',
      n: 1,
      k: 1,
      eta: 60000,
      beta: 2.0,
      weight: 1,
    });
    notifyDraftDirty();
    paintBlocks();
    run();
    const nameInputs = blocksWrap.querySelectorAll('.js-rbd-f[data-field="name"]');
    const lastInput = nameInputs[nameInputs.length - 1];
    if (lastInput) {
      lastInput.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      lastInput.focus();
    }
  });
  ['#rbd-tm', '#rbd-tr'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('change', run);
    body.querySelector(sel)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); run(); }
    });
  });
  let rbdStaleGuard = null;
  body.querySelector('#rbd-run').addEventListener('click', () => { run(); rbdStaleGuard?.clearStale(); scrollToResultOnMobile(body.querySelector('#rbd-result')); });
  rbdStaleGuard = bindStaleResultGuard(body, '#rbd-run', '#rbd-result', { onRun: () => { run(); rbdStaleGuard?.clearStale(); } });
  bindCommonInteractions(body);
  run();
  rbdStaleGuard?.clearStale();
}
