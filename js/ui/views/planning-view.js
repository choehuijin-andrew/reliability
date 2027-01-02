/**
 * planning-view.js — 시료수 계획 탭 (무고장 보증, LTPD, Weibull Bx, LTFR, ISO 2859-1 AQL)
 */

import {
  calculateBinomialSampleSize,
  calculateBinomialReliability,
  calculateLTPD,
  findLTPDForNC,
  calculateWeibullBxSampleSize,
  calculateLTFR,
  compareTwoProportions,
  compareTwoPoissonRates,
  findMaxImprovedDefectCount,
  findMaxImprovedFailureCount,
  generateOCCurve,
  calculateAOQCurve,
  generateNCMatrix,
  generateBxTradeoff,
  AQLStandards,
} from '../../engines/sample-planning.js?v=402';
import { explainSamplePlan } from '../../insights/explainer.js?v=404';
import {
  escHtml,
  fmtInt,
  formatPer1000Bound,
  labelWithHelp,
  renderMetricStrip,
  renderInsightCard,
  initSegmentTabs,
  formulaStep,
  renderInlineError,
  clearInlineError,
  bindCommonInteractions,
  renderKaTeX,
  showToast,
  scrollToResultOnMobile,
  bindStaleResultGuard,
} from '../components.js?v=402';
import { Charts } from '../charts.js?v=404';

const localState = {
  subTab: 'success_run',
  lastAqlLink: null,
  lastGrowthLink: null,
  sr: { mode: 'sample_size', conf: 90, rel: 90, n: 22, c: 0 },
  ltpd: { p: 2, beta: 5, c: 0 },
  wbx: { beta: 1.5, life: 20000, bx: 10, time: 10000, conf: 90, c: 0, type: 'type1_binomial' },
  ltfr: { fr: 1, unit: 'pct1kh', time: 1000, conf: 90, c: 0 },
  aql: {
    lot: 1500,
    level: 'II',
    val: 1.0,
    type: 'Normal',
    standard: 'iso1999',
    mode: 'single',
    multiEvalMode: 'separate',
    aoqOpen: false,
    defects: [
      { enabled: true, name: '치명 결점 (Critical)', aql: 0.1 },
      { enabled: true, name: '중 결점 (Major)', aql: 0.65 },
      { enabled: true, name: '경 결점 (Minor)', aql: 2.5 },
    ],
  },
  ab: {
    mode: 'prop',
    x1: 12,
    n1: 500,
    x2: 4,
    n2: 500,
    k1: 14,
    T1: 50000,
    k2: 6,
    T2: 60000,
    conf: 95,
  },
};

const SUB_TABS = [
  { id: 'success_run', label: '무고장 보증' },
  { id: 'weibull_bx', label: 'Weibull Bx' },
  { id: 'ltpd', label: 'LTPD' },
  { id: 'ltfr', label: 'LTFR' },
  { id: 'aql', label: 'AQL (ISO 2859-1)' },
  { id: 'ab_test', label: 'A/B 유의성 검정' },
];

function parseStrictNonNegInt(rawStr, label) {
  const s = String(rawStr ?? '').trim();
  const n = Number(s);
  if (s === '' || !Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
    throw new Error(`${label}는 0 이상의 정수여야 합니다 (입력값: ${s || '미입력'}).`);
  }
  return n;
}

function assertPercentOpen(val, label) {
  if (!Number.isFinite(val) || val <= 0 || val >= 100) {
    throw new Error(`${label} 값은 0% 초과 100% 미만이어야 합니다 (입력값: ${Number.isFinite(val) ? `${val}%` : '미입력'}).`);
  }
}

function renderErrorPlaceholder(resEl, message) {
  Charts.destroyAll();
  if (!resEl) return;
  resEl.innerHTML = `
    <div class="ana-empty-guide">
      <div class="ana-empty-badge" style="color:var(--danger);border-color:rgba(239,68,68,0.35);background:var(--danger-bg)">입력 오류</div>
      <h3 class="section-title" style="margin:0.5rem 0 0.35rem">계산을 완료할 수 없습니다</h3>
      <p class="muted-text" style="margin:0;font-size:0.86rem">${escHtml(message)} 좌측 입력값을 수정한 뒤 다시 계산해 주세요.</p>
    </div>`;
}

export function getSessionSnapshot() {
  return {
    subTab: localState.subTab,
    sr: { ...localState.sr },
    ltpd: { ...localState.ltpd },
    wbx: { ...localState.wbx },
    ltfr: { ...localState.ltfr },
    aql: { ...localState.aql },
    ab: { ...localState.ab },
  };
}

export function restoreSessionSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  if (snap.subTab && SUB_TABS.some(t => t.id === snap.subTab)) localState.subTab = snap.subTab;
  const isPct = (v) => Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) < 100;
  if (snap.sr) {
    if (snap.sr.mode === 'sample_size' || snap.sr.mode === 'reliability') localState.sr.mode = snap.sr.mode;
    if (isPct(snap.sr.conf)) localState.sr.conf = Number(snap.sr.conf);
    if (isPct(snap.sr.rel)) localState.sr.rel = Number(snap.sr.rel);
    if (Number.isInteger(Number(snap.sr.n)) && Number(snap.sr.n) >= 1) localState.sr.n = Number(snap.sr.n);
    if (Number.isInteger(Number(snap.sr.c)) && Number(snap.sr.c) >= 0) localState.sr.c = Number(snap.sr.c);
  }
  if (snap.ltpd) {
    if (isPct(snap.ltpd.p)) localState.ltpd.p = Number(snap.ltpd.p);
    if (isPct(snap.ltpd.beta)) localState.ltpd.beta = Number(snap.ltpd.beta);
    if (Number.isInteger(Number(snap.ltpd.c)) && Number(snap.ltpd.c) >= 0) localState.ltpd.c = Number(snap.ltpd.c);
  }
  if (snap.wbx) {
    if (Number.isFinite(Number(snap.wbx.beta)) && Number(snap.wbx.beta) > 0) localState.wbx.beta = Number(snap.wbx.beta);
    if (Number.isFinite(Number(snap.wbx.life)) && Number(snap.wbx.life) > 0) localState.wbx.life = Number(snap.wbx.life);
    if (Number.isFinite(Number(snap.wbx.time)) && Number(snap.wbx.time) > 0) localState.wbx.time = Number(snap.wbx.time);
    if (isPct(snap.wbx.bx)) localState.wbx.bx = Number(snap.wbx.bx);
    if (isPct(snap.wbx.conf)) localState.wbx.conf = Number(snap.wbx.conf);
    if (Number.isInteger(Number(snap.wbx.c)) && Number(snap.wbx.c) >= 0) localState.wbx.c = Number(snap.wbx.c);
    if (snap.wbx.type === 'type1_binomial' || snap.wbx.type === 'type2_chi2') localState.wbx.type = snap.wbx.type;
  }
  if (snap.ltfr) {
    if (Number.isFinite(Number(snap.ltfr.fr)) && Number(snap.ltfr.fr) > 0) localState.ltfr.fr = Number(snap.ltfr.fr);
    if (snap.ltfr.unit) localState.ltfr.unit = snap.ltfr.unit;
    if (Number.isFinite(Number(snap.ltfr.time)) && Number(snap.ltfr.time) > 0) localState.ltfr.time = Number(snap.ltfr.time);
    if (isPct(snap.ltfr.conf)) localState.ltfr.conf = Number(snap.ltfr.conf);
    if (Number.isInteger(Number(snap.ltfr.c)) && Number(snap.ltfr.c) >= 0) localState.ltfr.c = Number(snap.ltfr.c);
  }
  if (snap.ab) {
    if (snap.ab.mode === 'prop' || snap.ab.mode === 'poisson') localState.ab.mode = snap.ab.mode;
    if (isPct(snap.ab.conf)) localState.ab.conf = Number(snap.ab.conf);
    const n1 = Number(snap.ab.n1), n2 = Number(snap.ab.n2);
    if (Number.isInteger(n1) && n1 >= 1) localState.ab.n1 = n1;
    if (Number.isInteger(n2) && n2 >= 1) localState.ab.n2 = n2;
    const x1 = Number(snap.ab.x1), x2 = Number(snap.ab.x2);
    if (Number.isInteger(x1) && x1 >= 0 && x1 <= localState.ab.n1) localState.ab.x1 = x1;
    if (Number.isInteger(x2) && x2 >= 0 && x2 <= localState.ab.n2) localState.ab.x2 = x2;
    const k1 = Number(snap.ab.k1), k2 = Number(snap.ab.k2);
    if (Number.isInteger(k1) && k1 >= 0) localState.ab.k1 = k1;
    if (Number.isInteger(k2) && k2 >= 0) localState.ab.k2 = k2;
    const T1 = Number(snap.ab.T1), T2 = Number(snap.ab.T2);
    if (Number.isFinite(T1) && T1 > 0) localState.ab.T1 = T1;
    if (Number.isFinite(T2) && T2 > 0) localState.ab.T2 = T2;
  }
  if (snap.aql && typeof snap.aql === 'object' && !Array.isArray(snap.aql)) {
    const a = snap.aql;
    const lotN = Number(a.lot);
    if (Number.isInteger(lotN) && lotN >= 2) localState.aql.lot = lotN;
    if (['I', 'II', 'III', 'S-1', 'S-2', 'S-3', 'S-4'].includes(a.level)) localState.aql.level = a.level;
    if (['Normal', 'Tightened', 'Reduced'].includes(a.type)) localState.aql.type = a.type;
    if (['iso1999', 'z14'].includes(a.standard)) localState.aql.standard = a.standard;
    if (['single', 'multi'].includes(a.mode)) localState.aql.mode = a.mode;
    if (['separate', 'unified'].includes(a.multiEvalMode)) localState.aql.multiEvalMode = a.multiEvalMode;
    const aqlVal = Number(a.val);
    if (Number.isFinite(aqlVal) && aqlVal > 0) localState.aql.val = aqlVal;
    if (typeof a.aoqOpen === 'boolean') localState.aql.aoqOpen = a.aoqOpen;
    if (Array.isArray(a.defects) && a.defects.length > 0) {
      const defaults = [
        { enabled: true, name: '치명 결점 (Critical)', aql: 0.1 },
        { enabled: true, name: '중 결점 (Major)', aql: 0.65 },
        { enabled: true, name: '경 결점 (Minor)', aql: 2.5 },
      ];
      localState.aql.defects = defaults.map((def, idx) => {
        const d = a.defects[idx];
        if (!d || typeof d !== 'object') return def;
        const da = Number(d.aql);
        return {
          enabled: typeof d.enabled === 'boolean' ? d.enabled : def.enabled,
          name: typeof d.name === 'string' && d.name.trim() ? d.name.trim() : def.name,
          aql: Number.isFinite(da) && da > 0 ? da : def.aql,
        };
      });
    }
  }
}

export function mountPlanningView(container, ctx, subTab = null, payload = null) {
  if (subTab && SUB_TABS.some(t => t.id === subTab)) {
    localState.subTab = subTab;
  }
  if (payload?.fromGuide) {
    const g = payload.fromGuide;
    if (g.mode === 'ab_prop') {
      localState.ab.mode = 'prop';
      if (Number.isInteger(g.x1) && g.x1 >= 0) localState.ab.x1 = g.x1;
      if (Number.isInteger(g.n1) && g.n1 >= 1) localState.ab.n1 = g.n1;
      if (Number.isInteger(g.x2) && g.x2 >= 0) localState.ab.x2 = g.x2;
      if (Number.isInteger(g.n2) && g.n2 >= 1) localState.ab.n2 = g.n2;
      if (Number.isFinite(g.conf) && g.conf >= 50 && g.conf < 100) localState.ab.conf = g.conf;
      localState.subTab = 'ab_test';
      setTimeout(() => showToast(`가이드 조건(C=${localState.ab.conf}%, 기존 ${localState.ab.x1}/${localState.ab.n1} vs 개선 ${localState.ab.x2}/${localState.ab.n2})을 A/B 검정에 적용했습니다.`), 80);
    } else if (g.mode === 'wbx') {
      if (Number.isFinite(g.beta) && g.beta > 0) localState.wbx.beta = g.beta;
      if (Number.isFinite(g.life) && g.life > 0) localState.wbx.life = g.life;
      if (Number.isFinite(g.bx) && g.bx > 0 && g.bx < 100) localState.wbx.bx = g.bx;
      if (Number.isFinite(g.time) && g.time > 0) localState.wbx.time = g.time;
      if (Number.isFinite(g.conf) && g.conf > 0 && g.conf < 100) localState.wbx.conf = g.conf;
      if (Number.isInteger(g.c) && g.c >= 0) localState.wbx.c = g.c;
      localState.wbx.type = 'type1_binomial';
      localState.subTab = 'weibull_bx';
      setTimeout(() => showToast(`가이드 조건(B${localState.wbx.bx}=${localState.wbx.life}, β=${localState.wbx.beta}, C=${localState.wbx.conf}%, c=${localState.wbx.c})을 Weibull Bx에 적용했습니다.`), 80);
    } else if (g.srMode === 'reliability') {
      localState.sr.mode = 'reliability';
      if (Number.isFinite(g.conf) && g.conf > 0 && g.conf < 100) localState.sr.conf = g.conf;
      if (Number.isInteger(g.n) && g.n >= 1) localState.sr.n = g.n;
      localState.sr.c = Number.isInteger(g.c) && g.c >= 0 ? g.c : 0;
      localState.subTab = 'success_run';
      setTimeout(() => showToast(`가이드 조건(C=${localState.sr.conf}%, n=${localState.sr.n}개, c=${localState.sr.c})을 R 역산 모드에 적용했습니다.`), 80);
    } else {
      localState.sr.mode = 'sample_size';
      if (Number.isFinite(g.conf) && g.conf > 0 && g.conf < 100) localState.sr.conf = g.conf;
      if (Number.isFinite(g.rel) && g.rel > 0 && g.rel < 100) localState.sr.rel = g.rel;
      localState.sr.c = Number.isInteger(g.c) && g.c >= 0 ? g.c : 0;
      localState.subTab = 'success_run';
      setTimeout(() => showToast(`가이드 조건(C=${localState.sr.conf}%, R=${localState.sr.rel}%, c=${localState.sr.c})을 무고장 보증에 적용했습니다.`), 80);
    }
  }
  if (payload?.ltpdFromAql) {
    localState.lastAqlLink = payload.ltpdFromAql;
    localState.ltpd.p = Math.ceil(payload.ltpdFromAql.ltpdPct * 10000) / 10000;
    localState.ltpd.beta = 10;
    localState.ltpd.c = payload.ltpdFromAql.c;
    localState.subTab = 'ltpd';
  }
  if (payload?.fromLife) {
    const f = payload.fromLife;
    if (Number.isFinite(f.beta) && f.beta > 0) localState.wbx.beta = parseFloat(f.beta.toFixed(2));
    if (Number.isFinite(f.bxPercent) && f.bxPercent > 0 && f.bxPercent < 100) localState.wbx.bx = f.bxPercent;
    if (Number.isFinite(f.targetLife) && f.targetLife > 0) {
      localState.wbx.life = f.targetLife >= 10 ? Math.round(f.targetLife) : Number(f.targetLife.toPrecision(3));
    }
    if (Number.isFinite(f.confidence) && f.confidence > 0 && f.confidence < 100) {
      localState.wbx.conf = parseFloat(f.confidence.toFixed(1));
    }
    if (Number.isFinite(f.testTime) && f.testTime > 0) {
      localState.wbx.time = f.testTime >= 10 ? Math.round(f.testTime) : Number(f.testTime.toPrecision(3));
    }
    localState.subTab = 'weibull_bx';
  }
  if (payload?.fromGrowth && Number.isFinite(payload.fromGrowth.mtbf) && payload.fromGrowth.mtbf > 0) {
    localState.lastGrowthLink = { ...payload.fromGrowth };
    const curUnit = ctx.state?.unit || '시간';
    const TIME_UNIT_HOURS = { '시간': 1, '일': 24, '월': 730 };
    const hpu = TIME_UNIT_HOURS[curUnit] ?? null;
    const mtbfHours = hpu ? payload.fromGrowth.mtbf * hpu : payload.fromGrowth.mtbf;
    const lambda = 1 / mtbfHours;
    if (hpu !== null) {
      const pct1kh = lambda * 1000 * 100;
      if (pct1kh >= 0.05 && pct1kh <= 500) {
        localState.ltfr.unit = 'pct1kh';
        localState.ltfr.fr = Number(pct1kh.toPrecision(5));
      } else {
        localState.ltfr.unit = 'FIT';
        localState.ltfr.fr = Math.max(1, Math.round(lambda * 1e9));
      }
    } else {
      localState.ltfr.unit = 'perHour';
      localState.ltfr.fr = Number(lambda.toPrecision(5));
    }
    localState.subTab = 'ltfr';
    setTimeout(() => showToast(`Crow-AMSAA 달성 MTBF(${Math.round(payload.fromGrowth.mtbf).toLocaleString('ko-KR')}${curUnit === '시간' ? 'h' : curUnit})를 LTFR 목표 고장률에 반영했습니다.`), 80);
  }
  renderShell(container, ctx);
}

