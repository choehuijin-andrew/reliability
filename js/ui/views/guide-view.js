/**
 * guide-view.js — 첫 화면(모듈 선택 · 시료수/가속시험 퀵 계산기)
 */

import { DECISION_STEPS } from '../../insights/advisor.js';
import { calculateBinomialSampleSize, calculateWeibullBxSampleSize } from '../../engines/sample-planning.js';
import { computeAF, designTest } from '../../engines/acceleration.js';
import {
  escHtml,
  fmtInt,
  fmtNum,
  formatAFTranslation,
  bindCommonInteractions,
} from '../components.js';

const TAB_LABELS = {
  planning: '시료수 계획',
  acceleration: '가속 시험 · ALT',
  analysis: '수명 분석',
  warranty: 'Warranty 분석',
  degradation: '열화 / ADT',
  system: '시스템 · 성장',
};

const guideState = {
  stepId: 'design',
  choiceId: 'sr',
  sampleTab: 'sr',      // 'sr' | 'wbx'
  accTab: 'arrhenius',  // 'arrhenius' | 'peck' | 'coffin_manson'
  srConf: 90,
  srRel: 90,
  srC: 0,
  wbxBeta: 2,
  wbxLife: 20000,
  wbxTime: 10000,
  wbxBx: 10,
  wbxConf: 90,
  wbxC: 0,
  afEa: 0.7,
  afTu: 55,
  afTs: 125,
  pkEa: 0.7,
  pkN: 3.0,
  pkTu: 55,
  pkRhU: 60,
  pkTs: 85,
  pkRhS: 85,
  cmM: 1.9,
  cmDtU: 20,
  cmDtS: 100,
  accGoal: 'test_time', // 'test_time' | 'sample_size' | 'life'
  accBeta: 1.5,
  accBx: 10,
  accConf: 90,
  accTargetLife: 20000,
  accNSample: 10,
  accTestTime: 500,
  accAdvOpen: true,
};

const CHOICE_ICONS = {
  sr: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 1.5l5.2 2v4.1c0 3.2-2.2 5.7-5.2 6.9-3-1.2-5.2-3.7-5.2-6.9V3.5L8 1.5z"/><path d="M5.8 8.1l1.5 1.5 3-3.2"/></svg>',
  wbx: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 13.5h12"/><path d="M2.5 12c2.2 0 3.6-2 5.2-5s3-4.5 5.8-4.5"/><circle cx="7.7" cy="7" r="1.2"/></svg>',
  acc_design: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.1 1.5L3.5 9h4.1l-.7 5.5 5.6-7.5H8.4l.7-5.5z"/></svg>',
  aql: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 6.5h12M6 6.5v7M10 6.5v7"/></svg>',
  life_single: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 2.5v11h11"/><path d="M4.5 11L12.5 4"/><circle cx="6.2" cy="9.6" r="0.9"/><circle cx="9.2" cy="6.8" r="0.9"/></svg>',
  life_group: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 2.5v11h11"/><path d="M4 11.2L11.5 5.5"/><path d="M4.5 8.8L12.5 3.2" stroke-dasharray="2 1.8"/></svg>',
  alt_mle: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 2.5v11h11"/><path d="M4.5 4.2l8.5 7.3"/><circle cx="5.8" cy="5.3" r="0.9"/><circle cx="9.2" cy="8.2" r="0.9"/><circle cx="12" cy="10.6" r="0.9"/></svg>',
  burnin: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3.5c1.1 5.4 2.7 7.6 5.5 7.6h3c1.6 0 2.7-1.4 3.5-4.6"/><path d="M5.5 2.5v11" stroke-dasharray="1.8 1.8"/></svg>',
  deg_general: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 2.5v11h11"/><path d="M3.5 11.5l3.2-2.2 2.8-2.8 3.5-2.5"/><path d="M2.5 4.2h11" stroke-dasharray="2 1.8"/></svg>',
  deg_adt: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 2.5v11h11"/><path d="M3.5 11.8l9-8.3"/><path d="M3.5 12.2l9-5" opacity="0.6"/><path d="M3.5 12.5l9-2.2" opacity="0.4"/></svg>',
  deg_dest: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 2.5v11h11"/><path d="M3.5 5.2c3.5 0.6 6.2 2.4 9.5 6.3"/><circle cx="5" cy="4.2" r="0.8"/><circle cx="8" cy="7.6" r="0.8"/><circle cx="11.2" cy="9.2" r="0.8"/></svg>',
  warranty: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5h11v10h-11z"/><path d="M2.5 6.8h11M2.5 10.1h7.5M6.2 3.5v10M9.9 3.5v6.6"/></svg>',
  rbd: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.8" y="6" width="3.8" height="4" rx="0.8"/><rect x="9.2" y="2.4" width="4.4" height="3.6" rx="0.8"/><rect x="9.2" y="10" width="4.4" height="3.6" rx="0.8"/><path d="M5.6 8h1.8M7.4 4.2v7.6M7.4 4.2h1.8M7.4 11.8h1.8"/></svg>',
  growth: '<svg class="guide-choice-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 2.5v11h11"/><path d="M3.5 11.5h2.3V9.3h2.4V7h2.4V4.5h2.4"/></svg>',
};

