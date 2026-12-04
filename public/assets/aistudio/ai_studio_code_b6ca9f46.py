# ==============================================================================
# 📱 PYDROID 3 ULTIMATE HARVESTER (V11 - 34 SYMBOLS: LEVERAGED + GOLD + FIXED + LEADERS)
# 1. DIRECT TSETMC CDN ENGINE + IMPROVED SPLIT/DPS GAP SANITIZER
# 2. INDEPENDENT GOLD ETFs + 6 LEVERAGED ETFs + 4 FIXED-INCOME ETFs
# 3. AUTO-PIN TELEGRAM SYNC (ALLOWS 1-CLICK FETCH IN GOOGLE AI STUDIO ANYTIME)
# 4. EMBEDDED QUANT_METADATA.JSON & USD_METADATA.TXT INSIDE ZIP
# ==============================================================================
import os
import re
import json
import time
import zipfile
import urllib.parse
import requests
import warnings

warnings.simplefilter(action="ignore")

# ==============================================================================
# 1. تنظیمات بات تلگرام و مسیر ذخیره‌سازی در گوشی اندروید (Pydroid 3)
# ==============================================================================
TELEGRAM_TOKEN = "8714107212:AAFjrjnXGZZONyZR9AHBKZxOzlLOIN3knGY"
CHAT_ID = "1833916418"

STORAGE_DIR = "/sdcard/Download/Benkdar_Data"
try:
    os.makedirs(STORAGE_DIR, exist_ok=True)
    os.chdir(STORAGE_DIR)
except Exception:
    STORAGE_DIR = os.path.abspath("./Benkdar_Data")
    os.makedirs(STORAGE_DIR, exist_ok=True)
    os.chdir(STORAGE_DIR)

MAX_DAYS = 1450

# لیست جامع ۳۴ نماد: طلا، درآمد ثابت، اهرمی‌ها، صندوق‌های بخشی، زعفران و لیدرهای صادراتی
PORTFOLIO_V11 = {
    # الف) ۴ صندوق اصلی طلا (مستقل از هم برای دقت ۱۰۰٪ شاخص طلا و حباب)
    "عیار": ("عیار", "61099213677615294", ["عیار"], "GOLD_ETF"),
    "لوتوس": ("لوتوس", "46700660505281786", ["لوتوس"], "GOLD_ETF"),
    "طلا": ("طلا", "46700660505281786", ["طلا"], "GOLD_ETF"),
    "کهربا": ("کهربا", "39689137835022368", ["کهربا"], "GOLD_ETF"),

    # ب) ۴ صندوق اصلی درآمد ثابت (برای محاسبه خودکار سود پارک نقدینگی در نرم‌افزار)
    "یاقوت": ("یاقوت", "6455264661263385", ["یاقوت"], "FIXED_INCOME_ETF"),
    "کارا": ("کارا", "38451212611938840", ["کارا"], "FIXED_INCOME_ETF"),
    "افران": ("افران", "20560654062244972", ["افران"], "FIXED_INCOME_ETF"),
    "کمند": ("کمند", "17914401175772326", ["کمند"], "FIXED_INCOME_ETF"),

    # ج) ۶ صندوق اهرمی اصلی بازار (برای شکار موج‌های سالانه و حباب منفی)
    "اهرم": ("اهرم", "17914401175772326", ["اهرم"], "LEVERAGED_ETF"),
    "شتاب": ("شتاب", "5528154822464652", ["شتاب"], "LEVERAGED_ETF"),
    "موج": ("موج", "48990026850202503", ["موج"], "LEVERAGED_ETF"),
    "توان": ("توان", "41927452991671109", ["توان"], "LEVERAGED_ETF"),
    "جهش": ("جهش", "63611663235025703", ["جهش"], "LEVERAGED_ETF"),
    "بیدار": ("بیدار", "31800535589611695", ["بیدار"], "LEVERAGED_ETF"),

    # د) ۷ صندوق بخشی صادرات‌محور (معاف از مالیات و بدون توقف مجمع)
    "پالایش": ("پالایش", "67675656072510693", ["پالایش"], "SECTOR_ETF"),
    "پتروآگاه": ("پتروآگاه", "37828981835497620", ["پتروآگاه"], "SECTOR_ETF"),
    "پتروداریوش": ("پتروداریوش", "2019449432639594", ["پتروداریوش"], "SECTOR_ETF"),
    "فلزفارابی": ("فلزفارابی", "43664630566988630", ["فلزفارابی"], "SECTOR_ETF"),
    "متال": ("متال", "70515583859928047", ["متال"], "SECTOR_ETF"),
    "آذرین": ("آذرین", "43358402418932595", ["آذرین"], "SECTOR_ETF"),
    "استیل": ("استیل", "24907784641855842", ["استیل"], "SECTOR_ETF"),

    # هـ) ۱۲ لیدر بزرگ صادراتی (فلزات، معدنی، پتروشیمی و پالایشی)
    "فملی": ("فملی", "35425587644337450", ["فملی"], "STOCK"),
    "فولاد": ("فولاد", "46348559193224090", ["فولاد"], "STOCK"),
    "فخوز": ("فخوز", "28864540805361867", ["فخوز"], "STOCK"),
    "کگل": ("کگل", "35700344742885862", ["کگل"], "STOCK"),
    "کچاد": ("کچاد", "48753732042176709", ["کچاد"], "STOCK"),
    "نوری": ("نوری", "19040514831923530", ["نوری"], "STOCK"),
    "شپردیس": ("شپدیس", "20562694899904339", ["شپردیس", "شپدیس", "پردیس"], "STOCK"),
    "زاگرس": ("زاگرس", "13235547361447092", ["زاگرس"], "STOCK"),
    "شاراک": ("شاراک", "7711282667602555", ["شاراک"], "STOCK"),
    "مارون": ("مارون", "60425579413190820", ["مارون"], "STOCK"),
    "شپنا": ("شپنا", "7745894403636165", ["شپنا"], "STOCK"),
    "شبندر": ("شبندر", "35366681030756042", ["شبندر"], "STOCK"),

    # و) ۲ صندوق کالایی زعفران
    "سافرون": ("سحرخیز", "51200575796028449", ["سافرون", "سحرخیز", "سافران"], "COMMODITY_ETF"),
    "نهال": ("نهال", "12913156843322499", ["نهال"], "COMMODITY_ETF")
}

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*"
}