let _planUnitHandler = null;

function flushPlanningInputsForUnitChange(body) {
  if (!body) return;
  const gNum = (sel) => {
    const v = parseFloat(body.querySelector(sel)?.value);
    return Number.isFinite(v) ? v : null;
  };
  const wbBeta = gNum('#wbx-beta');
  const wbLife = gNum('#wbx-life');
  const wbTime = gNum('#wbx-time');
  const wbBx = gNum('#wbx-bx');
  const wbConf = gNum('#wbx-conf');
  if (wbBeta !== null && wbBeta > 0) localState.wbx.beta = wbBeta;
  if (wbLife !== null && wbLife > 0) localState.wbx.life = wbLife;
  if (wbTime !== null && wbTime > 0) localState.wbx.time = wbTime;
  if (wbBx !== null && wbBx > 0 && wbBx < 100) localState.wbx.bx = wbBx;
  if (wbConf !== null && wbConf > 0 && wbConf < 100) localState.wbx.conf = wbConf;

  const ltFr = gNum('#ltfr-fr');
  const ltTime = gNum('#ltfr-time');
  const ltConf = gNum('#ltfr-conf');
  const ltUnit = body.querySelector('#ltfr-unit')?.value;
  if (ltFr !== null && ltFr > 0) localState.ltfr.fr = ltFr;
  if (ltTime !== null && ltTime > 0) localState.ltfr.time = ltTime;
  if (ltConf !== null && ltConf > 0 && ltConf < 100) localState.ltfr.conf = ltConf;
  if (ltUnit) localState.ltfr.unit = ltUnit;
}

export function unmountPlanningView() {
  if (_planUnitHandler) {
    document.removeEventListener('rea:before-unit-change', _planUnitHandler);
    _planUnitHandler = null;
  }
  Charts.destroyAll();
}

function renderShell(container, ctx) {
  container.innerHTML = `
    <div class="sub-tabs">
      ${SUB_TABS.map(t => `
        <button type="button" class="sub-tab-btn${localState.subTab === t.id ? ' active' : ''}" data-subtab="${t.id}">
          ${escHtml(t.label)}
        </button>`).join('')}
    </div>
    <div id="plan-sub-body"></div>
  `;

  container.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      flushPlanningInputsForUnitChange(container.querySelector('#plan-sub-body'));
      Charts.destroyAll();
      localState.subTab = btn.dataset.subtab;
      if (ctx.syncSubTab) ctx.syncSubTab('planning', localState.subTab);
      renderShell(container, ctx);
    });
  });

  const body = container.querySelector('#plan-sub-body');
  if (_planUnitHandler) {
    document.removeEventListener('rea:before-unit-change', _planUnitHandler);
  }
  _planUnitHandler = () => flushPlanningInputsForUnitChange(body);
  document.addEventListener('rea:before-unit-change', _planUnitHandler);
  if (localState.subTab === 'success_run') renderSuccessRun(body, ctx);
  else if (localState.subTab === 'ltpd') renderLTPD(body, ctx);
  else if (localState.subTab === 'weibull_bx') renderWeibullBx(body, ctx);
  else if (localState.subTab === 'ltfr') renderLTFR(body, ctx);
  else if (localState.subTab === 'ab_test') renderABTest(body, ctx);
  else renderAQL(body, ctx);

  // AQL·A/B 검정·무고장 보증 외 하위 탭: 공통 Stale 결과 배지 + Enter 키 실행
  if (localState.subTab !== 'aql' && localState.subTab !== 'ab_test' && localState.subTab !== 'success_run') {
    const runBtn = body.querySelector('#sr-run, #ltpd-run, #wbx-run, #ltfr-run');
    bindStaleResultGuard(body, '#sr-run, #ltpd-run, #wbx-run, #ltfr-run', '#sr-result, #ltpd-result, #wbx-result, #ltfr-result');
    if (runBtn) {
      body.querySelectorAll('input, select').forEach(el => {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            runBtn.click();
          }
        });
      });
    }
  }
}