const CHOICE_PREVIEWS = {
  sr: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M10 10c12 1 18 11 26 17s13 5 20 5.5" stroke="var(--accent-color)" stroke-width="1.8" stroke-linecap="round"/><path d="M8 14h48" stroke="var(--text-muted)" stroke-opacity="0.55" stroke-width="1" stroke-dasharray="2.5 2.5"/><circle cx="24" cy="14" r="2.3" fill="var(--accent-color)"/></svg>',
  wbx: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M12 8c3 14 11 20 22 22.5s16 2 22 2.2" stroke="var(--accent-color)" stroke-width="1.8" stroke-linecap="round"/><circle cx="29" cy="24.5" r="2.6" fill="var(--warning)"/></svg>',
  acc_design: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M10 31c15-1 26-6 35-14 4-3.5 7-7 10-10" stroke="var(--accent-color)" stroke-width="1.8" stroke-linecap="round"/><circle cx="42" cy="19.5" r="2.6" fill="var(--accent-color)"/></svg>',
  aql: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><rect x="9" y="8" width="46" height="24" rx="2.5" stroke="var(--text-muted)" stroke-opacity="0.45" stroke-width="1.2"/><path d="M9 15.5h46M24 15.5V32M40 15.5V32" stroke="var(--text-muted)" stroke-opacity="0.3" stroke-width="1"/><rect x="26" y="18.5" width="12" height="5" rx="1" fill="var(--accent-color)" fill-opacity="0.75"/><rect x="42" y="25" width="10" height="4" rx="1" fill="var(--warning)" fill-opacity="0.75"/></svg>',
  life_single: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M12 31L54 9" stroke="var(--accent-color)" stroke-width="1.8" stroke-linecap="round"/><path d="M12 27.5L51 7M15 33L56 12" stroke="var(--text-muted)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="2.5 2"/><circle cx="22" cy="25.8" r="1.9" fill="var(--accent-color)"/><circle cx="34" cy="19.5" r="1.9" fill="var(--accent-color)"/><circle cx="44" cy="14.2" r="1.9" fill="var(--accent-color)"/></svg>',
  life_group: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M12 29L48 10" stroke="var(--accent-color)" stroke-width="1.8" stroke-linecap="round"/><path d="M16 32L55 15" stroke="var(--warning)" stroke-width="1.6" stroke-dasharray="3 2" stroke-linecap="round"/><circle cx="25" cy="22.1" r="1.7" fill="var(--accent-color)"/><circle cx="40" cy="21.5" r="1.7" fill="var(--warning)"/></svg>',
  alt_mle: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M14 11l32 16" stroke="var(--accent-color)" stroke-width="1.8" stroke-linecap="round"/><path d="M46 27l9 4.5" stroke="var(--accent-color)" stroke-width="1.5" stroke-dasharray="2.5 2"/><circle cx="20" cy="14" r="1.8" fill="var(--text-muted)"/><circle cx="31" cy="19.5" r="1.8" fill="var(--text-muted)"/><path d="M55 29l2.4 4.2h-4.8z" fill="var(--warning)"/></svg>',
  burnin: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M11 9c4 14 12 20 26 21.5 9 1 14-1.5 19-6" stroke="var(--accent-color)" stroke-width="1.8" stroke-linecap="round"/><path d="M27 7v27" stroke="var(--warning)" stroke-width="1.2" stroke-dasharray="2.5 2"/><circle cx="27" cy="26.3" r="2.3" fill="var(--warning)"/></svg>',
  deg_general: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M8 12h50" stroke="var(--text-muted)" stroke-opacity="0.6" stroke-width="1.1" stroke-dasharray="3 2.5"/><path d="M11 30l14-6 14-6.5 15-8" stroke="var(--accent-color)" stroke-width="1.6" stroke-linecap="round"/><path d="M11 32l14-4.5 14-5.5 15-6.5" stroke="var(--accent-color)" stroke-opacity="0.45" stroke-width="1.3" stroke-linecap="round"/></svg>',
  deg_adt: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M10 31l36-22" stroke="var(--accent-color)" stroke-width="1.8" stroke-linecap="round"/><path d="M10 31.5l44-15" stroke="var(--text-muted)" stroke-opacity="0.65" stroke-width="1.3" stroke-linecap="round"/><path d="M10 32l44-7.5" stroke="var(--warning)" stroke-opacity="0.8" stroke-width="1.3" stroke-dasharray="2.5 2"/></svg>',
  deg_dest: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M10 10c16 2 30 9 45 20" stroke="var(--accent-color)" stroke-width="1.8" stroke-linecap="round"/><path d="M10 14c16 2 30 9 45 19" stroke="var(--accent-color)" stroke-opacity="0.35" stroke-width="1" stroke-dasharray="2 2"/><path d="M8 26h50" stroke="var(--warning)" stroke-width="1.1" stroke-dasharray="3 2"/><circle cx="19" cy="11.5" r="1.6" fill="var(--text-muted)"/><circle cx="34" cy="17.8" r="1.6" fill="var(--text-muted)"/><circle cx="47" cy="24.2" r="1.6" fill="var(--text-muted)"/></svg>',
  warranty: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M10 30h8v-4h8v-4h8v-5h8v-5h12" stroke="var(--accent-color)" stroke-width="1.7" stroke-linejoin="round"/><path d="M34 17L54 7.5v13L34 22z" fill="var(--accent-color)" fill-opacity="0.16"/><path d="M34 19l20-8.5" stroke="var(--warning)" stroke-width="1.2" stroke-dasharray="2.5 2"/></svg>',
  rbd: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M6 20h6M26 20h6M32 12v16M32 12h6M32 28h6M50 12h4v16h-4M54 20h4" stroke="var(--text-muted)" stroke-opacity="0.7" stroke-width="1.2" stroke-linecap="round"/><rect x="12" y="15" width="14" height="10" rx="2" stroke="var(--accent-color)" stroke-width="1.5" fill="var(--accent-color)" fill-opacity="0.14"/><rect x="38" y="7" width="12" height="10" rx="2" stroke="var(--warning)" stroke-width="1.4" fill="var(--warning)" fill-opacity="0.14"/><rect x="38" y="23" width="12" height="10" rx="2" stroke="var(--accent-color)" stroke-width="1.4"/></svg>',
  growth: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M8 6v28h50" stroke="var(--text-muted)" stroke-opacity="0.35" stroke-width="1.2"/><path d="M10 31l16-8.5 16-7 13-5.5" stroke="var(--accent-color)" stroke-width="1.8" stroke-linecap="round"/><path d="M10 31h10v-5h9v-4h10v-5h11" stroke="var(--text-muted)" stroke-opacity="0.55" stroke-width="1.2" stroke-linejoin="round"/><path d="M8 13h50" stroke="var(--warning)" stroke-width="1" stroke-dasharray="2.5 2"/></svg>',
};

function renderChoiceBtnHtml(c, isActive) {
  return `<button type="button" class="guide-choice-btn${isActive ? ' active' : ''}" data-choice="${escHtml(c.id)}">
    ${CHOICE_ICONS[c.id] || ''}
    <div class="guide-choice-text">
      <strong>${escHtml(c.label)}</strong>
      <span>${escHtml(c.subLabel)}</span>
    </div>
  </button>`;
}

function readResumeDraft() {
  try {
    const raw = localStorage.getItem('rea-autodraft-v2');
    if (!raw) return null;
    const data = JSON.parse(raw);
    const hash = typeof data?.hash === 'string' ? data.hash.trim() : '';
    if (!hash || hash === '#guide' || !hash.startsWith('#')) return null;
    const [tabRaw, subTab] = hash.slice(1).split('/');
    if (!TAB_LABELS[tabRaw]) return null;
    return { tab: tabRaw, subTab: subTab || null, label: TAB_LABELS[tabRaw] };
  } catch {
    return null;
  }
}

