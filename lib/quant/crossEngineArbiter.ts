/**
 * Pure, deterministic Cross-Engine Signal Arbiter
 *
 * Coordinates all 3 strategy engines side by side WITHOUT deleting or disabling
 * any engine (especially Core V32.0):
 *   1) CORE_V32      — Primary core engine (Gold, Silver, Saffron, Bourse, Leveraged)
 *   2) ACADEMIC_70B  — Arbitrage & Rights strategies (NAV Bubble, VRP, IME Lead-Lag, Rights)
 *   3) FOUR_PILLAR   — 4 Quant Pillars (Microstructure, HMM/Kalman, Codal NLP, HRP/DSR)
 *
 * Rules:
 * - Zero Deletion: Every row from every engine remains present in the table.
 * - Strongest Signal Wins Entry: Across all actionable signals, highest signal score
 *   wins top priority (#1, #2, #3...). On an exact score tie, Core V32.0 wins as the
 *   primary engine; if still tied, SELL risk-reduction takes precedence, then larger order.
 * - Zero Same-Symbol Conflict / Zero Double-Counting:
 *   When 2+ engines fire actionable signals on the exact same symbol:
 *     * Only the highest-scoring signal keeps active execution priority & capital allocation.
 *     * Weaker same-direction signals stay visible as "CONFLUENCE" (confirming the winner)
 *       with recommendedToman = 0 so capital is never double-counted.
 *     * Weaker opposite-direction signals stay visible as "OUTRANKED" (preventing BUY+SELL
 *       whipsaw conflict on the same symbol) with recommendedToman = 0.
 *     * The winning signal records `confirmedByModulesFa` for same-direction confirmations.
 */

export type ArbiterLayer =
  | 'CORE_V32'
  | 'ACADEMIC_70B'
  | 'FOUR_PILLAR'
  | 'SILVER_PROMPT';

export type CrossEngineResolutionStatus =
  | 'WINNER'
  | 'CONFLUENCE'
  | 'OUTRANKED'
  | 'PASSIVE';

export interface ArbitrableSignalRow {
  rowKey: string;
  layer: ArbiterLayer;
  moduleId: string;
  moduleNameFa: string;
  symbol: string;
  isOn: boolean;
  actionable: boolean;
  action: 'BUY' | 'SELL' | 'HOLD';
  heldShares: number;
  score: number;
  recommendedToman: number;
  recommendedShares: number;
  portfolioPct: number;
  priorityRank: number | null;
}

export interface CrossEngineArbitrationMeta {
  resolutionStatus: CrossEngineResolutionStatus;
  /** Non-empty when this row won on a symbol and other engines also confirmed the same direction */
  confirmedByModulesFa: string[];
  /** Non-empty when another engine had a stronger signal on the exact same symbol */
  supersededByModuleFa?: string;
  supersededByScore?: number;
  supersededNoteFa?: string;
}

export type ArbitratedRow<T extends ArbitrableSignalRow> = T &
  CrossEngineArbitrationMeta;

function normalizeSymbolKey(symbol: string): string {
  return symbol.trim().replace(/\s+/g, '');
}

function compareActionableCandidates(
  a: ArbitrableSignalRow,
  b: ArbitrableSignalRow
): number {
  // 1) Higher signal strength (score) ALWAYS wins regardless of engine
  if (b.score !== a.score) return b.score - a.score;
  // 2) Exact score tie -> Core V32.0 (primary engine) wins
  const aIsCore = a.layer === 'CORE_V32' ? 1 : 0;
  const bIsCore = b.layer === 'CORE_V32' ? 1 : 0;
  if (bIsCore !== aIsCore) return bIsCore - aIsCore;
  // 3) Next tie-breaker -> SELL risk-reduction before BUY
  if (a.action !== b.action) return a.action === 'SELL' ? -1 : 1;
  // 4) Next tie-breaker -> larger order Toman
  if (b.recommendedToman !== a.recommendedToman) {
    return b.recommendedToman - a.recommendedToman;
  }
  return a.rowKey.localeCompare(b.rowKey);
}