function renderSuccessRun(body, ctx) {
  const s = localState.sr;
  const srMode = s.mode === 'reliability' ? 'reliability' : 'sample_size';
  const curN = Number.isInteger(s.n) && s.n >= 1 ? s.n : 22;
  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <h3 class="section-title">무고장 보증 (Binomial)</h3>
      <div style="margin-bottom:0.8rem">
        <span class="muted-text" style="display:block;font-size:0.78rem;font-weight:600;margin-bottom:0.3rem">구할 값</span>
        <div class="seg-tabs" style="margin:0">
          <button type="button" class="seg-btn${srMode === 'sample_size' ? ' active' : ''}" data-srmode="sample_size">필요 시료수 (n)</button>
          <button type="button" class="seg-btn${srMode === 'reliability' ? ' active' : ''}" data-srmode="reliability">보증 신뢰도 (R) 역산</button>
        </div>
      </div>

      ${labelWithHelp('신뢰수준 (C)', '통계적 확신 정도입니다. 보통 90% 또는 95%를 사용합니다.', 'sr-conf')}
      <div class="input-with-unit"><input type="number" id="sr-conf" value="${s.conf}" min="1" max="99.99" step="1"><span class="input-unit">%</span></div>

      ${srMode === 'reliability'
        ? `<div style="margin-top:0.75rem">
            ${labelWithHelp('시험 시료수 (n)', '시험에 투입할 총 시료 수량입니다.', 'sr-n')}
            <input type="number" inputmode="numeric" id="sr-n" value="${curN}" min="1" max="100000" step="1">
          </div>`
        : `<div style="margin-top:0.75rem">
            ${labelWithHelp('목표 신뢰도 (R)', '보증하려는 생존 확률입니다. R=90%는 불량률 10% 이하를 의미합니다.', 'sr-rel')}
            <div class="input-with-unit"><input type="number" id="sr-rel" value="${s.rel}" min="1" max="99.99" step="0.1"><span class="input-unit">%</span></div>
          </div>`}

      <div style="margin-top:0.75rem">
      ${labelWithHelp('허용 고장수 (c)', '시험 중 허용할 최대 고장 개수입니다. c=0이 최소 시료수(또는 최고 R)를 제공합니다.', 'sr-c')}
      <input type="number" inputmode="numeric" id="sr-c" value="${s.c}" min="0" max="20" step="1">
      </div>

      <div id="sr-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="sr-run" class="btn btn-primary" style="width:100%;margin-top:1rem">${srMode === 'reliability' ? '보증 신뢰도(R) 계산' : '시료수 계산'}</button>
    </div>
    <div id="sr-result" class="glass-card"></div>
  </div>`;

  body.querySelectorAll('[data-srmode]').forEach(btn => {
    btn.addEventListener('click', () => {
      body.__reaClearStale?.();
      localState.sr.mode = btn.dataset.srmode;
      renderSuccessRun(body, ctx);
    });
  });

  const run = () => {
    const errEl = body.querySelector('#sr-err');
    clearInlineError(errEl);
    try {
      const C = parseFloat(body.querySelector('#sr-conf').value);
      const c = parseStrictNonNegInt(body.querySelector('#sr-c').value, '허용 고장수(c)');
      assertPercentOpen(C, '신뢰수준(C)');

      if (srMode === 'reliability') {
        const n = parseStrictNonNegInt(body.querySelector('#sr-n').value, '시험 시료수(n)');
        if (n < 1) throw new Error('시험 시료수(n)는 1 이상의 정수여야 합니다.');
        if (c >= n) throw new Error(`허용 고장수(c=${c})는 시험 시료수(n=${n})보다 작아야 합니다.`);
        const res = calculateBinomialReliability(C / 100, n, c);
        localState.sr = { ...localState.sr, mode: 'reliability', conf: C, n, c, rel: Number(Math.max(1, Math.min(99.9, res.reliabilityPct)).toFixed(2)) };
        const boundTxt = formatPer1000Bound(res.maxDefectRate, C);
        const ocMaxP = Math.min(1, Math.max(res.maxDefectRate * 3.5, 0.005));
        const ocData = generateOCCurve(n, c, ocMaxP, 120);
        const insight = explainSamplePlan('success_run_rev', { confidence: C, n, allowedFailures: c }, res, ctx.state.unit);
        const revRows = [];
        for (let k = 0; k <= Math.min(5, n - 1); k++) {
          const rk = calculateBinomialReliability(C / 100, n, k);
          revRows.push({ c: k, rPct: rk.reliabilityPct, pPct: rk.maxDefectPct });
        }
        const steps = c === 0
          ? formulaStep('무고장 R 역산 공식 (c = 0)', `R = (1-C)^{1/n} = (${(1 - C / 100).toFixed(4)})^{1/${n}} = ${res.reliability.toFixed(5)} \\;(${res.reliabilityPct.toFixed(2)}\\%)`)
          : formulaStep('정밀 이항분포 R 역산 (c > 0)', `\\sum_{k=0}^{${c}} \\binom{${n}}{k} p^k (1-p)^{${n}-k} = 1-C = ${(1 - C / 100).toFixed(4)} \\Rightarrow p_{\\max}=${res.maxDefectRate.toFixed(5)},\\; R=${res.reliabilityPct.toFixed(2)}\\%`);

        const resEl = body.querySelector('#sr-result');
        resEl.innerHTML = `
          ${renderMetricStrip([
            { label: '보증 신뢰도 (R)', value: `≥ ${res.reliabilityPct.toFixed(2)}%`, tone: 'accent', sub: boundTxt },
            { label: '상한 불량률 (1-R)', value: `≤ ${res.maxDefectPct.toFixed(2)}%`, tone: 'warning' },
            { label: '시험 조건', value: `${fmtInt(n)}개 · c=${c}`, sub: `신뢰수준 C=${C}%` },
          ])}
          ${renderInsightCard(insight, 'sr_rev')}
          <div class="seg-tabs">
            <button type="button" class="seg-btn active" data-pane="chart">OC 곡선</button>
            <button type="button" class="seg-btn" data-pane="detail">c별 비교표 · 수식</button>
          </div>
          <div class="seg-pane active" data-pane="chart">
            <div class="chart-container" style="height:260px"><canvas id="sr-oc-chart"></canvas></div>
          </div>
          <div class="seg-pane" data-pane="detail">
            <div class="table-wrapper" style="margin-bottom:0.85rem">
              <table data-export-table="planning-success-run-rev.csv">
                <thead><tr><th>허용 고장수 (c)</th><th>보증 신뢰도 (R)</th><th>상한 불량률 (1-R)</th></tr></thead>
                <tbody>${revRows.map(row => `<tr${row.c === c ? ' class="row-selected"' : ''}>
                  <td>${row.c}</td><td><strong>≥ ${row.rPct.toFixed(2)}%</strong></td><td>≤ ${row.pPct.toFixed(2)}%</td>
                </tr>`).join('')}</tbody>
              </table>
            </div>
            <div class="formula-section">${steps}</div>
          </div>
          <div style="margin-top:0.85rem;display:flex;justify-content:flex-end">
            <button type="button" id="sr-to-acc" class="btn btn-secondary btn-sm">이 조건(n·C·R)으로 가속 시험 설계 →</button>
          </div>
        `;
        resEl.querySelector('#sr-to-acc')?.addEventListener('click', () => {
          ctx.navigateTo('acceleration', 'design', {
            fromSuccessRun: {
              n,
              confidence: C,
              allowedFailures: c,
              bxPercent: Math.max(0.01, Math.min(50, Number(res.maxDefectPct.toFixed(4)))),
            },
          });
        });
        bindCommonInteractions(resEl);
        initSegmentTabs(resEl, (paneId) => {
          if (paneId === 'chart') Charts.resizeAll();
          if (paneId === 'detail') renderKaTeX(resEl);
        });
        Charts.drawOCCurve('sr-oc-chart', ocData, n, c, res.maxDefectPct, 1 - C / 100);
        body.__reaClearStale?.();
        return;
      }

      const R = parseFloat(body.querySelector('#sr-rel').value);
      assertPercentOpen(R, '목표 신뢰도(R)');
      const n = calculateBinomialSampleSize(C / 100, R / 100, c);
      if (n < 0) throw new Error('탐색 한도(100,000개)를 초과했습니다. 목표 신뢰도나 신뢰수준을 조정하세요.');
      localState.sr = { ...localState.sr, mode: 'sample_size', conf: C, rel: R, n, c };
      const nextCN = calculateBinomialSampleSize(C / 100, R / 100, c + 1);
      const ncMatrix = generateNCMatrix(C / 100, R / 100, 5);
      const ocMaxP = Math.min(1, Math.max((1 - R / 100) * 3.5, 0.005));
      const ocData = generateOCCurve(n, c, ocMaxP, 120);
      const boundTxt = formatPer1000Bound(1 - R / 100, C);
      const insight = explainSamplePlan('success_run', { confidence: C, reliability: R, allowedFailures: c, nextCN }, { n }, ctx.state.unit);

      const steps = c === 0
        ? formulaStep('무고장 보증 공식 (c = 0)', `n = \\left\\lceil \\frac{\\ln(1-C)}{\\ln(R)} \\right\\rceil = \\left\\lceil \\frac{\\ln(${(1 - C / 100).toFixed(4)})}{\\ln(${(R / 100).toFixed(4)})} \\right\\rceil = ${n}`)
        : formulaStep('정밀 이항분포 조건 (c > 0)', `\\sum_{k=0}^{${c}} \\binom{n}{k} p^k (1-p)^{n-k} \\le 1-C,\\quad p=${(1 - R / 100).toFixed(4)},\\; C=${(C / 100).toFixed(4)} \\Rightarrow n=${n}`);

      const resEl = body.querySelector('#sr-result');
      resEl.innerHTML = `
        ${renderMetricStrip([
          { label: '필요 시료수 (n)', value: `${fmtInt(n)}개`, tone: 'accent', sub: `허용 고장 c=${c}` },
          { label: '신뢰수준 (C)', value: `${C}%` },
          { label: '목표 신뢰도 (R)', value: `${R}%`, tone: 'success', sub: boundTxt },
        ])}
        ${renderInsightCard(insight, 'sr')}
        <div class="seg-tabs">
          <button type="button" class="seg-btn active" data-pane="chart">OC 곡선</button>
          <button type="button" class="seg-btn" data-pane="detail">시료수표 · 수식</button>
        </div>
        <div class="seg-pane active" data-pane="chart">
          <div class="chart-container" style="height:260px"><canvas id="sr-oc-chart"></canvas></div>
        </div>
        <div class="seg-pane" data-pane="detail">
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table data-export-table="planning-success-run.csv">
              <thead><tr><th>허용 고장수 (c)</th><th>필요 시료수 (n)</th></tr></thead>
              <tbody>${ncMatrix.map(row => `<tr${row.c === c ? ' class="row-selected"' : ''}>
                <td>${row.c}</td><td><strong>${row.n > 0 ? fmtInt(row.n) : '한도 초과'}</strong></td>
              </tr>`).join('')}</tbody>
            </table>
          </div>
          <div class="formula-section">${steps}</div>
        </div>
        <div style="margin-top:0.85rem;display:flex;justify-content:flex-end">
          <button type="button" id="sr-to-acc" class="btn btn-secondary btn-sm">이 조건(n·C·R)으로 가속 시험 설계 →</button>
        </div>
      `;
      resEl.querySelector('#sr-to-acc')?.addEventListener('click', () => {
        ctx.navigateTo('acceleration', 'design', {
          fromSuccessRun: {
            n,
            confidence: C,
            allowedFailures: c,
            bxPercent: Math.max(0.01, Math.min(50, Number((100 - R).toFixed(4)))),
          },
        });
      });
      bindCommonInteractions(resEl);
      initSegmentTabs(resEl, (paneId) => {
        if (paneId === 'chart') Charts.resizeAll();
        if (paneId === 'detail') renderKaTeX(resEl);
      });
      Charts.drawOCCurve('sr-oc-chart', ocData, n, c, 100 - R, 1 - C / 100);
      body.__reaClearStale?.();
    } catch (e) {
      renderInlineError(errEl, e.message);
      renderErrorPlaceholder(body.querySelector('#sr-result'), e.message);
    }
  };

  const srRunBtn = body.querySelector('#sr-run');
  srRunBtn.addEventListener('click', () => { run(); scrollToResultOnMobile(body.querySelector('#sr-result')); });
  bindStaleResultGuard(body, '#sr-run', '#sr-result');
  body.querySelectorAll('input, select').forEach(el => {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        srRunBtn.click();
      }
    });
  });
  bindCommonInteractions(body);
  run();
}

function renderLTPD(body, ctx) {
  const prefill = localState.lastAqlLink;
  localState.lastAqlLink = null;
  const s = localState.ltpd;
  const banner = prefill
    ? `<div class="info-box info" style="margin-bottom:0.8rem"><div>AQL 연계: n=${prefill.n}, Ac=${prefill.c} 조건의 LTPD(β=10%)는 약 <strong>${prefill.ltpdPct.toFixed(2)}%</strong>입니다.</div></div>`
    : '';

  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <h3 class="section-title">LTPD (소비자 위험)</h3>
      ${banner}
      ${labelWithHelp('허용 불량률 (LTPD, p)', '소비자가 받아들일 수 없는 최대 불량률 상한입니다.', 'ltpd-p')}
      <div class="input-with-unit"><input type="number" id="ltpd-p" value="${s.p}" min="0.01" max="50" step="0.1"><span class="input-unit">%</span></div>

      <div style="margin-top:0.75rem">
      ${labelWithHelp('소비자 위험 (β)', '불량 로트를 잘못 합격시킬 최대 허용 확률입니다. 보통 5% 또는 10%입니다.', 'ltpd-beta')}
      <div class="input-with-unit"><input type="number" id="ltpd-beta" value="${s.beta}" min="0.1" max="50" step="0.1"><span class="input-unit">%</span></div>
      </div>

      <div style="margin-top:0.75rem">
      ${labelWithHelp('허용 불량수 (c)', '검사 시 허용할 최대 불량 개수입니다.', 'ltpd-c')}
      <input type="number" id="ltpd-c" value="${s.c}" min="0" max="20" step="1">
      </div>

      <div id="ltpd-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="ltpd-run" class="btn btn-primary" style="width:100%;margin-top:1rem">검사 수량 계산</button>
    </div>
    <div id="ltpd-result" class="glass-card"></div>
  </div>`;

  const run = () => {
    const errEl = body.querySelector('#ltpd-err');
    clearInlineError(errEl);
    try {
      const p = parseFloat(body.querySelector('#ltpd-p').value);
      const beta = parseFloat(body.querySelector('#ltpd-beta').value);
      const c = parseStrictNonNegInt(body.querySelector('#ltpd-c').value, '허용 고장수(c)');

      assertPercentOpen(p, '허용 불량률(LTPD, p)');
      assertPercentOpen(beta, '소비자 위험(β)');
      const res = calculateLTPD(p, beta, c);
      if (res.n < 0) throw new Error('탐색 한도(100,000개)를 초과했습니다.');
      localState.ltpd = { p, beta, c };
      const ocData = generateOCCurve(res.n, c, Math.min(0.5, Math.max((p / 100) * 3.5, 0.005)));
      const insight = explainSamplePlan('ltpd', { ltpdPercent: p, betaPercent: beta, allowedFailures: c }, res, ctx.state.unit);

      const steps =
        formulaStep('Exact Binomial 공식 (권장)', `P(X \\le ${c} \\mid n, p=${(p / 100).toFixed(4)}) \\le ${(beta / 100).toFixed(3)} \\Rightarrow n=${res.n}`) +
        formulaStep('참고: 포아송 근사 공식', `n_{\\text{Poisson}} = \\left\\lceil \\frac{\\chi^2(${(1 - beta / 100).toFixed(3)},\\,${res.df})}{2 \\times ${(p / 100).toFixed(4)}} \\right\\rceil = ${res.nPoisson}`);

      const resEl = body.querySelector('#ltpd-result');
      resEl.innerHTML = `
        ${renderMetricStrip([
          { label: '필요 검사 수량 (Exact)', value: `${fmtInt(res.n)}개`, tone: 'accent' },
          { label: '포아송 근사 (참고)', value: `${fmtInt(res.nPoisson)}개` },
          { label: 'LTPD / β', value: `${p}% / ${beta}%` },
        ])}
        ${renderInsightCard(insight, 'ltpd')}
        <div class="seg-tabs">
          <button type="button" class="seg-btn active" data-pane="chart">OC 곡선</button>
          <button type="button" class="seg-btn" data-pane="formula">계산 공식</button>
        </div>
        <div class="seg-pane active" data-pane="chart">
          <div class="chart-container" style="height:260px"><canvas id="ltpd-oc-chart"></canvas></div>
        </div>
        <div class="seg-pane" data-pane="formula">
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table class="compact-ci-table" data-export-table="planning-ltpd.csv">
              <thead><tr><th>LTPD (%)</th><th>소비자 위험 β (%)</th><th>허용 불량 c</th><th>Exact n</th><th>Poisson n (참고)</th></tr></thead>
              <tbody><tr>
                <td>${p}%</td><td>${beta}%</td><td>${c}</td><td><strong>${fmtInt(res.n)}</strong></td><td>${fmtInt(res.nPoisson)}</td>
              </tr></tbody>
            </table>
          </div>
          <div class="formula-section">${steps}</div>
        </div>
      `;
      bindCommonInteractions(resEl);
      initSegmentTabs(resEl, (paneId) => {
        if (paneId === 'chart') Charts.resizeAll();
        if (paneId === 'formula') renderKaTeX(resEl);
      });
      Charts.drawOCCurve('ltpd-oc-chart', ocData, res.n, c, p, beta / 100);
    } catch (e) {
      renderInlineError(errEl, e.message);
      renderErrorPlaceholder(body.querySelector('#ltpd-result'), e.message);
    }
  };

  body.querySelector('#ltpd-run').addEventListener('click', () => { run(); scrollToResultOnMobile(body.querySelector('#ltpd-result')); });
  bindCommonInteractions(body);
  run();
}