function getActiveStepAndChoice() {
  const step = DECISION_STEPS.find(s => s.id === guideState.stepId) || DECISION_STEPS[0];
  const choice = step.choices.find(c => c.id === guideState.choiceId) || step.choices[0];
  guideState.stepId = step.id;
  guideState.choiceId = choice.id;
  return { step, choice };
}

function fmtAF(afVal) {
  if (!Number.isFinite(afVal)) return '—';
  if (afVal >= 1e6) return `${afVal.toExponential(2)}×`;
  return `${afVal.toLocaleString('ko-KR', { maximumFractionDigits: afVal >= 100 ? 1 : 2 })}×`;
}

function renderRxCardHtml(choice) {
  const linksHtml = Array.isArray(choice.quickLinks) && choice.quickLinks.length > 0
    ? `<div class="guide-rx-links">
        ${choice.quickLinks.map(lk => `
          <button type="button" class="guide-link-btn js-go"
            data-tab="${escHtml(lk.tab || choice.tab)}"
            data-subtab="${escHtml(lk.subTab || choice.subTab || '')}"
            data-model="${escHtml(lk.model || '')}"
            data-inputtype="${escHtml(lk.inputType || '')}">${escHtml(lk.label)}</button>`).join('')}
      </div>`
    : '';
  return `
    <div class="guide-rx-head">
      <div class="guide-rx-head-main">
        <span class="badge-chip">${escHtml(choice.badge)}</span>
        <h3 class="guide-rx-title">${escHtml(choice.label)}</h3>
      </div>
      <div class="guide-rx-preview" aria-hidden="true">${CHOICE_PREVIEWS[choice.id] || ''}</div>
    </div>
    <p class="guide-rx-why">${escHtml(choice.why)}</p>
    <div class="guide-rx-meta">
      <div class="guide-rx-meta-row"><strong>입력</strong><span>${escHtml(choice.need)}</span></div>
      <div class="guide-rx-meta-row"><strong>결과</strong><span>${escHtml(choice.output)}</span></div>
    </div>
    ${linksHtml}
    <button type="button" class="btn btn-primary guide-rx-cta js-go"
      data-tab="${escHtml(choice.tab)}"
      data-subtab="${escHtml(choice.subTab || '')}"
      data-model="${escHtml(choice.model || '')}"
      data-inputtype="${escHtml(choice.inputType || '')}">
      시작하기 →
    </button>
  `;
}

function renderSampleCalcBody(unit = '시간') {
  const unitShort = unit === '시간' ? 'h' : unit;
  if (guideState.sampleTab === 'wbx') {
    let n = -1;
    let msg = '';
    try {
      const res = calculateWeibullBxSampleSize({
        beta: guideState.wbxBeta,
        targetBxLife: guideState.wbxLife,
        bxPercent: guideState.wbxBx,
        testTime: guideState.wbxTime,
        confidence: guideState.wbxConf / 100,
        allowedFailures: guideState.wbxC,
        testType: 'type1_binomial',
      });
      n = res.n;
      msg = n > 0
        ? `B${guideState.wbxBx}=${fmtInt(guideState.wbxLife)}${unitShort} · t=${fmtInt(guideState.wbxTime)}${unitShort} · β=${guideState.wbxBeta}`
        : '탐색 한도(100,000개) 초과';
    } catch (err) {
      msg = err.message;
    }
    return `
      <div class="grid-3">
        <div>
          <label for="gq-wbx-beta" style="font-size:0.78rem">형상모수 (β)</label>
          <input type="number" id="gq-wbx-beta" value="${guideState.wbxBeta}" min="0.1" step="0.1">
        </div>
        <div>
          <label for="gq-wbx-life" style="font-size:0.78rem">목표 B${guideState.wbxBx}</label>
          <div class="input-with-unit"><input type="number" id="gq-wbx-life" value="${guideState.wbxLife}" min="1" step="1000"><span class="input-unit">${escHtml(unitShort)}</span></div>
        </div>
        <div>
          <label for="gq-wbx-time" style="font-size:0.78rem">시험 시간</label>
          <div class="input-with-unit"><input type="number" id="gq-wbx-time" value="${guideState.wbxTime}" min="1" step="500"><span class="input-unit">${escHtml(unitShort)}</span></div>
        </div>
      </div>
      <div class="grid-3" style="margin-top:0.55rem">
        <div>
          <label for="gq-wbx-bx" style="font-size:0.78rem">Bx 기준</label>
          <div class="input-with-unit"><input type="number" id="gq-wbx-bx" value="${guideState.wbxBx}" min="0.1" max="99.9" step="1"><span class="input-unit">%</span></div>
        </div>
        <div>
          <label for="gq-wbx-conf" style="font-size:0.78rem">신뢰수준 (C)</label>
          <div class="input-with-unit"><input type="number" id="gq-wbx-conf" value="${guideState.wbxConf}" min="1" max="99.9" step="1"><span class="input-unit">%</span></div>
        </div>
        <div>
          <label for="gq-wbx-c" style="font-size:0.78rem">허용 고장 (c)</label>
          <div class="input-with-unit"><input type="number" inputmode="numeric" id="gq-wbx-c" value="${guideState.wbxC}" min="0" step="1"><span class="input-unit">개</span></div>
        </div>
      </div>
      <div class="guide-quick-result">
        <div>
          <div class="guide-quick-val" id="gq-wbx-out">${n > 0 ? `${fmtInt(n)}대` : '—'}</div>
          <div class="guide-quick-sub" id="gq-wbx-sub">${escHtml(msg)}</div>
        </div>
        <button type="button" class="btn btn-secondary btn-xs" id="gq-wbx-go"${n > 0 ? '' : ' disabled'}>Weibull Bx →</button>
      </div>
    `;
  }

  const c = guideState.srConf;
  const r = guideState.srRel;
  const cAllow = guideState.srC;
  let n = -1;
  let msg = '';
  if (c > 0 && c < 100 && r > 0 && r < 100 && Number.isInteger(cAllow) && cAllow >= 0) {
    n = calculateBinomialSampleSize(c / 100, r / 100, cAllow);
    msg = n > 0 ? `c=${cAllow} · C=${c}% · R=${r}%` : '탐색 한도(100,000개) 초과';
  } else {
    msg = 'C·R: 0~100%, c: 0 이상 정수';
  }
  return `
    <div class="grid-3">
      <div>
        <label for="gq-sr-c" style="font-size:0.78rem">신뢰수준 (C)</label>
        <div class="input-with-unit"><input type="number" id="gq-sr-c" value="${c}" min="1" max="99.9" step="1"><span class="input-unit">%</span></div>
      </div>
      <div>
        <label for="gq-sr-r" style="font-size:0.78rem">목표 신뢰도 (R)</label>
        <div class="input-with-unit"><input type="number" id="gq-sr-r" value="${r}" min="1" max="99.9" step="1"><span class="input-unit">%</span></div>
      </div>
      <div>
        <label for="gq-sr-allow" style="font-size:0.78rem">허용 고장 (c)</label>
        <div class="input-with-unit"><input type="number" inputmode="numeric" id="gq-sr-allow" value="${cAllow}" min="0" step="1"><span class="input-unit">개</span></div>
      </div>
    </div>
    <div class="guide-quick-result">
      <div>
        <div class="guide-quick-val" id="gq-sr-out">${n > 0 ? `${fmtInt(n)}대` : '—'}</div>
        <div class="guide-quick-sub" id="gq-sr-sub">${escHtml(msg)}</div>
      </div>
      <button type="button" class="btn btn-secondary btn-xs" id="gq-sr-go"${n > 0 ? '' : ' disabled'}>시료수 계획 →</button>
    </div>
  `;
}

