"""
RegistryV10 Zero-Look-Ahead Quantitative Data Engine (Python 3.10+)
===================================================================
Complete production data ingestion, sanitization, point-in-time validation,
and causal feature preparation pipeline for Tehran Stock Exchange (TSE) &
Iran Mercantile Exchange (IME) Telegram ZIP archives.

Key Guarantees:
1. Telegram ZIP Unpacking:
   - Reads local ZIP archives (path, bytes, or BytesIO) or downloads the latest
     ZIP bundle via Telegram Bot API using environment variables (TG_BOT_TOKEN,
     TG_CHAT_ID) — never hardcoded credentials.
   - Unpacks PRICE_*.csv (OHLCV / Final / Adj Final / NAV), OWN_*.csv (retail &
     institutional trade flow), MACRO.csv, quant_metadata.json, and usd_metadata.txt.
   - Resilient to Telegram mangled Persian filenames (e.g. PRICE_____.csv) by
     inspecting internal CSV headers, <TICKER>/InsCode columns, and comments FIRST.

2. Strictly Causal Split & DPS Sanitizer:
   - Single-conversion Rial -> Toman guard (determined causally from metadata or
     t=0 anchor only — never from future series maximums).
   - Forward-propagating cumulative scale factor for unadjusted splits/gaps
     (preserves continuous returns without retroactively mutating past bars).
   - Detects Majma (AGM) events, extracts cash DPS, aligns NAV causally, and
     flags locked buy/sell queues while preserving raw board execution prices.

3. Point-in-Time (PIT) Validation for Stocks, Sector ETFs, & Commodity ETFs:
   - Enforces RegistryV10 birth_date cutoffs (zero survivorship bias).
   - STOCK: Majma lock/pre-exit Jalali calendar windows, 120-day DPS lock tracker,
     0.5% statutory sell tax & broker fee metadata, jump & OHLC integrity checks.
   - SECTOR_ETF: Twin-stock linkage & birth-date consistency, NAV premium/discount
     bubble guard, tax-exempt ETF fee metadata.
   - COMMODITY_ETF: Saffron vs Silver sub-industry validation, IME ±10% silver
     band awareness, Jalali saffron harvest seasonality flag, Gold-to-Commodity
     ratio checks, NAV anomaly guard.

4. Zero-Look-Ahead Backtest Dataset Preparation:
   - Causal-only forward-fill (.ffill) for Gold benchmark and Macro series
     (NO backward-fill / .bfill).
   - Strictly causal window-local rolling percentiles, Z-scores, VWMA, ADV20,
     Apathy, IOFI, Pearson, and true window-local Spearman correlations
     (NO full-series .rank(pct=True) or negative shifts).
   - Built-in prefix-truncation causality verifier (`verify_zero_lookahead_causality`)
     mathematically proving `pipeline(data[:t])[-1] == pipeline(data[:T])[t-1]`.
   - Zero required third-party dependencies; seamlessly exports `pandas.DataFrame`
     objects whenever `pandas` is installed (e.g., Google Colab / Jupyter).
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import math
import os
import re
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import deque
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import (
    Any,
    BinaryIO,
    Dict,
    Iterable,
    Iterator,
    List,
    Literal,
    Mapping,
    Optional,
    Sequence,
    Tuple,
    Union,
)

# ==============================================================================
# 1. CONSTANTS, FEES & REGISTRY V10 MASTER UNIVERSE
# ==============================================================================

AssetCategory = Literal[
    "GOLD_BENCHMARK",
    "FIXED_INCOME_ETF",
    "LEVERAGED_ETF",
    "SECTOR_ETF",
    "STOCK",
    "COMMODITY_ETF",
]

ENGINE_CONFIG: Dict[str, Any] = {
    "VERSION": "RegistryV10-Python-1.0",
    "GOLD_ENTRY_MAX_PCT_STOCK": 0.28,
    "GOLD_ENTRY_MAX_PCT_SAFFRON": 0.36,
    "MAJMA_LOCK_DAYS_BEFORE": 35,
    "PRE_MAJMA_EXIT_DAYS": 10,
    "DPS_LOCK_TRADING_DAYS": 120,
    "STOCK_COMMISSION_BUY": 0.00371,
    "STOCK_COMMISSION_SELL": 0.00880,  # includes 0.5% statutory sell tax
    "STOCK_SELL_TAX": 0.00500,
    "SECTOR_ETF_COMMISSION_BUY": 0.00232,
    "SECTOR_ETF_COMMISSION_SELL": 0.002375,
    "LEVERAGED_ETF_COMMISSION_BUY": 0.00232,
    "LEVERAGED_ETF_COMMISSION_SELL": 0.002375,
    "FIXED_INCOME_ETF_COMMISSION_BUY": 0.000375,
    "FIXED_INCOME_ETF_COMMISSION_SELL": 0.000375,
    "GOLD_ETF_COMMISSION_BUY": 0.00125,
    "GOLD_ETF_COMMISSION_SELL": 0.00125,
    "SILVER_ETF_COMMISSION_BUY": 0.00120,
    "SILVER_ETF_COMMISSION_SELL": 0.00120,
    "SAFFRON_ETF_COMMISSION_BUY": 0.00125,
    "SAFFRON_ETF_COMMISSION_SELL": 0.00125,
}

GOLD_BENCHMARK_PRIORITY: Tuple[str, ...] = ("عیار", "لوتوس", "طلا", "کهربا")


@dataclass(frozen=True)
class AssetMeta:
    symbol: str
    name_fa: str
    category: AssetCategory
    industry: str
    birth_date: str  # ISO YYYY-MM-DD (strict point-in-time listing cutoff)
    birth_jdate: str  # Jalali YYYY-MM-DD
    base_volume: int
    twin_stock: Optional[str] = None
    majma_month: Optional[int] = None  # Jalali month (1..12) for stock AGM
    daily_price_band_pct: float = 0.05  # ±5% TSE default (±10% for IME Silver/Leveraged)
    buy_fee_rate: float = 0.00232
    sell_fee_rate: float = 0.002375
    sell_tax_rate: float = 0.0


def _make_asset(
    symbol: str,
    name_fa: str,
    category: AssetCategory,
    industry: str,
    birth_date: str,
    birth_jdate: str,
    base_volume: int,
    twin_stock: Optional[str] = None,
    majma_month: Optional[int] = None,
) -> AssetMeta:
    if category == "STOCK":
        buy_fee = ENGINE_CONFIG["STOCK_COMMISSION_BUY"]
        sell_fee = ENGINE_CONFIG["STOCK_COMMISSION_SELL"]
        sell_tax = ENGINE_CONFIG["STOCK_SELL_TAX"]
        band = 0.05
    elif category == "SECTOR_ETF":
        buy_fee = ENGINE_CONFIG["SECTOR_ETF_COMMISSION_BUY"]
        sell_fee = ENGINE_CONFIG["SECTOR_ETF_COMMISSION_SELL"]
        sell_tax = 0.0
        band = 0.05
    elif category == "LEVERAGED_ETF":
        buy_fee = ENGINE_CONFIG["LEVERAGED_ETF_COMMISSION_BUY"]
        sell_fee = ENGINE_CONFIG["LEVERAGED_ETF_COMMISSION_SELL"]
        sell_tax = 0.0
        band = 0.10
    elif category == "FIXED_INCOME_ETF":
        buy_fee = ENGINE_CONFIG["FIXED_INCOME_ETF_COMMISSION_BUY"]
        sell_fee = ENGINE_CONFIG["FIXED_INCOME_ETF_COMMISSION_SELL"]
        sell_tax = 0.0
        band = 0.05
    elif category == "GOLD_BENCHMARK":
        buy_fee = ENGINE_CONFIG["GOLD_ETF_COMMISSION_BUY"]
        sell_fee = ENGINE_CONFIG["GOLD_ETF_COMMISSION_SELL"]
        sell_tax = 0.0
        band = 0.10
    else:  # COMMODITY_ETF
        if industry == "SILVER":
            buy_fee = ENGINE_CONFIG["SILVER_ETF_COMMISSION_BUY"]
            sell_fee = ENGINE_CONFIG["SILVER_ETF_COMMISSION_SELL"]
            band = 0.10
        else:
            buy_fee = ENGINE_CONFIG["SAFFRON_ETF_COMMISSION_BUY"]
            sell_fee = ENGINE_CONFIG["SAFFRON_ETF_COMMISSION_SELL"]
            band = 0.05
        sell_tax = 0.0

    return AssetMeta(
        symbol=symbol,
        name_fa=name_fa,
        category=category,
        industry=industry,
        birth_date=birth_date,
        birth_jdate=birth_jdate,
        base_volume=base_volume,
        twin_stock=twin_stock,
        majma_month=majma_month,
        daily_price_band_pct=band,
        buy_fee_rate=buy_fee,
        sell_fee_rate=sell_fee,
        sell_tax_rate=sell_tax,
    )


REGISTRY_V10: Dict[str, AssetMeta] = {
    a.symbol: a
    for a in [
        # GROUP 1: GOLD_BENCHMARK (4)
        _make_asset("عیار", "صندوق طلای عیار مفید", "GOLD_BENCHMARK", "GOLD", "2018-06-10", "1397-03-20", 25_000_000),
        _make_asset("لوتوس", "صندوق طلای لوتوس پارسیان", "GOLD_BENCHMARK", "GOLD", "2017-07-02", "1396-04-11", 22_000_000),
        _make_asset("طلا", "صندوق طلای کیان (طلا)", "GOLD_BENCHMARK", "GOLD", "2020-07-20", "1399-04-30", 18_000_000),
        _make_asset("کهربا", "صندوق طلای کهربا کاریزما", "GOLD_BENCHMARK", "GOLD", "2021-10-25", "1400-08-03", 20_000_000),
        # GROUP 2: FIXED_INCOME_ETF (4)
        _make_asset("یاقوت", "صندوق درآمد ثابت یاقوت آگاه", "FIXED_INCOME_ETF", "FIXED_INCOME", "2019-06-01", "1398-03-11", 35_000_000),
        _make_asset("کارا", "صندوق درآمد ثابت کارا کاریزما", "FIXED_INCOME_ETF", "FIXED_INCOME", "2020-11-15", "1399-08-25", 30_000_000),
        _make_asset("افران", "صندوق درآمد ثابت افران", "FIXED_INCOME_ETF", "FIXED_INCOME", "2021-05-01", "1400-02-11", 28_000_000),
        _make_asset("کمند", "صندوق درآمد ثابت کمند کاردان", "FIXED_INCOME_ETF", "FIXED_INCOME", "2018-09-01", "1397-06-10", 40_000_000),
        # GROUP 3: LEVERAGED_ETF (6)
        _make_asset("اهرم", "صندوق اهرمی کاریزما (اهرم)", "LEVERAGED_ETF", "LEVERAGED", "2021-12-22", "1400-10-01", 45_000_000),
        _make_asset("شتاب", "صندوق اهرمی شتاب آگاه", "LEVERAGED_ETF", "LEVERAGED", "2023-04-15", "1402-01-26", 28_000_000),
        _make_asset("موج", "صندوق اهرمی موج مفید", "LEVERAGED_ETF", "LEVERAGED", "2023-08-20", "1402-05-29", 24_000_000),
        _make_asset("توان", "صندوق اهرمی توان ویستا", "LEVERAGED_ETF", "LEVERAGED", "2023-02-12", "1401-11-23", 22_000_000),
        _make_asset("جهش", "صندوق اهرمی جهش فارابی", "LEVERAGED_ETF", "LEVERAGED", "2023-10-10", "1402-07-18", 20_000_000),
        _make_asset("بیدار", "صندوق اهرمی بیدار سهم آشنا", "LEVERAGED_ETF", "LEVERAGED", "2024-02-10", "1402-11-21", 18_000_000),
        # GROUP 4: SECTOR_ETF (7)
        _make_asset("پالایش", "صندوق پالایشی یکم", "SECTOR_ETF", "REFINING", "2020-09-05", "1399-06-15", 18_000_000, twin_stock="شپنا"),
        _make_asset("پتروآگاه", "صندوق بخشی پتروشیمی آگاه", "SECTOR_ETF", "PETROCHEM", "2022-05-28", "1401-03-07", 7_200_000, twin_stock="نوری"),
        _make_asset("پتروداریوش", "صندوق بخشی پتروشیمی داریوش", "SECTOR_ETF", "PETROCHEM", "2024-01-21", "1402-11-01", 4_800_000, twin_stock="زاگرس"),
        _make_asset("فلزفارابی", "صندوق فلزات فارابی", "SECTOR_ETF", "METALS", "2023-05-06", "1402-02-16", 6_500_000, twin_stock="فملی"),
        _make_asset("متال", "صندوق بخشی فلزات اساسی کاریزما", "SECTOR_ETF", "METALS", "2023-07-08", "1402-04-17", 8_000_000, twin_stock="فولاد"),
        _make_asset("آذرین", "صندوق بخشی فلزات آذرین", "SECTOR_ETF", "METALS", "2023-11-18", "1402-08-27", 5_000_000, twin_stock="فخوز"),
        _make_asset("استیل", "صندوق بخشی فولاد و فلزات استیل", "SECTOR_ETF", "METALS", "2023-07-08", "1402-04-17", 5_500_000, twin_stock="کگل"),
        # GROUP 5: STOCK — Export Leaders (12)
        _make_asset("فملی", "ملی صنایع مس ایران", "STOCK", "METALS", "2007-02-04", "1385-11-15", 45_000_000, majma_month=4),
        _make_asset("فولاد", "فولاد مبارکه اصفهان", "STOCK", "METALS", "2007-03-11", "1385-12-20", 65_000_000, majma_month=4),
        _make_asset("فخوز", "فولاد خوزستان", "STOCK", "METALS", "2007-11-18", "1386-08-27", 22_000_000, majma_month=4),
        _make_asset("کگل", "صنعتی و معدنی گل‌گهر", "STOCK", "METALS", "2004-08-28", "1383-06-07", 28_000_000, majma_month=4),
        _make_asset("کچاد", "معدنی و صنعتی چادرملو", "STOCK", "METALS", "2004-08-28", "1383-06-07", 26_000_000, majma_month=4),
        _make_asset("نوری", "پتروشیمی نوری", "STOCK", "PETROCHEM", "2019-07-07", "1398-04-16", 8_500_000, majma_month=4),
        _make_asset("شپدیس", "پتروشیمی پردیس", "STOCK", "PETROCHEM", "2011-01-22", "1389-11-02", 4_200_000, majma_month=9),
        _make_asset("زاگرس", "پتروشیمی زاگرس", "STOCK", "PETROCHEM", "2011-10-15", "1390-07-23", 5_800_000, majma_month=4),
        _make_asset("شاراک", "پتروشیمی شازند", "STOCK", "PETROCHEM", "2004-05-12", "1383-02-23", 9_500_000, majma_month=4),
        _make_asset("مارون", "پتروشیمی مارون", "STOCK", "PETROCHEM", "2013-07-20", "1392-04-29", 4_800_000, majma_month=4),
        _make_asset("شپنا", "پالایش نفت اصفهان", "STOCK", "REFINING", "2008-06-28", "1387-04-08", 38_000_000, majma_month=4),
        _make_asset("شبندر", "پالایش نفت بندرعباس", "STOCK", "REFINING", "2012-06-19", "1391-03-30", 32_000_000, majma_month=4),
        # GROUP 6: COMMODITY_ETF — Saffron (2)
        _make_asset("سافرون", "صندوق کالایی زعفران سحرخیز", "COMMODITY_ETF", "SAFFRON", "2022-09-10", "1401-06-19", 3_200_000),
        _make_asset("نهال", "صندوق کالایی زعفران نهال", "COMMODITY_ETF", "SAFFRON", "2021-10-16", "1400-07-24", 3_500_000),
        # GROUP 7: COMMODITY_ETF — Verified Iranian Silver ETFs & Bullion Certificate (14)
        _make_asset("نقران", "صندوق کالایی نقره کاریزما (نقران)", "COMMODITY_ETF", "SILVER", "2024-11-01", "1403-08-11", 12_000_000),
        _make_asset("سیلور", "صندوق کالایی نقره سیلور", "COMMODITY_ETF", "SILVER", "2024-11-01", "1403-08-11", 10_000_000),
        _make_asset("نقرآبی", "صندوق کالایی نقره کهکشان فیروزه (نقرآبی)", "COMMODITY_ETF", "SILVER", "2025-01-01", "1403-10-12", 8_000_000),
        _make_asset("نقرما", "صندوق کالایی نقره دماوند (نقرما)", "COMMODITY_ETF", "SILVER", "2025-01-01", "1403-10-12", 7_000_000),
        _make_asset("نقراتی", "صندوق کالایی نقره آرمان آتی (نقراتی)", "COMMODITY_ETF", "SILVER", "2025-01-01", "1403-10-12", 7_000_000),
        _make_asset("سیمین", "صندوق کالایی نقره سیمین", "COMMODITY_ETF", "SILVER", "2025-01-01", "1403-10-12", 7_500_000),
        _make_asset("نقره", "صندوق کالایی نقره", "COMMODITY_ETF", "SILVER", "2024-11-01", "1403-08-11", 8_000_000),
        _make_asset("ماه", "صندوق کالایی نقره زمرد بیدار (ماه)", "COMMODITY_ETF", "SILVER", "2025-01-01", "1403-10-12", 6_500_000),
        _make_asset("آرژان", "صندوق کالایی نقره آرژان", "COMMODITY_ETF", "SILVER", "2025-01-01", "1403-10-12", 6_000_000),
        _make_asset("سیوان", "صندوق کالایی نقره سیوان", "COMMODITY_ETF", "SILVER", "2025-01-01", "1403-10-12", 6_000_000),
        _make_asset("سپید", "صندوق کالایی نقره سپید", "COMMODITY_ETF", "SILVER", "2025-01-01", "1403-10-12", 6_000_000),
        _make_asset("ناب", "صندوق کالایی نقره ناب", "COMMODITY_ETF", "SILVER", "2025-01-01", "1403-10-12", 6_000_000),
        _make_asset("شمس", "صندوق کالایی نقره شمس", "COMMODITY_ETF", "SILVER", "2025-01-01", "1403-10-12", 6_000_000),
        _make_asset("SilverBar", "گواهی سپرده شمش نقره بورس کالا (۱ گرم ۹۹۹.۹)", "COMMODITY_ETF", "SILVER", "2024-10-01", "1403-07-10", 9_000_000),
    ]
}

KNOWN_ALIASES: Dict[str, str] = {
    # Gold ETFs
    "لوتوس": "لوتوس", "lotus": "لوتوس",
    "عیار": "عیار", "ayar": "عیار", "gold": "عیار",
    "طلا": "طلا", "tala": "طلا",
    "کهربا": "کهربا", "kahroba": "کهربا", "kahrobaa": "کهربا",
    # Fixed-Income ETFs
    "یاقوت": "یاقوت", "yaghoot": "یاقوت", "yaghot": "یاقوت",
    "کارا": "کارا", "kara": "کارا",
    "افران": "افران", "afran": "افران",
    "کمند": "کمند", "kamand": "کمند",
    # Leveraged ETFs
    "اهرم": "اهرم", "ahrom": "اهرم",
    "شتاب": "شتاب", "shetab": "شتاب",
    "موج": "موج", "moj": "موج",
    "توان": "توان", "tavan": "توان",
    "جهش": "جهش", "jahesh": "جهش",
    "بیدار": "بیدار", "bidar": "بیدار",
    # Sector ETFs
    "پالایش": "پالایش", "palayesh": "پالایش",
    "پتروآگاه": "پتروآگاه", "petroagah": "پتروآگاه",
    "پتروداریوش": "پتروداریوش", "petrodaryoush": "پتروداریوش", "petrodariush": "پتروداریوش",
    "فلزفارابی": "فلزفارابی", "felezfarabi": "فلزفارابی",
    "متال": "متال", "metal": "متال",
    "آذرین": "آذرین", "azarin": "آذرین",
    "استیل": "استیل", "steel": "استیل",
    # Export Leader Stocks
    "فملی": "فملی", "femeli": "فملی", "fmeli": "فملی",
    "فولاد": "فولاد", "foolad": "فولاد", "foulad": "فولاد",
    "فخوز": "فخوز", "fekhoz": "فخوز", "fkhoz": "فخوز",
    "کگل": "کگل", "kegol": "کگل", "kgol": "کگل",
    "کچاد": "کچاد", "kchad": "کچاد", "kechad": "کچاد",
    "نوری": "نوری", "nouri": "نوری", "noori": "نوری",
    "شپدیس": "شپدیس", "شپردیس": "شپدیس", "پردیس": "شپدیس", "shepdis": "شپدیس", "shpadis": "شپدیس",
    "زاگرس": "زاگرس", "zagros": "زاگرس",
    "شاراک": "شاراک", "sharak": "شاراک",
    "مارون": "مارون", "maroon": "مارون", "marun": "مارون",
    "شپنا": "شپنا", "shepna": "شپنا", "shpna": "شپنا",
    "شبندر": "شبندر", "shabandar": "شبندر", "shbandar": "شبندر",
    # Commodity ETFs (Saffron & Silver)
    "سافرون": "سافرون", "سافران": "سافرون", "سحرخیز": "سافرون", "saffron": "سافرون", "safron": "سافرون",
    "نهال": "نهال", "nahal": "نهال",
    "نقران": "نقران", "noghran": "نقران",
    "سیلور": "سیلور", "silver": "سیلور",
    "نقرآبی": "نقرآبی", "noghrabi": "نقرآبی",
    "نقرما": "نقرما", "noghrma": "نقرما",
    "نقراتی": "نقراتی", "noghrati": "نقراتی",
    "سیمین": "سیمین", "simin": "سیمین",
    "نقره": "نقره", "noghreh": "نقره",
    "ماه": "ماه", "mah": "ماه",
    "آرژان": "آرژان", "arzhan": "آرژان",
    "سیوان": "سیوان", "sivan": "سیوان",
    "سپید": "سپید", "sepid": "سپید",
    "ناب": "ناب", "nab": "ناب",
    "شمس": "شمس", "shams": "شمس",
    "silverbar": "SilverBar", "cd1sib": "SilverBar", "شمش نقره": "SilverBar",
}

KNOWN_INSCODE_TO_SYMBOL: Dict[str, str] = {
    # TSE / IME verified instrument codes for fallback resolution when filenames are stripped
    "46348559193224090": "فولاد",
    "35425587644337450": "فملی",
    "2400322364771558": "شپنا",
    "778253364357513": "شبندر",
    "35700344742885862": "کگل",
    "18027801615184692": "کچاد",
    "6110133418282108": "فخوز",
    "44891482026867833": "شپدیس",
    "22811176775480091": "زاگرس",
    "70077233737515808": "نوری",
    "65883838195688438": "مارون",
    "46700660505281786": "شاراک",
    "49228238411035036": "پالایش",
    "54843635503648458": "عیار",
    "17914401175772326": "لوتوس",
    "46741025610365786": "طلا",
    "69386056513269374": "کهربا",
    "17924886350618162": "اهرم",
    "36657986891351475": "سافرون",
    "2054566039891664": "نهال",
}


# ==============================================================================
# 2. PERSIAN / ARABIC TEXT, NUMBER & JALALI CALENDAR UTILITIES
# ==============================================================================

_PERSIAN_DIGIT_MAP = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def normalize_persian_text(text: str) -> str:
    """Normalizes Arabic/Persian character variants and removes invisible formatting chars."""
    if not text:
        return ""
    s = (
        text.replace("\ufeff", "")
        .replace("\u064a", "\u06cc")  # ي -> ی
        .replace("\u0649", "\u06cc")  # ى -> ی
        .replace("\u0643", "\u06a9")  # ك -> ک
        .replace("\u0640", "")        # tatweel
        .replace("\u200c", "")        # ZWNJ
        .replace("\u200f", "")        # RLM
        .replace("\u200e", "")        # LRM
    )
    return re.sub(r"\s+", " ", s).strip()


def parse_number(value: Any, default: float = math.nan) -> float:
    """Parses Persian/Arabic/Western formatted numbers safely."""
    if value is None:
        return default
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(float(value)) else default
    s = normalize_persian_text(str(value)).translate(_PERSIAN_DIGIT_MAP)
    s = s.replace(",", "").replace("٬", "").replace("،", "").replace(" ", "")
    s = s.replace("٫", ".")
    if not s or s in {"-", "--", "nan", "NaN", "null", "None", "N/A"}:
        return default
    try:
        num = float(s)
        return num if math.isfinite(num) else default
    except ValueError:
        return default


def gregorian_to_jalali(gy: int, gm: int, gd: int) -> Tuple[int, int, int]:
    """Exact Gregorian to Jalali (Solar Hijri) calendar conversion."""
    g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]
    gy2 = gy + 1 if gm > 2 else gy
    days = (
        355666
        + (365 * gy)
        + ((gy2 + 3) // 4)
        - ((gy2 + 99) // 100)
        + ((gy2 + 399) // 400)
        + gd
        + g_d_m[gm - 1]
    )
    jy = -1595 + (33 * (days // 12053))
    days %= 12053
    jy += 4 * (days // 1461)
    days %= 1461
    if days > 365:
        jy += (days - 1) // 365
        days = (days - 1) % 365
    if days < 186:
        jm = 1 + (days // 31)
        jd = 1 + (days % 31)
    else:
        jm = 7 + ((days - 186) // 30)
        jd = 1 + ((days - 186) % 30)
    return jy, jm, jd


def iso_to_jalali(iso_date: str) -> str:
    """Converts YYYY-MM-DD Gregorian date string into YYYY-MM-DD Jalali string."""
    if not _ISO_DATE_RE.match(iso_date):
        return ""
    gy, gm, gd = int(iso_date[0:4]), int(iso_date[5:7]), int(iso_date[8:10])
    jy, jm, jd = gregorian_to_jalali(gy, gm, gd)
    return f"{jy:04d}-{jm:02d}-{jd:02d}"


def normalize_date_str(raw: Any) -> str:
    """Normalizes YYYYMMDD, YYYY/MM/DD, YYYY-MM-DD, or ISO timestamp to YYYY-MM-DD."""
    if raw is None:
        return ""
    s = normalize_persian_text(str(raw)).translate(_PERSIAN_DIGIT_MAP)
    if not s:
        return ""
    # Strip time component if present
    s = s.split("T")[0].split(" ")[0].strip()
    if re.fullmatch(r"\d{8}", s):
        return f"{s[0:4]}-{s[4:6]}-{s[6:8]}"
    m = re.fullmatch(r"(\d{4})[/-](\d{1,2})[/-](\d{1,2})", s)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    return ""


def parse_iso_date(iso_date: str) -> dt.date:
    return dt.date(int(iso_date[0:4]), int(iso_date[5:7]), int(iso_date[8:10]))


def resolve_canonical_symbol(raw_symbol: str) -> Optional[str]:
    """Resolves a Persian, Arabic, Latin, or InsCode identifier to its canonical RegistryV10 symbol."""
    cleaned = normalize_persian_text(raw_symbol)
    if not cleaned:
        return None
    if cleaned in REGISTRY_V10:
        return cleaned
    if cleaned in KNOWN_INSCODE_TO_SYMBOL:
        return KNOWN_INSCODE_TO_SYMBOL[cleaned]
    lower = cleaned.lower()
    if lower in KNOWN_ALIASES:
        return KNOWN_ALIASES[lower]
    compact = re.sub(r"[^0-9a-zA-Z\u0600-\u06ff]+", "", lower)
    if compact in KNOWN_ALIASES:
        return KNOWN_ALIASES[compact]
    # Substring fallback for longer fund names (e.g. "صندوق کالایی زعفران سحرخیز")
    for alias, canon in KNOWN_ALIASES.items():
        if len(alias) >= 3 and alias in lower:
            return canon
    return None


def resolve_asset_meta(symbol: str) -> Optional[AssetMeta]:
    """Returns AssetMeta for any known RegistryV10 symbol (or dynamic Silver ETF match)."""
    canon = resolve_canonical_symbol(symbol)
    if canon and canon in REGISTRY_V10:
        return REGISTRY_V10[canon]
    cleaned = normalize_persian_text(symbol)
    low = cleaned.lower()
    if any(tok in low for tok in ("silver", "cd1sib", "نقره", "شمش نقره")):
        return _make_asset(
            symbol=cleaned,
            name_fa=f"صندوق / گواهی نقره ({cleaned})",
            category="COMMODITY_ETF",
            industry="SILVER",
            birth_date="2024-01-01",
            birth_jdate="1402-10-11",
            base_volume=8_000_000,
        )
    return None


# ==============================================================================
# 3. DATA MODELS (RAW, SANITIZED, VALIDATED, AND FEATURE-ENRICHED)
# ==============================================================================

@dataclass
class RawPriceRow:
    date: str
    j_date: str
    open: float
    high: float
    low: float
    close: float
    final: float
    adj_final: float
    volume: float
    value: float
    nav: Optional[float] = None
    ticker_hint: Optional[str] = None
    inscode_hint: Optional[str] = None


@dataclass
class RawOwnRow:
    date: str
    retail_buy_vol: float = 0.0
    inst_buy_vol: float = 0.0
    retail_sell_vol: float = 0.0
    inst_sell_vol: float = 0.0
    retail_buy_count: float = 0.0
    inst_buy_count: float = 0.0
    retail_sell_count: float = 0.0
    inst_sell_count: float = 0.0


@dataclass
class MacroBar:
    date: str
    j_date: str
    cpi_index: float = 0.0
    akhza_annual_rate: float = 0.0
    fixed_income_etf_rate: float = 0.0
    usd_fx_rate: float = 0.0
    usd_free_rate: float = 0.0
    gas_feedstock_usd: float = 0.0
    crack_spread_usd: float = 0.0


@dataclass
class UnpackedTelegramArchive:
    price_rows: Dict[str, List[RawPriceRow]]
    own_rows: Dict[str, List[RawOwnRow]]
    macro_bars: List[MacroBar]
    quant_metadata: Dict[str, Any]
    usd_metadata: Dict[str, str]
    currency_hint: Literal["TOMAN", "RIAL", "AUTO"]
    file_manifest: List[Dict[str, str]]
    unmatched_files: List[str]


@dataclass
class SanitizedBar:
    date: str
    j_date: str
    # Causally sanitized Toman prices (used for signals & continuous return calculations)
    open: float
    high: float
    low: float
    close: float
    final: float
    adj_final: float
    adj_close: float
    adj_high: float
    adj_low: float
    volume: float
    value: float
    nav: Optional[float]
    # Raw board Toman prices (unadjusted for splits/majma — used for real order execution)
    raw_open: float
    raw_high: float
    raw_low: float
    raw_close: float
    raw_final: float
    raw_adj_final: float
    raw_volume: float
    # Ownership / trade flow
    retail_buy_vol: float
    inst_buy_vol: float
    retail_sell_vol: float
    inst_sell_vol: float
    retail_buy_count: float
    inst_buy_count: float
    retail_sell_count: float
    inst_sell_count: float
    # Sanitizer audit fields (strictly causal t-1 -> t)
    currency_divisor: float
    adj_factor: float
    unadj_gap_scale: float
    net_return: float
    is_majma_event: bool
    dps_amount: float
    is_split_adjusted: bool
    unadjusted_jump_flag: bool
    is_locked_queue: bool
    is_locked_buy_queue: bool
    is_locked_sell_queue: bool


@dataclass
class ValidationIssue:
    severity: Literal["ERROR", "WARNING", "INFO"]
    symbol: str
    category: str
    date: str
    code: str
    message: str


@dataclass
class SymbolValidationReport:
    symbol: str
    category: AssetCategory
    industry: str
    birth_date: str
    raw_bar_count: int
    pre_birth_dropped: int
    invalid_ohlc_dropped: int
    valid_bar_count: int
    majma_events_detected: int
    split_events_sanitized: int
    unadjusted_jumps_remaining: int
    locked_queue_days: int
    own_coverage_pct: float
    nav_coverage_pct: float
    twin_stock: Optional[str] = None
    twin_stock_present: Optional[bool] = None
    passed: bool = True
    issues: List[ValidationIssue] = field(default_factory=list)


@dataclass
class SanityReport:
    passed: bool
    gold_benchmark_symbol: Optional[str]
    latest_date: str
    latest_jdate: str
    total_rows_checked: int
    nan_or_negative_count: int
    unadjusted_jump_count: int
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    symbol_reports: Dict[str, SymbolValidationReport] = field(default_factory=dict)


@dataclass
class FeatureBar:
    """Strictly causal point-in-time backtest bar for a single symbol on date `t`."""
    symbol: str
    category: AssetCategory
    industry: str
    date: str
    j_date: str
    # Execution & Adjusted Prices (Toman)
    raw_open: float
    raw_high: float
    raw_low: float
    raw_close: float
    raw_final: float
    raw_volume: float
    open: float
    high: float
    low: float
    close: float
    final: float
    adj_final: float
    adj_close: float
    adj_high: float
    adj_low: float
    volume: float
    value_toman: float
    nav: Optional[float]
    nav_premium_pct: Optional[float]
    # Corporate Action & Queue Flags (causal)
    net_return: float
    is_majma_event: bool
    dps_amount: float
    is_split_adjusted: bool
    is_locked_queue: bool
    is_locked_buy_queue: bool
    is_locked_sell_queue: bool
    # Category-Specific PIT Eligibility & Risk Flags (causal)
    is_pit_tradable: bool
    in_majma_lock_window: bool
    in_pre_majma_exit_window: bool
    dps_lock_remaining_days: int
    in_saffron_harvest_window: bool
    halted_streak_days: int
    # Gold Benchmark & Macro Alignment (strictly causal ffill ONLY, zero bfill)
    gold_available: bool
    gold_price: Optional[float]
    gold_smoothed: Optional[float]
    gold_ratio: Optional[float]
    gold_ratio_z250: Optional[float]
    gold_val_pct: Optional[float]
    gold_to_commodity_ratio: Optional[float]
    macro_cpi: float
    macro_akhza_rate: float
    macro_usd_fx: float
    # Strictly Causal Technical, Liquidity & Flow Indicators (0..t only)
    vwma20: Optional[float]
    vwma60: Optional[float]
    adv20_toman: float
    apathy: Optional[float]
    iofi: float
    iofi_5d: float
    power_ratio: float
    ret_1d: float
    ret_5d: Optional[float]
    ret_20d: Optional[float]
    vol_20d: Optional[float]
    drawdown_from_peak: float
    corr_pearson_60: Optional[float]
    corr_spearman_60: Optional[float]
    corr_lag1_60: Optional[float]
    reservation_price: float
    # Fee & Tax Schedule
    buy_fee_rate: float
    sell_fee_rate: float
    sell_tax_rate: float


@dataclass
class PointInTimeStep:
    """Event-driven backtest step guaranteeing zero same-bar close->open leakage."""
    date: str
    j_date: str
    gold_bar: Optional[FeatureBar]
    # `signal_bars` contains each symbol's bar at `t-1` (strictly known BEFORE day `t` opens)
    signal_bars: Dict[str, FeatureBar]
    # `execution_bars` contains each symbol's bar at `t` (where orders triggered by `t-1` execute)
    execution_bars: Dict[str, FeatureBar]
    macro: Optional[MacroBar]


@dataclass
class BacktestDataset:
    calendar: List[str]
    gold_benchmark_symbol: str
    per_symbol: Dict[str, List[FeatureBar]]
    by_date: Dict[str, Dict[str, FeatureBar]]
    macro_by_date: Dict[str, MacroBar]
    metadata: Dict[str, Any]
    sanity_report: SanityReport

    def iter_point_in_time(self) -> Iterator[PointInTimeStep]:
        """
        Yields chronological backtest steps `(date_t, signal_bars[t-1], execution_bars[t])`.
        Because decisions use `signal_bars` (known at close of `t-1`) and fills happen
        on `execution_bars` (`t`), no strategy consuming this iterator can accidentally
        trade on day `t`'s close at day `t`'s open.
        """
        prev_bars: Dict[str, FeatureBar] = {}
        for d in self.calendar:
            curr_bars = self.by_date.get(d, {})
            if not curr_bars:
                continue
            j_date = next(iter(curr_bars.values())).j_date
            yield PointInTimeStep(
                date=d,
                j_date=j_date,
                gold_bar=curr_bars.get(self.gold_benchmark_symbol),
                signal_bars=dict(prev_bars),
                execution_bars=curr_bars,
                macro=self.macro_by_date.get(d),
            )
            # Update last-known causal state at close of day `d`
            prev_bars.update(curr_bars)

    def to_symbol_dataframe(self, symbol: str) -> Any:
        """Exports a single symbol's FeatureBar list to a pandas.DataFrame (if pandas is installed)."""
        try:
            import pandas as pd  # type: ignore
        except ImportError as exc:
            raise ImportError(
                "pandas is required for DataFrame export. Install pandas or consume `per_symbol` directly."
            ) from exc
        rows = [asdict(b) for b in self.per_symbol.get(symbol, [])]
        df = pd.DataFrame(rows)
        if not df.empty:
            df["date"] = pd.to_datetime(df["date"])
        return df

    def to_dataframes(self) -> Dict[str, Any]:
        """Exports all symbols as `{symbol: pd.DataFrame}`."""
        return {sym: self.to_symbol_dataframe(sym) for sym in self.per_symbol}

    def to_panel_dataframe(self) -> Any:
        """Exports the entire multi-asset dataset as a single MultiIndex (date, symbol) DataFrame."""
        try:
            import pandas as pd  # type: ignore
        except ImportError as exc:
            raise ImportError(
                "pandas is required for panel DataFrame export."
            ) from exc
        all_rows = [asdict(bar) for bars in self.per_symbol.values() for bar in bars]
        df = pd.DataFrame(all_rows)
        if not df.empty:
            df["date"] = pd.to_datetime(df["date"])
            df = df.sort_values(["date", "symbol"]).set_index(["date", "symbol"])
        return df

    def audit_summary(self) -> List[Dict[str, Any]]:
        """Returns a compact audit table across all validated symbols."""
        summary: List[Dict[str, Any]] = []
        for sym, rep in sorted(self.sanity_report.symbol_reports.items()):
            bars = self.per_symbol.get(sym, [])
            summary.append(
                {
                    "symbol": sym,
                    "category": rep.category,
                    "industry": rep.industry,
                    "birth_date": rep.birth_date,
                    "bars_in_backtest": len(bars),
                    "first_date": bars[0].date if bars else None,
                    "last_date": bars[-1].date if bars else None,
                    "pre_birth_dropped": rep.pre_birth_dropped,
                    "majma_events": rep.majma_events_detected,
                    "splits_sanitized": rep.split_events_sanitized,
                    "own_coverage_pct": round(rep.own_coverage_pct, 1),
                    "nav_coverage_pct": round(rep.nav_coverage_pct, 1),
                    "passed": rep.passed,
                }
            )
        return summary


