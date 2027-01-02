/**
 * parser.js — 클립보드/CSV/TSV 텍스트 파서 및 데이터 품질 사전 진단
 * REA v2.0 (Pure ES Module, Zero DOM dependency)
 */

const FAIL_TERMS = new Set(['f', 'failed', 'fail', 'failure', 'f.', '고장', '실패', '불량', 'ng', '1', 'event']);
const CENSOR_TERMS = new Set([
  'c', 'censored', 'cens', 'c.', 's', 'suspended', 'susp', '중단', '중지', '관측중단', '우측중단',
  '생존', '정상', '미고장', '양품', '서스펜드', 'pass', 'ok', 'alive', 'survived', 'right', 'rc', 'r', '0',
]);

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

/**
 * 천 단위 콤마·공학 단위 문자·앞뒤 공백을 안전하게 정제하여 number로 파싱 (그리드/CSV 공용)
 * 날짜 형식(2024-01-10, 2024.01.10)이나 단독 이벤트 문자(F, C)는 NaN 반환
 */
const NUMERIC_UNIT_RE = /^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?)\s*(?:%rh|°c|℃|hrs?|시간|days?|일|months?|월|cycles?|cyc|사이클|km|khz|hz|mpa|gpa|kgf|gf|kn|mv|kv|ma|mw|ppm|fit|[hdkvawn%]|개|대|건|원)?$/i;

export function parseNumericCell(cell) {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : NaN;
  if (cell === '' || cell === null || cell === undefined) return NaN;
  const s = String(cell).trim();
  if (s === '') return NaN;
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    return Number(s.replace(/,/g, ''));
  }
  const direct = Number(s);
  if (Number.isFinite(direct)) return direct;
  const m = s.match(NUMERIC_UNIT_RE);
  if (m) {
    const cleaned = Number(m[1].replace(/,/g, ''));
    if (Number.isFinite(cleaned)) return cleaned;
  }
  return NaN;
}

/**
 * 숫자 변환 없이 원문 문자열 셀 배열 반환 (날짜 YYYY.MM 등 소수 오인 방지용)
 */
export function parseRawTabularLines(text) {
  if (!text || typeof text !== 'string') {
    return { headers: null, rawRows: [] };
  }
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map(l => l.replace(/\r$/, ''))
    .filter(l => l.trim().length > 0);
  if (lines.length === 0) return { headers: null, rawRows: [] };

  // 구분자 우선순위: 구조적 구분자(\t > , > ;)가 2열 이상 일관되게 분리되면 공백(' ')으로 덮어쓰지 않음
  const sampleLines = lines.slice(0, Math.min(5, lines.length));
  let bestDelim = null;
  if (sampleLines.some(l => l.includes('\t'))) {
    bestDelim = '\t';
  } else {
    const scoreDelim = (delim) => {
      const counts = sampleLines.map(l => {
        const line = delim === ','
          ? (!/[\s;]/.test(l) ? l : l.replace(/(?<=(?:^|[\s;])\d{1,3}),(?=\d{3}(?:,\d{3})*(?:\.\d+)?(?:[\s;]|$))/g, '')) // 공백/세미콜론 공존 시에만 천단위 콤마 무시
          : (delim === ' ' ? l.trim() : l);
        return splitDelimitedLine(line, delim).length;
      });
      const maxC = Math.max(...counts);
      const minC = Math.min(...counts);
      return { maxC, minC, consistent: minC === maxC };
    };
    const commaInfo = scoreDelim(',');
    const semiInfo = scoreDelim(';');
    if (commaInfo.maxC >= 2 && (commaInfo.consistent || semiInfo.maxC < 2)) {
      bestDelim = ',';
    } else if (semiInfo.maxC >= 2) {
      bestDelim = ';';
    } else {
      bestDelim = ' ';
    }
  }

  const tokenized = lines.map(line => splitDelimitedLine(bestDelim === ' ' ? line.trim() : line, bestDelim));
  const first = tokenized[0];
  const nonEmptyCells = first.filter(cell => cell !== '');
  let nonNumeric = 0;
  for (const cell of nonEmptyCells) {
    if (Number.isNaN(parseNumericCell(cell))) nonNumeric++;
  }
  const col0Num = first[0] !== '' && !Number.isNaN(parseNumericCell(first[0]));
  const col0Date = first[0] !== '' && parseDateValue(first[0]) !== null;
  const col1Lower = String(first[1] ?? '').trim().toLowerCase();
  const col1Event = FAIL_TERMS.has(col1Lower) || CENSOR_TERMS.has(col1Lower);
  const looksLikeDataRow = (col0Num && (col1Event || (first.length >= 2 && !Number.isNaN(parseNumericCell(first[1])))))
    || (col0Date && first.length >= 2 && (col1Event || parseDateValue(first[1]) !== null || !Number.isNaN(parseNumericCell(first[1]))));
  const hasHeader = !looksLikeDataRow && nonEmptyCells.length > 0 && nonNumeric / nonEmptyCells.length > 0.5;
  return {
    headers: hasHeader ? first : null,
    rawRows: hasHeader ? tokenized.slice(1) : tokenized,
  };
}

