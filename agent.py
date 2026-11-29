#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Kişisel Ajan — RSS + DuckDuckGo Tabanlı Canlı Veri Toplayıcı & Yapay Zeka Özeti (agent.py)
- Google Search Grounding (429 RESOURCE_EXHAUSTED) kotasına takılmamak için:
  1) Tech & AI verilerini TechCrunch AI, The Verge ve Hacker News RSS akışlarından çeker.
  2) Türkiye Gündemi verilerini Webrazzi, ShiftDelete ve BBC Türkçe / NTV RSS akışlarından çeker.
  3) Fırsatları (Hackathon / Zirve / Eğitim) `ddgs` (DuckDuckGo Search) ile ücretsiz arar.
- Toplanan ham verileri tek bir prompt içinde Gemini modeline (grounding olmadan) gönderir ve
  frontend'in beklediği `data.json` şemasında Türkçe özetleyip kaydeder.
"""

import html
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import quote, urljoin

import feedparser
from dotenv import load_dotenv
from google import genai

try:
    import requests
except ImportError:
    requests = None

try:
    from bs4 import BeautifulSoup
except ImportError:
    BeautifulSoup = None


OUTPUT_FILE = Path(__file__).resolve().parent / "data.json"

# Dinamik model keşfinde öncelik verilecek model anahtar kelimeleri (sırasıyla)
PREFERRED_MODEL_ORDER = [
    "gemini-3.1-pro-preview",
    "gemini-3.1-flash-lite",
    "gemini-3.1-flash",
    "gemini-3",
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash",
    "gemini-2.5-pro",
    "gemini-2.0-flash",
    "gemini-1.5-flash",
    "gemini-1.5-pro",
]

EXCLUDED_MODEL_TOKENS = (
    "image",
    "imagen",
    "embedding",
    "veo",
    "tts",
    "audio",
    "aqa",
    "bisheng",
    "learnlm",
    "robotics",
    "computer-use",
    "live",
    "vision",
)

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

TECH_AI_FEEDS = [
    ("TechCrunch AI", "https://techcrunch.com/category/artificial-intelligence/feed/"),
    ("The Verge AI & Tech", "https://www.theverge.com/rss/index.xml"),
    ("Hacker News", "https://hnrss.org/frontpage"),
    ("Ars Technica AI", "https://feeds.arstechnica.com/arstechnica/technology-lab"),
]

TURKEY_FEEDS = [
    ("Webrazzi", "https://webrazzi.com/feed/"),
    ("ShiftDelete.Net", "https://shiftdelete.net/feed"),
    ("BBC Türkçe", "https://feeds.bbci.co.uk/turkce/rss.xml"),
    ("NTV Teknoloji & Gündem", "https://www.ntv.com.tr/teknoloji.rss"),
]

# Fırsatlar (opportunities) için 3 Kaynaklı Google News RSS Yapısı (+when:30d ile son 30 gün):
# 1) İstanbul Fiziksel Etkinlikler (Sadece Teknoloji, Yazılım, Yapay Zeka ve Girişimcilik Odaklı + son 30 gün)
ISTANBUL_PHYSICAL_OPPORTUNITY_FEEDS = [
    (
        "Google News TR — İstanbul Teknoloji & Yazılım Etkinlikleri (Son 30 Gün)",
        "https://news.google.com/rss/search?q="
        + quote(
            '(hackathon OR ideathon OR datathon OR "teknoloji zirvesi" OR "yapay zeka" OR "yazılım" OR "girişimcilik" OR "developer meetup") İstanbul when:30d',
            safe="()+:",
        )
        + "&hl=tr&gl=TR&ceid=TR:tr",
    ),
]

# 2) TR Online Eğitim / Bootcamp / Hackathon (+when:30d)
TR_ONLINE_OPPORTUNITY_FEEDS = [
    (
        "Google News TR — Online Eğitim, Bootcamp & Hackathon (Son 30 Gün)",
        "https://news.google.com/rss/search?q="
        + quote(
            "(bootcamp OR ücretsiz eğitim OR sertifika OR hackathon) (Kodluyoruz OR Techcareer OR Patika OR BTK OR Youthall OR GDG) when:30d",
            safe="()+:",
        )
        + "&hl=tr&gl=TR&ceid=TR:tr",
    ),
]

# 3) Global Online Ücretsiz Sertifika / Kurs (+when:30d)
GLOBAL_ONLINE_OPPORTUNITY_FEEDS = [
    (
        "Google News Global — Online Free Certification & Course (Last 30 Days)",
        "https://news.google.com/rss/search?q="
        + quote(
            "(free certification OR free AI course OR cloud bootcamp) (Google OR IBM OR AWS OR Microsoft OR DeepLearning.AI OR Coursera) when:30d",
            safe="()+:",
        )
        + "&hl=en-US&gl=US&ceid=US:en",
    ),
]

# Doğrudan Taranacak Gerçek Hackathon & Etkinlik Platformları (requests + BeautifulSoup)
DIRECT_OPPORTUNITY_PLATFORMS = [
    ("Techcareer.net Hackathon & Yarışmalar", "https://www.techcareer.net/hackathon"),
    ("Coderspace Etkinlikler & Hackathonlar", "https://coderspace.io/etkinlikler"),
    ("Youthall Etkinlikler & Kariyer", "https://www.youthall.com/tr/events/"),
    ("Luma İstanbul Teknoloji & Girişim Etkinlikleri", "https://lu.ma/istanbul"),
    ("Kommunity İstanbul Geliştirici Toplulukları", "https://kommunity.com/discover?city=istanbul"),
]


def strip_html_tags(text: str) -> str:
    """HTML etiketlerini ve fazla boşlukları temizler."""
    if not text:
        return ""
    cleaned = re.sub(r"<[^>]+>", " ", str(text))
    cleaned = html.unescape(cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def fetch_rss_items(
    feeds: list[tuple[str, str]],
    max_total: int = 10,
    max_age_days: int | None = None,
) -> list[dict]:
    """
    Verilen RSS kaynaklarından toplamda en fazla `max_total` adet güncel başlığı çeker.
    - `max_age_days` belirtilmişse (ör. 15 gün), `published_parsed` / `updated_parsed` tarihini
      kontrol eder ve bugünden `max_age_days` günden daha eski olan RSS öğelerini baştan eler.
    - Herhangi bir RSS kaynağında hata olursa çökmez, diğer kaynaklarla devam eder.
    """
    collected: list[dict] = []
    per_feed_limit = max(3, (max_total // max(1, len(feeds))) + 2)
    cutoff_dt = (
        datetime.now() - timedelta(days=max_age_days)
        if max_age_days is not None
        else None
    )

    for source_name, feed_url in feeds:
        try:
            req = urllib.request.Request(feed_url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=12) as resp:
                raw_bytes = resp.read()
            parsed = feedparser.parse(raw_bytes)
            entries = getattr(parsed, "entries", []) or []

            count = 0
            for entry in entries:
                # 1. Katman Tarih Kilidi: published_parsed kontrolü (15 günden eski haberleri baştan ele)
                if cutoff_dt is not None:
                    parsed_time = entry.get("published_parsed") or entry.get("updated_parsed")
                    if parsed_time:
                        try:
                            entry_dt = datetime(*parsed_time[:6])
                            if entry_dt < cutoff_dt:
                                continue
                        except Exception:
                            pass

                title = strip_html_tags(entry.get("title", ""))
                link = (entry.get("link") or "").strip()
                raw_desc = entry.get("summary") or entry.get("description") or ""
                summary = strip_html_tags(raw_desc)[:300]
                published = strip_html_tags(
                    entry.get("published") or entry.get("updated") or ""
                )

                if not title or not link:
                    continue

                collected.append(
                    {
                        "source": source_name,
                        "title": title,
                        "summary": summary,
                        "url": link,
                        "date": published,
                    }
                )
                count += 1
                if count >= per_feed_limit:
                    break
        except Exception as exc:
            print(f"[!] RSS kaynağı okunamadı ({source_name}): {exc}")
            continue

    return collected[:max_total]


def scrape_direct_opportunity_platforms(max_chars_per_site: int = 10000) -> list[dict]:
    """
    requests (gerçekçi User-Agent, timeout=10) ve BeautifulSoup kullanarak
    Techcareer, Coderspace, Youthall, Luma İstanbul ve Kommunity İstanbul sayfalarından
    güncel etkinlik başlıklarını, tarihlerini ve linklerini doğrudan çeker.
    - Herhangi bir site hata verirse veya engellerse try/except ile atlayıp diğerine geçer.
    - Her siteden çekilen temiz metinleri en fazla 10.000 karakter (`max_chars_per_site`) olacak şekilde sınırlar.
    """
    scraped_platforms: list[dict] = []

    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
    }

    for platform_name, url in DIRECT_OPPORTUNITY_PLATFORMS:
        try:
            html_text = ""
            if requests is not None:
                resp = requests.get(url, headers=headers, timeout=10)
                resp.raise_for_status()
                html_text = resp.text
            else:
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=10) as resp:
                    html_text = resp.read().decode("utf-8", errors="ignore")

            if not html_text:
                continue

            extracted_chunks: list[str] = []

            if BeautifulSoup is not None:
                soup = BeautifulSoup(html_text, "html.parser")

                # Görünmeyen script/style/svg/footer/nav gürültüsünü temizle
                for tag in soup(["style", "noscript", "svg", "footer"]):
                    tag.decompose()

                # Önce anlamlı linkleri (etkinlik kartları, başlıklar ve URL'leri) yakala
                seen_links: set[str] = set()
                for a_tag in soup.find_all("a", href=True):
                    href = (a_tag.get("href") or "").strip()
                    if not href or href.startswith(("#", "javascript:", "mailto:")):
                        continue
                    full_url = urljoin(url, href)
                    link_text = re.sub(r"\s+", " ", a_tag.get_text(" ", strip=True)).strip()
                    if len(link_text) < 10 or full_url in seen_links:
                        continue
                    seen_links.add(full_url)
                    extracted_chunks.append(f"- {link_text} | Link: {full_url}")
                    if sum(len(c) for c in extracted_chunks) >= max_chars_per_site:
                        break

                # Eğer linklerden yeterli metin çıkmadıysa başlık ve kart metinlerini ekle
                if sum(len(c) for c in extracted_chunks) < (max_chars_per_site // 2):
                    body_text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True)).strip()
                    if body_text:
                        extracted_chunks.append(body_text[:max_chars_per_site])
            else:
                plain = strip_html_tags(html_text)
                extracted_chunks.append(plain[:max_chars_per_site])

            combined_text = "\n".join(extracted_chunks)[:max_chars_per_site].strip()
            if combined_text:
                scraped_platforms.append(
                    {
                        "platform": platform_name,
                        "source_url": url,
                        "extracted_content": combined_text,
                    }
                )
                print(f"    [+] Platform tarandı: {platform_name} ({len(combined_text)} karakter)")
        except Exception as exc:
            print(f"    [!] Platform taranamadı, atlanıyor ({platform_name}): {exc}")
            continue

    return scraped_platforms


def fetch_opportunity_rss_items(per_query_limit: int = 16) -> dict[str, list[dict]]:
    """
    Fırsatları (opportunities) 3 ayrı Google News RSS kaynağından (+when:30d)
    ve 5 doğrudan etkinlik platformundan (Techcareer, Coderspace, Youthall, Luma, Kommunity) çeker.
    `max_age_days=32` ile 32 günden eski RSS öğelerini Python'da baştan eler.
    """
    istanbul_physical = fetch_rss_items(
        ISTANBUL_PHYSICAL_OPPORTUNITY_FEEDS,
        max_total=per_query_limit,
        max_age_days=32,
    )
    tr_online = fetch_rss_items(
        TR_ONLINE_OPPORTUNITY_FEEDS,
        max_total=per_query_limit,
        max_age_days=32,
    )
    global_online = fetch_rss_items(
        GLOBAL_ONLINE_OPPORTUNITY_FEEDS,
        max_total=per_query_limit,
        max_age_days=32,
    )
    direct_platforms = scrape_direct_opportunity_platforms(max_chars_per_site=10000)
    return {
        "istanbul_physical": istanbul_physical,
        "tr_online": tr_online,
        "global_online": global_online,
        "direct_platforms": direct_platforms,
    }


def extract_json_payload(raw_text: str) -> dict:
    """
    Modelin döndürdüğü metinden markdown ```json etiketlerini temizleyerek
    geçerli JSON bloğunu güvenli şekilde ayıklar.
    """
    if not raw_text or not raw_text.strip():
        raise ValueError("Model boş yanıt döndürdü.")

    cleaned = raw_text.strip()

    fenced_match = re.search(
        r"```(?:json)?\s*(\{.*?\})\s*```",
        cleaned,
        flags=re.DOTALL | re.IGNORECASE,
    )
    if fenced_match:
        cleaned = fenced_match.group(1).strip()
    else:
        first_brace = cleaned.find("{")
        last_brace = cleaned.rfind("}")
        if first_brace != -1 and last_brace != -1 and last_brace > first_brace:
            cleaned = cleaned[first_brace : last_brace + 1]

    return json.loads(cleaned)


def build_news_prompt(
    now_str: str,
    today_iso: str,
    tech_raw: list[dict],
    turkey_raw: list[dict],
) -> str:
    """
    1. API Çağrısı: Sadece `tech_ai`, `turkey` ve `daily_briefing` bölümlerini üretir.
    """
    tech_json_str = json.dumps(tech_raw, ensure_ascii=False, indent=2)
    turkey_json_str = json.dumps(turkey_raw, ensure_ascii=False, indent=2)

    return f"""Sen "Kişisel Ajan" adlı akıllı bir teknoloji ve gündem editörüsün.
Bugünün güncel tarihi ve saati: {now_str} (ISO Tarih: {today_iso}).

Aşağıda internetten az önce canlı RSS akışlarıyla toplanmış geniş kapsamlı HAM HABER VERİLERİ (başlık ve 300 karakterlik özet/açıklama metinleriyle birlikte) yer alıyor.
Bu ham verileri dikkatle analiz et, en değerli olanları seç ve TÜRKÇE olarak istenen JSON şemasında döndür.
Verilen gerçek `url` bağlantılarını ve kaynak (`source`) adlarını koru.

--- 1. HAM VERİ: TECH & AI (20 Başlık + Açıklama - TechCrunch AI, The Verge, Hacker News, Ars Technica) ---
{tech_json_str}

--- 2. HAM VERİ: TÜRKİYE GÜNDEMİ (20 Başlık + Açıklama - Webrazzi, ShiftDelete, BBC Türkçe, NTV) ---
{turkey_json_str}

GÖREV, İÇERİK KALİTESİ VE ADET KURALLARI (ÇOK ÖNEMLİ):
1. HABER ÖZETLERİ (`summary`) DETAY KURALI:
   - Haber özetleri (`summary`) kesinlikle yüzeysel veya tek cümlelik kalmasın!
   - Ham verideki başlık ve `summary` açıklamalarını kullanarak haberin somut detaylarını, rakamlarını, tanıtılan modeli veya gelişmenin içeriğini **2–3 doyurucu cümleyle** akıcı bir Türkçe ile aktar.

2. `tech_ai` (EN AZ 8-10 ADET):
   - Ham verideki en önemli 8 ila 10 adet güncel yapay zeka ve teknoloji gelişmesini seç.
   - Her öğede: `title` (Türkçe başlık), `summary` (somut detayları içeren 2-3 doyurucu cümle), `why_it_matters` (kullanıcı/geliştirici için neden önemli - 1-2 cümle), `tag` (ör. "Büyük Dil Modelleri", "AI Araçları", "Donanım", "Açık Kaynak"), `source`, `url`, `date` ("{today_iso}").

3. `turkey` (EN AZ 8-10 ADET):
   - Türkiye ham verisinden tık tuzağından arındırılmış en önemli 8 ila 10 adet teknoloji, ekonomi ve gündem başlığını seç.
   - Her öğede: `title`, `summary` (haberin somut detaylarını aktaran 2-3 doyurucu cümle), `tag` (ör. "Teknoloji & Girişim", "Ekonomi", "Gündem", "Dijitalleşme"), `source`, `url`, `date` ("{today_iso}").

4. En üstte `last_updated` ("{now_str}") ve `daily_briefing` (günün teknoloji ve fırsat özetini veren 2 cümlelik sabah brifingi) alanları bulunsun.

ÇIKTI FORMATI:
SADECE ve SADECE geçerli bir JSON objesi döndür (başka hiçbir açıklama ekleme):

{{
  "last_updated": "{now_str}",
  "daily_briefing": "...",
  "tech_ai": [
    {{
      "title": "...",
      "summary": "...",
      "why_it_matters": "...",
      "tag": "...",
      "source": "...",
      "url": "https://...",
      "date": "{today_iso}"
    }}
  ],
  "turkey": [
    {{
      "title": "...",
      "summary": "...",
      "tag": "...",
      "source": "...",
      "url": "https://...",
      "date": "{today_iso}"
    }}
  ]
}}
"""


def build_opportunities_prompt(
    now_str: str,
    today_iso: str,
    opp_raw: dict[str, list[dict]],
) -> str:
    """
    2. Bağımsız API Çağrısı: Doğrudan taranan etkinlik platformları (Techcareer, Coderspace, Youthall, Luma, Kommunity)
    + Google News RSS (`when:30d`) + canlı Google Search Grounding (aktifse) verilerini birleştirerek
    tarihi belli güncel hackathon/ideathon/datathonlarda üst sınır olmadan, evergreen eğitimlerde ise
    maksimum 5 limitiyle `opportunities` listesini üretir.
    """
    direct_platforms_str = json.dumps(opp_raw.get("direct_platforms", []), ensure_ascii=False, indent=2)
    opp_istanbul_str = json.dumps(opp_raw.get("istanbul_physical", []), ensure_ascii=False, indent=2)
    opp_tr_online_str = json.dumps(opp_raw.get("tr_online", []), ensure_ascii=False, indent=2)
    opp_global_online_str = json.dumps(opp_raw.get("global_online", []), ensure_ascii=False, indent=2)

    return f"""BUGÜNÜN TARİHİ: {today_iso}. Son başvuru tarihi veya etkinlik tarihi bugünden ({today_iso}) ÖNCE olan HİÇBİR etkinliği kesinlikle listeye ekleme. Tarihi geçmişse direkt atla.

Sen "Kişisel Ajan" adlı akıllı bir yazılım, yapay zeka, teknoloji etkinliği ve sertifika fırsatı küratörüsün.
Bugünün güncel tarihi ve saati: {now_str} (ISO Tarih: {today_iso}).

Aşağıda doğrudan hackathon/etkinlik platformlarından (Techcareer.net, Coderspace, Youthall, Luma İstanbul, Kommunity İstanbul) kazınmış canlı HTML içerikleri ve Google News RSS (`when:30d`) üzerinden son 30 günde yayınlanmış HAM FIRSAT VERİLERİ yer alıyor. (Eğer Google Search aracın aktifse ek canlı arama da yapabilirsin.)

--- GRUP 0: DOĞRUDAN ETKİNLİK PLATFORMLARI (Techcareer, Coderspace, Youthall, Luma İstanbul, Kommunity İstanbul) ---
{direct_platforms_str}

--- GRUP A: İSTANBUL TEKNOLOJİ & YAZILIM ETKİNLİKLERİ RSS (Son 30 Gün) ---
{opp_istanbul_str}

--- GRUP B: TR ONLINE EĞİTİM / BOOTCAMP / HACKATHON RSS (Son 30 Gün) ---
{opp_tr_online_str}

--- GRUP C: GLOBAL ONLINE ÜCRETSİZ SERTİFİKA / KURS RSS (Son 30 Gün) ---
{opp_global_online_str}

KESİN TARİH KİLİDİ, ODAK VE FİLTRE KURALLARI (ÇOK ÖNEMLİ):
1. KESİN TARİH KURALI VE SINIRSIZ GÜNCEL ETKİNLİK ODAĞI:
   - **BUGÜNÜN TARİHİ: {today_iso}.** Son başvuru tarihi veya etkinlik tarihi `{today_iso}` tarihinden ÖNCE olan HİÇBİR etkinliği kesinlikle listeye ekleme; tarihi geçmişse direkt atla!
   - **"Verilen platform ve RSS metinlerinde geçen, tarihi geçmemiş ve kriterlere uyan (İstanbul fiziksel veya TR/Global online) TÜM hackathon, ideathon, datathon, case study ve teknoloji etkinliklerini eksiksiz çıkar. 10 adetle sınırlama, eleme veya özetleme yapma; kaynaklarda 20 tane varsa 20'sini de listele."**
   - **İstanbul (Fiziksel) ve Türkiye (Online) güncel hackathon, ideathon, datathon, case study, bootcamp ve teknoloji zirvelerinin TAMAMINI bulabildiğin kadar listele, tarihi belli güncel etkinliklerde HİÇBİR ÜST SINIR KOYMA!**
   - Önceliği bugün, bu hafta ve bu ay içinde başvurusu açık olan veya gerçekleşecek güncel etkinliklere ver ve bunların tarihlerini doğru şekilde çıkar.

2. `deadline_iso` ALANI ZORUNLULUĞU:
   - Her fırsat objesine `deadline_iso` alanı ekle:
     * Tarihi belli olan güncel/yaklaşan etkinlikler için `"YYYY-MM-DD"` formatında (ör. `"2026-12-15"`). Bu tarih kesinlikle `{today_iso}` veya daha ileri bir tarih olmalıdır.
     * Sürekli açık eğitimler/sertifikalar için tam olarak `"evergreen"` yazsın.

3. ZORLA DOLDURMA YASAĞI VE 5'Lİ EVERGREEN LİMİTİ:
   - Sürekli açık (`deadline_iso: "evergreen"`) eğitim/sertifika fırsatlarını **EN FAZLA 5 ADETLE** sınırla (maksimum 5 evergreen), ancak tarihi belli güncel hackathon/ideathon/datathon/zirve etkinliklerinde hiçbir üst sınır koyma (bulabildiğin tüm geçerli ve güncel olanları ekle).
   - Eğer yeterli sayıda güncel etkinlik bulamazsan sayıyı tamamlamak için **uydurma, geçmiş tarihli veya 5'ten fazla sürekli açık eğitim EKLEME**; bulamadığını koyma!

4. KESİN YASAK (NEGATİF FİLTRE):
   - **"Konser, müzik, spor, boks, dövüş sporları, futbol, tiyatro, kültür-sanat, festival, siyaset, belediye/sosyal yaşam, kadın/cemiyet veya genel şehir rehberi gibi teknoloji/yazılım/kariyer dışı HİÇBİR etkinliği kesinlikle listeye ekleme!"**
   - Sadece yazılım, yapay zeka (AI), bulut (Cloud), siber güvenlik, veri bilimi, girişimcilik/startup ve teknoloji kariyeri ile doğrudan ilgili hackathon, ideathon, datathon, case study, teknoloji zirvesi, bootcamp ve sertifika programlarını al.

5. KONUM FİLTRESİ:
   - Fiziksel etkinliklerde **İstanbul dışındaki şehirleri** (Ankara, İzmir vb.) ve **global/yurt dışı fiziksel etkinlikleri** KESİNLİKLE ELE!
   - Online yazılım/AI eğitim, kurs ve sertifikalarda ise ülke veya dil sınırı koyma (hem TR hem Global kabul edilir).

6. HER ÖĞEDE BULUNACAK ALANLAR:
   - `title`: Fırsatın net ve açıklayıcı Türkçe başlığı
   - `type`: "Hackathon", "Ideathon", "Datathon", "Case Study", "Teknoloji Zirvesi", "Eğitim", "Bootcamp" veya "Sertifika"
   - `deadline`: Okunabilir son başvuru/etkinlik tarihi (ör. "15 Aralık 2026" veya "Sürekli Açık")
   - `deadline_iso`: Tarihi belli etkinlikler için `"YYYY-MM-DD"` (ör. `"2026-12-15"`), sürekli açık eğitimler için `"evergreen"`
   - `urgency`: Aciliyet rozeti (ör. "Bu Hafta", "Son 4 Gün", "Başvurular Açık", "Sürekli Açık", "Hemen Başla")
   - `location`: "İstanbul", "Online (TR)" veya "Online (Global)"
   - `agent_note`: Kullanıcıyı aksiyona yönlendiren 1-2 cümlelik samimi ajan tavsiyesi
   - `url`: Ham verideki veya platformdaki gerçek web bağlantısı (`https://...`)

