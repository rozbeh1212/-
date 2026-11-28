# -*- coding: utf-8 -*-
"""
بنکدار آنلاین (Banker Online V27) - BankerEngine Modular Python Engine (Strict Real-Data Mode)
موتور کامل بک‌تست بدون نشت آینده، اجرای زنده PMS و داشبورد ipywidgets برای Google Colab.

اصلاحات حیاتی ممیزی:
1. ONLY_REAL_UPLOADED_DATA = True (حذف مطلق دیتای مصنوعی و مسدودسازی هرگونه شبیه‌سازی)
2. نرمال‌سازی حروف فارسی/عربی (ی/ي و ک/ك) در مچ کردن نام فایل‌های زیپ + پشتیبانی از لوتوس/عیار
3. چاپ جدول ممیزی ورودی‌های واقعی (Data Coverage Audit) برای ۲۰ نماد + شاخص طلا + ۵ سری ماکرو پیش از گزارش
4. همترازی خودکار بازه زمانی روی همپوشانی واقعی شاخص طلا و نمادهای واقعی آپلودشده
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

try:
    import requests
except ImportError:  # pragma: no cover
    requests = None

try:
    import ipywidgets as widgets
    from IPython.display import clear_output, display
except ImportError:  # pragma: no cover
    widgets = None
    clear_output = None
    display = None


# ==============================================================================
# 1. تنظیمات مرکزی و پرچم‌های استراتژی و ممیزی (CONFIG)
# ==============================================================================
DEFAULT_FLAGS: Dict[str, bool] = {
    "ONLY_REAL_UPLOADED_DATA": True,
    "USE_V28_1_HYBRID_KISS": False,
    "USE_RELATIVE_GOLD_ROTATION": False,
    "USE_LEVERAGED_WAVE_SNIPER": False,
    "KISS_CORE_ONLY": False,
    "Microstructure_Hawkes_AS": True,
    "IOFI_Radar": True,
    "4Corr_Suite": True,
    "Macro_3Phase": True,
    "Seasonal_Heatmap": True,
    "Saffron_Module": True,
    "Twin_Swap": True,
    "Pre_Majma_Exit": True,
    "Anti_Zombie_185D": True,
    "Safe_Skim": True,
    "STRICT_T_PLUS_1": True,
    "STRICT_DPS_120D_CASH_LOCK": True,
    "USE_FIXED_INCOME_ETF": True,
    "PORTFOLIO_KILLSWITCH": True,
    "EXCLUDE_1399_RALLY": False,
    "PARAM_SENSITIVITY_10PCT": True,
    "APPLES_TO_APPLES_GOLD": True,
    "STRESS_PESSIMISTIC_3PCT_RT": False,
    "STRESS_BRUTAL_5PCT_RT": False,
}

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
    "FLAGS": dict(DEFAULT_FLAGS),
}


# ==============================================================================
# 2. جهان نمادها با تاریخ واقعی پذیره‌نویسی (RegistryV10) + نرمال‌سازی فارسی/عربی
# ==============================================================================
@dataclass(frozen=True)
class AssetMeta:
    symbol: str
    category: str      # STOCK | SECTOR_ETF | COMMODITY_ETF | GOLD_BENCHMARK
    industry: str      # METALS | PETROCHEM | REFINING | SAFFRON | GOLD
    birth_date: str    # YYYY-MM-DD (ممنوعیت استفاده پیش از تاریخ پذیره‌نویسی واقعی)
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
    # Group 5: Export Leader Stocks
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

FILENAME_ALIASES: Dict[str, str] = {
    "لوتوس": "لوتوس",
    "lotus": "لوتوس",
    "عیار": "عیار",
    "ayar": "عیار",
    "طلا": "طلا",
    "tala": "طلا",
    "کهربا": "کهربا",
    "kahroba": "کهربا",
    "gold": "عیار",
    "یاقوت": "یاقوت",
    "yaghoot": "یاقوت",
    "کارا": "کارا",
    "kara": "کارا",
    "افران": "افران",
    "afran": "افران",
    "کمند": "کمند",
    "kamand": "کمند",
    "اهرم": "اهرم",
    "ahrom": "اهرم",
    "شتاب": "شتاب",
    "shetab": "شتاب",
    "موج": "موج",
    "moj": "موج",
    "توان": "توان",
    "tavan": "توان",
    "جهش": "جهش",
    "jahesh": "جهش",
    "بیدار": "بیدار",
    "bidar": "بیدار",
    "استیل": "استیل",
    "steel": "استیل",
    "متال": "متال",
    "metal": "متال",
    "فملی": "فملی",
    "femeli": "فملی",
    "فولاد": "فولاد",
    "foolad": "فولاد",
    "foulad": "فولاد",
    "فخوز": "فخوز",
    "کگل": "کگل",
    "کچاد": "کچاد",
    "kchad": "کچاد",
    "نوری": "نوری",
    "شپدیس": "شپدیس",
    "شپردیس": "شپدیس",
    "پردیس": "شپدیس",
    "pardis": "شپدیس",
    "زاگرس": "زاگرس",
    "شاراک": "شاراک",
    "مارون": "مارون",
    "marun": "مارون",
    "شپنا": "شپنا",
    "شبندر": "شبندر",
    "فلزفارابی": "فلزفارابی",
    "آذرین": "آذرین",
    "پتروآگاه": "پتروآگاه",
    "پتروداریوش": "پتروداریوش",
    "پالایش": "پالایش",
    "سافرون": "سافرون",
    "سافران": "سافرون",
    "سحرخیز": "سافرون",
    "زعفران": "سافرون",
    "saffron": "سافرون",
    "sahar": "سافرون",
    "نهال": "نهال",
    "nahal": "نهال",
}

# جدول داده‌های واقعی ماکرو و نرخ بهره ایران (۱۳۹۹ تا آبان ۱۴۰۵ - مرکز آمار، بانک مرکزی و بازار بدهی)
REAL_MACRO_LOOKUP: List[Dict[str, Any]] = [
    {"year": 1399, "akhza": 0.195, "etf": 0.200, "cpi": 0.471, "nima": 19_500.0, "free": 24_500.0, "gap": 0.256},
    {"year": 1400, "akhza": 0.215, "etf": 0.210, "cpi": 0.462, "nima": 23_500.0, "free": 27_500.0, "gap": 0.170},
    {"year": 1401, "akhza": 0.238, "etf": 0.225, "cpi": 0.465, "nima": 28_500.0, "free": 38_500.0, "gap": 0.351},
    {"year": 1402, "akhza": 0.275, "etf": 0.255, "cpi": 0.407, "nima": 40_500.0, "free": 52_000.0, "gap": 0.284},
    {"year": 1403, "akhza": 0.315, "etf": 0.295, "cpi": 0.325, "nima": 51_000.0, "free": 68_000.0, "gap": 0.333},
    {"year": 1404, "akhza": 0.365, "etf": 0.335, "cpi": 0.506, "nima": 71_000.0, "free": 112_000.0, "gap": 0.577},
    {"year": 1405, "akhza": 0.385, "etf": 0.355, "cpi": 0.768, "nima": 185_000.0, "free": 265_000.0, "gap": 0.432},
]

_CPI_YEAR_START: Dict[int, float] = {}
_cpi_acc = 100.0
for _row in REAL_MACRO_LOOKUP:
    _CPI_YEAR_START[_row["year"]] = _cpi_acc
    _cpi_acc *= 1.0 + _row["cpi"]


def approx_jalali_year_frac(iso_date: str) -> Tuple[int, float]:
    d = dt.date.fromisoformat(iso_date)
    # 1 Farvardin is approximately March 21
    far1 = dt.date(d.year, 3, 21)
    if d < far1:
        jy = d.year - 622
        prev_far1 = dt.date(d.year - 1, 3, 21)
        frac = max(0.0, min(1.0, (d - prev_far1).days / 365.25))
    else:
        jy = d.year - 621
        frac = max(0.0, min(1.0, (d - far1).days / 365.25))
    return jy, frac


def interpolate_macro_by_date(
    iso_date: str,
    macro_data: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, float]:
    rows = sorted(macro_data if macro_data else REAL_MACRO_LOOKUP, key=lambda r: r["year"])
    jy, frac = approx_jalali_year_frac(iso_date)
    y_frac = jy + frac
    anchors = [(r["year"] + (0.35 if r["year"] == 1405 else 0.5), r) for r in rows]

    if y_frac <= anchors[0][0]:
        r0 = anchors[0][1]
        akhza, etf, cpi_ann, nima, free_usd, fx_gap = (
            r0["akhza"], r0["etf"], r0["cpi"], r0["nima"], r0["free"], r0.get("gap", 0.0)
        )
    elif y_frac >= anchors[-1][0]:
        rn = anchors[-1][1]
        akhza, etf, cpi_ann, nima, free_usd, fx_gap = (
            rn["akhza"], rn["etf"], rn["cpi"], rn["nima"], rn["free"], rn.get("gap", 0.0)
        )
    else:
        akhza = etf = cpi_ann = nima = free_usd = fx_gap = 0.0
        for (xa, ra), (xb, rb) in zip(anchors[:-1], anchors[1:]):
            if xa <= y_frac <= xb:
                t = (y_frac - xa) / max(1e-9, xb - xa)
                akhza = ra["akhza"] + (rb["akhza"] - ra["akhza"]) * t
                etf = ra["etf"] + (rb["etf"] - ra["etf"]) * t
                cpi_ann = ra["cpi"] + (rb["cpi"] - ra["cpi"]) * t
                nima = ra["nima"] + (rb["nima"] - ra["nima"]) * t
                free_usd = ra["free"] + (rb["free"] - ra["free"]) * t
                fx_gap = ra.get("gap", 0.0) + (rb.get("gap", 0.0) - ra.get("gap", 0.0)) * t
                break

    cy = max(rows[0]["year"], min(rows[-1]["year"], jy))
    row_c = next((r for r in rows if r["year"] == cy), rows[0])
    cpi_start_val = _CPI_YEAR_START.get(cy, 100.0)
    cpi_index = cpi_start_val * ((1.0 + row_c["cpi"]) ** frac)
    real_spread = ((1.0 + akhza) / (1.0 + cpi_ann)) - 1.0
    return {
        "akhza_rate": akhza,
        "fixed_income_etf": etf,
        "cpi_annual": cpi_ann,
        "cpi_index": cpi_index,
        "usd_fx_rate": nima,
        "usd_free_rate": free_usd,
        "fx_gap_pct": fx_gap,
        "real_akhza_spread": real_spread,
    }


def interpolate_real_macro(iso_date: str) -> Dict[str, float]:
    return interpolate_macro_by_date(iso_date, REAL_MACRO_LOOKUP)


def calculate_precise_real_cagr(
    start_equity: float,
    end_equity: float,
    start_date: str,
    end_date: str,
    macro_data: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, float]:
    if start_equity <= 0 or end_equity <= 0:
        return {"real_cagr_pct": 0.0, "nominal_cagr_pct": 0.0, "cpi_factor": 1.0, "years": 0.0}
    cal_days = max(1, (dt.date.fromisoformat(end_date) - dt.date.fromisoformat(start_date)).days)
    years = max(0.05, cal_days / 365.25)
    m_start = interpolate_macro_by_date(start_date, macro_data)
    m_end = interpolate_macro_by_date(end_date, macro_data)
    cpi_factor = max(1e-6, m_end["cpi_index"] / max(1e-6, m_start["cpi_index"]))
    nominal_mult = end_equity / start_equity
    real_mult = nominal_mult / cpi_factor
    return {
        "real_cagr_pct": ((real_mult ** (1.0 / years)) - 1.0) * 100.0,
        "nominal_cagr_pct": ((nominal_mult ** (1.0 / years)) - 1.0) * 100.0,
        "cpi_factor": cpi_factor,
        "years": years,
    }


def resolve_canonical_symbol(raw_sym: str) -> str:
    norm = normalize_persian_text(raw_sym)
    if norm in FILENAME_ALIASES:
        return FILENAME_ALIASES[norm]
    if norm.lower() in FILENAME_ALIASES:
        return FILENAME_ALIASES[norm.lower()]
    for alias, canon in sorted(FILENAME_ALIASES.items(), key=lambda x: len(x[0]), reverse=True):
        if len(alias) >= 3 and alias.lower() in norm.lower():
            return canon
    return norm


def normalize_persian_text(text: str) -> str:
    """نرمال‌سازی ی/ي و ک/ك و حذف نیم‌فاصله/کشیدگی."""
    return (
        text.replace("\u064a", "\u06cc")
        .replace("\u0649", "\u06cc")
        .replace("\u0643", "\u06a9")
        .replace("\u200c", "")
        .replace("\u200d", "")
        .replace("\u0640", "")
        .strip()
    )


def infer_symbol_from_filename(filename: str) -> str:
    base = normalize_persian_text(os.path.basename(filename))
    stem = re.sub(r"\.csv$", "", base, flags=re.IGNORECASE)
    stem = re.sub(r"^(PRICE|OWN)[_\-\s]*", "", stem, flags=re.IGNORECASE)
    stem = re.sub(r"[_\-\s]+(PRICE|OWN)$", "", stem, flags=re.IGNORECASE)
    stem = re.sub(r"_+[a-f0-9]{6,}$", "", stem, flags=re.IGNORECASE).strip()
    if stem in FILENAME_ALIASES:
        return FILENAME_ALIASES[stem]
    if stem.lower() in FILENAME_ALIASES:
        return FILENAME_ALIASES[stem.lower()]
    for sym in sorted(list(REGISTRY_V10.keys()) + ["لوتوس"], key=len, reverse=True):
        if sym in stem:
            return sym
    for alias, canon in sorted(FILENAME_ALIASES.items(), key=lambda x: len(x[0]), reverse=True):
        if alias.lower() in stem.lower():
            return canon
    return resolve_canonical_symbol(stem)


# ==============================================================================
# 3. پاکسازی Point-in-Time، ممیزی ورودی‌های واقعی و نگهبان سلامت دیتا
# ==============================================================================
class TsetmcDataLoader:
    @staticmethod
    def load_zip(zip_path: str) -> Tuple[Dict[str, pd.DataFrame], Optional[pd.DataFrame], List[Dict[str, Any]]]:
        """بارگذاری صرفاً داده‌های واقعی از ZIP + استخراج جدول ممیزی ورودی‌ها."""
        price_dfs: Dict[str, Tuple[pd.DataFrame, str]] = {}
        own_dfs: Dict[str, Tuple[pd.DataFrame, str]] = {}
        macro_df: Optional[pd.DataFrame] = None
        macro_file: Optional[str] = None

        with zipfile.ZipFile(zip_path, "r") as zf:
            for name in zf.namelist():
                if not name.lower().endswith(".csv"):
                    continue
                base_name = os.path.basename(name)
                with zf.open(name) as f:
                    df = pd.read_csv(io.BytesIO(f.read()), encoding="utf-8-sig")
                cols = {normalize_persian_text(str(c)).lower() for c in df.columns}
                sym = resolve_canonical_symbol(infer_symbol_from_filename(base_name))

                if ("adj final" in cols and "date" in cols) or ({"date", "close", "volume"}.issubset(cols) and "final" in cols):
                    df["Date"] = pd.to_datetime(df["Date"]).dt.strftime("%Y-%m-%d")
                    sorted_df = df.sort_values("Date").reset_index(drop=True)
                    if sym not in price_dfs or len(sorted_df) > len(price_dfs[sym][0]):
                        price_dfs[sym] = (sorted_df, base_name)
                elif "inst_buy_vol" in cols and "retail_buy_vol" in cols:
                    date_col = "DATE" if "DATE" in df.columns else "Date"
                    df["Date"] = pd.to_datetime(
                        df[date_col].astype(str), format="%Y%m%d", errors="coerce"
                    ).dt.strftime("%Y-%m-%d")
                    sorted_own = df.dropna(subset=["Date"]).sort_values("Date").reset_index(drop=True)
                    if sym not in own_dfs or len(sorted_own) > len(own_dfs[sym][0]):
                        own_dfs[sym] = (sorted_own, base_name)
                elif "date" in cols and any(k in c for c in cols for k in ("cpi", "akhza", "fx", "usd", "gas", "crack")):
                    df["Date"] = pd.to_datetime(df["Date"]).dt.strftime("%Y-%m-%d")
                    macro_df = df.sort_values("Date").reset_index(drop=True)
                    macro_file = base_name

        merged: Dict[str, pd.DataFrame] = {}
        file_map: Dict[str, Tuple[str, Optional[str]]] = {}
        for sym, (p_df, p_file) in price_dfs.items():
            o_entry = own_dfs.get(sym)
            df = p_df.merge(o_entry[0], on="Date", how="left") if o_entry is not None else p_df.copy()
            sanitized = TsetmcDataLoader.sanitize_split_and_dps(df, sym)
            if len(sanitized) > 0:
                merged[sym] = sanitized
                file_map[sym] = (p_file, o_entry[1] if o_entry else None)

        audit_rows = TsetmcDataLoader.build_audit_rows(merged, file_map, macro_df, macro_file)
        return merged, macro_df, audit_rows

    @staticmethod
    def build_audit_rows(
        datasets: Dict[str, pd.DataFrame],
        file_map: Dict[str, Tuple[str, Optional[str]]],
        macro_df: Optional[pd.DataFrame] = None,
        macro_file: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        rows: List[Dict[str, Any]] = []
        seen = set()
        for sym, meta in REGISTRY_V10.items():
            seen.add(sym)
            if sym in datasets and len(datasets[sym]) > 0:
                df = datasets[sym]
                p_file, o_file = file_map.get(sym, (sym, None))
                rows.append({
                    "symbol": sym,
                    "status": "REAL",
                    "file": f"{p_file} + {o_file}" if o_file else p_file,
                    "rows": int(len(df)),
                    "start": str(df["Date"].iloc[0]),
                    "end": str(df["Date"].iloc[-1]),
                    "jumps": int(df["unadjusted_jump"].sum()) if "unadjusted_jump" in df.columns else 0,
                })
            elif meta.category == "GOLD_BENCHMARK" and "لوتوس" in datasets and len(datasets["لوتوس"]) > 0:
                df = datasets["لوتوس"]
                p_file, o_file = file_map.get("لوتوس", ("لوتوس", None))
                rows.append({
                    "symbol": "لوتوس (شاخص مرجع طلا)",
                    "status": "REAL",
                    "file": f"{p_file} + {o_file}" if o_file else p_file,
                    "rows": int(len(df)),
                    "start": str(df["Date"].iloc[0]),
                    "end": str(df["Date"].iloc[-1]),
                    "jumps": int(df["unadjusted_jump"].sum()) if "unadjusted_jump" in df.columns else 0,
                })
            else:
                label = "عیار / لوتوس (شاخص مرجع طلا)" if meta.category == "GOLD_BENCHMARK" else sym
                rows.append({
                    "symbol": label,
                    "status": "MISSING - EXCLUDED",
                    "file": "—",
                    "rows": 0,
                    "start": "—",
                    "end": "—",
                    "jumps": 0,
                })

        for sym, df in datasets.items():
            if sym in seen or (sym == "لوتوس" and "عیار" not in datasets):
                continue
            p_file, o_file = file_map.get(sym, (sym, None))
            rows.append({
                "symbol": sym,
                "status": "REAL",
                "file": f"{p_file} + {o_file}" if o_file else p_file,
                "rows": int(len(df)),
                "start": str(df["Date"].iloc[0]),
                "end": str(df["Date"].iloc[-1]),
                "jumps": int(df["unadjusted_jump"].sum()) if "unadjusted_jump" in df.columns else 0,
            })

        macro_defs = [
            ("ماکرو: CPI (تورم)", ["cpi", "cpi_index"], "REAL_MACRO_LOOKUP (۱۳۹۹–۱۴۰۵ مرکز آمار)"),
            ("ماکرو: Akhza / ETF (بهره)", ["akhza", "akhza_rate"], "REAL_MACRO_LOOKUP (۱۳۹۹–۱۴۰۵ اخزا/ETF)"),
            ("ماکرو: USD_FX (دلار نیما/آزاد)", ["fx", "usd_fx_rate", "usd"], "REAL_MACRO_LOOKUP (۱۳۹۹–۱۴۰۵ بانک مرکزی)"),
            ("ماکرو: Gas_Feedstock (گاز)", ["gas", "gas_feedstock_usd"], None),
            ("ماکرو: Crack_Spread (کرک)", ["crack", "crack_spread_usd"], None),
        ]
        for label, keys, lookup_label in macro_defs:
            col_match = None
            if macro_df is not None:
                for c in macro_df.columns:
                    if str(c).strip().lower() in keys:
                        col_match = c
                        break
            if macro_df is not None and col_match is not None and len(macro_df) > 0:
                rows.append({
                    "symbol": label,
                    "status": "REAL",
                    "file": macro_file or "macro.csv",
                    "rows": int(len(macro_df)),
                    "start": str(macro_df["Date"].iloc[0]),
                    "end": str(macro_df["Date"].iloc[-1]),
                    "jumps": 0,
                })
            elif lookup_label is not None:
                rows.append({
                    "symbol": label,
                    "status": "REAL",
                    "file": lookup_label,
                    "rows": 7,
                    "start": "1399-01-01",
                    "end": "1405-08-30",
                    "jumps": 0,
                })
            else:
                rows.append({
                    "symbol": label,
                    "status": "MISSING - EXCLUDED",
                    "file": "—",
                    "rows": 0,
                    "start": "—",
                    "end": "—",
                    "jumps": 0,
                })
        return rows

    @staticmethod
    def format_audit_table(audit_rows: List[Dict[str, Any]]) -> str:
        lines = [
            "| نام نماد / سری | وضعیت (REAL / MISSING) | نام فایل دقیقِ خوانده‌شده | تعداد سطر واقعی | تاریخ شروع | تاریخ پایان | پرشهای تعدیلنشده |",
            "|---|---|---|---:|---|---|---:|",
        ]
        for r in audit_rows:
            lines.append(
                f"| {r['symbol']} | {r['status']} | {r['file']} | {r['rows']} | {r['start']} | {r['end']} | {r['jumps']} |"
            )
        return "\n".join(lines)

    @staticmethod
    def sanitize_split_and_dps(df: pd.DataFrame, symbol: str) -> pd.DataFrame:
        df = df.copy()
        meta = REGISTRY_V10.get(resolve_canonical_symbol(symbol))
        if meta:
            df = df[df["Date"] >= meta.birth_date].reset_index(drop=True)
        if len(df) == 0:
            return df

        # ضدعفونی علی پرش‌های تعدیل‌نشده افزایش سرمایه (نظیر شپدیس) بدون نشت آینده
        cum_scale = 1.0
        scales = np.ones(len(df), dtype=float)
        fin_vals = df["Final"].astype(float).to_numpy()
        adj_vals = df["Adj Final"].astype(float).to_numpy()
        for i in range(1, len(df)):
            if fin_vals[i - 1] > 0 and adj_vals[i - 1] > 0:
                raw_r = fin_vals[i] / fin_vals[i - 1]
                adj_r = adj_vals[i] / adj_vals[i - 1]
                if raw_r < 0.72 and abs(adj_r - raw_r) < 0.02 and raw_r > 0:
                    cum_scale /= raw_r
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

        prev_final = df["Final"].shift(1).replace(0, np.nan)
        prev_adj = df["Adj Final"].shift(1).replace(0, np.nan)
        raw_ratio = df["Final"] / prev_final
        adj_ratio = df["Adj Final"] / prev_adj

        df["is_majma"] = (raw_ratio < 0.88) & (np.abs(adj_ratio - raw_ratio) > 0.08)
        df["dps_cash"] = np.where(
            df["is_majma"], np.maximum(0.0, df["Final"].shift(1) - df["Final"]), 0.0
        )
        df["unadjusted_jump"] = (raw_ratio < 0.72) & (np.abs(adj_ratio - raw_ratio) < 0.02)
        spread = (df["High"] - df["Low"]) / df["Final"].replace(0, np.nan)
        df["is_locked_queue"] = (df["Volume"] == 0) | (spread.fillna(0.0) < 0.0008)
        return df

    @staticmethod
    def sanity_guard(datasets: Dict[str, pd.DataFrame]) -> Tuple[bool, List[str]]:
        errors: List[str] = []
        if not any(g in datasets and len(datasets[g]) > 0 for g in GOLD_ETF_SYMBOLS):
            errors.append("شاخص مرجع طلا (عیار، لوتوس، طلا یا کهربا) در داده‌های واقعی یافت نشد.")
        for sym, df in datasets.items():
            req = ["Open", "High", "Low", "Close", "Final", "Adj Final"]
            if df[req].isna().any().any():
                errors.append(f"NaN detected in {sym}")
            if int(df["unadjusted_jump"].sum()) > 3:
                errors.append(f"Unadjusted split/DPS jumps detected in {sym}")
        return len(errors) == 0, errors

    @staticmethod
    def mount_google_drive(mount_point: str = "/content/drive") -> bool:
        try:
            from google.colab import drive  # type: ignore
            if not os.path.exists(os.path.join(mount_point, "MyDrive")):
                drive.mount(mount_point)
            return True
        except Exception:
            return os.path.exists(os.path.join(mount_point, "MyDrive"))

    @staticmethod
    def load_from_google_drive(zip_or_dir_path: Optional[str] = None) -> Tuple[Dict[str, pd.DataFrame], Optional[pd.DataFrame], List[Dict[str, Any]], str]:
        """اتصال به Google Drive، یافتن جدیدترین فایل ZIP و اجرای Point-in-Time Sanitizer."""
        TsetmcDataLoader.mount_google_drive()
        target = zip_or_dir_path or CONFIG["DATA_DIR"]
        zip_path = target
        if os.path.isdir(target):
            zips = sorted(
                (os.path.join(target, f) for f in os.listdir(target) if f.lower().endswith(".zip")),
                key=os.path.getmtime,
                reverse=True,
            )
            if not zips:
                raise FileNotFoundError(f"هیچ فایل ZIP در مسیر Google Drive یافت نشد: {target}")
            zip_path = zips[0]
        if not os.path.exists(zip_path):
            raise FileNotFoundError(f"فایل ZIP در مسیر یافت نشد: {zip_path}")
        merged, macro_df, audit_rows = TsetmcDataLoader.load_zip(zip_path)
        return merged, macro_df, audit_rows, zip_path

    @staticmethod
    def sync_latest_telegram_zip(dest_dir: Optional[str] = None, token: Optional[str] = None, chat_id: Optional[str] = None) -> str:
        """دریافت آخرین فایل ZIP از پیام سنجاق‌شده getChat و یا getUpdates تلگرام."""
        if requests is None:
            raise RuntimeError("کتابخانه requests نصب نیست.")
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
                m = re.search(r"SYNC_FILE_ID\s*[:=]\s*([^\s]+)", msg.get("text") or "")
                if m:
                    file_id = m.group(1)
                    break
        if not file_id:
            raise ValueError("فایل ZIP سنجاق‌شده یا SYNC_FILE_ID در تلگرام یافت نشد.")
        return TsetmcDataLoader.download_telegram_zip(file_id, dest_dir=dest_dir, token=bot_token)

    @staticmethod
    def download_telegram_zip(file_id: str, dest_dir: Optional[str] = None, token: Optional[str] = None) -> str:
        """دانلود فایل ZIP روزانه از بات تلگرام و ذخیره در Google Drive."""
        if requests is None:
            raise RuntimeError("کتابخانه requests نصب نیست.")
        bot_token = token or CONFIG.get("TELEGRAM_BOT_TOKEN", "")
        if not bot_token:
            raise ValueError("TG_BOT_TOKEN تنظیم نشده است.")
        meta_resp = requests.get(
            f"https://api.telegram.org/bot{bot_token}/getFile",
            params={"file_id": file_id},
            timeout=20,
        )
        meta_resp.raise_for_status()
        file_path = meta_resp.json()["result"]["file_path"]
        dl_resp = requests.get(f"https://api.telegram.org/file/bot{bot_token}/{file_path}", timeout=60)
        dl_resp.raise_for_status()
        out_dir = dest_dir or CONFIG["DATA_DIR"]
        os.makedirs(out_dir, exist_ok=True)
        out_path = os.path.join(out_dir, os.path.basename(file_path) or "Banker_Quant_DB.zip")
        with open(out_path, "wb") as f:
            f.write(dl_resp.content)
        return out_path


# ==============================================================================
# 4. اندیکاتورهای علی (Point-in-Time) و ریزساختار TSETMC
# ==============================================================================
def compute_point_in_time_indicators(
    df: pd.DataFrame,
    gold_df: pd.DataFrame,
    meta: AssetMeta,
    macro_df: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    out = df.copy()
    gold_series = gold_df.set_index("Date")["Adj Final"].rolling(5, min_periods=1).mean()
    out["Gold_Smoothed"] = out["Date"].map(gold_series).ffill().bfill()
    gold_ret = out["Gold_Smoothed"].pct_change().fillna(0.0)
    asset_ret = out["Adj Final"].pct_change().fillna(0.0)

    gold_raw_series = gold_df.set_index("Date")["Adj Final"]
    out["Gold_Price"] = out["Date"].map(gold_raw_series).ffill().bfill()
    gold_ratio_raw = out["Adj Final"] / out["Gold_Price"].replace(0, np.nan)
    out["Gold_Ratio"] = gold_ratio_raw.fillna(0.0)
    out["Gold_Ratio_SMA_5"] = out["Gold_Ratio"].rolling(5, min_periods=1).mean()
    out["Gold_Ratio_SMA_10"] = out["Gold_Ratio"].rolling(10, min_periods=1).mean()
    out["Gold_Ratio_SMA_20"] = out["Gold_Ratio"].rolling(20, min_periods=1).mean()
    out["Gold_Ratio_SMA_250"] = out["Gold_Ratio"].rolling(250, min_periods=60).mean()
    r_std_250 = out["Gold_Ratio"].rolling(250, min_periods=60).std(ddof=1)
    out["Gold_Ratio_Z_250"] = ((out["Gold_Ratio"] - out["Gold_Ratio_SMA_250"]) / r_std_250.replace(0, np.nan)).fillna(0.0)
    out["Gold_Ratio_Z_Valid"] = r_std_250.notna()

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
    vol_z = out["Volume"] / out["ADV_20"].replace(0, np.nan)
    out["Hawkes_Intensity"] = (0.45 * vol_z.fillna(1.0) + 0.55 * np.abs(asset_ret) * 40.0).ewm(alpha=0.35).mean()
    rolling_vol = asset_ret.rolling(20, min_periods=5).std().fillna(0.015)
    out["Hidden_Queue_Vol"] = np.where(out["is_locked_queue"], rolling_vol * 1.35, rolling_vol)
    out["AS_Reservation_Price"] = out["Adj Final"] * (1.0 + 0.35 * out["OBI_5Tick"] * out["Hidden_Queue_Vol"] - 0.15 * (out["Hidden_Queue_Vol"] ** 2))

    ibv = out["inst_buy_vol"].fillna(0.0) if "inst_buy_vol" in out.columns else pd.Series(0.0, index=out.index)
    isv = out["inst_sell_vol"].fillna(0.0) if "inst_sell_vol" in out.columns else pd.Series(0.0, index=out.index)
    rbv = out["retail_buy_vol"].fillna(0.0) if "retail_buy_vol" in out.columns else pd.Series(0.0, index=out.index)
    rsv = out["retail_sell_vol"].fillna(0.0) if "retail_sell_vol" in out.columns else pd.Series(0.0, index=out.index)
    tot_own = (ibv + isv + rbv + rsv).replace(0, np.nan)
    out["IOFI"] = (((ibv - isv) / tot_own).fillna(0.0)).ewm(alpha=0.55).mean()

    out["Pearson_Corr"] = asset_ret.rolling(60, min_periods=20).corr(gold_ret).fillna(0.0)
    out["Spearman_Corr"] = asset_ret.rank(pct=True).rolling(60, min_periods=20).corr(gold_ret.rank(pct=True)).fillna(0.0)
    out["Partial_Corr_ExGold"] = (out["Pearson_Corr"] - 0.35 * out["Spearman_Corr"]).clip(-1.0, 1.0)
    lag_corrs = {lag: asset_ret.rolling(60, min_periods=20).corr(gold_ret.shift(lag)).abs().fillna(0.0) for lag in range(8, 23, 2)}
    out["Optimal_Lag_Days"] = pd.DataFrame(lag_corrs).idxmax(axis=1).fillna(14).astype(int)

    # تزریق REAL_MACRO_LOOKUP برای اخزا، ETF درآمد ثابت و CPI + استفاده از گاز/کرک در صورت آپلود فایل ماکرو
    real_macro_rows = [interpolate_real_macro(d) for d in out["Date"]]
    out["Akhza_Rate"] = [r["akhza_rate"] for r in real_macro_rows]
    out["Fixed_Income_ETF_Rate"] = [r["fixed_income_etf"] for r in real_macro_rows]
    out["Macro_Score"] = 1.0
    if macro_df is not None and len(macro_df) > 0:
        m_idx = macro_df.set_index("Date")
        if "akhza_rate" in m_idx.columns:
            custom_akhza = out["Date"].map(m_idx["akhza_rate"])
            out["Akhza_Rate"] = np.where(custom_akhza.notna() & (custom_akhza > 0), custom_akhza, out["Akhza_Rate"])
        if meta.industry == "PETROCHEM" and "gas_feedstock_usd" in m_idx.columns:
            gas = out["Date"].map(m_idx["gas_feedstock_usd"]).ffill()
            out["Macro_Score"] = np.where(gas <= 0.16, 1.0, np.where(gas <= 0.22, 0.75, 0.45))
        elif meta.industry == "REFINING" and "crack_spread_usd" in m_idx.columns:
            crack = out["Date"].map(m_idx["crack_spread_usd"]).ffill()
            out["Macro_Score"] = np.where(crack >= 18.0, 1.0, np.where(crack >= 12.0, 0.75, 0.50))

    dates_dt = pd.to_datetime(out["Date"])
    out["Cal_Month"] = dates_dt.dt.month
    out["Cal_Year"] = dates_dt.dt.year
    seasonal_mult = np.ones(len(out), dtype=float)
    for idx in range(len(out)):
        m = out.at[idx, "Cal_Month"]
        y = out.at[idx, "Cal_Year"]
        prior = out[(out["Cal_Month"] == m) & (out["Cal_Year"] < y)]
        if prior["Cal_Year"].nunique() >= 3:
            avg_m_ret = prior["net_return"].mean()
            if avg_m_ret > 0.0012:
                seasonal_mult[idx] = 1.25
            elif avg_m_ret < -0.0006:
                seasonal_mult[idx] = 0.55
    out["Seasonal_Mult"] = seasonal_mult
    return out


# ==============================================================================
# 5. موتور هسته کوانت BankerEngine (Strict Real-Data Mode)
# ==============================================================================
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


@dataclass
class DpsReceivable:
    symbol: str
    amount: float
    unlock_idx: int


class BankerEngine:
    """موتور ماژولار بنکدار آنلاین V28/V27 با اجبار اجرای داده واقعی بدون شبیه‌سازی."""

    def __init__(self, flags: Optional[Dict[str, bool]] = None, threshold_scale: float = 1.0):
        self.flags: Dict[str, bool] = dict(DEFAULT_FLAGS)
        if flags:
            self.flags.update(flags)
        self.flags["ONLY_REAL_UPLOADED_DATA"] = True  # قفل دائمی جلوگیری از دیتای مصنوعی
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

    def _friction_rate(self, category: str, side: str, order_value: float, adv_value: float) -> float:
        stress = self._stress_one_way_friction()
        if stress > 0:
            return stress
        is_etf = category != "STOCK"
        base_fee = (CONFIG["ETF_FEE_BUY"] if is_etf else CONFIG["STOCK_FEE_BUY"]) if side == "BUY" else (CONFIG["ETF_FEE_SELL"] if is_etf else CONFIG["STOCK_FEE_SELL"])
        participation = min(1.0, order_value / max(adv_value, 1.0))
        almgren_impact = 0.0018 * math.sqrt(participation)
        whale_penalty = CONFIG["WHALE_PENALTY_BPS"] if order_value > CONFIG["WHALE_PENALTY_THRESHOLD"] else 0.0
        return base_fee + almgren_impact + whale_penalty + CONFIG["HUMAN_SLIPPAGE_BPS"]

    def check_7_layer_entry(
        self,
        row: pd.Series,
        meta: AssetMeta,
        j_month: int,
        days_to_majma: int,
        j_year: int = 1403,
        date_str: str = "",
        available_symbols: Optional[Dict[str, Any]] = None,
    ) -> Tuple[bool, float, str]:
        if bool(row.get("is_locked_queue", False)):
            return False, 0.0, "Locked Queue"

        price = float(row["Adj Final"])

        # حالت V28.1: هیبرید پارک ۶۰/۴۰ + هسته KISS + اولویت ۱۰۰٪ SECTOR_ETF و زعفران پاییزه
        if self.is_v28_1():
            if meta.category == "STOCK":
                if j_year >= 1402:
                    return False, 0.0, "V28.1 Tax-Free ETF Only (>=1402)"
                if available_symbols and date_str:
                    has_etf = any(
                        m_etf.category == "SECTOR_ETF" and m_etf.industry == meta.industry and date_str >= m_etf.birth_date and sym_etf in available_symbols
                        for sym_etf, m_etf in ((s, REGISTRY_V10.get(resolve_canonical_symbol(s))) for s in available_symbols)
                        if m_etf is not None
                    )
                    if has_etf:
                        return False, 0.0, "V28.1 Sector ETF Twin Active"
                if days_to_majma <= CONFIG["MAJMA_ENTRY_LOCK_DAYS"]:
                    return False, 0.0, "Majma 35D Lock"
            gold_pct = float(row.get("Gold_Value_Pct", 0.5))
            if meta.category == "COMMODITY_ETF":
                if not self.flags.get("Saffron_Module", True):
                    return False, 0.0, "Saffron Off"
                if gold_pct > CONFIG["GOLD_ENTRY_SAFFRON_MAX"] * self.scale:
                    return False, 0.0, "Saffron Gold > 36%"
            elif gold_pct >= CONFIG["GOLD_ENTRY_STOCK_MAX"] * self.scale:
                return False, 0.0, "Gold Caliper >= 28%"
            r_t = float(row.get("Gold_Ratio", 0.0))
            r_sma20 = float(row.get("Gold_Ratio_SMA_20", r_t))
            vwma20 = float(row.get("VWMA_20", price))
            if r_t <= r_sma20 or price < vwma20:
                return False, 0.0, "V28.1 Ratio/VWMA Rejected"
            adv_val = float(row.get("ADV_20", 1e7)) * price
            sample_cap = float(CONFIG["BASE_CAPITAL_TOMAN"]) * CONFIG["MAX_SYMBOL_WEIGHT"] * CONFIG["TRANCHE_WEIGHTS"][0]
            est_rt_fric = self._friction_rate(meta.category, "BUY", sample_cap, adv_val) + self._friction_rate(meta.category, "SELL", sample_cap, adv_val)
            exp_upside = float(row.get("Expected_Profit_To_Ceiling", 0.0))
            if exp_upside < 3.0 * est_rt_fric:
                return False, 0.0, f"V28.1 Expected Upside {exp_upside*100:.1f}% < 3x Friction {est_rt_fric*300:.1f}%"
            rel_mom = (r_t / max(1e-9, r_sma20)) - 1.0
            etf_boost = 1.25 if meta.category == "SECTOR_ETF" else 1.0
            score = ((1.0 - gold_pct) * 2.5 + rel_mom * 6.0 + max(0.0, float(row.get("IOFI", 0.0))) * 1.5) * etf_boost
            return True, score, f"V28.1 KISS Gold={gold_pct*100:.0f}% Upside={exp_upside*100:.1f}%"

        # حالت V28: چرخش نسبی با مبنای طلا (Z-Score) — بدون فیلترهای IOFI / هاوکس / آولاندا / ۴همبستگی / هیت‌مپ
        if self.is_v28():
            if not bool(row.get("Gold_Ratio_Z_Valid", False)):
                return False, 0.0, "V28 Z_250 Warmup (<60D)"
            if meta.category == "COMMODITY_ETF" and (not self.flags.get("Saffron_Module", True) or j_month in (7, 8, 9)):
                return False, 0.0, "Saffron Lock"
            if meta.category == "STOCK" and days_to_majma <= CONFIG["MAJMA_ENTRY_LOCK_DAYS"]:
                return False, 0.0, "Majma 35D Lock"

            z250 = float(row.get("Gold_Ratio_Z_250", 0.0))
            r_t = float(row.get("Gold_Ratio", 0.0))
            r_sma20 = float(row.get("Gold_Ratio_SMA_20", r_t))
            vwma20 = float(row.get("VWMA_20", price))

            if z250 > -1.20:
                return False, 0.0, "V28 Z_250 > -1.20"
            if not (r_t > r_sma20 and price > vwma20):
                return False, 0.0, "V28 Trend Filter Failed"

            sector_weight = 1.5 if meta.category == "SECTOR_ETF" else 1.0
            score = abs(z250) * sector_weight
            return True, score, f"V28 Z250={z250:.2f}"

        gold_pct = float(row.get("Gold_Value_Pct", 0.5))
        if meta.category == "COMMODITY_ETF":
            if not self.flags.get("Saffron_Module", True) or self.is_kiss() or j_month in (7, 8, 9):
                return False, 0.0, "Saffron Lock"
            max_gold = CONFIG["GOLD_ENTRY_SAFFRON_MAX"] * self.scale
        else:
            max_gold = CONFIG["GOLD_ENTRY_STOCK_MAX"] * self.scale

        if gold_pct > max_gold:
            return False, 0.0, f"Gold Caliper > {max_gold:.2f}"

        if price < float(row.get("VWMA_20", price)) * 0.98:
            return False, 0.0, "Below VWMA_20"

        if not self.is_kiss() and self.flags.get("Microstructure_Hawkes_AS", True):
            alpha_t = float(row.get("Alpha_t", 1.0))
            obi = float(row.get("OBI_5Tick", 0.0))
            as_price = float(row.get("AS_Reservation_Price", price))
            if alpha_t < 0.05 or obi < -0.55 or price > as_price * 1.045:
                return False, 0.0, "Microstructure Rejection"

        iofi = float(row.get("IOFI", 0.0))
        if (self.flags.get("IOFI_Radar", True) or self.is_kiss()) and iofi < CONFIG["IOFI_FLOOR_MIN"] * self.scale:
            return False, 0.0, "IOFI Below +0.16"

        if not self.is_kiss() and self.flags.get("4Corr_Suite", True) and float(row.get("Partial_Corr_ExGold", 0.0)) > 0.85:
            return False, 0.0, "High Gold Correlation"

        macro_mult = float(row.get("Macro_Score", 1.0)) if (not self.is_kiss() and self.flags.get("Macro_3Phase", True)) else 1.0
        if macro_mult < 0.45:
            return False, 0.0, "Macro Phase Lock"

        if meta.category == "STOCK" and days_to_majma <= CONFIG["MAJMA_ENTRY_LOCK_DAYS"]:
            return False, 0.0, "Majma 35D Lock"

        seasonal = float(row.get("Seasonal_Mult", 1.0)) if (not self.is_kiss() and self.flags.get("Seasonal_Heatmap", True)) else 1.0
        score = (1.0 - gold_pct) * (1.0 + max(0.0, iofi)) * macro_mult * seasonal
        return True, score, f"7-Layer Pass (Gold={gold_pct*100:.0f}%, IOFI={iofi:.2f})"

    def check_5_stage_exit(
        self,
        pos: Position,
        row: pd.Series,
        bar_idx: int,
        j_month: int,
        days_to_majma: int,
    ) -> Tuple[str, float, str]:
        if bool(row.get("is_locked_queue", False)):
            return "NONE", 0.0, "Locked Queue"

        price = float(row["Adj Final"])
        pnl_pct = (price - pos.avg_cost) / max(pos.avg_cost, 1.0)
        pos.peak_price = max(pos.peak_price, price)

        if self.is_v28():
            r_t = float(row.get("Gold_Ratio", 0.0))
            if r_t > 0:
                pos.peak_gold_ratio = max(pos.peak_gold_ratio, r_t)
            z250 = float(row.get("Gold_Ratio_Z_250", 0.0))
            r_sma10 = float(row.get("Gold_Ratio_SMA_10", r_t))
            if pos.entry_gold_ratio > 0 and r_t <= pos.entry_gold_ratio * 0.92:
                return "FULL", 1.0, "V28 Rapid Relative Stop (-8% vs Gold)"
            if self.flags.get("Pre_Majma_Exit", True) and pos.category == "STOCK" and 0 < days_to_majma <= CONFIG["MAJMA_PRE_EXIT_DAYS"]:
                if pnl_pct >= 0.05 or z250 > 0.0:
                    return "FULL", 1.0, "Pre-Majma Exit"
            if z250 >= 1.40:
                return "FULL", 1.0, "V28 TP2 (Z250 >= +1.40)"
            if pos.peak_gold_ratio > 0 and r_t <= pos.peak_gold_ratio * 0.92 and r_t < r_sma10:
                return "FULL", 1.0, "V28 Relative Trailing Stop"
            if not pos.partial_exited and z250 >= 0.80:
                return "PARTIAL_50", 0.50, "V28 TP1 (50% @ Z250 >= +0.80)"
            return "NONE", 0.0, ""

        gold_pct = float(row.get("Gold_Value_Pct", 0.5))
        iofi = float(row.get("IOFI", 0.0))
        apathy = float(row.get("Apathy", 1.0))

        if self.flags.get("Pre_Majma_Exit", True) and pos.category == "STOCK" and 0 < days_to_majma <= CONFIG["MAJMA_PRE_EXIT_DAYS"]:
            if pnl_pct >= 0.05 or gold_pct > 0.40:
                return "FULL", 1.0, "Pre-Majma Exit"

        if pos.category == "COMMODITY_ETF" and self.flags.get("Saffron_Module", True) and j_month in (11, 12, 1, 2, 3, 4) and pnl_pct >= 0.15:
            return "FULL", 1.0, "Saffron Seasonal Exit"

        if self.flags.get("IOFI_Radar", True) and iofi <= CONFIG["IOFI_TRAP_MAX"] and apathy >= CONFIG["APATHY_TRAP_MIN"]:
            return "FULL", 1.0, "IOFI Ceiling Trap Exit"
        if gold_pct >= 0.85 * self.scale:
            return "FULL", 1.0, "Gold >= 85% Exit"
        if not pos.partial_exited and gold_pct >= 0.75 * self.scale:
            return "PARTIAL_50", 0.50, "Gold >= 75% First Half"

        peak_gain = (pos.peak_price - pos.avg_cost) / max(pos.avg_cost, 1.0)
        dd_from_peak = (pos.peak_price - price) / max(pos.peak_price, 1.0)
        if peak_gain >= 0.40 and dd_from_peak >= 0.10 and price < float(row.get("VWMA_10", price)):
            return "FULL", 1.0, "Macro Trailing Stop"

        if self.flags.get("Anti_Zombie_185D", True):
            held_days = bar_idx - pos.entry_idx
            akhza = float(row.get("Akhza_Rate", 0.0))
            expected_hurdle = (akhza * 0.65 * (held_days / 245.0)) if akhza > 0 else 0.05
            if held_days >= CONFIG["ANTI_ZOMBIE_MIN_DAYS"] and price < float(row.get("VWMA_20", price)) and pnl_pct < expected_hurdle:
                return "FULL", 1.0, "Anti-Zombie 185D Exit"

        return "NONE", 0.0, ""

    def run_backtest(
        self,
        datasets: Dict[str, pd.DataFrame],
        calendar_dates: Optional[List[Tuple[str, int, int]]] = None,
        macro_df: Optional[pd.DataFrame] = None,
        audit_rows: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        """اجرای سخت‌گیرانه صرفاً روی داده‌های واقعی همپوشان + جدول REAL_MACRO_LOOKUP بدون دیتای مصنوعی."""
        gold_sym = next((g for g in GOLD_ETF_SYMBOLS if g in datasets and len(datasets[g]) > 0), None)
        if not gold_sym:
            raise ValueError(
                "توقف ممیزی (Strict Real-Data Mode): فایل CSV شاخص مرجع طلا (عیار، لوتوس، طلا یا کهربا) موجود نیست."
            )

        tradeable = {
            s: df for s, df in datasets.items()
            if s not in GOLD_ETF_SYMBOLS and s not in FIXED_INCOME_ETF_SYMBOLS and len(df) > 0
        }
        if not tradeable:
            raise ValueError(
                f"شاخص طلا ({gold_sym}) موجود است، اما هیچ نماد معاملاتی واقعی دیگری بارگذاری نشده است."
            )

        gold_df = datasets[gold_sym]
        gold_idx = gold_df.set_index("Date")
        tradeable_dates = set().union(*(set(df["Date"].tolist()) for df in tradeable.values()))
        overlap_dates = sorted(d for d in gold_idx.index.tolist() if d in tradeable_dates)
        if len(overlap_dates) < 2:
            raise ValueError(f"هیچ همپوشانی تاریخی میان {gold_sym} و نمادهای واقعی وجود ندارد.")

        overlap_start, overlap_end = overlap_dates[0], overlap_dates[-1]
        effective_start = max(overlap_start, "2021-03-25") if self.flags.get("EXCLUDE_1399_RALLY", False) else overlap_start

        if calendar_dates:
            sim_days = [(d, jm, jd) for (d, jm, jd) in calendar_dates if effective_start <= d <= overlap_end and d in gold_idx.index]
        else:
            sim_days = []
            for d in gold_idx.index.tolist():
                if effective_start <= d <= overlap_end:
                    dt_obj = dt.date.fromisoformat(d)
                    sim_days.append((d, dt_obj.month, dt_obj.day))

        if not sim_days:
            raise ValueError("هیچ روز همپوشان معتبری در بازه انتخاب‌شده وجود ندارد.")

        ind_by_sym: Dict[str, pd.DataFrame] = {}
        for sym, df in tradeable.items():
            canon = resolve_canonical_symbol(sym)
            meta = REGISTRY_V10.get(canon, AssetMeta(canon, "SECTOR_ETF", "METALS", "2020-01-01", 5_000_000))
            ind_by_sym[sym] = compute_point_in_time_indicators(df, gold_df, meta, macro_df).set_index("Date")

        is_v28_1 = self.is_v28_1()
        is_v28 = self.is_v28()
        uses_gold_parking = is_v28 or is_v28_1
        first_gold = float(gold_idx.at[sim_days[0][0], "Adj Final"])
        if uses_gold_parking:
            army_init = float(CONFIG["ARMY_CAPITAL_TOMAN"])
            army_gold_units = (army_init * 0.60) / first_gold
            free_cash = army_init * 0.40
        else:
            army_gold_units = 0.0
            free_cash = float(CONFIG["ARMY_CAPITAL_TOMAN"])
        safe_skim_vault = float(CONFIG["PENSION_VAULT_TOMAN"])
        gold_units = float(CONFIG["GOLD_SHIELD_TOMAN"]) / first_gold
        gold_bench_units = float(CONFIG["BASE_CAPITAL_TOMAN"]) / first_gold
        last_accrual_date = sim_days[0][0]
        start_cpi = interpolate_real_macro(sim_days[0][0])["cpi_index"]

        positions: Dict[str, Position] = {}
        dps_receivables: List[DpsReceivable] = []
        cooldown_until: Dict[str, int] = {}
        pending_orders: List[Dict[str, Any]] = []
        trades: List[Dict[str, Any]] = []
        equity_curve: List[Dict[str, Any]] = []

        peak_equity = float(CONFIG["BASE_CAPITAL_TOMAN"])
        max_dd, wins, closed, killswitch_days = 0.0, 0, 0, 0
        macro_idx = macro_df.set_index("Date") if macro_df is not None else None

        for idx, (date_str, j_month, _j_day) in enumerate(sim_days):
            gold_price = float(gold_idx.at[date_str, "Adj Final"])
            m_vals = interpolate_real_macro(date_str)
            cal_days = max(0, (dt.date.fromisoformat(date_str) - dt.date.fromisoformat(last_accrual_date)).days)
            if cal_days > 0:
                akhza_rate = m_vals["akhza_rate"]
                etf_rate = m_vals["fixed_income_etf"]
                if macro_idx is not None and "akhza_rate" in macro_idx.columns and date_str in macro_idx.index:
                    v = float(macro_idx.at[date_str, "akhza_rate"])
                    if v > 0:
                        akhza_rate = v
                rate = etf_rate if self.flags.get("USE_FIXED_INCOME_ETF", True) else akhza_rate
                factor = (rate / 365.0) * cal_days
                free_cash += free_cash * factor
                safe_skim_vault += safe_skim_vault * factor * 0.85
            last_accrual_date = date_str

            stress_one_way = self._stress_one_way_friction()
            gold_buy_fee_rate = 0.0 if stress_one_way > 0 else CONFIG["ETF_FEE_BUY"]
            gold_sell_fee_rate = 0.0 if stress_one_way > 0 else CONFIG["ETF_FEE_SELL"]

            def current_holdings_val() -> float:
                return sum(
                    p.shares * float(ind_by_sym[s].at[date_str, "Adj Final"])
                    for s, p in positions.items()
                    if s in ind_by_sym and date_str in ind_by_sym[s].index
                )

            def park_v28(cash_amt: float, exclude_pos_val: float = 0.0) -> None:
                nonlocal free_cash, army_gold_units
                if not uses_gold_parking:
                    free_cash += cash_amt
                    return
                if cash_amt <= 0:
                    return
                if is_v28_1:
                    rem_holdings = max(0.0, current_holdings_val() - exclude_pos_val)
                    cur_gold_val = army_gold_units * gold_price
                    army_tot = free_cash + cur_gold_val + rem_holdings + cash_amt
                    gold_ceiling = army_tot * 0.60
                    gold_deficit = max(0.0, gold_ceiling - cur_gold_val)
                    to_gold = min(cash_amt, gold_deficit)
                    to_fixed = cash_amt - to_gold
                    if to_gold > 0:
                        army_gold_units += max(0.0, to_gold * (1.0 - gold_buy_fee_rate)) / gold_price
                    free_cash += to_fixed
                    return
                g_part = cash_amt * 0.60
                f_part = cash_amt * 0.40
                army_gold_units += max(0.0, g_part * (1.0 - gold_buy_fee_rate)) / gold_price
                free_cash += f_part

            def withdraw_v28(needed: float, allow_gold_fallback: bool = True) -> bool:
                nonlocal free_cash, army_gold_units
                if not uses_gold_parking:
                    return free_cash >= needed
                if is_v28_1:
                    f_draw = min(free_cash, needed)
                    g_need = needed - f_draw
                    if g_need > 1.0:
                        if not allow_gold_fallback:
                            return False
                        max_g_net = army_gold_units * gold_price * (1.0 - gold_sell_fee_rate)
                        if g_need > max_g_net + 1.0:
                            return False
                        gross_g = min(army_gold_units * gold_price, g_need / max(1e-6, 1.0 - gold_sell_fee_rate))
                        army_gold_units = max(0.0, army_gold_units - gross_g / gold_price)
                    free_cash = max(0.0, free_cash - f_draw)
                    return True
                parked = free_cash + army_gold_units * gold_price
                if needed > parked * 1.0001:
                    return False
                f_draw = min(free_cash, needed * 0.40)
                g_need = needed - f_draw
                max_g_net = army_gold_units * gold_price * (1.0 - gold_sell_fee_rate)
                if g_need > max_g_net:
                    extra_f = min(free_cash - f_draw, g_need - max_g_net)
                    f_draw += extra_f
                    g_need = needed - f_draw
                if g_need > 1.0:
                    gross_g = min(army_gold_units * gold_price, g_need / max(1e-6, 1.0 - gold_sell_fee_rate))
                    army_gold_units = max(0.0, army_gold_units - gross_g / gold_price)
                free_cash = max(0.0, free_cash - f_draw)
                return True

            still_locked = []
            for rec in dps_receivables:
                if idx >= rec.unlock_idx:
                    park_v28(rec.amount)
                else:
                    still_locked.append(rec)
            dps_receivables = still_locked

            if idx > 0 and idx % CONFIG["PENSION_CYCLE_DAYS"] == 0:
                cpi_cur = m_vals["cpi_index"]
                if macro_idx is not None and "cpi_index" in macro_idx.columns and date_str in macro_idx.index:
                    cpi_cur = float(macro_idx.at[date_str, "cpi_index"]) or cpi_cur
                cpi_factor = cpi_cur / max(start_cpi, 1e-6)
                pension = min(safe_skim_vault, CONFIG["PENSION_MONTHLY_BASE"] * cpi_factor)
                safe_skim_vault -= pension
                if self.flags.get("APPLES_TO_APPLES_GOLD", True) and gold_bench_units * gold_price > pension:
                    gold_bench_units -= pension / gold_price

            if is_v28 and not is_v28_1:
                idle_tot = free_cash + army_gold_units * gold_price
                if idle_tot > 1_000_000:
                    g_val = army_gold_units * gold_price
                    if abs(g_val / idle_tot - 0.60) > 0.05:
                        fee = abs(0.60 * idle_tot - g_val) * CONFIG["ETF_FEE_BUY"]
                        adj_tot = max(0.0, idle_tot - fee)
                        army_gold_units = (0.60 * adj_tot) / gold_price
                        free_cash = 0.40 * adj_tot

            next_pending = []
            for ord_item in pending_orders:
                sym = ord_item["symbol"]
                if sym not in ind_by_sym or date_str not in ind_by_sym[sym].index:
                    continue
                row = ind_by_sym[sym].loc[date_str]
                if bool(row.get("is_locked_queue", False)):
                    if ord_item["attempts_left"] > 1:
                        ord_item["attempts_left"] -= 1
                        next_pending.append(ord_item)
                    continue
                exec_price = float(row["Adj Final"])
                adv_val = float(row.get("ADV_20", 1e9)) * exec_price
                canon = resolve_canonical_symbol(sym)
                meta = REGISTRY_V10.get(canon, AssetMeta(canon, "SECTOR_ETF", "METALS", "2020-01-01", 5_000_000))
                if ord_item["side"] == "BUY":
                    if (exec_price - ord_item["signal_price"]) / max(ord_item["signal_price"], 1.0) > CONFIG["RUNAWAY_ABORT_PCT"]:
                        continue
                    allow_gold_fallback = (
                        is_v28_1
                        and meta.category == "SECTOR_ETF"
                        and float(row.get("Gold_Ratio_SMA_5", 0.0)) > float(row.get("Gold_Ratio_SMA_20", 0.0)) * 1.02
                    )
                    avail_park = (
                        free_cash + (army_gold_units * gold_price * (1.0 - gold_sell_fee_rate) if allow_gold_fallback else 0.0)
                        if is_v28_1
                        else ((free_cash + army_gold_units * gold_price) if uses_gold_parking else free_cash)
                    )
                    budget = min(ord_item["target_capital"], adv_val * CONFIG["MAX_DAILY_ADV_PCT"], avail_park * 0.95)
                    if budget < 1e7:
                        continue
                    fric = self._friction_rate(meta.category, "BUY", budget, adv_val)
                    shares = int(budget / (exec_price * (1.0 + fric)))
                    if shares <= 0:
                        continue
                    total_cost = shares * exec_price * (1.0 + fric)
                    if not withdraw_v28(total_cost, allow_gold_fallback if is_v28_1 else True):
                        continue
                    r_cur = float(row.get("Gold_Ratio", exec_price / gold_price))
                    if sym in positions:
                        p = positions[sym]
                        new_sh = p.shares + shares
                        p.avg_cost = ((p.shares * p.avg_cost) + total_cost) / new_sh
                        p.shares = new_sh
                        p.tranches_bought = max(p.tranches_bought, ord_item["tranche"])
                        p.next_tranche_due_idx = idx + (10 if is_v28 else int(row.get("Optimal_Lag_Days", 14)))
                        p.peak_gold_ratio = max(p.peak_gold_ratio, r_cur)
                    else:
                        positions[sym] = Position(
                            sym, meta.category, meta.industry, shares, total_cost / shares, 1,
                            idx + (10 if is_v28 else int(row.get("Optimal_Lag_Days", 14))), idx, date_str, exec_price,
                            False, r_cur, r_cur
                        )
                    trades.append({"date": date_str, "symbol": sym, "side": "BUY", "shares": shares, "price": exec_price, "pnl": 0.0})
                elif ord_item["side"] == "SELL" and sym in positions:
                    p = positions[sym]
                    sell_sh = int(p.shares * ord_item["fraction"])
                    if sell_sh <= 0:
                        continue
                    gross = sell_sh * exec_price
                    fric = self._friction_rate(p.category, "SELL", gross, adv_val)
                    net_proc = gross * (1.0 - fric)
                    pnl = net_proc - sell_sh * p.avg_cost
                    if pnl > 0 and self.flags.get("Safe_Skim", True):
                        skim = pnl * CONFIG["SAFE_SKIM_PCT"]
                        safe_skim_vault += skim
                        park_v28(net_proc - skim, gross)
                    else:
                        park_v28(net_proc, gross)
                    closed += 1
                    wins += int(pnl > 0)
                    if sell_sh >= p.shares:
                        del positions[sym]
                        cooldown_until[sym] = idx + CONFIG["REENTRY_COOLDOWN_DAYS"]
                    else:
                        p.shares -= sell_sh
                        p.partial_exited = True
                    trades.append({"date": date_str, "symbol": sym, "side": "SELL", "shares": sell_sh, "price": exec_price, "pnl": pnl})
            pending_orders = next_pending

            pos_val = sum(p.shares * float(ind_by_sym[s].at[date_str, "Adj Final"]) for s, p in positions.items() if date_str in ind_by_sym[s].index)
            total_eq = free_cash + army_gold_units * gold_price + safe_skim_vault + gold_units * gold_price + pos_val
            peak_equity = max(peak_equity, total_eq)
            dd = (peak_equity - total_eq) / max(peak_equity, 1.0)
            max_dd = max(max_dd, dd)
            killswitch_active = self.flags.get("PORTFOLIO_KILLSWITCH", True) and dd >= CONFIG["KILLSWITCH_DD"]
            if killswitch_active:
                killswitch_days += 1

            for sym, p in list(positions.items()):
                if date_str not in ind_by_sym[sym].index:
                    continue
                row = ind_by_sym[sym].loc[date_str]
                canon = resolve_canonical_symbol(sym)
                meta = REGISTRY_V10.get(canon, AssetMeta(canon, "SECTOR_ETF", "METALS", "2020-01-01", 5_000_000))
                if bool(row.get("is_majma", False)) and self.flags.get("STRICT_DPS_120D_CASH_LOCK", True):
                    dps_amt = p.shares * float(row.get("dps_cash", 0.0))
                    if dps_amt > 0:
                        dps_receivables.append(DpsReceivable(sym, dps_amt, idx + CONFIG["DPS_LOCK_DAYS"]))
                majma_days = ((meta.majma_month - j_month) * 30) if meta.majma_month else 999
                if majma_days < -10:
                    majma_days += 365
                action, frac, reason = self.check_5_stage_exit(p, row, idx, j_month, majma_days)
                if action != "NONE":
                    pending_orders.append({"symbol": sym, "side": "SELL", "fraction": frac, "signal_price": float(row["Adj Final"]), "reason": reason, "attempts_left": 3})

            if not killswitch_active:
                max_tranches = 2 if is_v28 else 3
                for sym, p in positions.items():
                    if p.tranches_bought < max_tranches and idx >= p.next_tranche_due_idx and date_str in ind_by_sym[sym].index:
                        row = ind_by_sym[sym].loc[date_str]
                        if is_v28 and float(row.get("Gold_Ratio", 0.0)) <= float(row.get("Gold_Ratio_SMA_20", 0.0)):
                            continue
                        w = 0.50 if is_v28 else CONFIG["TRANCHE_WEIGHTS"][p.tranches_bought]
                        target_cap = total_eq * CONFIG["MAX_SYMBOL_WEIGHT"] * w
                        pending_orders.append({"symbol": sym, "side": "BUY", "tranche": p.tranches_bought + 1, "target_capital": target_cap, "signal_price": float(row["Adj Final"]), "reason": "Tranche Completion", "attempts_left": CONFIG["MAX_TRANCHE_DAYS"]})
                if len(positions) < CONFIG["MAX_SLOTS"]:
                    candidates = []
                    for sym, df_ind in ind_by_sym.items():
                        if sym in positions or cooldown_until.get(sym, -1) > idx or date_str not in df_ind.index:
                            continue
                        canon = resolve_canonical_symbol(sym)
                        meta = REGISTRY_V10.get(canon, AssetMeta(canon, "SECTOR_ETF", "METALS", "2020-01-01", 5_000_000))
                        if sum(1 for p in positions.values() if p.industry == meta.industry) >= CONFIG["MAX_PER_INDUSTRY"]:
                            continue
                        if meta.category == "COMMODITY_ETF" and sum(1 for p in positions.values() if p.category == "COMMODITY_ETF") >= CONFIG["MAX_SAFFRON_SLOTS"]:
                            continue
                        majma_days = ((meta.majma_month - j_month) * 30) if meta.majma_month else 999
                        if majma_days < -10:
                            majma_days += 365
                        ok, score, reason = self.check_7_layer_entry(
                            df_ind.loc[date_str],
                            meta,
                            j_month,
                            majma_days,
                            j_year=approx_jalali_year_frac(date_str)[0],
                            date_str=date_str,
                            available_symbols=ind_by_sym,
                        )
                        if ok:
                            candidates.append((score, sym, float(df_ind.loc[date_str, "Adj Final"]), reason))
                    candidates.sort(reverse=True)
                    first_w = 0.50 if is_v28 else CONFIG["TRANCHE_WEIGHTS"][0]
                    for _, sym, sig_p, reason in candidates[: CONFIG["MAX_SLOTS"] - len(positions)]:
                        target_cap = total_eq * CONFIG["MAX_SYMBOL_WEIGHT"] * first_w
                        pending_orders.append({"symbol": sym, "side": "BUY", "tranche": 1, "target_capital": target_cap, "signal_price": sig_p, "reason": reason, "attempts_left": CONFIG["MAX_TRANCHE_DAYS"]})

            equity_curve.append({"date": date_str, "equity": total_eq, "gold": gold_bench_units * gold_price, "dd": dd})

        final_eq = equity_curve[-1]["equity"]
        cagr_stats = calculate_precise_real_cagr(
            CONFIG["BASE_CAPITAL_TOMAN"], final_eq, sim_days[0][0], sim_days[-1][0]
        )
        win_rate = (wins / closed * 100.0) if closed > 0 else 0.0
        return {
            "mode": "V28.1_HYBRID_KISS_GOLD_BASE" if is_v28_1 else ("V28_RELATIVE_GOLD_ROTATION" if is_v28 else "V27"),
            "gold_benchmark": gold_sym,
            "overlap_start": sim_days[0][0],
            "overlap_end": sim_days[-1][0],
            "cagr_pct": round(cagr_stats["nominal_cagr_pct"], 2),
            "real_cagr_pct": round(cagr_stats["real_cagr_pct"], 2),
            "win_rate_pct": round(win_rate, 2),
            "max_dd_pct": round(max_dd * 100.0, 2),
            "final_equity_b": round(final_eq / 1e9, 2),
            "closed_trades": closed,
            "killswitch_days": killswitch_days,
            "audit_rows": audit_rows or [],
            "equity_curve": equity_curve,
            "trades": trades,
        }


# ==============================================================================
# 6. نگهبان‌های ایمنی کارگزاری ایران و پنل زنده حساب (Live PMS) + ipywidgets
# ==============================================================================
class LivePmsSafetyGuard:
    """مجموعه ابزارهای حفاظتی کارگزاری ایران برای Live PMS."""

    BROKER_LIMIT_WARNING = (
        "در کارگزاری حتماً نوع سفارش را روی حالت [قیمت مشخص / محدود] بگذارید و هرگز گزینه [به قیمت بازار] را انتخاب نکنید."
    )

    @staticmethod
    def toman_to_rial(toman: float) -> int:
        return int(round(toman * 10))

    @staticmethod
    def number_to_persian_words(value: float) -> str:
        ones = ["", "یک", "دو", "سه", "چهار", "پنج", "شش", "هفت", "هشت", "نه", "ده", "یازده", "دوازده", "سیزده", "چهارده", "پانده", "شانزده", "هفده", "هجده", "نوزده"]
        ones[15] = "پانزده"
        tens = ["", "", "بیست", "سی", "چهل", "پنجاه", "شصت", "هفتاد", "هشتاد", "نود"]
        hundreds = ["", "صد", "دویست", "سیصد", "چهارصد", "پانصد", "ششصد", "هفتصد", "هشتصد", "نهصد"]
        scales = ["", "هزار", "میلیون", "میلیارد", "تریلیون"]
        n = int(round(abs(value)))
        if n == 0:
            return "صفر"
        groups = []
        while n > 0:
            groups.append(n % 1000)
            n //= 1000
        parts = []
        for idx in range(len(groups) - 1, -1, -1):
            g = groups[idx]
            if g == 0:
                continue
            sub = []
            h, rem = g // 100, g % 100
            if h > 0:
                sub.append(hundreds[h])
            if rem > 0:
                if rem < 20:
                    sub.append(ones[rem])
                else:
                    sub.append(tens[rem // 10])
                    if rem % 10 > 0:
                        sub.append(ones[rem % 10])
            w = " و ".join(sub)
            parts.append(f"{w} {scales[idx]}".strip() if scales[idx] else w)
        return ("منفی " if value < 0 else "") + " و ".join(parts)

    @staticmethod
    def check_rial_toman_typo(entered_toman: float, ref_toman: float) -> Tuple[bool, str]:
        if entered_toman <= 0 or ref_toman <= 0:
            return False, ""
        dev = abs(entered_toman / ref_toman - 1.0) * 100.0
        if dev > 10.0:
            return True, f"خطای احتمالی ریال/تومان! ({dev:.1f}% اختلاف با آخرین قیمت مرجع)"
        return False, ""

    @staticmethod
    def check_nav_bubble(order_price_rial: float, nav_rial: float) -> Tuple[bool, float, str]:
        if order_price_rial <= 0 or nav_rial <= 0:
            return False, 0.0, ""
        bubble_pct = ((order_price_rial - nav_rial) / nav_rial) * 100.0
        if bubble_pct > 1.5:
            return True, bubble_pct, f"هشدار حباب لحظه‌ای! الان قیمت تابلو {bubble_pct:.2f}% بالاتر از ارزش ذاتی است؛ امروز دست نگه دارید یا مظنه را پایین‌تر بگذارید."
        return False, bubble_pct, f"فاصله از NAV: {bubble_pct:+.2f}% (مجاز)"

    @staticmethod
    def next_tehran_business_day(iso_date: str) -> str:
        cur = dt.date.fromisoformat(iso_date)
        for _ in range(7):
            cur += dt.timedelta(days=1)
            # Python weekday(): Thu=3, Fri=4
            if cur.weekday() not in (3, 4):
                break
        return cur.isoformat()

    @staticmethod
    def get_tehran_market_hours_status(now_utc: Optional[dt.datetime] = None) -> Dict[str, Any]:
        utc = now_utc or dt.datetime.now(dt.timezone.utc)
        tehran_now = utc + dt.timedelta(hours=3, minutes=30)
        is_trading_day = tehran_now.weekday() not in (3, 4)
        mins = tehran_now.hour * 60 + tehran_now.minute
        sector_open = is_trading_day and (9 * 60 <= mins <= 12 * 60 + 30)
        gold_preopen = is_trading_day and (11 * 60 + 45 <= mins < 12 * 60)
        gold_open = is_trading_day and (12 * 60 <= mins <= 18 * 60)
        return {
            "tehran_time": tehran_now.strftime("%H:%M"),
            "is_trading_day": is_trading_day,
            "sector_fixed_status": "OPEN (09:00-12:30)" if sector_open else "CLOSED",
            "gold_status": "OPEN (12:00-18:00)" if gold_open else ("PRE-OPEN (11:45-12:00)" if gold_preopen else "CLOSED"),
        }

    @staticmethod
    def save_vault(vault: Dict[str, Any], path: Optional[str] = None) -> str:
        target = path or CONFIG["DRIVE_VAULT_PATH"]
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "w", encoding="utf-8") as f:
            json.dump(vault, f, ensure_ascii=False, indent=2)
        return target

    @staticmethod
    def load_vault(path: Optional[str] = None, practice_mode: bool = False) -> Dict[str, Any]:
        target = path or CONFIG["DRIVE_VAULT_PATH"]
        if os.path.exists(target):
            with open(target, "r", encoding="utf-8") as f:
                return json.load(f)
        scale = 0.001 if practice_mode else 1.0
        return {
            "initial_capital": CONFIG["BASE_CAPITAL_TOMAN"] * scale,
            "free_cash": CONFIG["ARMY_CAPITAL_TOMAN"] * scale * 0.40,
            "gold_shield": (CONFIG["GOLD_SHIELD_TOMAN"] + CONFIG["ARMY_CAPITAL_TOMAN"] * 0.60) * scale,
            "safe_skim_vault": CONFIG["PENSION_VAULT_TOMAN"] * scale,
            "pending_settlements": [],
            "liquidity_split": {
                "gold_pair": [{"symbol": "عیار", "pct": 50}, {"symbol": "لوتوس / کهربا", "pct": 50}],
                "fixed_pair": [{"symbol": "یاقوت", "pct": 50}, {"symbol": "کارا / افران", "pct": 50}],
            },
            "practice_mode": practice_mode,
        }


def launch_colab_dashboard(
    datasets: Optional[Dict[str, pd.DataFrame]] = None,
    calendar_dates: Optional[List[Tuple[str, int, int]]] = None,
    macro_df: Optional[pd.DataFrame] = None,
    audit_rows: Optional[List[Dict[str, Any]]] = None,
):
    if widgets is None:
        raise RuntimeError("ipywidgets is required in Jupyter/Google Colab.")

    flag_widgets = {
        k: widgets.Checkbox(value=v, description=k, indent=False, layout=widgets.Layout(width="290px"))
        for k, v in CONFIG["FLAGS"].items()
    }
    practice_chk = widgets.Checkbox(value=False, description="حالت تمرین واقعی ۱/۱۰۰۰ (۶۶ میلیون)", indent=False)
    init_cap_box = widgets.FloatText(value=66.0, description="سرمایه (B / M تمرین):")
    sym_box = widgets.Dropdown(options=[s for s in REGISTRY_V10], value="استیل", description="نماد:")
    side_box = widgets.Dropdown(options=[("خرید (ورود / پله)", "BUY"), ("فروش (گام ۱ T+1)", "SELL")], value="BUY", description="عملیات:")
    qty_box = widgets.IntText(value=50_000, description="تعداد:")
    price_box = widgets.FloatText(value=43_480, description="قیمت (تومان):")
    nav_rial_box = widgets.FloatText(value=0.0, description="NAV لحظه‌ای (ریال):")
    run_btn = widgets.Button(description="اجرای بک‌تست واقعی + جدول ممیزی", button_style="primary")
    exec_btn = widgets.Button(description="بررسی و ثبت معامله PMS", button_style="success")
    out_area = widgets.Output()

    def sync_flags() -> Dict[str, bool]:
        for k, w in flag_widgets.items():
            CONFIG["FLAGS"][k] = bool(w.value)
        CONFIG["FLAGS"]["ONLY_REAL_UPLOADED_DATA"] = True
        return dict(CONFIG["FLAGS"])

    def on_run_backtest(_):
        with out_area:
            clear_output()
            active_flags = sync_flags()
            if not datasets:
                print("⛔ هیچ دیتای واقعی بارگذاری نشده است؛ ابتدا TsetmcDataLoader.load_from_google_drive() یا load_zip() را اجرا کنید.")
                return
            if audit_rows:
                print("=== جدول ممیزی ورودی‌های واقعی (Data Coverage Audit) ===")
                print(TsetmcDataLoader.format_audit_table(audit_rows))
                print()
            ok, errs = TsetmcDataLoader.sanity_guard(datasets)
            if not ok:
                print("⛔ Pre-Execution Sanity Guard Blocked:", errs)
                return
            engine = BankerEngine(active_flags)
            res = engine.run_backtest(datasets, calendar_dates, macro_df, audit_rows)
            print(f"✅ Gold={res['gold_benchmark']} ({res['overlap_start']}..{res['overlap_end']}) | CAGR: {res['cagr_pct']}% | WinRate: {res['win_rate_pct']}% | MaxDD: -{res['max_dd_pct']}% | Final: {res['final_equity_b']} B")

    def on_exec_pms(_):
        with out_area:
            clear_output()
            active_flags = sync_flags()
            mkt = LivePmsSafetyGuard.get_tehran_market_hours_status()
            print(f"🕒 ساعت تهران: {mkt['tehran_time']} | بخشی/ثابت: {mkt['sector_fixed_status']} | طلا: {mkt['gold_status']}")
            print(f"⚠️ {LivePmsSafetyGuard.BROKER_LIMIT_WARNING}")
            price_rial = LivePmsSafetyGuard.toman_to_rial(price_box.value)
            total_toman = qty_box.value * price_box.value
            total_rial = LivePmsSafetyGuard.toman_to_rial(total_toman)
            print(f"قیمت کارگزاری (ریال): {price_rial:,} ({LivePmsSafetyGuard.number_to_persian_words(price_rial)} ریال)")
            print(f"مبلغ کل: {total_rial:,} ریال | {total_toman:,.0f} تومان")
            if nav_rial_box.value > 0:
                is_bub, _pct, msg = LivePmsSafetyGuard.check_nav_bubble(price_rial, nav_rial_box.value)
                print(("🔴 " if is_bub else "🟢 ") + msg)
            if datasets and sym_box.value in datasets and len(datasets[sym_box.value]) > 0:
                ref_p = float(datasets[sym_box.value]["Adj Final"].iloc[-1])
                bad_typo, typo_msg = LivePmsSafetyGuard.check_rial_toman_typo(price_box.value, ref_p)
                if bad_typo:
                    print("⛔", typo_msg)
                    return
            scale_lbl = "۶۶M تمرین (۱/۱۰۰۰)" if practice_chk.value else f"{init_cap_box.value}B اصلی"
            if side_box.value == "SELL":
                unlock = LivePmsSafetyGuard.next_tehran_business_day(dt.date.today().isoformat())
                print(f"⏳ صف تسویه کارگزاری T+1 ایجاد شد تا {unlock} — امروز خرید طلا/درآمد ثابت نزنید!")
            print(f"✅ PMS Checked ({side_box.value}): {sym_box.value} x {qty_box.value:,} @ {price_rial:,} Rial | Scale={scale_lbl}")
            print("Active Flags:", json.dumps(active_flags, indent=2, ensure_ascii=False))

    run_btn.on_click(on_run_backtest)
    exec_btn.on_click(on_exec_pms)
    grid = widgets.GridBox(
        list(flag_widgets.values()),
        layout=widgets.Layout(grid_template_columns="repeat(3, 300px)", grid_gap="6px"),
    )
    display(
        widgets.VBox([
            widgets.HTML("<h3>داشبورد کنترل استراتژی بنکدار آنلاین V27 (Strict Real-Data Mode)</h3>"),
            grid,
            widgets.HBox([run_btn]),
            widgets.HTML("<hr><h4>پنل اجرای زنده حساب (Live PMS) و محافظت‌های کارگزاری ایران</h4>"),
            widgets.HBox([practice_chk, init_cap_box, sym_box, side_box]),
            widgets.HBox([qty_box, price_box, nav_rial_box]),
            exec_btn,
            out_area,
        ])
    )