function computeAccQuickResult(model, stressParams, designParams, effUnit) {
  const isCycle = model === 'coffin_manson';
  const af = computeAF(model, stressParams);
  const dRes = designTest({
    af,
    beta: designParams.beta,
    targetLife: designParams.targetLife,
    bxPercent: designParams.bxPercent,
    confidence: designParams.confidence / 100,
    n: designParams.nSample,
    testTime: designParams.testTime,
    allowedFailures: 0,
    goal: designParams.goal,
  });
  let outText = '—';
  if (designParams.goal === 'test_time') {
    const tVal = dRes.requiredTestTime;
    outText = `필요 ${fmtNum(tVal, tVal >= 100 ? 0 : 1)} ${effUnit}`;
  } else if (designParams.goal === 'sample_size') {
    outText = dRes.requiredSampleSize > 0 ? `필요 ${fmtInt(dRes.requiredSampleSize)}대` : '초과 (>10만)';
  } else {
    outText = `보증 B${designParams.bxPercent} ${fmtInt(dRes.certifiedBxLife)} ${effUnit}`;
  }
  const tr = formatAFTranslation(af, isCycle);
  const subText = `AF ${fmtAF(af)}${tr ? ` (${tr})` : ''} · c=0${af > 100 ? ' · 과가속 주의' : ''}`;
  return { af, dRes, outText, subText, ok: !(designParams.goal === 'sample_size' && dRes.requiredSampleSize <= 0) };
}

