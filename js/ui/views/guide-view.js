/**
 * guide-view.js — 첫 화면(모듈 선택 · 시료수/가속시험 퀵 계산기)
 */

import { DECISION_STEPS } from '../../insights/advisor.js';
import { calculateBinomialSampleSize, calculateWeibullBxSampleSize } from '../../engines/sample-planning.js';
import { computeAF } from '../../engines/acceleration.js';
import {
  escHtml,
  fmtInt,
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
};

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
      <span class="badge-chip">${escHtml(choice.badge)}</span>
    </div>
    <h3 class="guide-rx-title">${escHtml(choice.label)}</h3>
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

function renderAccCalcBody() {
  if (guideState.accTab === 'peck') {
    let afVal = NaN;
    let sub = '';
    try {
      afVal = computeAF('peck', {
        ea: guideState.pkEa,
        nPeck: guideState.pkN,
        tUse: guideState.pkTu,
        rhUse: guideState.pkRhU,
        tStress: guideState.pkTs,
        rhStress: guideState.pkRhS,
      });
      const tr = formatAFTranslation(afVal, false);
      sub = `${tr || 'Peck 기준'}${afVal > 100 ? ' · 과가속 주의' : ''}`;
    } catch (err) {
      sub = err.message;
    }
    return `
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
      </div>
      <div class="guide-quick-result">
        <div>
          <div class="guide-quick-val" id="gq-pk-out">${fmtAF(afVal)}</div>
          <div class="guide-quick-sub" id="gq-pk-sub">${escHtml(sub)}</div>
        </div>
        <button type="button" class="btn btn-secondary btn-xs" id="gq-pk-go"${Number.isFinite(afVal) ? '' : ' disabled'}>가속 시험 설계 →</button>
      </div>
    `;
  }

  if (guideState.accTab === 'coffin_manson') {
    let afVal = NaN;
    let sub = '';
    try {
      afVal = computeAF('coffin_manson', {
        m: guideState.cmM,
        dtUse: guideState.cmDtU,
        dtStress: guideState.cmDtS,
      });
      const tr = formatAFTranslation(afVal, true);
      sub = `${tr || 'Coffin-Manson 기준'}${afVal > 100 ? ' · 과가속 주의' : ''}`;
    } catch (err) {
      sub = err.message;
    }
    return `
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
      </div>
      <div class="guide-quick-result">
        <div>
          <div class="guide-quick-val" id="gq-cm-out">${fmtAF(afVal)}</div>
          <div class="guide-quick-sub" id="gq-cm-sub">${escHtml(sub)}</div>
        </div>
        <button type="button" class="btn btn-secondary btn-xs" id="gq-cm-go"${Number.isFinite(afVal) ? '' : ' disabled'}>가속 시험 설계 →</button>
      </div>
    `;
  }

  let afVal = NaN;
  let sub = '';
  try {
    afVal = computeAF('arrhenius', { ea: guideState.afEa, tUse: guideState.afTu, tStress: guideState.afTs });
    const tr = formatAFTranslation(afVal, false);
    sub = `${tr || 'Arrhenius 기준'}${afVal > 100 ? ' · 과가속 주의' : ''}`;
  } catch (err) {
    sub = err.message;
  }
  return `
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
    </div>
    <div class="guide-quick-result">
      <div>
        <div class="guide-quick-val" id="gq-af-out">${fmtAF(afVal)}</div>
        <div class="guide-quick-sub" id="gq-af-sub">${escHtml(sub)}</div>
      </div>
      <button type="button" class="btn btn-secondary btn-xs" id="gq-af-go"${Number.isFinite(afVal) ? '' : ' disabled'}>가속 시험 설계 →</button>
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
            ${DECISION_STEPS.map(s => `<button type="button" class="guide-step-pill${s.id === step.id ? ' active' : ''}" data-step="${escHtml(s.id)}">${escHtml(s.label)}</button>`).join('')}
          </div>
          <div class="guide-choice-list" id="guide-choice-list">
            ${step.choices.map(c => `<button type="button" class="guide-choice-btn${c.id === choice.id ? ' active' : ''}" data-choice="${escHtml(c.id)}">
              <strong>${escHtml(c.label)}</strong>
              <span>${escHtml(c.subLabel)}</span>
            </button>`).join('')}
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
        <div id="guide-acc-body">${renderAccCalcBody()}</div>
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

    if (guideState.accTab === 'peck') {
      const eaEl = aBody.querySelector('#gq-pk-ea');
      const nEl = aBody.querySelector('#gq-pk-n');
      const tuEl = aBody.querySelector('#gq-pk-tu');
      const rhuEl = aBody.querySelector('#gq-pk-rhu');
      const tsEl = aBody.querySelector('#gq-pk-ts');
      const rhsEl = aBody.querySelector('#gq-pk-rhs');
      const outEl = aBody.querySelector('#gq-pk-out');
      const subEl = aBody.querySelector('#gq-pk-sub');
      const goBtn = aBody.querySelector('#gq-pk-go');
      const upd = () => {
        const ea = parseFloat(eaEl.value);
        const nPeck = parseFloat(nEl.value);
        const tUse = parseFloat(tuEl.value);
        const rhUse = parseFloat(rhuEl.value);
        const tStress = parseFloat(tsEl.value);
        const rhStress = parseFloat(rhsEl.value);
        if (![ea, nPeck, tUse, rhUse, tStress, rhStress].every(Number.isFinite)) {
          outEl.textContent = '—';
          subEl.textContent = '유효한 숫자 입력';
          if (goBtn) goBtn.disabled = true;
          return;
        }
        try {
          const af = computeAF('peck', { ea, nPeck, tUse, rhUse, tStress, rhStress });
          guideState.pkEa = ea;
          guideState.pkN = nPeck;
          guideState.pkTu = tUse;
          guideState.pkRhU = rhUse;
          guideState.pkTs = tStress;
          guideState.pkRhS = rhStress;
          const tr = formatAFTranslation(af, false);
          outEl.textContent = fmtAF(af);
          subEl.textContent = `${tr || 'Peck 기준'}${af > 100 ? ' · 과가속 주의' : ''}`;
          if (goBtn) goBtn.disabled = false;
        } catch (err) {
          outEl.textContent = '—';
          subEl.textContent = err.message;
          if (goBtn) goBtn.disabled = true;
        }
      };
      [eaEl, nEl, tuEl, rhuEl, tsEl, rhsEl].forEach(el => el?.addEventListener('input', upd));
      goBtn?.addEventListener('click', () => {
        ctx.navigateTo('acceleration', 'design', {
          fromGuide: {
            model: 'peck',
            ea: guideState.pkEa,
            nPeck: guideState.pkN,
            tUse: guideState.pkTu,
            rhUse: guideState.pkRhU,
            tStress: guideState.pkTs,
            rhStress: guideState.pkRhS,
          },
        });
      });
      return;
    }

    if (guideState.accTab === 'coffin_manson') {
      const mEl = aBody.querySelector('#gq-cm-m');
      const dtuEl = aBody.querySelector('#gq-cm-dtu');
      const dtsEl = aBody.querySelector('#gq-cm-dts');
      const outEl = aBody.querySelector('#gq-cm-out');
      const subEl = aBody.querySelector('#gq-cm-sub');
      const goBtn = aBody.querySelector('#gq-cm-go');
      const upd = () => {
        const m = parseFloat(mEl.value);
        const dtUse = parseFloat(dtuEl.value);
        const dtStress = parseFloat(dtsEl.value);
        if (![m, dtUse, dtStress].every(Number.isFinite)) {
          outEl.textContent = '—';
          subEl.textContent = '유효한 숫자 입력';
          if (goBtn) goBtn.disabled = true;
          return;
        }
        try {
          const af = computeAF('coffin_manson', { m, dtUse, dtStress });
          guideState.cmM = m;
          guideState.cmDtU = dtUse;
          guideState.cmDtS = dtStress;
          const tr = formatAFTranslation(af, true);
          outEl.textContent = fmtAF(af);
          subEl.textContent = `${tr || 'Coffin-Manson 기준'}${af > 100 ? ' · 과가속 주의' : ''}`;
          if (goBtn) goBtn.disabled = false;
        } catch (err) {
          outEl.textContent = '—';
          subEl.textContent = err.message;
          if (goBtn) goBtn.disabled = true;
        }
      };
      [mEl, dtuEl, dtsEl].forEach(el => el?.addEventListener('input', upd));
      goBtn?.addEventListener('click', () => {
        ctx.navigateTo('acceleration', 'design', {
          fromGuide: {
            model: 'coffin_manson',
            m: guideState.cmM,
            dtUse: guideState.cmDtU,
            dtStress: guideState.cmDtS,
          },
        });
      });
      return;
    }

    const eaEl = aBody.querySelector('#gq-af-ea');
    const tuEl = aBody.querySelector('#gq-af-tu');
    const tsEl = aBody.querySelector('#gq-af-ts');
    const outEl = aBody.querySelector('#gq-af-out');
    const subEl = aBody.querySelector('#gq-af-sub');
    const goBtn = aBody.querySelector('#gq-af-go');
    const upd = () => {
      const ea = parseFloat(eaEl.value);
      const tu = parseFloat(tuEl.value);
      const ts = parseFloat(tsEl.value);
      if (!Number.isFinite(ea) || !Number.isFinite(tu) || !Number.isFinite(ts)) {
        outEl.textContent = '—';
        subEl.textContent = '유효한 숫자 입력';
        if (goBtn) goBtn.disabled = true;
        return;
      }
      try {
        const af = computeAF('arrhenius', { ea, tUse: tu, tStress: ts });
        guideState.afEa = ea;
        guideState.afTu = tu;
        guideState.afTs = ts;
        const tr = formatAFTranslation(af, false);
        outEl.textContent = fmtAF(af);
        subEl.textContent = `${tr || 'Arrhenius 기준'}${af > 100 ? ' · 과가속 주의' : ''}`;
        if (goBtn) goBtn.disabled = false;
      } catch (err) {
        outEl.textContent = '—';
        subEl.textContent = err.message;
        if (goBtn) goBtn.disabled = true;
      }
    };
    [eaEl, tuEl, tsEl].forEach(el => el?.addEventListener('input', upd));
    goBtn?.addEventListener('click', () => {
      ctx.navigateTo('acceleration', 'design', {
        fromGuide: { model: 'arrhenius', ea: guideState.afEa, tUse: guideState.afTu, tStress: guideState.afTs },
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
        listEl.innerHTML = st.choices.map((c, idx) => `<button type="button" class="guide-choice-btn${idx === 0 ? ' active' : ''}" data-choice="${escHtml(c.id)}">
          <strong>${escHtml(c.label)}</strong>
          <span>${escHtml(c.subLabel)}</span>
        </button>`).join('');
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
        aBody.innerHTML = renderAccCalcBody();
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
