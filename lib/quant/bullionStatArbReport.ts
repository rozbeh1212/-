import rawBullionStatArbResults from './bullionStatArbResults.json';

export type DetailedBullionStatArbReport = typeof rawBullionStatArbResults;

/**
 * Returns the complete, detailed TSE/IME Regime-Switching Gold & Silver
 * Statistical Arbitrage backtest report for embedding into all backtest
 * audit JSON exports (`banker_online_v31_audit_report.json`,
 * `banker_online_v31_3_round_locked_audit.json`, and standalone export).
 */
export function getDetailedBullionStatArbReport(): DetailedBullionStatArbReport {
  return rawBullionStatArbResults;
}

/**
 * Serializes the full detailed bullion statistical arbitrage report as
 * pretty-printed UTF-8 JSON.
 */
export function serializeBullionStatArbReportJson(): string {
  return JSON.stringify(getDetailedBullionStatArbReport(), null, 2);
}