/**
 * 구분자 자동 감지 후 텍스트를 헤더 + 행 배열로 변환
 * options.preserveTextCols: 원문 문자열을 그대로 보존할 0-based 열 인덱스 배열 (예: 열화 시료 ID [0])
 */
export function parseTabularText(text, options = {}) {
  const preserveSet = new Set(Array.isArray(options?.preserveTextCols) ? options.preserveTextCols : []);
  const { headers, rawRows } = parseRawTabularLines(text);
  const rows = rawRows.map(tokens => tokens.map((cell, idx) => {
    if (cell === '') return null;
    if (preserveSet.has(idx)) return String(cell).trim();
    const num = parseNumericCell(cell);
    if (!Number.isNaN(num)) return num;
    const lower = cell.toLowerCase();
    if (FAIL_TERMS.has(lower)) return 'F';
    if (CENSOR_TERMS.has(lower)) return 'C';
    return cell;
  }));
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

  const mKor = s.match(/^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  const mFull = mKor || s.match(/^(\d{4})[-/.]\s*(\d{1,2})[-/.]\s*(\d{1,2})\.?(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?.*)?$/);
  if (mFull) {
    const year = Number(mFull[1]);
    const month = Number(mFull[2]);
    const day = Number(mFull[3]);
    const hh = mFull[4] !== undefined ? Number(mFull[4]) : 0;
    const mm = mFull[5] !== undefined ? Number(mFull[5]) : 0;
    const ss = mFull[6] !== undefined ? Number(mFull[6]) : 0;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
    const ms = Date.UTC(year, month - 1, day, hh, mm, ss);
    const check = new Date(ms);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) {
      return null;
    }
    return { year, month, day, ms, ym: `${year}-${String(month).padStart(2, '0')}` };
  }

  const mYM = s.match(/^(\d{4})[-/.]\s*(\d{1,2})\.?$/);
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
  const parsed = parseRawTabularLines(text);
  const unitFactor = targetUnit === '시간' ? 24 : targetUnit === '월' ? (1 / 30.4375) : 1;
  const rows = [];
  let skippedCount = 0;

  // 첫 행이 날짜 값이면 헤더가 아닌 데이터 행으로 복구
  const candidateRows = (parsed.headers && parseDateValue(parsed.headers[0]) && parseDateValue(parsed.headers[1]))
    ? [parsed.headers, ...parsed.rawRows]
    : parsed.rawRows;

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
    const qtyRaw = raw[3] !== undefined && raw[3] !== null && raw[3] !== '' ? parseNumericCell(raw[3]) : 1;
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
 * shipmentsText: (출하연월 YYYY-MM / YYYY.MM 또는 출하일, 출하수량)
 * returnsText:   (출하일/출하연월, 고장/반품일, [수량=1])
 */
export function buildNevadaFromDates(shipmentsText, returnsText, ageMode = 'jmp_next_month') {
  const shipParsed = parseRawTabularLines(shipmentsText);
  const retParsed = parseRawTabularLines(returnsText);

  const includeHeaderIfDate = (parsed) => (
    parsed.headers && parseDateValue(parsed.headers[0]) ? [parsed.headers, ...parsed.rawRows] : parsed.rawRows
  );

  const shipMap = new Map();
  let minIdx = Infinity;
  let maxShipIdx = -Infinity;
  let maxEndIdx = -Infinity;

  for (const r of includeHeaderIfDate(shipParsed)) {
    if (!r || r.length < 2) continue;
    const d = parseDateValue(r[0]);
    const qty = parseNumericCell(r[1]);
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
  let sameMonthReturns = 0;

  for (const r of includeHeaderIfDate(retParsed)) {
    if (!r || r.length < 2) continue;
    const dShip = parseDateValue(r[0]);
    const dRet = parseDateValue(r[1]);
    const qtyRaw = r[2] !== undefined && r[2] !== null && r[2] !== '' ? parseNumericCell(r[2]) : 1;
    const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? Math.round(qtyRaw) : 1;
    if (!dShip || !dRet) { skippedReturns++; continue; }

    const sIdx = ymToIndex(dShip.year, dShip.month);
    const rIdx = ymToIndex(dRet.year, dRet.month);
    if (sIdx < minIdx || sIdx > maxShipIdx || rIdx < sIdx) {
      skippedReturns++;
      continue;
    }
    if (rIdx === sIdx) sameMonthReturns += qty;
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
      sameMonthReturns,
      skippedReturns,
    },
  };
}

/**
 * Nevada 표 붙여넣기/업로드 시 1열이 날짜('2024-01') 또는 텍스트 라벨('1월', '출하 1기')이면
 * 자동으로 라벨 열을 제거하고 시작 연월을 감지하며, 천 단위 콤마 숫자를 정규화
 */
export function normalizeNevadaPasteRows(rawRows) {
  const nonEmpty = (rawRows || []).filter(r => Array.isArray(r) && r.some(c => c !== null && c !== undefined && String(c).trim() !== ''));
  if (nonEmpty.length === 0) {
    return { rows: [], strippedLabelCol: false, detectedStartYearMonth: null };
  }

  let labelHits = 0;
  let firstDateYM = null;
  for (const r of nonEmpty) {
    const c0 = r[0];
    const s0 = String(c0 ?? '').trim();
    const n1 = parseNumericCell(r[1]);
    if (!s0 || !Number.isFinite(n1) || n1 <= 0) continue;
    const d0 = parseDateValue(s0);
    const isNonPureNumber = Number.isNaN(parseNumericCell(s0));
    const isDotMonth = /^\d{4}\.(0?[1-9]|1[0-2])$/.test(s0);
    if (d0 || isDotMonth || isNonPureNumber) {
      labelHits++;
      if (!firstDateYM && d0) firstDateYM = d0.ym;
    }
  }

  const strippedLabelCol = labelHits > 0 && labelHits >= nonEmpty.length * 0.5;
  const parsedRows = nonEmpty.map(r => {
    const sliced = strippedLabelCol ? r.slice(1) : r.slice();
    return sliced.map(cell => {
      if (cell === null || cell === undefined || String(cell).trim() === '') return '';
      const num = parseNumericCell(cell);
      return Number.isFinite(num) ? num : '';
    });
  }).filter(r => r.length >= 1 && Number.isFinite(r[0]) && r[0] > 0);

  const maxCols = parsedRows.length > 0 ? Math.max(2, ...parsedRows.map(r => r.length)) : 0;
  const rows = parsedRows.map(r => [...r, ...Array(Math.max(0, maxCols - r.length)).fill('')]);

  return {
    rows,
    strippedLabelCol,
    detectedStartYearMonth: strippedLabelCol ? firstDateYM : null,
  };
}

/**
 * 빠른 고장 시간 문자열 파서 (예: "120, 340, 510, 800+" 또는 "120 340 800* 900 C")
 * - 숫자 뒤 +, *, C, S → 우측 관측중단(C)
 * - 숫자 뒤 F → 고장(F)
 * - 숫자 다음 토큰이 비숫자 이벤트 코드(C/S/F/중단/고장 등)이면 다음 토큰 소비
 * - 반환 rows는 analysis-view standard 4열 [time, event, 1, false] 형식
 */
export function parseQuickLifeInput(text) {
  const rows = [];
  const invalidTokens = [];
  let nFailures = 0;
  let nCensored = 0;
  const raw = String(text ?? '').trim();
  if (!raw) return { rows, nFailures, nCensored, invalidTokens };

  const rawLines = raw.split(/[\r\n;]+/).map(l => l.trim()).filter(Boolean);
  const singleThousandsLineRe = /^[+-]?\d{1,3},\d{3}(?:\.\d+)?(?:(?:[a-zA-Z가-힣%/]+)?[+*]|[csfCSF])?$/;
  const allSingleThousandsLines = rawLines.length >= 2 && rawLines.every(l => singleThousandsLineRe.test(l));
  const stripThousandsInChunk = (s) => s.replace(/(?<![.\d])(\d{1,3}),(?=\d{3}(?:,\d{3})*(?:\.\d+)?(?:[^\d.,]|$))/g, '$1');
  const chunks = [];
  for (const line of rawLines) {
    if (allSingleThousandsLines) {
      chunks.push(stripThousandsInChunk(line));
    } else if (/,\s+/.test(line)) {
      for (const part of line.split(/,\s+/)) {
        const t = stripThousandsInChunk(part.trim());
        if (t) chunks.push(t);
      }
    } else if (/\s/.test(line)) {
      const t = stripThousandsInChunk(line);
      if (t) chunks.push(t);
    } else {
      for (const part of line.split(',')) {
        const t = part.trim();
        if (t) chunks.push(t);
      }
    }
  }
  for (const chunk of chunks) {
    const tokens = chunk.split(/\s+/).filter(Boolean);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.length > 1 && /[+*]$/.test(tok)) {
        const num = parseNumericCell(tok.slice(0, -1));
        if (Number.isFinite(num) && num > 0) {
          rows.push([num, 'C', 1, false]);
          nCensored++;
        } else {
          invalidTokens.push(tok);
        }
        continue;
      }
      const suffixMatch = tok.match(/^([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)([csfCSF])$/);
      if (suffixMatch) {
        const t = Number(suffixMatch[1].replace(/,/g, ''));
        const suf = suffixMatch[2].toLowerCase();
        if (Number.isFinite(t) && t > 0) {
          const ev = suf === 'f' ? 'F' : 'C';
          rows.push([t, ev, 1, false]);
          if (ev === 'F') nFailures++; else nCensored++;
        } else {
          invalidTokens.push(tok);
        }
        continue;
      }

      const num = parseNumericCell(tok);
      if (Number.isFinite(num) && num > 0) {
        let ev = 'F';
        const nextTok = tokens[i + 1];
        if (nextTok !== undefined) {
          const nextLower = nextTok.toLowerCase();
          if (nextTok === '+' || nextTok === '*') {
            ev = 'C';
            i++;
          } else if (FAIL_TERMS.has(nextLower) || CENSOR_TERMS.has(nextLower)) {
            if (nextTok !== '0' && nextTok !== '1') {
              ev = normalizeEventCode(nextTok);
              i++;
            }
          }
        }
        rows.push([num, ev, 1, false]);
        if (ev === 'F') nFailures++; else nCensored++;
      } else {
        invalidTokens.push(tok);
      }
    }
  }
  return { rows, nFailures, nCensored, invalidTokens };
}