function renderWeibullBx(body, ctx) {
  const unit = ctx.state.unit;
  const s = localState.wbx;
  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <h3 class="section-title">Weibull Bx 수명 보증</h3>
      ${labelWithHelp('형상모수 (β)', 'β < 1 초기고장, β ≈ 1 우발고장, β > 1 마모고장.', 'wbx-beta')}
      <input type="number" id="wbx-beta" value="${s.beta}" min="0.1" step="0.1">

      <div style="margin-top:0.75rem">
      ${labelWithHelp(`목표 Bx 수명 (${unit})`, '예: B10=20,000이면 10% 고장 시점이 20,000 이상임을 보증합니다.', 'wbx-life')}
      <div class="input-with-unit"><input type="number" id="wbx-life" value="${s.life}" min="1" step="100"><span class="input-unit">${escHtml(unit)}</span></div>
      </div>

      <div style="margin-top:0.75rem">
      ${labelWithHelp(`시험 시간 (${unit})`, '실제 또는 가속 등가 시험 시간입니다.', 'wbx-time')}
      <div class="input-with-unit"><input type="number" id="wbx-time" value="${s.time}" min="1" step="100"><span class="input-unit">${escHtml(unit)}</span></div>
      </div>

      <div class="grid-2" style="margin-top:0.75rem">
        <div>
          ${labelWithHelp('Bx 고장률 (%)', 'B1=1%, B5=5%, B10=10%', 'wbx-bx')}
          <div class="input-with-unit"><input type="number" id="wbx-bx" value="${s.bx}" min="0.1" max="50" step="0.5"><span class="input-unit">%</span></div>
        </div>
        <div>
          ${labelWithHelp('신뢰수준 (C)', '보통 90% 또는 95%', 'wbx-conf')}
          <div class="input-with-unit"><input type="number" id="wbx-conf" value="${s.conf}" min="1" max="99.99" step="1"><span class="input-unit">%</span></div>
        </div>
      </div>

      <div style="margin-top:0.75rem">
        ${labelWithHelp('허용 고장수 (c)', 'c=0 무고장 보증', 'wbx-c')}
        <input type="number" id="wbx-c" value="${s.c}" min="0" max="20" step="1">
      </div>

      <div style="margin-top:0.75rem">
        ${labelWithHelp('계산 기준 (시험 방식)', '고정시간 비복원 시험은 Type-I(Exact Binomial)이 정확합니다.', 'wbx-type')}
        <select id="wbx-type">
          <option value="type1_binomial"${s.type === 'type1_binomial' ? ' selected' : ''}>Type-I 고정시간 (Exact Binomial)</option>
          <option value="type2_chi2"${s.type === 'type2_chi2' ? ' selected' : ''}>Type-II / 복원 (χ² 근사)</option>
        </select>
      </div>

      <div id="wbx-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="wbx-run" class="btn btn-primary" style="width:100%;margin-top:1rem">시료수 계산</button>
    </div>
    <div id="wbx-result" class="glass-card"></div>
  </div>`;

  const run = () => {
    const errEl = body.querySelector('#wbx-err');
    clearInlineError(errEl);
    try {
      const beta = parseFloat(body.querySelector('#wbx-beta').value);
      const life = parseFloat(body.querySelector('#wbx-life').value);
      const bx = parseFloat(body.querySelector('#wbx-bx').value);
      const time = parseFloat(body.querySelector('#wbx-time').value);
      const conf = parseFloat(body.querySelector('#wbx-conf').value);
      const c = parseStrictNonNegInt(body.querySelector('#wbx-c').value, '허용 고장수(c)');
      const type = body.querySelector('#wbx-type').value;

      assertPercentOpen(bx, 'Bx 고장률');
      assertPercentOpen(conf, '신뢰수준(C)');
      const inputs = {
        beta,
        targetBxLife: life,
        bxPercent: bx,
        testTime: time,
        confidence: conf / 100,
        allowedFailures: c,
        testType: type,
      };
      const res = calculateWeibullBxSampleSize(inputs);
      localState.wbx = { beta, life, bx, time, conf, c, type };
      const tradeoff = generateBxTradeoff(inputs).map(d => ({ x: d.t, y: d.n }));
      const insight = explainSamplePlan('weibull_bx', inputs, res, unit);

      const steps =
        formulaStep('1. 목표 특성수명(η) 역산', `\\eta = \\frac{${inputs.targetBxLife}}{(-\\ln(1-${(inputs.bxPercent / 100).toFixed(4)}))^{1/${inputs.beta}}} = ${res.eta.toFixed(1)}`) +
        formulaStep('2. 시험 종료 시점 고장 확률', `p_{test} = 1 - \\exp\\!\\left(-\\left(\\frac{${inputs.testTime}}{${res.eta.toFixed(1)}}\\right)^{${inputs.beta}}\\right) = ${res.pTest.toFixed(6)}`) +
        formulaStep('3. 필요 시료수 (Type-I vs Type-II)', `n_{\\text{Binomial}} = ${res.nExactBinomial > 0 ? res.nExactBinomial : '> 100{,}000\\,(\\text{초과})'},\\quad n_{\\chi^2} = \\left\\lceil \\frac{${res.chi2Val.toFixed(4)}}{2(${inputs.testTime}/${res.eta.toFixed(1)})^{${inputs.beta}}} \\right\\rceil = ${res.nChi2Approx}`);

      const resEl = body.querySelector('#wbx-result');
      resEl.innerHTML = `
        ${renderMetricStrip([
          { label: '필요 시료수 (n)', value: res.n > 0 ? `${fmtInt(res.n)}개` : '초과', tone: 'accent' },
          { label: 'Type-I (Exact)', value: res.nExactBinomial > 0 ? `${fmtInt(res.nExactBinomial)}개` : '초과' },
          { label: 'Type-II (χ²)', value: `${fmtInt(res.nChi2Approx)}개` },
        ])}
        ${renderInsightCard(insight, 'wbx')}
        <div class="seg-tabs">
          <button type="button" class="seg-btn active" data-pane="chart">시간-시료수 트레이드오프</button>
          <button type="button" class="seg-btn" data-pane="formula">계산 공식</button>
        </div>
        <div class="seg-pane active" data-pane="chart">
          <div class="chart-container" style="height:260px"><canvas id="wbx-chart"></canvas></div>
        </div>
        <div class="seg-pane" data-pane="formula">
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table class="compact-ci-table" data-export-table="planning-weibull-bx.csv">
              <thead><tr><th>β</th><th>목표 B${inputs.bxPercent} (${escHtml(unit)})</th><th>시험 시간 (${escHtml(unit)})</th><th>신뢰수준 C</th><th>c</th><th>Type-I n</th><th>Type-II n</th></tr></thead>
              <tbody><tr>
                <td>${inputs.beta}</td><td>${fmtInt(inputs.targetBxLife)}</td><td>${fmtInt(inputs.testTime)}</td><td>${conf}%</td><td>${inputs.allowedFailures}</td>
                <td><strong>${res.nExactBinomial > 0 ? fmtInt(res.nExactBinomial) : '초과'}</strong></td><td>${fmtInt(res.nChi2Approx)}</td>
              </tr></tbody>
            </table>
          </div>
          <div class="formula-section">${steps}</div>
        </div>
      `;
      bindCommonInteractions(resEl);
      initSegmentTabs(resEl, (paneId) => {
        if (paneId === 'chart') Charts.resizeAll();
        if (paneId === 'formula') renderKaTeX(resEl);
      });
      Charts.drawTradeoff('wbx-chart', tradeoff, {
        xLabel: `시험 시간 (${unit})`,
        yLabel: '필요 시료수 (n)',
        highlightPoint: res.n > 0 ? { x: inputs.testTime, y: res.n } : null,
      });
    } catch (e) {
      renderInlineError(errEl, e.message);
      renderErrorPlaceholder(body.querySelector('#wbx-result'), e.message);
    }
  };

  body.querySelector('#wbx-run').addEventListener('click', () => { run(); scrollToResultOnMobile(body.querySelector('#wbx-result')); });
  bindCommonInteractions(body);
  run();
}

function renderLTFR(body, ctx) {
  const unit = ctx.state.unit;
  const TIME_UNIT_HOURS = { '시간': 1, '일': 24, '월': 730 };
  const hoursPerUnit = TIME_UNIT_HOURS[unit] ?? null;
  const isCalendarUnit = hoursPerUnit !== null && unit !== '시간';
  const isNonTimeUnit = hoursPerUnit === null;
  const s = localState.ltfr;
  const unitLabel = isNonTimeUnit ? unit : (isCalendarUnit ? unit : 'h');
  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <h3 class="section-title">LTFR (고장률 기반)</h3>
      ${labelWithHelp('목표 고장률 상한', '보증하려는 최대 고장률과 단위를 선택하세요.', 'ltfr-fr')}
      <div class="grid-2">
        <input type="number" id="ltfr-fr" value="${s.fr}" min="0.000001" step="0.1">
        <select id="ltfr-unit">
          <option value="pct1kh"${s.unit === 'pct1kh' ? ' selected' : ''}>% / 1,000h</option>
          <option value="FIT"${s.unit === 'FIT' ? ' selected' : ''}>FIT (10⁻⁹/h)</option>
          <option value="pct1h"${s.unit === 'pct1h' ? ' selected' : ''}>% / h</option>
          <option value="perHour"${s.unit === 'perHour' ? ' selected' : ''}>${isNonTimeUnit ? `/ ${escHtml(unit)}` : '/ h'}</option>
        </select>
      </div>

      <div style="margin-top:0.75rem">
      <div id="ltfr-time-lbl">${labelWithHelp(`1대당 시험 ${(isNonTimeUnit && s.unit !== 'perHour') ? '시간' : (isCalendarUnit ? '기간' : '시간')} (${(isNonTimeUnit && s.unit !== 'perHour') ? 'h' : unitLabel})`, isCalendarUnit ? `1${unit} = ${hoursPerUnit}h 기준으로 자동 환산하여 시료수를 계산합니다.` : '총 누적 시험시간을 이 시간으로 나누어 시료수를 구합니다.', 'ltfr-time')}</div>
      <div class="input-with-unit"><input type="number" id="ltfr-time" value="${s.time}" min="1" step="100"><span class="input-unit" id="ltfr-time-unit">${escHtml((isNonTimeUnit && s.unit !== 'perHour') ? 'h' : unitLabel)}</span></div>
      </div>

      <div class="grid-2" style="margin-top:0.75rem">
        <div>
          ${labelWithHelp('신뢰수준 (C)', '보통 90% 또는 95%', 'ltfr-conf')}
          <div class="input-with-unit"><input type="number" id="ltfr-conf" value="${s.conf}" min="1" max="99.99" step="1"><span class="input-unit">%</span></div>
        </div>
        <div>
          ${labelWithHelp('허용 고장수 (c)', 'c=0 무고장 보증', 'ltfr-c')}
          <input type="number" id="ltfr-c" value="${s.c}" min="0" max="20" step="1">
        </div>
      </div>

      <div id="ltfr-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="ltfr-run" class="btn btn-primary" style="width:100%;margin-top:1rem">시료수 계산</button>
    </div>
    <div id="ltfr-result" class="glass-card"></div>
  </div>`;

  const run = () => {
    const errEl = body.querySelector('#ltfr-err');
    clearInlineError(errEl);
    try {
      const fr = parseFloat(body.querySelector('#ltfr-fr').value);
      const frUnit = body.querySelector('#ltfr-unit').value;
      const time = parseFloat(body.querySelector('#ltfr-time').value);
      const conf = parseFloat(body.querySelector('#ltfr-conf').value);
      const c = parseStrictNonNegInt(body.querySelector('#ltfr-c').value, '허용 고장수(c)');

      assertPercentOpen(conf, '신뢰수준(C)');
      const useRawUnit = isNonTimeUnit && frUnit === 'perHour';
      const testTimeForCalc = isCalendarUnit ? time * hoursPerUnit : time;
      const calcUnitText = useRawUnit ? unit : '시간';
      const dispUnitShort = useRawUnit ? unit : 'h';
      const inputs = {
        targetFR: fr,
        frUnit,
        testTime: testTimeForCalc,
        confidence: conf / 100,
        allowedFailures: c,
      };
      const res = calculateLTFR(inputs);
      localState.ltfr = { fr, unit: frUnit, time, conf, c };
      const insight = explainSamplePlan('ltfr', inputs, res, calcUnitText);
      const nonTimeWarn = (isNonTimeUnit && frUnit !== 'perHour')
        ? `<div class="info-box warning" style="margin-bottom:0.75rem"><div><strong>단위 기준 안내:</strong> FIT·%/1,000h·%/h는 시간(h) 기준 지표이므로 입력 시험시간(${fmtInt(time)})과 결과는 <strong>시간(h)</strong> 기준으로 계산됩니다. ${escHtml(unit)} 단위를 직접 쓰려면 고장률 단위를 <code>/ ${escHtml(unit)}</code>로 변경하세요.</div></div>`
        : (isCalendarUnit
          ? `<div class="info-box" style="margin-bottom:0.75rem">1${escHtml(unit)} = ${hoursPerUnit}h 기준으로 자동 환산되었습니다 (1대당 ${fmtInt(time)}${escHtml(unit)} = ${fmtInt(testTimeForCalc)}h).</div>`
          : '');
      const steps =
        formulaStep(`총 누적 시험${useRawUnit ? unit : '시간'} 공식`, `T_{\\text{total}} = \\frac{\\chi^2(${Number((inputs.confidence * 100).toFixed(2))}\\%,\\,${res.df})}{2\\lambda} = \\frac{${res.chi2Val.toFixed(4)}}{2 \\times ${res.lambda.toExponential(3)}} = ${Math.round(res.totalTime).toLocaleString()} \\text{ ${dispUnitShort}}`) +
        formulaStep('필요 시료수', `n = \\left\\lceil \\frac{T_{\\text{total}}}{t_{\\text{test}}} \\right\\rceil = \\left\\lceil \\frac{${Math.round(res.totalTime)}}{${inputs.testTime}} \\right\\rceil = ${res.n}`);

      const resEl = body.querySelector('#ltfr-result');
      const totalSub = isCalendarUnit ? `약 ${(res.totalTime / hoursPerUnit).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}${unit}` : '';
      const fitVal = !useRawUnit ? res.lambda * 1e9 : null;
      const mtbfSub = isCalendarUnit
        ? `약 ${(res.mtbf / hoursPerUnit).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}${unit}${fitVal !== null ? ` · ${fmtInt(fitVal)} FIT` : ''}`
        : (fitVal !== null ? `등가 ${fmtInt(fitVal)} FIT` : '');
      const growthWarn = (localState.lastGrowthLink && Number(localState.lastGrowthLink.beta) >= 1)
        ? `<div class="info-box danger stale-badge-action" id="ltfr-growth-warn" style="margin-bottom:0.75rem"><span><strong>악화 추세(Crow-AMSAA β = ${Number(localState.lastGrowthLink.beta).toFixed(2)} ≥ 1) 연계 경고:</strong> LTFR은 고장률 일정(지수분포 β = 1)을 전제하므로, 고장률이 정체·증가하는 상태에서 연계된 목표 MTBF 결과는 <strong>참고용</strong>이며 공식 보증 판정에 직접 사용할 수 없습니다.</span><button type="button" class="btn btn-secondary btn-xs" id="ltfr-growth-warn-close">닫기</button></div>`
        : '';
      resEl.innerHTML = `
        ${growthWarn}
        ${nonTimeWarn}
        ${renderMetricStrip([
          { label: '필요 시료수 (n)', value: `${fmtInt(res.n)}개`, tone: 'accent' },
          { label: `총 누적 시험${useRawUnit ? unit : '시간'}`, value: `${fmtInt(res.totalTime)}${escHtml(dispUnitShort)}`, sub: totalSub },
          { label: '목표 MTBF', value: `${fmtInt(res.mtbf)}${escHtml(dispUnitShort)}`, sub: mtbfSub, tone: 'success' },
        ])}
        ${renderInsightCard(insight, 'ltfr')}
        <div class="table-wrapper" style="margin-top:0.85rem">
          <table class="compact-ci-table" data-export-table="planning-ltfr.csv">
            <thead><tr><th>목표 고장률</th><th>등가 FIT</th><th>목표 MTBF (${escHtml(dispUnitShort)})</th><th>총 누적시간 (${escHtml(dispUnitShort)})</th><th>시험시간 (${escHtml(dispUnitShort)})</th><th>C / c</th><th>필요 n</th></tr></thead>
            <tbody><tr>
              <td>${fr} (${escHtml(frUnit)})</td>
              <td>${fitVal !== null ? fmtInt(fitVal) : '—'}</td>
              <td>${fmtInt(res.mtbf)}</td>
              <td>${fmtInt(res.totalTime)}</td>
              <td>${fmtInt(inputs.testTime)}</td>
              <td>${conf}% / c=${c}</td>
              <td><strong>${fmtInt(res.n)}</strong></td>
            </tr></tbody>
          </table>
        </div>
        <div class="formula-section" style="margin-top:0.85rem">${steps}</div>
      `;
      resEl.querySelector('#ltfr-growth-warn-close')?.addEventListener('click', () => {
        localState.lastGrowthLink = null;
        resEl.querySelector('#ltfr-growth-warn')?.remove();
      });
      bindCommonInteractions(resEl);
      renderKaTeX(resEl);
      body.__reaClearStale?.();
    } catch (e) {
      renderInlineError(errEl, e.message);
      renderErrorPlaceholder(body.querySelector('#ltfr-result'), e.message);
    }
  };

  body.querySelector('#ltfr-run').addEventListener('click', () => { localState.lastGrowthLink = null; run(); scrollToResultOnMobile(body.querySelector('#ltfr-result')); });
  body.querySelector('#ltfr-unit')?.addEventListener('change', (e) => {
    const isRaw = isNonTimeUnit && e.target.value === 'perHour';
    const nextUnitTxt = isNonTimeUnit ? (isRaw ? unit : 'h') : unitLabel;
    const uSpan = body.querySelector('#ltfr-time-unit');
    if (uSpan) uSpan.textContent = nextUnitTxt;
    const lblTrig = body.querySelector('#ltfr-time-lbl .label-help-trigger');
    if (lblTrig) lblTrig.textContent = `1대당 시험 ${isCalendarUnit ? '기간' : '시간'} (${nextUnitTxt})`;
    run();
  });
  bindCommonInteractions(body);
  run();
}

