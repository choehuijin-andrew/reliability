/**
 * parser.js — 클립보드/CSV/TSV 텍스트 파서 및 데이터 품질 사전 진단
 * REA v2.0 (Pure ES Module, Zero DOM dependency)
 */

const FAIL_TERMS = new Set(['f', 'failed', 'fail', 'failure', 'f.', '고장', '실패', '1', 'event']);
const CENSOR_TERMS = new Set(['c', 'censored', 'cens', 'c.', 's', 'suspended', 'susp', '중단', '중지', '관측중단', '생존', '0']);

/**
 * 이벤트 셀 값을 표준 코드('F' | 'C')로 정규화 (숫자 0/1 포함)
 */
export function normalizeEventCode(val) {
  if (val === 0) return 'C';
  if (val === 1) return 'F';
  const s = String(val ?? '').trim();
  if (s === '0') return 'C';
  if (s === '1') return 'F';
  const lower = s.toLowerCase();
  if (CENSOR_TERMS.has(lower)) return 'C';
  if (FAIL_TERMS.has(lower)) return 'F';
  return 'F';
}

/**
 * 구분자 자동 감지 후 텍스트를 헤더 + 행 배열로 변환
 */
export function parseTabularText(text) {
  if (!text || typeof text !== 'string') {
    return { headers: null, rows: [] };
  }

  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 0);
  if (lines.length === 0) return { headers: null, rows: [] };

function splitDelimitedLine(line, delim) {
  if (delim === ' ') return line.split(/\s+/);
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseNumericCell(cell) {
  if (cell === '' || cell === null || cell === undefined) return NaN;
  const s = String(cell).trim();
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    return Number(s.replace(/,/g, ''));
  }
  return Number(s);
}

  const delimiters = ['\t', ',', ';', ' '];
  let bestDelim = '\t';
  let maxCols = 0;
  for (const delim of delimiters) {
    const cols = splitDelimitedLine(lines[0], delim).length;
    if (cols > maxCols) {
      maxCols = cols;
      bestDelim = delim;
    }
  }

  const tokenized = lines.map(line => splitDelimitedLine(line, bestDelim));

  const first = tokenized[0];
  let nonNumeric = 0;
  for (const cell of first) {
    if (cell === '' || Number.isNaN(parseNumericCell(cell))) nonNumeric++;
  }
  const hasHeader = first.length > 0 && nonNumeric / first.length > 0.5;
  const headers = hasHeader ? first : null;
  const startIdx = hasHeader ? 1 : 0;

  const rows = [];
  for (let i = startIdx; i < tokenized.length; i++) {
    const row = tokenized[i].map(cell => {
      if (cell === '') return null;
      const num = parseNumericCell(cell);
      if (!Number.isNaN(num)) return num;
      const lower = cell.toLowerCase();
      if (FAIL_TERMS.has(lower)) return 'F';
      if (CENSOR_TERMS.has(lower)) return 'C';
      return cell;
    });
    rows.push(row);
  }

  return { headers, rows };
}

/**
 * 수명 데이터 품질 사전 진단 (초보자 친화 경고 목록 반환)
 */
export function diagnoseLifeData({ nTotal, nFailures, nCensored, nInterval = 0, nLeft = 0 }) {
  const warnings = [];
  if (nTotal < 3) {
    warnings.push({ level: 'danger', code: 'TOO_FEW_TOTAL', message: `전체 시료가 ${nTotal}개로 너무 적습니다. 최소 3개 이상이 필요합니다.` });
  }
  if (nFailures < 1) {
    warnings.push({ level: 'danger', code: 'NO_FAILURES', message: '고장 데이터가 없어 분포 적합이 불가능합니다. 무고장 보증 시료수 계산기를 이용해 주세요.' });
  } else if (nFailures < 5) {
    warnings.push({ level: 'warning', code: 'FEW_FAILURES', message: `고장 건수가 ${nFailures}건으로 적어 신뢰구간이 매우 넓어질 수 있습니다.` });
  }
  const censorRatio = nTotal > 0 ? nCensored / nTotal : 0;
  if (censorRatio >= 0.8) {
    warnings.push({ level: 'warning', code: 'HIGH_CENSORING', message: `우측 관측중단 비율이 ${(censorRatio * 100).toFixed(1)}%로 매우 높습니다. 장기 수명 외삽에 주의하세요.` });
  }
  if (nInterval > 0 || nLeft > 0) {
    warnings.push({ level: 'info', code: 'INTERVAL_DATA', message: `구간/좌측 관측중단 데이터(${nInterval + nLeft}건)가 포함되어 정확한 구간 우도 MLE로 추정했습니다.` });
  }
  return warnings;
}

