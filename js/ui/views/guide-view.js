/**
 * guide-view.js — 첫 화면(모듈 선택 · 퀵 계산기 · 판독 기준)
 */

import { DECISION_STEPS, EA_BENCHMARKS } from '../../insights/advisor.js';
import { calculateBinomialSampleSize } from '../../engines/sample-planning.js';
import { computeAF } from '../../engines/acceleration.js';
import {
  escHtml,
  fmtInt,
  formatAFTranslation,
  formatFITTranslation,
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
  quickTab: 'fit',
  cheatTab: 'rules',
  mtbf: 100000,
  srConf: 90,
  srRel: 90,
  afEa: 0.7,
  afTu: 55,
  afTs: 125,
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

function renderQuickCalcBody() {
  if (guideState.quickTab === 'sr') {
    const c = guideState.srConf;
    const r = guideState.srRel;
    let n = -1;
    let msg = '';
    if (c > 0 && c < 100 && r > 0 && r < 100) {
      n = calculateBinomialSampleSize(c / 100, r / 100, 0);
      msg = n > 0 ? `c=0 · C=${c}% · R=${r}%` : '탐색 한도(100,000개) 초과';
    } else {
      msg = '0% 초과 100% 미만';
    }
    return `
      <div class="grid-2">
        <div>
          <label for="gq-sr-c" style="font-size:0.78rem">신뢰수준 (C)</label>
          <div class="input-with-unit"><input type="number" id="gq-sr-c" value="${c}" min="1" max="99.9" step="1"><span class="input-unit">%</span></div>
        </div>
        <div>
          <label for="gq-sr-r" style="font-size:0.78rem">목표 신뢰도 (R)</label>
          <div class="input-with-unit"><input type="number" id="gq-sr-r" value="${r}" min="1" max="99.9" step="1"><span class="input-unit">%</span></div>
        </div>
      </div>
      <div class="guide-quick-result">
        <div>
          <div class="guide-quick-val" id="gq-sr-out">${n > 0 ? `${fmtInt(n)}대` : '—'}</div>
          <div class="guide-quick-sub" id="gq-sr-sub">${escHtml(msg)}</div>
        </div>
        <button type="button" class="btn btn-secondary btn-xs" id="gq-sr-go">시료수 계획 →</button>
      </div>
    `;
  }
  if (guideState.quickTab === 'af') {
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
          <div class="guide-quick-val" id="gq-af-out">${Number.isFinite(afVal) ? `${afVal.toLocaleString('ko-KR', { maximumFractionDigits: afVal >= 100 ? 1 : 2 })}×` : '—'}</div>
          <div class="guide-quick-sub" id="gq-af-sub">${escHtml(sub)}</div>
        </div>
        <button type="button" class="btn btn-secondary btn-xs" id="gq-af-go">가속 시험 설계 →</button>
      </div>
    `;
  }
  const mtbf = guideState.mtbf;
  const fit = 1e9 / mtbf;
  const afr = (1 - Math.exp(-8760 / mtbf)) * 100;
  const fitTrans = formatFITTranslation(afr);
  return `
    <div class="grid-3">
      <div>
        <label for="gq-mtbf" style="font-size:0.78rem">MTBF</label>
        <div class="input-with-unit"><input type="number" id="gq-mtbf" value="${Math.round(mtbf)}" min="1" step="1000"><span class="input-unit">h</span></div>
      </div>
      <div>
        <label for="gq-fit" style="font-size:0.78rem">고장률</label>
        <div class="input-with-unit"><input type="number" id="gq-fit" value="${Math.round(fit)}" min="0.1" step="100"><span class="input-unit">FIT</span></div>
      </div>
      <div>
        <label for="gq-afr" style="font-size:0.78rem">연간 AFR</label>
        <div class="input-with-unit"><input type="number" id="gq-afr" value="${Number(afr.toFixed(3))}" min="0.001" max="99.9" step="0.1"><span class="input-unit">%</span></div>
      </div>
    </div>
    <div class="guide-quick-result">
      <div>
        <div class="guide-quick-val" id="gq-fit-out">${escHtml(fitTrans || `FIT ${Math.round(fit).toLocaleString('ko-KR')}`)}</div>
        <div class="guide-quick-sub">8,760h/년 · 지수분포 기준</div>
      </div>
    </div>
  `;
}

function renderCheatBody() {
  if (guideState.cheatTab === 'ea') {
    return `
      <div class="table-wrapper">
        <table class="guide-ea-table">
          <thead><tr><th>고장 메커니즘</th><th>Ea</th><th>조건 예시</th><th>규격</th><th></th></tr></thead>
          <tbody>
            ${EA_BENCHMARKS.map((b, i) => `
              <tr class="js-ea-apply" data-idx="${i}">
                <td><strong>${escHtml(b.name)}</strong></td>
                <td class="nowrap-cell"><strong>${b.ea} eV</strong></td>
                <td class="nowrap-cell">${b.tUse}°C → ${b.tStress}°C</td>
                <td class="muted-text nowrap-cell">${escHtml(b.std)}</td>
                <td class="guide-ea-arrow">→</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    `;
  }
  return `
    <div class="guide-bathtub-bar" aria-label="Weibull 형상모수 기준">
      <div class="guide-bath-seg infant">
        <strong>β &lt; 1 · 초기</strong>
        <span>번인 · 선별 대상</span>
      </div>
      <div class="guide-bath-seg random">
        <strong>β ≈ 1 · 우발</strong>
        <span>스트레스 마진 관리</span>
      </div>
      <div class="guide-bath-seg wear">
        <strong>β &gt; 1 · 마모</strong>
        <span>예방교체 · 내구 설계</span>
      </div>
    </div>
    <div class="guide-rule-grid">
      <div class="guide-rule-chip"><strong>p &lt; 0.05</strong><span>차이 · 가속 인자 유의</span></div>
      <div class="guide-rule-chip"><strong>ΔAICc &lt; 2</strong><span>분포 간 우열 미미</span></div>
      <div class="guide-rule-chip"><strong>r ≤ 15건</strong><span>Profile LR CI 권장</span></div>
      <div class="guide-rule-chip"><strong>AF &gt; 100×</strong><span>과가속 메커니즘 점검</span></div>
    </div>
  `;
}

export function mountGuideView(container, ctx) {
  const resume = readResumeDraft();
  const { step, choice } = getActiveStepAndChoice();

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
          <h3>퀵 계산기</h3>
          <div class="seg-tabs" style="margin:0">
            <button type="button" class="seg-btn${guideState.quickTab === 'fit' ? ' active' : ''}" data-qtab="fit">FIT↔MTBF</button>
            <button type="button" class="seg-btn${guideState.quickTab === 'sr' ? ' active' : ''}" data-qtab="sr">무고장 n</button>
            <button type="button" class="seg-btn${guideState.quickTab === 'af' ? ' active' : ''}" data-qtab="af">온도 AF</button>
          </div>
        </div>
        <div id="guide-quick-body">${renderQuickCalcBody()}</div>
      </div>

      <div class="glass-card">
        <div class="guide-panel-head">
          <h3>판독 기준</h3>
          <div class="seg-tabs" style="margin:0">
            <button type="button" class="seg-btn${guideState.cheatTab === 'rules' ? ' active' : ''}" data-ctab="rules">핵심 기준</button>
            <button type="button" class="seg-btn${guideState.cheatTab === 'ea' ? ' active' : ''}" data-ctab="ea">대표 Ea</button>
          </div>
        </div>
        <div id="guide-cheat-body">${renderCheatBody()}</div>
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

  const bindQuickHandlers = () => {
    const qBody = container.querySelector('#guide-quick-body');
    if (!qBody) return;
    bindCommonInteractions(qBody);

    if (guideState.quickTab === 'fit') {
      const mEl = qBody.querySelector('#gq-mtbf');
      const fEl = qBody.querySelector('#gq-fit');
      const aEl = qBody.querySelector('#gq-afr');
      const outEl = qBody.querySelector('#gq-fit-out');
      const syncFit = (src) => {
        let mtbf = guideState.mtbf;
        const setInvalid = (msg) => {
          if (src !== 'mtbf') mEl.value = '';
          if (src !== 'fit') fEl.value = '';
          if (src !== 'afr') aEl.value = '';
          if (outEl) outEl.textContent = msg;
        };
        if (src === 'mtbf') {
          const v = parseFloat(mEl.value);
          if (!Number.isFinite(v) || v <= 0) { setInvalid('—'); return; }
          mtbf = v;
        } else if (src === 'fit') {
          const v = parseFloat(fEl.value);
          if (!Number.isFinite(v) || v <= 0) { setInvalid('—'); return; }
          mtbf = 1e9 / v;
        } else {
          const v = parseFloat(aEl.value);
          if (!Number.isFinite(v) || v <= 0 || v >= 100) { setInvalid('0% 초과 100% 미만'); return; }
          mtbf = -8760 / Math.log(1 - v / 100);
        }
        guideState.mtbf = mtbf;
        const fit = 1e9 / mtbf;
        const afr = (1 - Math.exp(-8760 / mtbf)) * 100;
        if (src !== 'mtbf') mEl.value = mtbf >= 10 ? String(Math.round(mtbf)) : String(Number(mtbf.toPrecision(4)));
        if (src !== 'fit') fEl.value = fit >= 10 ? String(Math.round(fit)) : String(Number(fit.toPrecision(4)));
        if (src !== 'afr') aEl.value = afr < 0.001 ? String(Number(afr.toExponential(2))) : String(Number(afr.toFixed(afr < 0.1 ? 4 : 3)));
        if (outEl) {
          const per1k = (afr / 100) * 1000;
          if (per1k < 0.1) {
            const per100k = (afr / 100) * 100000;
            outEl.textContent = per100k >= 0.1 ? `연간 10만 대당 약 ${per100k.toFixed(1)}대` : `FIT ${fit.toFixed(1)}`;
          } else {
            outEl.textContent = formatFITTranslation(afr) || `FIT ${Math.round(fit).toLocaleString('ko-KR')}`;
          }
        }
      };
      mEl?.addEventListener('input', () => syncFit('mtbf'));
      fEl?.addEventListener('input', () => syncFit('fit'));
      aEl?.addEventListener('input', () => syncFit('afr'));
    } else if (guideState.quickTab === 'sr') {
      const cEl = qBody.querySelector('#gq-sr-c');
      const rEl = qBody.querySelector('#gq-sr-r');
      const outEl = qBody.querySelector('#gq-sr-out');
      const subEl = qBody.querySelector('#gq-sr-sub');
      const upd = () => {
        const c = parseFloat(cEl.value);
        const r = parseFloat(rEl.value);
        const goBtn = qBody.querySelector('#gq-sr-go');
        if (!Number.isFinite(c) || !Number.isFinite(r) || c <= 0 || c >= 100 || r <= 0 || r >= 100) {
          outEl.textContent = '—';
          subEl.textContent = '0% 초과 100% 미만';
          if (goBtn) goBtn.disabled = true;
          return;
        }
        const n = calculateBinomialSampleSize(c / 100, r / 100, 0);
        if (n > 0) {
          guideState.srConf = c;
          guideState.srRel = r;
          outEl.textContent = `${fmtInt(n)}대`;
          subEl.textContent = `c=0 · C=${c}% · R=${r}%`;
          if (goBtn) goBtn.disabled = false;
        } else {
          outEl.textContent = '—';
          subEl.textContent = '탐색 한도(100,000개) 초과';
          if (goBtn) goBtn.disabled = true;
        }
      };
      cEl?.addEventListener('input', upd);
      rEl?.addEventListener('input', upd);
      qBody.querySelector('#gq-sr-go')?.addEventListener('click', () => {
        ctx.navigateTo('planning', 'success_run', { fromGuide: { conf: guideState.srConf, rel: guideState.srRel } });
      });
    } else {
      const eaEl = qBody.querySelector('#gq-af-ea');
      const tuEl = qBody.querySelector('#gq-af-tu');
      const tsEl = qBody.querySelector('#gq-af-ts');
      const outEl = qBody.querySelector('#gq-af-out');
      const subEl = qBody.querySelector('#gq-af-sub');
      const upd = () => {
        const ea = parseFloat(eaEl.value);
        const tu = parseFloat(tuEl.value);
        const ts = parseFloat(tsEl.value);
        const goBtn = qBody.querySelector('#gq-af-go');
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
          outEl.textContent = af >= 1e6 ? `${af.toExponential(2)}×` : `${af.toLocaleString('ko-KR', { maximumFractionDigits: af >= 100 ? 1 : 2 })}×`;
          subEl.textContent = `${tr || 'Arrhenius 기준'}${af > 100 ? ' · 과가속 주의' : ''}`;
          if (goBtn) goBtn.disabled = false;
        } catch (err) {
          outEl.textContent = '—';
          subEl.textContent = err.message;
          if (goBtn) goBtn.disabled = true;
        }
      };
      eaEl?.addEventListener('input', upd);
      tuEl?.addEventListener('input', upd);
      tsEl?.addEventListener('input', upd);
      qBody.querySelector('#gq-af-go')?.addEventListener('click', () => {
        ctx.navigateTo('acceleration', 'design', {
          fromGuide: { model: 'arrhenius', ea: guideState.afEa, tUse: guideState.afTu, tStress: guideState.afTs },
        });
      });
    }
  };

  const bindCheatHandlers = () => {
    const cBody = container.querySelector('#guide-cheat-body');
    if (!cBody) return;
    cBody.querySelectorAll('.js-ea-apply').forEach(tr => {
      tr.addEventListener('click', () => {
        const b = EA_BENCHMARKS[Number(tr.dataset.idx)];
        if (!b) return;
        ctx.navigateTo('acceleration', 'design', {
          fromGuide: { model: b.model, ea: b.ea, tUse: b.tUse, tStress: b.tStress },
        });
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

  container.querySelectorAll('[data-qtab]').forEach(btn => {
    btn.addEventListener('click', () => {
      guideState.quickTab = btn.dataset.qtab;
      container.querySelectorAll('[data-qtab]').forEach(b => b.classList.toggle('active', b.dataset.qtab === guideState.quickTab));
      const qBody = container.querySelector('#guide-quick-body');
      if (qBody) {
        qBody.innerHTML = renderQuickCalcBody();
        bindQuickHandlers();
      }
    });
  });

  container.querySelectorAll('[data-ctab]').forEach(btn => {
    btn.addEventListener('click', () => {
      guideState.cheatTab = btn.dataset.ctab;
      container.querySelectorAll('[data-ctab]').forEach(b => b.classList.toggle('active', b.dataset.ctab === guideState.cheatTab));
      const cBody = container.querySelector('#guide-cheat-body');
      if (cBody) {
        cBody.innerHTML = renderCheatBody();
        bindCheatHandlers();
      }
    });
  });

  bindGoButtons(container);
  bindChoiceButtons();
  bindQuickHandlers();
  bindCheatHandlers();
  bindCommonInteractions(container);
}

export function unmountGuideView() {}
