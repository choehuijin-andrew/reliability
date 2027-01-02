/**
 * guide-view.js — 첫 화면(모듈 선택 · 시료수/가속시험 퀵 계산기)
 */

import { DECISION_STEPS } from '../../insights/advisor.js?v=402';
import {
  calculateBinomialSampleSize,
  calculateBinomialReliability,
  calculateWeibullBxSampleSize,
  compareTwoProportions,
  findMaxImprovedDefectCount,
} from '../../engines/sample-planning.js?v=402';
import { computeAF, designTest } from '../../engines/acceleration.js?v=404';
import { parseQuickLifeInput } from '../../core/parser.js?v=404';
import {
  escHtml,
  fmtInt,
  fmtNum,
  formatAFTranslation,
  formatPer1000Bound,
  renderParamPresetBtn,
  copyTextToClipboard,
  bindCommonInteractions,
} from '../components.js?v=407';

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
  sampleTab: 'sr',      // 'sr' | 'wbx' | 'ab'
  srMode: 'sample_size', // 'sample_size' | 'reliability'
  accTab: 'arrhenius',  // 'arrhenius' | 'peck' | 'coffin_manson'
  srConf: 90,
  srRel: 90,
  srN: 22,
  srC: 0,
  abN1: 500,
  abR1: 12,
  abN2: 500,
  abR2: 4,
  abConf: 95,
  wbxBeta: 1.5,
  wbxLife: 20000,
  wbxTime: 10000,
  wbxBx: 10,
  wbxConf: 90,
  wbxC: 0,
  afEa: 0.6,
  afTu: 55,
  afTs: 125,
  pkEa: 0.6,
  pkN: 1.5,
  pkTu: 55,
  pkRhU: 60,
  pkTs: 85,
  pkRhS: 85,
  cmM: 1.5,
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
  accPin: null,         // { val, unit, label, goal, model, globalUnit }
  quickLifeText: '',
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

function buildSRCopyText(mode, c, rOrN, cAllow, resultVal, boundTxt) {
  if (mode === 'reliability') {
    return `[REA 무고장 R 역산] n=${fmtInt(rOrN)}대 · c=${cAllow} · C=${c}% → 보증 신뢰도 R ≥ ${resultVal.toFixed(2)}% (상한 불량률 ≤ ${(100 - resultVal).toFixed(2)}%${boundTxt ? `, ${boundTxt}` : ''})`;
  }
  return `[REA 무고장 보증] C=${c}% · R=${rOrN}% · c=${cAllow} → 최소 시료수 ${fmtInt(resultVal)}대${boundTxt ? ` (${boundTxt})` : ''}`;
}

function buildWbxCopyText(beta, life, bx, time, conf, cAllow, n, uShort, boundTxt) {
  return `[REA Weibull Bx] B${bx}=${fmtInt(life)}${uShort} · t=${fmtInt(time)}${uShort} · β=${beta} · C=${conf}% · c=${cAllow} → 필요 시료수 ${fmtInt(n)}대${boundTxt ? ` (${boundTxt})` : ''}`;
}

function readStrictNum(el) {
  const s = String(el?.value ?? '').trim();
  return s === '' ? NaN : Number(s);
}

function fmtPFisher(p) {
  if (!Number.isFinite(p)) return '—';
  return p < 0.0001 ? 'p < 0.0001' : `p = ${p.toFixed(4)}`;
}

function formatABVerdictUi(res, maxInfo, confPct) {
  const alphaPct = (100 - confPct).toFixed(confPct % 1 === 0 ? 0 : 1);
  const alphaVal = (1 - confPct / 100).toFixed(confPct === 99.9 ? 3 : (confPct % 1 === 0 ? 2 : 3));
  let pillHtml = '';
  let mainTxt = '';
  if (res.verdict === 'improved') {
    pillHtml = '<span class="ab-verdict-pill is-pass">✓ 개선 입증</span>';
    mainTxt = `불량률 ${Math.abs(res.reductionPct ?? 0).toFixed(1)}% 감소 (${fmtPFisher(res.pValue)})`;
  } else if (res.verdict === 'worsened') {
    pillHtml = '<span class="ab-verdict-pill is-fail">✕ 오히려 악화</span>';
    mainTxt = `불량률 유의 증가 (${fmtPFisher(res.pValue)})`;
  } else {
    pillHtml = '<span class="ab-verdict-pill is-warn">△ 차이 미입증</span>';
    mainTxt = `우연 범위 내 (${fmtPFisher(res.pValue)})`;
  }
  const subTxt = `기존 ${(res.p1 * 100).toFixed(2)}% vs 개선 ${(res.p2 * 100).toFixed(2)}% · Fisher 양측 (C=${confPct}%, α=${alphaVal})`;
  let boundTxt = '';
  let isWarnBound = false;
  if (maxInfo?.achievable) {
    const rateTxt = (maxInfo.maxRate * 100).toFixed(2);
    if (res.x2 <= maxInfo.maxX2) {
      const margin = maxInfo.maxX2 - res.x2;
      boundTxt = `개선 인정 기준(C=${confPct}%): B 불량 ≤ ${fmtInt(maxInfo.maxX2)}개 (≤ ${rateTxt}%) — 충족${margin > 0 ? ` (여유 ${fmtInt(margin)}개)` : ''}`;
    } else {
      const over = res.x2 - maxInfo.maxX2;
      boundTxt = `개선 인정 기준(C=${confPct}%): B 불량 ≤ ${fmtInt(maxInfo.maxX2)}개 (≤ ${rateTxt}%) 필요 — 현재 +${fmtInt(over)}개 초과`;
      isWarnBound = true;
    }
  } else if (maxInfo?.reason === 'insufficient_sample') {
    boundTxt = `⚠ 현재 n₂=${fmtInt(res.n2)}대면 불량 0개여도 유의 입증 불가 (${fmtPFisher(maxInfo.pAtZero)}) — 시료수 확대 필요`;
    isWarnBound = true;
  } else if (maxInfo?.reason === 'zero_baseline') {
    boundTxt = '기존 불량이 0개이므로 불량률 감소 입증 불가';
    isWarnBound = true;
  }
  return { pillHtml, mainTxt, subTxt, boundTxt, isWarnBound, alphaPct };
}

function buildABCopyText(n1, r1, n2, r2, confPct, res, maxInfo) {
  const verdict = res.verdict === 'improved' ? '개선 입증' : (res.verdict === 'worsened' ? '악화 유의' : '차이 미입증');
  const limitTxt = maxInfo?.achievable
    ? ` · 개선 인정 기준 B ≤ ${fmtInt(maxInfo.maxX2)}개`
    : (maxInfo?.reason === 'insufficient_sample' ? ' · 0개여도 입증 불가' : '');
  return `[REA A/B 판정] C=${confPct}% · 기존 ${r1}/${n1}(${(res.p1 * 100).toFixed(2)}%) vs 개선 ${r2}/${n2}(${(res.p2 * 100).toFixed(2)}%) → 양측 Fisher ${fmtPFisher(res.pValue)} (${verdict})${limitTxt}`;
}

