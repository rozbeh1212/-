export type AssetCategory =
  | 'STOCK'
  | 'SECTOR_ETF'
  | 'COMMODITY_ETF'
  | 'LEVERAGED_ETF'
  | 'GOLD_BENCHMARK'
  | 'FIXED_INCOME_ETF';

export type IndustryGroup =
  | 'METALS'
  | 'PETROCHEM'
  | 'REFINING'
  | 'SAFFRON'
  | 'SILVER'
  | 'LEVERAGED'
  | 'GOLD'
  | 'FIXED_INCOME';

export interface FeatureFlags {
  ONLY_REAL_UPLOADED_DATA: boolean;
  KISS_CORE_ONLY: boolean;
  Microstructure_Hawkes_AS: boolean;
  IOFI_Radar: boolean;
  FourCorr_Suite: boolean;
  Macro_3Phase: boolean;
  Seasonal_Heatmap: boolean;
  Saffron_Module: boolean;
  Twin_Swap: boolean;
  Pre_Majma_Exit: boolean;
  Anti_Zombie_185D: boolean;
  Safe_Skim: boolean;
  STRICT_T_PLUS_1: boolean;
  STRICT_DPS_120D_CASH_LOCK: boolean;
  USE_FIXED_INCOME_ETF: boolean;
  PORTFOLIO_KILLSWITCH: boolean;
  EXCLUDE_1399_RALLY: boolean;
  PARAM_SENSITIVITY_10PCT: boolean;
  APPLES_TO_APPLES_GOLD: boolean;
  USE_RELATIVE_GOLD_ROTATION: boolean;
  USE_V28_1_HYBRID_KISS: boolean;
  USE_LEVERAGED_WAVE_SNIPER: boolean;
  STRESS_PESSIMISTIC_3PCT_RT: boolean;
  STRESS_BRUTAL_5PCT_RT: boolean;
  USE_MARKOWITZ_AUTO_REBALANCE: boolean;
  USE_ADTV_SLIPPAGE_GUARD: boolean;
  /** Iran Market Intelligence Pack (Backtest & Live Toggleable) */
  USE_GOLD_NAV_BUBBLE_GUARD: boolean;
  USE_LEVERAGED_BUBBLE_GUARD: boolean;
  USE_QUEUE_AND_BAND_GUARD: boolean;
  USE_FX_GAP_TRAP_FILTER: boolean;
  USE_AKHZA_DYNAMIC_6040: boolean;
  USE_MARKET_FLOW_5D_CONFIRM: boolean;
  /** Inflation-Proof 80/20 Gold Barbell (80% Gold Park / 20% Accumulating Fixed-Income dry powder) */
  USE_BARBELL_80_20_GOLD: boolean;
  /** Banker Online V30: 5-Cluster Zone Thermometer (0-100), 3-Tranche Staggered Execution & Akhza Waiting Room */
  USE_V30_ZONE_THERMOMETER: boolean;
  /** Banker Online V31: Core-Satellite + Leveraged ETF NAV-Discount Sniper + 5-Variable Mechanical Engine */
  USE_V31_MECHANICAL_ENGINE?: boolean;
  /** Optional V31 Interactive Checkbox Overrides */
  v31Checkboxes?: V31Checkboxes;
}

export interface V31Checkboxes {
  enableCoreBullionGold: boolean;
  enableSectorEtfs: boolean;
  enableSaffronEtf: boolean;
  enableSilverArbitrage?: boolean;
  enableLeveragedSniper: boolean;
  enableIndividualStocks: boolean;
  enableNavDiscountAlarm: boolean;
  enableDualFxSpreadAlarm: boolean;
  enableMarginSettlementAlarm: boolean;
  enableOwnMicrostructureAlarms: boolean;
  enableProtectionsAndBrake: boolean;
}

