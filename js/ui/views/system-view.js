/**
 * system-view.js — 시스템 RBD · 목표 수명 배분 & 신뢰성 성장(Crow-AMSAA) 탭
 * REA v3.0 (Pure ES Module)
 */

import { analyzeSystemRBD } from '../../engines/system-rbd.js';
import { explainSystemRBD } from '../../insights/explainer.js';
import {
  escHtml,
  fmtNum,
  fmtInt,
  labelWithHelp,
  renderMetricStrip,
  renderInsightCard,
  renderAuditMeta,
  initSegmentTabs,
  renderKaTeX,
  formulaStep,
  renderInlineError,
  clearInlineError,
  bindCommonInteractions,
  showToast,
} from '../components.js';
import { Charts } from '../charts.js';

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

const localState = {
  subTab: 'rbd',
  presetKey: 'ev_inverter',
  missionTime: 10000,
  targetSysR: 90,
  allocationMethod: 'arinc',
  rbdPane: 'curves',
  stages: RBD_PRESETS.ev_inverter.stages.map(s => ({ ...s })),
  nextId: 10,
};

export function getSessionSnapshot() {
  return {
    ...localState,
    stages: localState.stages.map(s => ({ ...s })),
  };
}

export function restoreSessionSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  const { stages, ...rest } = snap;
  Object.assign(localState, rest);
  if (Array.isArray(stages) && stages.length > 0) {
    localState.stages = stages.map(s => ({ ...s }));
  }
}

export function mountSystemView(container, ctx, subTab = null, payload = null) {
  if (subTab && SUB_TABS.some(t => t.id === subTab)) localState.subTab = subTab;
  if (payload?.addBlock && typeof payload.addBlock === 'object') {
    const nb = payload.addBlock;
    const id = `b-${localState.nextId++}`;
    localState.stages.push({
      id,
      name: String(nb.name || '연계 부품'),
      distribution: ['weibull', 'exponential', 'lognormal'].includes(nb.distribution) ? nb.distribution : 'weibull',
      config: 'series',
      n: 1,
      k: 1,
      eta: Number(nb.eta) > 0 ? Number(nb.eta) : 50000,
      beta: Number(nb.beta) > 0 ? Number(nb.beta) : 2.0,
      mttf: Number(nb.mttf) > 0 ? Number(nb.mttf) : 100000,
      mu: Number.isFinite(Number(nb.mu)) ? Number(nb.mu) : 10.5,
      sigma: Number(nb.sigma) > 0 ? Number(nb.sigma) : 0.5,
      weight: 1,
    });
    localState.subTab = 'rbd';
    setTimeout(() => showToast(`'${nb.name || '연계 부품'}' 블록을 RBD 시스템에 추가했습니다.`), 80);
  }
  renderShell(container, ctx);
}

export function unmountSystemView() {
  Charts.destroyAll();
}

function renderShell(container, ctx) {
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
      localState.subTab = btn.dataset.sub;
      if (ctx.syncSubTab) ctx.syncSubTab('system', localState.subTab);
      renderShell(container, ctx);
    });
  });

  const body = container.querySelector('#sys-body');
  if (localState.subTab === 'rbd') renderRbdTab(body, container, ctx);
  else renderGrowthPlaceholder(body);
}

