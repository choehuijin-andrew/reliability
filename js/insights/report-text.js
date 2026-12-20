/**
 * report-text.js — 보고서·이메일 복사용 구조화 요약문 생성기
 */

export function formatReportSummary({ title, metrics = [], headline = '', implications = [], risks = [] }) {
  const lines = [];
  if (title) lines.push(`[${title}]`);
  if (headline) lines.push(`■ 핵심 결론: ${headline}`);
  if (metrics.length > 0) {
    lines.push('■ 주요 지표:');
    for (const m of metrics) {
      lines.push(`  - ${m.label}: ${m.value}`);
    }
  }
  if (implications.length > 0) {
    lines.push('■ 실무 시사점 및 권장 조치:');
    for (const imp of implications) {
      lines.push(`  - ${imp}`);
    }
  }
  const activeRisks = risks.filter(r => r.level === 'warning' || r.level === 'danger');
  if (activeRisks.length > 0) {
    lines.push('■ 유의 사항:');
    for (const r of activeRisks) {
      lines.push(`  - [${r.title}] ${r.detail}`);
    }
  }
  lines.push('※ 산출 기준: REA (Reliability Engineering Analytics)');
  return lines.join('\n');
}