export const DEFAULT_V31_CHECKBOXES: V31Checkboxes = {
  enableCoreBullionGold: true,
  enableSectorEtfs: true,
  enableSaffronEtf: true,
  enableSilverArbitrage: true,
  enableLeveragedSniper: false,
  enableIndividualStocks: true,
  enableNavDiscountAlarm: true,
  enableDualFxSpreadAlarm: true,
  enableMarginSettlementAlarm: true,
  enableOwnMicrostructureAlarms: true,
  enableProtectionsAndBrake: true,
};

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  ONLY_REAL_UPLOADED_DATA: true,
  KISS_CORE_ONLY: false,
  Microstructure_Hawkes_AS: true,
  IOFI_Radar: true,
  FourCorr_Suite: true,
  Macro_3Phase: true,
  Seasonal_Heatmap: true,
  Saffron_Module: true,
  Twin_Swap: true,
  Pre_Majma_Exit: true,
  Anti_Zombie_185D: true,
  Safe_Skim: true,
  STRICT_T_PLUS_1: true,
  STRICT_DPS_120D_CASH_LOCK: true,
  USE_FIXED_INCOME_ETF: true,
  PORTFOLIO_KILLSWITCH: true,
  EXCLUDE_1399_RALLY: true,
  PARAM_SENSITIVITY_10PCT: true,
  APPLES_TO_APPLES_GOLD: true,
  USE_RELATIVE_GOLD_ROTATION: false,
  USE_V28_1_HYBRID_KISS: false,
  USE_LEVERAGED_WAVE_SNIPER: false,
  STRESS_PESSIMISTIC_3PCT_RT: false,
  STRESS_BRUTAL_5PCT_RT: false,
  USE_MARKOWITZ_AUTO_REBALANCE: false,
  USE_ADTV_SLIPPAGE_GUARD: false,
  USE_GOLD_NAV_BUBBLE_GUARD: true,
  USE_LEVERAGED_BUBBLE_GUARD: true,
  USE_QUEUE_AND_BAND_GUARD: true,
  USE_FX_GAP_TRAP_FILTER: true,
  USE_AKHZA_DYNAMIC_6040: true,
  USE_MARKET_FLOW_5D_CONFIRM: true,
  USE_BARBELL_80_20_GOLD: false,
  USE_V30_ZONE_THERMOMETER: false,
  USE_V31_MECHANICAL_ENGINE: true,
  v31Checkboxes: { ...DEFAULT_V31_CHECKBOXES },
};

export interface AssetSpec {
  symbol: string;
  nameFa: string;
  category: AssetCategory;
  industry: IndustryGroup;
  birthDate: string; // YYYY-MM-DD (real IPO / birth date to prevent pre-birth & survivorship bias)
  birthJDate: string;
  baseVolume: number;
  twinStock?: string; // For Twin Swap arbitrage between stock & sector ETF
  majmaMonth?: number; // Typical Jalali month of AGM (1..12)
}

export interface RawPriceRow {
  jDate: string;
  date: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  final: number;
  adjFinal: number;
  volume: number;
  value: number;
  /** Optional real uploaded Net Asset Value (iNAV / pRedTran) in same price unit as close/final */
  nav?: number;
}

export interface RawOwnRow {
  date: string; // YYYY-MM-DD
  retailBuyCount: number;
  instBuyCount: number;
  retailSellCount: number;
  instSellCount: number;
  retailBuyVol: number;
  instBuyVol: number;
  retailSellVol: number;
  instSellVol: number;
}

export interface SanitizedBar extends RawPriceRow {
  retailBuyVol: number;
  instBuyVol: number;
  retailSellVol: number;
  instSellVol: number;
  retailBuyCount?: number;
  instBuyCount?: number;
  retailSellCount?: number;
  instSellCount?: number;
  adjClose: number;
  adjHigh: number;
  adjLow: number;
  adjFactor: number;
  netReturn: number;
  isLockedQueue: boolean;
  isMajmaEvent: boolean;
  dpsAmount: number;
  unadjustedJumpFlag: boolean;
  /** True unscaled Tehran board prices prior to forward split-gap continuity scaling (`unadjGapScale`) */
  rawBoardOpen?: number;
  rawBoardHigh?: number;
  rawBoardLow?: number;
  rawBoardClose?: number;
  rawBoardFinal?: number;
  /** Cumulative forward split-gap continuity multiplier (`unadjGapScale`, 1.0 unless unadjusted split occurred, e.g. 5.0 after 5:1 ETF split) */
  boardScaleFactor?: number;
}