function renderAccCalcBody(unit = '시간') {
  const unitShort = unit === '시간' ? 'h' : unit;
  const model = guideState.accTab;
  const isCycle = model === 'coffin_manson';
  const effUnit = isCycle ? '사이클' : unitShort;
  const goal = guideState.accGoal;

  let stressInputsHtml = '';
  let stressParams = {};
  if (model === 'peck') {
    stressParams = {
      ea: guideState.pkEa,
      nPeck: guideState.pkN,
      tUse: guideState.pkTu,
      rhUse: guideState.pkRhU,
      tStress: guideState.pkTs,
      rhStress: guideState.pkRhS,
    };
    stressInputsHtml = `
      <div class="grid-3">
        <div>
          <label for="gq-pk-ea" style="font-size:0.78rem">Ea</label>
          <div class="input-with-unit"><input type="number" id="gq-pk-ea" value="${guideState.pkEa}" min="0.05" step="0.05"><span class="input-unit">eV</span></div>
        </div>
        <div>
          <label for="gq-pk-tu" style="font-size:0.78rem">사용 온도</label>
          <div class="input-with-unit"><input type="number" data-allow-negative="1" id="gq-pk-tu" value="${guideState.pkTu}" step="1"><span class="input-unit">°C</span></div>
        </div>
        <div>
          <label for="gq-pk-rhu" style="font-size:0.78rem">사용 습도</label>
          <div class="input-with-unit"><input type="number" id="gq-pk-rhu" value="${guideState.pkRhU}" min="1" max="100" step="1"><span class="input-unit">%</span></div>
        </div>
      </div>
      <div class="grid-3" style="margin-top:0.55rem">
        <div>
          <label for="gq-pk-n" style="font-size:0.78rem">습도 지수 (n)</label>
          <input type="number" id="gq-pk-n" value="${guideState.pkN}" min="0.1" step="0.1">
        </div>
        <div>
          <label for="gq-pk-ts" style="font-size:0.78rem">시험 온도</label>
          <div class="input-with-unit"><input type="number" data-allow-negative="1" id="gq-pk-ts" value="${guideState.pkTs}" step="1"><span class="input-unit">°C</span></div>
        </div>
        <div>
          <label for="gq-pk-rhs" style="font-size:0.78rem">시험 습도</label>
          <div class="input-with-unit"><input type="number" id="gq-pk-rhs" value="${guideState.pkRhS}" min="1" max="100" step="1"><span class="input-unit">%</span></div>
        </div>
      </div>`;
  } else if (model === 'coffin_manson') {
    stressParams = {
      m: guideState.cmM,
      dtUse: guideState.cmDtU,
      dtStress: guideState.cmDtS,
    };
    stressInputsHtml = `
      <div class="grid-3">
        <div>
          <label for="gq-cm-m" style="font-size:0.78rem">피로 지수 (m)</label>
          <input type="number" id="gq-cm-m" value="${guideState.cmM}" min="0.1" step="0.1">
        </div>
        <div>
          <label for="gq-cm-dtu" style="font-size:0.78rem">사용 ΔT</label>
          <div class="input-with-unit"><input type="number" id="gq-cm-dtu" value="${guideState.cmDtU}" min="1" step="1"><span class="input-unit">°C</span></div>
        </div>
        <div>
          <label for="gq-cm-dts" style="font-size:0.78rem">시험 ΔT</label>
          <div class="input-with-unit"><input type="number" id="gq-cm-dts" value="${guideState.cmDtS}" min="1" step="1"><span class="input-unit">°C</span></div>
        </div>
      </div>`;
  } else {
    stressParams = {
      ea: guideState.afEa,
      tUse: guideState.afTu,
      tStress: guideState.afTs,
    };
    stressInputsHtml = `
      <div class="grid-3">
        <div>
          <label for="gq-af-ea" style="font-size:0.78rem">Ea</label>
          <div class="input-with-unit"><input type="number" id="gq-af-ea" value="${guideState.afEa}" min="0.05" step="0.05"><span class="input-unit">eV</span></div>
        </div>
        <div>
          <label for="gq-af-tu" style="font-size:0.78rem">사용 온도</label>
          <div class="input-with-unit"><input type="number" data-allow-negative="1" id="gq-af-tu" value="${guideState.afTu}" step="1"><span class="input-unit">°C</span></div>
        </div>
        <div>
          <label for="gq-af-ts" style="font-size:0.78rem">시험 온도</label>
          <div class="input-with-unit"><input type="number" data-allow-negative="1" id="gq-af-ts" value="${guideState.afTs}" step="1"><span class="input-unit">°C</span></div>
        </div>
      </div>`;
  }

  let goalInputsHtml = '';
  if (goal === 'test_time') {
    goalInputsHtml = `
      <div class="grid-2" style="margin-top:0.5rem">
        <div>
          <label for="gq-acc-life" style="font-size:0.78rem">목표 B${guideState.accBx}</label>
          <div class="input-with-unit"><input type="number" id="gq-acc-life" value="${guideState.accTargetLife}" min="1" step="1000"><span class="input-unit">${escHtml(effUnit)}</span></div>
        </div>
        <div>
          <label for="gq-acc-n" style="font-size:0.78rem">시료 수 (n)</label>
          <div class="input-with-unit"><input type="number" inputmode="numeric" id="gq-acc-n" value="${guideState.accNSample}" min="1" step="1"><span class="input-unit">대</span></div>
        </div>
      </div>`;
  } else if (goal === 'sample_size') {
    goalInputsHtml = `
      <div class="grid-2" style="margin-top:0.5rem">
        <div>
          <label for="gq-acc-life" style="font-size:0.78rem">목표 B${guideState.accBx}</label>
          <div class="input-with-unit"><input type="number" id="gq-acc-life" value="${guideState.accTargetLife}" min="1" step="1000"><span class="input-unit">${escHtml(effUnit)}</span></div>
        </div>
        <div>
          <label for="gq-acc-time" style="font-size:0.78rem">시험 ${isCycle ? '사이클' : '시간'}</label>
          <div class="input-with-unit"><input type="number" id="gq-acc-time" value="${guideState.accTestTime}" min="1" step="100"><span class="input-unit">${escHtml(effUnit)}</span></div>
        </div>
      </div>`;
  } else {
    goalInputsHtml = `
      <div class="grid-2" style="margin-top:0.5rem">
        <div>
          <label for="gq-acc-n" style="font-size:0.78rem">시료 수 (n)</label>
          <div class="input-with-unit"><input type="number" inputmode="numeric" id="gq-acc-n" value="${guideState.accNSample}" min="1" step="1"><span class="input-unit">대</span></div>
        </div>
        <div>
          <label for="gq-acc-time" style="font-size:0.78rem">시험 ${isCycle ? '사이클' : '시간'}</label>
          <div class="input-with-unit"><input type="number" id="gq-acc-time" value="${guideState.accTestTime}" min="1" step="100"><span class="input-unit">${escHtml(effUnit)}</span></div>
        </div>
      </div>`;
  }

  let outText = '—';
  let subText = '';
  let canGo = false;
  try {
    const r = computeAccQuickResult(model, stressParams, {
      beta: guideState.accBeta,
      bxPercent: guideState.accBx,
      confidence: guideState.accConf,
      targetLife: guideState.accTargetLife,
      nSample: guideState.accNSample,
      testTime: guideState.accTestTime,
      goal,
    }, effUnit);
    outText = r.outText;
    subText = r.subText;
    canGo = r.ok;
  } catch (err) {
    subText = err.message;
  }

  return `
    ${stressInputsHtml}
    <div style="margin-top:0.65rem;padding-top:0.6rem;border-top:1px solid var(--border-color)">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:0.45rem;flex-wrap:wrap">
        <span class="muted-text" style="font-size:0.76rem;font-weight:600">계산 목표 (c=0 고정)</span>
        <div class="seg-tabs" style="margin:0">
          <button type="button" class="seg-btn${goal === 'test_time' ? ' active' : ''}" data-agoal="test_time">${isCycle ? '시험 사이클' : '시험 시간'}</button>
          <button type="button" class="seg-btn${goal === 'sample_size' ? ' active' : ''}" data-agoal="sample_size">시료 수</button>
          <button type="button" class="seg-btn${goal === 'life' ? ' active' : ''}" data-agoal="life">보증 수명</button>
        </div>
      </div>
      ${goalInputsHtml}
      <details class="adv-panel" id="gq-acc-adv"${guideState.accAdvOpen ? ' open' : ''} style="margin-top:0.55rem">
        <summary>보증 기준 (<span id="gq-acc-adv-sum">β=${guideState.accBeta} · B${guideState.accBx} · C=${guideState.accConf}% · c=0</span>)</summary>
        <div class="adv-panel-body">
          <div class="grid-3">
            <div>
              <label for="gq-acc-beta" style="font-size:0.78rem">형상모수 (β)</label>
              <input type="number" id="gq-acc-beta" value="${guideState.accBeta}" min="0.1" step="0.1">
            </div>
            <div>
              <label for="gq-acc-bx" style="font-size:0.78rem">Bx 기준</label>
              <div class="input-with-unit"><input type="number" id="gq-acc-bx" value="${guideState.accBx}" min="0.1" max="99.9" step="1"><span class="input-unit">%</span></div>
            </div>
            <div>
              <label for="gq-acc-conf" style="font-size:0.78rem">신뢰수준 (C)</label>
              <div class="input-with-unit"><input type="number" id="gq-acc-conf" value="${guideState.accConf}" min="1" max="99.9" step="1"><span class="input-unit">%</span></div>
            </div>
          </div>
        </div>
      </details>
    </div>
    <div class="guide-quick-result">
      <div>
        <div class="guide-quick-val" id="gq-acc-out">${escHtml(outText)}</div>
        <div class="guide-quick-sub" id="gq-acc-sub">${escHtml(subText)}</div>
      </div>
      <button type="button" class="btn btn-secondary btn-xs" id="gq-acc-go"${canGo ? '' : ' disabled'}>가속 시험 설계 →</button>
    </div>
  `;
}