/**
 * 날짜 문자열 또는 엑셀 시리얼 날짜 파싱 (UTC 기준)
 * 지원: YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD, YYYY-MM, Excel Serial (25000~65000)
 */
export function parseDateValue(val) {
  if (val === null || val === undefined || val === '') return null;

  if (typeof val === 'number' && Number.isFinite(val)) {
    if (val >= 20000 && val <= 80000) {
      const epochMs = Date.UTC(1899, 11, 30);
      const ms = epochMs + Math.round(val) * 86400000;
      const d = new Date(ms);
      return {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth() + 1,
        day: d.getUTCDate(),
        ms,
        ym: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
      };
    }
    return null;
  }

  const s = String(val).trim();
  if (!s) return null;
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    return parseDateValue(Number(s));
  }

  const mFull = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (mFull) {
    const year = Number(mFull[1]);
    const month = Number(mFull[2]);
    const day = Number(mFull[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const ms = Date.UTC(year, month - 1, day);
    const check = new Date(ms);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) {
      return null;
    }
    return { year, month, day, ms, ym: `${year}-${String(month).padStart(2, '0')}` };
  }

  const mYM = s.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (mYM) {
    const year = Number(mYM[1]);
    const month = Number(mYM[2]);
    if (month < 1 || month > 12) return null;
    const ms = Date.UTC(year, month - 1, 1);
    return { year, month, day: 1, ms, ym: `${year}-${String(month).padStart(2, '0')}` };
  }

  return null;
}

function ymToIndex(year, month) {
  return year * 12 + (month - 1);
}