export interface IndicatorSnapshot {
  date: string;
  jDate: string;
  goldValuePct250: number;
  goldValuePct500: number;
  goldValuePct1400: number;
  goldCompositePct: number;
  vwma10: number;
  vwma20: number;
  adv20: number;
  alphaT: number;
  closingGap: number;
  obi5Tick: number;
  hawkesIntensity: number;
  hiddenVol: number;
  asReservationPrice: number;
  iofi: number;
  apathyRatio: number;
  optimalLagDays: number;
  partialCorrExGold: number;
  spearmanCorr: number;
  pearsonCorr: number;
  seasonalMultiplier: number;
  macroScore: number;
  goldRatio: number;
  goldRatioSma5: number;
  goldRatioSma10: number;
  goldRatioSma20: number;
  goldRatioSma250: number;
  goldRatioZ250: number;
  goldRatioZValid: boolean;
  goldChannelCeilingRatio: number;
  expectedProfitToGoldCeiling: number;
  drawdownFromPeak: number;
  /** Rolling 500D drawdown measured in Gold terms (R_t / Peak(R_t) - 1) to catch real crashes under 45% inflation */
  goldRatioDrawdownFromPeak: number;
}

export interface MacroBar {
  date: string;
  jDate: string;
  akhzaAnnualRate: number; // 0.195 .. 0.385
  fixedIncomeEtfRate: number; // 0.200 .. 0.355
  cpiIndex: number; // Base 100 in 1399-01
  usdFxRate: number; // Continuous NIMA -> Commercial/Tavafoghi
  usdFreeRate?: number;
  gasFeedstockUsd: number;
  crackSpreadUsd: number;
}

export interface SanityCheckResult {
  passed: boolean;
  latestDate: string;
  latestJDate: string;
  nanCount: number;
  unadjustedJumpCount: number;
  totalRowsChecked: number;
  warnings: string[];
  errors: string[];
}

export interface Position {
  symbol: string;
  category: AssetCategory;
  industry: IndustryGroup;
  shares: number;
  avgCost: number;
  tranchesBought: number; // 1..3
  nextTrancheDueIdx: number;
  lastTradeDate: string;
  entryDate: string;
  entryIdx: number;
  peakPrice: number;
  partialExited: boolean;
  pendingSplitsRemaining: number;
  entryGoldRatio?: number;
  peakGoldRatio?: number;
}

export interface DpsReceivable {
  symbol: string;
  amount: number;
  exDate: string;
  unlockIdx: number;
}

export interface PendingSettlement {
  id: string;
  symbol: string;
  category: AssetCategory;
  sellDate: string; // YYYY-MM-DD
  sellJDate: string;
  grossAmount: number;
  netProceeds: number;
  skimAmount: number;
  netToReallocate: number;
  unlockBusinessDate: string; // Next Tehran business day(s) (YYYY-MM-DD)
  unlockBusinessJDate: string;
  settlementCycleLabel?: 'T+1' | 'T+2';
  status: 'PENDING_T1' | 'COMPLETED';
  completedAt?: string;
  completedAtJDate?: string;
  /** Exact Step-2 allocation recorded on completion for balanced Double-Entry Journal */
  settledToSkimToman?: number;
  settledToGoldNetToman?: number;
  settledGoldFeeToman?: number;
  settledToFixedToman?: number;
}

export interface SiblingAllocationItem {
  symbol: string;
  label: string;
  targetPct: number; // 0..100
  units?: number;
}

export interface LiquiditySplitConfig {
  goldPair: [SiblingAllocationItem, SiblingAllocationItem];
  fixedPair: [SiblingAllocationItem, SiblingAllocationItem];
}

