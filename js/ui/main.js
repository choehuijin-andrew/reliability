/**
 * main.js — REA 애플리케이션 진입점 및 탭 라우터
 */

import { Charts } from './charts.js?v=407';
import { downloadJSON, readJSONFile, showToast, openReportMetaModal, openConfirmModal, getReportMeta, setReportMeta, clampPopoverToViewport, escHtml } from './components.js?v=407';
import { mountGuideView, unmountGuideView } from './views/guide-view.js?v=407';
import {
  mountPlanningView,
  unmountPlanningView,
  getSessionSnapshot as getPlanningSnap,
  restoreSessionSnapshot as restorePlanningSnap,
} from './views/planning-view.js?v=407';
import {
  mountAccelerationView,
  unmountAccelerationView,
  getSessionSnapshot as getAccelerationSnap,
  restoreSessionSnapshot as restoreAccelerationSnap,
} from './views/acceleration-view.js?v=407';
import {
  mountAnalysisView,
  unmountAnalysisView,
  getSessionSnapshot as getAnalysisSnap,
  restoreSessionSnapshot as restoreAnalysisSnap,
} from './views/analysis-view.js?v=407';
import {
  mountWarrantyView,
  unmountWarrantyView,
  getSessionSnapshot as getWarrantySnap,
  restoreSessionSnapshot as restoreWarrantySnap,
} from './views/warranty-view.js?v=407';
import {
  mountDegradationView,
  unmountDegradationView,
  getSessionSnapshot as getDegradationSnap,
  restoreSessionSnapshot as restoreDegradationSnap,
} from './views/degradation-view.js?v=407';
import {
  mountSystemView,
  unmountSystemView,
  getSessionSnapshot as getSystemSnap,
  restoreSessionSnapshot as restoreSystemSnap,
} from './views/system-view.js?v=407';

const VIEWS = {
  guide: { mount: mountGuideView, unmount: unmountGuideView },
  planning: {
    mount: mountPlanningView,
    unmount: unmountPlanningView,
    getSnap: getPlanningSnap,
    restoreSnap: restorePlanningSnap,
  },
  acceleration: {
    mount: mountAccelerationView,
    unmount: unmountAccelerationView,
    getSnap: getAccelerationSnap,
    restoreSnap: restoreAccelerationSnap,
  },
  analysis: {
    mount: mountAnalysisView,
    unmount: unmountAnalysisView,
    getSnap: getAnalysisSnap,
    restoreSnap: restoreAnalysisSnap,
  },
  warranty: {
    mount: mountWarrantyView,
    unmount: unmountWarrantyView,
    getSnap: getWarrantySnap,
    restoreSnap: restoreWarrantySnap,
  },
  degradation: {
    mount: mountDegradationView,
    unmount: unmountDegradationView,
    getSnap: getDegradationSnap,
    restoreSnap: restoreDegradationSnap,
  },
  system: {
    mount: mountSystemView,
    unmount: unmountSystemView,
    getSnap: getSystemSnap,
    restoreSnap: restoreSystemSnap,
  },
};

function safeStorageGet(key, fallback = '') {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

function safeStorageSet(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    // 모바일 사설 브라우징·인앱 WebView 등에서 저장소 접근 차단 시 무시
  }
}

const state = {
  activeTab: 'guide',
  theme: safeStorageGet('rea-theme', 'white'),
  unit: safeStorageGet('rea-unit', '시간'),
};

let currentTab = null;
let currentSubTab = null;
let _suppressHashEvent = false;

function applyTheme(theme) {
  state.theme = theme;
  safeStorageSet('rea-theme', theme);
  document.body.setAttribute('data-theme', theme);
  const label = document.getElementById('theme-btn-text');
  if (label) label.textContent = theme === 'black' ? 'White 테마' : 'Black 테마';
}

function updateActiveNav(tabId) {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    if (active && typeof btn.scrollIntoView === 'function') {
      btn.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }
  });
}

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '').trim();
  if (!raw) return { tab: 'guide', subTab: null };
  const [tab, subTab] = raw.split('/');
  return { tab: VIEWS[tab] ? tab : 'guide', subTab: subTab || null };
}