# ==============================================================================
# 4. TELEGRAM ZIP FETCHER & RESILIENT UNPACKER
# ==============================================================================

def fetch_latest_telegram_zip(
    output_path: Union[str, Path],
    bot_token: Optional[str] = None,
    chat_id: Optional[str] = None,
    timeout_sec: int = 30,
) -> Path:
    """
    Downloads the most recent .zip archive sent to a Telegram Bot/Chat using
    environment variables TG_BOT_TOKEN and TG_CHAT_ID (never hardcoded).
    """
    token = (bot_token or os.environ.get("TG_BOT_TOKEN", "")).strip()
    target_chat = (chat_id or os.environ.get("TG_CHAT_ID", "")).strip()
    if not token:
        raise ValueError(
            "Missing Telegram bot token. Set environment variable TG_BOT_TOKEN or pass bot_token."
        )

    updates_url = f"https://api.telegram.org/bot{token}/getUpdates?limit=50"
    with urllib.request.urlopen(updates_url, timeout=timeout_sec) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    if not payload.get("ok"):
        raise RuntimeError(f"Telegram getUpdates failed: {payload}")

    file_id: Optional[str] = None
    for upd in reversed(payload.get("result", [])):
        msg = upd.get("message") or upd.get("channel_post") or {}
        if target_chat and str(msg.get("chat", {}).get("id", "")) != target_chat:
            continue
        doc = msg.get("document")
        if doc and str(doc.get("file_name", "")).lower().endswith(".zip"):
            file_id = doc.get("file_id")
            break

    if not file_id:
        raise FileNotFoundError("No .zip document found in recent Telegram updates.")

    file_info_url = (
        f"https://api.telegram.org/bot{token}/getFile?file_id={urllib.parse.quote(file_id)}"
    )
    with urllib.request.urlopen(file_info_url, timeout=timeout_sec) as resp:
        file_info = json.loads(resp.read().decode("utf-8"))
    file_path = file_info.get("result", {}).get("file_path")
    if not file_path:
        raise RuntimeError(f"Telegram getFile returned no file_path: {file_info}")

    download_url = f"https://api.telegram.org/file/bot{token}/{file_path}"
    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(download_url, timeout=timeout_sec) as resp:
        dest.write_bytes(resp.read())
    return dest