export type ExecutionSource =
  | 'SYSTEM_RECOMMENDED'
  | 'MANUAL_REAL_PRICE'
  | 'MANUAL_OVERRIDE'
  | 'SETTLEMENT_AUTO';

export type ExternalCashFlowType = 'DEPOSIT' | 'WITHDRAWAL' | 'PENSION_PAYOUT';

export type AccountingWalletTarget =
  | 'FREE_CASH'
  | 'GOLD_PARK'
  | 'GOLD_SHIELD'
  | 'SAFE_SKIM';

export interface ExternalCashFlowEvent {
  id: string;
  date: string; // YYYY-MM-DD
  jDate: string; // YYYY/MM/DD
  type: ExternalCashFlowType;
  amountToman: number; // positive magnitude in Toman
  walletTarget: AccountingWalletTarget;
  navBeforeToman: number;
  unitPriceAtFlowToman: number;
  unitsDelta: number; // positive for DEPOSIT, negative for WITHDRAWAL / PENSION_PAYOUT
  noteFa: string;
  brokerTag?: string;
  /** Deterministic deduplication fingerprint for overlap-safe brokerage cash-ledger imports */
  importFingerprint?: string;
}

export type CorporateActionType =
  | 'DPS_DECLARED'
  | 'BONUS_SHARES'
  | 'RIGHTS_ISSUE_SELL'
  | 'RIGHTS_ISSUE_EXERCISE';

export interface CorporateActionEvent {
  id: string;
  date: string; // YYYY-MM-DD (AGM / Ex-date)
  jDate: string;
  symbol: string;
  type: CorporateActionType;
  status: 'PENDING' | 'SETTLED';
  settledDate?: string;
  settledJDate?: string;
  /** For DPS_DECLARED: DPS per share in Toman & total cash expected */
  dpsPerShareToman?: number;
  expectedCashToman?: number;
  /** For BONUS_SHARES: percentage (e.g. 50 for +50%) and locked shares created */
  bonusPct?: number;
  bonusShares?: number;
  /** For RIGHTS_ISSUE: number of rights, nominal exercise cost (100 Toman/share in Iran TSE), or net sale proceeds */
  rightsShares?: number;
  rightsNominalCostPerShareToman?: number; // default 100 Toman (= 1,000 Rial)
  rightsCashAmountToman?: number;
  /** Exact shares snapshot at ex-date for auditability */
  baseSharesAtExDate: number;
  noteFa: string;
}

export interface ReconciliationPositionDiff {
  symbol: string;
  ledgerShares: number;
  brokerShares: number;
  diffShares: number;
  refPriceToman: number;
  diffValueToman: number;
}

export interface ReconciliationSnapshot {
  id: string;
  date: string;
  jDate: string;
  brokerTag: string;
  ledgerCashToman: number;
  brokerCashToman: number;
  cashDiffToman: number;
  positionDiffs: ReconciliationPositionDiff[];
  totalDiscrepancyToman: number;
  status: 'MATCHED' | 'ADJUSTED' | 'DISCREPANCY';
  noteFa: string;
}

export interface UnitLedgerState {
  unitsOutstanding: number;
  initialUnitPriceToman: number; // e.g., 1,000,000 Toman per internal NAV unit
  lastUpdatedDate: string;
}