function renderGrowthPlaceholder(body) {
  body.innerHTML = `
    <div class="glass-card empty-state" style="padding:2.2rem 1.5rem">
      <div class="ana-empty-badge" style="margin:0 auto 0.65rem">Phase 4 예정</div>
      <h3 class="section-title" style="margin:0 0 0.45rem">신뢰성 성장 분석 (Crow-AMSAA / Duane)</h3>
      <p class="muted-text" style="margin:0;font-size:0.86rem">
        IEC 61164 / MIL-HDBK-189C 기준 NHPP MLE, 시간/고장 중단 구분, Cramér–von Mises 적합도 검정 및 목표 MTBF 도달 시간 역산 모듈이 Phase 4에서 추가됩니다.
      </p>
    </div>`;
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
  const midY = topPad + maxStackH / 2;

  let curX = startX;
  let prevEndX = 28;
  const parts = [];

  stages.forEach((st) => {
    const isParallel = st.config !== 'series' && st.n >= 2;
    const stroke = st.isBottleneck ? 'var(--danger)' : (st.needsImprovement ? 'var(--warning)' : 'var(--border-color-hover)');
    const fill = st.isBottleneck ? 'var(--danger-bg)' : 'var(--bg-secondary)';
    const valColor = st.isBottleneck ? 'var(--danger)' : 'var(--accent-color)';
    const shortName = st.name.length > 12 ? `${st.name.slice(0, 11)}…` : st.name;

    if (!isParallel) {
      const w = 114;
      const h = 64;
      const x = curX;
      const cx = x + w / 2;
      parts.push(`<line x1="${prevEndX}" y1="${midY}" x2="${x}" y2="${midY}" stroke="var(--text-muted)" stroke-width="2"/>`);
      if (st.isBottleneck) {
        parts.push(`<rect x="${cx - 22}" y="${midY - h / 2 - 21}" width="44" height="16" rx="8" fill="var(--danger)"/><text x="${cx}" y="${midY - h / 2 - 9.5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#fff">병목</text>`);
      }
      parts.push(`
        <rect x="${x}" y="${midY - h / 2}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${st.isBottleneck ? 2.2 : 1.5}"/>
        <text x="${cx}" y="${midY - 11}" text-anchor="middle" font-size="11.2" font-weight="700" fill="var(--text-primary)">${escHtml(shortName)}</text>
        <text x="${cx}" y="${midY + 4}" text-anchor="middle" font-size="9.8" fill="var(--text-muted)">단일</text>
        <text x="${cx}" y="${midY + 21}" text-anchor="middle" font-size="11.2" font-weight="700" fill="${valColor}">${(st.rStageMission * 100).toFixed(2)}%</text>
      `);
      prevEndX = x + w;
      curX = prevEndX + gap;
    } else {
      const frameW = 154;
      const boxW = 112;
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

      const cfgTag = st.config === 'parallel' ? `병렬 1-of-${st.n}` : `${st.k}-of-${st.n} 중복`;
      const unitLbl = st.name.length > 9 ? `${st.name.slice(0, 8)}…` : st.name;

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
            <text x="${cx}" y="${yTop + 13.5}" text-anchor="middle" font-size="9.6" font-weight="600" fill="var(--text-primary)">${escHtml(unitLbl)} #${it.num}</text>
            <text x="${cx}" y="${yTop + 26.5}" text-anchor="middle" font-size="9.4" fill="var(--text-muted)">r = ${(st.rUnitMission * 100).toFixed(1)}%</text>
          `);
        }
      });

      // 하단 합산 신뢰도 및 구조 표기
      parts.push(`<text x="${cx}" y="${frameTop + frameH - 7}" text-anchor="middle" font-size="9.8" font-weight="700" fill="${valColor}">${escHtml(cfgTag)} · R ${(st.rStageMission * 100).toFixed(2)}%</text>`);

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
      ? `<label>MTTF (${escHtml(unitShort)})<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="mttf" value="${st.mttf ?? 100000}" min="0.01" step="any"></label>`
      : dist === 'lognormal'
      ? `<label>μ (ln수명)<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="mu" value="${st.mu ?? 10.5}" step="any"></label>
         <label>σ<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="sigma" value="${st.sigma ?? 0.5}" min="0.01" step="any"></label>`
      : `<label>η (${escHtml(unitShort)})<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="eta" value="${st.eta ?? 50000}" min="0.01" step="any"></label>
         <label>β<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="beta" value="${st.beta ?? 2.0}" min="0.05" step="any"></label>`;

    return `<div class="rbd-block-card${idx === bnIdx ? ' is-bottleneck' : ''}" data-bidx="${idx}">
      <div class="rbd-block-head">
        <input type="text" class="js-rbd-f" data-idx="${idx}" data-field="name" value="${escHtml(st.name)}" aria-label="블록 이름">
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
        ${isDup ? `<label>총 수량 (n)<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="n" value="${st.n ?? 2}" min="2" max="20" step="1"></label>` : ''}
        ${st.config === 'k_of_n' ? `<label>필요 수량 (k)<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="k" value="${st.k ?? 2}" min="1" max="${st.n ?? 3}" step="1"></label>` : ''}
        ${localState.allocationMethod === 'weighted' ? `<label>배분 가중치<input type="number" class="js-rbd-f" data-idx="${idx}" data-field="weight" value="${st.weight ?? 1}" min="0.01" step="any"></label>` : ''}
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
            ${labelWithHelp('목표 시스템 R*', '임무 시간 t_M에서 달성하려는 목표 시스템 신뢰도(%)입니다.', 'rbd-tr')}
            <input type="number" id="rbd-tr" value="${localState.targetSysR}" min="1" max="99.99" step="0.1">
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
          <strong style="font-size:0.84rem">직렬 스테이지 목록 (${localState.stages.length}개)</strong>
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
        if (f === 'name' || f === 'distribution' || f === 'config') {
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
        } else {
          localState.stages[i][f] = parseFloat(el.value);
        }
        run();
      });
    });
    blocksWrap.querySelectorAll('.js-rbd-del').forEach(btn => {
      btn.addEventListener('click', () => {
        if (localState.stages.length <= 1) return;
        localState.stages.splice(parseInt(btn.dataset.idx, 10), 1);
        paintBlocks();
        run();
      });
    });
  };

  let lastBottleneckIdx = -1;
  const paintBlocks = () => {
    blocksWrap.innerHTML = localState.stages.map((st, idx) => renderBlockEditor(st, idx, lastBottleneckIdx)).join('');
    bindBlockInputs();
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
              sub: `B1 ${fmtInt(res.bxLife.B1)} · B50 ${fmtInt(res.bxLife.B50)}`,
              tone: 'accent',
            },
            {
              label: '시스템 MTTF',
              value: `${fmtInt(res.mttf)} ${unitShort}`,
              sub: `${fmtInt(res.ppmMission)} ppm (@t_M)`,
            },
            {
              label: '최우선 병목 블록',
              value: bn.name,
              sub: `I_CR ${(bn.criticalityStage * 100).toFixed(1)}%`,
              tone: bn.criticalityStage > 0.5 ? 'danger' : 'warning',
            },
          ])}
          ${renderInsightCard(insight, 'system-rbd')}
          ${renderRbdSvg(res)}

          <div class="seg-tabs">
            <button type="button" class="seg-btn${activePane === 'curves' ? ' active' : ''}" data-pane="curves">신뢰도 곡선 R(t)</button>
            <button type="button" class="seg-btn${activePane === 'importance' ? ' active' : ''}" data-pane="importance">중요도 막대</button>
            <button type="button" class="seg-btn${activePane === 'alloc' ? ' active' : ''}" data-pane="alloc">목표 배분 표</button>
            <button type="button" class="seg-btn${activePane === 'formula' ? ' active' : ''}" data-pane="formula">수식 (KaTeX)</button>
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
                    <td class="nowrap-cell"><button type="button" class="btn btn-secondary btn-xs js-rbd-to-wbx" data-idx="${idx}">Bx 계획 →</button></td>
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
            `목표 R_sys*: ${(res.targetSysR * 100).toFixed(1)}% · 배분: ${res.allocationMethod}`,
            `MTTF: 로그-Simpson 400구간 수치적분`,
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
            },
          });
        });
      });
    } catch (e) {
      Charts.destroyAll();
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
    paintBlocks();
    run();
  });
  ['#rbd-tm', '#rbd-tr'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('change', run);
    body.querySelector(sel)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); run(); }
    });
  });
  body.querySelector('#rbd-run').addEventListener('click', run);
  bindCommonInteractions(body);
  run();
}
