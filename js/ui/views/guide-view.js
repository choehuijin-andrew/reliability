/**
 * guide-view.js — 실무 신뢰성 워크벤치 & 상황별 3초 분석 처방기
 */

import { SCENARIOS, GLOSSARY, DECISION_STEPS, EA_BENCHMARKS } from '../../insights/advisor.js';
import { calculateBinomialSampleSize } from '../../engines/sample-planning.js';
import { computeAF } from '../../engines/acceleration.js';
import {
  escHtml,
  fmtInt,
  formatAFTranslation,
  formatFITTranslation,
  bindCommonInteractions,
} from '../components.js';

const ICON_SVGS = {
  planning: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h8M8 14h4"/></svg>`,
  acceleration: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>`,
  analysis: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`,
  warranty: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  degradation: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 17 13.5 8.5 8.5 13.5 2 7"/><polyline points="16 17 22 17 22 11"/></svg>`,
  system: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="9" width="5" height="6" rx="1"/><rect x="9.5" y="4" width="5" height="6" rx="1"/><rect x="9.5" y="14" width="5" height="6" rx="1"/><rect x="17" y="9" width="5" height="6" rx="1"/><path d="M7 12h1.5v-5h1M8.5 12v5h1M14.5 7h1v5H17M14.5 17h1v-5"/></svg>`,
};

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
  // 퀵 계산기 상태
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
  return `
    <div class="guide-rx-head">
      <span class="badge-chip">${escHtml(choice.badge)}</span>
      <span class="muted-text" style="font-size:0.74rem">추천 분석 경로</span>
    </div>
    <h3 class="guide-rx-title">${escHtml(choice.label)}</h3>
    <p class="guide-rx-why">${escHtml(choice.why)}</p>
    <div class="guide-rx-meta">
      <div>
        <strong>필요한 입력 데이터</strong>
        <ul>${choice.need.map(item => `<li>${escHtml(item)}</li>`).join('')}</ul>
      </div>
      <div class="guide-rx-output"><strong>핵심 결과물:</strong> ${escHtml(choice.output)}</div>
    </div>
    <button type="button" class="btn btn-primary guide-rx-cta js-go"
      data-tab="${escHtml(choice.tab)}"
      data-subtab="${escHtml(choice.subTab || '')}"
      data-model="${escHtml(choice.model || '')}">
      이 분석 바로 시작 →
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
      msg = n > 0 ? `허용 고장 c=0 · 신뢰도 ${r}% / 신뢰수준 ${c}%` : '탐색 한도(100,000개) 초과';
    } else {
      msg = '0% 초과 100% 미만 값을 입력하세요.';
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
        <button type="button" class="btn btn-secondary btn-xs" id="gq-sr-go">상세 시료수 계획 열기 →</button>
      </div>
    `;
  }
  if (guideState.quickTab === 'af') {
    let afVal = NaN;
    let sub = '';
    try {
      afVal = computeAF('arrhenius', { ea: guideState.afEa, tUse: guideState.afTu, tStress: guideState.afTs });
      const tr = formatAFTranslation(afVal, false);
      sub = tr ? `${tr}${afVal > 100 ? ' · ⚠ 과가속 주의' : ''}` : 'Arrhenius 열 가속 기준';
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
        <button type="button" class="btn btn-secondary btn-xs" id="gq-af-go">가속 시험 설계 열기 →</button>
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
        <div class="input-with-unit"><input type="number" id="gq-mtbf" value="${Math.round(mtbf)}" min="1" step="1000"><span class="input-unit">시간</span></div>
      </div>
      <div>
        <label for="gq-fit" style="font-size:0.78rem">고장률 (FIT)</label>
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
        <div class="guide-quick-sub" id="gq-fit-sub">1년 = 8,760시간 연속 가동 · 일정 고장률(지수분포) 환산</div>
      </div>
    </div>
  `;
}