export interface VaultState {
  initialCapital: number; // 66B base (in Tomans) or 66M in practice mode
  freeCash: number; // Fixed-Income hunter / 40% parking (20B in V28.1 66B, or 50B legacy)
  lockedTrancheReserve: number; // Reserved for tranches 2 & 3
  safeSkimVault: number; // 6B base pension piggy bank + 5.5% profit skims - inflation-adjusted pensions
  goldShieldValue: number; // 10B base permanent gold shield
  goldShieldUnits: number;
  goldParkValue?: number; // 30B base (60% of 50B army) parked in Gold ETF under V28.1
  goldParkUnits?: number;
  lastAccrualDate: string; // YYYY-MM-DD for 365-calendar-day accrual
  totalPensionWithdrawn: number;
  fixedIncomeInterestEarned: number;
  positions: Record<string, Position>;
  dpsReceivables: DpsReceivable[];
  cooldownUntilIdx: Record<string, number>;
  tradeHistory: TradeRecord[];
  pendingSettlements?: PendingSettlement[];
  liquiditySplit?: LiquiditySplitConfig;
  practiceMode?: boolean;
  /** Iran-TSE Institutional Accounting (GIPS 2020 + IFRS 9 + IAS 29 + Double-Entry) */
  externalCashFlows?: ExternalCashFlowEvent[];
  corporateActions?: CorporateActionEvent[];
  reconciliationHistory?: ReconciliationSnapshot[];
  brokerDiscountPct?: number; // 0..30% Iranian broker commission rebate on broker fee portion
  defaultBrokerTag?: string; // e.g. 'کارگزاری مفید', 'آگاه', 'فارابی'
  unitLedger?: UnitLedgerState;
  /** Last incremental brokerage export sync metadata (for overlap-safe tracking) */
  lastBrokerImportMeta?: {
    importedAtIso: string;
    importedAtJDate: string;
    fileName: string;
    reportType: 'TRADES' | 'CASH_LEDGER' | 'PORTFOLIO_SNAPSHOT';
    coveredFromJDate?: string;
    coveredToJDate?: string;
    addedCount: number;
    skippedDuplicateCount: number;
  };
  /** User-configured target allocation weights from the 60/40 interactive visualizer */
  targetAllocation?: {
    equityPct: number; // 0..100
    fixedIncomePct: number; // 100 - equityPct
    updatedAtIso?: string;
  };
}

export interface TradeRecord {
  id: string;
  date: string;
  jDate: string;
  symbol: string;
  category: AssetCategory;
  side: 'BUY' | 'SELL' | 'SKIM' | 'PENSION' | 'DPS_UNLOCK' | 'TWIN_SWAP' | 'OVERRIDE_SKIP';
  tranche?: number;
  shares: number;
  price: number;
  grossAmount: number;
  feeAndSlippage: number;
  realizedPnl: number;
  reason: string;
  executionSource?: ExecutionSource;
  overrideReason?: string;
  strategyId?: string;
  systemSuggestedPrice?: number;
  systemSuggestedShares?: number;
  slippageBps?: number;
  latencyDays?: number;
  /** Exact funding breakdown for lossless BUY deletion/reversal */
  fundingFromFreeCash?: number;
  fundingFromLockedReserve?: number;
  fundingFromGoldPark?: number;
  fundingGoldRefPrice?: number;
  /** Exact settlement/cost-basis metadata for lossless SELL deletion/reversal */
  settlementId?: string;
  skimAmount?: number;
  avgCostAtTrade?: number;
  settledDirectlyToFreeCash?: number;
  /** Optional institutional accounting metadata (commission vs 0.5% sell tax, broker tag, gold price) */
  brokerTag?: string;
  commissionToman?: number;
  taxToman?: number;
  rebateSavedToman?: number;
  brokerDiscountPctApplied?: number;
  goldPriceAtTrade?: number;
  /** Deduplication fingerprint & brokerage receipt/tracking ID for overlap-safe incremental imports */
  importFingerprint?: string;
  brokerRefId?: string;
}

export interface EquityBucketSnapshot {
  bullionGold: number;
  akhza: number;
  sectorEtfs: number;
  exportStocks: number;
  other: number;
}

export interface EquityPoint {
  date: string;
  jDate: string;
  totalEquity: number;
  realEquity: number; // Nominal / (CPI / 100)
  goldBenchmark: number;
  realGoldBenchmark: number;
  drawdownPct: number;
  freeCash: number;
  lockedReserve: number;
  safeSkimVault: number;
  goldShield: number;
  cpiIndex: number;
  /** Exact daily end-of-day mark-to-market value per portfolio bucket (Toman) */
  bucketValues?: EquityBucketSnapshot;
  /** Cash-flow-adjusted cumulative PnL per bucket (immune to inter-bucket transfers) for exact drawdown attribution */
  bucketCumPnl?: EquityBucketSnapshot;
}

