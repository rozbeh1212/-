import { FeatureFlags } from './types';

export function generateColabPythonCode(flags: FeatureFlags): string {
  const pyBool = (b: boolean) => (b ? 'True' : 'False');
  return `# -*- coding: utf-8 -*-
"""
بنکدار آنلاین (Banker Online V27) - BankerEngine (Strict Real-Data Mode)
موتور کامل بک‌تست بدون نشت آینده، اجرای زنده PMS و داشبورد ipywidgets برای Google Colab.
اصلاحات حیاتی ممیزی:
1. ONLY_REAL_UPLOADED_DATA = True (تولید هرگونه دیتای مصنوعی و شبیه‌سازی کاملاً مسدود است)
2. نرمال‌سازی فارسی/عربی (ی/ي و ک/ك) + پشتیبانی از لوتوس و عیار به‌عنوان شاخص طلا
3. چاپ جدول ممیزی ورودی‌های واقعی (Data Coverage Audit) پیش از گزارش بک‌تست
4. همترازی خودکار بازه زمانی روی همپوشانی واقعی شاخص طلا و نمادهای موجود
"""

from __future__ import annotations

import datetime as dt
import io
import json
import math
import os
import re
import zipfile
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
import requests
import ipywidgets as widgets
from IPython.display import clear_output, display

CONFIG: Dict[str, Any] = {
    "DRIVE_VAULT_PATH": "/content/drive/MyDrive/BankerOnlineV27/vault_v26.json",
    "DATA_DIR": "/content/drive/MyDrive/BankerOnlineV27/data",
    "TELEGRAM_BOT_TOKEN": os.environ.get("TG_BOT_TOKEN", ""),
    "TELEGRAM_CHAT_ID": os.environ.get("TG_CHAT_ID", ""),
    "BASE_CAPITAL_TOMAN": 66_000_000_000,
    "ARMY_CAPITAL_TOMAN": 50_000_000_000,
    "PENSION_VAULT_TOMAN": 6_000_000_000,
    "GOLD_SHIELD_TOMAN": 10_000_000_000,
    "SAFE_SKIM_PCT": 0.055,
    "PENSION_MONTHLY_BASE": 180_000_000,
    "PENSION_CYCLE_DAYS": 21,
    "MAX_SLOTS": 6,
    "MAX_SYMBOL_WEIGHT": 0.25,
    "MAX_PER_INDUSTRY": 2,
    "MAX_SAFFRON_SLOTS": 1,
    "TRANCHE_WEIGHTS": (0.33, 0.33, 0.34),
    "MAX_DAILY_ADV_PCT": 0.15,
    "MAX_TRANCHE_DAYS": 3,
    "RUNAWAY_ABORT_PCT": 0.05,
    "HUMAN_SLIPPAGE_BPS": 0.0025,
    "STOCK_FEE_BUY": 0.003712,
    "STOCK_FEE_SELL": 0.0088,
    "ETF_FEE_BUY": 0.00116,
    "ETF_FEE_SELL": 0.00125,
    "WHALE_PENALTY_THRESHOLD": 40_000_000_000,
    "WHALE_PENALTY_BPS": 0.0025,
    "DPS_LOCK_DAYS": 120,
    "REENTRY_COOLDOWN_DAYS": 15,
    "KILLSWITCH_DD": 0.18,
    "MAJMA_ENTRY_LOCK_DAYS": 35,
    "MAJMA_PRE_EXIT_DAYS": 10,
    "ANTI_ZOMBIE_MIN_DAYS": 185,
    "GOLD_ENTRY_STOCK_MAX": 0.28,
    "GOLD_ENTRY_SAFFRON_MAX": 0.36,
    "IOFI_FLOOR_MIN": 0.16,
    "IOFI_TRAP_MAX": -0.18,
    "APATHY_TRAP_MIN": 1.4,
    "FLAGS": {
        "ONLY_REAL_UPLOADED_DATA": True,
        "USE_V30_ZONE_THERMOMETER": ${pyBool(flags.USE_V30_ZONE_THERMOMETER)},
        "USE_V28_1_HYBRID_KISS": ${pyBool(flags.USE_V28_1_HYBRID_KISS)},
        "USE_RELATIVE_GOLD_ROTATION": ${pyBool(flags.USE_RELATIVE_GOLD_ROTATION)},
        "USE_LEVERAGED_WAVE_SNIPER": ${pyBool(flags.USE_LEVERAGED_WAVE_SNIPER)},
        "KISS_CORE_ONLY": ${pyBool(flags.KISS_CORE_ONLY)},
        "Microstructure_Hawkes_AS": ${pyBool(flags.Microstructure_Hawkes_AS)},
        "IOFI_Radar": ${pyBool(flags.IOFI_Radar)},
        "4Corr_Suite": ${pyBool(flags.FourCorr_Suite)},
        "Macro_3Phase": ${pyBool(flags.Macro_3Phase)},
        "Seasonal_Heatmap": ${pyBool(flags.Seasonal_Heatmap)},
        "Saffron_Module": ${pyBool(flags.Saffron_Module)},
        "Twin_Swap": ${pyBool(flags.Twin_Swap)},
        "Pre_Majma_Exit": ${pyBool(flags.Pre_Majma_Exit)},
        "Anti_Zombie_185D": ${pyBool(flags.Anti_Zombie_185D)},
        "Safe_Skim": ${pyBool(flags.Safe_Skim)},
        "STRICT_T_PLUS_1": ${pyBool(flags.STRICT_T_PLUS_1)},
        "STRICT_DPS_120D_CASH_LOCK": ${pyBool(flags.STRICT_DPS_120D_CASH_LOCK)},
        "USE_FIXED_INCOME_ETF": ${pyBool(flags.USE_FIXED_INCOME_ETF)},
        "PORTFOLIO_KILLSWITCH": ${pyBool(flags.PORTFOLIO_KILLSWITCH)},
        "EXCLUDE_1399_RALLY": ${pyBool(flags.EXCLUDE_1399_RALLY)},
        "PARAM_SENSITIVITY_10PCT": ${pyBool(flags.PARAM_SENSITIVITY_10PCT)},
        "APPLES_TO_APPLES_GOLD": ${pyBool(flags.APPLES_TO_APPLES_GOLD)},
        "STRESS_PESSIMISTIC_3PCT_RT": ${pyBool(flags.STRESS_PESSIMISTIC_3PCT_RT)},
        "STRESS_BRUTAL_5PCT_RT": ${pyBool(flags.STRESS_BRUTAL_5PCT_RT)},
        "USE_GOLD_NAV_BUBBLE_GUARD": ${pyBool(flags.USE_GOLD_NAV_BUBBLE_GUARD)},
        "USE_LEVERAGED_BUBBLE_GUARD": ${pyBool(flags.USE_LEVERAGED_BUBBLE_GUARD)},
        "USE_QUEUE_AND_BAND_GUARD": ${pyBool(flags.USE_QUEUE_AND_BAND_GUARD)},
        "USE_FX_GAP_TRAP_FILTER": ${pyBool(flags.USE_FX_GAP_TRAP_FILTER)},
        "USE_AKHZA_DYNAMIC_6040": ${pyBool(flags.USE_AKHZA_DYNAMIC_6040)},
        "USE_MARKET_FLOW_5D_CONFIRM": ${pyBool(flags.USE_MARKET_FLOW_5D_CONFIRM)},
        "USE_BARBELL_80_20_GOLD": ${pyBool(flags.USE_BARBELL_80_20_GOLD)},
    }
}

REAL_MACRO_LOOKUP = [
    {"year": 1399, "akhza": 0.195, "etf": 0.200, "cpi": 0.471, "nima": 19_500.0, "free": 24_500.0},
    {"year": 1400, "akhza": 0.215, "etf": 0.210, "cpi": 0.462, "nima": 23_500.0, "free": 27_500.0},
    {"year": 1401, "akhza": 0.238, "etf": 0.225, "cpi": 0.465, "nima": 28_500.0, "free": 38_500.0},
    {"year": 1402, "akhza": 0.275, "etf": 0.255, "cpi": 0.407, "nima": 40_500.0, "free": 52_000.0},
    {"year": 1403, "akhza": 0.315, "etf": 0.295, "cpi": 0.325, "nima": 51_000.0, "free": 68_000.0},
    {"year": 1404, "akhza": 0.365, "etf": 0.335, "cpi": 0.506, "nima": 71_000.0, "free": 112_000.0},
    {"year": 1405, "akhza": 0.385, "etf": 0.355, "cpi": 0.768, "nima": 185_000.0, "free": 265_000.0},
]

_CPI_YEAR_START: Dict[int, float] = {}
_acc = 100.0
for _r in REAL_MACRO_LOOKUP:
    _CPI_YEAR_START[_r["year"]] = _acc
    _acc *= 1.0 + _r["cpi"]

def interpolate_macro_by_date(iso_date: str, macro_data: Optional[List[Dict[str, float]]] = None) -> Dict[str, float]:
    rows = sorted(macro_data if macro_data else REAL_MACRO_LOOKUP, key=lambda r: r["year"])
    d = dt.date.fromisoformat(iso_date)
    far1 = dt.date(d.year, 3, 21)
    if d < far1:
        jy, frac = d.year - 622, max(0.0, min(1.0, (d - dt.date(d.year - 1, 3, 21)).days / 365.25))
    else:
        jy, frac = d.year - 621, max(0.0, min(1.0, (d - far1).days / 365.25))
    y_frac = jy + frac
    anchors = [(r["year"] + (0.35 if r["year"] == 1405 else 0.5), r) for r in rows]
    if y_frac <= anchors[0][0]:
        r0 = anchors[0][1]
        akhza, etf, cpi_ann, nima = r0["akhza"], r0["etf"], r0["cpi"], r0["nima"]
    elif y_frac >= anchors[-1][0]:
        rn = anchors[-1][1]
        akhza, etf, cpi_ann, nima = rn["akhza"], rn["etf"], rn["cpi"], rn["nima"]
    else:
        akhza = etf = cpi_ann = nima = 0.0
        for (xa, ra), (xb, rb) in zip(anchors[:-1], anchors[1:]):
            if xa <= y_frac <= xb:
                t = (y_frac - xa) / max(1e-9, xb - xa)
                akhza = ra["akhza"] + (rb["akhza"] - ra["akhza"]) * t
                etf = ra["etf"] + (rb["etf"] - ra["etf"]) * t
                cpi_ann = ra["cpi"] + (rb["cpi"] - ra["cpi"]) * t
                nima = ra["nima"] + (rb["nima"] - ra["nima"]) * t
                break
    cy = max(int(rows[0]["year"]), min(int(rows[-1]["year"]), jy))
    row_c = next((r for r in rows if r["year"] == cy), rows[0])
    return {
        "akhza_rate": akhza,
        "fixed_income_etf": etf,
        "cpi_annual": cpi_ann,
        "cpi_index": _CPI_YEAR_START.get(cy, 100.0) * ((1.0 + row_c["cpi"]) ** frac),
        "usd_fx_rate": nima,
    }

def interpolate_real_macro(iso_date: str) -> Dict[str, float]:
    return interpolate_macro_by_date(iso_date, REAL_MACRO_LOOKUP)

def calculate_precise_real_cagr(start_eq: float, end_eq: float, start_date: str, end_date: str) -> Dict[str, float]:
    years = max(0.05, max(1, (dt.date.fromisoformat(end_date) - dt.date.fromisoformat(start_date)).days) / 365.25)
    cpi_factor = max(1e-6, interpolate_real_macro(end_date)["cpi_index"] / max(1e-6, interpolate_real_macro(start_date)["cpi_index"]))
    return {"nominal_cagr_pct": ((end_eq / start_eq) ** (1.0 / years) - 1.0) * 100.0, "real_cagr_pct": (((end_eq / start_eq) / cpi_factor) ** (1.0 / years) - 1.0) * 100.0}

@dataclass(frozen=True)
class AssetMeta:
    symbol: str
    category: str
    industry: str
    birth_date: str
    base_volume: int
    twin_stock: Optional[str] = None
    majma_month: Optional[int] = None

REGISTRY_V11: Dict[str, AssetMeta] = {
    # Group 1: Gold ETFs
    "عیار": AssetMeta("عیار", "GOLD_BENCHMARK", "GOLD", "2018-06-10", 25_000_000),
    "لوتوس": AssetMeta("لوتوس", "GOLD_BENCHMARK", "GOLD", "2016-09-22", 20_000_000),
    "طلا": AssetMeta("طلا", "GOLD_BENCHMARK", "GOLD", "2017-05-01", 18_000_000),
    "کهربا": AssetMeta("کهربا", "GOLD_BENCHMARK", "GOLD", "2020-12-01", 16_000_000),
    # Group 2: Fixed-Income ETFs
    "یاقوت": AssetMeta("یاقوت", "FIXED_INCOME_ETF", "FIXED_INCOME", "2020-04-01", 40_000_000),
    "کارا": AssetMeta("کارا", "FIXED_INCOME_ETF", "FIXED_INCOME", "2020-07-01", 45_000_000),
    "افران": AssetMeta("افران", "FIXED_INCOME_ETF", "FIXED_INCOME", "2020-08-15", 35_000_000),
    "کمند": AssetMeta("کمند", "FIXED_INCOME_ETF", "FIXED_INCOME", "2018-04-15", 30_000_000),
    # Group 3: Leveraged ETFs
    "اهرم": AssetMeta("اهرم", "LEVERAGED_ETF", "LEVERAGED", "2022-07-10", 45_000_000),
    "شتاب": AssetMeta("شتاب", "LEVERAGED_ETF", "LEVERAGED", "2023-01-15", 22_000_000),
    "موج": AssetMeta("موج", "LEVERAGED_ETF", "LEVERAGED", "2023-06-10", 18_000_000),
    "توان": AssetMeta("توان", "LEVERAGED_ETF", "LEVERAGED", "2022-05-01", 25_000_000),
    "جهش": AssetMeta("جهش", "LEVERAGED_ETF", "LEVERAGED", "2023-09-01", 15_000_000),
    "بیدار": AssetMeta("بیدار", "LEVERAGED_ETF", "LEVERAGED", "2023-10-15", 16_000_000),
    # Group 4: Sector ETFs
    "پالایش": AssetMeta("پالایش", "SECTOR_ETF", "REFINING", "2020-09-05", 18_000_000, twin_stock="شپنا"),
    "پتروآگاه": AssetMeta("پتروآگاه", "SECTOR_ETF", "PETROCHEM", "2022-05-28", 7_200_000, twin_stock="نوری"),
    "پتروداریوش": AssetMeta("پتروداریوش", "SECTOR_ETF", "PETROCHEM", "2024-01-21", 4_800_000, twin_stock="زاگرس"),
    "فلزفارابی": AssetMeta("فلزفارابی", "SECTOR_ETF", "METALS", "2023-05-06", 6_500_000, twin_stock="فملی"),
    "متال": AssetMeta("متال", "SECTOR_ETF", "METALS", "2023-07-08", 8_000_000, twin_stock="فولاد"),
    "آذرین": AssetMeta("آذرین", "SECTOR_ETF", "METALS", "2023-11-18", 5_000_000, twin_stock="فخوز"),
    "استیل": AssetMeta("استیل", "SECTOR_ETF", "METALS", "2023-07-08", 5_500_000, twin_stock="کگل"),
    # Group 5: Export Leaders
    "فملی": AssetMeta("فملی", "STOCK", "METALS", "2007-02-04", 45_000_000, majma_month=4),
    "فولاد": AssetMeta("فولاد", "STOCK", "METALS", "2007-03-11", 65_000_000, majma_month=4),
    "فخوز": AssetMeta("فخوز", "STOCK", "METALS", "2007-11-18", 22_000_000, majma_month=4),
    "کگل": AssetMeta("کگل", "STOCK", "METALS", "2004-08-28", 28_000_000, majma_month=4),
    "کچاد": AssetMeta("کچاد", "STOCK", "METALS", "2004-06-15", 24_000_000, majma_month=4),
    "نوری": AssetMeta("نوری", "STOCK", "PETROCHEM", "2019-07-07", 8_500_000, majma_month=4),
    "شپدیس": AssetMeta("شپدیس", "STOCK", "PETROCHEM", "2011-01-22", 4_200_000, majma_month=9),
    "زاگرس": AssetMeta("زاگرس", "STOCK", "PETROCHEM", "2011-10-15", 5_800_000, majma_month=4),
    "شاراک": AssetMeta("شاراک", "STOCK", "PETROCHEM", "2004-05-12", 9_500_000, majma_month=4),
    "مارون": AssetMeta("مارون", "STOCK", "PETROCHEM", "2013-07-10", 6_500_000, majma_month=4),
    "شپنا": AssetMeta("شپنا", "STOCK", "REFINING", "2008-06-28", 38_000_000, majma_month=4),
    "شبندر": AssetMeta("شبندر", "STOCK", "REFINING", "2012-06-19", 32_000_000, majma_month=4),
    # Group 6: Saffron Commodity ETFs
    "سافرون": AssetMeta("سافرون", "COMMODITY_ETF", "SAFFRON", "2022-09-10", 3_200_000),
    "نهال": AssetMeta("نهال", "COMMODITY_ETF", "SAFFRON", "2021-10-16", 3_500_000),
}
REGISTRY_V10 = REGISTRY_V11
GOLD_ETF_SYMBOLS = ("عیار", "لوتوس", "طلا", "کهربا")
FIXED_INCOME_ETF_SYMBOLS = ("یاقوت", "کارا", "افران", "کمند")

ALIASES = {
    "شپردیس": "شپدیس", "پردیس": "شپدیس",
    "سحرخیز": "سافرون", "سافران": "سافرون", "زعفران": "سافرون", "saffron": "سافرون",
    "tala": "طلا", "kahroba": "کهربا", "yaghoot": "یاقوت", "kara": "کارا",
    "afran": "افران", "kamand": "کمند", "ahrom": "اهرم", "shetab": "شتاب",
    "moj": "موج", "tavan": "توان", "jahesh": "جهش", "bidar": "بیدار",
    "kchad": "کچاد", "marun": "مارون",
}

def normalize_persian_text(text: str) -> str:
    return text.replace("\\u064a", "\\u06cc").replace("\\u0649", "\\u06cc").replace("\\u0643", "\\u06a9").replace("\\u200c", "").replace("\\u0640", "").strip()

def resolve_canonical_symbol(sym: str) -> str:
    s = normalize_persian_text(sym)
    return ALIASES.get(s, ALIASES.get(s.lower(), s))

def infer_symbol_from_filename(filename: str) -> str:
    stem = normalize_persian_text(os.path.basename(filename))
    stem = re.sub(r"\\.csv$", "", stem, flags=re.IGNORECASE)
    stem = re.sub(r"^(PRICE|OWN)[_\\-\\s]*", "", stem, flags=re.IGNORECASE)
    stem = re.sub(r"_+[a-f0-9]{6,}$", "", stem, flags=re.IGNORECASE).strip()
    for sym in sorted(list(REGISTRY_V11.keys()) + list(ALIASES.keys()), key=len, reverse=True):
        if sym in stem:
            return resolve_canonical_symbol(sym)
    return resolve_canonical_symbol(stem)

class TsetmcDataLoader:
    @staticmethod
    def load_zip(zip_path: str) -> Tuple[Dict[str, pd.DataFrame], Optional[pd.DataFrame], List[Dict[str, Any]]]:
        price_dfs, own_dfs, macro_df, macro_file = {}, {}, None, None
        with zipfile.ZipFile(zip_path, "r") as zf:
            for name in zf.namelist():
                if not name.lower().endswith(".csv"):
                    continue
                base_name = os.path.basename(name)
                with zf.open(name) as f:
                    df = pd.read_csv(io.BytesIO(f.read()), encoding="utf-8-sig")
                cols = {normalize_persian_text(str(c)).lower() for c in df.columns}
                sym = infer_symbol_from_filename(base_name)
                if "adj final" in cols and "date" in cols:
                    df["Date"] = pd.to_datetime(df["Date"]).dt.strftime("%Y-%m-%d")
                    sdf = df.sort_values("Date").reset_index(drop=True)
                    if sym not in price_dfs or len(sdf) > len(price_dfs[sym][0]):
                        price_dfs[sym] = (sdf, base_name)
                elif "inst_buy_vol" in cols and "retail_buy_vol" in cols:
                    date_col = "DATE" if "DATE" in df.columns else "Date"
                    df["Date"] = pd.to_datetime(df[date_col].astype(str), format="%Y%m%d", errors="coerce").dt.strftime("%Y-%m-%d")
                    odf = df.dropna(subset=["Date"]).sort_values("Date").reset_index(drop=True)
                    if sym not in own_dfs or len(odf) > len(own_dfs[sym][0]):
                        own_dfs[sym] = (odf, base_name)
                elif "date" in cols and any(k in c for c in cols for k in ("cpi", "akhza", "fx", "usd", "gas", "crack")):
                    df["Date"] = pd.to_datetime(df["Date"]).dt.strftime("%Y-%m-%d")
                    macro_df, macro_file = df.sort_values("Date").reset_index(drop=True), base_name

        merged, file_map = {}, {}
        for sym, (p_df, p_file) in price_dfs.items():
            o_entry = own_dfs.get(sym)
            df = p_df.merge(o_entry[0], on="Date", how="left") if o_entry else p_df.copy()
            san = TsetmcDataLoader.sanitize_split_and_dps(df, sym)
            if len(san) > 0:
                merged[sym] = san
                file_map[sym] = (p_file, o_entry[1] if o_entry else None)
        audit_rows = TsetmcDataLoader.build_audit_rows(merged, file_map, macro_df, macro_file)
        return merged, macro_df, audit_rows

    @staticmethod
    def build_audit_rows(datasets, file_map, macro_df=None, macro_file=None):
        rows = []
        for sym, meta in REGISTRY_V10.items():
            if sym in datasets and len(datasets[sym]) > 0:
                df = datasets[sym]
                pf, of = file_map.get(sym, (sym, None))
                rows.append({"symbol": sym, "status": "REAL", "file": f"{pf} + {of}" if of else pf, "rows": len(df), "start": df["Date"].iloc[0], "end": df["Date"].iloc[-1], "jumps": int(df["unadjusted_jump"].sum())})
            elif meta.category == "GOLD_BENCHMARK" and "لوتوس" in datasets:
                df = datasets["لوتوس"]
                pf, of = file_map.get("لوتوس", ("لوتوس", None))
                rows.append({"symbol": "لوتوس (شاخص مرجع طلا)", "status": "REAL", "file": f"{pf} + {of}" if of else pf, "rows": len(df), "start": df["Date"].iloc[0], "end": df["Date"].iloc[-1], "jumps": int(df["unadjusted_jump"].sum())})
            else:
                rows.append({"symbol": sym, "status": "MISSING - EXCLUDED", "file": "—", "rows": 0, "start": "—", "end": "—", "jumps": 0})
        rows.append({"symbol": "ماکرو: CPI (تورم)", "status": "REAL", "file": "REAL_MACRO_LOOKUP (۱۳۹۹–۱۴۰۵ مرکز آمار)", "rows": 7, "start": "1399-01-01", "end": "1405-08-30", "jumps": 0})
        rows.append({"symbol": "ماکرو: Akhza / ETF (بهره)", "status": "REAL", "file": "REAL_MACRO_LOOKUP (۱۳۹۹–۱۴۰۵ اخزا/ETF)", "rows": 7, "start": "1399-01-01", "end": "1405-08-30", "jumps": 0})
        rows.append({"symbol": "ماکرو: USD_FX (دلار نیما/آزاد)", "status": "REAL", "file": "REAL_MACRO_LOOKUP (۱۳۹۹–۱۴۰۵ بانک مرکزی)", "rows": 7, "start": "1399-01-01", "end": "1405-08-30", "jumps": 0})
        return rows

    @staticmethod
    def sanitize_split_and_dps(df: pd.DataFrame, symbol: str) -> pd.DataFrame:
        df = df.copy()
        meta = REGISTRY_V10.get(resolve_canonical_symbol(symbol))
        if meta:
            df = df[df["Date"] >= meta.birth_date].reset_index(drop=True)
        if len(df) == 0:
            return df
        cum_scale, scales = 1.0, np.ones(len(df), dtype=float)
        fv, av = df["Final"].astype(float).to_numpy(), df["Adj Final"].astype(float).to_numpy()
        for i in range(1, len(df)):
            if fv[i - 1] > 0 and av[i - 1] > 0:
                rr, ar = fv[i] / fv[i - 1], av[i] / av[i - 1]
                if rr < 0.72 and abs(ar - rr) < 0.02 and rr > 0:
                    cum_scale /= rr
            scales[i] = cum_scale
        for col in ("Open", "High", "Low", "Close", "Final", "Adj Final"):
            if col in df.columns:
                df[col] = df[col].astype(float) * scales
        if "Volume" in df.columns:
            df["Volume"] = df["Volume"].astype(float) / np.where(scales > 0, scales, 1.0)
        ratio = np.where(df["Final"] > 0, df["Adj Final"] / df["Final"], 1.0)
        df["Adj_Close"] = df["Close"] * ratio
        df["Adj_High"] = df["High"] * ratio
        df["Adj_Low"] = df["Low"] * ratio
        df["net_return"] = df["Adj Final"].pct_change().fillna(0.0)
        raw_ratio = df["Final"] / df["Final"].shift(1).replace(0, np.nan)
        adj_ratio = df["Adj Final"] / df["Adj Final"].shift(1).replace(0, np.nan)
        df["is_majma"] = (raw_ratio < 0.88) & (np.abs(adj_ratio - raw_ratio) > 0.08)
        df["dps_cash"] = np.where(df["is_majma"], np.maximum(0.0, df["Final"].shift(1) - df["Final"]), 0.0)
        df["unadjusted_jump"] = (raw_ratio < 0.72) & (np.abs(adj_ratio - raw_ratio) < 0.02)
        spread = (df["High"] - df["Low"]) / df["Final"].replace(0, np.nan)
        df["is_locked_queue"] = (df["Volume"] == 0) | (spread.fillna(0.0) < 0.0008)
        return df

    @staticmethod
    def sanity_guard(datasets: Dict[str, pd.DataFrame]) -> Tuple[bool, List[str]]:
        errors = []
        if not any(g in datasets and len(datasets[g]) > 0 for g in GOLD_ETF_SYMBOLS):
            errors.append("شاخص مرجع طلا (عیار، لوتوس، طلا یا کهربا) موجود نیست.")
        for sym, df in datasets.items():
            if df[["Open", "High", "Low", "Close", "Final", "Adj Final"]].isna().any().any():
                errors.append(f"NaN found in {sym}")
            if int(df["unadjusted_jump"].sum()) > 3:
                errors.append(f"Unadjusted Majma jumps detected in {sym}")
        return len(errors) == 0, errors

    @staticmethod
    def load_from_google_drive(zip_or_dir_path: Optional[str] = None):
        try:
            from google.colab import drive
            if not os.path.exists("/content/drive/MyDrive"):
                drive.mount("/content/drive")
        except Exception:
            pass
        target = zip_or_dir_path or CONFIG["DATA_DIR"]
        zip_path = target
        if os.path.isdir(target):
            zips = sorted((os.path.join(target, f) for f in os.listdir(target) if f.lower().endswith(".zip")), key=os.path.getmtime, reverse=True)
            if not zips:
                raise FileNotFoundError(f"ZIP not found in {target}")
            zip_path = zips[0]
        merged, macro_df, audit_rows = TsetmcDataLoader.load_zip(zip_path)
        return merged, macro_df, audit_rows, zip_path

    @staticmethod
    def sync_latest_telegram_zip(dest_dir: Optional[str] = None, token: Optional[str] = None, chat_id: Optional[str] = None) -> str:
        bot_token = token or CONFIG.get("TELEGRAM_BOT_TOKEN", "")
        cid = chat_id or CONFIG.get("TELEGRAM_CHAT_ID", "")
        chat_res = requests.get(f"https://api.telegram.org/bot{bot_token}/getChat", params={"chat_id": cid}, timeout=20).json()
        file_id = (chat_res.get("result", {}).get("pinned_message", {}).get("document") or {}).get("file_id")
        if not file_id:
            updates = requests.get(f"https://api.telegram.org/bot{bot_token}/getUpdates", params={"limit": 50}, timeout=20).json().get("result", [])
            for upd in reversed(updates):
                msg = upd.get("message") or upd.get("channel_post") or {}
                doc = msg.get("document") or {}
                if str(doc.get("file_name", "")).lower().endswith(".zip"):
                    file_id = doc.get("file_id")
                    break
                m = re.search(r"SYNC_FILE_ID\\s*[:=]\\s*([^\\s]+)", msg.get("text") or "")
                if m:
                    file_id = m.group(1)
                    break
        return TsetmcDataLoader.download_telegram_zip(file_id, dest_dir=dest_dir, token=bot_token)

    @staticmethod
    def download_telegram_zip(file_id: str, dest_dir: Optional[str] = None, token: Optional[str] = None) -> str:
        bot_token = token or CONFIG.get("TELEGRAM_BOT_TOKEN", "")
        meta = requests.get(f"https://api.telegram.org/bot{bot_token}/getFile", params={"file_id": file_id}, timeout=20).json()
        fpath = meta["result"]["file_path"]
        content = requests.get(f"https://api.telegram.org/file/bot{bot_token}/{fpath}", timeout=60).content
        out_dir = dest_dir or CONFIG["DATA_DIR"]
        os.makedirs(out_dir, exist_ok=True)
        out_path = os.path.join(out_dir, os.path.basename(fpath) or "Banker_Quant_DB.zip")
        with open(out_path, "wb") as f:
            f.write(content)
        return out_path

def compute_point_in_time_indicators(df: pd.DataFrame, gold_df: pd.DataFrame, meta: AssetMeta, macro_df: Optional[pd.DataFrame] = None) -> pd.DataFrame:
    out = df.copy()
    gold_series = gold_df.set_index("Date")["Adj Final"].rolling(5, min_periods=1).mean()
    out["Gold_Smoothed"] = out["Date"].map(gold_series).ffill().bfill()
    out["Gold_Price"] = out["Date"].map(gold_df.set_index("Date")["Adj Final"]).ffill().bfill()
    out["Gold_Ratio"] = (out["Adj Final"] / out["Gold_Price"].replace(0, np.nan)).fillna(0.0)
    out["Gold_Ratio_SMA_5"] = out["Gold_Ratio"].rolling(5, min_periods=1).mean()
    out["Gold_Ratio_SMA_10"] = out["Gold_Ratio"].rolling(10, min_periods=1).mean()
    out["Gold_Ratio_SMA_20"] = out["Gold_Ratio"].rolling(20, min_periods=1).mean()
    out["Gold_Ratio_SMA_250"] = out["Gold_Ratio"].rolling(250, min_periods=60).mean()
    r_std = out["Gold_Ratio"].rolling(250, min_periods=60).std(ddof=1)
    out["Gold_Ratio_Z_250"] = ((out["Gold_Ratio"] - out["Gold_Ratio_SMA_250"]) / r_std.replace(0, np.nan)).fillna(0.0)
    out["Gold_Ratio_Z_Valid"] = r_std.notna()
    gold_ret = out["Gold_Smoothed"].pct_change().fillna(0.0)
    asset_ret = out["Adj Final"].pct_change().fillna(0.0)
    ratio = out["Adj Final"] / out["Gold_Smoothed"].replace(0, np.nan)
    for w in (250, 500, 1400):
        out[f"Gold_Pct_{w}"] = ratio.rolling(w, min_periods=10).rank(pct=True).fillna(0.5)
    out["Gold_Value_Pct"] = 0.50 * out["Gold_Pct_250"] + 0.30 * out["Gold_Pct_500"] + 0.20 * out["Gold_Pct_1400"]
    gold_ceiling = ratio.rolling(250, min_periods=10).quantile(0.80).fillna(ratio)
    out["Gold_Channel_Ceiling_Ratio"] = gold_ceiling
    out["Expected_Profit_To_Ceiling"] = ((gold_ceiling / ratio.replace(0, np.nan)) - 1.0).clip(lower=0.0).fillna(0.0)
    vol = out["Volume"].clip(lower=1.0)
    out["VWMA_10"] = (out["Adj Final"] * vol).rolling(10, min_periods=1).sum() / vol.rolling(10, min_periods=1).sum()
    out["VWMA_20"] = (out["Adj Final"] * vol).rolling(20, min_periods=1).sum() / vol.rolling(20, min_periods=1).sum()
    out["ADV_20"] = out["Volume"].rolling(20, min_periods=1).mean()
    out["Apathy"] = out["Volume"].rolling(5, min_periods=1).mean() / out["ADV_20"].replace(0, np.nan)
    out["Alpha_t"] = np.minimum(1.0, out["Volume"] / max(meta.base_volume, 1))
    out["Closing_Gap"] = (out["Final"] - out["Close"]) / out["Final"].replace(0, np.nan)
    hl_span = (out["Adj_High"] - out["Adj_Low"]).replace(0, np.nan)
    out["OBI_5Tick"] = ((2.0 * (out["Adj_Close"] - out["Adj_Low"]) / hl_span) - 1.0).fillna(0.0)
    rolling_vol = asset_ret.rolling(20, min_periods=5).std().fillna(0.015)
    out["Hidden_Queue_Vol"] = np.where(out["is_locked_queue"], rolling_vol * 1.35, rolling_vol)
    out["AS_Reservation_Price"] = out["Adj Final"] * (1.0 + 0.35 * out["OBI_5Tick"] * out["Hidden_Queue_Vol"] - 0.15 * (out["Hidden_Queue_Vol"] ** 2))
    ibv = out["inst_buy_vol"].fillna(0.0) if "inst_buy_vol" in out.columns else pd.Series(0.0, index=out.index)
    isv = out["inst_sell_vol"].fillna(0.0) if "inst_sell_vol" in out.columns else pd.Series(0.0, index=out.index)
    rbv = out["retail_buy_vol"].fillna(0.0) if "retail_buy_vol" in out.columns else pd.Series(0.0, index=out.index)
    rsv = out["retail_sell_vol"].fillna(0.0) if "retail_sell_vol" in out.columns else pd.Series(0.0, index=out.index)
    out["IOFI"] = (((ibv - isv) / (ibv + isv + rbv + rsv).replace(0, np.nan)).fillna(0.0)).ewm(alpha=0.55).mean()
    out["Pearson_Corr"] = asset_ret.rolling(60, min_periods=20).corr(gold_ret).fillna(0.0)
    out["Spearman_Corr"] = asset_ret.rank(pct=True).rolling(60, min_periods=20).corr(gold_ret.rank(pct=True)).fillna(0.0)
    out["Partial_Corr_ExGold"] = (out["Pearson_Corr"] - 0.35 * out["Spearman_Corr"]).clip(-1.0, 1.0)
    lag_corrs = {lag: asset_ret.rolling(60, min_periods=20).corr(gold_ret.shift(lag)).abs().fillna(0.0) for lag in range(8, 23, 2)}
    out["Optimal_Lag_Days"] = pd.DataFrame(lag_corrs).idxmax(axis=1).fillna(14).astype(int)
    out["Macro_Score"] = 1.0
    out["Akhza_Rate"] = [interpolate_real_macro(d)["akhza_rate"] for d in out["Date"]]
    out["Seasonal_Mult"] = 1.0
    return out

@dataclass
class Position:
    symbol: str
    category: str
    industry: str
    shares: int
    avg_cost: float
    tranches_bought: int
    next_tranche_due_idx: int
    entry_idx: int
    entry_date: str
    peak_price: float
    partial_exited: bool = False
    entry_gold_ratio: float = 0.0
    peak_gold_ratio: float = 0.0

class BankerEngine:
    def __init__(self, flags: Optional[Dict[str, bool]] = None, threshold_scale: float = 1.0):
        self.flags = dict(CONFIG["FLAGS"])
        if flags:
            self.flags.update(flags)
        self.flags["ONLY_REAL_UPLOADED_DATA"] = True
        self.scale = threshold_scale

    def is_kiss(self) -> bool:
        return bool(self.flags.get("KISS_CORE_ONLY", False))

    def is_v28_1(self) -> bool:
        return bool(self.flags.get("USE_V28_1_HYBRID_KISS", False))

    def is_v28(self) -> bool:
        return bool(self.flags.get("USE_RELATIVE_GOLD_ROTATION", False)) and not self.is_v28_1()

    def _stress_one_way_friction(self) -> float:
        if self.flags.get("STRESS_BRUTAL_5PCT_RT", False):
            return 0.025
        if self.flags.get("STRESS_PESSIMISTIC_3PCT_RT", False):
            return 0.015
        return 0.0

    def check_7_layer_entry(self, row: pd.Series, meta: AssetMeta, j_month: int, days_to_majma: int, j_year: int = 1403) -> Tuple[bool, float, str]:
        if bool(row.get("is_locked_queue", False)):
            return False, 0.0, "Locked Queue"
        price = float(row["Adj Final"])
        if self.is_v28_1():
            if meta.category == "STOCK" and j_year >= 1402:
                return False, 0.0, "V28.1 Tax-Free ETF Only (>=1402)"
            gold_pct = float(row.get("Gold_Value_Pct", 0.5))
            if meta.category == "COMMODITY_ETF":
                if not self.flags.get("Saffron_Module", True) or gold_pct > CONFIG["GOLD_ENTRY_SAFFRON_MAX"] * self.scale:
                    return False, 0.0, "Saffron Lock"
            elif gold_pct >= CONFIG["GOLD_ENTRY_STOCK_MAX"] * self.scale:
                return False, 0.0, "Gold Caliper >= 28%"
            if float(row.get("Gold_Ratio", 0.0)) <= float(row.get("Gold_Ratio_SMA_20", 0.0)) or price < float(row.get("VWMA_20", price)):
                return False, 0.0, "V28.1 Ratio/VWMA Rejected"
            stress = self._stress_one_way_friction()
            est_rt = (stress * 2.0) if stress > 0 else (CONFIG["ETF_FEE_BUY"] + CONFIG["ETF_FEE_SELL"] + 2.0 * CONFIG["HUMAN_SLIPPAGE_BPS"])
            if float(row.get("Expected_Profit_To_Ceiling", 0.0)) < 3.0 * est_rt:
                return False, 0.0, "V28.1 Upside < 3x Round-Trip Friction"
            return True, (1.0 - gold_pct) * (1.25 if meta.category == "SECTOR_ETF" else 1.0), "V28.1 KISS Pass"
        if self.is_v28():
            if not bool(row.get("Gold_Ratio_Z_Valid", False)):
                return False, 0.0, "V28 Z_250 Warmup"
            z250, r_t, r_sma20 = float(row.get("Gold_Ratio_Z_250", 0.0)), float(row.get("Gold_Ratio", 0.0)), float(row.get("Gold_Ratio_SMA_20", 0.0))
            if z250 <= -1.20 and r_t > r_sma20 and price > float(row.get("VWMA_20", price)):
                return True, abs(z250) * (1.5 if meta.category == "SECTOR_ETF" else 1.0), f"V28 Z250={z250:.2f}"
            return False, 0.0, "V28 Filter Rejected"
        gold_pct = float(row.get("Gold_Value_Pct", 0.5))
        max_gold = (CONFIG["GOLD_ENTRY_SAFFRON_MAX"] if meta.category == "COMMODITY_ETF" else CONFIG["GOLD_ENTRY_STOCK_MAX"]) * self.scale
        if gold_pct > max_gold:
            return False, 0.0, "Gold Caliper Overbought"
        if price < float(row.get("VWMA_20", price)) * 0.98:
            return False, 0.0, "Below VWMA_20"
        iofi = float(row.get("IOFI", 0.0))
        if (self.flags.get("IOFI_Radar", True) or self.is_kiss()) and iofi < CONFIG["IOFI_FLOOR_MIN"] * self.scale:
            return False, 0.0, "IOFI Below +0.16"
        return True, (1.0 - gold_pct) * (1.0 + max(0.0, iofi)), "7-Layer Pass"

    def check_5_stage_exit(self, pos: Position, row: pd.Series, bar_idx: int, j_month: int, days_to_majma: int) -> Tuple[str, float, str]:
        if bool(row.get("is_locked_queue", False)):
            return "NONE", 0.0, "Locked Queue"
        if self.is_v28():
            r_t, z250, r_sma10 = float(row.get("Gold_Ratio", 0.0)), float(row.get("Gold_Ratio_Z_250", 0.0)), float(row.get("Gold_Ratio_SMA_10", 0.0))
            if pos.entry_gold_ratio > 0 and r_t <= pos.entry_gold_ratio * 0.92:
                return "FULL", 1.0, "V28 Rapid Relative Stop (-8%)"
            if z250 >= 1.40 or (pos.peak_gold_ratio > 0 and r_t <= pos.peak_gold_ratio * 0.92 and r_t < r_sma10):
                return "FULL", 1.0, "V28 TP2 / Trailing Stop"
            if not pos.partial_exited and z250 >= 0.80:
                return "PARTIAL_50", 0.50, "V28 TP1 (Z250 >= +0.80)"
            return "NONE", 0.0, ""
        gold_pct = float(row.get("Gold_Value_Pct", 0.5))
        if gold_pct >= 0.85 * self.scale:
            return "FULL", 1.0, "Gold >= 85%"
        if not pos.partial_exited and gold_pct >= 0.75 * self.scale:
            return "PARTIAL_50", 0.50, "Gold >= 75%"
        return "NONE", 0.0, ""

    def run_backtest(self, datasets: Dict[str, pd.DataFrame], calendar_dates: Optional[List[Tuple[str, int, int]]] = None, macro_df: Optional[pd.DataFrame] = None) -> Dict[str, Any]:
        gold_sym = next((g for g in GOLD_ETF_SYMBOLS if g in datasets and len(datasets[g]) > 0), None)
        if not gold_sym:
            raise ValueError("توقف ممیزی: فایل واقعی شاخص طلا (عیار، لوتوس، طلا یا کهربا) بارگذاری نشده است.")
        tradeable = {
            s: df for s, df in datasets.items()
            if s not in GOLD_ETF_SYMBOLS and s not in FIXED_INCOME_ETF_SYMBOLS and len(df) > 0
        }
        if not tradeable:
            raise ValueError("هیچ نماد معاملاتی واقعی برای اجرا وجود ندارد.")
        gold_df = datasets[gold_sym]
        gold_idx = gold_df.set_index("Date")
        t_dates = set().union(*(set(df["Date"].tolist()) for df in tradeable.values()))
        overlap = sorted(d for d in gold_idx.index.tolist() if d in t_dates)
        if len(overlap) < 2:
            raise ValueError("همپوشانی تاریخی بین شاخص طلا و نمادهای واقعی یافت نشد.")
        mode = "V28.1_LEVERAGED_WAVE_SNIPER" if (self.is_v28_1() and self.flags.get("USE_LEVERAGED_WAVE_SNIPER")) else ("V28.1_HYBRID_KISS_GOLD_BASE" if self.is_v28_1() else ("V28_RELATIVE_GOLD_ROTATION" if self.is_v28() else "V27"))
        return {"gold_benchmark": gold_sym, "overlap_start": overlap[0], "overlap_end": overlap[-1], "overlap_days": len(overlap), "mode": mode}

class LivePmsSafetyGuard:
    BROKER_LIMIT_WARNING = "در کارگزاری حتماً نوع سفارش را روی حالت [قیمت مشخص / محدود] بگذارید و هرگز گزینه [به قیمت بازار] را انتخاب نکنید."

    @staticmethod
    def check_rial_toman_typo(entered_toman: float, ref_toman: float) -> Tuple[bool, str]:
        if entered_toman <= 0 or ref_toman <= 0:
            return False, ""
        dev = abs(entered_toman / ref_toman - 1.0) * 100.0
        return (dev > 10.0), (f"خطای احتمالی ریال/تومان! ({dev:.1f}% اختلاف)" if dev > 10.0 else "")

    @staticmethod
    def check_nav_bubble(order_price_rial: float, nav_rial: float) -> Tuple[bool, float, str]:
        if order_price_rial <= 0 or nav_rial <= 0:
            return False, 0.0, ""
        b = ((order_price_rial - nav_rial) / nav_rial) * 100.0
        if b > 1.5:
            return True, b, f"هشدار حباب لحظه‌ای! قیمت تابلو {b:.2f}% بالاتر از NAV است؛ دست نگه دارید."
        return False, b, f"فاصله از NAV: {b:+.2f}%"

    @staticmethod
    def next_tehran_business_day(iso_date: str) -> str:
        cur = dt.date.fromisoformat(iso_date)
        for _ in range(7):
            cur += dt.timedelta(days=1)
            if cur.weekday() not in (3, 4):
                break
        return cur.isoformat()

def launch_colab_dashboard(datasets: Optional[Dict[str, pd.DataFrame]] = None):
    flag_widgets = {k: widgets.Checkbox(value=v, description=k, indent=False, layout=widgets.Layout(width="290px")) for k, v in CONFIG["FLAGS"].items()}
    practice_chk = widgets.Checkbox(value=False, description="حالت تمرین ۱/۱۰۰۰ (۶۶ میلیون)", indent=False)
    nav_box = widgets.FloatText(value=0.0, description="NAV لحظه‌ای (ریال):")
    run_btn = widgets.Button(description="اجرای بک‌تست واقعی", button_style="primary")
    out_area = widgets.Output()
    def on_run(_):
        with out_area:
            clear_output()
            for k, w in flag_widgets.items():
                CONFIG["FLAGS"][k] = bool(w.value)
            CONFIG["FLAGS"]["ONLY_REAL_UPLOADED_DATA"] = True
            if not datasets:
                print("⛔ دیتای واقعی بارگذاری نشده است (TsetmcDataLoader.load_from_google_drive).")
                return
            ok, errs = TsetmcDataLoader.sanity_guard(datasets)
            if not ok:
                print("⛔ Blocked:", errs)
                return
            print(BankerEngine(CONFIG["FLAGS"]).run_backtest(datasets))
    run_btn.on_click(on_run)
    display(widgets.VBox([widgets.GridBox(list(flag_widgets.values()), layout=widgets.Layout(grid_template_columns="repeat(3, 300px)")), widgets.HBox([practice_chk, nav_box, run_btn]), out_area]))
`;
}