export function mountGuideView(container, ctx) {
  const resume = readResumeDraft();
  const { step, choice } = getActiveStepAndChoice();
  const unit = ctx.state?.unit || '시간';
  const unitShort = unit === '시간' ? 'h' : unit;

  container.innerHTML = `
    <section class="guide-hero-workbench glass-card">
      <div class="guide-hero-top">
        <div>
          <div class="hero-badge">ISO 2859-1 · JEDEC JESD91A · JMP / Weibull++</div>
          <h2 class="hero-title" style="margin-top:0.35rem">무엇을 분석하시겠습니까?</h2>
        </div>
        ${resume ? `<button type="button" id="guide-resume-btn" class="btn btn-secondary btn-sm guide-resume-btn">이전 작업 이어하기 (${escHtml(resume.label)}) →</button>` : ''}
      </div>

      <div class="guide-wizard-grid">
        <div class="guide-wizard-left">
          <div class="guide-step-pills" role="tablist" aria-label="업무 단계">
            ${DECISION_STEPS.map((s, idx) => `<button type="button" class="guide-step-pill${s.id === step.id ? ' active' : ''}" data-step="${escHtml(s.id)}"><span class="guide-step-num">${String(idx + 1).padStart(2, '0')}</span>${escHtml(s.label)}</button>`).join('<span class="guide-step-sep" aria-hidden="true">›</span>')}
          </div>
          <div class="guide-choice-list" id="guide-choice-list">
            ${step.choices.map(c => renderChoiceBtnHtml(c, c.id === choice.id)).join('')}
          </div>
        </div>
        <div class="guide-rx-card" id="guide-rx-card">${renderRxCardHtml(choice)}</div>
      </div>
    </section>

    <section class="guide-workbench-grid">
      <div class="glass-card">
        <div class="guide-panel-head">
          <h3>시료수 퀵 계산기</h3>
          <div class="seg-tabs" style="margin:0">
            <button type="button" class="seg-btn${guideState.sampleTab === 'sr' ? ' active' : ''}" data-stab="sr">무고장 n</button>
            <button type="button" class="seg-btn${guideState.sampleTab === 'wbx' ? ' active' : ''}" data-stab="wbx">Weibull Bx</button>
          </div>
        </div>
        <div id="guide-sample-body">${renderSampleCalcBody(unit)}</div>
      </div>

      <div class="glass-card">
        <div class="guide-panel-head">
          <h3>가속 시험 퀵 계산기</h3>
          <div class="seg-tabs" style="margin:0">
            <button type="button" class="seg-btn${guideState.accTab === 'arrhenius' ? ' active' : ''}" data-atab="arrhenius">온도</button>
            <button type="button" class="seg-btn${guideState.accTab === 'peck' ? ' active' : ''}" data-atab="peck">온도+습도</button>
            <button type="button" class="seg-btn${guideState.accTab === 'coffin_manson' ? ' active' : ''}" data-atab="coffin_manson">Coffin-Manson</button>
          </div>
        </div>
        <div id="guide-acc-body">${renderAccCalcBody(unit)}</div>
      </div>
    </section>
  `;

  const bindGoButtons = (root) => {
    root.querySelectorAll('.js-go').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const tab = btn.dataset.tab;
        const subTab = btn.dataset.subtab || null;
        const model = btn.dataset.model || null;
        const inputType = btn.dataset.inputtype || null;
        const payload = (model || inputType) ? { ...(model ? { model } : {}), ...(inputType ? { inputType } : {}) } : null;
        ctx.navigateTo(tab, subTab, payload);
      });
    });
  };

  const bindSampleHandlers = () => {
    const sBody = container.querySelector('#guide-sample-body');
    if (!sBody) return;
    bindCommonInteractions(sBody);

    if (guideState.sampleTab === 'wbx') {
      const betaEl = sBody.querySelector('#gq-wbx-beta');
      const lifeEl = sBody.querySelector('#gq-wbx-life');
      const timeEl = sBody.querySelector('#gq-wbx-time');
      const bxEl = sBody.querySelector('#gq-wbx-bx');
      const confEl = sBody.querySelector('#gq-wbx-conf');
      const cEl = sBody.querySelector('#gq-wbx-c');
      const outEl = sBody.querySelector('#gq-wbx-out');
      const subEl = sBody.querySelector('#gq-wbx-sub');
      const goBtn = sBody.querySelector('#gq-wbx-go');

      const upd = () => {
        const beta = parseFloat(betaEl.value);
        const life = parseFloat(lifeEl.value);
        const time = parseFloat(timeEl.value);
        const bx = parseFloat(bxEl.value);
        const conf = parseFloat(confEl.value);
        const cAllow = Number(cEl.value);
        const lifeLabel = sBody.querySelector('label[for="gq-wbx-life"]');
        if (lifeLabel && Number.isFinite(bx) && bx > 0 && bx < 100) {
          lifeLabel.textContent = `목표 B${bx}`;
        }
        if (!Number.isFinite(beta) || !Number.isFinite(life) || !Number.isFinite(time) || !Number.isFinite(bx) || !Number.isFinite(conf) || !Number.isInteger(cAllow) || cAllow < 0) {
          outEl.textContent = '—';
          subEl.textContent = '유효한 수치 입력 (c는 0 이상 정수)';
          if (goBtn) goBtn.disabled = true;
          return;
        }
        try {
          const res = calculateWeibullBxSampleSize({
            beta,
            targetBxLife: life,
            bxPercent: bx,
            testTime: time,
            confidence: conf / 100,
            allowedFailures: cAllow,
            testType: 'type1_binomial',
          });
          if (res.n > 0) {
            guideState.wbxBeta = beta;
            guideState.wbxLife = life;
            guideState.wbxTime = time;
            guideState.wbxBx = bx;
            guideState.wbxConf = conf;
            guideState.wbxC = cAllow;
            outEl.textContent = `${fmtInt(res.n)}대`;
            subEl.textContent = `B${bx}=${fmtInt(life)}${unitShort} · t=${fmtInt(time)}${unitShort} · β=${beta}`;
            if (goBtn) goBtn.disabled = false;
          } else {
            outEl.textContent = '—';
            subEl.textContent = '탐색 한도(100,000개) 초과';
            if (goBtn) goBtn.disabled = true;
          }
        } catch (err) {
          outEl.textContent = '—';
          subEl.textContent = err.message;
          if (goBtn) goBtn.disabled = true;
        }
      };
      [betaEl, lifeEl, timeEl, bxEl, confEl, cEl].forEach(el => el?.addEventListener('input', upd));
      goBtn?.addEventListener('click', () => {
        ctx.navigateTo('planning', 'weibull_bx', {
          fromGuide: {
            mode: 'wbx',
            beta: guideState.wbxBeta,
            life: guideState.wbxLife,
            bx: guideState.wbxBx,
            time: guideState.wbxTime,
            conf: guideState.wbxConf,
            c: guideState.wbxC,
          },
        });
      });
      return;
    }

    const cEl = sBody.querySelector('#gq-sr-c');
    const rEl = sBody.querySelector('#gq-sr-r');
    const allowEl = sBody.querySelector('#gq-sr-allow');
    const outEl = sBody.querySelector('#gq-sr-out');
    const subEl = sBody.querySelector('#gq-sr-sub');
    const goBtn = sBody.querySelector('#gq-sr-go');
    const upd = () => {
      const c = parseFloat(cEl.value);
      const r = parseFloat(rEl.value);
      const cAllow = Number(allowEl.value);
      if (!Number.isFinite(c) || !Number.isFinite(r) || c <= 0 || c >= 100 || r <= 0 || r >= 100 || !Number.isInteger(cAllow) || cAllow < 0) {
        outEl.textContent = '—';
        subEl.textContent = 'C·R: 0~100%, c: 0 이상 정수';
        if (goBtn) goBtn.disabled = true;
        return;
      }
      const n = calculateBinomialSampleSize(c / 100, r / 100, cAllow);
      if (n > 0) {
        guideState.srConf = c;
        guideState.srRel = r;
        guideState.srC = cAllow;
        outEl.textContent = `${fmtInt(n)}대`;
        subEl.textContent = `c=${cAllow} · C=${c}% · R=${r}%`;
        if (goBtn) goBtn.disabled = false;
      } else {
        outEl.textContent = '—';
        subEl.textContent = '탐색 한도(100,000개) 초과';
        if (goBtn) goBtn.disabled = true;
      }
    };
    [cEl, rEl, allowEl].forEach(el => el?.addEventListener('input', upd));
    goBtn?.addEventListener('click', () => {
      ctx.navigateTo('planning', 'success_run', {
        fromGuide: { mode: 'sr', conf: guideState.srConf, rel: guideState.srRel, c: guideState.srC },
      });
    });
  };

  const bindAccHandlers = () => {
    const aBody = container.querySelector('#guide-acc-body');
    if (!aBody) return;
    bindCommonInteractions(aBody);
    const model = guideState.accTab;
    const isCycle = model === 'coffin_manson';
    const effUnit = isCycle ? '사이클' : unitShort;
    const outEl = aBody.querySelector('#gq-acc-out');
    const subEl = aBody.querySelector('#gq-acc-sub');
    const goBtn = aBody.querySelector('#gq-acc-go');
    const advSumEl = aBody.querySelector('#gq-acc-adv-sum');
    const advEl = aBody.querySelector('#gq-acc-adv');

    advEl?.addEventListener('toggle', () => {
      guideState.accAdvOpen = Boolean(advEl.open);
    });

    aBody.querySelectorAll('[data-agoal]').forEach(btn => {
      btn.addEventListener('click', () => {
        guideState.accGoal = btn.dataset.agoal;
        aBody.innerHTML = renderAccCalcBody(unit);
        bindAccHandlers();
      });
    });

    const readStressParams = () => {
      if (model === 'peck') {
        return {
          ea: parseFloat(aBody.querySelector('#gq-pk-ea')?.value),
          nPeck: parseFloat(aBody.querySelector('#gq-pk-n')?.value),
          tUse: parseFloat(aBody.querySelector('#gq-pk-tu')?.value),
          rhUse: parseFloat(aBody.querySelector('#gq-pk-rhu')?.value),
          tStress: parseFloat(aBody.querySelector('#gq-pk-ts')?.value),
          rhStress: parseFloat(aBody.querySelector('#gq-pk-rhs')?.value),
        };
      }
      if (model === 'coffin_manson') {
        return {
          m: parseFloat(aBody.querySelector('#gq-cm-m')?.value),
          dtUse: parseFloat(aBody.querySelector('#gq-cm-dtu')?.value),
          dtStress: parseFloat(aBody.querySelector('#gq-cm-dts')?.value),
        };
      }
      return {
        ea: parseFloat(aBody.querySelector('#gq-af-ea')?.value),
        tUse: parseFloat(aBody.querySelector('#gq-af-tu')?.value),
        tStress: parseFloat(aBody.querySelector('#gq-af-ts')?.value),
      };
    };

    const upd = () => {
      const sp = readStressParams();
      const goal = guideState.accGoal;
      const lifeEl = aBody.querySelector('#gq-acc-life');
      const nEl = aBody.querySelector('#gq-acc-n');
      const timeEl = aBody.querySelector('#gq-acc-time');
      const betaVal = parseFloat(aBody.querySelector('#gq-acc-beta')?.value);
      const bxVal = parseFloat(aBody.querySelector('#gq-acc-bx')?.value);
      const confVal = parseFloat(aBody.querySelector('#gq-acc-conf')?.value);
      const targetLifeVal = lifeEl ? parseFloat(lifeEl.value) : guideState.accTargetLife;
      const nRaw = nEl ? Number(nEl.value) : guideState.accNSample;
      const timeVal = timeEl ? parseFloat(timeEl.value) : guideState.accTestTime;

      const lifeLabel = aBody.querySelector('label[for="gq-acc-life"]');
      if (lifeLabel && Number.isFinite(bxVal) && bxVal > 0 && bxVal < 100) {
        lifeLabel.textContent = `목표 B${bxVal}`;
      }
      if (advSumEl && Number.isFinite(betaVal) && Number.isFinite(bxVal) && Number.isFinite(confVal)) {
        advSumEl.textContent = `β=${betaVal} · B${bxVal} · C=${confVal}% · c=0`;
      }

      if (!Object.values(sp).every(Number.isFinite) || !Number.isFinite(betaVal) || !Number.isFinite(bxVal) || !Number.isFinite(confVal)) {
        outEl.textContent = '—';
        subEl.textContent = '유효한 숫자 입력';
        if (goBtn) goBtn.disabled = true;
        return;
      }
      if (goal !== 'life' && !Number.isFinite(targetLifeVal)) {
        outEl.textContent = '—';
        subEl.textContent = '유효한 목표 수명 입력';
        if (goBtn) goBtn.disabled = true;
        return;
      }
      if (goal !== 'sample_size' && (!Number.isInteger(nRaw) || nRaw < 1)) {
        outEl.textContent = '—';
        subEl.textContent = '시료 수(n)는 1 이상 정수';
        if (goBtn) goBtn.disabled = true;
        return;
      }
      if (goal !== 'test_time' && !Number.isFinite(timeVal)) {
        outEl.textContent = '—';
        subEl.textContent = '유효한 시험 기간 입력';
        if (goBtn) goBtn.disabled = true;
        return;
      }

      try {
        const res = computeAccQuickResult(model, sp, {
          beta: betaVal,
          bxPercent: bxVal,
          confidence: confVal,
          targetLife: targetLifeVal,
          nSample: nRaw,
          testTime: timeVal,
          goal,
        }, effUnit);
        if (model === 'peck') {
          guideState.pkEa = sp.ea;
          guideState.pkN = sp.nPeck;
          guideState.pkTu = sp.tUse;
          guideState.pkRhU = sp.rhUse;
          guideState.pkTs = sp.tStress;
          guideState.pkRhS = sp.rhStress;
        } else if (model === 'coffin_manson') {
          guideState.cmM = sp.m;
          guideState.cmDtU = sp.dtUse;
          guideState.cmDtS = sp.dtStress;
        } else {
          guideState.afEa = sp.ea;
          guideState.afTu = sp.tUse;
          guideState.afTs = sp.tStress;
        }
        guideState.accBeta = betaVal;
        guideState.accBx = bxVal;
        guideState.accConf = confVal;
        if (goal !== 'life') guideState.accTargetLife = targetLifeVal;
        if (goal !== 'sample_size') guideState.accNSample = nRaw;
        if (goal !== 'test_time') guideState.accTestTime = timeVal;

        outEl.textContent = res.outText;
        subEl.textContent = res.subText;
        if (goBtn) goBtn.disabled = !res.ok;
      } catch (err) {
        outEl.textContent = '—';
        subEl.textContent = err.message;
        if (goBtn) goBtn.disabled = true;
      }
    };

    aBody.querySelectorAll('input').forEach(el => el.addEventListener('input', upd));
    goBtn?.addEventListener('click', () => {
      const stressPayload = model === 'peck'
        ? {
            model: 'peck',
            ea: guideState.pkEa,
            nPeck: guideState.pkN,
            tUse: guideState.pkTu,
            rhUse: guideState.pkRhU,
            tStress: guideState.pkTs,
            rhStress: guideState.pkRhS,
          }
        : model === 'coffin_manson'
        ? {
            model: 'coffin_manson',
            m: guideState.cmM,
            dtUse: guideState.cmDtU,
            dtStress: guideState.cmDtS,
          }
        : {
            model: 'arrhenius',
            ea: guideState.afEa,
            tUse: guideState.afTu,
            tStress: guideState.afTs,
          };
      ctx.navigateTo('acceleration', 'design', {
        fromGuide: {
          ...stressPayload,
          goal: guideState.accGoal,
          beta: guideState.accBeta,
          bxPercent: guideState.accBx,
          confidence: guideState.accConf,
          targetLife: guideState.accTargetLife,
          nSample: guideState.accNSample,
          testTime: guideState.accTestTime,
          allowedFailures: 0,
        },
      });
    });
  };

  const bindChoiceButtons = () => {
    const listEl = container.querySelector('#guide-choice-list');
    const rxEl = container.querySelector('#guide-rx-card');
    listEl?.querySelectorAll('.guide-choice-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        guideState.choiceId = btn.dataset.choice;
        const { choice: nextChoice } = getActiveStepAndChoice();
        listEl.querySelectorAll('.guide-choice-btn').forEach(b => b.classList.toggle('active', b.dataset.choice === nextChoice.id));
        if (rxEl) {
          rxEl.innerHTML = renderRxCardHtml(nextChoice);
          bindGoButtons(rxEl);
        }
      });
    });
  };

  container.querySelector('#guide-resume-btn')?.addEventListener('click', () => {
    if (resume) ctx.navigateTo(resume.tab, resume.subTab, null);
  });

  container.querySelectorAll('.guide-step-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      guideState.stepId = pill.dataset.step;
      const st = DECISION_STEPS.find(s => s.id === guideState.stepId) || DECISION_STEPS[0];
      guideState.choiceId = st.choices[0].id;
      container.querySelectorAll('.guide-step-pill').forEach(p => p.classList.toggle('active', p.dataset.step === st.id));
      const listEl = container.querySelector('#guide-choice-list');
      if (listEl) {
        listEl.innerHTML = st.choices.map((c, idx) => renderChoiceBtnHtml(c, idx === 0)).join('');
      }
      const rxEl = container.querySelector('#guide-rx-card');
      if (rxEl) {
        rxEl.innerHTML = renderRxCardHtml(st.choices[0]);
        bindGoButtons(rxEl);
      }
      bindChoiceButtons();
    });
  });

  container.querySelectorAll('[data-stab]').forEach(btn => {
    btn.addEventListener('click', () => {
      guideState.sampleTab = btn.dataset.stab;
      container.querySelectorAll('[data-stab]').forEach(b => b.classList.toggle('active', b.dataset.stab === guideState.sampleTab));
      const sBody = container.querySelector('#guide-sample-body');
      if (sBody) {
        sBody.innerHTML = renderSampleCalcBody(unit);
        bindSampleHandlers();
      }
    });
  });

  container.querySelectorAll('[data-atab]').forEach(btn => {
    btn.addEventListener('click', () => {
      guideState.accTab = btn.dataset.atab;
      container.querySelectorAll('[data-atab]').forEach(b => b.classList.toggle('active', b.dataset.atab === guideState.accTab));
      const aBody = container.querySelector('#guide-acc-body');
      if (aBody) {
        aBody.innerHTML = renderAccCalcBody(unit);
        bindAccHandlers();
      }
    });
  });

  bindGoButtons(container);
  bindChoiceButtons();
  bindSampleHandlers();
  bindAccHandlers();
  bindCommonInteractions(container);
}

export function unmountGuideView() {}