export interface PnLAttributionRow {
  source: string;
  sourceKey:
    | 'STOCK'
    | 'SECTOR_ETF'
    | 'LEVERAGED_ETF'
    | 'COMMODITY_ETF'
    | 'SILVER_ETF'
    | 'GOLD_SHIELD'
    | 'FIXED_INCOME';
  realizedAndUnrealizedPnl: number;
  contributionPct: number;
  tradesCount: number;
  winRatePct: number;
}

export interface YearlyPerformanceRow {
  jalaliYear: number;
  startEquity: number;
  endEquity: number;
  strategyReturnPct: number;
  goldReturnPct: number;
  cpiInflationPct: number;
  realStrategyReturnPct: number;
  realGoldReturnPct: number;
  maxDrawdownPct: number;
  tradesCount: number;
}

export interface SensitivityResult {
  label: string;
  cagrPct: number;
  maxDdPct: number;
  winRatePct: number;
  deltaCagrPct: number;
}

export interface DataCoverageAuditRow {
  symbolOrSeries: string;
  kind: 'SYMBOL' | 'GOLD_BENCHMARK' | 'MACRO';
  status: 'REAL' | 'MISSING - EXCLUDED';
  exactFileName: string;
  ownFileName?: string;
  rowCount: number;
  startDate: string;
  startJDate: string;
  endDate: string;
  endJDate: string;
  unadjustedJumps: number;
}

export interface RealUploadedSymbolEntry {
  bars: SanitizedBar[];
  priceFileName: string;
  ownFileName?: string;
}

export interface RealMacroDataset {
  bars: MacroBar[];
  fileNames: {
    cpi?: string;
    akhza?: string;
    fx?: string;
    gas?: string;
    crack?: string;
  };
  availability: {
    cpi: boolean;
    akhza: boolean;
    fx: boolean;
    gas: boolean;
    crack: boolean;
  };
}

export interface QuantPackageMetadata {
  generatedAt?: string;
  source?: string;
  totalSymbols?: number;
  latestDate?: string;
  latestJDate?: string;
  raw?: Record<string, unknown>;
}

export interface UsdMetadata {
  freeMarketUsdToman?: number;
  freeMarketUsdRial?: number;
  nimaUsdToman?: number;
  updatedAt?: string;
  rawText?: string;
}

export interface GoldEtfComparisonItem {
  symbol: string;
  nameFa: string;
  latestPriceToman: number;
  latestJDate: string;
  dailyReturnPct: number;
  trendVsVwma20Pct: number;
  relativePremiumPct: number;
  iofi: number;
  statusLabelFa: string;
  isBestBuyCandidate: boolean;
}

export interface FixedIncomeYieldItem {
  symbol: string;
  nameFa: string;
  rowsCount: number;
  annualizedYieldPct: number;
  latestNavPriceToman: number;
  latestJDate: string;
}

export interface FixedIncomeYieldSummary {
  source: 'REAL_ETF_CSV' | 'REAL_MACRO_LOOKUP';
  effectiveAnnualRatePct: number;
  loadedSymbols: string[];
  items: FixedIncomeYieldItem[];
}

export interface ExecutionDiagnostics {
  engineComputeMs: number;
  totalTradesAnalyzed: number;
  avgSlippageBps: number;
  p95SlippageBps: number;
  maxSlippageBps: number;
  totalSlippageCostToman: number;
  avgLatencyDays: number;
  maxLatencyDays: number;
  abortedOrdersCount: number;
}

