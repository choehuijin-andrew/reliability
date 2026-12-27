/**
 * guide-view.js — 신뢰성 공학 분석 모듈 선택 및 핵심 용어 사전
 */

import { SCENARIOS, GLOSSARY } from '../../insights/advisor.js';
import { escHtml } from '../components.js';

const ICON_SVGS = {
  planning: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h8M8 14h4"/></svg>`,
  acceleration: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>`,
  alt: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6M10 3v6l-4.5 7.5A2 2 0 0 0 7.2 20h9.6a2 2 0 0 0 1.7-3.5L14 9V3"/><path d="M8 15h8"/></svg>`,
  analysis: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`,
  warranty: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  degradation: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 17 13.5 8.5 8.5 13.5 2 7"/><polyline points="16 17 22 17 22 11"/></svg>`,
  system: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="9" width="5" height="6" rx="1"/><rect x="9.5" y="4" width="5" height="6" rx="1"/><rect x="9.5" y="14" width="5" height="6" rx="1"/><rect x="17" y="9" width="5" height="6" rx="1"/><path d="M7 12h1.5v-5h1M8.5 12v5h1M14.5 7h1v5H17M14.5 17h1v-5"/></svg>`,
};

export function mountGuideView(container, ctx) {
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
    <div class="hero-card glass-card">
      <div class="hero-badge">ISO 2859-1 · JEDEC JESD91A · Weibull++ / JMP 기준 수식</div>
      <h2 class="hero-title">신뢰성 공학 분석 모듈</h2>
      <p class="hero-desc">분석 목적에 맞는 카드를 클릭해 바로 시작하세요.</p>
      <div class="guide-quickstart" aria-label="목적별 빠른 시작">
        <span class="qs-group"><strong>시험 전 설계:</strong>
          <button type="button" class="guide-qs-btn js-go" data-tab="planning" data-subtab="success_run">시료수 계획</button>
          <button type="button" class="guide-qs-btn js-go" data-tab="acceleration" data-subtab="design">가속 시험 설계</button>
        </span>
        <span class="qs-group"><strong>시험 후 분석:</strong>
          <button type="button" class="guide-qs-btn js-go" data-tab="analysis" data-subtab="input">수명 분석</button>
          <button type="button" class="guide-qs-btn js-go" data-tab="acceleration" data-subtab="analysis">ALT 분석</button>
          <button type="button" class="guide-qs-btn js-go" data-tab="degradation" data-subtab="general">열화 / ADT</button>
        </span>
        <span class="qs-group"><strong>양산 후 보증:</strong>
          <button type="button" class="guide-qs-btn js-go" data-tab="warranty" data-subtab="input">Warranty 예측</button>
          <button type="button" class="guide-qs-btn js-go" data-tab="system" data-subtab="rbd">시스템 RBD · 성장</button>
        </span>
      </div>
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

  container.querySelectorAll('.js-go').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const tab = btn.dataset.tab;
      const subTab = btn.dataset.subtab || null;
      const model = btn.dataset.model || null;
      ctx.navigateTo(tab, subTab, model ? { model } : null);
    });
  });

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