function buildAccCopyText(model, sp, dp, af, resObj, effUnit, boundTxt) {
  const mLabel = model === 'peck'
    ? `Peck (Tu=${sp.tUse}°C/${sp.rhUse}%→Ts=${sp.tStress}°C/${sp.rhStress}%, Ea=${sp.ea}eV, n=${sp.nPeck})`
    : model === 'coffin_manson'
      ? `Coffin-Manson (ΔTu=${sp.dtUse}°C→ΔTs=${sp.dtStress}°C, m=${sp.m})`
      : `Arrhenius (Tu=${sp.tUse}°C→Ts=${sp.tStress}°C, Ea=${sp.ea}eV)`;
  const bxPart = dp.goal === 'life' ? `B${dp.bxPercent}` : `B${dp.bxPercent}=${fmtInt(dp.targetLife)}${effUnit}`;
  const cond = dp.goal === 'test_time'
    ? `n=${fmtInt(dp.nSample)}대 시 ${resObj.outText}`
    : dp.goal === 'sample_size'
      ? `t=${fmtInt(dp.testTime)}${effUnit} 시 ${resObj.outText}`
      : `n=${fmtInt(dp.nSample)}대 · t=${fmtInt(dp.testTime)}${effUnit} 시 ${resObj.outText}`;
  return `[REA 가속 설계] ${mLabel} · AF=${fmtAF(af)} · ${bxPart} · β=${dp.beta} · C=${dp.confidence}% · c=0 → ${cond}${boundTxt ? ` (${boundTxt})` : ''}`;
}

function formatAccAFTranslation(af, effUnit) {
  if (!Number.isFinite(af) || af <= 1) return '';
  if (effUnit === '일') return formatAFTranslation(af, false);
  if (effUnit === '월') {
    return af >= 12
      ? `시험 1개월 ≈ 실사용 ${(af / 12).toFixed(1)}년`
      : `시험 1개월 ≈ 실사용 ${Number(af.toFixed(2))}개월`;
  }
  const afTxt = af >= 100 ? fmtNum(af, 1) : String(Number(af.toFixed(2)));
  return `시험 1${effUnit} ≈ 실사용 ${afTxt}${effUnit}`;
}

function formatPinDelta(pin, curVal, curUnit) {
  if (!pin || !Number.isFinite(pin.val) || pin.val <= 0 || !Number.isFinite(curVal) || curVal <= 0) return '';
  const isIntUnit = curUnit === '대' || pin.unit === '대' || pin.goal === 'sample_size';
  const baseVal = isIntUnit ? Math.round(pin.val) : pin.val;
  const nowVal = isIntUnit ? Math.round(curVal) : curVal;
  const diff = nowVal - baseVal;
  const pct = baseVal > 0 ? (diff / baseVal) * 100 : 0;
  const baseStr = isIntUnit ? fmtInt(baseVal) : fmtNum(baseVal, baseVal >= 100 ? 0 : 1);
  if (Math.abs(diff) < 1e-6) {
    return `기준(${baseStr}${pin.unit})과 동일`;
  }
  const sign = diff > 0 ? '+' : '';
  const diffNumStr = isIntUnit ? fmtInt(diff) : fmtNum(diff, Math.abs(diff) >= 100 ? 0 : 1);
  const diffStr = `${sign}${diffNumStr}${curUnit}`;
  const pctStr = `${sign}${pct.toFixed(1)}%`;
  return `기준(${baseStr}${pin.unit}) 대비 ${diffStr} (${pctStr})`;
}

function getPinDeltaTone(pin, curVal) {
  if (!pin || !Number.isFinite(pin.val) || pin.val <= 0 || !Number.isFinite(curVal) || curVal <= 0) return '';
  const isIntUnit = pin.unit === '대' || pin.goal === 'sample_size';
  const baseVal = isIntUnit ? Math.round(pin.val) : pin.val;
  const nowVal = isIntUnit ? Math.round(curVal) : curVal;
  const diff = nowVal - baseVal;
  if (Math.abs(diff) < 1e-6) return '';
  if (pin.goal === 'life') {
    return diff > 0 ? 'is-better' : 'is-worse';
  }
  return diff < 0 ? 'is-better' : 'is-worse';
}

function isAccPinMatch(pin, model, goal, expectedUnit, globalUnit) {
  return Boolean(
    pin &&
    pin.model === model &&
    pin.goal === goal &&
    pin.unit === expectedUnit &&
    pin.globalUnit === globalUnit
  );
}