export interface BacktestResult {
  blocked: boolean;
  blockReason?: string;
  goldBenchmarkSymbol: string | null;
  overlapStartDate: string;
  overlapStartJDate: string;
  overlapEndDate: string;
  overlapEndJDate: string;
  auditRows: DataCoverageAuditRow[];
  cagrPct: number;
  realCagrPct: number;
  goldCagrPct: number;
  realGoldCagrPct: number;
  winRatePct: number;
  maxDdPct: number;
  goldMaxDdPct: number;
  sharpeRatio: number;
  totalTrades: number;
  finalEquity: number;
  finalRealEquity: number;
  finalGoldBenchmark: number;
  totalPensionPaid: number;
  killSwitchTriggeredCount: number;
  equityCurve: EquityPoint[];
  pnlAttribution: PnLAttributionRow[];
  yearlyPerformance: YearlyPerformanceRow[];
  trades: TradeRecord[];
  sensitivity: SensitivityResult[];
  sanityReport: SanityCheckResult;
  finalVault: VaultState;
  executionDiagnostics?: ExecutionDiagnostics;
  v30Audit?: {
    trueAkhzaSharpeRatio: number;
    maxOpenDrawdownMaePct: number;
    passive6040CagrPct: number;
    passive6040FinalEquity: number;
    passive6634CagrPct: number;
    passive6634FinalEquity: number;
    nowruzContinuityVerified: boolean;
    nowruzMaxGapPct: number;
    deferredLimitDownExits: number;
    adtv10CappedOrders: number;
    drawdownBrakeStage1Triggers: number;
    drawdownBrakeStage2Triggers: number;
    finalBrakeStage: 'NORMAL' | 'STAGE_1_FREEZE' | 'STAGE_2_PROTECTIVE' | 'STAGE_1_RECOVERY';
    finalBuySizeMultiplier: number;
    tacticalGoldRotationsCount: number;
    pnlAttributionSumPct: number;
  };
  v31Audit?: V31AuditMetadata;
}

export interface V31OosValidationSummary {
  available: boolean;
  windowStartJDate: string;
  windowEndJDate: string;
  isExact14041405Window: boolean;
  tradingDays: number;
  v31CagrPct: number;
  v31TotalReturnPct: number;
  v31RealCagrPct: number;
  v31MaxDdPct: number;
  v31TrueSharpe: number;
  v31FinalEquity: number;
  v31Stress5CagrPct: number;
  v31Stress5TotalReturnPct: number;
  v31Stress5MaxDdPct: number;
  v31Stress5FinalEquity: number;
  passive6634CagrPct: number;
  passive6634TotalReturnPct: number;
  passive6634FinalEquity: number;
  gold100CagrPct: number;
  gold100TotalReturnPct: number;
  gold100MaxDdPct: number;
  gold100FinalEquity: number;
  beatsPassive6634: boolean;
  beatsGold100: boolean;
  noteFa: string;
}

export interface V313RealityCheckGate {
  id: 'benchmark' | 'buckets' | 'ablations' | 'target_band' | 'stability';
  titleFa: string;
  passed: boolean;
  statusLabelFa: string;
  detailFa: string;
}

export interface V313RealityCheckVerdict {
  engineVersion: 'V32.0_UNIFIED_ARBITER' | 'V31.4_GOLD_HOME' | 'V31.3_ROUND_LOCKED';
  passedCount: number;
  totalGates: number;
  overallStatus: 'PASS' | 'PARTIAL' | 'FAIL';
  overallLabelFa: string;
  goldCagrPct: number;
  passive6634CagrPct: number;
  sectorEtfTradesCount: number;
  stockFallbackTradesCount: number;
  curatedStockTradesCount?: number;
  saffronTradesCount?: number;
  leveragedTradesCount: number;
  distinctAblationsCount: number;
  baseRealCagrPct: number;
  stress5RealCagrPct: number | null;
  beatsPassive6634: boolean;
  sensitivitySpreadPct: number | null;
  gates: V313RealityCheckGate[];
}