function renderAQL(body, ctx) {
  const s = localState.aql;
  const isMulti = s.mode === 'multi';
  if (!Array.isArray(s.defects) || s.defects.length !== 3) {
    s.defects = [
      { enabled: true, name: '치명 결점 (Critical)', aql: 0.1 },
      { enabled: true, name: '중 결점 (Major)', aql: 0.65 },
      { enabled: true, name: '경 결점 (Minor)', aql: 2.5 },
    ];
  }
  const aqlOptions = (val) => AQLStandards.AQL_VALUES.map(v => `<option value="${v}"${Math.abs(v - val) < 1e-9 ? ' selected' : ''}>${v}%</option>`).join('');
  const renderCodeLetterTableHtml = (lotSize, level) => {
    const SPECIAL_LEVELS = ['S-1', 'S-2', 'S-3', 'S-4'];
    const GENERAL_LEVELS = ['I', 'II', 'III'];
    const ALL_LEVELS = [...SPECIAL_LEVELS, ...GENERAL_LEVELS];
    return `
      <div class="table-wrapper">
        <table class="aql-full-table aql-code-table">
          <thead>
            <tr>
              <th rowspan="2">로트 크기</th>
              <th colspan="4">특별 검사수준</th>
              <th colspan="3" class="aql-level-sep">보통 검사수준</th>
            </tr>
            <tr>
              ${ALL_LEVELS.map(lvl => {
                const isCol = lvl === level;
                const sep = lvl === 'I' ? ' aql-level-sep' : '';
                return `<th class="${(isCol ? 'aql-highlight-col' : '') + sep}">${lvl}</th>`;
              }).join('')}
            </tr>
          </thead>
          <tbody>
            ${AQLStandards.CODE_LETTERS.map(([minL, maxL, map]) => {
              const isRow = lotSize >= minL && lotSize <= maxL;
              const rangeText = maxL === Infinity
                ? `${minL.toLocaleString('ko-KR')} 이상`
                : `${minL.toLocaleString('ko-KR')} ~ ${maxL.toLocaleString('ko-KR')}`;
              return `<tr class="${isRow ? 'aql-highlight-row' : ''}">
                <td class="nowrap-cell${isRow ? ' aql-highlight-code' : ''}"><strong>${rangeText}</strong></td>
                ${ALL_LEVELS.map(lvl => {
                  const isCol = lvl === level;
                  const sep = lvl === 'I' ? ' aql-level-sep' : '';
                  const cls = (isRow && isCol ? 'aql-highlight-cell' : isCol ? 'aql-highlight-col' : '') + sep;
                  return `<td class="${cls.trim()}">${map[lvl]}</td>`;
                }).join('')}
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  };

  body.innerHTML = `
    <div class="grid-cols-1-2">
      <div class="glass-card">
        <h3 class="section-title">AQL 샘플링 (ISO 2859-1)</h3>
        <div class="seg-tabs" style="margin-bottom:0.75rem">
          <button type="button" class="seg-btn${!isMulti ? ' active' : ''}" data-aql-mode="single">단일 AQL</button>
          <button type="button" class="seg-btn${isMulti ? ' active' : ''}" data-aql-mode="multi">다중 결점 (치명·중·경)</button>
        </div>
        <div>
          ${labelWithHelp('로트 크기 (N)', '검사 대상 생산/입고 로트의 전체 수량입니다.', 'aql-lot')}
          <input type="number" id="aql-lot" value="${s.lot}" min="2" step="1">
        </div>
        <div style="margin-top:0.75rem">
          ${labelWithHelp('검사 수준', '일반검사 II(GII)가 업계 표준입니다.', 'aql-level')}
          <select id="aql-level">
            <option value="S-1"${s.level === 'S-1' ? ' selected' : ''}>S-1 (특수)</option>
            <option value="S-2"${s.level === 'S-2' ? ' selected' : ''}>S-2 (특수)</option>
            <option value="S-3"${s.level === 'S-3' ? ' selected' : ''}>S-3 (특수)</option>
            <option value="S-4"${s.level === 'S-4' ? ' selected' : ''}>S-4 (특수)</option>
            <option value="I"${s.level === 'I' ? ' selected' : ''}>GI (일반 I)</option>
            <option value="II"${s.level === 'II' ? ' selected' : ''}>GII (일반 II · 표준)</option>
            <option value="III"${s.level === 'III' ? ' selected' : ''}>GIII (일반 III)</option>
          </select>
        </div>
        ${!isMulti ? `
        <div style="margin-top:0.75rem">
          ${labelWithHelp('AQL (%)', '합격품질수준(평균 불량률 상한)입니다.', 'aql-val')}
          <select id="aql-val">${aqlOptions(s.val)}</select>
        </div>` : `
        <div style="margin-top:0.75rem">
          ${labelWithHelp('결점 등급별 AQL 설정', '체크된 결점 등급을 동시에 판정하며 최종 현장 시료수는 max(n)으로 산출됩니다.', 'aql-d-0')}
          <div class="multi-aql-inputs">
            ${s.defects.map((d, idx) => `
              <div class="multi-aql-row">
                <label class="checkbox-label" style="margin:0"><input type="checkbox" class="js-aql-d-en" data-idx="${idx}"${d.enabled ? ' checked' : ''}><span>${escHtml(d.name)}</span></label>
                <select class="js-aql-d-val" data-idx="${idx}" id="aql-d-${idx}">${aqlOptions(d.aql)}</select>
              </div>`).join('')}
          </div>
        </div>`}
        <div style="margin-top:0.75rem">
          ${labelWithHelp('검사 엄격도', '보통(Normal) · 까다로운(Tightened) · 수월한(Reduced)', 'aql-type')}
          <select id="aql-type">
            <option value="Normal"${s.type === 'Normal' ? ' selected' : ''}>보통 (Normal)</option>
            <option value="Tightened"${s.type === 'Tightened' ? ' selected' : ''}>까다로운 (Tightened)</option>
            <option value="Reduced"${s.type === 'Reduced' ? ' selected' : ''}>수월한 (Reduced)</option>
          </select>
        </div>
        <div style="margin-top:0.75rem">
          ${labelWithHelp('적용 규격', '보통·까다로운 검사 표는 두 규격이 동일합니다. 수월한 검사(Reduced)에서 ISO 2859-1:1999는 공백 폐지(Re=Ac+1), ANSI/ASQ Z1.4는 공백 규칙(Re>Ac+1)을 적용합니다.', 'aql-standard')}
          <select id="aql-standard" title="적용 샘플링 규격 선택 (ISO 2859-1:1999 / KS Q ISO 2859-1 또는 ANSI/ASQ Z1.4 / MIL-STD-105E)">
            <option value="iso1999"${(s.standard || 'iso1999') === 'iso1999' ? ' selected' : ''}>ISO 2859-1:1999 (현행 · 공백 폐지)</option>
            <option value="z14"${s.standard === 'z14' ? ' selected' : ''}>ANSI/ASQ Z1.4 (미국 · 공백 규칙)</option>
          </select>
        </div>
        <div id="aql-err" style="display:none;margin-top:0.75rem"></div>
        <div id="aql-ltpd-slot"></div>
      </div>
      <div id="aql-output" class="glass-card"></div>
    </div>
    <div id="aql-master-wrap" style="margin-top:1rem"></div>
  `;

  body.querySelectorAll('[data-aql-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      localState.aql.mode = btn.dataset.aqlMode;
      renderAQL(body, ctx);
    });
  });

  const run = () => {
    const errEl = body.querySelector('#aql-err');
    clearInlineError(errEl);
    try {
      const lotStr = String(body.querySelector('#aql-lot').value ?? '').trim();
      const lotRaw = Number(lotStr);
      if (lotStr === '' || !Number.isFinite(lotRaw) || !Number.isInteger(lotRaw) || lotRaw < 2) {
        throw new Error(`로트 크기(N)는 2 이상의 정수를 입력하세요 (입력값: ${lotStr || '미입력'}).`);
      }
      const lotSize = lotRaw;
      const level = body.querySelector('#aql-level').value;
      const type = body.querySelector('#aql-type').value;
      const standard = body.querySelector('#aql-standard')?.value || 'iso1999';
      localState.aql.lot = lotSize;
      localState.aql.level = level;
      localState.aql.type = type;
      localState.aql.standard = standard;

      const outEl = body.querySelector('#aql-output');
      const masterEl = body.querySelector('#aql-master-wrap');
      const ltpdSlot = body.querySelector('#aql-ltpd-slot');

      if (localState.aql.mode === 'multi') {
        if (ltpdSlot) ltpdSlot.innerHTML = '';
        const activeDefects = localState.aql.defects.filter(d => d.enabled);
        const multi = AQLStandards.getMultiDefectPlan(lotSize, level, activeDefects, type, standard);
        const stdTitle = standard === 'z14' ? 'ANSI/ASQ Z1.4 / MIL-STD-105E' : 'ISO 2859-1:1999 / KS Q ISO 2859-1';
        const evalMode = localState.aql.multiEvalMode === 'unified' ? 'unified' : 'separate';
        const multiAlert = multi.fullInspectionRequired
          ? `<div class="info-box warning" style="margin:0.75rem 0"><div>일부 결점 등급의 권장 시료수가 로트 크기(${fmtInt(lotSize)}) 이상이므로 <strong>전수검사(100%)</strong>가 필요합니다.</div></div>`
          : '';
        const diffNToggleHtml = multi.hasDifferentN ? `
          <div class="seg-tabs" style="margin:0.65rem 0 0.5rem">
            <button type="button" class="seg-btn${evalMode === 'separate' ? ' active' : ''}" data-multi-eval="separate">결점별 지정 n 판정 (ISO 표준)</button>
            <button type="button" class="seg-btn${evalMode === 'unified' ? ' active' : ''}" data-multi-eval="unified">max(n) 일괄 검사 (Ac/Re 상향)</button>
          </div>
          <div class="info-box warning" style="margin:0 0 0.65rem;font-size:0.8rem">
            <div>${evalMode === 'separate'
              ? `<strong>판정 주의:</strong> 발취는 max(n)=<strong>${fmtInt(multi.maxSampleSize)}개</strong>를 1회 수행하되, 각 결점 등급은 <strong>지정 시료수(n)만큼만 검사</strong>해 개별 Ac/Re를 적용합니다 (원래 Ac/Re를 더 큰 max(n) 전체에 그대로 적용하면 과잉 불합격이 발생합니다).`
              : `<strong>일괄 검사 기준:</strong> 발취한 <strong>${fmtInt(multi.maxSampleSize)}개</strong>(코드 ${escHtml(multi.unifiedLookupCode || multi.maxUsedCode)}) 전체에서 모든 결점 등급을 판정할 수 있도록 각 등급의 Ac/Re를 코드 ${escHtml(multi.unifiedLookupCode || multi.maxUsedCode)} 기준으로 재조회했습니다.`}</div>
          </div>` : '';
        const isUnifiedMulti = evalMode === 'unified' && multi.hasDifferentN;
        const multiReport = `[AQL 다중 결점 샘플링 (${stdTitle})] 로트 N=${fmtInt(lotSize)}, 검사수준 ${level}, 엄격도 ${type}${isUnifiedMulti ? ' (일괄 검사)' : ''}, 발취 max(n)=${fmtInt(multi.maxSampleSize)}개 | ${multi.plans.map(p => {
          if (isUnifiedMulti && p.unifiedPlan) {
            return `${p.name}(AQL ${p.aql}%): n=${fmtInt(p.unifiedPlan.unifiedN)}, Ac/Re=${p.unifiedPlan.unifiedAc}/${p.unifiedPlan.unifiedRe}`;
          }
          return `${p.name}(AQL ${p.aql}%): n=${fmtInt(p.effectiveN)}, Ac/Re=${p.ac}/${p.re}`;
        }).join(' · ')}`;
        outEl.innerHTML = `
          ${renderMetricStrip([
            { label: '기본 코드 문자', value: multi.code, tone: 'accent', sub: `로트 ${multi.range}` },
            { label: '최종 발취 시료수 (max n)', value: `${fmtInt(multi.maxSampleSize)}개`, tone: 'accent' },
            { label: '적용 결점 등급', value: `${multi.plans.length}종` },
            { label: '전수검사 여부', value: multi.fullInspectionRequired ? '필요 (100%)' : '샘플링', tone: multi.fullInspectionRequired ? 'danger' : 'success' },
          ])}
          <div class="aql-summary-bar">
            <p class="aql-summary-text">현장 발취 수량은 <strong>${fmtInt(multi.maxSampleSize)}개</strong>입니다 (${stdTitle}).</p>
            <button type="button" class="btn btn-secondary btn-xs js-copy-report" data-copy-text="${escHtml(multiReport)}">보고서 요약 복사</button>
          </div>
          ${multiAlert}
          ${diffNToggleHtml}
          <div class="table-wrapper" style="margin-top:0.5rem">
            <table data-export-table="aql-multi-defect.csv">
              <thead>
                ${evalMode === 'unified' && multi.hasDifferentN
                  ? '<tr><th>결점 등급</th><th>AQL</th><th>적용 코드</th><th>일괄 n (= max n)</th><th>일괄 Ac</th><th>일괄 Re</th><th>비고</th></tr>'
                  : '<tr><th>결점 등급</th><th>AQL</th><th>적용 코드</th><th>시료수 (n)</th><th>Ac</th><th>Re</th><th>비고</th></tr>'}
              </thead>
              <tbody>
                ${multi.plans.map(p => {
                  const u = p.unifiedPlan;
                  if (evalMode === 'unified' && multi.hasDifferentN && u) {
                    const note = !u.unifiedMatchesMaxN
                      ? `코드 ${u.unifiedCode}로 재이동 (개별 n 권장)`
                      : (p.effectiveN < multi.maxSampleSize ? `Ac/Re 상향 (${p.ac}/${p.re}→${u.unifiedAc}/${u.unifiedRe})` : (p.fullInspectionRequired ? '전수검사' : '표준'));
                    return `<tr>
                      <td><strong>${escHtml(p.name)}</strong></td>
                      <td class="nowrap-cell">${p.aql}%</td>
                      <td class="nowrap-cell">${u.unifiedCode}</td>
                      <td class="nowrap-cell"><strong>${fmtInt(u.unifiedN)}</strong></td>
                      <td class="nowrap-cell" style="color:var(--success)"><strong>${u.unifiedAc}</strong></td>
                      <td class="nowrap-cell" style="color:var(--danger)"><strong>${u.unifiedRe}</strong></td>
                      <td>${escHtml(note)}</td>
                    </tr>`;
                  }
                  return `<tr>
                    <td><strong>${escHtml(p.name)}</strong></td>
                    <td class="nowrap-cell">${p.aql}%</td>
                    <td class="nowrap-cell">${p.arrowDir ? `${p.code} → ${p.usedCode}` : p.usedCode}</td>
                    <td class="nowrap-cell"><strong>${fmtInt(p.effectiveN)}</strong></td>
                    <td class="nowrap-cell" style="color:var(--success)"><strong>${p.ac}</strong></td>
                    <td class="nowrap-cell" style="color:var(--danger)"><strong>${p.re}</strong></td>
                    <td>${p.fullInspectionRequired ? '전수검사' : (p.hasGap ? '공백규칙(복귀)' : (p.arrowDir ? '화살표 이동' : '표준'))}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
          <p class="muted-text" style="margin-top:0.65rem;font-size:0.82rem">
            적용 규격: <strong>${stdTitle}</strong> · 현장 발취 수량은 <strong>${fmtInt(multi.maxSampleSize)}개</strong>입니다. ${multi.hasDifferentN ? (evalMode === 'unified' ? '각 항목별 상향된 일괄 Ac/Re 기준으로 전량 판정합니다.' : '각 항목의 지정 시료수(n)만큼만 검사하여 개별 Ac/Re 기준을 적용합니다.') : '동일 시료수에서 모든 결점 항목을 동시 판정합니다.'}
          </p>
        `;
        outEl.querySelectorAll('[data-multi-eval]').forEach(btn => {
          btn.addEventListener('click', () => {
            localState.aql.multiEvalMode = btn.dataset.multiEval;
            run();
          });
        });
        if (ltpdSlot && multi.plans.length > 0) {
          const strictPlan = multi.plans.reduce((a, b) => (b.effectiveN > a.effectiveN || (b.effectiveN === a.effectiveN && b.ac < a.ac) ? b : a));
          ltpdSlot.innerHTML = `<button type="button" id="aql-multi-to-ltpd" class="btn btn-secondary" style="width:100%;margin-top:0.9rem">
            최대 시료수 기준 소비자 위험(LTPD, β=10%) 역산 검증 →
          </button>`;
          ltpdSlot.querySelector('#aql-multi-to-ltpd').addEventListener('click', () => {
            // ANSI/ASQ Z1.4 Reduced 공백 규칙(Re > Ac+1)에서는 d <= Re-1까지 현 로트 합격 처리
            const effAc = strictPlan.hasGap ? (strictPlan.re - 1) : strictPlan.ac;
            const ltpdPct = findLTPDForNC(strictPlan.effectiveN, effAc, 0.10);
            ctx.navigateTo('planning', 'ltpd', { ltpdFromAql: { n: strictPlan.effectiveN, c: effAc, ltpdPct } });
          });
        }
        masterEl.innerHTML = `
          <details class="glossary-drawer glass-card" style="margin-top:0" open>
            <summary>
              <span>표 1 — 샘플문자 (로트 크기 × 검사수준)</span>
              <span class="drawer-meta">클릭해 접기/펼치기</span>
            </summary>
            <div class="glossary-drawer-body" style="padding-top:0.85rem">
              ${renderCodeLetterTableHtml(lotSize, level)}
            </div>
          </details>
        `;
        bindCommonInteractions(outEl);
        return;
      }

      const aql = parseFloat(body.querySelector('#aql-val').value);
      localState.aql.val = aql;

      const { letter, range } = AQLStandards.getCodeLetter(lotSize, level);
      const plan = AQLStandards.getSamplingPlan(letter, aql, type, lotSize, standard);
      const insight = explainSamplePlan('aql', { lotSize, level, aql, type, standard }, plan, ctx.state.unit);
      const table = AQLStandards.getTable(type, standard);
      const letters = AQLStandards.getLettersForType(type);
      const urgentRisks = (insight.risks || []).filter(r => r.level === 'warning' || r.level === 'danger');
      const urgentHtml = urgentRisks.map(r =>
        `<div class="info-box ${r.level === 'danger' ? 'danger' : 'warning'}" style="margin-bottom:0.65rem"><span><strong>${escHtml(r.title)}:</strong> ${escHtml(r.detail)}</span></div>`
      ).join('');

      // ANSI/ASQ Z1.4 Reduced 공백 규칙(Re > Ac+1)에서는 d <= Re-1까지 현 로트 합격 처리
      const effAc = plan.hasGap ? (plan.re - 1) : plan.ac;
      const aoqRes = calculateAOQCurve(plan.effectiveN, effAc, lotSize);
      outEl.innerHTML = `
        ${renderMetricStrip([
          { label: '코드 문자', value: `${plan.code}${plan.arrowDir ? ` → ${plan.usedCode}` : ''}`, tone: 'accent', sub: `로트 ${range}` },
          { label: '샘플 수 (n)', value: `${fmtInt(plan.effectiveN)}개` },
          { label: '합격 판정 (Ac)', value: `${plan.ac}`, tone: 'success' },
          { label: '불합격 판정 (Re)', value: `${plan.re}`, tone: 'danger' },
        ])}
        <div class="aql-summary-bar">
          <p class="aql-summary-text">${escHtml(insight.headline)}</p>
          <button type="button" class="btn btn-secondary btn-xs js-copy-report" data-copy-text="${escHtml(insight.reportText || '')}">보고서 요약 복사</button>
        </div>
        ${urgentHtml}
        <div class="aql-table-caption">표 1 — 샘플문자 (로트 크기 × 검사수준)</div>
        ${renderCodeLetterTableHtml(lotSize, level)}
        <details class="accordion-details" id="aql-aoq-acc" style="margin-top:0.75rem"${localState.aql.aoqOpen ? ' open' : ''}>
          <summary class="accordion-summary">출하 품질 보증(AOQL) · AOQ 곡선 보기 — 평균 유출 불량률 최대 <strong>${aoqRes.aoqlPct.toFixed(2)}%</strong>${aoqRes.finiteFactor === 0 ? ' (전수검사)' : ''}</summary>
          <div class="accordion-content">
            <p class="muted-text" style="font-size:0.76rem;margin:0 0 0.5rem">불합격 로트를 전수 선별·교체(Rectifying Inspection)한다는 전제 하에${plan.hasGap ? ` (ANSI Z1.4 공백 규칙: 현 로트 합격 기준 c = Re−1 = ${effAc})` : ''}, 어떤 불량 로트가 입고되어도 장기 평균 유출 불량률은 <strong>${aoqRes.aoqlPct.toFixed(2)}% 이하</strong>(피크 입고 불량률 ${aoqRes.pAtAoqlPct.toFixed(2)}%)로 통제됩니다.</p>
            <div class="chart-container" style="height:220px"><canvas id="aql-aoq-chart"></canvas></div>
          </div>
        </details>
      `;
      if (localState.aql.aoqOpen) Charts.drawAOQCurve('aql-aoq-chart', aoqRes, aql);
      outEl.querySelector('#aql-aoq-acc')?.addEventListener('toggle', (ev) => {
        localState.aql.aoqOpen = Boolean(ev.target.open);
        if (ev.target.open) Charts.drawAOQCurve('aql-aoq-chart', aoqRes, aql);
      });

      if (ltpdSlot) {
        ltpdSlot.innerHTML = `<button type="button" id="aql-to-ltpd" class="btn btn-secondary" style="width:100%;margin-top:0.9rem">
          이 계획의 소비자 위험(LTPD, β=10%) 역산 검증 →
        </button>`;
        ltpdSlot.querySelector('#aql-to-ltpd').addEventListener('click', () => {
          const ltpdPct = findLTPDForNC(plan.effectiveN, effAc, 0.10);
          ctx.navigateTo('planning', 'ltpd', { ltpdFromAql: { n: plan.effectiveN, c: effAc, ltpdPct } });
        });
      }

      const masterTitle = standard === 'z14' ? 'ANSI/ASQ Z1.4 / MIL-STD-105E' : 'ISO 2859-1:1999 / KS Q ISO 2859-1';
      const masterMeta = type === 'Reduced'
        ? (standard === 'z14' ? '표 II-C · 공백 규칙 적용 · ' : '표 2-C · 공백 폐지(Re=Ac+1) · ')
        : '';
      masterEl.innerHTML = `
        <details class="glossary-drawer glass-card" style="margin-top:0" open>
          <summary>
            <span>${masterTitle} 마스터 표 (${escHtml(type)})</span>
            <span class="drawer-meta">${masterMeta}클릭해 접기/펼치기</span>
          </summary>
          <div class="glossary-drawer-body" style="padding-top:0.85rem">
            <div class="table-wrapper">
              <table class="aql-full-table">
                <thead>
                  <tr>
                    <th>코드</th><th>n</th>
                    ${AQLStandards.AQL_VALUES.map(v => `<th class="${Math.abs(v - aql) < 1e-6 ? 'aql-highlight-col' : ''}">${v}%</th>`).join('')}
                  </tr>
                </thead>
                <tbody>
                  ${letters.map(ltr => {
                    const isUsedRow = ltr === plan.usedCode;
                    const nVal = AQLStandards.getSampleSize(ltr, type);
                    const row = table[ltr] || {};
                    return `<tr class="${isUsedRow ? 'aql-highlight-row' : ''}">
                      <td class="${ltr === letter ? 'aql-highlight-code' : ''}"><strong>${ltr}</strong></td>
                      <td>${nVal}</td>
                      ${AQLStandards.AQL_VALUES.map(v => {
                        const isCol = Math.abs(v - aql) < 1e-6;
                        const cell = row[String(v)];
                        const isOriginArrow = ltr === letter && isCol && Boolean(plan.arrowDir) && !Array.isArray(cell);
                        const cls = isUsedRow && isCol
                          ? 'aql-highlight-cell'
                          : isOriginArrow
                          ? 'aql-highlight-col aql-origin-cell'
                          : (isCol ? 'aql-highlight-col' : '');
                        const txt = Array.isArray(cell)
                          ? `${cell[0]}-${cell[1]}`
                          : (type === 'Tightened' && ltr === 'S' ? '—' : (cell === 'D' ? '↓' : cell === 'U' ? '↑' : '-'));
                        return `<td class="${cls}"${isOriginArrow ? ` title="출발 코드 ${letter} → ${plan.usedCode} 이동"` : ''}>${txt}</td>`;
                      }).join('')}
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
            <div class="muted-text" style="font-size:0.73rem;margin-top:0.45rem">표기: <code>Ac-Re</code> · <code>↓ / ↑</code> 화살표 방향 첫 샘플링 계획 사용 · 점선 셀: 출발 코드</div>
          </div>
        </details>
      `;

      bindCommonInteractions(outEl);
      bindCommonInteractions(masterEl);
    } catch (e) {
      renderInlineError(errEl, e.message);
      renderErrorPlaceholder(body.querySelector('#aql-output'), e.message);
      const mWrap = body.querySelector('#aql-master-wrap');
      if (mWrap) mWrap.innerHTML = '';
      const lSlot = body.querySelector('#aql-ltpd-slot');
      if (lSlot) lSlot.innerHTML = '';
    }
  };

  let aqlLotTimer = null;
  ['#aql-lot', '#aql-level', '#aql-type', '#aql-standard'].forEach(sel => {
    const el = body.querySelector(sel);
    el.addEventListener('change', () => { clearTimeout(aqlLotTimer); run(); });
    el.addEventListener('input', () => {
      if (sel === '#aql-lot') {
        clearTimeout(aqlLotTimer);
        if (String(el.value ?? '').trim() === '') return;
        aqlLotTimer = setTimeout(run, 250);
        return;
      }
      run();
    });
  });
  const valSel = body.querySelector('#aql-val');
  if (valSel) {
    valSel.addEventListener('change', run);
    valSel.addEventListener('input', run);
  }
  body.querySelectorAll('.js-aql-d-en').forEach(chk => {
    chk.addEventListener('change', () => {
      localState.aql.defects[Number(chk.dataset.idx)].enabled = chk.checked;
      run();
    });
  });
  body.querySelectorAll('.js-aql-d-val').forEach(sel => {
    sel.addEventListener('change', () => {
      localState.aql.defects[Number(sel.dataset.idx)].aql = parseFloat(sel.value);
      run();
    });
  });
  bindCommonInteractions(body);
  run();
}

// ──────────────────────────────────────────────────────────────
// 6. 개선 효과 A/B 유의성 검정 (2-표본 불량률 / 고장률 MTBF)
// ──────────────────────────────────────────────────────────────
function renderABTest(body, ctx) {
  const unit = ctx.state?.unit || '시간';
  const unitShort = unit === '시간' ? 'h' : unit;
  const s = localState.ab;
  const isProp = s.mode !== 'poisson';

  body.innerHTML = `
    <div class="grid-cols-1-2">
      <div class="glass-card">
        <h3 class="section-title">A/B 개선 효과 유의성 검정</h3>
        <div class="seg-tabs" style="margin:0 0 0.9rem">
          <button type="button" class="seg-btn${isProp ? ' active' : ''}" data-abmode="prop">불량률 (Z / Fisher)</button>
          <button type="button" class="seg-btn${!isProp ? ' active' : ''}" data-abmode="poisson">고장률 / MTBF (Poisson)</button>
        </div>
        ${isProp ? `
          <p class="muted-text" style="font-size:0.76rem;margin:0 0 0.75rem">기존(A)과 개선(B) 공정·설계의 불량 건수 차이를 양측 Fisher's Exact 정확 검정으로 판정합니다 (초대형 표본은 Wald Z 자동 폴백, 참고용 Wald p 병기).</p>
          <div class="grid-2">
            <div>
              ${labelWithHelp('기존(A) 불량 수 x₁', '기존 조건에서 발생한 불량/고장 개수', 'ab-x1')}
              <input type="number" id="ab-x1" value="${s.x1}" min="0" step="1" inputmode="numeric">
            </div>
            <div>
              ${labelWithHelp('기존(A) 표본 수 n₁', '기존 조건 전체 검사/투입 수량', 'ab-n1')}
              <input type="number" id="ab-n1" value="${s.n1}" min="1" step="1" inputmode="numeric">
            </div>
          </div>
          <div class="grid-2" style="margin-top:0.65rem">
            <div>
              ${labelWithHelp('개선(B) 불량 수 x₂', '개선 조건에서 발생한 불량/고장 개수', 'ab-x2')}
              <input type="number" id="ab-x2" value="${s.x2}" min="0" step="1" inputmode="numeric">
            </div>
            <div>
              ${labelWithHelp('개선(B) 표본 수 n₂', '개선 조건 전체 검사/투입 수량', 'ab-n2')}
              <input type="number" id="ab-n2" value="${s.n2}" min="1" step="1" inputmode="numeric">
            </div>
          </div>
        ` : `
          <p class="muted-text" style="font-size:0.76rem;margin:0 0 0.75rem">지수분포(일정 고장률) 가정 하에 기존(A)과 개선(B)의 누적 시험시간 대비 고장률/MTBF 개선 여부를 정확 이항 조건부 검정으로 판정합니다.</p>
          <div class="grid-2">
            <div>
              ${labelWithHelp('기존(A) 고장 수 k₁', '기존 조건 누적 고장 건수', 'ab-k1')}
              <input type="number" id="ab-k1" value="${s.k1}" min="0" step="1" inputmode="numeric">
            </div>
            <div>
              ${labelWithHelp(`기존(A) 누적 시간 T₁ (${unitShort})`, '시료 수 × 시험시간 합계', 'ab-T1')}
              <input type="number" id="ab-T1" value="${s.T1}" min="0.01" step="100" inputmode="decimal">
            </div>
          </div>
          <div class="grid-2" style="margin-top:0.65rem">
            <div>
              ${labelWithHelp('개선(B) 고장 수 k₂', '개선 조건 누적 고장 건수', 'ab-k2')}
              <input type="number" id="ab-k2" value="${s.k2}" min="0" step="1" inputmode="numeric">
            </div>
            <div>
              ${labelWithHelp(`개선(B) 누적 시간 T₂ (${unitShort})`, '시료 수 × 시험시간 합계', 'ab-T2')}
              <input type="number" id="ab-T2" value="${s.T2}" min="0.01" step="100" inputmode="decimal">
            </div>
          </div>
        `}
        <div style="margin-top:0.75rem">
          ${labelWithHelp('신뢰수준 (C)', '양측 유의수준 α = 1 - C 기준으로 판정합니다.', 'ab-conf')}
          <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
            <div class="input-with-unit" style="flex:1;min-width:110px"><input type="number" id="ab-conf" value="${s.conf}" min="50" max="99.9" step="1" inputmode="decimal"><span class="input-unit">%</span></div>
            <div class="guide-conf-chips">
              ${[90, 95, 99].map(cv => `<button type="button" class="guide-conf-chip js-ab-conf-chip${s.conf === cv ? ' active' : ''}" data-abconf="${cv}">${cv}%</button>`).join('')}
            </div>
          </div>
        </div>
        <div id="ab-threshold-hint" class="ab-threshold-hint"></div>
        <div id="ab-error" style="display:none;margin-top:0.75rem"></div>
        <button type="button" id="ab-run" class="btn btn-primary" style="width:100%;margin-top:1rem">유의성 검정 실행</button>
      </div>
      <div id="ab-result" class="glass-card"></div>
    </div>
  `;

  body.querySelectorAll('[data-abmode]').forEach(btn => {
    btn.addEventListener('click', () => {
      body.__reaClearStale?.();
      const confV = parseFloat(body.querySelector('#ab-conf')?.value);
      if (Number.isFinite(confV) && confV >= 50 && confV <= 99.9) localState.ab.conf = confV;
      localState.ab.mode = btn.dataset.abmode;
      renderABTest(body, ctx);
    });
  });

  const fmtP = (p) => (Number.isFinite(p) ? (p < 0.0001 ? '< 0.0001' : p.toFixed(4)) : '—');
  const fmtPEq = (p, prefix = 'p') => (!Number.isFinite(p) ? `${prefix} = —` : (p < 0.0001 ? `${prefix} < 0.0001` : `${prefix} = ${p.toFixed(4)}`));
  const fmtRatio = (v) => (!Number.isFinite(v) ? (v === Infinity ? '∞' : '—') : `${v.toFixed(3)}배`);

  const hintEl = body.querySelector('#ab-threshold-hint');
  const updateThresholdHint = () => {
    if (!hintEl) return;
    const confPct = parseFloat(body.querySelector('#ab-conf')?.value);
    body.querySelectorAll('.js-ab-conf-chip').forEach(ch => {
      ch.classList.toggle('active', Number(ch.dataset.abconf) === confPct);
    });
    if (!Number.isFinite(confPct) || confPct < 50 || confPct >= 100) {
      hintEl.textContent = '신뢰수준(C)은 50% 이상 100% 미만으로 입력하세요.';
      hintEl.classList.add('is-warn');
      return;
    }
    const readOptNum = (sel) => {
      const s = (body.querySelector(sel)?.value ?? '').trim();
      return s === '' ? NaN : Number(s);
    };
    const confidence = confPct / 100;
    try {
      if (localState.ab.mode !== 'poisson') {
        const x1 = readOptNum('#ab-x1');
        const n1 = readOptNum('#ab-n1');
        const n2 = readOptNum('#ab-n2');
        if (!Number.isInteger(x1) || !Number.isInteger(n1) || !Number.isInteger(n2) || n1 < 1 || n2 < 1 || x1 < 0 || x1 > n1) {
          hintEl.textContent = '기존(A) 및 개선 표본 수(n₂)를 입력하면 유의 합격선을 미리 보여줍니다.';
          hintEl.classList.remove('is-warn');
          return;
        }
        const m = findMaxImprovedDefectCount({ x1, n1, n2, confidence });
        if (m.achievable) {
          hintEl.innerHTML = `개선 유의 합격선 (C=${confPct}%): <strong>B 불량 ≤ ${fmtInt(m.maxX2)}개 (≤ ${(m.maxRate * 100).toFixed(2)}%)</strong><br><span class="muted-text" style="font-size:0.72rem">Fisher's Exact 양측 기준 (B가 ${fmtInt(m.maxX2)}개 이하일 때 개선 입증)</span>`;
          hintEl.classList.remove('is-warn');
        } else if (m.reason === 'insufficient_sample') {
          hintEl.innerHTML = `⚠ 현재 표본(n₂=${fmtInt(n2)})으로는 <strong>불량 0개여도 개선 입증 불가</strong> (${fmtPEq(m.pAtZero)}) — 시료수를 늘려 주세요.`;
          hintEl.classList.add('is-warn');
        } else {
          hintEl.textContent = '기존(A) 불량이 0개이므로 불량률 감소 입증이 불가능합니다.';
          hintEl.classList.add('is-warn');
        }
      } else {
        const k1 = readOptNum('#ab-k1');
        const T1 = readOptNum('#ab-T1');
        const T2 = readOptNum('#ab-T2');
        if (!Number.isInteger(k1) || k1 < 0 || !Number.isFinite(T1) || T1 <= 0 || !Number.isFinite(T2) || T2 <= 0) {
          hintEl.textContent = '기존(A) 및 개선 누적 시간(T₂)을 입력하면 유의 합격선을 미리 보여줍니다.';
          hintEl.classList.remove('is-warn');
          return;
        }
        const m = findMaxImprovedFailureCount({ k1, T1, T2, confidence });
        if (m.achievable) {
          const mtbfStr = Number.isFinite(m.minMtbf) ? `${fmtInt(m.minMtbf)} ${unitShort}` : '∞';
          hintEl.innerHTML = `MTBF 개선 유의 합격선 (C=${confPct}%): <strong>B 고장 ≤ ${fmtInt(m.maxK2)}건</strong> (MTBF ≥ ${mtbfStr})`;
          hintEl.classList.remove('is-warn');
        } else if (m.reason === 'insufficient_exposure') {
          hintEl.innerHTML = `⚠ 현재 누적 시간(T₂=${fmtInt(T2)}${unitShort})으로는 <strong>고장 0건여도 개선 입증 불가</strong> (${fmtPEq(m.pAtZero)}) — 시험시간·시료를 늘려 주세요.`;
          hintEl.classList.add('is-warn');
        } else {
          hintEl.textContent = '기존(A) 고장이 0건이므로 고장률 감소 입증이 불가능합니다.';
          hintEl.classList.add('is-warn');
        }
      }
    } catch {
      hintEl.textContent = '';
      hintEl.classList.remove('is-warn');
    }
  };
  body.querySelectorAll('.js-ab-conf-chip').forEach(ch => {
    ch.addEventListener('click', () => {
      const confEl = body.querySelector('#ab-conf');
      if (confEl) {
        confEl.value = ch.dataset.abconf;
        confEl.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
  });

  const run = (autoScroll = false) => {
    const errEl = body.querySelector('#ab-error');
    const resEl = body.querySelector('#ab-result');
    clearInlineError(errEl);
    try {
      const confPct = parseFloat(body.querySelector('#ab-conf').value);
      if (!Number.isFinite(confPct) || confPct < 50 || confPct >= 100) {
        throw new Error('신뢰수준(C)은 50% 이상 100% 미만이어야 합니다.');
      }
      const confidence = confPct / 100;

      if (localState.ab.mode !== 'poisson') {
        const x1 = parseStrictNonNegInt(body.querySelector('#ab-x1')?.value, '기존(A) 불량 수');
        const n1 = parseStrictNonNegInt(body.querySelector('#ab-n1')?.value, '기존(A) 표본 수');
        const x2 = parseStrictNonNegInt(body.querySelector('#ab-x2')?.value, '개선(B) 불량 수');
        const n2 = parseStrictNonNegInt(body.querySelector('#ab-n2')?.value, '개선(B) 표본 수');
        if (n1 < 1 || n2 < 1) throw new Error('표본 수(n₁, n₂)는 1 이상의 정수여야 합니다.');
        if (x1 > n1 || x2 > n2) throw new Error('불량 수(x₁, x₂)는 해당 표본 수(n₁, n₂) 이하여야 합니다.');
        const r = compareTwoProportions({ x1, n1, x2, n2, confidence });
        const maxInfo = findMaxImprovedDefectCount({ x1: r.x1, n1: r.n1, n2: r.n2, confidence });
        Object.assign(localState.ab, { conf: confPct, x1: r.x1, n1: r.n1, x2: r.x2, n2: r.n2 });
        const verdictBadge = r.verdict === 'improved'
          ? '<span class="goal-badge goal-pass">✓ 개선 입증 (B &lt; A)</span>'
          : r.verdict === 'worsened'
          ? '<span class="goal-badge goal-fail">✕ 오히려 악화 (B &gt; A)</span>'
          : '<span class="goal-badge goal-warn">△ 차이 미입증 (우연 범위)</span>';
        const mainMethod = r.methodUsed === 'fisher_exact' ? "Fisher's Exact (양측 정확)" : 'Wald Z (초대형 표본 폴백)';
        const verdictBanner = r.verdict === 'improved'
          ? `<div class="info-box ok" style="margin-bottom:0.75rem"><div><strong>✓ 통계적 개선 입증</strong> — 개선(B) 불량 <strong>${fmtInt(r.x2)}개</strong>가 유의 합격선(≤ ${fmtInt(maxInfo.maxX2)}개, ≤ ${(maxInfo.maxRate * 100).toFixed(2)}%) 이하입니다.${maxInfo.maxX2 - r.x2 > 0 ? ` (여유 ${fmtInt(maxInfo.maxX2 - r.x2)}개)` : ''}</div></div>`
          : r.verdict === 'worsened'
          ? `<div class="info-box danger" style="margin-bottom:0.75rem"><div><strong>✕ 통계적 악화 유의</strong> — 개선(B) 불량률(${(r.p2 * 100).toFixed(2)}%)이 기존(A)(${(r.p1 * 100).toFixed(2)}%)보다 유의하게 높습니다.</div></div>`
          : `<div class="info-box warning" style="margin-bottom:0.75rem"><div><strong>△ 아직 판단 보류</strong> — ${maxInfo.achievable ? `개선으로 인정받으려면 B 불량 <strong>≤ ${fmtInt(maxInfo.maxX2)}개 (≤ ${(maxInfo.maxRate * 100).toFixed(2)}%)</strong> 이하여야 합니다 (현재 ${fmtInt(r.x2)}개, +${fmtInt(r.x2 - maxInfo.maxX2)}개 초과).` : maxInfo.reason === 'insufficient_sample' ? `현재 표본(n₂=${fmtInt(r.n2)})으로는 <strong>불량 0개여도 유의 입증 불가</strong> (${fmtPEq(maxInfo.pAtZero)})하므로 시료수를 늘려 주세요.` : '기존(A) 불량이 0개여서 감소 입증이 불가능합니다.'}</div></div>`;
        const headline = r.verdict === 'improved'
          ? `개선(B) 불량률(${(r.p2 * 100).toFixed(2)}%)이 기존(A)(${(r.p1 * 100).toFixed(2)}%) 대비 ${Math.abs(r.reductionPct ?? 0).toFixed(1)}% 유의하게 감소했습니다 (${fmtPEq(r.pValue)}).`
          : r.verdict === 'worsened'
          ? `개선(B) 불량률(${(r.p2 * 100).toFixed(2)}%)이 기존(A)(${(r.p1 * 100).toFixed(2)}%)보다 유의하게 높습니다 (${fmtPEq(r.pValue)}).`
          : `불량률 차이(${(r.diff * 100).toFixed(2)}%p)는 신뢰수준 ${confPct}%에서 통계적으로 유의하지 않습니다 (${fmtPEq(r.pValue)}).`;
        const formulaHtml = formulaStep('2-표본 불량률 Z-검정 & Fisher 초기하 정확 검정', `Z = \\frac{\\hat{p}_2 - \\hat{p}_1}{\\sqrt{\\hat{p}(1-\\hat{p})(\\frac{1}{n_1}+\\frac{1}{n_2})}}, \\quad \\hat{p} = \\frac{x_1+x_2}{n_1+n_2}`);
        const powerLine = (!r.significant && Number.isFinite(r.observedPower))
          ? `현재 표본의 검정력(차이를 잡아낼 힘)은 약 ${(r.observedPower * 100).toFixed(0)}%입니다.${r.nPerGroupFor80 ? ` 이 정도 차이를 확실히 입증(80% 검정력)하려면 그룹당 약 ${fmtInt(r.nPerGroupFor80)}개 이상이 필요합니다.` : ''}`
          : '';
        const abRisks = [{
          level: 'ok',
          title: r.methodUsed === 'fisher_exact' ? "Fisher's Exact 정확 검정 주 판정" : '초대형 표본 Wald Z 폴백',
          detail: r.methodUsed === 'fisher_exact'
            ? `상용(Minitab/JMP) 보수적 기준에 따라 표본 크기와 무관하게 양측 Fisher's Exact를 주 판정으로 사용했습니다 (참고 Wald ${fmtPEq(r.pWald, 'p')}).`
            : `초기하 지지집합이 50,000을 초과하여 대표본 Wald Z로 자동 폴백했습니다.`,
        }];
        if (!r.significant && Number.isFinite(r.observedPower) && r.observedPower < 0.8) {
          abRisks.push({
            level: 'warning',
            title: `표본 부족 가능성 — 검정력 ${(r.observedPower * 100).toFixed(0)}%`,
            detail: r.nPerGroupFor80
              ? `80% 검정력으로 현재 수준 차이를 검증하려면 그룹당 약 ${fmtInt(r.nPerGroupFor80)}개 이상을 권장합니다.`
              : '표본을 늘리면 실제 개선 여부를 더 확실히 판정할 수 있습니다.',
          });
        }
        const abImplications = [
          ...(maxInfo.achievable ? [`개선 유의 합격선(C=${confPct}%): B 불량 ≤ ${fmtInt(maxInfo.maxX2)}개 (≤ ${(maxInfo.maxRate * 100).toFixed(2)}%, 경계 ${fmtPEq(maxInfo.pAtMax)}).`] : []),
          `차이(B−A) = ${(r.diff * 100).toFixed(2)}%p (Newcombe-Wilson ${confPct}% Score CI: ${(r.diffCI[0] * 100).toFixed(2)}%p ~ ${(r.diffCI[1] * 100).toFixed(2)}%p).`,
          `Fisher's Exact 양측 ${fmtPEq(r.pFisher)} / Wald Z = ${r.zStat.toFixed(3)} (${fmtPEq(r.pWald)}). 최소 기대빈도 = ${r.minExpected.toFixed(2)}.`,
          ...(powerLine ? [powerLine] : []),
        ];
        resEl.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.65rem">
              <h3 class="section-title" style="margin:0">2-표본 불량률 검정 결과</h3>
              ${verdictBadge}
            </div>
            ${verdictBanner}
            ${renderMetricStrip([
              { label: '기존(A) 불량률', value: `${(r.p1 * 100).toFixed(2)}%`, sub: `${r.x1} / ${r.n1}` },
              { label: '개선(B) 불량률', value: `${(r.p2 * 100).toFixed(2)}%`, sub: `${r.x2} / ${r.n2}${maxInfo.achievable ? ` (기준 ≤${maxInfo.maxX2})` : ''}`, tone: r.verdict === 'improved' ? 'success' : (r.verdict === 'worsened' ? 'danger' : undefined) },
              { label: `주 판정 p-value`, value: fmtP(r.pValue), sub: mainMethod, tone: r.significant ? 'accent' : 'warning' },
              { label: '상대 위험 (p₂/p₁)', value: r.relRisk !== null ? `${r.relRisk.toFixed(2)}배` : '—', sub: r.reductionPct !== null ? `감소율 ${r.reductionPct.toFixed(1)}%` : '' },
            ])}
            ${renderInsightCard({
              headline,
              implications: abImplications,
              risks: abRisks,
              reportText: `[A/B 불량률 유의성 검정] ${headline} | A=${r.x1}/${r.n1} (${(r.p1 * 100).toFixed(2)}%), B=${r.x2}/${r.n2} (${(r.p2 * 100).toFixed(2)}%), ${fmtPEq(r.pFisher, 'Fisher p')}, ${fmtPEq(r.pWald, 'Wald p')}`,
            }, 'ab-prop')}
            <div class="table-wrapper" style="margin-top:0.8rem">
              <table class="compact-ci-table" data-export-table="planning-ab-test.csv">
                <thead><tr><th>구분</th><th>불량/표본</th><th>불량률</th><th>차이(B-A)</th><th>Fisher p</th><th>Wald p</th><th>판정</th></tr></thead>
                <tbody><tr>
                  <td>비교</td><td>${r.x1}/${r.n1} vs ${r.x2}/${r.n2}</td>
                  <td>${(r.p1 * 100).toFixed(2)}% vs ${(r.p2 * 100).toFixed(2)}%</td>
                  <td>${(r.diff * 100).toFixed(2)}%p</td>
                  <td>${fmtP(r.pFisher)}</td><td>${fmtP(r.pWald)}</td>
                  <td>${r.significant ? (r.diff < 0 ? '개선' : '악화') : '유의차 없음'}</td>
                </tr></tbody>
              </table>
            </div>
            <details class="accordion-details js-katex-accordion" style="margin-top:0.85rem">
              <summary class="accordion-summary">검정 수식 보기 (KaTeX)</summary>
              <div class="accordion-content"><div class="formula-section">${formulaHtml}</div></div>
            </details>
        `;
      } else {
        const readReqNum = (sel, label) => {
          const raw = body.querySelector(sel)?.value?.trim() ?? '';
          if (raw === '') throw new Error(`${label} 값을 입력해 주세요.`);
          const num = Number(raw);
          if (!Number.isFinite(num) || num <= 0) throw new Error(`${label} 값은 0보다 커야 합니다.`);
          return num;
        };
        const k1 = parseStrictNonNegInt(body.querySelector('#ab-k1')?.value, '기존(A) 고장 수');
        const T1 = readReqNum('#ab-T1', '기존(A) 누적 시간');
        const k2 = parseStrictNonNegInt(body.querySelector('#ab-k2')?.value, '개선(B) 고장 수');
        const T2 = readReqNum('#ab-T2', '개선(B) 누적 시간');
        const r = compareTwoPoissonRates({ k1, T1, k2, T2, confidence });
        const maxP = findMaxImprovedFailureCount({ k1: r.k1, T1, T2, confidence });
        Object.assign(localState.ab, { conf: confPct, k1: r.k1, T1, k2: r.k2, T2 });
        const verdictBadge = r.verdict === 'improved'
          ? '<span class="goal-badge goal-pass">✓ MTBF 개선 입증 (λ₂ &lt; λ₁)</span>'
          : r.verdict === 'worsened'
          ? '<span class="goal-badge goal-fail">✕ 고장률 악화 유의 (λ₂ &gt; λ₁)</span>'
          : '<span class="goal-badge goal-warn">△ 차이 미입증 (우연 범위)</span>';
        const fmtMtbf = (v) => (Number.isFinite(v) ? `${fmtInt(v)} ${unitShort}` : `∞ (0건)`);
        const isHourUnit = unit === '시간';
        const fmtRate = (lambda) => isHourUnit ? `${(lambda * 1e9).toFixed(0)} FIT` : `${(lambda * 1e6).toFixed(2)}건/10⁶${unitShort}`;
        const pVerdictBanner = r.verdict === 'improved'
          ? `<div class="info-box ok" style="margin-bottom:0.75rem"><div><strong>✓ MTBF 개선 입증</strong> — 개선(B) 고장 <strong>${fmtInt(k2)}건</strong>이 유의 합격선(≤ ${fmtInt(maxP.maxK2)}건) 이하입니다.${maxP.maxK2 - k2 > 0 ? ` (여유 ${fmtInt(maxP.maxK2 - k2)}건)` : ''}</div></div>`
          : r.verdict === 'worsened'
          ? `<div class="info-box danger" style="margin-bottom:0.75rem"><div><strong>✕ 고장률 악화 유의</strong> — 개선(B) 고장률이 기존(A)보다 유의하게 높습니다.</div></div>`
          : `<div class="info-box warning" style="margin-bottom:0.75rem"><div><strong>△ 아직 판단 보류</strong> — ${maxP.achievable ? `개선으로 인정받으려면 B 고장 <strong>≤ ${fmtInt(maxP.maxK2)}건</strong> 이하(MTBF ≥ ${fmtMtbf(maxP.minMtbf)})여야 합니다 (현재 ${fmtInt(k2)}건, +${fmtInt(k2 - maxP.maxK2)}건 초과).` : maxP.reason === 'insufficient_exposure' ? `현재 누적 시간(T₂=${fmtInt(T2)}${unitShort})으로는 <strong>고장 0건이어도 유의 입증 불가</strong> (${fmtPEq(maxP.pAtZero)})하므로 시험시간·시료를 늘려 주세요.` : '기존(A) 고장이 0건이어서 감소 입증이 불가능합니다.'}</div></div>`;
        const headline = r.verdict === 'improved'
          ? `개선(B) 고장률(${fmtRate(r.rate2)})이 기존(A)(${fmtRate(r.rate1)}) 대비 유의하게 낮습니다 (${fmtPEq(r.pExact, 'Exact p')}).`
          : r.verdict === 'worsened'
          ? `개선(B) 고장률(${fmtRate(r.rate2)})이 기존(A)(${fmtRate(r.rate1)})보다 유의하게 높습니다 (${fmtPEq(r.pExact, 'Exact p')}).`
          : `두 조건의 고장률/MTBF 차이는 신뢰수준 ${confPct}%에서 통계적으로 유의하지 않습니다 (${fmtPEq(r.pExact, 'Exact p')}).`;
        const formulaHtml = formulaStep('2-표본 포아송 고장률 조건부 정확 이항 검정', `k_2 \\mid (k_1+k_2=K) \\sim \\text{Binomial}\\!\\left(K,\\; \\pi_0 = \\frac{T_2}{T_1+T_2}\\right)`);
        resEl.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.65rem">
              <h3 class="section-title" style="margin:0">2-표본 고장률 / MTBF 검정 결과</h3>
              ${verdictBadge}
            </div>
            ${pVerdictBanner}
            ${renderMetricStrip([
              { label: '기존(A) MTBF', value: fmtMtbf(r.mtbf1), sub: `${r.k1}건 / ${fmtInt(r.T1)}${unitShort}` },
              { label: '개선(B) MTBF', value: fmtMtbf(r.mtbf2), sub: `${r.k2}건 / ${fmtInt(r.T2)}${unitShort}${maxP.achievable ? ` (기준 ≤${maxP.maxK2})` : ''}`, tone: r.verdict === 'improved' ? 'success' : (r.verdict === 'worsened' ? 'danger' : undefined) },
              { label: '조건부 정확 p-value', value: fmtP(r.pExact), sub: fmtPEq(r.pWald, 'Wald p'), tone: r.significant ? 'accent' : 'warning' },
              { label: 'MTBF 배수 (B/A)', value: fmtRatio(r.mtbfRatio), sub: `${confPct}% CI: ${fmtRatio(r.mtbfRatioCI[0])} ~ ${fmtRatio(r.mtbfRatioCI[1])}` },
            ])}
            ${renderInsightCard({
              headline,
              implications: [
                ...(maxP.achievable ? [`MTBF 개선 유의 합격선(C=${confPct}%): B 고장 ≤ ${fmtInt(maxP.maxK2)}건 (MTBF ≥ ${fmtMtbf(maxP.minMtbf)}, 경계 ${fmtPEq(maxP.pAtMax)}).`] : []),
                `고장률 비(λ₂/λ₁) = ${fmtRatio(r.rateRatio)} (정확 Clopper-Pearson ${confPct}% CI: ${fmtRatio(r.rateRatioCI[0])} ~ ${fmtRatio(r.rateRatioCI[1])}).`,
                `지수분포(형상모수 β=1, 일정 고장률) 가정 기반이므로 마모고장형(β>1) 데이터는 수명 분석의 '다중 그룹 비교(Log-Rank/LRT)'를 사용하세요.`,
              ],
              risks: [{ level: 'info', title: '일정 고장률(지수분포) 가정', detail: '마모 또는 초기결함이 지배적인 제품은 시간 노출(T₁, T₂)만으로 비교하면 왜곡될 수 있습니다.' }],
              reportText: `[A/B 고장률(MTBF) 유의성 검정] ${headline} | A=${r.k1}F/${fmtInt(r.T1)}${unitShort}, B=${r.k2}F/${fmtInt(r.T2)}${unitShort}, ${fmtPEq(r.pExact, 'Exact p')}, λ2/λ1=${fmtRatio(r.rateRatio)}`,
            }, 'ab-poisson')}
            <div class="table-wrapper" style="margin-top:0.8rem">
              <table class="compact-ci-table" data-export-table="planning-ab-test.csv">
                <thead><tr><th>구분</th><th>고장/누적시간</th><th>MTBF (A vs B)</th><th>MTBF 배수 (B/A)</th><th>정확 p</th><th>Wald p</th><th>판정</th></tr></thead>
                <tbody><tr>
                  <td>비교</td><td>${r.k1}/${fmtInt(r.T1)} vs ${r.k2}/${fmtInt(r.T2)}</td>
                  <td>${fmtMtbf(r.mtbf1)} vs ${fmtMtbf(r.mtbf2)}</td>
                  <td>${fmtRatio(r.mtbfRatio)}</td>
                  <td>${fmtP(r.pExact)}</td><td>${fmtP(r.pWald)}</td>
                  <td>${r.significant ? (r.rate2 < r.rate1 ? '개선' : '악화') : '유의차 없음'}</td>
                </tr></tbody>
              </table>
            </div>
            <details class="accordion-details js-katex-accordion" style="margin-top:0.85rem">
              <summary class="accordion-summary">검정 수식 보기 (KaTeX)</summary>
              <div class="accordion-content"><div class="formula-section">${formulaHtml}</div></div>
            </details>
        `;
      }
      bindCommonInteractions(resEl);
      body.__reaClearStale?.();
      if (autoScroll) scrollToResultOnMobile(resEl);
    } catch (e) {
      renderInlineError(errEl, e.message);
      renderErrorPlaceholder(resEl, e.message);
    }
  };

  const abRunBtn = body.querySelector('#ab-run');
  abRunBtn.addEventListener('click', () => run(true));
  bindStaleResultGuard(body, '#ab-run', '#ab-result');
  body.querySelectorAll('input, select').forEach(el => {
    el.addEventListener('input', updateThresholdHint);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        abRunBtn.click();
      }
    });
  });
  bindCommonInteractions(body);
  updateThresholdHint();
  run(false);
}