function syncSubTab(tabId, subTab) {
  if (!VIEWS[tabId]) return;
  currentTab = tabId;
  currentSubTab = subTab || null;
  syncJumpDirtyUI(false);
  const targetHash = subTab ? `#${tabId}/${subTab}` : `#${tabId}`;
  if (window.location.hash !== targetHash) {
    _suppressHashEvent = true;
    window.location.hash = targetHash;
    setTimeout(() => { _suppressHashEvent = false; }, 0);
  }
}

function syncJumpDirtyUI(dirty) {
  const jb = document.getElementById('mjump-result');
  if (!jb) return;
  jb.classList.toggle('is-dirty', Boolean(dirty));
  jb.textContent = dirty ? '↻ 재계산 & 결과' : '↓ 결과';
}

function navigateTo(tabId, subTab = null, payload = null, updateHash = true) {
  if (!VIEWS[tabId]) tabId = 'guide';
  if (currentTab && VIEWS[currentTab]) {
    VIEWS[currentTab].unmount();
  }
  Charts.destroyAll();

  currentTab = tabId;
  currentSubTab = subTab || null;
  state.activeTab = tabId;
  updateActiveNav(tabId);
  const headerMenuEl = document.getElementById('header-menu');
  if (headerMenuEl) headerMenuEl.removeAttribute('open');

  const unitSelEl = document.getElementById('global-unit-select');
  const unitFixedEl = document.getElementById('global-unit-fixed');
  if (unitSelEl && unitFixedEl) {
    const isWar = tabId === 'warranty';
    unitSelEl.style.display = isWar ? 'none' : '';
    unitFixedEl.style.display = isWar ? 'inline-flex' : 'none';
  }
  const jumpBar = document.getElementById('mobile-jump-bar');
  if (jumpBar) jumpBar.classList.toggle('is-hidden', tabId === 'guide');
  syncJumpDirtyUI(false);

  if (updateHash) {
    const targetHash = subTab ? `#${tabId}/${subTab}` : `#${tabId}`;
    if (window.location.hash !== targetHash) {
      _suppressHashEvent = true;
      window.location.hash = targetHash;
      setTimeout(() => { _suppressHashEvent = false; }, 0);
    }
  }

  const container = document.getElementById('tab-content');
  if (!container) return;
  container.innerHTML = '';

  try {
    VIEWS[tabId].mount(container, { state, navigateTo, syncSubTab }, subTab, payload);
  } catch (err) {
    console.error('[REA] View mount failed:', tabId, subTab, err);
    const msg = err?.message || String(err);
    container.innerHTML = `<div class="glass-card" style="max-width:560px;margin:1.5rem auto">
      <div class="ana-empty-badge" style="color:var(--danger);border-color:rgba(239,68,68,0.35);background:var(--danger-bg)">화면 로딩 오류</div>
      <h3 class="section-title" style="margin:0.55rem 0 0.35rem">'${escHtml(TAB_LABELS[tabId] || tabId)}' 화면을 열지 못했습니다</h3>
      <p class="muted-text" style="margin:0 0 0.85rem;font-size:0.84rem;word-break:break-word">${escHtml(msg)}</p>
      <div style="display:flex;gap:0.5rem;flex-wrap:wrap">
        <button type="button" id="rea-err-reload" class="btn btn-primary btn-sm">새로고침</button>
        <button type="button" id="rea-err-clear-draft" class="btn btn-secondary btn-sm">임시저장 초기화 후 복구</button>
      </div>
    </div>`;
    container.querySelector('#rea-err-reload')?.addEventListener('click', () => window.location.reload());
    container.querySelector('#rea-err-clear-draft')?.addEventListener('click', () => {
      _skipSaveOnUnload = true;
      _hasUserChanges = false;
      clearTimeout(_draftTimer);
      try { localStorage.removeItem(AUTO_DRAFT_KEY); } catch { /* 무시 */ }
      try { window.history.replaceState(null, '', '#guide'); } catch { /* 무시 */ }
      window.location.reload();
    });
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

const AUTO_DRAFT_KEY = 'rea-autodraft-v2';
let _draftTimer = null;
let _skipSaveOnUnload = false;
let _hasUserChanges = false;

const TAB_LABELS = {
  guide: '시작 가이드',
  planning: '시료수 계획',
  acceleration: '가속 시험',
  analysis: '수명 분석',
  warranty: 'Warranty',
  degradation: '열화 / ADT',
  system: '시스템 · 성장',
};

let _printRestoredFromBlack = false;

function updatePrintHeader() {
  const el = document.getElementById('print-report-header');
  if (!el) return;
  const tabLabel = TAB_LABELS[currentTab || state.activeTab] || '분석 리포트';
  const unitLabel = (currentTab || state.activeTab) === 'warranty' ? '월 (month)' : state.unit;
  const nowText = new Date().toLocaleString('ko-KR');
  const m = getReportMeta();
  const metaParts = [];
  if (m.model) metaParts.push(`모델: ${m.model}`);
  if (m.spec) metaParts.push(`규격: ${m.spec}`);
  if (m.lot) metaParts.push(`로트: ${m.lot}`);
  if (m.author) metaParts.push(`작성자: ${m.author}`);
  el.innerHTML = `
    <div class="print-report-title">REA — Reliability Engineering Analytics</div>
    <div class="print-report-meta">
      <span><strong>모듈:</strong> ${escHtml(tabLabel)}</span>
      <span><strong>단위:</strong> ${escHtml(unitLabel)}</span>
      <span><strong>출력일시:</strong> ${escHtml(nowText)}</span>
    </div>
    ${metaParts.length > 0 ? `<div class="print-report-meta">${metaParts.map(x => `<span>${escHtml(x)}</span>`).join('')}</div>` : ''}
  `;
}

function prepareForPrint() {
  updatePrintHeader();
  if (state.theme === 'black' && !_printRestoredFromBlack) {
    _printRestoredFromBlack = true;
    document.body.setAttribute('data-theme', 'white');
    Charts.applyTheme();
  }
}

function restoreAfterPrint() {
  if (_printRestoredFromBlack) {
    _printRestoredFromBlack = false;
    document.body.setAttribute('data-theme', 'black');
    Charts.applyTheme();
  }
}

function collectSessionData() {
  const views = {};
  for (const [key, def] of Object.entries(VIEWS)) {
    if (typeof def.getSnap === 'function') {
      views[key] = def.getSnap();
    }
  }
  let savedHash = window.location.hash || `#${currentTab || 'guide'}`;
  if (currentTab === 'guide' || savedHash === '#guide') {
    try {
      const prevRaw = localStorage.getItem(AUTO_DRAFT_KEY);
      const prev = prevRaw ? JSON.parse(prevRaw) : null;
      if (typeof prev?.hash === 'string' && prev.hash.startsWith('#') && prev.hash !== '#guide') {
        savedHash = prev.hash;
      }
    } catch { /* 무시 */ }
  }
  return {
    version: '3.0',
    state: { ...state },
    reportMeta: getReportMeta(),
    hash: savedHash,
    views,
  };
}

function saveAutoDraftNow() {
  if (_skipSaveOnUnload || !_hasUserChanges) return;
  try {
    localStorage.setItem(AUTO_DRAFT_KEY, JSON.stringify(collectSessionData()));
  } catch {
    // 저장 공간 부족 또는 사설 브라우징 모드 시 무시
  }
}

function scheduleAutoDraft() {
  _hasUserChanges = true;
  clearTimeout(_draftTimer);
  _draftTimer = setTimeout(saveAutoDraftNow, 500);
}

function sanitizeSnapNulls(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? obj.slice() : { ...obj };
  if (!Array.isArray(out)) {
    for (const [k, v] of Object.entries(out)) {
      if (v === null && /life|time|temp|beta|alpha|eta|ea|conf|duty|sample|months|cost|thr|total|goal|sigma|mu|lag|factor|power/i.test(k)) {
        delete out[k];
      }
    }
  }
  return out;
}

function restoreAutoDraft() {
  try {
    const raw = localStorage.getItem(AUTO_DRAFT_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return false;
    if (data.reportMeta && typeof data.reportMeta === 'object') {
      setReportMeta(data.reportMeta);
    }
    if (data.views && typeof data.views === 'object') {
      for (const [key, def] of Object.entries(VIEWS)) {
        if (typeof def.restoreSnap === 'function' && data.views[key]) {
          try { def.restoreSnap(sanitizeSnapNulls(data.views[key])); } catch { /* 손상된 뷰 스냅샷 무시 */ }
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

function init() {
  applyTheme(state.theme);
  const restored = restoreAutoDraft();
  if (restored) _hasUserChanges = true;

  const unitSel = document.getElementById('global-unit-select');
  if (unitSel) {
    unitSel.value = state.unit;
    unitSel.addEventListener('change', (e) => {
      document.dispatchEvent(new CustomEvent('rea:before-unit-change'));
      state.unit = e.target.value;
      safeStorageSet('rea-unit', state.unit);
      scheduleAutoDraft();
      if (state.activeTab === 'warranty') return;
      const { subTab } = parseHash();
      const activeSub = subTab || currentSubTab;
      navigateTo(state.activeTab, activeSub, null, false);
      const labelOnlyTabs = ['analysis', 'degradation', 'system'].includes(state.activeTab)
        || (state.activeTab === 'acceleration' && activeSub === 'analysis');
      const timeScaledTabs = (state.activeTab === 'planning' && activeSub === 'ltfr')
        || (state.activeTab === 'acceleration' && activeSub === 'design');
      if (labelOnlyTabs) {
        showToast(`단위를 '${state.unit}'(으)로 변경했습니다. (단위 라벨만 변경되며 입력 수치는 자동 환산되지 않습니다)`);
      } else if (timeScaledTabs) {
        showToast(`단위를 '${state.unit}'(으)로 변경했습니다. (시간 환산 지표인 LTFR·FIT·AFR은 새 단위 기준으로 재계산됩니다)`);
      }
    });
  }

  const headerMenu = document.getElementById('header-menu');
  if (headerMenu) {
    headerMenu.addEventListener('toggle', () => clampPopoverToViewport(headerMenu));
  }
  const closeHeaderMenu = () => {
    if (headerMenu) headerMenu.removeAttribute('open');
  };

  const themeBtn = document.getElementById('theme-toggle-btn');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      closeHeaderMenu();
      applyTheme(state.theme === 'black' ? 'white' : 'black');
      Charts.applyTheme();
      scheduleAutoDraft();
    });
  }

  const printBtn = document.getElementById('print-report-btn');
  if (printBtn) {
    printBtn.addEventListener('click', () => {
      closeHeaderMenu();
      prepareForPrint();
      setTimeout(() => { window.print(); }, 60);
    });
  }
  window.addEventListener('beforeprint', prepareForPrint);
  window.addEventListener('afterprint', restoreAfterPrint);

  const resetDraftBtn = document.getElementById('btn-reset-draft');
  if (resetDraftBtn) {
    resetDraftBtn.addEventListener('click', () => {
      closeHeaderMenu();
      openConfirmModal({
        title: '임시저장 초안 초기화',
        message: '모든 탭(시료수·가속·수명·Warranty·열화·시스템)의 임시저장된 입력 데이터와 설정이 삭제되고 초기 화면으로 새로고침됩니다.\n계속하시겠습니까?',
        confirmLabel: '초기화',
        cancelLabel: '취소',
        danger: true,
        onConfirm: () => {
          _skipSaveOnUnload = true;
          _hasUserChanges = false;
          clearTimeout(_draftTimer);
          try { localStorage.removeItem(AUTO_DRAFT_KEY); } catch { /* 무시 */ }
          try { window.history.replaceState(null, '', '#guide'); } catch { /* 무시 */ }
          window.location.reload();
        },
      });
    });
  }

  const reportMetaBtn = document.getElementById('report-meta-btn');
  if (reportMetaBtn) {
    reportMetaBtn.addEventListener('click', () => {
      closeHeaderMenu();
      openReportMetaModal();
    });
  }
  const saveBtn = document.getElementById('session-save-btn');
  if (saveBtn) {
    saveBtn.addEventListener('click', () => {
      closeHeaderMenu();
      downloadJSON('rea-session.json', collectSessionData());
      showToast('현재 입력 데이터와 설정이 작업 파일로 저장되었습니다.');
    });
  }

  const loadInput = document.getElementById('session-load-input');
  if (loadInput) {
    loadInput.addEventListener('change', async (e) => {
      closeHeaderMenu();
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const data = await readJSONFile(file);
        if (data?.state?.theme) applyTheme(data.state.theme);
        if (data?.state?.unit) {
          state.unit = data.state.unit;
          safeStorageSet('rea-unit', state.unit);
          if (unitSel) unitSel.value = state.unit;
        }
        if (data?.reportMeta && typeof data.reportMeta === 'object') {
          setReportMeta(data.reportMeta);
        }
        if (data?.views && typeof data.views === 'object') {
          for (const [key, def] of Object.entries(VIEWS)) {
            if (typeof def.restoreSnap === 'function' && data.views[key]) {
              def.restoreSnap(data.views[key]);
            }
          }
        }
        if (typeof data?.hash === 'string') {
          _suppressHashEvent = true;
          window.location.hash = data.hash;
          setTimeout(() => { _suppressHashEvent = false; }, 0);
        }
        const { tab, subTab } = parseHash();
        navigateTo(tab, subTab, null, false);
        showToast('저장된 작업 파일과 설정을 복원했습니다.');
      } catch {
        showToast('올바른 작업 파일(.json)이 아닙니다.');
      }
      loadInput.value = '';
    });
  }

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.tab));
  });

  window.addEventListener('hashchange', () => {
    if (_suppressHashEvent) return;
    const { tab, subTab } = parseHash();
    if (tab !== currentTab || subTab !== currentSubTab) {
      navigateTo(tab, subTab, null, false);
    }
  });

  document.addEventListener('change', scheduleAutoDraft);
  document.addEventListener('input', scheduleAutoDraft);
  document.addEventListener('rea:dirty', scheduleAutoDraft);
  window.addEventListener('beforeunload', saveAutoDraftNow);

  document.addEventListener('rea:stale', (e) => {
    syncJumpDirtyUI(Boolean(e?.detail?.dirty));
  });
  window.addEventListener('hashchange', () => syncJumpDirtyUI(false));
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => syncJumpDirtyUI(false));
  });

  document.getElementById('mjump-input')?.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  document.getElementById('mjump-result')?.addEventListener('click', () => {
    const rerunBtn = document.querySelector('.stale-badge .js-stale-rerun');
    if (rerunBtn) {
      rerunBtn.click();
    }
    syncJumpDirtyUI(false);
    const target = document.querySelector(
      '#sr-result, #ltpd-result, #wbx-result, #ltfr-result, #aql-output, #ab-result, #acc-result, #alt-result, #ana-summary, #ana-charts-res, #ana-adv-res, #ana-calc-res, #bi-result, #deg-result, #adt-result, #dest-result, #rbd-result, #rg-result, #fc-output, #war-fit-res, #war-step1-res, #war-res'
    ) || document.querySelector('.layout-split > :nth-child(2), .grid-cols-1-2 > :nth-child(2)');
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  const initial = parseHash();
  navigateTo(initial.tab, initial.subTab, null, false);
  if (restored) {
    showToast('이전 작업 초안을 자동 복원했습니다. (설정 > 임시저장 초안 초기화 가능)');
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