/**
 * Arbitrates all rows across Core V32.0, Arbitrage, and 4 Pillars without deleting
 * any row. Guarantees:
 * - At most ONE active execution winner per symbol (highest signal score wins).
 * - Zero simultaneous BUY + SELL conflict on the same symbol.
 * - Zero duplicate capital counting on the same symbol.
 * - Core V32.0 is never deleted or suppressed when other engines are enabled.
 */
export function arbitrateCrossEngineSignals<T extends ArbitrableSignalRow>(
  inputRows: T[]
): ArbitratedRow<T>[] {
  // Clone shallowly with default metadata
  const rows: ArbitratedRow<T>[] = inputRows.map((r) => ({
    ...r,
    priorityRank: null,
    resolutionStatus: 'PASSIVE',
    confirmedByModulesFa: [],
  }));

  // 1) Identify strictly valid actionable candidates (respecting ownership guard)
  const actionableCandidates = rows.filter(
    (r) =>
      r.isOn &&
      r.actionable &&
      (r.action === 'BUY' || (r.action === 'SELL' && r.heldShares > 0))
  );

  // Sort actionable candidates strictly by strength (highest score wins)
  actionableCandidates.sort(compareActionableCandidates);

  // 2) Resolve same-symbol collisions: strongest signal wins per symbol
  const winnerBySymbol = new Map<string, ArbitratedRow<T>>();

  for (const candidate of actionableCandidates) {
    const symKey = normalizeSymbolKey(candidate.symbol);
    // Treat placeholder symbols ('—' or empty) as distinct non-colliding entries
    const hasRealSymbol = symKey.length > 0 && symKey !== '—';

    if (!hasRealSymbol || !winnerBySymbol.has(symKey)) {
      if (hasRealSymbol) {
        winnerBySymbol.set(symKey, candidate);
      }
      candidate.resolutionStatus = 'WINNER';
    } else {
      const winner = winnerBySymbol.get(symKey)!;
      const sameDirection = candidate.action === winner.action;

      candidate.actionable = false;
      candidate.recommendedToman = 0;
      candidate.recommendedShares = 0;
      candidate.portfolioPct = 0;
      candidate.supersededByModuleFa = winner.moduleNameFa;
      candidate.supersededByScore = winner.score;

      if (sameDirection) {
        candidate.resolutionStatus = 'CONFLUENCE';
        candidate.supersededNoteFa = `همسو با «${winner.moduleNameFa}» (امتیاز ${winner.score}) — بدون ورود تکراری`;
        if (!winner.confirmedByModulesFa.includes(candidate.moduleNameFa)) {
          winner.confirmedByModulesFa.push(candidate.moduleNameFa);
        }
      } else {
        candidate.resolutionStatus = 'OUTRANKED';
        candidate.supersededNoteFa = `اولویت با سیگنال قوی‌تر «${winner.moduleNameFa}» (امتیاز ${winner.score}) — بدون تداخل`;
      }
    }
  }

  // 3) Final global sort for table presentation:
  //    a) Active WINNER orders first (strictly by strength)
  //    b) Active ON rows (monitoring + same-symbol confluence/outranked, highest score first)
  //    c) SILVER_PROMPT row
  //    d) OFF modules at bottom
  rows.sort((a, b) => {
    const aWinner = a.resolutionStatus === 'WINNER';
    const bWinner = b.resolutionStatus === 'WINNER';
    if (aWinner !== bWinner) return aWinner ? -1 : 1;
    if (aWinner && bWinner) {
      return compareActionableCandidates(a, b);
    }
    if (a.isOn !== b.isOn) return a.isOn ? -1 : 1;
    if (a.layer === 'SILVER_PROMPT' && b.layer !== 'SILVER_PROMPT') return 1;
    if (b.layer === 'SILVER_PROMPT' && a.layer !== 'SILVER_PROMPT') return -1;
    if (b.score !== a.score) return b.score - a.score;
    return a.symbol.localeCompare(b.symbol, 'fa');
  });

  // 4) Assign clean global priority ranks (#1, #2, #3...) to winning orders
  let nextPriority = 1;
  for (const r of rows) {
    if (r.resolutionStatus === 'WINNER') {
      r.priorityRank = nextPriority++;
    }
  }

  return rows;
}