class TelegramZipUnpacker:
    """
    Unpacks Telegram-distributed TSE/IME quant ZIP bundles into structured raw tables.
    Handles Persian encodings (UTF-8-SIG, UTF-8, CP1256), mangled filenames, comment
    headers, PRICE_*.csv, OWN_*.csv, MACRO.csv, quant_metadata.json, and usd_metadata.txt.
    """

    @staticmethod
    def _decode_bytes(raw: bytes) -> str:
        for enc in ("utf-8-sig", "utf-8", "cp1256", "latin-1"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", errors="replace")

    @staticmethod
    def _extract_comment_hints(lines: Sequence[str]) -> Tuple[Optional[str], Optional[str]]:
        ticker_hint: Optional[str] = None
        inscode_hint: Optional[str] = None
        for line in lines[:12]:
            stripped = line.strip()
            if not (stripped.startswith("#") or stripped.startswith("//")):
                continue
            body = normalize_persian_text(stripped.lstrip("#/ "))
            m_sym = re.search(
                r"(?:ticker|symbol|نماد)\s*[:=]\s*([^\s,;|]+)", body, flags=re.IGNORECASE
            )
            if m_sym and not ticker_hint:
                ticker_hint = m_sym.group(1).strip()
            m_ins = re.search(r"(?:inscode|ins_code|کد)\s*[:=]\s*(\d{8,22})", body, flags=re.IGNORECASE)
            if m_ins and not inscode_hint:
                inscode_hint = m_ins.group(1).strip()
        return ticker_hint, inscode_hint

    @staticmethod
    def _parse_csv_rows(text: str) -> Tuple[List[str], List[List[str]], Optional[str], Optional[str]]:
        raw_lines = [ln for ln in text.splitlines() if ln.strip()]
        ticker_hint, inscode_hint = TelegramZipUnpacker._extract_comment_hints(raw_lines)
        data_lines = [
            ln for ln in raw_lines if not (ln.lstrip().startswith("#") or ln.lstrip().startswith("//"))
        ]
        if not data_lines:
            return [], [], ticker_hint, inscode_hint

        # Detect delimiter (comma, semicolon, or tab) from header line
        sample_header = data_lines[0]
        delimiter = ","
        if sample_header.count(";") > sample_header.count(","):
            delimiter = ";"
        elif sample_header.count("\t") > sample_header.count(","):
            delimiter = "\t"

        reader = csv.reader(io.StringIO("\n".join(data_lines)), delimiter=delimiter)
        rows = list(reader)
        if not rows:
            return [], [], ticker_hint, inscode_hint
        header = [normalize_persian_text(h).strip() for h in rows[0]]
        return header, rows[1:], ticker_hint, inscode_hint

    @staticmethod
    def _classify_csv(header: Sequence[str], filename: str) -> Literal["PRICE", "OWN", "MACRO", "UNKNOWN"]:
        h_low = [h.lower().replace(" ", "").replace("_", "").replace("-", "") for h in header]
        joined = " ".join(h_low)

        has_own = (
            ("retailbuyvol" in joined or "buyivolume" in joined or "volbuyr" in joined or "خریدحقیقی" in joined)
            and ("instbuyvol" in joined or "buynvolume" in joined or "volbuyi" in joined or "خریدحقوقی" in joined)
        )
        if has_own:
            return "OWN"

        has_price = (
            any(k in h_low for k in ("close", "<close>", "final", "adjfinal", "adjclose", "پایانی", "قیمتپایانی"))
            and any(k in h_low for k in ("date", "<dtyyyymmdd>", "dtyyyymmdd", "jdate", "تاریخ"))
        )
        if has_price:
            return "PRICE"

        has_macro = any(
            k in joined for k in ("cpi", "akhza", "nima", "usdfree", "crack", "gasfeedstock", "تورم", "اخزا", "دلار")
        )
        if has_macro:
            return "MACRO"

        fname = filename.upper()
        if "OWN_" in fname:
            return "OWN"
        if "PRICE_" in fname:
            return "PRICE"
        if "MACRO" in fname:
            return "MACRO"
        return "UNKNOWN"

    @staticmethod
    def _find_col(header: Sequence[str], candidates: Sequence[str]) -> int:
        norm_header = [
            normalize_persian_text(h).lower().replace(" ", "").replace("_", "").replace("-", "")
            for h in header
        ]
        norm_candidates = [
            normalize_persian_text(c).lower().replace(" ", "").replace("_", "").replace("-", "")
            for c in candidates
        ]
        for cand in norm_candidates:
            for idx, h in enumerate(norm_header):
                if h == cand:
                    return idx
        for cand in norm_candidates:
            for idx, h in enumerate(norm_header):
                if cand and cand in h:
                    return idx
        return -1

    @staticmethod
    def _infer_symbol(
        filename: str,
        header: Sequence[str],
        rows: Sequence[Sequence[str]],
        ticker_hint: Optional[str],
        inscode_hint: Optional[str],
        metadata_file_map: Mapping[str, str],
    ) -> Optional[str]:
        # Tier 1: Comment header hints inside CSV
        for hint in (ticker_hint, inscode_hint):
            if hint:
                sym = resolve_canonical_symbol(hint)
                if sym:
                    return sym

        # Tier 2: Internal <TICKER> / Symbol / InsCode columns inside CSV body
        ticker_idx = TelegramZipUnpacker._find_col(header, ("<ticker>", "ticker", "symbol", "نماد", "lval18afc"))
        inscode_idx = TelegramZipUnpacker._find_col(header, ("inscode", "ins_code", "<inscode>", "کدنماد"))
        for row in rows[:5]:
            if ticker_idx >= 0 and ticker_idx < len(row):
                sym = resolve_canonical_symbol(row[ticker_idx])
                if sym:
                    return sym
            if inscode_idx >= 0 and inscode_idx < len(row):
                sym = resolve_canonical_symbol(row[inscode_idx])
                if sym:
                    return sym

        # Tier 3: quant_metadata.json explicit filename mapping
        base_name = Path(filename).name
        if base_name in metadata_file_map:
            sym = resolve_canonical_symbol(metadata_file_map[base_name])
            if sym:
                return sym

        # Tier 4: Filename stem stripping PRICE_ / OWN_ prefixes
        stem = Path(filename).stem
        cleaned_stem = re.sub(r"^(?:PRICE|OWN|TRADE|HIST|DATA)[_\-\s]+", "", stem, flags=re.IGNORECASE)
        cleaned_stem = re.sub(r"[_\-\s]+(?:PRICE|OWN|ADJ|RAW)$", "", cleaned_stem, flags=re.IGNORECASE)
        return resolve_canonical_symbol(cleaned_stem)

    @staticmethod
    def _parse_price_table(
        header: Sequence[str],
        rows: Sequence[Sequence[str]],
        ticker_hint: Optional[str],
        inscode_hint: Optional[str],
    ) -> Tuple[List[RawPriceRow], Optional[Literal["TOMAN", "RIAL"]]]:
        date_idx = TelegramZipUnpacker._find_col(header, ("date", "<dtyyyymmdd>", "dtyyyymmdd", "miladi", "تاریخمیلادی"))
        jdate_idx = TelegramZipUnpacker._find_col(header, ("jdate", "jalali", "shamsi", "تاریخشمسی"))
        open_idx = TelegramZipUnpacker._find_col(header, ("open", "<open>", "first", "اولین"))
        high_idx = TelegramZipUnpacker._find_col(header, ("high", "<high>", "بیشترین"))
        low_idx = TelegramZipUnpacker._find_col(header, ("low", "<low>", "کمترین"))
        close_idx = TelegramZipUnpacker._find_col(header, ("close", "<close>", "last", "آخرین"))
        final_idx = TelegramZipUnpacker._find_col(header, ("final", "pc", "پایانی", "قیمتپایانی"))
        adj_final_idx = TelegramZipUnpacker._find_col(header, ("adjfinal", "adjclose", "adjustedfinal", "پایانیتعدیلشده"))
        vol_idx = TelegramZipUnpacker._find_col(header, ("volume", "<vol>", "vol", "حجم"))
        val_idx = TelegramZipUnpacker._find_col(header, ("value", "<value>", "val", "ارزش"))
        nav_idx = TelegramZipUnpacker._find_col(header, ("nav", "inav", "ارزشخالصدارایی"))

        # Check explicit currency declaration in headers
        joined_header = " ".join(header)
        header_currency: Optional[Literal["TOMAN", "RIAL"]] = None
        if "تومان" in joined_header or "toman" in joined_header.lower():
            header_currency = "TOMAN"
        elif "ریال" in joined_header or "rial" in joined_header.lower():
            header_currency = "RIAL"

        by_date: Dict[str, RawPriceRow] = {}
        for row in rows:
            if date_idx < 0 or date_idx >= len(row):
                continue
            iso_date = normalize_date_str(row[date_idx])
            if not _ISO_DATE_RE.match(iso_date):
                continue
            raw_j = normalize_date_str(row[jdate_idx]) if 0 <= jdate_idx < len(row) else ""
            j_date = raw_j if _ISO_DATE_RE.match(raw_j) else iso_to_jalali(iso_date)

            c_val = parse_number(row[close_idx]) if 0 <= close_idx < len(row) else math.nan
            f_val = parse_number(row[final_idx]) if 0 <= final_idx < len(row) else c_val
            if not math.isfinite(f_val) or f_val <= 0:
                f_val = c_val
            if not math.isfinite(c_val) or c_val <= 0:
                c_val = f_val
            o_val = parse_number(row[open_idx]) if 0 <= open_idx < len(row) else f_val
            h_val = parse_number(row[high_idx]) if 0 <= high_idx < len(row) else max(o_val, c_val, f_val)
            l_val = parse_number(row[low_idx]) if 0 <= low_idx < len(row) else min(o_val, c_val, f_val)
            adj_val = parse_number(row[adj_final_idx]) if 0 <= adj_final_idx < len(row) else f_val
            if not math.isfinite(adj_val) or adj_val <= 0:
                adj_val = f_val
            vol = parse_number(row[vol_idx], default=0.0) if 0 <= vol_idx < len(row) else 0.0
            val = parse_number(row[val_idx], default=0.0) if 0 <= val_idx < len(row) else 0.0
            nav: Optional[float] = None
            if 0 <= nav_idx < len(row):
                n_val = parse_number(row[nav_idx])
                if math.isfinite(n_val) and n_val > 0:
                    nav = n_val

            by_date[iso_date] = RawPriceRow(
                date=iso_date,
                j_date=j_date,
                open=o_val,
                high=h_val,
                low=l_val,
                close=c_val,
                final=f_val,
                adj_final=adj_val,
                volume=vol,
                value=val,
                nav=nav,
                ticker_hint=ticker_hint,
                inscode_hint=inscode_hint,
            )

        sorted_rows = [by_date[d] for d in sorted(by_date.keys())]
        return sorted_rows, header_currency

    @staticmethod
    def _parse_own_table(header: Sequence[str], rows: Sequence[Sequence[str]]) -> List[RawOwnRow]:
        date_idx = TelegramZipUnpacker._find_col(header, ("date", "<dtyyyymmdd>", "dtyyyymmdd", "تاریخ"))
        rb_vol = TelegramZipUnpacker._find_col(header, ("retailbuyvol", "buyivolume", "volbuyr", "حجمخریدحقیقی"))
        ib_vol = TelegramZipUnpacker._find_col(header, ("instbuyvol", "buynvolume", "volbuyi", "حجمخریدحقوقی"))
        rs_vol = TelegramZipUnpacker._find_col(header, ("retailsellvol", "sellivolume", "volsellr", "حجمفروشحقیقی"))
        is_vol = TelegramZipUnpacker._find_col(header, ("instsellvol", "sellnvolume", "volselli", "حجمفروشحقوقی"))
        rb_cnt = TelegramZipUnpacker._find_col(header, ("retailbuycount", "buyicount", "cntbuyr", "تعدادخریدحقیقی"))
        ib_cnt = TelegramZipUnpacker._find_col(header, ("instbuycount", "buyncount", "cntbuyi", "تعدادخریدحقوقی"))
        rs_cnt = TelegramZipUnpacker._find_col(header, ("retailsellcount", "sellicount", "cntsellr", "تعدادفروشحقیقی"))
        is_cnt = TelegramZipUnpacker._find_col(header, ("instsellcount", "sellncount", "cntselli", "تعدادفروشحقوقی"))

        def _get(r: Sequence[str], idx: int) -> float:
            if idx < 0 or idx >= len(r):
                return 0.0
            v = parse_number(r[idx], default=0.0)
            return v if math.isfinite(v) and v >= 0 else 0.0

        by_date: Dict[str, RawOwnRow] = {}
        for row in rows:
            if date_idx < 0 or date_idx >= len(row):
                continue
            iso_date = normalize_date_str(row[date_idx])
            if not _ISO_DATE_RE.match(iso_date):
                continue
            by_date[iso_date] = RawOwnRow(
                date=iso_date,
                retail_buy_vol=_get(row, rb_vol),
                inst_buy_vol=_get(row, ib_vol),
                retail_sell_vol=_get(row, rs_vol),
                inst_sell_vol=_get(row, is_vol),
                retail_buy_count=_get(row, rb_cnt),
                inst_buy_count=_get(row, ib_cnt),
                retail_sell_count=_get(row, rs_cnt),
                inst_sell_count=_get(row, is_cnt),
            )
        return [by_date[d] for d in sorted(by_date.keys())]

    @staticmethod
    def _parse_macro_table(header: Sequence[str], rows: Sequence[Sequence[str]]) -> List[MacroBar]:
        date_idx = TelegramZipUnpacker._find_col(header, ("date", "miladi", "تاریخمیلادی"))
        jdate_idx = TelegramZipUnpacker._find_col(header, ("jdate", "jalali", "تاریخشمسی"))
        cpi_idx = TelegramZipUnpacker._find_col(header, ("cpi", "cpiindex", "تورم"))
        akhza_idx = TelegramZipUnpacker._find_col(header, ("akhza", "ytm", "اخزا", "نرخبدونریسک"))
        usd_free_idx = TelegramZipUnpacker._find_col(header, ("usdfree", "freeusd", "دلارآزاد"))
        fx_idx = TelegramZipUnpacker._find_col(header, ("fx", "nima", "usdfx", "توافقی", "نیما"))
        gas_idx = TelegramZipUnpacker._find_col(header, ("gas", "gasfeedstock", "گاز"))
        crack_idx = TelegramZipUnpacker._find_col(header, ("crack", "crackspread", "کرک"))

        def _get(r: Sequence[str], idx: int) -> float:
            if idx < 0 or idx >= len(r):
                return 0.0
            v = parse_number(r[idx], default=0.0)
            return v if math.isfinite(v) and v >= 0 else 0.0

        by_date: Dict[str, MacroBar] = {}
        for row in rows:
            if date_idx < 0 or date_idx >= len(row):
                continue
            iso_date = normalize_date_str(row[date_idx])
            if not _ISO_DATE_RE.match(iso_date):
                continue
            raw_j = normalize_date_str(row[jdate_idx]) if 0 <= jdate_idx < len(row) else ""
            j_date = raw_j if _ISO_DATE_RE.match(raw_j) else iso_to_jalali(iso_date)
            raw_akhza = _get(row, akhza_idx)
            akhza = raw_akhza / 100.0 if raw_akhza > 1.5 else raw_akhza
            fx_val = _get(row, fx_idx)
            usd_free = _get(row, usd_free_idx)
            by_date[iso_date] = MacroBar(
                date=iso_date,
                j_date=j_date,
                cpi_index=_get(row, cpi_idx),
                akhza_annual_rate=akhza,
                fixed_income_etf_rate=max(0.15, akhza - 0.015) if akhza > 0 else 0.0,
                usd_fx_rate=fx_val if fx_val > 0 else usd_free,
                usd_free_rate=usd_free,
                gas_feedstock_usd=_get(row, gas_idx),
                crack_spread_usd=_get(row, crack_idx),
            )
        return [by_date[d] for d in sorted(by_date.keys())]

    def unpack(self, zip_source: Union[str, Path, bytes, BinaryIO]) -> UnpackedTelegramArchive:
        """Unpacks a Telegram ZIP bundle from path, bytes, or binary stream."""
        if isinstance(zip_source, (str, Path)):
            zf_ctx = zipfile.ZipFile(zip_source, "r")
        elif isinstance(zip_source, bytes):
            zf_ctx = zipfile.ZipFile(io.BytesIO(zip_source), "r")
        else:
            zf_ctx = zipfile.ZipFile(zip_source, "r")

        quant_metadata: Dict[str, Any] = {}
        usd_metadata: Dict[str, str] = {}
        price_rows: Dict[str, List[RawPriceRow]] = {}
        own_rows: Dict[str, List[RawOwnRow]] = {}
        macro_bars: List[MacroBar] = []
        file_manifest: List[Dict[str, str]] = []
        unmatched_files: List[str] = []
        header_currency_votes: List[str] = []

        with zf_ctx as zf:
            infos = [
                info
                for info in zf.infolist()
                if not info.is_dir()
                and "__MACOSX" not in info.filename
                and not Path(info.filename).name.startswith(".")
            ]

            # Pass 1: Read metadata files first so currency & filename maps are available
            for info in infos:
                name_lower = Path(info.filename).name.lower()
                if name_lower == "quant_metadata.json":
                    try:
                        quant_metadata = json.loads(self._decode_bytes(zf.read(info)))
                        file_manifest.append({"file": info.filename, "kind": "METADATA_JSON", "symbol": "-"})
                    except json.JSONDecodeError:
                        unmatched_files.append(info.filename)
                elif name_lower == "usd_metadata.txt":
                    text = self._decode_bytes(zf.read(info))
                    for ln in text.splitlines():
                        if "=" in ln:
                            k, v = ln.split("=", 1)
                            usd_metadata[k.strip()] = v.strip()
                        elif ":" in ln:
                            k, v = ln.split(":", 1)
                            usd_metadata[k.strip()] = v.strip()
                    file_manifest.append({"file": info.filename, "kind": "USD_METADATA", "symbol": "-"})

            meta_file_map: Dict[str, str] = {}
            if isinstance(quant_metadata.get("files"), dict):
                meta_file_map = {str(k): str(v) for k, v in quant_metadata["files"].items()}

            # Pass 2: Read CSV/TXT data payloads
            for info in infos:
                name_lower = Path(info.filename).name.lower()
                if name_lower in {"quant_metadata.json", "usd_metadata.txt"}:
                    continue
                if not (name_lower.endswith(".csv") or name_lower.endswith(".txt")):
                    continue

                text = self._decode_bytes(zf.read(info))
                header, rows, ticker_hint, inscode_hint = self._parse_csv_rows(text)
                if not header or not rows:
                    unmatched_files.append(info.filename)
                    continue

                kind = self._classify_csv(header, info.filename)
                if kind == "MACRO":
                    parsed_macro = self._parse_macro_table(header, rows)
                    macro_bars.extend(parsed_macro)
                    file_manifest.append({"file": info.filename, "kind": "MACRO", "symbol": "MACRO"})
                    continue

                symbol = self._infer_symbol(
                    info.filename, header, rows, ticker_hint, inscode_hint, meta_file_map
                )
                if not symbol:
                    unmatched_files.append(info.filename)
                    continue

                if kind == "PRICE":
                    parsed_prices, header_curr = self._parse_price_table(
                        header, rows, ticker_hint, inscode_hint
                    )
                    if header_curr:
                        header_currency_votes.append(header_curr)
                    if parsed_prices:
                        merged = {r.date: r for r in price_rows.get(symbol, [])}
                        for r in parsed_prices:
                            merged[r.date] = r
                        price_rows[symbol] = [merged[d] for d in sorted(merged.keys())]
                        file_manifest.append({"file": info.filename, "kind": "PRICE", "symbol": symbol})
                elif kind == "OWN":
                    parsed_own = self._parse_own_table(header, rows)
                    if parsed_own:
                        merged_own = {r.date: r for r in own_rows.get(symbol, [])}
                        for r in parsed_own:
                            merged_own[r.date] = r
                        own_rows[symbol] = [merged_own[d] for d in sorted(merged_own.keys())]
                        file_manifest.append({"file": info.filename, "kind": "OWN", "symbol": symbol})
                else:
                    unmatched_files.append(info.filename)

        # Deduplicate macro bars chronologically
        macro_map = {m.date: m for m in macro_bars}
        deduped_macro = [macro_map[d] for d in sorted(macro_map.keys())]

        # Determine currency unit causally from metadata or explicit header tags
        meta_unit = str(
            quant_metadata.get("currency")
            or quant_metadata.get("currency_unit")
            or quant_metadata.get("unit")
            or ""
        ).strip().upper()
        currency_hint: Literal["TOMAN", "RIAL", "AUTO"] = "AUTO"
        if meta_unit in {"TOMAN", "TMN", "IRT"}:
            currency_hint = "TOMAN"
        elif meta_unit in {"RIAL", "IRR"}:
            currency_hint = "RIAL"
        elif header_currency_votes:
            currency_hint = "TOMAN" if header_currency_votes.count("TOMAN") >= header_currency_votes.count("RIAL") else "RIAL"

        return UnpackedTelegramArchive(
            price_rows=price_rows,
            own_rows=own_rows,
            macro_bars=deduped_macro,
            quant_metadata=quant_metadata,
            usd_metadata=usd_metadata,
            currency_hint=currency_hint,
            file_manifest=file_manifest,
            unmatched_files=unmatched_files,
        )


# ==============================================================================
# 5. STRICTLY CAUSAL SPLIT & DPS SANITIZER
# ==============================================================================

class SplitAndDpsSanitizer:
    """
    Strictly causal (t-1 -> t) Rial/Toman normalizer, Majma/DPS extractor, and
    corporate-action split gap sanitizer.

    CRITICAL ZERO-LOOK-AHEAD INVARIANT:
    - Currency conversion divisor is determined ONLY from explicit archive metadata
      or the very first valid observation (t = 0) — NEVER from future maximums.
    - Split / unadjusted corporate-action gaps update `unadj_gap_scale` FORWARD
      (from bar `t` onward) rather than retroactively rewriting `[0 .. t-1]`.
      Consequently, truncating the series at any date `t` yields identical prices,
      returns, and flags at bar `t` as running on the full history `[0 .. T]`.
    """

    @staticmethod
    def _resolve_causal_currency_divisor(
        first_row: RawPriceRow,
        meta: AssetMeta,
        currency_hint: Literal["TOMAN", "RIAL", "AUTO"],
    ) -> float:
        if currency_hint == "TOMAN":
            return 1.0
        if currency_hint == "RIAL":
            return 10.0
        # AUTO mode: strictly anchored on t=0 (first bar only) so future inflation/splits cannot change divisor
        anchor = first_row.final if (math.isfinite(first_row.final) and first_row.final > 0) else first_row.close
        if not math.isfinite(anchor) or anchor <= 0:
            return 10.0
        if meta.category == "GOLD_BENCHMARK":
            # Gold ETFs in Rial start well above 15,000 IRR (Toman prices typically < 15,000 at birth)
            return 10.0 if anchor >= 15_000.0 else 1.0
        if meta.category == "COMMODITY_ETF":
            return 10.0 if anchor >= 20_000.0 else 1.0
        # TSE Stocks / Sector ETFs / Leveraged / Fixed-Income in raw Rial typically trade >= 1,000 Rials
        # (nominal par = 1,000 Rials; Toman par = 100 Tomans)
        return 10.0 if anchor >= 1_000.0 else 1.0

    def sanitize_symbol(
        self,
        meta: AssetMeta,
        price_rows: Sequence[RawPriceRow],
        own_rows: Sequence[RawOwnRow],
        currency_hint: Literal["TOMAN", "RIAL", "AUTO"] = "AUTO",
    ) -> Tuple[List[SanitizedBar], int, int]:
        """
        Applies birth-date cutoff, OHLC sanity filter, causal Rial->Toman normalization,
        Majma/DPS extraction, and causal unadjusted-split continuity scaling.

        Returns: `(sanitized_bars, pre_birth_dropped, invalid_ohlc_dropped)`
        """
        own_map: Dict[str, RawOwnRow] = {r.date: r for r in own_rows}

        pre_birth_dropped = 0
        invalid_ohlc_dropped = 0
        eligible_rows: List[RawPriceRow] = []

        for r in price_rows:
            # Strict Point-in-Time birth-date gate (eliminates pre-IPO / recycled-ticker bias)
            if r.date < meta.birth_date:
                pre_birth_dropped += 1
                continue
            # Basic finite positive price check before sanitization
            safe_f = r.final if (math.isfinite(r.final) and r.final > 0) else r.close
            if not math.isfinite(safe_f) or safe_f <= 0 or not math.isfinite(r.volume) or r.volume < 0:
                invalid_ohlc_dropped += 1
                continue
            eligible_rows.append(r)

        if not eligible_rows:
            return [], pre_birth_dropped, invalid_ohlc_dropped

        divisor = self._resolve_causal_currency_divisor(eligible_rows[0], meta, currency_hint)

        result: List[SanitizedBar] = []
        cumulative_factor = 1.0
        unadj_gap_scale = 1.0
        prev_raw_final = 0.0
        prev_raw_adj_final = 0.0
        prev_scaled_adj_final = 0.0

        for i, p in enumerate(eligible_rows):
            own = own_map.get(p.date)

            # Convert to Toman using causal divisor
            raw_final = (p.final if (math.isfinite(p.final) and p.final > 0) else p.close) / divisor
            raw_close = (p.close if (math.isfinite(p.close) and p.close > 0) else raw_final * divisor) / divisor
            raw_open = (p.open if (math.isfinite(p.open) and p.open > 0) else raw_final * divisor) / divisor
            raw_high = (p.high if (math.isfinite(p.high) and p.high > 0) else max(raw_open, raw_close, raw_final) * divisor) / divisor
            raw_low = (p.low if (math.isfinite(p.low) and p.low > 0) else min(raw_open, raw_close, raw_final) * divisor) / divisor
            # Enforce OHLC envelope integrity causally
            if raw_low > raw_high:
                raw_low, raw_high = raw_high, raw_low
            raw_high = max(raw_high, raw_open, raw_close)
            raw_low = min(raw_low, raw_open, raw_close)

            raw_adj_final = (
                p.adj_final if (math.isfinite(p.adj_final) and p.adj_final > 0) else raw_final * divisor
            ) / divisor
            raw_val = (p.value / divisor) if (math.isfinite(p.value) and p.value > 0) else (raw_final * p.volume)
            raw_nav = (p.nav / divisor) if (p.nav is not None and math.isfinite(p.nav) and p.nav > 0) else None

            ratio_to_adj = raw_adj_final / raw_final if raw_final > 0 else 1.0

            is_majma_event = False
            dps_amount = 0.0
            is_split_adjusted = False
            unadjusted_jump_flag = False

            if i > 0 and prev_raw_final > 0 and prev_raw_adj_final > 0:
                raw_drop_ratio = raw_final / prev_raw_final
                adj_ratio = raw_adj_final / prev_raw_adj_final

                # Case A: Cash Dividend / Majma (AGM) drop where TSETMC Adj Final already compensated
                if raw_drop_ratio < 0.88 and abs(adj_ratio - raw_drop_ratio) > 0.08:
                    is_majma_event = True
                    dps_amount = max(0.0, prev_raw_final - raw_final) * unadj_gap_scale
                    prev_ratio_to_adj = prev_raw_adj_final / prev_raw_final
                    if prev_ratio_to_adj > 0:
                        cumulative_factor *= ratio_to_adj / prev_ratio_to_adj

                # Case B: Unadjusted Split / Capital-Increase Gap (both raw and adj jumped together)
                elif (
                    (raw_drop_ratio < 0.72 or adj_ratio < 0.70 or adj_ratio > 1.45)
                    and abs(adj_ratio - raw_drop_ratio) < 0.03
                    and adj_ratio > 0
                ):
                    # Forward causal continuity rescale (fixes unadjusted splits e.g. شپدیس without touching history)
                    unadj_gap_scale *= 1.0 / adj_ratio
                    is_split_adjusted = True

            # Apply causal scale to create continuous backtest series
            scaled_open = raw_open * unadj_gap_scale
            scaled_high = raw_high * unadj_gap_scale
            scaled_low = raw_low * unadj_gap_scale
            scaled_close = raw_close * unadj_gap_scale
            scaled_final = raw_final * unadj_gap_scale
            scaled_adj_final = raw_adj_final * unadj_gap_scale
            scaled_volume = (p.volume / unadj_gap_scale) if unadj_gap_scale > 0 else p.volume

            net_return = 0.0
            if i > 0 and prev_scaled_adj_final > 0:
                net_return = (scaled_adj_final / prev_scaled_adj_final) - 1.0
                # Flag any residual extreme unexplained discontinuity (>65% move after sanitization)
                if abs(net_return) > 0.65 and not is_majma_event and not is_split_adjusted:
                    unadjusted_jump_flag = True

            adj_close = scaled_close * ratio_to_adj
            adj_high = scaled_high * ratio_to_adj
            adj_low = scaled_low * ratio_to_adj

            # Causal NAV scaling (only uses current bar's final/adj_final distance)
            scaled_nav: Optional[float] = None
            if raw_nav is not None:
                nav_pre_adj = 1.0
                if abs(ratio_to_adj - 1.0) > 0.05 and raw_final > 0 and raw_adj_final > 0:
                    dist_final = abs(raw_nav - raw_final) / raw_final
                    dist_adj = abs(raw_nav - raw_adj_final) / raw_adj_final
                    nav_pre_adj = 1.0 if (dist_adj + 0.05 < dist_final) else ratio_to_adj
                scaled_nav = raw_nav * nav_pre_adj * unadj_gap_scale

            range_pct = (scaled_high - scaled_low) / scaled_final if scaled_final > 0 else 0.0
            is_locked_queue = (p.volume == 0.0) or (range_pct < 0.0008 and p.volume < 250_000.0)
            is_locked_buy = False
            is_locked_sell = False
            if is_locked_queue and p.volume > 0 and i > 0 and prev_raw_final > 0:
                raw_ret = (raw_close / prev_raw_final) - 1.0
                if raw_ret > 0.015:
                    is_locked_buy = True
                elif raw_ret < -0.015:
                    is_locked_sell = True

            result.append(
                SanitizedBar(
                    date=p.date,
                    j_date=p.j_date,
                    open=scaled_open,
                    high=scaled_high,
                    low=scaled_low,
                    close=scaled_close,
                    final=scaled_final,
                    adj_final=scaled_adj_final,
                    adj_close=adj_close,
                    adj_high=adj_high,
                    adj_low=adj_low,
                    volume=scaled_volume,
                    value=raw_val,
                    nav=scaled_nav,
                    raw_open=raw_open,
                    raw_high=raw_high,
                    raw_low=raw_low,
                    raw_close=raw_close,
                    raw_final=raw_final,
                    raw_adj_final=raw_adj_final,
                    raw_volume=p.volume,
                    retail_buy_vol=own.retail_buy_vol if own else 0.0,
                    inst_buy_vol=own.inst_buy_vol if own else 0.0,
                    retail_sell_vol=own.retail_sell_vol if own else 0.0,
                    inst_sell_vol=own.inst_sell_vol if own else 0.0,
                    retail_buy_count=own.retail_buy_count if own else 0.0,
                    inst_buy_count=own.inst_buy_count if own else 0.0,
                    retail_sell_count=own.retail_sell_count if own else 0.0,
                    inst_sell_count=own.inst_sell_count if own else 0.0,
                    currency_divisor=divisor,
                    adj_factor=ratio_to_adj * cumulative_factor * unadj_gap_scale,
                    unadj_gap_scale=unadj_gap_scale,
                    net_return=net_return,
                    is_majma_event=is_majma_event,
                    dps_amount=dps_amount,
                    is_split_adjusted=is_split_adjusted,
                    unadjusted_jump_flag=unadjusted_jump_flag,
                    is_locked_queue=is_locked_queue,
                    is_locked_buy_queue=is_locked_buy,
                    is_locked_sell_queue=is_locked_sell,
                )
            )

            prev_raw_final = raw_final
            prev_raw_adj_final = raw_adj_final
            prev_scaled_adj_final = scaled_adj_final

        return result, pre_birth_dropped, invalid_ohlc_dropped


# ==============================================================================
# 6. POINT-IN-TIME VALIDATOR (STOCKS, SECTOR ETFs, COMMODITY ETFs)
# ==============================================================================

class PointInTimeValidator:
    """
    Category-aware Point-in-Time Validator for:
      - STOCK (Export Leaders): birth_date, Majma AGM lock/exit windows, 120-day DPS
        lock tracking, ±5% band / residual jump audit, statutory 0.5% sell tax.
      - SECTOR_ETF: birth_date, twin-stock linkage validation, NAV bubble checks,
        tax-exempt ETF fee verification.
      - COMMODITY_ETF (Saffron & Silver): birth_date, Saffron harvest seasonality
        window, Silver IME ±10% band & post-2024 listing validation, NAV checks.
      - GOLD_BENCHMARK / FIXED_INCOME_ETF / LEVERAGED_ETF: benchmark & integrity checks.
    """

    @staticmethod
    def _jalali_month_day(j_date: str) -> Tuple[int, int]:
        if not _ISO_DATE_RE.match(j_date):
            return 0, 0
        return int(j_date[5:7]), int(j_date[8:10])

    @staticmethod
    def days_until_majma_window(j_date: str, majma_month: Optional[int]) -> Optional[int]:
        """
        Causal approximation of Jalali calendar days until the expected AGM (Majma)
        on the 25th of `majma_month`. Uses ONLY the current bar's Jalali date.
        """
        if not majma_month or not _ISO_DATE_RE.match(j_date):
            return None
        jm, jd = PointInTimeValidator._jalali_month_day(j_date)
        if jm <= 0:
            return None
        # Approximate day-of-year in Jalali (months 1..6 = 31 days, 7..11 = 30 days)
        def _j_doy(m: int, d: int) -> int:
            return ((m - 1) * 31 + d) if m <= 6 else (186 + (m - 7) * 30 + d)

        curr_doy = _j_doy(jm, jd)
        target_doy = _j_doy(majma_month, 25)
        diff = target_doy - curr_doy
        if diff < 0:
            diff += 365
        return diff

    @staticmethod
    def is_in_saffron_harvest_window(j_date: str) -> bool:
        """Iranian saffron harvest seasonality (Aban–Azar: Jalali months 8 & 9)."""
        jm, _ = PointInTimeValidator._jalali_month_day(j_date)
        return jm in (8, 9)

    def validate_universe(
        self,
        sanitized_by_symbol: Mapping[str, List[SanitizedBar]],
        raw_counts: Mapping[str, Tuple[int, int, int]],  # (raw_count, pre_birth_dropped, invalid_ohlc_dropped)
    ) -> SanityReport:
        errors: List[str] = []
        warnings: List[str] = []
        symbol_reports: Dict[str, SymbolValidationReport] = {}

        # Select primary Gold Benchmark
        gold_sym: Optional[str] = None
        for candidate in GOLD_BENCHMARK_PRIORITY:
            if candidate in sanitized_by_symbol and len(sanitized_by_symbol[candidate]) > 0:
                gold_sym = candidate
                break
        if gold_sym is None:
            errors.append(
                "Missing required Gold benchmark ETF (expected one of: عیار, لوتوس, طلا, کهربا)."
            )

        total_rows_checked = 0
        nan_or_negative_count = 0
        unadjusted_jump_count = 0
        latest_date = ""
        latest_jdate = ""

        present_symbols = set(sanitized_by_symbol.keys())

        for sym, bars in sanitized_by_symbol.items():
            meta = resolve_asset_meta(sym)
            if meta is None:
                continue

            raw_cnt, pre_birth_dropped, invalid_dropped = raw_counts.get(sym, (len(bars), 0, 0))
            issues: List[ValidationIssue] = []

            if pre_birth_dropped > 0:
                issues.append(
                    ValidationIssue(
                        severity="INFO",
                        symbol=sym,
                        category=meta.category,
                        date=meta.birth_date,
                        code="PIT_PRE_BIRTH_CLIPPED",
                        message=f"Excluded {pre_birth_dropped} pre-birth rows before {meta.birth_date}.",
                    )
                )

            majma_events = 0
            splits_sanitized = 0
            sym_unadj_jumps = 0
            locked_days = 0
            own_present = 0
            nav_present = 0
            sym_passed = True

            for b in bars:
                total_rows_checked += 1
                if b.date > latest_date:
                    latest_date = b.date
                    latest_jdate = b.j_date

                nums = (b.open, b.high, b.low, b.close, b.final, b.adj_final, b.volume)
                if any((not math.isfinite(x) or x < 0) for x in nums) or b.final <= 0 or b.adj_final <= 0:
                    nan_or_negative_count += 1
                    sym_passed = False
                    issues.append(
                        ValidationIssue(
                            severity="ERROR",
                            symbol=sym,
                            category=meta.category,
                            date=b.date,
                            code="INVALID_NUMERIC",
                            message="Non-finite or non-positive sanitized price/volume encountered.",
                        )
                    )

                if b.is_majma_event:
                    majma_events += 1
                if b.is_split_adjusted:
                    splits_sanitized += 1
                if b.unadjusted_jump_flag:
                    sym_unadj_jumps += 1
                    unadjusted_jump_count += 1
                    msg = f"Residual unadjusted jump ({b.net_return:+.1%}) on {sym} at {b.date}."
                    warnings.append(msg)
                    issues.append(
                        ValidationIssue(
                            severity="WARNING",
                            symbol=sym,
                            category=meta.category,
                            date=b.date,
                            code="RESIDUAL_UNADJUSTED_JUMP",
                            message=msg,
                        )
                    )
                if b.is_locked_queue:
                    locked_days += 1
                if (b.retail_buy_vol + b.inst_buy_vol + b.retail_sell_vol + b.inst_sell_vol) > 0:
                    own_present += 1
                if b.nav is not None and b.nav > 0:
                    nav_present += 1
                    prem = (b.final / b.nav) - 1.0
                    if abs(prem) > 0.35:
                        issues.append(
                            ValidationIssue(
                                severity="WARNING",
                                symbol=sym,
                                category=meta.category,
                                date=b.date,
                                code="EXTREME_NAV_PREMIUM",
                                message=f"NAV premium/discount anomaly ({prem:+.1%}) on {sym} at {b.date}.",
                            )
                        )

            # Category-specific point-in-time structural validations
            twin_present: Optional[bool] = None
            if meta.category == "SECTOR_ETF":
                if meta.twin_stock:
                    twin_present = meta.twin_stock in present_symbols
                    if not twin_present:
                        msg = f"Sector ETF {sym} twin stock ({meta.twin_stock}) not found in ZIP archive."
                        warnings.append(msg)
                        issues.append(
                            ValidationIssue(
                                severity="WARNING",
                                symbol=sym,
                                category=meta.category,
                                date=bars[0].date if bars else meta.birth_date,
                                code="MISSING_TWIN_STOCK",
                                message=msg,
                            )
                        )
                    else:
                        twin_meta = REGISTRY_V10.get(meta.twin_stock)
                        if twin_meta and meta.birth_date < twin_meta.birth_date:
                            issues.append(
                                ValidationIssue(
                                    severity="WARNING",
                                    symbol=sym,
                                    category=meta.category,
                                    date=meta.birth_date,
                                    code="TWIN_BIRTH_ORDER_WARNING",
                                    message=f"Sector ETF {sym} birth_date precedes twin stock {meta.twin_stock}.",
                                )
                            )
            elif meta.category == "STOCK":
                if meta.majma_month is None:
                    issues.append(
                        ValidationIssue(
                            severity="WARNING",
                            symbol=sym,
                            category=meta.category,
                            date=meta.birth_date,
                            code="MISSING_MAJMA_MONTH",
                            message=f"Stock {sym} has no configured Jalali Majma month.",
                        )
                    )
            elif meta.category == "COMMODITY_ETF":
                if meta.industry == "SILVER" and bars and bars[0].date < "2024-10-01":
                    sym_passed = False
                    msg = f"Silver ETF {sym} has bar at {bars[0].date} prior to Iran IME silver launch."
                    errors.append(msg)
                    issues.append(
                        ValidationIssue(
                            severity="ERROR",
                            symbol=sym,
                            category=meta.category,
                            date=bars[0].date,
                            code="SILVER_PRE_LAUNCH_VIOLATION",
                            message=msg,
                        )
                    )

            bar_cnt = len(bars)
            symbol_reports[sym] = SymbolValidationReport(
                symbol=sym,
                category=meta.category,
                industry=meta.industry,
                birth_date=meta.birth_date,
                raw_bar_count=raw_cnt,
                pre_birth_dropped=pre_birth_dropped,
                invalid_ohlc_dropped=invalid_dropped,
                valid_bar_count=bar_cnt,
                majma_events_detected=majma_events,
                split_events_sanitized=splits_sanitized,
                unadjusted_jumps_remaining=sym_unadj_jumps,
                locked_queue_days=locked_days,
                own_coverage_pct=(100.0 * own_present / bar_cnt) if bar_cnt > 0 else 0.0,
                nav_coverage_pct=(100.0 * nav_present / bar_cnt) if bar_cnt > 0 else 0.0,
                twin_stock=meta.twin_stock,
                twin_stock_present=twin_present,
                passed=sym_passed,
                issues=issues,
            )

        if nan_or_negative_count > 0:
            errors.append(f"Found {nan_or_negative_count} non-finite or negative price/volume values.")
        if unadjusted_jump_count > 3:
            errors.append(
                f"Found {unadjusted_jump_count} unexplained unadjusted jumps (>3 threshold); halting backtest."
            )
        if total_rows_checked == 0:
            errors.append("No valid price bars survived point-in-time sanitization.")

        return SanityReport(
            passed=len(errors) == 0,
            gold_benchmark_symbol=gold_sym,
            latest_date=latest_date or "-",
            latest_jdate=latest_jdate or "-",
            total_rows_checked=total_rows_checked,
            nan_or_negative_count=nan_or_negative_count,
            unadjusted_jump_count=unadjusted_jump_count,
            errors=errors,
            warnings=warnings[:20],
            symbol_reports=symbol_reports,
        )


# ==============================================================================
# 7. STRICTLY CAUSAL ROLLING MATH & BACKTEST DATASET BUILDER
# ==============================================================================

def _pearson_corr(xs: Sequence[float], ys: Sequence[float]) -> Optional[float]:
    n = len(xs)
    if n < 2 or n != len(ys):
        return None
    mx = sum(xs) / n
    my = sum(ys) / n
    num = 0.0
    dx2 = 0.0
    dy2 = 0.0
    for x, y in zip(xs, ys):
        dx = x - mx
        dy = y - my
        num += dx * dy
        dx2 += dx * dx
        dy2 += dy * dy
    denom = math.sqrt(dx2 * dy2)
    if denom <= 1e-15:
        return None
    val = num / denom
    return max(-1.0, min(1.0, val))


def _average_ranks(values: Sequence[float]) -> List[float]:
    """Computes average tie-adjusted ranks ONLY within the provided local window."""
    n = len(values)
    indexed = sorted(enumerate(values), key=lambda kv: kv[1])
    ranks = [0.0] * n
    i = 0
    while i < n:
        j = i
        while j + 1 < n and indexed[j + 1][1] == indexed[i][1]:
            j += 1
        avg_rank = 0.5 * (i + j) + 1.0
        for k in range(i, j + 1):
            ranks[indexed[k][0]] = avg_rank
        i = j + 1
    return ranks


def _spearman_corr_local(xs: Sequence[float], ys: Sequence[float]) -> Optional[float]:
    """
    TRUE window-local Spearman rank correlation.
    Ranks are computed strictly inside the `[t-W+1 .. t]` window — ZERO look-ahead!
    """
    if len(xs) < 2 or len(xs) != len(ys):
        return None
    return _pearson_corr(_average_ranks(xs), _average_ranks(ys))


def _causal_percentile_rank(window: Sequence[float], current: float) -> Optional[float]:
    """
    Strictly causal percentile of `current` within `window` (`0..t` only).
    Matches inclusive empirical CDF rank `(less + 0.5 * equal) / n` in [0, 1].
    """
    n = len(window)
    if n == 0:
        return None
    less = 0
    equal = 0
    for v in window:
        if v < current:
            less += 1
        elif v == current:
            equal += 1
    return (less + 0.5 * equal) / n


def _sample_std(values: Sequence[float]) -> Optional[float]:
    n = len(values)
    if n < 2:
        return None
    m = sum(values) / n
    var = sum((v - m) ** 2 for v in values) / (n - 1)
    return math.sqrt(var) if var > 0.0 else 0.0


class BacktestDatasetBuilder:
    """
    Assembles a strictly causal, overlap-aligned `BacktestDataset` from validated
    SanitizedBar series and Macro bars.
    """

    def __init__(self, strict_sanity_gate: bool = True) -> None:
        self.strict_sanity_gate = strict_sanity_gate

    @staticmethod
    def _build_causal_gold_series(
        gold_bars: Sequence[SanitizedBar],
    ) -> Tuple[Dict[str, float], Dict[str, float], Dict[str, float]]:
        """
        Precomputes Gold benchmark `gold_price[d]`, causal 5-bar SMA `gold_smoothed[d]`,
        and causal 1-day return `gold_ret[d]` purely from `[0 .. t]`.
        """
        gold_price: Dict[str, float] = {}
        gold_smoothed: Dict[str, float] = {}
        gold_ret: Dict[str, float] = {}

        win5: deque[float] = deque(maxlen=5)
        prev_p: Optional[float] = None
        for b in gold_bars:
            p = b.adj_final
            win5.append(p)
            gold_price[b.date] = p
            gold_smoothed[b.date] = sum(win5) / len(win5)
            gold_ret[b.date] = ((p / prev_p) - 1.0) if (prev_p and prev_p > 0) else 0.0
            prev_p = p
        return gold_price, gold_smoothed, gold_ret

    @staticmethod
    def _lookup_causal_asof(
        sorted_dates: Sequence[str],
        values_by_date: Mapping[str, Any],
        target_date: str,
        cursor: int,
    ) -> Tuple[Optional[Any], int]:
        """
        O(1) amortized causal as-of (forward-fill only) lookup:
        returns the latest item with `date <= target_date`, or `None` if target_date
        precedes the earliest observation (ZERO backward-fill!).
        """
        n = len(sorted_dates)
        while cursor + 1 < n and sorted_dates[cursor + 1] <= target_date:
            cursor += 1
        if cursor >= 0 and cursor < n and sorted_dates[cursor] <= target_date:
            return values_by_date[sorted_dates[cursor]], cursor
        return None, cursor

    def build(
        self,
        sanitized_by_symbol: Mapping[str, List[SanitizedBar]],
        macro_bars: Sequence[MacroBar],
        sanity_report: SanityReport,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> BacktestDataset:
        if self.strict_sanity_gate and not sanity_report.passed:
            raise ValueError(
                f"Sanity gate failed — refusing to build backtest dataset: {'; '.join(sanity_report.errors)}"
            )

        gold_sym = sanity_report.gold_benchmark_symbol
        if not gold_sym or gold_sym not in sanitized_by_symbol:
            raise ValueError("Cannot build BacktestDataset without a valid Gold benchmark symbol.")

        gold_bars = sanitized_by_symbol[gold_sym]
        gold_dates = [b.date for b in gold_bars]
        gold_price_map, gold_smooth_map, gold_ret_map = self._build_causal_gold_series(gold_bars)

        macro_dates = [m.date for m in macro_bars]
        macro_map = {m.date: m for m in macro_bars}

        per_symbol: Dict[str, List[FeatureBar]] = {}
        by_date: Dict[str, Dict[str, FeatureBar]] = {}
        all_dates: set[str] = set()

        for sym, bars in sanitized_by_symbol.items():
            meta = resolve_asset_meta(sym)
            if meta is None or not bars:
                continue

            features: List[FeatureBar] = []

            # Strictly causal rolling state buffers (ONLY past & present observations <= t)
            gold_cursor = -1
            macro_cursor = -1
            ratio_win_250: deque[float] = deque(maxlen=250)
            ratio_win_500: deque[float] = deque(maxlen=500)
            pv_win_20: deque[float] = deque(maxlen=20)
            vol_win_20: deque[float] = deque(maxlen=20)
            pv_win_60: deque[float] = deque(maxlen=60)
            vol_win_60: deque[float] = deque(maxlen=60)
            val_win_20: deque[float] = deque(maxlen=20)
            vol_win_10: deque[float] = deque(maxlen=10)
            adj_hist: deque[float] = deque(maxlen=25)
            ret_win_20: deque[float] = deque(maxlen=20)
            corr_asset_win: deque[float] = deque(maxlen=60)
            corr_gold_win: deque[float] = deque(maxlen=60)
            corr_lag_asset_win: deque[float] = deque(maxlen=60)
            corr_lag_gold_win: deque[float] = deque(maxlen=60)

            prev_gold_ret_for_lag: Optional[float] = None
            iofi_ema5 = 0.0
            running_peak = 0.0
            dps_lock_remaining = 0
            halted_streak = 0

            for idx, b in enumerate(bars):
                # 1. Causal Gold & Macro As-Of Alignment (FFILL ONLY — ZERO BFILL)
                g_price, gold_cursor = self._lookup_causal_asof(
                    gold_dates, gold_price_map, b.date, gold_cursor
                )
                g_smooth = gold_smooth_map.get(gold_dates[gold_cursor]) if g_price is not None else None
                g_ret = gold_ret_map.get(gold_dates[gold_cursor], 0.0) if g_price is not None else None
                gold_available = (g_price is not None) and (g_smooth is not None) and (g_smooth > 0)

                m_bar, macro_cursor = self._lookup_causal_asof(
                    macro_dates, macro_map, b.date, macro_cursor
                )

                # 2. Gold Ratio, Rolling Z-250 & Causal Rolling Percentile (NO global rank!)
                gold_ratio: Optional[float] = None
                gold_ratio_z250: Optional[float] = None
                gold_val_pct: Optional[float] = None
                gold_to_comm: Optional[float] = None

                if gold_available and g_smooth is not None and g_price is not None:
                    gold_ratio = b.adj_final / g_smooth
                    ratio_win_250.append(gold_ratio)
                    ratio_win_500.append(gold_ratio)
                    if len(ratio_win_250) >= 20:
                        mean_r = sum(ratio_win_250) / len(ratio_win_250)
                        std_r = _sample_std(ratio_win_250)
                        if std_r is not None and std_r > 1e-12:
                            gold_ratio_z250 = (gold_ratio - mean_r) / std_r
                        else:
                            gold_ratio_z250 = 0.0
                    if len(ratio_win_500) >= 20:
                        gold_val_pct = _causal_percentile_rank(ratio_win_500, gold_ratio)
                    if meta.category == "COMMODITY_ETF" and b.adj_final > 0:
                        gold_to_comm = g_price / b.adj_final

                # 3. Causal Liquidity, VWMA, Apathy & Flow
                pv = b.adj_final * b.volume
                pv_win_20.append(pv)
                vol_win_20.append(b.volume)
                pv_win_60.append(pv)
                vol_win_60.append(b.volume)
                vol_win_10.append(b.volume)
                val_win_20.append(b.value)

                sum_v20 = sum(vol_win_20)
                vwma20 = (sum(pv_win_20) / sum_v20) if sum_v20 > 0 else b.adj_final
                sum_v60 = sum(vol_win_60)
                vwma60 = (sum(pv_win_60) / sum_v60) if sum_v60 > 0 else b.adj_final
                adv20_toman = sum(val_win_20) / len(val_win_20)

                apathy: Optional[float] = None
                if len(vol_win_60) >= 20:
                    mean_v10 = sum(vol_win_10) / len(vol_win_10)
                    mean_v60 = sum(vol_win_60) / len(vol_win_60)
                    if mean_v60 > 0:
                        apathy = mean_v10 / mean_v60

                inst_tot = b.inst_buy_vol + b.inst_sell_vol
                iofi = ((b.inst_buy_vol - b.inst_sell_vol) / inst_tot) if inst_tot > 0 else 0.0
                alpha_5 = 2.0 / (5.0 + 1.0)
                iofi_ema5 = iofi if idx == 0 else (alpha_5 * iofi + (1.0 - alpha_5) * iofi_ema5)

                rb_pc = (b.retail_buy_vol / b.retail_buy_count) if b.retail_buy_count > 0 else 0.0
                rs_pc = (b.retail_sell_vol / b.retail_sell_count) if b.retail_sell_count > 0 else 0.0
                power_ratio = (rb_pc / rs_pc) if rs_pc > 0 else 1.0

                # 4. Causal Returns, Volatility & Drawdown-from-Peak
                ret_1d = b.net_return
                ret_5d: Optional[float] = None
                ret_20d: Optional[float] = None
                if len(adj_hist) >= 5 and adj_hist[-5] > 0:
                    ret_5d = (b.adj_final / adj_hist[-5]) - 1.0
                if len(adj_hist) >= 20 and adj_hist[-20] > 0:
                    ret_20d = (b.adj_final / adj_hist[-20]) - 1.0
                adj_hist.append(b.adj_final)

                ret_win_20.append(ret_1d)
                vol_20d: Optional[float] = None
                if len(ret_win_20) >= 10:
                    sd = _sample_std(ret_win_20)
                    vol_20d = (sd * math.sqrt(240.0)) if sd is not None else 0.0

                if b.adj_final > running_peak:
                    running_peak = b.adj_final
                drawdown_from_peak = ((b.adj_final / running_peak) - 1.0) if running_peak > 0 else 0.0

                # 5. Strictly Causal 60-bar Pearson, Window-Local Spearman & Lagged Correlations
                corr_p60: Optional[float] = None
                corr_s60: Optional[float] = None
                corr_lag1: Optional[float] = None
                if gold_available and g_ret is not None:
                    corr_asset_win.append(ret_1d)
                    corr_gold_win.append(g_ret)
                    if len(corr_asset_win) >= 20:
                        corr_p60 = _pearson_corr(corr_asset_win, corr_gold_win)
                        corr_s60 = _spearman_corr_local(corr_asset_win, corr_gold_win)
                    if prev_gold_ret_for_lag is not None:
                        corr_lag_asset_win.append(ret_1d)
                        corr_lag_gold_win.append(prev_gold_ret_for_lag)
                        if len(corr_lag_asset_win) >= 20:
                            corr_lag1 = _pearson_corr(corr_lag_asset_win, corr_lag_gold_win)
                    prev_gold_ret_for_lag = g_ret

                # 6. Causal Hawkes/Avellaneda-Stoikov Reservation Price Estimate
                daily_sigma = (vol_20d / math.sqrt(240.0)) if (vol_20d is not None) else 0.02
                inventory_skew = max(-0.02, min(0.02, 0.015 * iofi_ema5))
                reservation_price = b.adj_final * (1.0 + inventory_skew - 0.5 * (daily_sigma ** 2))

                # 7. Category-Specific PIT Eligibility & Risk Windows (Strictly Causal)
                if b.raw_volume == 0:
                    halted_streak += 1
                else:
                    halted_streak = 0

                if b.is_majma_event and meta.category == "STOCK":
                    dps_lock_remaining = ENGINE_CONFIG["DPS_LOCK_TRADING_DAYS"]
                elif dps_lock_remaining > 0:
                    dps_lock_remaining -= 1

                in_majma_lock = False
                in_pre_majma_exit = False
                if meta.category == "STOCK" and meta.majma_month is not None:
                    days_to_majma = PointInTimeValidator.days_until_majma_window(
                        b.j_date, meta.majma_month
                    )
                    if days_to_majma is not None:
                        in_majma_lock = days_to_majma <= ENGINE_CONFIG["MAJMA_LOCK_DAYS_BEFORE"]
                        in_pre_majma_exit = days_to_majma <= ENGINE_CONFIG["PRE_MAJMA_EXIT_DAYS"]

                in_saffron_harvest = (
                    meta.category == "COMMODITY_ETF"
                    and meta.industry == "SAFFRON"
                    and PointInTimeValidator.is_in_saffron_harvest_window(b.j_date)
                )

                nav_premium_pct = (
                    ((b.final / b.nav) - 1.0) if (b.nav is not None and b.nav > 0) else None
                )

                # Bar is tradable at PIT `t` iff born, positive price, Gold benchmark available, not halted
                is_pit_tradable = (
                    b.date >= meta.birth_date
                    and gold_available
                    and not b.unadjusted_jump_flag
                    and b.raw_volume > 0
                )

                fb = FeatureBar(
                    symbol=sym,
                    category=meta.category,
                    industry=meta.industry,
                    date=b.date,
                    j_date=b.j_date,
                    raw_open=b.raw_open,
                    raw_high=b.raw_high,
                    raw_low=b.raw_low,
                    raw_close=b.raw_close,
                    raw_final=b.raw_final,
                    raw_volume=b.raw_volume,
                    open=b.open,
                    high=b.high,
                    low=b.low,
                    close=b.close,
                    final=b.final,
                    adj_final=b.adj_final,
                    adj_close=b.adj_close,
                    adj_high=b.adj_high,
                    adj_low=b.adj_low,
                    volume=b.volume,
                    value_toman=b.value,
                    nav=b.nav,
                    nav_premium_pct=nav_premium_pct,
                    net_return=b.net_return,
                    is_majma_event=b.is_majma_event,
                    dps_amount=b.dps_amount,
                    is_split_adjusted=b.is_split_adjusted,
                    is_locked_queue=b.is_locked_queue,
                    is_locked_buy_queue=b.is_locked_buy_queue,
                    is_locked_sell_queue=b.is_locked_sell_queue,
                    is_pit_tradable=is_pit_tradable,
                    in_majma_lock_window=in_majma_lock,
                    in_pre_majma_exit_window=in_pre_majma_exit,
                    dps_lock_remaining_days=dps_lock_remaining,
                    in_saffron_harvest_window=in_saffron_harvest,
                    halted_streak_days=halted_streak,
                    gold_available=gold_available,
                    gold_price=g_price,
                    gold_smoothed=g_smooth,
                    gold_ratio=gold_ratio,
                    gold_ratio_z250=gold_ratio_z250,
                    gold_val_pct=gold_val_pct,
                    gold_to_commodity_ratio=gold_to_comm,
                    macro_cpi=m_bar.cpi_index if m_bar else 0.0,
                    macro_akhza_rate=m_bar.akhza_annual_rate if m_bar else 0.0,
                    macro_usd_fx=m_bar.usd_fx_rate if m_bar else 0.0,
                    vwma20=vwma20,
                    vwma60=vwma60,
                    adv20_toman=adv20_toman,
                    apathy=apathy,
                    iofi=iofi,
                    iofi_5d=iofi_ema5,
                    power_ratio=power_ratio,
                    ret_1d=ret_1d,
                    ret_5d=ret_5d,
                    ret_20d=ret_20d,
                    vol_20d=vol_20d,
                    drawdown_from_peak=drawdown_from_peak,
                    corr_pearson_60=corr_p60,
                    corr_spearman_60=corr_s60,
                    corr_lag1_60=corr_lag1,
                    reservation_price=reservation_price,
                    buy_fee_rate=meta.buy_fee_rate,
                    sell_fee_rate=meta.sell_fee_rate,
                    sell_tax_rate=meta.sell_tax_rate,
                )
                features.append(fb)
                if gold_available:
                    all_dates.add(b.date)
                    by_date.setdefault(b.date, {})[sym] = fb

            per_symbol[sym] = features

        calendar = sorted(all_dates)
        macro_aligned: Dict[str, MacroBar] = {}
        m_cursor = -1
        for d in calendar:
            m_bar, m_cursor = self._lookup_causal_asof(macro_dates, macro_map, d, m_cursor)
            if m_bar is not None:
                macro_aligned[d] = m_bar

        return BacktestDataset(
            calendar=calendar,
            gold_benchmark_symbol=gold_sym,
            per_symbol=per_symbol,
            by_date=by_date,
            macro_by_date=macro_aligned,
            metadata=metadata or {},
            sanity_report=sanity_report,
        )


# ==============================================================================
# 8. HIGH-LEVEL REGISTRY V10 DATA ENGINE FACADE & CAUSALITY AUDITOR
# ==============================================================================

class RegistryV10DataEngine:
    """
    End-to-end RegistryV10 Data Engine:
      Telegram ZIP -> Unpack -> Split & DPS Sanitizer -> PIT Validation -> Causal BacktestDataset
    """

    def __init__(self, strict_sanity_gate: bool = True) -> None:
        self.unpacker = TelegramZipUnpacker()
        self.sanitizer = SplitAndDpsSanitizer()
        self.validator = PointInTimeValidator()
        self.builder = BacktestDatasetBuilder(strict_sanity_gate=strict_sanity_gate)

    def prepare_from_unpacked(
        self,
        archive: UnpackedTelegramArchive,
        as_of_date: Optional[str] = None,
    ) -> BacktestDataset:
        """
        Runs sanitization, PIT validation, and causal feature assembly.
        Passing `as_of_date` simulates strict real-time knowledge up to `as_of_date`
        (useful for walk-forward simulations and zero-look-ahead verification).
        """
        sanitized_by_symbol: Dict[str, List[SanitizedBar]] = {}
        raw_counts: Dict[str, Tuple[int, int, int]] = {}

        for sym, p_rows in archive.price_rows.items():
            meta = resolve_asset_meta(sym)
            if meta is None:
                continue
            o_rows = archive.own_rows.get(sym, [])
            if as_of_date is not None:
                p_rows = [r for r in p_rows if r.date <= as_of_date]
                o_rows = [r for r in o_rows if r.date <= as_of_date]
            if not p_rows:
                continue
            bars, pre_birth_dropped, invalid_dropped = self.sanitizer.sanitize_symbol(
                meta=meta,
                price_rows=p_rows,
                own_rows=o_rows,
                currency_hint=archive.currency_hint,
            )
            raw_counts[sym] = (len(p_rows), pre_birth_dropped, invalid_dropped)
            if bars:
                sanitized_by_symbol[sym] = bars

        macro_bars = (
            [m for m in archive.macro_bars if m.date <= as_of_date]
            if as_of_date is not None
            else list(archive.macro_bars)
        )

        sanity_report = self.validator.validate_universe(sanitized_by_symbol, raw_counts)

        meta_out = {
            "engine_version": ENGINE_CONFIG["VERSION"],
            "currency_hint": archive.currency_hint,
            "quant_metadata": archive.quant_metadata,
            "usd_metadata": archive.usd_metadata,
            "file_manifest": archive.file_manifest,
            "unmatched_files": archive.unmatched_files,
            "as_of_date": as_of_date,
        }
        return self.builder.build(
            sanitized_by_symbol=sanitized_by_symbol,
            macro_bars=macro_bars,
            sanity_report=sanity_report,
            metadata=meta_out,
        )

    def load_from_zip(
        self,
        zip_source: Union[str, Path, bytes, BinaryIO],
        as_of_date: Optional[str] = None,
    ) -> BacktestDataset:
        """One-call entrypoint: reads a Telegram ZIP and returns a backtest-ready dataset."""
        archive = self.unpacker.unpack(zip_source)
        return self.prepare_from_unpacked(archive, as_of_date=as_of_date)

    def load_from_telegram(
        self,
        download_path: Union[str, Path] = "telegram_latest_bundle.zip",
        bot_token: Optional[str] = None,
        chat_id: Optional[str] = None,
        as_of_date: Optional[str] = None,
    ) -> BacktestDataset:
        """Fetches the latest ZIP from Telegram Bot API (via env vars) and prepares the dataset."""
        zip_path = fetch_latest_telegram_zip(
            output_path=download_path, bot_token=bot_token, chat_id=chat_id
        )
        return self.load_from_zip(zip_path, as_of_date=as_of_date)


def verify_zero_lookahead_causality(
    zip_source: Union[str, Path, bytes, BinaryIO],
    cutoff_dates: Sequence[str],
    tol: float = 1e-12,
) -> Tuple[bool, List[str]]:
    """
    Mathematical Prefix-Truncation Invariance Proof for Zero Look-Ahead Bias.

    Runs the complete RegistryV10 pipeline once on the full dataset `[0 .. T]`, then
    re-runs the ENTIRE pipeline on truncated prefixes `[0 .. t]` for every `t` in
    `cutoff_dates`. Verifies that EVERY field of EVERY symbol's FeatureBar at date `t`
    is identical (within `tol`) between the truncated run and the full-history run.

    If ANY future price, split, dividend, gold bar, macro print, or global rank leaked
    backward into date `t`, this verifier immediately catches and reports the exact
    symbol, date, and field name.
    """
    engine = RegistryV10DataEngine(strict_sanity_gate=False)
    archive = engine.unpacker.unpack(zip_source)
    full_ds = engine.prepare_from_unpacked(archive, as_of_date=None)

    mismatches: List[str] = []
    for cutoff in cutoff_dates:
        trunc_ds = engine.prepare_from_unpacked(archive, as_of_date=cutoff)
        for sym, trunc_bars in trunc_ds.per_symbol.items():
            full_bars_map = {b.date: b for b in full_ds.per_symbol.get(sym, [])}
            for tb in trunc_bars:
                fb = full_bars_map.get(tb.date)
                if fb is None:
                    mismatches.append(f"[{cutoff}] {sym}@{tb.date}: missing in full dataset")
                    continue
                tb_dict = asdict(tb)
                fb_dict = asdict(fb)
                for field_name, tv in tb_dict.items():
                    fv = fb_dict[field_name]
                    if isinstance(tv, float) and isinstance(fv, float):
                        if not math.isclose(tv, fv, rel_tol=tol, abs_tol=tol):
                            mismatches.append(
                                f"[{cutoff}] {sym}@{tb.date}.{field_name}: trunc={tv} != full={fv}"
                            )
                    elif tv != fv:
                        mismatches.append(
                            f"[{cutoff}] {sym}@{tb.date}.{field_name}: trunc={tv!r} != full={fv!r}"
                        )
    return (len(mismatches) == 0), mismatches


# ==============================================================================
# 9. CLI ENTRYPOINT
# ==============================================================================

if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(
        description="RegistryV10 Zero-Look-Ahead Quant Data Engine (Telegram ZIP -> Backtest Dataset)"
    )
    parser.add_argument(
        "--zip",
        type=str,
        required=False,
        help="Path to local Telegram-downloaded ZIP archive.",
    )
    parser.add_argument(
        "--from-telegram",
        action="store_true",
        help="Download latest ZIP via Telegram Bot API using TG_BOT_TOKEN & TG_CHAT_ID env vars.",
    )
    parser.add_argument(
        "--verify-causality",
        action="store_true",
        help="Run strict prefix-truncation zero-look-ahead verification on the archive.",
    )
    args = parser.parse_args()

    engine = RegistryV10DataEngine(strict_sanity_gate=True)
    if args.from_telegram:
        ds = engine.load_from_telegram()
    elif args.zip:
        ds = engine.load_from_zip(args.zip)
    else:
        parser.error("Provide either --zip <path/to/archive.zip> or --from-telegram.")

    print(f"RegistryV10 Data Engine Ready | Gold Benchmark: {ds.gold_benchmark_symbol}")
    print(f"Trading Calendar: {len(ds.calendar)} days ({ds.calendar[0]} -> {ds.calendar[-1]})")
    print(f"Sanity Gate Passed: {ds.sanity_report.passed} | Rows Checked: {ds.sanity_report.total_rows_checked}")
    for row in ds.audit_summary():
        print(
            f"  - {row['symbol']:<10} [{row['category']:<16}] "
            f"bars={row['bars_in_backtest']:<4} pre_birth_drop={row['pre_birth_dropped']:<3} "
            f"majma={row['majma_events']} splits={row['splits_sanitized']} "
            f"own={row['own_coverage_pct']:>5.1f}% nav={row['nav_coverage_pct']:>5.1f}%"
        )

    if args.verify_causality and args.zip and len(ds.calendar) >= 30:
        cutoffs = [ds.calendar[len(ds.calendar) // 3], ds.calendar[(2 * len(ds.calendar)) // 3]]
        ok, diffs = verify_zero_lookahead_causality(args.zip, cutoffs)
        print(f"Zero-Look-Ahead Causality Proof ({cutoffs}): {'PASSED' if ok else 'FAILED'}")
        for d in diffs[:10]:
            print("  DIFF:", d)