export interface V314GatesSummary {
  gate1BenchmarkIntegrity: boolean;
  gate2BucketsUnfrozen: boolean;
  gate3AblationDistinct: boolean;
  gate4RealisticRealCagr: boolean;
  gate5SensitivityStable: boolean;
  passedCount: number;
  totalGates: number;
  details: {
    goldCagrPct: number;
    passive6634CagrPct: number;
    sectorEtfTrades: number;
    stockFallbackTrades: number;
    curatedStockTrades: number;
    saffronTrades: number;
    leveragedTrades: number;
    dustOrdersCount: number;
    distinctAblationEquities: number;
    realCagrPct: number;
    stress5CagrPct: number | null;
    sensitivitySpreadPct: number | null;
  };
}

/** Backward-compatible alias so untouched UI components compile cleanly */
export type V313GatesSummary = V314GatesSummary;

export interface V32SilverAuditStats {
  loadedSilverSymbols: string[];
  hasRealSilverData: boolean;
  silverTradesCount: number;
  silverNavArbitrageSwitchesCount: number;
  silverGsrEntriesCount: number;
  silverBucketPnlToman: number;
  latestGsrRatio: number | null;
  latestGsrZScore: number | null;
  statusNoteFa: string;
}

export interface V32UnifiedArbiterSummary {
  totalScoredSignals: number;
  antiTrapVetoesCount: number;
  avgExecutedUnifiedScore: number;
  capitalCompetitionRanksUsed: number;
  topRankedSymbol: string | null;
  topRankedScore: number | null;
  scoringWeights: {
    thermometerDepthMax: number;
    goldRelativeLagMax: number;
    levyAreaConfirmMax: number;
    ownMicrostructureMax: number;
  };
}

export interface V31AuditMetadata {
  engine?: string;
  engineVersion?: string;
  trueAkhzaSharpeRatio: number;
  maxOpenDrawdownMaePct: number;
  maeWorstTicker: string | null;
  maeEntryJDate: string | null;
  maeTroughJDate: string | null;
  passive6040CagrPct: number;
  passive6040FinalEquity: number;
  passive6634CagrPct: number;
  passive6634FinalEquity: number;
  nowruzContinuityVerified: boolean;
  nowruzMaxGapPct: number;
  deferredLimitDownExits: number;
  adtv10CappedOrders: number;
  adtv10SpilloverOrders: number;
  drawdownBrakeStage1Triggers: number;
  drawdownBrakeStage2Triggers: number;
  finalBrakeStage: 'NORMAL' | 'STAGE_1_FREEZE' | 'STAGE_2_PROTECTIVE' | 'STAGE_1_RECOVERY';
  finalBuySizeMultiplier: number;
  tacticalGoldRotationsCount: number;
  coreGoldBubbleTrimsCount?: number;
  coreGoldReplenishCount?: number;
  minCoreGoldWeightPct?: number;
  goldToBourseFundingCount?: number;
  bourseToGoldReturnCount?: number;
  sectorEtfTradesCount?: number;
  stockFallbackTradesCount?: number;
  curatedStockTradesCount?: number;
  saffronTradesCount?: number;
  leveragedSniperEntries: number;
  leveragedSniperBubbleExits: number;
  leveragedSniperTradesCount: number;
  leveragedTimeStopExitsCount: number;
  leveragedBucketStandalonePnlToman: number;
  medianCampaignHoldDays: number;
  annualizedCampaignReturnPct: number;
  totalClosedCampaigns: number;
  dustOrdersCount?: number;
  duplicateOrderKeyCount?: number;
  dustOrdersEliminatedCount: number;
  duplicateSpilloverPreventedCount: number;
  smartStockFallbackTradesCount: number;
  tranche1BoostCount: number;
  eodPumpTrapsBlocked: number;
  pnlAttributionSumPct: number;
  activeCheckboxes: V31Checkboxes;
  oosValidation?: V31OosValidationSummary;
  blindOos14041405?: V31OosValidationSummary;
  v320Gates?: V314GatesSummary;
  v314Gates?: V314GatesSummary;
  v313Gates?: V313GatesSummary;
  realityCheck?: V313RealityCheckVerdict;
  silverStats?: V32SilverAuditStats;
  unifiedArbiterSummary?: V32UnifiedArbiterSummary;
}