function buildAccTradeoffHtml(model, stressParams, designParams, effUnit) {
  if (designParams.goal === 'life') return '';
  try {
    const af = computeAF(model, stressParams);
    if (designParams.goal === 'test_time') {
      const baseN = Math.max(1, Math.round(designParams.nSample));
      const cands = [...new Set([Math.max(1, Math.round(baseN * 0.5)), baseN, Math.max(1, Math.round(baseN * 2))])];
      const chips = cands.map(nv => {
        const d = designTest({
          af,
          beta: designParams.beta,
          targetLife: designParams.targetLife,
          bxPercent: designParams.bxPercent,
          confidence: designParams.confidence / 100,
          n: nv,
          testTime: designParams.testTime,
          allowedFailures: 0,
          goal: 'test_time',
        });
        const tVal = d.requiredTestTime;
        const tTxt = Number.isFinite(tVal) ? `${fmtNum(tVal, tVal >= 100 ? 0 : 1)}${effUnit}` : '—';
        return `<button type="button" class="guide-tradeoff-chip${nv === baseN ? ' active' : ''}" data-to-kind="n" data-to-val="${nv}">n=${fmtInt(nv)} → ${escHtml(tTxt)}</button>`;
      }).join('');
      return `<div class="guide-tradeoff-row" aria-label="시료수 3안 비교"><span class="muted-text" style="font-size:0.71rem;font-weight:600">시료수 3안</span>${chips}</div>`;
    }
    if (designParams.goal === 'sample_size') {
      const baseT = Math.max(1, designParams.testTime);
      const cands = [...new Set([Math.max(1, Math.round(baseT * 0.5)), Math.round(baseT), Math.max(1, Math.round(baseT * 2))])];
      const chips = cands.map(tv => {
        const d = designTest({
          af,
          beta: designParams.beta,
          targetLife: designParams.targetLife,
          bxPercent: designParams.bxPercent,
          confidence: designParams.confidence / 100,
          n: designParams.nSample,
          testTime: tv,
          allowedFailures: 0,
          goal: 'sample_size',
        });
        const nTxt = d.requiredSampleSize > 0 ? `${fmtInt(d.requiredSampleSize)}대` : '초과';
        return `<button type="button" class="guide-tradeoff-chip${tv === Math.round(baseT) ? ' active' : ''}" data-to-kind="time" data-to-val="${tv}">t=${fmtInt(tv)}${escHtml(effUnit)} → ${escHtml(nTxt)}</button>`;
      }).join('');
      return `<div class="guide-tradeoff-row" aria-label="시험 기간 3안 비교"><span class="muted-text" style="font-size:0.71rem;font-weight:600">기간 3안</span>${chips}</div>`;
    }
  } catch {
    return '';
  }
  return '';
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
  const quickPasteHtml = choice.id === 'life_single'
    ? `<div class="guide-quick-paste">
        <label for="guide-quick-life-input" class="guide-quick-paste-lbl">고장 시간 빠른 붙여넣기 (중단은 숫자 뒤 + 또는 *)</label>
        <div class="guide-quick-paste-row">
          <input type="text" id="guide-quick-life-input" value="${escHtml(guideState.quickLifeText)}" placeholder="예: 120, 340, 510, 800+">
          <button type="button" id="guide-quick-life-go" class="btn btn-secondary btn-xs">즉시 적합 →</button>
        </div>
        <div id="guide-quick-life-err" class="guide-quick-paste-err" style="display:none"></div>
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
    ${quickPasteHtml}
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
  if (guideState.sampleTab === 'ab') {
    const { abN1: n1, abR1: r1, abN2: n2, abR2: r2, abConf } = guideState;
    let outHtml = '—';
    let subTxt = '';
    let boundTxt = '';
    let isWarnBound = false;
    let copyTxt = '';
    let ok = false;
    if (Number.isInteger(n1) && Number.isInteger(n2) && Number.isInteger(r1) && Number.isInteger(r2) && n1 >= 1 && n2 >= 1 && r1 >= 0 && r2 >= 0 && r1 <= n1 && r2 <= n2 && Number.isFinite(abConf) && abConf >= 50 && abConf < 100) {
      try {
        const res = compareTwoProportions({ x1: r1, n1, x2: r2, n2, confidence: abConf / 100 });
        const maxInfo = findMaxImprovedDefectCount({ x1: r1, n1, n2, confidence: abConf / 100 });
        const ui = formatABVerdictUi(res, maxInfo, abConf);
        outHtml = `${ui.pillHtml}<span class="ab-verdict-text">${escHtml(ui.mainTxt)}</span>`;
        subTxt = ui.subTxt;
        boundTxt = ui.boundTxt;
        isWarnBound = ui.isWarnBound;
        copyTxt = buildABCopyText(n1, r1, n2, r2, abConf, res, maxInfo);
        ok = true;
      } catch (err) {
        subTxt = err.message;
      }
    } else {
      subTxt = 'n ≥ 1, 0 ≤ r ≤ n 정수, 신뢰수준 50~99.9% 입력';
    }
    return `
      <div class="guide-ab-grid">
        <div>
          <label for="gq-ab-n1" style="font-size:0.78rem">기존 시료 (n₁)</label>
          <div class="input-with-unit"><input type="number" inputmode="numeric" id="gq-ab-n1" value="${n1}" min="1" step="1"><span class="input-unit">대</span></div>
        </div>
        <div>
          <label for="gq-ab-r1" style="font-size:0.78rem">기존 불량 (r₁)</label>
          <div class="input-with-unit"><input type="number" inputmode="numeric" id="gq-ab-r1" value="${r1}" min="0" step="1"><span class="input-unit">개</span></div>
        </div>
      </div>
      <div class="guide-ab-grid" style="margin-top:0.55rem">
        <div>
          <label for="gq-ab-n2" style="font-size:0.78rem">개선 시료 (n₂)</label>
          <div class="input-with-unit"><input type="number" inputmode="numeric" id="gq-ab-n2" value="${n2}" min="1" step="1"><span class="input-unit">대</span></div>
        </div>
        <div>
          <label for="gq-ab-r2" style="font-size:0.78rem">개선 불량 (r₂)</label>
          <div class="input-with-unit"><input type="number" inputmode="numeric" id="gq-ab-r2" value="${r2}" min="0" step="1"><span class="input-unit">개</span></div>
        </div>
      </div>
      <div class="guide-ab-conf-row">
        <label for="gq-ab-conf" style="font-size:0.78rem;margin:0;white-space:nowrap">신뢰수준 (C)</label>
        <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap">
          <div class="input-with-unit" style="width:104px"><input type="number" inputmode="decimal" id="gq-ab-conf" value="${abConf}" min="50" max="99.9" step="1"><span class="input-unit">%</span></div>
          <div class="guide-conf-chips">
            ${[90, 95, 99].map(cv => `<button type="button" class="guide-conf-chip${abConf === cv ? ' active' : ''}" data-abconf="${cv}">${cv}%</button>`).join('')}
          </div>
        </div>
      </div>
      <div class="guide-quick-result">
        <div>
          <div class="guide-quick-val" id="gq-ab-out" style="font-size:0.98rem;display:flex;align-items:center;flex-wrap:wrap;gap:0.2rem 0.35rem">${outHtml}</div>
          <div class="guide-quick-sub" id="gq-ab-sub">${escHtml(subTxt)}</div>
          <div class="guide-bound-sub${isWarnBound ? ' is-warn' : ''}" id="gq-ab-bound">${escHtml(boundTxt)}</div>
        </div>
        <div class="guide-quick-actions">
          <button type="button" class="btn btn-secondary btn-xs" id="gq-ab-copy" data-copy-txt="${escHtml(copyTxt)}"${ok ? '' : ' disabled'}>1줄 복사</button>
          <button type="button" class="btn btn-secondary btn-xs" id="gq-ab-go"${ok ? '' : ' disabled'}>A/B 검정 상세 →</button>
        </div>
      </div>
    `;
  }

  if (guideState.sampleTab === 'wbx') {
    let n = -1;
    let msg = '';
    let copyTxt = '';
    const boundTxt = formatPer1000Bound(guideState.wbxBx / 100, guideState.wbxConf);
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
      if (n > 0) {
        copyTxt = buildWbxCopyText(guideState.wbxBeta, guideState.wbxLife, guideState.wbxBx, guideState.wbxTime, guideState.wbxConf, guideState.wbxC, n, unitShort, boundTxt);
      }
    } catch (err) {
      msg = err.message;
    }
    return `
      <div class="grid-3">
        <div>
          <div class="param-label-row"><label for="gq-wbx-beta" style="font-size:0.78rem;margin:0">형상모수 (β)</label>${renderParamPresetBtn('gq-wbx-beta', 'beta')}</div>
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
          <div class="guide-bound-sub" id="gq-wbx-bound">${n > 0 ? escHtml(boundTxt) : ''}</div>
        </div>
        <div class="guide-quick-actions">
          <button type="button" class="btn btn-secondary btn-xs" id="gq-wbx-copy" data-copy-txt="${escHtml(copyTxt)}"${n > 0 ? '' : ' disabled'}>1줄 복사</button>
          <button type="button" class="btn btn-secondary btn-xs" id="gq-wbx-go"${n > 0 ? '' : ' disabled'}>Weibull Bx →</button>
        </div>
      </div>
    `;
  }

  const srMode = guideState.srMode === 'reliability' ? 'reliability' : 'sample_size';
  const modeBarHtml = `<div style="display:flex;align-items:center;justify-content:space-between;gap:0.45rem;flex-wrap:wrap;margin-bottom:0.55rem">
    <span class="muted-text" style="font-size:0.76rem;font-weight:600">구할 값</span>
    <div class="seg-tabs" style="margin:0">
      <button type="button" class="seg-btn${srMode === 'sample_size' ? ' active' : ''}" data-srmode="sample_size">n 구하기</button>
      <button type="button" class="seg-btn${srMode === 'reliability' ? ' active' : ''}" data-srmode="reliability">R 역산</button>
    </div>
  </div>`;

  const c = guideState.srConf;
  const cAllow = guideState.srC;

  if (srMode === 'reliability') {
    const nVal = guideState.srN;
    let outTxt = '—';
    let msg = '';
    let boundTxt = '';
    let copyTxt = '';
    let ok = false;
    if (c > 0 && c < 100 && Number.isInteger(nVal) && nVal >= 1 && Number.isInteger(cAllow) && cAllow >= 0) {
      if (cAllow >= nVal) {
        msg = '허용 고장수(c)는 시료수(n)보다 작아야 합니다';
      } else {
        const res = calculateBinomialReliability(c / 100, nVal, cAllow);
        outTxt = `R ≥ ${res.reliabilityPct.toFixed(2)}%`;
        msg = `상한 불량률 ≤ ${res.maxDefectPct.toFixed(2)}% · n=${fmtInt(nVal)} · c=${cAllow} · C=${c}%`;
        boundTxt = formatPer1000Bound(res.maxDefectRate, c);
        copyTxt = buildSRCopyText('reliability', c, nVal, cAllow, res.reliabilityPct, boundTxt);
        ok = true;
      }
    } else {
      msg = 'C: 0~100%, n ≥ 1 정수, c ≥ 0 정수';
    }
    return `
      ${modeBarHtml}
      <div class="grid-3">
        <div>
          <label for="gq-sr-c" style="font-size:0.78rem">신뢰수준 (C)</label>
          <div class="input-with-unit"><input type="number" id="gq-sr-c" value="${c}" min="1" max="99.9" step="1"><span class="input-unit">%</span></div>
        </div>
        <div>
          <label for="gq-sr-n" style="font-size:0.78rem">시료수 (n)</label>
          <div class="input-with-unit"><input type="number" inputmode="numeric" id="gq-sr-n" value="${nVal}" min="1" step="1"><span class="input-unit">대</span></div>
        </div>
        <div>
          <label for="gq-sr-allow" style="font-size:0.78rem">허용 고장 (c)</label>
          <div class="input-with-unit"><input type="number" inputmode="numeric" id="gq-sr-allow" value="${cAllow}" min="0" step="1"><span class="input-unit">개</span></div>
        </div>
      </div>
      <div class="guide-quick-result">
        <div>
          <div class="guide-quick-val" id="gq-sr-out">${escHtml(outTxt)}</div>
          <div class="guide-quick-sub" id="gq-sr-sub">${escHtml(msg)}</div>
          <div class="guide-bound-sub" id="gq-sr-bound">${escHtml(boundTxt)}</div>
        </div>
        <div class="guide-quick-actions">
          <button type="button" class="btn btn-secondary btn-xs" id="gq-sr-copy" data-copy-txt="${escHtml(copyTxt)}"${ok ? '' : ' disabled'}>1줄 복사</button>
          <button type="button" class="btn btn-secondary btn-xs" id="gq-sr-go"${ok ? '' : ' disabled'}>시료수 계획 →</button>
        </div>
      </div>
    `;
  }

  const r = guideState.srRel;
  let n = -1;
  let msg = '';
  let boundTxt = '';
  let copyTxt = '';
  if (c > 0 && c < 100 && r > 0 && r < 100 && Number.isInteger(cAllow) && cAllow >= 0) {
    n = calculateBinomialSampleSize(c / 100, r / 100, cAllow);
    msg = n > 0 ? `c=${cAllow} · C=${c}% · R=${r}%` : '탐색 한도(100,000개) 초과';
    if (n > 0) {
      boundTxt = formatPer1000Bound(1 - r / 100, c);
      copyTxt = buildSRCopyText('sample_size', c, r, cAllow, n, boundTxt);
    }
  } else {
    msg = 'C·R: 0~100%, c: 0 이상 정수';
  }
  return `
    ${modeBarHtml}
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
        <div class="guide-bound-sub" id="gq-sr-bound">${escHtml(boundTxt)}</div>
      </div>
      <div class="guide-quick-actions">
        <button type="button" class="btn btn-secondary btn-xs" id="gq-sr-copy" data-copy-txt="${escHtml(copyTxt)}"${n > 0 ? '' : ' disabled'}>1줄 복사</button>
        <button type="button" class="btn btn-secondary btn-xs" id="gq-sr-go"${n > 0 ? '' : ' disabled'}>시료수 계획 →</button>
      </div>
    </div>
  `;
}

function computeAccQuickResult(model, stressParams, designParams, effUnit) {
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
  let primaryVal = NaN;
  let primaryUnit = effUnit;
  if (designParams.goal === 'test_time') {
    const tVal = dRes.requiredTestTime;
    primaryVal = tVal;
    primaryUnit = effUnit;
    outText = `필요 ${fmtNum(tVal, tVal >= 100 ? 0 : 1)} ${effUnit}`;
  } else if (designParams.goal === 'sample_size') {
    primaryVal = dRes.requiredSampleSize;
    primaryUnit = '대';
    outText = dRes.requiredSampleSize > 0 ? `필요 ${fmtInt(dRes.requiredSampleSize)}대` : '초과 (>10만)';
  } else {
    primaryVal = dRes.certifiedBxLife;
    primaryUnit = effUnit;
    outText = `보증 B${designParams.bxPercent} ${fmtInt(dRes.certifiedBxLife)} ${effUnit}`;
  }
  const tr = formatAccAFTranslation(af, effUnit);
  const subText = `AF ${fmtAF(af)}${tr ? ` (${tr})` : ''} · c=0${af > 100 ? ' · 과가속 주의' : ''}`;
  return { af, dRes, outText, subText, primaryVal, primaryUnit, ok: !(designParams.goal === 'sample_size' && dRes.requiredSampleSize <= 0) };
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
          <div class="param-label-row"><label for="gq-pk-ea" style="font-size:0.78rem;margin:0">Ea</label>${renderParamPresetBtn('gq-pk-ea', 'ea')}</div>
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
          <div class="param-label-row"><label for="gq-pk-n" style="font-size:0.78rem;margin:0">습도 지수 (n)</label>${renderParamPresetBtn('gq-pk-n', 'n_peck')}</div>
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
          <div class="param-label-row"><label for="gq-cm-m" style="font-size:0.78rem;margin:0">피로 지수 (m)</label>${renderParamPresetBtn('gq-cm-m', 'm')}</div>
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
          <div class="param-label-row"><label for="gq-af-ea" style="font-size:0.78rem;margin:0">Ea</label>${renderParamPresetBtn('gq-af-ea', 'ea')}</div>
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

  const designParamsNow = {
    beta: guideState.accBeta,
    bxPercent: guideState.accBx,
    confidence: guideState.accConf,
    targetLife: guideState.accTargetLife,
    nSample: guideState.accNSample,
    testTime: guideState.accTestTime,
    goal,
  };
  let outText = '—';
  let subText = '';
  let boundTxt = '';
  let copyTxt = '';
  let pinDeltaTxt = '';
  let pinDeltaTone = '';
  let canGo = false;
  let tradeoffHtml = '';
  const expectedUnit = goal === 'sample_size' ? '대' : effUnit;
  if (guideState.accPin && !isAccPinMatch(guideState.accPin, model, goal, expectedUnit, unit)) {
    guideState.accPin = null;
  }
  try {
    const r = computeAccQuickResult(model, stressParams, designParamsNow, effUnit);
    outText = r.outText;
    subText = r.subText;
    canGo = r.ok;
    if (r.ok) {
      boundTxt = formatPer1000Bound(guideState.accBx / 100, guideState.accConf);
      copyTxt = buildAccCopyText(model, stressParams, designParamsNow, r.af, r, effUnit, boundTxt);
      if (isAccPinMatch(guideState.accPin, model, goal, expectedUnit, unit)) {
        pinDeltaTxt = formatPinDelta(guideState.accPin, r.primaryVal, r.primaryUnit);
        pinDeltaTone = getPinDeltaTone(guideState.accPin, r.primaryVal);
      }
    }
    tradeoffHtml = buildAccTradeoffHtml(model, stressParams, designParamsNow, effUnit);
  } catch (err) {
    subText = err.message;
  }
  const isPinned = isAccPinMatch(guideState.accPin, model, goal, expectedUnit, unit);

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
              <div class="param-label-row"><label for="gq-acc-beta" style="font-size:0.78rem;margin:0">형상모수 (β)</label>${renderParamPresetBtn('gq-acc-beta', 'beta')}</div>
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
        <div class="guide-bound-sub" id="gq-acc-bound">${escHtml(boundTxt)}</div>
        <div class="guide-pin-delta${pinDeltaTone ? ` ${pinDeltaTone}` : ''}" id="gq-acc-pin-delta"${pinDeltaTxt ? '' : ' style="display:none"'}>${escHtml(pinDeltaTxt)}</div>
      </div>
      <div class="guide-quick-actions">
        <button type="button" class="btn btn-secondary btn-xs guide-pin-btn${isPinned ? ' active' : ''}" id="gq-acc-pin"${canGo ? '' : ' disabled'}>${isPinned ? '기준 해제' : '기준 고정'}</button>
        <button type="button" class="btn btn-secondary btn-xs" id="gq-acc-copy" data-copy-txt="${escHtml(copyTxt)}"${canGo ? '' : ' disabled'}>1줄 복사</button>
        <button type="button" class="btn btn-secondary btn-xs" id="gq-acc-go"${canGo ? '' : ' disabled'}>가속 시험 설계 →</button>
      </div>
    </div>
    <div id="gq-acc-tradeoff">${tradeoffHtml}</div>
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
          <h2 class="hero-title">무엇을 분석하시겠습니까?</h2>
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
            <button type="button" class="seg-btn${guideState.sampleTab === 'ab' ? ' active' : ''}" data-stab="ab">A/B 판정</button>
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

  const bindQuickLifeHandlers = (root) => {
    const inp = root?.querySelector('#guide-quick-life-input');
    const btn = root?.querySelector('#guide-quick-life-go');
    const errEl = root?.querySelector('#guide-quick-life-err');
    if (!inp || !btn) return;
    const submit = () => {
      const val = inp.value;
      const parsed = parseQuickLifeInput(val);
      if (parsed.rows.length < 2 || (parsed.nFailures > 0 && parsed.rows.length < 3)) {
        if (errEl) {
          errEl.textContent = parsed.nFailures > 0
            ? '분포 적합에는 최소 3건 이상의 데이터가 필요합니다 (예: 120, 340, 510, 800+)'
            : '최소 3건 이상의 양수 시간을 입력하세요 (무고장 중단만 입력 시 2건 이상, 예: 120, 340, 510, 800+)';
          errEl.style.display = 'block';
        }
        return;
      }
      if (errEl) {
        errEl.textContent = '';
        errEl.style.display = 'none';
      }
      guideState.quickLifeText = val;
      ctx.navigateTo('analysis', 'input', {
        fromGuideQuickLife: {
          rows: parsed.rows,
          invalidCount: parsed.invalidTokens.length,
        },
      });
    };
    btn.addEventListener('click', submit);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });
    inp.addEventListener('input', () => {
      guideState.quickLifeText = inp.value;
      if (errEl) errEl.style.display = 'none';
    });
  };

  const bindSampleHandlers = () => {
    const sBody = container.querySelector('#guide-sample-body');
    if (!sBody) return;
    bindCommonInteractions(sBody);

    if (guideState.sampleTab === 'ab') {
      const n1El = sBody.querySelector('#gq-ab-n1');
      const r1El = sBody.querySelector('#gq-ab-r1');
      const n2El = sBody.querySelector('#gq-ab-n2');
      const r2El = sBody.querySelector('#gq-ab-r2');
      const confEl = sBody.querySelector('#gq-ab-conf');
      const outEl = sBody.querySelector('#gq-ab-out');
      const subEl = sBody.querySelector('#gq-ab-sub');
      const boundEl = sBody.querySelector('#gq-ab-bound');
      const copyBtn = sBody.querySelector('#gq-ab-copy');
      const goBtn = sBody.querySelector('#gq-ab-go');

      const upd = () => {
        const n1 = readStrictNum(n1El);
        const r1 = readStrictNum(r1El);
        const n2 = readStrictNum(n2El);
        const r2 = readStrictNum(r2El);
        const confPct = parseFloat(confEl.value);
        sBody.querySelectorAll('[data-abconf]').forEach(ch => {
          ch.classList.toggle('active', Number(ch.dataset.abconf) === confPct);
        });
        if (!Number.isInteger(n1) || !Number.isInteger(n2) || !Number.isInteger(r1) || !Number.isInteger(r2) || n1 < 1 || n2 < 1 || r1 < 0 || r2 < 0 || r1 > n1 || r2 > n2 || !Number.isFinite(confPct) || confPct < 50 || confPct >= 100) {
          outEl.textContent = '—';
          subEl.textContent = 'n ≥ 1, 0 ≤ r ≤ n 정수, 신뢰수준 50~99.9% 입력';
          if (boundEl) { boundEl.textContent = ''; boundEl.classList.remove('is-warn'); }
          if (copyBtn) { copyBtn.disabled = true; copyBtn.dataset.copyTxt = ''; }
          if (goBtn) goBtn.disabled = true;
          return;
        }
        try {
          const res = compareTwoProportions({ x1: r1, n1, x2: r2, n2, confidence: confPct / 100 });
          const maxInfo = findMaxImprovedDefectCount({ x1: r1, n1, n2, confidence: confPct / 100 });
          const ui = formatABVerdictUi(res, maxInfo, confPct);
          guideState.abN1 = n1;
          guideState.abR1 = r1;
          guideState.abN2 = n2;
          guideState.abR2 = r2;
          guideState.abConf = confPct;
          outEl.innerHTML = `${ui.pillHtml}<span class="ab-verdict-text">${escHtml(ui.mainTxt)}</span>`;
          subEl.textContent = ui.subTxt;
          if (boundEl) {
            boundEl.textContent = ui.boundTxt;
            boundEl.classList.toggle('is-warn', ui.isWarnBound);
          }
          if (copyBtn) { copyBtn.disabled = false; copyBtn.dataset.copyTxt = buildABCopyText(n1, r1, n2, r2, confPct, res, maxInfo); }
          if (goBtn) goBtn.disabled = false;
        } catch (err) {
          outEl.textContent = '—';
          subEl.textContent = err.message;
          if (boundEl) { boundEl.textContent = ''; boundEl.classList.remove('is-warn'); }
          if (copyBtn) { copyBtn.disabled = true; copyBtn.dataset.copyTxt = ''; }
          if (goBtn) goBtn.disabled = true;
        }
      };
      sBody.querySelectorAll('[data-abconf]').forEach(ch => {
        ch.addEventListener('click', () => {
          confEl.value = ch.dataset.abconf;
          upd();
        });
      });
      [n1El, r1El, n2El, r2El, confEl].forEach(el => el?.addEventListener('input', upd));
      copyBtn?.addEventListener('click', () => copyTextToClipboard(copyBtn.dataset.copyTxt || ''));
      goBtn?.addEventListener('click', () => {
        ctx.navigateTo('planning', 'ab_test', {
          fromGuide: { mode: 'ab_prop', x1: guideState.abR1, n1: guideState.abN1, x2: guideState.abR2, n2: guideState.abN2, conf: guideState.abConf },
        });
      });
      return;
    }

    if (guideState.sampleTab === 'wbx') {
      const betaEl = sBody.querySelector('#gq-wbx-beta');
      const lifeEl = sBody.querySelector('#gq-wbx-life');
      const timeEl = sBody.querySelector('#gq-wbx-time');
      const bxEl = sBody.querySelector('#gq-wbx-bx');
      const confEl = sBody.querySelector('#gq-wbx-conf');
      const cEl = sBody.querySelector('#gq-wbx-c');
      const outEl = sBody.querySelector('#gq-wbx-out');
      const subEl = sBody.querySelector('#gq-wbx-sub');
      const boundEl = sBody.querySelector('#gq-wbx-bound');
      const copyBtn = sBody.querySelector('#gq-wbx-copy');
      const goBtn = sBody.querySelector('#gq-wbx-go');

      const upd = () => {
        const beta = parseFloat(betaEl.value);
        const life = parseFloat(lifeEl.value);
        const time = parseFloat(timeEl.value);
        const bx = parseFloat(bxEl.value);
        const conf = parseFloat(confEl.value);
        const cAllow = readStrictNum(cEl);
        const lifeLabel = sBody.querySelector('label[for="gq-wbx-life"]');
        if (lifeLabel && Number.isFinite(bx) && bx > 0 && bx < 100) {
          lifeLabel.textContent = `목표 B${bx}`;
        }
        if (!Number.isFinite(beta) || !Number.isFinite(life) || !Number.isFinite(time) || !Number.isFinite(bx) || !Number.isFinite(conf) || !Number.isInteger(cAllow) || cAllow < 0) {
          outEl.textContent = '—';
          subEl.textContent = '유효한 수치 입력 (c는 0 이상 정수)';
          if (boundEl) boundEl.textContent = '';
          if (copyBtn) { copyBtn.disabled = true; copyBtn.dataset.copyTxt = ''; }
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
            const bTxt = formatPer1000Bound(bx / 100, conf);
            outEl.textContent = `${fmtInt(res.n)}대`;
            subEl.textContent = `B${bx}=${fmtInt(life)}${unitShort} · t=${fmtInt(time)}${unitShort} · β=${beta}`;
            if (boundEl) boundEl.textContent = bTxt;
            if (copyBtn) { copyBtn.disabled = false; copyBtn.dataset.copyTxt = buildWbxCopyText(beta, life, bx, time, conf, cAllow, res.n, unitShort, bTxt); }
            if (goBtn) goBtn.disabled = false;
          } else {
            outEl.textContent = '—';
            subEl.textContent = '탐색 한도(100,000개) 초과';
            if (boundEl) boundEl.textContent = '';
            if (copyBtn) { copyBtn.disabled = true; copyBtn.dataset.copyTxt = ''; }
            if (goBtn) goBtn.disabled = true;
          }
        } catch (err) {
          outEl.textContent = '—';
          subEl.textContent = err.message;
          if (boundEl) boundEl.textContent = '';
          if (copyBtn) { copyBtn.disabled = true; copyBtn.dataset.copyTxt = ''; }
          if (goBtn) goBtn.disabled = true;
        }
      };
      [betaEl, lifeEl, timeEl, bxEl, confEl, cEl].forEach(el => el?.addEventListener('input', upd));
      copyBtn?.addEventListener('click', () => copyTextToClipboard(copyBtn.dataset.copyTxt || ''));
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

    sBody.querySelectorAll('[data-srmode]').forEach(btn => {
      btn.addEventListener('click', () => {
        guideState.srMode = btn.dataset.srmode;
        sBody.innerHTML = renderSampleCalcBody(unit);
        bindSampleHandlers();
      });
    });

    const cEl = sBody.querySelector('#gq-sr-c');
    const allowEl = sBody.querySelector('#gq-sr-allow');
    const outEl = sBody.querySelector('#gq-sr-out');
    const subEl = sBody.querySelector('#gq-sr-sub');
    const boundEl = sBody.querySelector('#gq-sr-bound');
    const copyBtn = sBody.querySelector('#gq-sr-copy');
    const goBtn = sBody.querySelector('#gq-sr-go');

    if (guideState.srMode === 'reliability') {
      const nEl = sBody.querySelector('#gq-sr-n');
      const upd = () => {
        const c = parseFloat(cEl.value);
        const nVal = readStrictNum(nEl);
        const cAllow = readStrictNum(allowEl);
        if (!Number.isFinite(c) || c <= 0 || c >= 100 || !Number.isInteger(nVal) || nVal < 1 || !Number.isInteger(cAllow) || cAllow < 0) {
          outEl.textContent = '—';
          subEl.textContent = 'C: 0~100%, n ≥ 1 정수, c ≥ 0 정수';
          if (boundEl) boundEl.textContent = '';
          if (copyBtn) { copyBtn.disabled = true; copyBtn.dataset.copyTxt = ''; }
          if (goBtn) goBtn.disabled = true;
          return;
        }
        if (cAllow >= nVal) {
          outEl.textContent = '—';
          subEl.textContent = '허용 고장수(c)는 시료수(n)보다 작아야 합니다';
          if (boundEl) boundEl.textContent = '';
          if (copyBtn) { copyBtn.disabled = true; copyBtn.dataset.copyTxt = ''; }
          if (goBtn) goBtn.disabled = true;
          return;
        }
        const res = calculateBinomialReliability(c / 100, nVal, cAllow);
        guideState.srConf = c;
        guideState.srN = nVal;
        guideState.srC = cAllow;
        const bTxt = formatPer1000Bound(res.maxDefectRate, c);
        outEl.textContent = `R ≥ ${res.reliabilityPct.toFixed(2)}%`;
        subEl.textContent = `상한 불량률 ≤ ${res.maxDefectPct.toFixed(2)}% · n=${fmtInt(nVal)} · c=${cAllow} · C=${c}%`;
        if (boundEl) boundEl.textContent = bTxt;
        if (copyBtn) { copyBtn.disabled = false; copyBtn.dataset.copyTxt = buildSRCopyText('reliability', c, nVal, cAllow, res.reliabilityPct, bTxt); }
        if (goBtn) goBtn.disabled = false;
      };
      [cEl, nEl, allowEl].forEach(el => el?.addEventListener('input', upd));
      copyBtn?.addEventListener('click', () => copyTextToClipboard(copyBtn.dataset.copyTxt || ''));
      goBtn?.addEventListener('click', () => {
        ctx.navigateTo('planning', 'success_run', {
          fromGuide: { mode: 'sr', srMode: 'reliability', conf: guideState.srConf, n: guideState.srN, c: guideState.srC },
        });
      });
      return;
    }

    const rEl = sBody.querySelector('#gq-sr-r');
    const upd = () => {
      const c = parseFloat(cEl.value);
      const r = parseFloat(rEl.value);
      const cAllow = readStrictNum(allowEl);
      if (!Number.isFinite(c) || !Number.isFinite(r) || c <= 0 || c >= 100 || r <= 0 || r >= 100 || !Number.isInteger(cAllow) || cAllow < 0) {
        outEl.textContent = '—';
        subEl.textContent = 'C·R: 0~100%, c: 0 이상 정수';
        if (boundEl) boundEl.textContent = '';
        if (copyBtn) { copyBtn.disabled = true; copyBtn.dataset.copyTxt = ''; }
        if (goBtn) goBtn.disabled = true;
        return;
      }
      const n = calculateBinomialSampleSize(c / 100, r / 100, cAllow);
      if (n > 0) {
        guideState.srConf = c;
        guideState.srRel = r;
        guideState.srC = cAllow;
        const bTxt = formatPer1000Bound(1 - r / 100, c);
        outEl.textContent = `${fmtInt(n)}대`;
        subEl.textContent = `c=${cAllow} · C=${c}% · R=${r}%`;
        if (boundEl) boundEl.textContent = bTxt;
        if (copyBtn) { copyBtn.disabled = false; copyBtn.dataset.copyTxt = buildSRCopyText('sample_size', c, r, cAllow, n, bTxt); }
        if (goBtn) goBtn.disabled = false;
      } else {
        outEl.textContent = '—';
        subEl.textContent = '탐색 한도(100,000개) 초과';
        if (boundEl) boundEl.textContent = '';
        if (copyBtn) { copyBtn.disabled = true; copyBtn.dataset.copyTxt = ''; }
        if (goBtn) goBtn.disabled = true;
      }
    };
    [cEl, rEl, allowEl].forEach(el => el?.addEventListener('input', upd));
    copyBtn?.addEventListener('click', () => copyTextToClipboard(copyBtn.dataset.copyTxt || ''));
    goBtn?.addEventListener('click', () => {
      ctx.navigateTo('planning', 'success_run', {
        fromGuide: { mode: 'sr', srMode: 'sample_size', conf: guideState.srConf, rel: guideState.srRel, c: guideState.srC },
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
    const boundEl = aBody.querySelector('#gq-acc-bound');
    const pinDeltaEl = aBody.querySelector('#gq-acc-pin-delta');
    const pinBtn = aBody.querySelector('#gq-acc-pin');
    const copyBtn = aBody.querySelector('#gq-acc-copy');
    const goBtn = aBody.querySelector('#gq-acc-go');
    const tradeoffEl = aBody.querySelector('#gq-acc-tradeoff');
    const advSumEl = aBody.querySelector('#gq-acc-adv-sum');
    const advEl = aBody.querySelector('#gq-acc-adv');
    let lastValidResult = null;

    advEl?.addEventListener('toggle', () => {
      guideState.accAdvOpen = Boolean(advEl.open);
    });

    aBody.querySelectorAll('[data-agoal]').forEach(btn => {
      btn.addEventListener('click', () => {
        guideState.accGoal = btn.dataset.agoal;
        guideState.accPin = null;
        aBody.innerHTML = renderAccCalcBody(unit);
        bindAccHandlers();
      });
    });

    const bindTradeoffChips = () => {
      tradeoffEl?.querySelectorAll('.guide-tradeoff-chip').forEach(chip => {
        chip.addEventListener('click', () => {
          const kind = chip.dataset.toKind;
          const val = chip.dataset.toVal;
          const target = kind === 'n' ? aBody.querySelector('#gq-acc-n') : aBody.querySelector('#gq-acc-time');
          if (target) {
            target.value = val;
            target.dispatchEvent(new Event('input', { bubbles: true }));
          }
        });
      });
    };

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
      const nRaw = nEl ? readStrictNum(nEl) : guideState.accNSample;
      const timeVal = timeEl ? parseFloat(timeEl.value) : guideState.accTestTime;

      const lifeLabel = aBody.querySelector('label[for="gq-acc-life"]');
      if (lifeLabel && Number.isFinite(bxVal) && bxVal > 0 && bxVal < 100) {
        lifeLabel.textContent = `목표 B${bxVal}`;
      }
      if (advSumEl && Number.isFinite(betaVal) && Number.isFinite(bxVal) && Number.isFinite(confVal)) {
        advSumEl.textContent = `β=${betaVal} · B${bxVal} · C=${confVal}% · c=0`;
      }

      const clearAccOut = (msg) => {
        outEl.textContent = '—';
        subEl.textContent = msg;
        lastValidResult = null;
        if (boundEl) boundEl.textContent = '';
        if (pinDeltaEl) { pinDeltaEl.textContent = ''; pinDeltaEl.classList.remove('is-better', 'is-worse'); pinDeltaEl.style.display = 'none'; }
        if (tradeoffEl) tradeoffEl.innerHTML = '';
        if (pinBtn) pinBtn.disabled = true;
        if (copyBtn) { copyBtn.disabled = true; copyBtn.dataset.copyTxt = ''; }
        if (goBtn) goBtn.disabled = true;
      };

      if (!Object.values(sp).every(Number.isFinite) || !Number.isFinite(betaVal) || !Number.isFinite(bxVal) || !Number.isFinite(confVal)) {
        clearAccOut('유효한 숫자 입력');
        return;
      }
      if (goal !== 'life' && !Number.isFinite(targetLifeVal)) {
        clearAccOut('유효한 목표 수명 입력');
        return;
      }
      if (goal !== 'sample_size' && (!Number.isInteger(nRaw) || nRaw < 1)) {
        clearAccOut('시료 수(n)는 1 이상 정수');
        return;
      }
      if (goal !== 'test_time' && !Number.isFinite(timeVal)) {
        clearAccOut('유효한 시험 기간 입력');
        return;
      }

      try {
        const dp = {
          beta: betaVal,
          bxPercent: bxVal,
          confidence: confVal,
          targetLife: targetLifeVal,
          nSample: nRaw,
          testTime: timeVal,
          goal,
        };
        const res = computeAccQuickResult(model, sp, dp, effUnit);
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
        if (res.ok) {
          lastValidResult = res;
          const bTxt = formatPer1000Bound(bxVal / 100, confVal);
          if (boundEl) boundEl.textContent = bTxt;
          if (copyBtn) {
            copyBtn.disabled = false;
            copyBtn.dataset.copyTxt = buildAccCopyText(model, sp, dp, res.af, res, effUnit, bTxt);
          }
          if (pinBtn) pinBtn.disabled = false;
          if (pinDeltaEl) {
            const expectedUnit = goal === 'sample_size' ? '대' : effUnit;
            if (guideState.accPin && !isAccPinMatch(guideState.accPin, model, goal, expectedUnit, unit)) {
              guideState.accPin = null;
              if (pinBtn) { pinBtn.classList.remove('active'); pinBtn.textContent = '기준 고정'; }
            }
            const matched = isAccPinMatch(guideState.accPin, model, goal, expectedUnit, unit);
            const delta = matched ? formatPinDelta(guideState.accPin, res.primaryVal, res.primaryUnit) : '';
            const tone = matched ? getPinDeltaTone(guideState.accPin, res.primaryVal) : '';
            pinDeltaEl.textContent = delta;
            pinDeltaEl.classList.remove('is-better', 'is-worse');
            if (tone) pinDeltaEl.classList.add(tone);
            pinDeltaEl.style.display = delta ? 'block' : 'none';
          }
        } else {
          lastValidResult = null;
          if (boundEl) boundEl.textContent = '';
          if (pinDeltaEl) { pinDeltaEl.textContent = ''; pinDeltaEl.classList.remove('is-better', 'is-worse'); pinDeltaEl.style.display = 'none'; }
          if (pinBtn) pinBtn.disabled = true;
          if (copyBtn) { copyBtn.disabled = true; copyBtn.dataset.copyTxt = ''; }
        }
        if (tradeoffEl) {
          tradeoffEl.innerHTML = buildAccTradeoffHtml(model, sp, dp, effUnit);
          bindTradeoffChips();
        }
        if (goBtn) goBtn.disabled = !res.ok;
      } catch (err) {
        clearAccOut(err.message);
      }
    };

    bindTradeoffChips();
    pinBtn?.addEventListener('click', () => {
      const goal = guideState.accGoal;
      const expectedUnit = goal === 'sample_size' ? '대' : effUnit;
      if (isAccPinMatch(guideState.accPin, model, goal, expectedUnit, unit)) {
        guideState.accPin = null;
        pinBtn.classList.remove('active');
        pinBtn.textContent = '기준 고정';
        if (pinDeltaEl) { pinDeltaEl.textContent = ''; pinDeltaEl.classList.remove('is-better', 'is-worse'); pinDeltaEl.style.display = 'none'; }
        return;
      }
      if (!lastValidResult) {
        try {
          const betaVal = parseFloat(aBody.querySelector('#gq-acc-beta')?.value);
          const bxVal = parseFloat(aBody.querySelector('#gq-acc-bx')?.value);
          const confVal = parseFloat(aBody.querySelector('#gq-acc-conf')?.value);
          const targetLifeVal = parseFloat(aBody.querySelector('#gq-acc-life')?.value);
          const nRaw = Number(aBody.querySelector('#gq-acc-n')?.value);
          const timeVal = parseFloat(aBody.querySelector('#gq-acc-time')?.value);
          lastValidResult = computeAccQuickResult(model, readStressParams(), {
            beta: Number.isFinite(betaVal) ? betaVal : guideState.accBeta,
            bxPercent: Number.isFinite(bxVal) ? bxVal : guideState.accBx,
            confidence: Number.isFinite(confVal) ? confVal : guideState.accConf,
            targetLife: Number.isFinite(targetLifeVal) ? targetLifeVal : guideState.accTargetLife,
            nSample: Number.isInteger(nRaw) && nRaw >= 1 ? nRaw : guideState.accNSample,
            testTime: Number.isFinite(timeVal) ? timeVal : guideState.accTestTime,
            goal,
          }, effUnit);
        } catch {
          return;
        }
      }
      if (lastValidResult && Number.isFinite(lastValidResult.primaryVal) && lastValidResult.primaryVal > 0) {
        guideState.accPin = {
          val: lastValidResult.primaryVal,
          unit: lastValidResult.primaryUnit,
          label: lastValidResult.outText,
          goal,
          model,
          globalUnit: unit,
        };
        pinBtn.classList.add('active');
        pinBtn.textContent = '기준 해제';
        if (pinDeltaEl) {
          pinDeltaEl.textContent = formatPinDelta(guideState.accPin, lastValidResult.primaryVal, lastValidResult.primaryUnit);
          pinDeltaEl.classList.remove('is-better', 'is-worse');
          pinDeltaEl.style.display = 'block';
        }
      }
    });
    copyBtn?.addEventListener('click', () => copyTextToClipboard(copyBtn.dataset.copyTxt || ''));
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
          bindQuickLifeHandlers(rxEl);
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
        bindQuickLifeHandlers(rxEl);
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
      guideState.accPin = null;
      container.querySelectorAll('[data-atab]').forEach(b => b.classList.toggle('active', b.dataset.atab === guideState.accTab));
      const aBody = container.querySelector('#guide-acc-body');
      if (aBody) {
        aBody.innerHTML = renderAccCalcBody(unit);
        bindAccHandlers();
      }
    });
  });

  bindGoButtons(container);
  bindQuickLifeHandlers(container.querySelector('#guide-rx-card'));
  bindChoiceButtons();
  bindSampleHandlers();
  bindAccHandlers();
  bindCommonInteractions(container);
}

export function unmountGuideView() {}