function indexToYM(idx) {
  const year = Math.floor(idx / 12);
  const month = (idx % 12) + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * 날짜 원본 텍스트(출하일/시작일, 고장일/기준일, [이벤트], [개수], [그룹/모드])를
 * 수명 분석용 경과 시간 행 배열로 변환
 */
export function convertDateRowsToLife(text, targetUnit = '일') {
  const parsed = parseTabularText(text);
  const unitFactor = targetUnit === '시간' ? 24 : targetUnit === '월' ? (1 / 30.4375) : 1;
  const rows = [];
  let skippedCount = 0;

  // 첫 행이 날짜 값이면 헤더가 아닌 데이터 행으로 복구
  const candidateRows = (parsed.headers && parseDateValue(parsed.headers[0]) && parseDateValue(parsed.headers[1]))
    ? [parsed.headers, ...parsed.rows]
    : parsed.rows;

  for (const raw of candidateRows) {
    if (!raw || raw.length < 2) {
      skippedCount++;
      continue;
    }
    const dStart = parseDateValue(raw[0]);
    const dEnd = parseDateValue(raw[1]);
    if (!dStart || !dEnd) {
      skippedCount++;
      continue;
    }
    const diffDays = (dEnd.ms - dStart.ms) / 86400000;
    if (diffDays < 0) {
      skippedCount++;
      continue;
    }
    const safeDays = diffDays === 0 ? 0.5 : diffDays;
    const elapsed = Number((safeDays * unitFactor).toFixed(4));
    const event = raw[2] !== undefined && raw[2] !== null && raw[2] !== ''
      ? normalizeEventCode(raw[2])
      : 'F';
    const qtyRaw = raw[3] !== undefined && raw[3] !== null && raw[3] !== '' ? Number(raw[3]) : 1;
    const qty = Number.isFinite(qtyRaw) && qtyRaw >= 1 ? Math.round(qtyRaw) : 1;
    const extra = raw[4] !== undefined && raw[4] !== null ? String(raw[4]).trim() : '';
    rows.push({
      time: elapsed,
      event,
      count: qty,
      extra,
      startDate: `${dStart.year}-${String(dStart.month).padStart(2, '0')}-${String(dStart.day).padStart(2, '0')}`,
      endDate: `${dEnd.year}-${String(dEnd.month).padStart(2, '0')}-${String(dEnd.day).padStart(2, '0')}`,
    });
  }

  return { rows, skippedCount, detectedUnit: targetUnit };
}

/**
 * 출하 내역 + 반품 로그 날짜 원본을 Warranty Nevada 상삼각 표로 자동 집계
 * shipmentsText: (출하연월 YYYY-MM 또는 출하일, 출하수량)
 * returnsText:   (출하일/출하연월, 고장/반품일, [수량=1])
 */
export function buildNevadaFromDates(shipmentsText, returnsText, ageMode = 'jmp_next_month') {
  const shipParsed = parseTabularText(shipmentsText);
  const retParsed = parseTabularText(returnsText);

  const includeHeaderIfDate = (parsed) => (
    parsed.headers && parseDateValue(parsed.headers[0]) ? [parsed.headers, ...parsed.rows] : parsed.rows
  );

  const shipMap = new Map();
  let minIdx = Infinity;
  let maxShipIdx = -Infinity;
  let maxEndIdx = -Infinity;

  for (const r of includeHeaderIfDate(shipParsed)) {
    if (!r || r.length < 2) continue;
    const d = parseDateValue(r[0]);
    const qty = Number(r[1]);
    if (!d || !Number.isFinite(qty) || qty < 0) continue;
    const idx = ymToIndex(d.year, d.month);
    shipMap.set(idx, (shipMap.get(idx) || 0) + Math.round(qty));
    if (idx < minIdx) minIdx = idx;
    if (idx > maxShipIdx) maxShipIdx = idx;
    if (idx > maxEndIdx) maxEndIdx = idx;
  }

  if (!Number.isFinite(minIdx) || shipMap.size === 0) {
    throw new Error('유효한 출하 내역(출하일/출하월, 수량)을 입력해 주세요.');
  }

  const returnBuckets = new Map();
  let skippedReturns = 0;
  let totalReturns = 0;

  for (const r of includeHeaderIfDate(retParsed)) {
    if (!r || r.length < 2) continue;
    const dShip = parseDateValue(r[0]);
    const dRet = parseDateValue(r[1]);
    const qtyRaw = r[2] !== undefined && r[2] !== null && r[2] !== '' ? Number(r[2]) : 1;
    const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? Math.round(qtyRaw) : 1;
    if (!dShip || !dRet) { skippedReturns++; continue; }

    const sIdx = ymToIndex(dShip.year, dShip.month);
    const rIdx = ymToIndex(dRet.year, dRet.month);
    if (sIdx < minIdx || sIdx > maxShipIdx || rIdx < sIdx) {
      skippedReturns++;
      continue;
    }
    if (rIdx > maxEndIdx) maxEndIdx = rIdx;
    const key = `${sIdx}:${rIdx}`;
    returnBuckets.set(key, (returnBuckets.get(key) || 0) + qty);
    totalReturns += qty;
  }

  const nCohorts = maxShipIdx - minIdx + 1;
  const nMonths = maxEndIdx - minIdx + 1;
  if (nCohorts > 120 || nMonths > 180) {
    throw new Error('날짜 범위가 너무 넓습니다 (최대 120기 출하 / 180개월 관측).');
  }

  const startYearMonth = indexToYM(minIdx);
  const colLabels = [];
  for (let j = 0; j < nMonths; j++) colLabels.push(indexToYM(minIdx + j));
  const rowLabels = [];
  const sales = [];
  const matrix = [];

  for (let i = 0; i < nCohorts; i++) {
    const sIdx = minIdx + i;
    const sQty = shipMap.get(sIdx) || 0;
    rowLabels.push(indexToYM(sIdx));
    sales.push(sQty);
    const row = new Array(nMonths + 1).fill(null);
    row[0] = sQty;
    for (let j = 0; j < nMonths; j++) {
      const rIdx = minIdx + j;
      if (rIdx < sIdx) {
        row[j + 1] = null;
      } else if (ageMode === 'jmp_next_month' && rIdx === sIdx) {
        const same = returnBuckets.get(`${sIdx}:${rIdx}`) || 0;
        row[j + 1] = same > 0 ? same : 0;
      } else {
        row[j + 1] = returnBuckets.get(`${sIdx}:${rIdx}`) || 0;
      }
    }
    matrix.push(row);
  }

  const totalSales = sales.reduce((s, v) => s + v, 0);
  return {
    startYearMonth,
    sales,
    matrix,
    colLabels,
    rowLabels,
    summary: {
      nCohorts,
      nMonths,
      totalSales,
      totalReturns,
      skippedReturns,
    },
  };
}