function renderCheatBody() {
  if (guideState.cheatTab === 'ea') {
    return `
      <div class="table-wrapper">
        <table class="guide-ea-table">
          <thead><tr><th>대표 고장 메커니즘</th><th>Ea</th><th>조건 예시</th><th>규격</th></tr></thead>
          <tbody>
            ${EA_BENCHMARKS.map((b, i) => `
              <tr class="js-ea-apply" data-idx="${i}" title="클릭하면 가속 시험 설계에 바로 적용">
                <td><strong>${escHtml(b.name)}</strong></td>
                <td class="nowrap-cell"><strong>${b.ea} eV</strong></td>
                <td class="nowrap-cell">${b.tUse}°C → ${b.tStress}°C</td>
                <td class="muted-text nowrap-cell">${escHtml(b.std)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="muted-text" style="font-size:0.73rem;margin-top:0.45rem">※ 행을 클릭하면 해당 Ea·온도 조건이 <strong>가속 시험 설계</strong>에 바로 적용됩니다.</div>
    `;
  }
  return `
    <div class="guide-bathtub-bar" aria-label="Weibull 형상모수 해석">
      <div class="guide-bath-seg infant">
        <strong>β &lt; 1 · 초기 고장</strong>
        <span>공정 불량/결함. 번인(Burn-in) 스크리닝 및 품질 선별 대상.</span>
      </div>
      <div class="guide-bath-seg random">
        <strong>β ≈ 1 · 우발 고장</strong>
        <span>일정 고장률(지수분포). 외부 서지·스트레스 마진 관리 우선.</span>
      </div>
      <div class="guide-bath-seg wear">
        <strong>β &gt; 1 · 마모 고장</strong>
        <span>피로·노화. 예방교체 주기 설정(번인 적용 시 역효과).</span>
      </div>
    </div>
    <div class="guide-rule-grid">
      <div class="guide-rule-chip"><strong>p &lt; 0.05</strong><span>그룹 간 차이·가속 인자 효과가 통계적으로 유의함</span></div>
      <div class="guide-rule-chip"><strong>ΔAICc &lt; 2</strong><span>1·2위 분포 차이 미미 — 물리 메커니즘 기준 선택</span></div>
      <div class="guide-rule-chip"><strong>고장 r ≤ 15건</strong><span>대칭 Wald 대신 Profile LR 신뢰구간 권장</span></div>
      <div class="guide-rule-chip"><strong>AF &gt; 100×</strong><span>과가속으로 인한 고장 메커니즘 변질 가능성 점검</span></div>
    </div>
  `;
}

export function mountGuideView(container, ctx) {
  const resume = readResumeDraft();
  const { step, choice } = getActiveStepAndChoice();

  const scenarioCards = SCENARIOS.map(s => {
    const subLinksHtml = s.quickLinks.length >= 2
      ? `<div class="guide-sublinks">
          ${s.quickLinks.map(lk => `
            <button type="button" class="guide-link-btn js-go"
              data-tab="${escHtml(s.tab)}"
              data-subtab="${escHtml(lk.subTab || s.subTab || '')}"
              data-model="${escHtml(lk.model || '')}">
              ${escHtml(lk.label)}
            </button>`).join('')}
        </div>`
      : '';

    return `<article class="guide-card js-card-go"
        data-tab="${escHtml(s.tab)}" data-subtab="${escHtml(s.subTab || '')}">
      <div class="guide-card-top">
        <span class="guide-icon-box" aria-hidden="true">${ICON_SVGS[s.icon] || ICON_SVGS.analysis}</span>
        <span class="badge-chip">${escHtml(s.badge)}</span>
      </div>
      <h3><button type="button" class="guide-card-title-btn js-card-title-go"
        data-tab="${escHtml(s.tab)}" data-subtab="${escHtml(s.subTab || '')}">${escHtml(s.title)}</button></h3>
      <p class="muted-text">${escHtml(s.desc)}</p>
      ${subLinksHtml}
    </article>`;
  }).join('');

  const glossaryCards = GLOSSARY.map(g => {
    const kw = `${g.term} ${g.short} ${g.analogy} ${g.practicalTip}`.toLowerCase();
    return `<details class="glossary-item" data-kw="${escHtml(kw)}">
      <summary>
        <strong>${escHtml(g.term)}</strong>
        <span class="muted-text">${escHtml(g.short)}</span>
      </summary>
      <div class="glossary-body">
        <p><b>개념 이해:</b> ${escHtml(g.analogy)}</p>
        <p><b>실무 적용:</b> ${escHtml(g.practicalTip)}</p>
      </div>
    </details>`;
  }).join('');

  container.innerHTML = `
    <section class="guide-hero-workbench glass-card">
      <div class="guide-hero-top">
        <div>
          <div class="hero-badge">ISO 2859-1 · JEDEC JESD91A · Weibull++ / JMP 기준 수식</div>
          <h2 class="hero-title" style="margin-top:0.35rem">무엇을 분석하시겠습니까?</h2>
          <p class="hero-desc">업무 단계와 보유 데이터를 고르면 적합한 모듈·필요 항목·결과물을 3초 안에 추천합니다.</p>
        </div>
        ${resume ? `<button type="button" id="guide-resume-btn" class="btn btn-secondary btn-sm guide-resume-btn">🕒 이전 작업 이어하기 (${escHtml(resume.label)}) →</button>` : ''}
      </div>

      <div class="guide-wizard-grid">
        <div class="guide-wizard-left">
          <div>
            <div class="guide-step-label">1단계 · 현재 업무 단계</div>
            <div class="guide-step-pills" role="tablist" aria-label="업무 단계 선택">
              ${DECISION_STEPS.map(s => `<button type="button" class="guide-step-pill${s.id === step.id ? ' active' : ''}" data-step="${escHtml(s.id)}">${escHtml(s.label)}</button>`).join('')}
            </div>
          </div>
          <div>
            <div class="guide-step-label">2단계 · 내 데이터 / 질문 — <span id="guide-step-desc" style="font-weight:500">${escHtml(step.shortDesc)}</span></div>
            <div class="guide-choice-list" id="guide-choice-list">
              ${step.choices.map(c => `<button type="button" class="guide-choice-btn${c.id === choice.id ? ' active' : ''}" data-choice="${escHtml(c.id)}">
                <strong>${escHtml(c.label)}</strong>
                <span>${escHtml(c.subLabel)}</span>
              </button>`).join('')}
            </div>
          </div>
        </div>
        <div class="guide-rx-card" id="guide-rx-card">${renderRxCardHtml(choice)}</div>
      </div>
    </section>

    <section class="guide-workbench-grid">
      <div class="glass-card">
        <div class="guide-panel-head">
          <h3>⚡ 10초 퀵 계산기</h3>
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
          <h3>🧭 실무 판독 치트시트</h3>
          <div class="seg-tabs" style="margin:0">
            <button type="button" class="seg-btn${guideState.cheatTab === 'rules' ? ' active' : ''}" data-ctab="rules">핵심 판독 기준</button>
            <button type="button" class="seg-btn${guideState.cheatTab === 'ea' ? ' active' : ''}" data-ctab="ea">대표 Ea 프리셋</button>
          </div>
        </div>
        <div id="guide-cheat-body">${renderCheatBody()}</div>
      </div>
    </section>

    <div class="guide-section-head">
      <h3>전체 분석 모듈 한눈에 보기</h3>
      <span class="muted-text" style="font-size:0.78rem">시험 전 설계 → 시험 후 분석 → 양산·보증·시스템</span>
    </div>
    <div class="guide-grid">${scenarioCards}</div>

    <details class="glossary-drawer glass-card">
      <summary>
        <span>핵심 신뢰성 공학 용어 사전</span>
        <span class="drawer-meta">${GLOSSARY.length}개 항목 · 클릭해 펼치기</span>
      </summary>
      <div class="glossary-drawer-body">
        <input type="text" id="glossary-filter" class="glossary-search" placeholder="용어 검색 (예: B10, Weibull, Ea, LTPD, PI)">
        <div class="glossary-grid" id="glossary-list">${glossaryCards}</div>
      </div>
    </details>
  `;

  const bindGoButtons = (root) => {
    root.querySelectorAll('.js-go').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const tab = btn.dataset.tab;
        const subTab = btn.dataset.subtab || null;
        const model = btn.dataset.model || null;
        ctx.navigateTo(tab, subTab, model ? { model } : null);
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
        if (src === 'mtbf') {
          const v = parseFloat(mEl.value);
          if (!Number.isFinite(v) || v <= 0) return;
          mtbf = v;
        } else if (src === 'fit') {
          const v = parseFloat(fEl.value);
          if (!Number.isFinite(v) || v <= 0) return;
          mtbf = 1e9 / v;
        } else {
          const v = parseFloat(aEl.value);
          if (!Number.isFinite(v) || v <= 0 || v >= 100) return;
          mtbf = -8760 / Math.log(1 - v / 100);
        }
        guideState.mtbf = mtbf;
        const fit = 1e9 / mtbf;
        const afr = (1 - Math.exp(-8760 / mtbf)) * 100;
        if (src !== 'mtbf') mEl.value = mtbf >= 10 ? String(Math.round(mtbf)) : String(Number(mtbf.toPrecision(4)));
        if (src !== 'fit') fEl.value = fit >= 10 ? String(Math.round(fit)) : String(Number(fit.toPrecision(4)));
        if (src !== 'afr') aEl.value = String(Number(afr.toFixed(afr < 0.1 ? 4 : 3)));
        if (outEl) outEl.textContent = formatFITTranslation(afr) || `FIT ${Math.round(fit).toLocaleString('ko-KR')}`;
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
        if (!Number.isFinite(c) || !Number.isFinite(r) || c <= 0 || c >= 100 || r <= 0 || r >= 100) {
          outEl.textContent = '—';
          subEl.textContent = '0% 초과 100% 미만 값을 입력하세요.';
          return;
        }
        guideState.srConf = c;
        guideState.srRel = r;
        const n = calculateBinomialSampleSize(c / 100, r / 100, 0);
        outEl.textContent = n > 0 ? `${fmtInt(n)}대` : '—';
        subEl.textContent = n > 0 ? `허용 고장 c=0 · 신뢰도 ${r}% / 신뢰수준 ${c}%` : '탐색 한도(100,000개) 초과';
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
        if (!Number.isFinite(ea) || !Number.isFinite(tu) || !Number.isFinite(ts)) {
          outEl.textContent = '—';
          subEl.textContent = '유효한 숫자를 입력하세요.';
          return;
        }
        guideState.afEa = ea;
        guideState.afTu = tu;
        guideState.afTs = ts;
        try {
          const af = computeAF('arrhenius', { ea, tUse: tu, tStress: ts });
          const tr = formatAFTranslation(af, false);
          outEl.textContent = `${af.toLocaleString('ko-KR', { maximumFractionDigits: af >= 100 ? 1 : 2 })}×`;
          subEl.textContent = `${tr || 'Arrhenius 열 가속 기준'}${af > 100 ? ' · ⚠ 과가속 주의' : ''}`;
        } catch (err) {
          outEl.textContent = '—';
          subEl.textContent = err.message;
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
      const descEl = container.querySelector('#guide-step-desc');
      if (descEl) descEl.textContent = st.shortDesc;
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

  container.querySelectorAll('.js-card-go').forEach(card => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('button, a')) return;
      ctx.navigateTo(card.dataset.tab, card.dataset.subtab || null, null);
    });
  });

  container.querySelectorAll('.js-card-title-go').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.navigateTo(btn.dataset.tab, btn.dataset.subtab || null, null);
    });
  });

  bindGoButtons(container);
  bindChoiceButtons();
  bindQuickHandlers();
  bindCheatHandlers();
  bindCommonInteractions(container);

  const filterInput = container.querySelector('#glossary-filter');
  if (filterInput) {
    filterInput.addEventListener('input', () => {
      const q = filterInput.value.trim().toLowerCase();
      container.querySelectorAll('#glossary-list .glossary-item').forEach(item => {
        item.style.display = !q || item.dataset.kw.includes(q) ? '' : 'none';
      });
    });
  }
}

export function unmountGuideView() {}