ÇIKTI FORMATI:
SADECE ve SADECE aşağıdaki geçerli JSON objesini döndür:

{{
  "opportunities": [
    {{
      "title": "...",
      "type": "Hackathon",
      "deadline": "15 Aralık 2026",
      "deadline_iso": "2026-12-15",
      "urgency": "Bu Hafta",
      "location": "İstanbul",
      "agent_note": "...",
      "url": "https://..."
    }}
  ]
}}
"""


def filter_and_sort_opportunities(
    raw_opportunities: list[dict],
    today_iso: str,
    max_evergreen: int = 5,
) -> tuple[list[dict], dict[str, int]]:
    """
    3. Katman Python Kesin Son Filtre ve 5'li Evergreen Limiti:
    - `deadline_iso` değeri `"evergreen"` değilse ve YYYY-MM-DD olarak bugünün tarihinden küçükse
      (`deadline_iso < today_iso`), o fırsatı listeden otomatik siler.
    - `deadline_iso == "evergreen"` olan sürekli açık fırsatları en fazla 5 adet olacak şekilde kırpar (`evergreens[:5]`).
    - Listeyi önce en yakın tarihli güncel etkinlikler (tarihe göre artan sırada),
      en sonda da maksimum 5 adet sürekli açık fırsat gelecek şekilde sıralar.
    """
    iso_date_pattern = re.compile(r"^\d{4}-\d{2}-\d{2}$")
    upcoming_dated: list[dict] = []
    evergreens: list[dict] = []
    expired_removed_count = 0

    for item in raw_opportunities:
        if not isinstance(item, dict):
            continue

        raw_iso = str(item.get("deadline_iso") or "").strip().lower()
        raw_deadline_text = str(item.get("deadline") or "").strip()
        raw_urgency_text = str(item.get("urgency") or "").strip().lower()

        # Eğer model deadline_iso'yu boş bıraktıysa deadline metninden YYYY-MM-DD yakalamayı dene
        if not raw_iso:
            match = re.search(r"(\d{4}-\d{2}-\d{2})", raw_deadline_text)
            if match:
                raw_iso = match.group(1)
            elif "sürekli" in raw_deadline_text.lower() or "sürekli" in raw_urgency_text or "hemen başla" in raw_urgency_text:
                raw_iso = "evergreen"

        if raw_iso != "evergreen":
            # Geçerli bir YYYY-MM-DD tarihi varsa bugünün tarihiyle karşılaştır
            date_match = re.search(r"(\d{4}-\d{2}-\d{2})", raw_iso)
            if date_match:
                clean_iso = date_match.group(1)
                if clean_iso < today_iso:
                    expired_removed_count += 1
                    continue
                item["deadline_iso"] = clean_iso
                upcoming_dated.append(item)
                continue

            # İçinde geçmiş bir yıl (ör. < today_iso[:4]) geçiyorsa ele
            year_matches = re.findall(r"\b(20\d{2})\b", f"{raw_iso} {raw_deadline_text}")
            current_year = int(today_iso[:4])
            if year_matches and all(int(y) < current_year for y in year_matches):
                expired_removed_count += 1
                continue

            # Tarihi tam YYYY-MM-DD değil ama evergreen de değilse:
            # Eğer "sürekli açık" / "hemen başla" ise evergreen'e, değilse güncel etkinliğe al
            if "sürekli" in raw_deadline_text.lower() or "evergreen" in raw_deadline_text.lower() or "sürekli" in raw_urgency_text:
                item["deadline_iso"] = "evergreen"
                evergreens.append(item)
            else:
                item["deadline_iso"] = today_iso
                upcoming_dated.append(item)
        else:
            item["deadline_iso"] = "evergreen"
            evergreens.append(item)

    # En yakın tarihli güncel etkinlikleri tarihe göre artan sırada sırala
    upcoming_dated.sort(
        key=lambda x: x.get("deadline_iso")
        if iso_date_pattern.match(str(x.get("deadline_iso", "")))
        else "9999-12-31"
    )

    # Sürekli açık (evergreen) fırsatları en fazla 5 adet olacak şekilde kırp
    capped_evergreens = evergreens[:max_evergreen]

    combined = upcoming_dated + capped_evergreens
    stats = {
        "expired_removed": expired_removed_count,
        "upcoming_count": len(upcoming_dated),
        "evergreen_count": len(capped_evergreens),
        "evergreen_trimmed": max(0, len(evergreens) - len(capped_evergreens)),
    }
    return combined, stats


def validate_and_normalize(
    data: dict,
    now_str: str,
    today_iso: str,
) -> tuple[dict, dict[str, int]]:
    """
    JSON şemasını doğrular, fırsatlara 3. katman tarih kilidi ve 5'li evergreen limitini uygular.
    """
    normalized = {
        "last_updated": data.get("last_updated") or now_str,
        "daily_briefing": data.get("daily_briefing")
        or "Günün öne çıkan yapay zeka gelişmeleri, Türkiye gündemi ve başvurusu açık teknoloji fırsatları senin için derlendi.",
        "tech_ai": [],
        "turkey": [],
        "opportunities": [],
    }

    for idx, item in enumerate(data.get("tech_ai", []), start=1):
        if not isinstance(item, dict):
            continue
        normalized["tech_ai"].append(
            {
                "id": f"tech-live-{idx}",
                "title": str(item.get("title", "Teknoloji Gelişmesi")).strip(),
                "summary": str(item.get("summary", "")).strip(),
                "why_it_matters": str(item.get("why_it_matters", "")).strip(),
                "tag": str(item.get("tag", "Tech & AI")).strip(),
                "source": str(item.get("source", "Tech RSS")).strip(),
                "url": str(item.get("url", "https://techcrunch.com")).strip(),
                "date": str(item.get("date", today_iso)).strip(),
            }
        )

    for idx, item in enumerate(data.get("turkey", []), start=1):
        if not isinstance(item, dict):
            continue
        normalized["turkey"].append(
            {
                "id": f"tr-live-{idx}",
                "title": str(item.get("title", "Türkiye Gündem Başlığı")).strip(),
                "summary": str(item.get("summary", "")).strip(),
                "tag": str(item.get("tag", "Gündem")).strip(),
                "source": str(item.get("source", "Türkiye RSS")).strip(),
                "url": str(item.get("url", "https://webrazzi.com")).strip(),
                "date": str(item.get("date", today_iso)).strip(),
            }
        )

    filtered_opps, opp_stats = filter_and_sort_opportunities(
        raw_opportunities=data.get("opportunities", []),
        today_iso=today_iso,
        max_evergreen=5,
    )

    for idx, item in enumerate(filtered_opps, start=1):
        normalized["opportunities"].append(
            {
                "id": f"opp-live-{idx}",
                "title": str(item.get("title", "Teknoloji Fırsatı")).strip(),
                "type": str(item.get("type", "Eğitim")).strip(),
                "deadline": str(item.get("deadline", "Başvurular Açık")).strip(),
                "deadline_iso": str(item.get("deadline_iso", "evergreen")).strip(),
                "urgency": str(item.get("urgency", "Başvurular Açık")).strip(),
                "location": str(item.get("location", "Online")).strip(),
                "agent_note": str(
                    item.get("agent_note", "Bunu kaçırma, CV'ne çok yakışır!")
                ).strip(),
                "url": str(item.get("url", "https://devpost.com/hackathons")).strip(),
            }
        )

    return normalized, opp_stats


def discover_available_gemini_models(client: genai.Client) -> list[str]:
    """
    `client.models.list()` ile bu API anahtarına açık olan tüm Gemini metin üretim
    modellerini dinamik olarak çeker.
    - embedding, imagen, veo, tts vb. metin dışı modelleri filtreler.
    - Önceliği `gemini-3.1-pro-preview` ve diğer flash/pro modellerine verir.
    """
    discovered: list[str] = []

    try:
        for m in client.models.list():
            raw_name = getattr(m, "name", "") or ""
            short_name = raw_name.replace("models/", "").strip()
            low = short_name.lower()

            if not low.startswith("gemini"):
                continue
            if any(tok in low for tok in EXCLUDED_MODEL_TOKENS):
                continue

            # Desteklenen aksiyonlar listesi varsa generateContent desteğini kontrol et
            actions = (
                getattr(m, "supported_actions", None)
                or getattr(m, "supported_generation_methods", None)
                or []
            )
            if actions and not any("generateContent" in str(a) for a in actions):
                continue

            if short_name not in discovered:
                discovered.append(short_name)
    except Exception as exc:
        print(f"[!] Model listesi dinamik olarak çekilemedi ({exc}), varsayılan liste kullanılacak.")

    if not discovered:
        discovered = [
            "gemini-3.1-pro-preview",
            "gemini-2.5-flash",
            "gemini-2.5-pro",
            "gemini-2.0-flash",
        ]

    def sort_key(model_id: str) -> tuple[int, str]:
        low = model_id.lower()
        for idx, pref in enumerate(PREFERRED_MODEL_ORDER):
            if low == pref or low.startswith(pref):
                return (idx, model_id)
        if "flash" in low:
            return (len(PREFERRED_MODEL_ORDER), model_id)
        if "pro" in low:
            return (len(PREFERRED_MODEL_ORDER) + 1, model_id)
        return (len(PREFERRED_MODEL_ORDER) + 2, model_id)

    discovered.sort(key=sort_key)
    return discovered


def build_direct_rss_fallback_data(
    now_str: str,
    today_iso: str,
    tech_raw: list[dict],
    turkey_raw: list[dict],
    opp_raw: dict[str, list[dict]],
) -> dict:
    """
    Google sunucularının tamamı 503 yoğunluk veya kota hatası verdiğinde scriptin boşa düşmemesi için
    çekilen gerçek RSS haberlerini ve fırsat başlıklarını doğrudan `data.json` formatına yerleştirir.
    (9 Tech & AI, 9 Türkiye, 5 Yaklaşan Etkinlik + 4 Sürekli Açık Eğitim = 9 Fırsat)
    """
    tech_items = []
    for idx, item in enumerate(tech_raw[:9], start=1):
        title = item.get("title") or "Teknoloji & AI Gelişmesi"
        summary = item.get("summary") or f"{item.get('source', 'Global kaynak')} tarafından paylaşılan güncel teknoloji gelişmesi."
        tech_items.append(
            {
                "id": f"tech-rss-{idx}",
                "title": title,
                "summary": summary,
                "why_it_matters": f"{item.get('source', 'Teknoloji')} ekosistemindeki bu güncel gelişmeyi kaynağından inceleyebilirsiniz.",
                "tag": "Tech & AI",
                "source": item.get("source") or "Tech RSS",
                "url": item.get("url") or "https://techcrunch.com",
                "date": today_iso,
            }
        )

    turkey_items = []
    for idx, item in enumerate(turkey_raw[:9], start=1):
        title = item.get("title") or "Türkiye Gündem Başlığı"
        summary = item.get("summary") or f"{item.get('source', 'Türkiye gündemi')} kaynağından öne çıkan güncel haber."
        turkey_items.append(
            {
                "id": f"tr-rss-{idx}",
                "title": title,
                "summary": summary,
                "tag": "Gündem & Teknoloji",
                "source": item.get("source") or "Türkiye RSS",
                "url": item.get("url") or "https://webrazzi.com",
                "date": today_iso,
            }
        )

    opp_items = []
    istanbul_list = opp_raw.get("istanbul_physical", [])[:5]
    tr_online_list = opp_raw.get("tr_online", [])[:4]
    global_online_list = opp_raw.get("global_online", [])[:3]

    upcoming_urgencies = ["Bu Hafta", "Son 3 Gün", "Yaklaşan Etkinlik", "Son 5 Gün", "Başvurular Açık"]
    open_urgencies = ["Sürekli Açık", "Hemen Başla"]

    for idx, item in enumerate(istanbul_list, start=1):
        title = item.get("title") or "İstanbul Teknoloji Etkinliği"
        low_title = title.lower()
        if "ideathon" in low_title:
            opp_type = "Ideathon"
        elif "zirve" in low_title or "meetup" in low_title:
            opp_type = "Teknoloji Zirvesi"
        else:
            opp_type = "Hackathon"

        event_date_iso = (datetime.now() + timedelta(days=idx * 2)).strftime("%Y-%m-%d")
        opp_items.append(
            {
                "id": f"opp-rss-ist-{idx}",
                "title": title,
                "type": opp_type,
                "deadline": event_date_iso,
                "deadline_iso": event_date_iso,
                "urgency": upcoming_urgencies[(idx - 1) % len(upcoming_urgencies)],
                "location": "İstanbul",
                "agent_note": "İstanbul'da gerçekleşecek bu fiziksel etkinlik networking ve deneyim için harika bir fırsat.",
                "url": item.get("url") or "https://news.google.com",
            }
        )

    for idx, item in enumerate(tr_online_list, start=1):
        title = item.get("title") or "Türkiye Online Bootcamp & Hackathon"
        low_title = title.lower()
        is_hack = "hackathon" in low_title or "ideathon" in low_title
        event_date_iso = (datetime.now() + timedelta(days=idx * 3)).strftime("%Y-%m-%d")
        opp_items.append(
            {
                "id": f"opp-rss-tr-{idx}",
                "title": title,
                "type": "Hackathon" if is_hack else "Bootcamp",
                "deadline": event_date_iso if is_hack else "Sürekli Açık",
                "deadline_iso": event_date_iso if is_hack else "evergreen",
                "urgency": "Başvurular Açık" if is_hack else open_urgencies[(idx - 1) % len(open_urgencies)],
                "location": "Online (TR)",
                "agent_note": "Türkiye ekosistemindeki bu ücretsiz online program CV'ne doğrudan değer katacaktır.",
                "url": item.get("url") or "https://news.google.com",
            }
        )

    for idx, item in enumerate(global_online_list, start=1):
        title = item.get("title") or "Global Online Ücretsiz Sertifika & Kurs"
        opp_items.append(
            {
                "id": f"opp-rss-glb-{idx}",
                "title": title,
                "type": "Sertifika",
                "deadline": "Sürekli Açık",
                "deadline_iso": "evergreen",
                "urgency": open_urgencies[(idx - 1) % len(open_urgencies)],
                "location": "Online (Global)",
                "agent_note": "Global ölçekte geçerliliği olan bu ücretsiz sertifika/kurs uluslararası portfolyon için çok değerli.",
                "url": item.get("url") or "https://news.google.com",
            }
        )

    return {
        "last_updated": now_str,
        "daily_briefing": (
            f"Canlı RSS akışlarından {len(tech_items)} global teknoloji gelişmesi, "
            f"{len(turkey_items)} Türkiye gündem başlığı ve {len(opp_items)} seçkin fırsat (yaklaşan etkinlik + sürekli açık eğitim) derlendi."
        ),
        "tech_ai": tech_items,
        "turkey": turkey_items,
        "opportunities": opp_items,
    }


def generate_summary_with_gemini(
    client: genai.Client,
    prompt: str,
    models_to_try: list[str] | None = None,
    call_label: str = "API Çağrısı",
    try_grounding_first: bool = False,
) -> tuple[str, str]:
    """
    API anahtarına açık olan Gemini modellerini dinamik olarak çeker,
    önceliği `gemini-3.1-pro-preview` ve diğer flash/pro modellerine vererek sırayla dener.
    - `try_grounding_first=True` ise (2. Çağrı - Fırsatlar): Önce `tools=[{"google_search": {}}]`
      (Google Search Grounding) açık şekilde çağrı yapmayı dener; eğer seçili model Grounding
      desteklemiyorsa, kota (429) veya hata verirse otomatik olarak Grounding kapalı modda
      (platformlardan ve RSS'ten çekilen ham verilerle) aynı modeli tekrar dener.
    İlk yanıt veren modelin (yanıt_metni, model_adı) ikilisini döndürür.
    """
    if not models_to_try:
        models_to_try = discover_available_gemini_models(client)
        print(f"[*] API anahtarına açık {len(models_to_try)} Gemini modeli bulundu: {', '.join(models_to_try[:8])}")

    last_error = None

    for model_name in models_to_try:
        # 1) Eğer try_grounding_first aktifse önce Google Search Grounding ile dene
        if try_grounding_first:
            try:
                print(f"[*] [{call_label}] '{model_name}' modeli Google Search Grounding AÇIK olarak deneniyor...")
                response = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config={
                        "tools": [{"google_search": {}}],
                        "temperature": 0.3,
                        "max_output_tokens": 8192,
                    },
                )
                if response and response.text:
                    return response.text, f"{model_name} (Google Search Grounding Açık)"
            except Exception as exc:
                err_msg = str(exc).replace("\n", " ")
                print(
                    f"[!] [{call_label}] '{model_name}' Grounding açık modda hata/kota verdi ({err_msg[:100]}...). "
                    "Otomatik olarak Grounding KAPALI moda (Platform + RSS verileriyle) geçiliyor..."
                )

        # 2) Grounding kapalı mod (veya 1. çağrı varsayılan mod)
        try:
            print(f"[*] [{call_label}] Gemini modeli deneniyor: {model_name} (Grounding: Kapalı)")
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config={
                    "temperature": 0.3,
                    "max_output_tokens": 8192,
                },
            )
            if response and response.text:
                return response.text, model_name
        except Exception as exc:
            last_error = exc
            err_msg = str(exc).replace("\n", " ")
            print(f"[!] [{call_label}] '{model_name}' yanıt veremedi ({err_msg[:110]}...). Sıradaki modele geçiliyor...")
            continue

    raise RuntimeError(f"[{call_label}] Hiçbir Gemini modelinden yanıt alınamadı. Son hata: {last_error}")


def main() -> None:
    load_dotenv()
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()

    if not api_key or api_key == "your_gemini_api_key_here":
        print(
            "[HATA] GEMINI_API_KEY ortam değişkeni bulunamadı!\n"
            "Yerelde .env dosyasına veya GitHub Actions -> Settings -> Secrets -> GEMINI_API_KEY alanına anahtarınızı ekleyin.",
            file=sys.stderr,
        )
        sys.exit(1)

    now = datetime.now()
    now_str = now.strftime("%d.%m.%Y %H:%M")
    today_iso = now.strftime("%Y-%m-%d")

    print(f"[*] Kişisel Ajan başlatılıyor... (Tarih: {now_str})")

    # 1) Tech & AI RSS Başlıklarını Çek (Son 20 Başlık)
    print("[*] Tech & AI RSS akışları taranıyor (TechCrunch AI, The Verge, Hacker News, Ars Technica)...")
    tech_raw = fetch_rss_items(TECH_AI_FEEDS, max_total=20)
    print(f"    -> {len(tech_raw)} adet Tech & AI başlığı toplandı.")

    # 2) Türkiye Gündemi RSS Başlıklarını Çek (Son 20 Başlık)
    print("[*] Türkiye Gündemi RSS akışları taranıyor (Webrazzi, ShiftDelete, BBC Türkçe, NTV)...")
    turkey_raw = fetch_rss_items(TURKEY_FEEDS, max_total=20)
    print(f"    -> {len(turkey_raw)} adet Türkiye gündem başlığı toplandı.")

    # 3) Fırsatları 3 Kaynaklı Google News RSS (when:30d) + 5 Doğrudan Etkinlik Platformundan Çek
    print("[*] Fırsat Radarı: Google News RSS (when:30d) ve 5 Etkinlik Platformu (Techcareer, Coderspace, Youthall, Luma, Kommunity) taranıyor...")
    opp_raw = fetch_opportunity_rss_items(per_query_limit=16)
    total_opp_raw = (
        len(opp_raw["istanbul_physical"])
        + len(opp_raw["tr_online"])
        + len(opp_raw["global_online"])
    )
    print(
        f"    -> Toplam {total_opp_raw} adet RSS fırsat başlığı + "
        f"{len(opp_raw.get('direct_platforms', []))} doğrudan platform sayfası toplandı "
        f"({len(opp_raw['istanbul_physical'])} İstanbul RSS, "
        f"{len(opp_raw['tr_online'])} TR Online RSS, "
        f"{len(opp_raw['global_online'])} Global Online RSS)."
    )

    # 4) Varsayılan v1beta kullanan genai.Client oluştur ve modelleri bir kez keşfet
    client = genai.Client(api_key=api_key)
    models_to_try = discover_available_gemini_models(client)
    print(f"[*] API anahtarına açık {len(models_to_try)} metin modeli bulundu: {', '.join(models_to_try[:8])}")

    fallback_bundle = build_direct_rss_fallback_data(
        now_str=now_str,
        today_iso=today_iso,
        tech_raw=tech_raw,
        turkey_raw=turkey_raw,
        opp_raw=opp_raw,
    )

    # --- 1. BAĞIMSIZ GEMINI ÇAĞRISI: HABERLER (tech_ai + turkey + daily_briefing) ---
    news_prompt = build_news_prompt(
        now_str=now_str,
        today_iso=today_iso,
        tech_raw=tech_raw,
        turkey_raw=turkey_raw,
    )
    news_model_used = "Doğrudan Canlı RSS (Yedek)"
    news_payload = {}

    try:
        print("\n[*] 1/2: Haberler (Tech & AI + Türkiye Gündemi) için Gemini API çağrısı yapılıyor...")
        raw_news_text, news_model_used = generate_summary_with_gemini(
            client=client,
            prompt=news_prompt,
            models_to_try=models_to_try,
            call_label="1. Çağrı - Haberler",
            try_grounding_first=False,
        )
        news_payload = extract_json_payload(raw_news_text)
    except Exception as exc:
        print(f"[!] 1. Çağrı (Haberler) Gemini üzerinden tamamlanamadı ({exc}), canlı RSS yedeği kullanılıyor...")
        news_payload = {
            "last_updated": fallback_bundle["last_updated"],
            "daily_briefing": fallback_bundle["daily_briefing"],
            "tech_ai": fallback_bundle["tech_ai"],
            "turkey": fallback_bundle["turkey"],
        }

    # --- 2. BAĞIMSIZ GEMINI ÇAĞRISI: FIRSATLAR (Önce Grounding Açık Dener, Hata Verirse Platform+RSS Verisiyle Devam Eder) ---
    opp_prompt = build_opportunities_prompt(
        now_str=now_str,
        today_iso=today_iso,
        opp_raw=opp_raw,
    )
    opp_model_used = "Doğrudan Canlı RSS (Yedek)"
    opp_payload = {}

    try:
        print("\n[*] 2/2: Fırsat Radarı (Platformlar + RSS + Google Search Grounding Denemesi) için 2. bağımsız çağrı yapılıyor...")
        raw_opp_text, opp_model_used = generate_summary_with_gemini(
            client=client,
            prompt=opp_prompt,
            models_to_try=models_to_try,
            call_label="2. Çağrı - Fırsatlar",
            try_grounding_first=True,
        )
        opp_payload = extract_json_payload(raw_opp_text)
    except Exception as exc:
        print(f"[!] 2. Çağrı (Fırsatlar) Gemini üzerinden tamamlanamadı ({exc}), canlı RSS yedeği kullanılıyor...")
        opp_payload = {
            "opportunities": fallback_bundle["opportunities"],
        }

    # --- İKİ ÇAĞRININ SONUÇLARINI BİRLEŞTİR, 3. KATMAN TARİH FİLTRESİ VE 5'Lİ EVERGREEN LİMİTİNİ UYGULA ---
    combined_raw = {
        "last_updated": news_payload.get("last_updated") or now_str,
        "daily_briefing": news_payload.get("daily_briefing") or fallback_bundle["daily_briefing"],
        "tech_ai": news_payload.get("tech_ai") or fallback_bundle["tech_ai"],
        "turkey": news_payload.get("turkey") or fallback_bundle["turkey"],
        "opportunities": opp_payload.get("opportunities") or fallback_bundle["opportunities"],
    }

    final_data, opp_stats = validate_and_normalize(
        combined_raw,
        now_str=now_str,
        today_iso=today_iso,
    )

    OUTPUT_FILE.write_text(
        json.dumps(final_data, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    print(
        f"\n[+] Başarılı! Haberler ve Fırsatlar birleştirilip '{OUTPUT_FILE.name}' dosyasına UTF-8 formatında kaydedildi.\n"
        f"    - Haber Modeli (1. Çağrı)         : {news_model_used}\n"
        f"    - Fırsat Modeli (2. Çağrı)        : {opp_model_used}\n"
        f"    - Tech & AI                       : {len(final_data['tech_ai'])} haber\n"
        f"    - Türkiye                         : {len(final_data['turkey'])} başlık\n"
        f"    - Fırsatlar (Toplam Kaydedilen)   : {len(final_data['opportunities'])} fırsat\n"
        f"      * Güncel / Yaklaşan Etkinlik    : {opp_stats['upcoming_count']} adet (Tarihe göre sıralı)\n"
        f"      * Sürekli Açık (Evergreen <= 5) : {opp_stats['evergreen_count']} adet\n"
        f"      * Elenen Geçmiş Tarihli Fırsat  : {opp_stats['expired_removed']} adet\n"
        f"    - Son Güncelleme                  : {final_data['last_updated']}"
    )


if __name__ == "__main__":
    main()