# ==============================================================================
# 2. مبدل تاریخ میلادی به شمسی
# ==============================================================================
def gregorian_int_to_jalali_str(d_even: int) -> tuple:
    s = str(int(d_even))
    if len(s) != 8:
        return "1405-01-01", "2026-03-21"
    gy, gm, gd = int(s[:4]), int(s[4:6]), int(s[6:8])
    g_str = f"{gy:04d}-{gm:02d}-{gd:02d}"

    g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]
    if gy > 1600:
        jy = 979
        gy -= 1600
    else:
        jy = 0
        gy -= 621
    gy2 = gy + 1 if gm > 2 else gy
    days = (365 * gy) + ((gy2 + 3) // 4) - ((gy2 + 99) // 100) + ((gy2 + 399) // 400) - 80 + gd + g_d_m[gm - 1]
    jy += 33 * (days // 12053)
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
    j_str = f"{jy:04d}-{jm:02d}-{jd:02d}"
    return j_str, g_str


# ==============================================================================
# 3. استخراج هوشمند نرخ روز دلار آزاد
# ==============================================================================
def fetch_live_usd_from_apis() -> float:
    usd_free = 268000.0
    try:
        resp = requests.get("https://open.er-api.com/v6/latest/USD", timeout=5)
        if resp.status_code == 200:
            irr_rate = resp.json().get("rates", {}).get("IRR", 0)
            if irr_rate > 0:
                calc = round((irr_rate / 10.0) * 1.52, 0)
                if calc > 40000:
                    return float(calc)
    except Exception:
        pass
    try:
        resp2 = requests.get("https://api.bonbast.com/json?v=1", headers=HEADERS, timeout=4)
        if resp2.status_code == 200:
            jdata = resp2.json()
            if "usd1" in jdata and str(jdata["usd1"]).isdigit():
                val = float(jdata["usd1"])
                if val > 40000:
                    return val
    except Exception:
        pass
    return usd_free


# ==============================================================================
# 4. موتور جستجوی خودکار و دقیق InsCode از سرور TSETMC
# ==============================================================================
def norm_fa(text: str) -> str:
    if not text:
        return ""
    table = str.maketrans({"ي": "ی", "ئ": "ی", "ى": "ی", "ك": "ک", "ة": "ه"})
    return str(text).translate(table).replace("\u200c", "").strip()

def resolve_verified_inscode(std_name: str, search_name: str, default_code: str, aliases: list) -> str:
    candidates_to_search = [search_name, std_name] + [a for a in aliases if a not in (search_name, std_name)]
    for term in candidates_to_search:
        q = urllib.parse.quote(term)
        s_url = f"https://cdn.tsetmc.com/api/Instrument/GetInstrumentSearch/{q}"
        try:
            sr = requests.get(s_url, headers=HEADERS, timeout=8)
            if sr.status_code == 200:
                items = sr.json().get("instrumentSearch", [])
                if items:
                    target_clean = norm_fa(term)
                    for it in items:
                        sym_clean = norm_fa(it.get("lVal18AFC", ""))
                        if sym_clean == target_clean and it.get("insCode") and int(it.get("fValid", 1)) == 1:
                            return str(it["insCode"])
                    for it in items:
                        sym_clean = norm_fa(it.get("lVal18AFC", ""))
                        if sym_clean == target_clean and it.get("insCode"):
                            return str(it["insCode"])
        except Exception:
            continue

    test_url = f"https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/{default_code}/10"
    try:
        r = requests.get(test_url, headers=HEADERS, timeout=6)
        if r.status_code == 200 and len(r.json().get("closingPriceDaily", [])) > 0:
            return default_code
    except Exception:
        pass
    return default_code


# ==============================================================================
# 5. موتور مستقیم دریافت قیمت ۱۴۵۰ روزه + تعدیل دقیق شکاف مجامع و سود نقدی
# ==============================================================================
def fetch_price_1450_direct_cdn(std_name: str, ins_code: str, asset_category: str) -> tuple:
    cdn_url = f"https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/{ins_code}/0"
    gap_threshold = -0.075 if asset_category == "STOCK" else -0.115

    for attempt in range(1, 4):
        try:
            resp = requests.get(cdn_url, headers=HEADERS, timeout=15)
            if resp.status_code == 200:
                raw_list = resp.json().get("closingPriceDaily", [])
                if raw_list:
                    valid_rows = [
                        x for x in raw_list
                        if int(x.get("dEven", 0)) > 19950101 and float(x.get("pClosing", 0)) > 0
                    ]
                    valid_rows.sort(key=lambda x: int(x.get("dEven", 0)))
                    if len(valid_rows) > MAX_DAYS:
                        valid_rows = valid_rows[-MAX_DAYS:]

                    n = len(valid_rows)
                    if n == 0:
                        break

                    adj_factors = [1.0] * n
                    cum_factor = 1.0
                    for i in range(n - 1, 0, -1):
                        prev_c = float(valid_rows[i - 1].get("pClosing", 0))
                        cur_o = float(valid_rows[i].get("priceFirst", 0)) or float(valid_rows[i].get("pClosing", 0))
                        cur_c = float(valid_rows[i].get("pClosing", 0))
                        if prev_c > 0 and cur_o > 0:
                            gap_open = (cur_o - prev_c) / prev_c
                            gap_close = (cur_c - prev_c) / prev_c
                            if gap_open < gap_threshold and gap_close < gap_threshold:
                                ratio = cur_c / prev_c
                                if 0.04 < ratio < 0.93:
                                    cum_factor *= ratio
                        adj_factors[i - 1] = cum_factor

                    out_path = os.path.join(STORAGE_DIR, f"PRICE_{std_name}.csv")
                    first_jdate, last_jdate = "-", "-"
                    last_close = 0.0
                    with open(out_path, "w", encoding="utf-8-sig") as f:
                        f.write("J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value\n")
                        for idx_r, item in enumerate(valid_rows):
                            d_int = int(item.get("dEven", 0))
                            j_str, g_str = gregorian_int_to_jalali_str(d_int)
                            if idx_r == 0:
                                first_jdate = j_str
                            last_jdate = j_str

                            p_close = float(item.get("pClosing", 0))
                            p_last = float(item.get("pDrCotVal", p_close)) or p_close
                            p_open = float(item.get("priceFirst", p_close)) or p_close
                            p_high = float(item.get("priceMax", p_close)) or p_close
                            p_low = float(item.get("priceMin", p_close)) or p_close
                            vol = float(item.get("qTotTran5J", 0))
                            val = float(item.get("qTotCap", 0))
                            adj_final = round(p_close * adj_factors[idx_r], 2)
                            last_close = p_close

                            f.write(
                                f"{j_str},{g_str},"
                                f"{int(round(p_open))},{int(round(p_high))},{int(round(p_low))},"
                                f"{int(round(p_last))},{int(round(p_close))},{adj_final},"
                                f"{int(round(vol))},{int(round(val))}\n"
                            )
                    return out_path, n, first_jdate, last_jdate, last_close
        except Exception as e:
            if attempt == 3:
                print(f"    ✖ خطای شبکه در دریافت قیمت {std_name}: {e}")
            time.sleep(1.0)
    return None, 0, "-", "-", 0.0


# ==============================================================================
# 6. موتور دریافت تاریخچه حقیقی و حقوقی ۱۴۵۰ روزه
# ==============================================================================
def fetch_client_type_1450(std_name: str, ins_code: str) -> tuple:
    cdn_url = f"https://cdn.tsetmc.com/api/ClientType/GetClientTypeHistory/{ins_code}"
    for attempt in range(1, 4):
        try:
            resp = requests.get(cdn_url, headers=HEADERS, timeout=15)
            if resp.status_code == 200:
                ct_list = resp.json().get("clientType", [])
                if ct_list:
                    sorted_ct = sorted(ct_list, key=lambda x: int(x.get("recDate", 0)))
                    if len(sorted_ct) > MAX_DAYS:
                        sorted_ct = sorted_ct[-MAX_DAYS:]

                    out_path = os.path.join(STORAGE_DIR, f"OWN_{std_name}.csv")
                    with open(out_path, "w", encoding="utf-8-sig") as f:
                        f.write("DATE,retail_buy_count,inst_buy_count,retail_sell_count,inst_sell_count,retail_buy_vol,inst_buy_vol,retail_sell_vol,inst_sell_vol\n")
                        for item in sorted_ct:
                            f.write(
                                f"{item.get('recDate','')},"
                                f"{item.get('buy_CountI',0)},{item.get('buy_CountN',0)},"
                                f"{item.get('sell_CountI',0)},{item.get('sell_CountN',0)},"
                                f"{item.get('buy_I_Volume',0)},{item.get('buy_N_Volume',0)},"
                                f"{item.get('sell_I_Volume',0)},{item.get('sell_N_Volume',0)}\n"
                            )
                    return out_path, len(sorted_ct)
        except Exception:
            time.sleep(1.0)
    return None, 0


# ==============================================================================
# 7. ارسال فایل زیپ به تلگرام + سنجاق خودکار (Auto-Pin) برای اتصال دائمی به وب‌اپ
# ==============================================================================
def send_and_pin_to_telegram(file_path: str, caption: str, live_usd: float) -> bool:
    send_doc_url = f"https://api.telegram.org/bot{TELEGRAM_TOKEN}/sendDocument"
    try:
        safe_caption = caption[:1010] if len(caption) > 1010 else caption
        with open(file_path, "rb") as f:
            resp = requests.post(
                send_doc_url,
                data={"chat_id": CHAT_ID, "caption": safe_caption},
                files={"document": f},
                timeout=120
            )
        if resp.status_code == 200 and resp.json().get("ok"):
            res_obj = resp.json().get("result", {})
            msg_id = res_obj.get("message_id")
            file_id = res_obj.get("document", {}).get("file_id", "")

            if msg_id:
                requests.post(
                    f"https://api.telegram.org/bot{TELEGRAM_TOKEN}/pinChatMessage",
                    data={"chat_id": CHAT_ID, "message_id": msg_id, "disable_notification": True},
                    timeout=10
                )

            if file_id:
                print(f"\n🔑 کلید فایل (File_ID) در تلگرام ثبت و سنجاق شد:\n{file_id}")
                sync_msg = (
                    f"SYNC_FILE_ID:{file_id}\n"
                    f"USD_FREE:{int(round(live_usd))}"
                )
                requests.post(
                    f"https://api.telegram.org/bot{TELEGRAM_TOKEN}/sendMessage",
                    data={"chat_id": CHAT_ID, "text": sync_msg},
                    timeout=15
                )
            return True
        else:
            print(f"  ✖ پاسخ تلگرام: {resp.text}")
    except Exception as e:
        print(f"  ✖ خطای ارتباط با تلگرام: {e}")
    return False


# ==============================================================================
# 8. اجرای اصلی استخراج ۳۴ نماد + تولید متادیتای کامل برای نرم‌افزار
# ==============================================================================
def main():
    print("=" * 72)
    print("🇮🇷 سامانه استخراج بنکدار V11 (۳۴ نماد: طلا + درآمد ثابت + اهرمی + بخشی + سهام)")
    print("=" * 72)

    auto_usd = fetch_live_usd_from_apis()
    print(f"💱 نرخ روز دلار آزاد (دریافتی از API): {auto_usd:,.0f} تومان")
    user_usd_in = input("👈 اگر تایید است فقط Enter بزنید (یا نرخ دلخواه به تومان وارد کنید): ").strip()
    if user_usd_in:
        clean_num = re.sub(r"[^\d.]", "", user_usd_in)
        live_usd = float(clean_num) if (clean_num and float(clean_num) > 20000) else auto_usd
    else:
        live_usd = auto_usd

    print(f"✅ نرخ دلار نهایی تثبیت‌شده در پکیج: {live_usd:,.0f} تومان\n")

    collected_files = []
    report_lines = [f"💱 نرخ دلار آزاد مبنا: {live_usd:,.0f} تومان\n"]
    manifest_symbols = {}

    meta_txt_path = os.path.join(STORAGE_DIR, "USD_METADATA.txt")
    with open(meta_txt_path, "w", encoding="utf-8") as mf:
        mf.write(f"نرخ دلار آزاد مبنا: {int(round(live_usd))}\n")
        mf.write(f"USD: {int(round(live_usd))}\n")
    collected_files.append(meta_txt_path)

    total_syms = len(PORTFOLIO_V11)
    for idx, (std_sym, (search_sym, def_inscode, aliases, category)) in enumerate(PORTFOLIO_V11.items(), 1):
        print(f"[{idx:02d}/{total_syms:02d}] دریافت «{std_sym}» ({category})...", end=" ", flush=True)
        verified_code = resolve_verified_inscode(std_sym, search_sym, def_inscode, aliases)

        p_file, p_rows, first_dt, last_dt, last_close = fetch_price_1450_direct_cdn(std_sym, verified_code, category)
        time.sleep(0.12)
        o_file, o_rows = fetch_client_type_1450(std_sym, verified_code)

        manifest_symbols[std_sym] = {
            "symbol": std_sym,
            "category": category,
            "insCode": verified_code,
            "rows": p_rows,
            "ownRows": o_rows,
            "firstDate": first_dt,
            "lastDate": last_dt,
            "lastCloseRial": last_close
        }

        if p_file:
            collected_files.append(p_file)
            for al in aliases:
                if al != std_sym:
                    al_p = os.path.join(STORAGE_DIR, f"PRICE_{al}.csv")
                    try:
                        with open(p_file, "rb") as src, open(al_p, "wb") as dst:
                            dst.write(src.read())
                        collected_files.append(al_p)
                    except Exception:
                        pass

        if o_file:
            collected_files.append(o_file)
            for al in aliases:
                if al != std_sym:
                    al_o = os.path.join(STORAGE_DIR, f"OWN_{al}.csv")
                    try:
                        with open(o_file, "rb") as src, open(al_o, "wb") as dst:
                            dst.write(src.read())
                        collected_files.append(al_o)
                    except Exception:
                        pass

        print(f"✔ قیمت: {p_rows:,} روز (تا {last_dt}) | ✔ حقیقی: {o_rows:,} روز")
        report_lines.append(f"• {std_sym} [{category}]: تا {last_dt} ({p_rows} روز)")

    manifest_path = os.path.join(STORAGE_DIR, "QUANT_METADATA.json")
    with open(manifest_path, "w", encoding="utf-8") as jf:
        json.dump({
            "version": "V11_34_SYMBOLS",
            "usdFreeToman": int(round(live_usd)),
            "generatedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
            "symbols": manifest_symbols
        }, jf, ensure_ascii=False, indent=2)
    collected_files.append(manifest_path)

    zip_path = os.path.join(STORAGE_DIR, "Banker_Quant_DB.zip")
    unique_files = list(dict.fromkeys(collected_files))
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for fp in unique_files:
            if os.path.exists(fp):
                zf.write(fp, os.path.basename(fp))

    for fp in unique_files:
        try:
            os.remove(fp)
        except OSError:
            pass

    print("\n" + "=" * 72)
    print(f"📦 فایل زیپ ۳۴ نماد + متادیتای کامل آماده شد: {zip_path}")
    print("🛑 حالا فیلترشکن (VPN) را روشن کنید و Enter بزنید...")
    input("👈 پس از روشن شدن VPN کلید Enter را بزنید...")

    caption = "🏛️ دیتابیس بنکدار V11 (۳۴ نماد: طلا + ثابت + اهرمی + بخشی + سهام)\n" + "\n".join(report_lines[:22])
    for retry in range(1, 5):
        print(f"\n⏳ تلاش {retry} برای ارسال و سنجاق در تلگرام...")
        if send_and_pin_to_telegram(zip_path, caption, live_usd):
            print("\n🎯 تمام شد! فایل زیپ در تلگرام سنجاق شد و آماده دریافت خودکار در نرم‌افزار است.")
            break
        time.sleep(4)


if __name__ == "__main__":
    main()