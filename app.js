/**
 * Kişisel Ajan — iOS 18 Anımsatıcılar & Windows 11 Fluent Design Hibrit Uygulama Mantığı
 * - Sekme 1 (Planlayıcı): 4 Özet Kartı, Günlük/Haftalık/Aylık İnteraktif Takvim, Rutin Tekrarları, .ics Takvim İndirme
 * - Sekme 2, 3, 4: İleride gerçek AI ajanının üreteceği JSON'a doğrudan bağlanabilen `mockData` mimarisi
 */

const STORAGE_KEY = "kisisel_ajan_fluent_tasks_v2";
const NOTES_STORAGE_KEY = "kisisel_ajan_fluent_notes_v1";
const TASTE_STORAGE_KEY = "kisisel_ajan_fluent_taste_v1";
const WISHLIST_STORAGE_KEY = "kisisel_ajan_fluent_wishlist_v1";
const SHOPPING_CATEGORIES_STORAGE_KEY = "shopping_categories";
const GEMINI_USER_API_KEY_STORAGE = "gemini_user_api_key";
const TAVILY_USER_API_KEY_STORAGE = "tavily_user_api_key";
const ASSISTANT_CHAT_STORAGE_KEY = "kisisel_ajan_assistant_chat_v1";
const GROQ_API_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const TAVILY_API_ENDPOINT = "https://api.tavily.com/search";
const ASSISTANT_GROQ_MODELS = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "llama-3.3-70b-versatile"
];

// Firebase Auth + Firestore Kurulumu (Compat SDK — Çevrimdışı Dayanıklı)
const firebaseConfig = {
  apiKey: "AIzaSyC1cOTrt1ISDEPTo7thB18TeP-LZvm9dIk",
  authDomain: "kisisel-ajan-c2c47.firebaseapp.com",
  projectId: "kisisel-ajan-c2c47",
  storageBucket: "kisisel-ajan-c2c47.firebasestorage.app",
  messagingSenderId: "900693224405",
  appId: "1:900693224405:web:26593671303f8e44852b5c"
};

let db = null;
let auth = null;
try {
  if (typeof firebase !== "undefined" && firebase.initializeApp) {
    if (!firebase.apps || firebase.apps.length === 0) {
      firebase.initializeApp(firebaseConfig);
    }
    if (firebase.firestore) {
      db = firebase.firestore();
      db.enablePersistence({ synchronizeTabs: true }).catch(() => {
        // Çoklu sekme veya gizli modda persistence desteklenmezse sessizce devam et
      });
    }
    if (firebase.auth) {
      auth = firebase.auth();
    }
  }
} catch (err) {
  console.warn("Firebase başlatılamadı, çevrimdışı localStorage modu aktif:", err);
  db = null;
  auth = null;
}

const CLOUD_CLIENT_ID = "client-" + Math.random().toString(36).slice(2, 10);
let currentUser = null;
let sharedCloudApiKeys = {
  groqApiKey: "",
  tavilyApiKey: ""
};
let cloudUnsubscribe = null;
let cloudSyncDebounceTimer = null;
let isApplyingRemoteSnapshot = false;
let isInitializingLocalStorage = false;
let lastSyncedDataHash = "";

const DEFAULT_SHOPPING_CATEGORIES = [
  { key: "Ev", label: "Ev", emoji: "🏠", icon: "home", color: "#0a84ff", bg: "rgba(10, 132, 255, 0.18)", isDefault: true },
  { key: "Teknoloji", label: "Teknoloji", emoji: "💻", icon: "laptop", color: "#bf5af2", bg: "rgba(191, 90, 242, 0.18)", isDefault: true },
  { key: "Hobi", label: "Hobi", emoji: "🎨", icon: "palette", color: "#ff9f0a", bg: "rgba(255, 159, 10, 0.18)", isDefault: true },
  { key: "Keyfi", label: "Keyfi", emoji: "✨", icon: "sparkles", color: "#30d158", bg: "rgba(48, 209, 88, 0.18)", isDefault: true }
];

const CUSTOM_SHOPPING_CATEGORY_PALETTE = [
  { color: "#64d2ff", bg: "rgba(100, 210, 255, 0.18)" },
  { color: "#ff375f", bg: "rgba(255, 55, 95, 0.18)" },
  { color: "#5e5ce6", bg: "rgba(94, 92, 230, 0.2)" },
  { color: "#ffd60a", bg: "rgba(255, 214, 10, 0.18)" },
  { color: "#30b0c7", bg: "rgba(48, 176, 199, 0.18)" },
  { color: "#ff9f0a", bg: "rgba(255, 159, 10, 0.18)" }
];

// Kategori Renk Paleti (iOS 18 & Windows 11 System Colors)
const CATEGORY_META = {
  "İş/Ders": { color: "#0a84ff", bg: "rgba(10, 132, 255, 0.16)" },
  "Ödev/Sunum": { color: "#ff9f0a", bg: "rgba(255, 159, 10, 0.16)" },
  "İlaç": { color: "#ff453a", bg: "rgba(255, 69, 58, 0.16)" },
  "Spor": { color: "#30d158", bg: "rgba(48, 209, 88, 0.16)" },
  "Kişisel": { color: "#bf5af2", bg: "rgba(191, 90, 242, 0.16)" }
};

// Notlarım Kategori Renk Paleti
const NOTE_CATEGORY_META = {
  "Günlük": { color: "#0a84ff", bg: "rgba(10, 132, 255, 0.16)" },
  "Fikir": { color: "#bf5af2", bg: "rgba(191, 90, 242, 0.18)" },
  "Ders / İş": { color: "#ff9f0a", bg: "rgba(255, 159, 10, 0.16)" },
  "Genel": { color: "#30d158", bg: "rgba(48, 209, 88, 0.16)" }
};

const WEEKDAY_NAMES_SHORT = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"];
const WEEKDAY_MONDAY_FIRST = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];

/**
 * Yardımcı: Date nesnesini YYYY-MM-DD formatına çevirir
 */
function toISODateString(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Yardımcı: Bugünden +/- gün farkıyla YYYY-MM-DD üretir
 */
function getRelativeDateISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return toISODateString(d);
}

/**
 * İlk açılışta yüklenecek 4 gerçekçi örnek görev ve kalıcı rutin
 * Not: `lastCompletedDate` alanı "YYYY-MM-DD" formatında en son tamamlandığı günü tutar.
 * Tekrarlayan rutinler (`daily` / `weekly`) yeni bir günde `lastCompletedDate !== todayISO`
 * olduğu için otomatik olarak sıfırlanmış (aktif) görünür.
 */
function getInitialSampleTasks() {
  const todayISO = getRelativeDateISO(0);
  const yesterdayISO = getRelativeDateISO(-1);

  return [
    {
      id: "task-seed-1",
      title: "Omega-3 & D3K2 Vitamin Takviyesi",
      category: "İlaç",
      date: todayISO,
      time: "21:00",
      repeat: "daily",
      persistent: true,
      weekdays: [],
      notes: "Akşam yemeğinden hemen sonra tok karnına alınacak.",
      completed: false,
      lastCompletedDate: yesterdayISO
    },
    {
      id: "task-seed-2",
      title: "Fonksiyonel Kuvvet & Kardiyo Antrenmanı",
      category: "Spor",
      date: todayISO,
      time: "18:30",
      repeat: "weekly",
      persistent: true,
      weekdays: [1, 3, 5], // Pzt, Çar, Cum
      notes: "45 dk ağırlık + 15 dk HIIT soğuma.",
      completed: false,
      lastCompletedDate: null
    },
    {
      id: "task-seed-3",
      title: "Çoklu-Ajan Sistemleri Mimari Sunum Hazırlığı",
      category: "Ödev/Sunum",
      date: todayISO,
      time: "14:00",
      repeat: "once",
      persistent: false,
      weekdays: [],
      notes: "Slayt 8-15 arası diyagramları ve benchmark tablolarını tamamla.",
      completed: false,
      lastCompletedDate: null
    },
    {
      id: "task-seed-4",
      title: "Haftalık Kod İncelemesi & GitHub Repo Temizliği",
      category: "İş/Ders",
      date: todayISO,
      time: "10:30",
      repeat: "weekly",
      persistent: true,
      weekdays: [0, 6], // Cmt, Paz
      notes: "Açık PR'ları ve bağımlılık güncellemelerini kontrol et.",
      completed: false,
      lastCompletedDate: null
    }
  ];
}

/**
 * SEKME 2 (Tech & AI), SEKME 3 (Türkiye), SEKME 4 (Fırsatlar) için yedek (fallback) veri objesi.
 * `agent.py` çalıştırılıp `data.json` üretildiğinde uygulama otomatik olarak canlı JSON verisini kullanır;
 * `data.json` henüz mevcut değilse hata vermeden bu `mockData` gösterilir.
 */
const mockData = {
  last_updated: "Örnek Veri (agent.py ile canlı güncelleyin)",
  daily_briefing:
    "Bugün yapay zeka dünyasında çoklu-ajan orkestrasyonu ve cihaz içi WebGPU modelleri öne çıkıyor. Türkiye'de üretken AI girişimlerine yeni fonlar açıklanırken, başvurusu açık 3 önemli teknoloji fırsatını takvimine ekleyebilirsin.",
  tech_ai: [
    {
      id: "tech-101",
      tag: "Otonom Ajanlar",
      date: "Bugün • 09:40",
      title: "Çoklu-Ajan (Multi-Agent) Orkestrasyonunda Yerel Bellek ve Araç Kullanımı Standartlaşıyor",
      summary:
        "Yeni nesil kişisel yapay zeka ajanları; takvim, kod tabanı ve belge akışlarını tek bir merkezi model yerine uzmanlaşmış alt ajanlara devrederek gecikmeyi %55 azaltıyor.",
      why_it_matters:
        "Kendi geliştirdiğin ajan projelerinde tek büyük prompt yerine modüler alt ajan mimarisine geçerek hem API maliyetini düşürebilir hem de doğruluk oranını artırabilirsin.",
      source: "AI Systems Weekly",
      url: "https://github.com/trending"
    },
    {
      id: "tech-102",
      tag: "Cihaz İçi Yapay Zeka",
      date: "Bugün • 11:15",
      title: "NPU Destekli Windows 11 ve Mobil Tarayıcılarda WebGPU LLM Performans Sıçraması",
      summary:
        "Kuantize edilmiş 4-bit küçük dil modelleri artık internet bağlantısı gerektirmeden doğrudan PWA istemcileri içinde saniyede 45 token üretim hızına ulaşıyor.",
      why_it_matters:
        "Sunucu maliyeti olmadan tamamen tarayıcı içinde çalışan, gizlilik odaklı kişisel yapay zeka web uygulamaları geliştirmek artık mümkün.",
      source: "Silicon & Edge Digest",
      url: "https://web.dev/articles/ai"
    },
    {
      id: "tech-103",
      tag: "Geliştirici Araçları",
      date: "Dün • 18:20",
      title: "Model Context Protocol (MCP) ile Kişisel Veri Kaynaklarını Güvenli Bağlama Rehberi",
      summary:
        "Yerel veritabanları, not uygulamaları ve takvim servislerinin standart bir protokol üzerinden yapay zeka ajanlarına yetki kontrollü açılması kurumsal adaptasyonu hızlandırdı.",
      why_it_matters:
        "Farklı veri kaynakları için her seferinde özel entegrasyon yazmak yerine tek bir standart konektörle ajanlarını tüm araçlarına bağlayabilirsin.",
      source: "DevTools Radar",
      url: "https://modelcontextprotocol.io"
    }
  ],
  turkey: [
    {
      id: "tr-201",
      tag: "Girişim & Yatırım",
      date: "Gündem Özeti • Sabah",
      title: "Türkiye Teknoloji Ekosisteminde Üretken Yapay Zeka ve Dikey SaaS Girişimlerine Yeni Fon",
      summary:
        "İstanbul ve Ankara merkezli teknoparklarda geliştirilen B2B yapay zeka asistanları, Avrupa ve MENA pazarına açılmak üzere Seri A öncesi köprü yatırımlarını tamamladı.",
      bullets: [
        "Yerli doğal dil işleme ve Türkçe ses sentezi modellerinde akademik iş birlikleri genişliyor.",
        "Bulut altyapı ve yeşil veri merkezi yatırımlarında yeni Ar-Ge teşvik paketi yürürlüğe girdi."
      ],
      source: "Türkiye Teknoloji Masası",
      url: "https://webrazzi.com"
    },
    {
      id: "tr-202",
      tag: "Finans & Dijitalleşme",
      date: "Gündem Özeti • Öğle",
      title: "Açık Bankacılık, FAST Katman Servisleri ve Dijital Cüzdan Kullanımında Yeni Rekor",
      summary:
        "Bireysel kullanıcıların abonelik takibi, otomatik tasarruf ve anlık mikro ödeme işlemlerinde yapay zeka destekli finansal asistanları tercih etme oranı hızla yükseliyor.",
      bullets: [
        "FinTech ekosisteminde siber güvenlik ve sıfır-güven (Zero Trust) doğrulama standartları güncellendi.",
        "Üniversite öğrencilerine yönelik açık kaynak yazılım ve siber güvenlik kamplarına başvurular başladı."
      ],
      source: "Ekonomi & Dijital Bülten",
      url: "https://www.bloomberght.com"
    },
    {
      id: "tr-203",
      tag: "Akademi & Sanayi",
      date: "Gündem Özeti • Akşam",
      title: "Otonom Sistemler ve Savunma Teknolojilerinde Gömülü Yapay Zeka Yarışmaları Duyuruldu",
      summary:
        "Mühendislik fakülteleri ve Ar-Ge merkezlerinin ortaklaşa yürüttüğü insansız sistemler ile gerçek zamanlı görüntü işleme projelerine mentorluk ve laboratuvar desteği verilecek.",
      bullets: [
        "Takım başvurularında disiplinlerarası proje dosyaları önceliklendirilecek.",
        "Finalist ekiplere ulusal teknoloji zirvesinde prototip sergileme imkanı sunulacak."
      ],
      source: "Ar-Ge Gündemi",
      url: "https://www.teknofest.org"
    }
  ],
  opportunities: [
    {
      id: "opp-301",
      type: "Hackathon",
      urgency: "Son 4 Gün",
      location: "İstanbul (Hibrit & Online)",
      deadline: getRelativeDateISO(4),
      eventTime: "10:00",
      title: "Autonomous AI Agents & Personal Copilot Hackathon",
      summary:
        "48 saat boyunca gerçek dünya problemlerini çözen otonom ajanlar, sesli asistanlar ve iş akışı otomasyonları geliştiriyoruz. Dereceye giren takımlara ödül ve API kredisi.",
      agent_note:
        "Bunu kaçırma, CV'ne çok yakışır! 'Çoklu-Ajan Sistemleri Mimari Sunumu' görevinle doğrudan örtüşüyor; mevcut mimarini prototipe dönüştürüp katılabilirsin.",
      organizer: "AI Geliştirici Topluluğu",
      url: "https://devpost.com/hackathons"
    },
    {
      id: "opp-302",
      type: "Eğitim",
      urgency: "Son 6 Gün",
      location: "Online Canlı Kamp",
      deadline: getRelativeDateISO(6),
      eventTime: "19:30",
      title: "İleri Seviye LLM Mühendisliği, RAG ve Ajan Belleği Sertifika Programı",
      summary:
        "Vektör veritabanları, hibrit arama, fonksiyon çağırma (tool calling) ve ajan değerlendirme (evals) metrikleri üzerine ücretsiz uygulamalı mühendislik eğitimi.",
      agent_note:
        "Ücretsiz sertifikası LinkedIn ve CV için harika bir referans. Akşam 19:30'da olduğu için Pzt/Çar/Cum 18:30 spor rutininle de çakışmıyor.",
      organizer: "AI Engineering Academy",
      url: "https://www.deeplearning.ai/short-courses/"
    },
    {
      id: "opp-303",
      type: "Zirve",
      urgency: "Başvurular Açık",
      location: "İstanbul Kongre Merkezi & Online",
      deadline: getRelativeDateISO(9),
      eventTime: "09:30",
      title: "Geleceğin Arayüzleri: Fluent Design, Spatial Computing & AI Summit",
      summary:
        "Modern işletim sistemi arayüzleri, cihaz içi yapay zeka entegrasyonları ve yeni nesil insan-bilgisayar etkileşimi üzerine baş mühendislerin katıldığı tam günlük zirve.",
      agent_note:
        "Erken kayıt kontenjanı dolmak üzere. Hemen takvimine (.ics) ekleyip ücretsiz öğrenci/geliştirici davetiye kaydını tamamlamanı öneririm.",
      organizer: "Design & Systems Guild",
      url: "https://lu.ma"
    }
  ]
};

// Aktif Besleme Verisi (Başlangıçta mockData, data.json yüklendiğinde canlı veriyle güncellenir)
let activeFeedData = { ...mockData };

// Uygulama Durumu (State)
const state = {
  activeTab: "planner",
  tasks: [],
  notes: [],
  noteCategoryFilter: "Tümü",
  noteSearchQuery: "",
  editingNoteId: null,
  tasteItems: [],
  tasteSubView: "both", // 'both' | 'food' | 'media'
  tasteSortBy: "score_desc", // 'score_desc' | 'newest'
  tasteSearchQuery: "",
  wishlistItems: [],
  shoppingCategories: [],
  wishlistCategoryFilter: "Tümü", // 'Tümü' | dinamik kategori key'i
  assistantMessages: [],
  assistantBusy: false,
  assistantWebSearchEnabled: false,
  summaryFilter: "today", // 'today' | 'scheduled' | 'routines' | 'completed'
  categoryFilter: "Tümü",
  calendarMode: "monthly", // 'daily' | 'weekly' | 'monthly'
  selectedDateISO: getRelativeDateISO(0),
  viewMonthDate: new Date()
};

/**
 * XSS Korumalı HTML Kaçışı
 */
function escapeHTML(str = "") {
  const div = document.createElement("div");
  div.textContent = String(str);
  return div.innerHTML;
}

/**
 * Lucide İkonlarını Yeniler
 */
function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
}

/**
 * Yardımcı: Verilen YYYY-MM-DD tarihinin içinde bulunduğu haftanın Pazar gününü (YYYY-MM-DD) döndürür
 */
function getEndOfWeekSundayISO(dateISO) {
  const d = new Date((dateISO || getRelativeDateISO(0)) + "T00:00:00");
  const day = d.getDay(); // 0=Paz, 1=Pzt ... 6=Cmt
  const diffToSunday = day === 0 ? 0 : 7 - day;
  d.setDate(d.getDate() + diffToSunday);
  return toISODateString(d);
}

/**
 * Bir görevin `persistent: true` ("Ben silene kadar her hafta/gün tekrar etsin") olup olmadığını kontrol eder
 */
function isForeverRoutine(task) {
  if (!task || !task.repeat || task.repeat === "once") return false;
  if (typeof task.persistent === "boolean") {
    return task.persistent;
  }
  return (task.repeatDuration || "forever") === "forever";
}

/**
 * Bir görevin belirli bir YYYY-MM-DD gününde aktif (programlanmış) olup olmadığını hesaplar.
 * - `persistent: true` ("Ben silene kadar her hafta/gün tekrar etsin"): Başlangıç tarihinden (`task.date`) itibaren
 *   kullanıcı silene kadar her gün (`daily`) veya seçili günlerde (`weekly`) sonsuz döngüde aktiftir.
 * - `persistent: false` ("Sadece bu hafta için geçerli olsun"): Sadece içinde bulunulan hafta/gün sonunda biter.
 */
function doesTaskOccurOnDate(task, targetISO) {
  if (!task) return false;

  if (!task.repeat || task.repeat === "once") {
    return task.date === targetISO;
  }

  const startISO = task.date || targetISO;
  // Başlangıç tarihinden önceki günlerde gösterme
  if (targetISO < startISO) return false;

  // `persistent: false` ("Sadece bu hafta için geçerli olsun") ise sadece başlangıç haftasının Pazar gününe kadar geçerlidir
  if (!isForeverRoutine(task)) {
    const endOfWeekISO = getEndOfWeekSundayISO(startISO);
    if (targetISO > endOfWeekISO) return false;
  }

  if (task.repeat === "daily") {
    return true;
  }

  const targetDateObj = new Date(targetISO + "T00:00:00");

  if (task.repeat === "weekly") {
    const dayOfWeek = targetDateObj.getDay(); // 0=Paz ... 6=Cmt
    if (Array.isArray(task.weekdays) && task.weekdays.length > 0) {
      return task.weekdays.includes(dayOfWeek);
    }
    const startDateObj = new Date(startISO + "T00:00:00");
    return dayOfWeek === startDateObj.getDay();
  }

  if (task.repeat === "monthly") {
    const startDateObj = new Date(startISO + "T00:00:00");
    return targetDateObj.getDate() === startDateObj.getDate();
  }

  return task.date === targetISO;
}

/**
 * Görevin belirtilen tarihte (`targetISO`) tamamlanmış olup olmadığını döndürür.
 * - `persistent: true` olan kalıcı rutinler: Sadece `lastCompletedDate === targetISO` ise tamamlanmış sayılır;
 *   ertesi gün veya gelecek hafta geldiğinde `lastCompletedDate` o güne eşit olmadığı için OTOMATİK OLARAK SIFIRLANIR (aktif/tiksiz görünür).
 * - `persistent: false` ("Sadece bu hafta için geçerli olsun") veya tek seferlik görevler: Tamamlandığında bir daha tekrar etmez.
 */
function isTaskCompletedOnDate(task, targetISO = getRelativeDateISO(0)) {
  if (!task) return false;
  if (isForeverRoutine(task)) {
    return task.lastCompletedDate === targetISO;
  }
  return Boolean(task.lastCompletedDate) || Boolean(task.completed);
}

/**
 * Uygulama açılışında tüm görevlerin bugünkü durumunu kontrol eder:
 * - `persistent: true` rutinlerde `lastCompletedDate !== todayISO` ise `completed = false` olarak otomatik sıfırlar.
 */
function syncAutomaticRoutineReset() {
  const todayISO = getRelativeDateISO(0);
  let changed = false;

  state.tasks = state.tasks.map((task) => {
    const lastDate = task.lastCompletedDate || null;

    if (isForeverRoutine(task)) {
      const shouldBeCompletedToday = lastDate === todayISO;
      if (
        task.completed !== shouldBeCompletedToday ||
        task.lastCompletedDate !== lastDate ||
        task.persistent !== true
      ) {
        changed = true;
      }
      return {
        ...task,
        persistent: true,
        lastCompletedDate: lastDate,
        completed: shouldBeCompletedToday
      };
    }

    // Tek seferlik veya `persistent: false` ("Sadece bu hafta için geçerli olsun") görevi
    const onceCompleted = Boolean(lastDate) || Boolean(task.completed);
    const normalizedLastDate = onceCompleted ? lastDate || task.date || todayISO : null;
    if (
      task.completed !== onceCompleted ||
      task.lastCompletedDate !== normalizedLastDate ||
      task.persistent !== false
    ) {
      changed = true;
    }
    return {
      ...task,
      persistent: false,
      lastCompletedDate: normalizedLastDate,
      completed: onceCompleted
    };
  });

  if (changed) {
    saveTasksToStorage();
  }
}

/**
 * Tekrar sıklığının Türkçe okunabilir etiketi
 */
function formatRepeatLabel(task) {
  if (!task.repeat || task.repeat === "once") return "Tek Seferlik";

  let baseLabel = "Tek Seferlik";
  if (task.repeat === "daily") {
    baseLabel = "Her Gün";
  } else if (task.repeat === "monthly") {
    baseLabel = "Her Ay";
  } else if (task.repeat === "weekly") {
    if (Array.isArray(task.weekdays) && task.weekdays.length > 0) {
      const order = [1, 2, 3, 4, 5, 6, 0];
      const names = order
        .filter((d) => task.weekdays.includes(d))
        .map((d) => WEEKDAY_NAMES_SHORT[d]);
      baseLabel = names.join("-");
    } else {
      baseLabel = "Haftalık";
    }
  }

  if (!isForeverRoutine(task)) {
    return `Sadece Bu Hafta (${baseLabel})`;
  }

  return baseLabel;
}

/**
 * localStorage Yükleme & Kaydetme
 */
function loadTasksFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      state.tasks = getInitialSampleTasks();
      saveTasksToStorage();
    } else {
      const parsed = JSON.parse(raw);
      state.tasks = Array.isArray(parsed) && parsed.length > 0 ? parsed : getInitialSampleTasks();
    }
  } catch (err) {
    console.warn("Görevler yüklenirken hata oluştu, varsayılanlar yükleniyor:", err);
    state.tasks = getInitialSampleTasks();
  }

  // Açılışta bugünün tarihini kontrol ederek tekrarlayan rutinleri otomatik sıfırla
  syncAutomaticRoutineReset();
}

function saveTasksToStorage() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.tasks));
  } catch (err) {
    console.warn("Görevler kaydedilemedi:", err);
  }
  scheduleCloudSync();
}

/**
 * Üst Bar ve Sol Menüdeki Türkçe Tarihi Günceller
 */
function renderCurrentDates() {
  const now = new Date();
  const longTR = new Intl.DateTimeFormat("tr-TR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    weekday: "long"
  }).format(now);

  const pcDateEl = document.getElementById("pc-current-date");
  const mobDateEl = document.getElementById("mobile-current-date");
  if (pcDateEl) pcDateEl.textContent = longTR;
  if (mobDateEl) mobDateEl.textContent = longTR;
}

/**
 * 4 Özet Kartının (Bugün, Zamanlanmış, Rutinler, Tamamlanan) Canlı Sayaçlarını Günceller
 */
function updateSummaryCounters() {
  const todayISO = getRelativeDateISO(0);

  const todayCount = state.tasks.filter(
    (t) => !isTaskCompletedOnDate(t, todayISO) && doesTaskOccurOnDate(t, todayISO)
  ).length;
  const scheduledCount = state.tasks.filter(
    (t) => !isTaskCompletedOnDate(t, todayISO)
  ).length;
  const routinesCount = state.tasks.filter(
    (t) => t.repeat && t.repeat !== "once"
  ).length;
  const completedCount = state.tasks.filter((t) =>
    isTaskCompletedOnDate(t, todayISO)
  ).length;

  document.getElementById("count-today").textContent = todayCount;
  document.getElementById("count-scheduled").textContent = scheduledCount;
  document.getElementById("count-routines").textContent = routinesCount;
  document.getElementById("count-completed").textContent = completedCount;

  const navCountPlanner = document.getElementById("nav-count-planner");
  if (navCountPlanner) navCountPlanner.textContent = todayCount;

  const navCountOpp = document.getElementById("nav-count-opp");
  if (navCountOpp) {
    const oppList = activeFeedData.opportunities || mockData.opportunities;
    navCountOpp.textContent = oppList.length;
  }

  const clearBtn = document.getElementById("clear-completed-btn");
  const hasDeletableOnceCompleted = state.tasks.some(
    (t) => (!t.repeat || t.repeat === "once") && isTaskCompletedOnDate(t, todayISO)
  );
  if (clearBtn) clearBtn.hidden = !hasDeletableOnceCompleted;
}

/**
 * İnteraktif Takvimi (Günlük / Haftalık / Aylık) Çizer
 */
function renderCalendar() {
  const area = document.getElementById("calendar-render-area");
  const headerLabel = document.getElementById("cal-header-label");
  if (!area || !headerLabel) return;

  const todayISO = getRelativeDateISO(0);
  const selectedObj = new Date(state.selectedDateISO + "T00:00:00");

  // 1) AYLIK TAKVİM IZGARASI
  if (state.calendarMode === "monthly") {
    const year = state.viewMonthDate.getFullYear();
    const month = state.viewMonthDate.getMonth();

    headerLabel.textContent = new Intl.DateTimeFormat("tr-TR", {
      month: "long",
      year: "numeric"
    }).format(new Date(year, month, 1));

    const firstDayOfMonth = new Date(year, month, 1);
    const startOffset = (firstDayOfMonth.getDay() + 6) % 7; // Pazartesi = 0
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prevMonthDays = new Date(year, month, 0).getDate();

    const cellsHTML = [];
    const totalCells = 42;

    for (let i = 0; i < totalCells; i++) {
      let cellDate;
      let isOutside = false;

      if (i < startOffset) {
        const d = prevMonthDays - startOffset + i + 1;
        cellDate = new Date(year, month - 1, d);
        isOutside = true;
      } else if (i >= startOffset + daysInMonth) {
        const d = i - (startOffset + daysInMonth) + 1;
        cellDate = new Date(year, month + 1, d);
        isOutside = true;
      } else {
        const d = i - startOffset + 1;
        cellDate = new Date(year, month, d);
      }

      const cellISO = toISODateString(cellDate);
      const isToday = cellISO === todayISO;
      const isSelected = cellISO === state.selectedDateISO;

      // Bu günde olan görevlerin kategori renk noktaları (en fazla 4 nokta)
      const dayTasks = state.tasks.filter((t) => doesTaskOccurOnDate(t, cellISO));
      const dotsHTML = dayTasks
        .slice(0, 4)
        .map((t) => {
          const c = (CATEGORY_META[t.category] || CATEGORY_META["İş/Ders"]).color;
          return `<span class="cal-task-dot" style="background:${c}"></span>`;
        })
        .join("");

      const classes = [
        "cal-day-cell",
        isOutside ? "outside-month" : "",
        isToday ? "is-today" : "",
        isSelected ? "is-selected" : ""
      ]
        .filter(Boolean)
        .join(" ");

      cellsHTML.push(`
        <button type="button" class="${classes}" data-select-date="${cellISO}" aria-label="${cellISO}">
          <span class="cal-day-num">${cellDate.getDate()}</span>
          <div class="cal-dots-row">${dotsHTML}</div>
        </button>
      `);
    }

    area.innerHTML = `
      <div class="month-weekdays">
        ${WEEKDAY_MONDAY_FIRST.map((w) => `<span>${w}</span>`).join("")}
      </div>
      <div class="month-grid">
        ${cellsHTML.join("")}
      </div>
    `;
    return;
  }

  // Seçili günün bulunduğu haftanın Pazartesi gününü bul
  const dayOfWeek = (selectedObj.getDay() + 6) % 7;
  const mondayObj = new Date(selectedObj);
  mondayObj.setDate(selectedObj.getDate() - dayOfWeek);

  const sundayObj = new Date(mondayObj);
  sundayObj.setDate(mondayObj.getDate() + 6);

  const rangeFmt = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short" });
  headerLabel.textContent = `${rangeFmt.format(mondayObj)} – ${rangeFmt.format(sundayObj)}`;

  // 2) GÜNLÜK YATAY ŞERİT + SAAT SIRASI
  if (state.calendarMode === "daily") {
    const stripBtns = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(mondayObj);
      d.setDate(mondayObj.getDate() + i);
      const iso = toISODateString(d);
      const isSel = iso === state.selectedDateISO;

      stripBtns.push(`
        <button type="button" class="strip-day-btn ${isSel ? "is-selected" : ""}" data-select-date="${iso}">
          <span class="strip-day-name">${WEEKDAY_MONDAY_FIRST[i]}</span>
          <span class="strip-day-num">${d.getDate()}</span>
        </button>
      `);
    }

    const dayTasks = state.tasks
      .filter((t) => doesTaskOccurOnDate(t, state.selectedDateISO))
      .sort((a, b) => (a.time || "00:00").localeCompare(b.time || "00:00"));

    const timelineHTML =
      dayTasks.length > 0
        ? dayTasks
            .map((t) => {
              const c = (CATEGORY_META[t.category] || CATEGORY_META["İş/Ders"]).color;
              return `
                <div class="timeline-slot">
                  <span class="timeline-time">${escapeHTML(t.time || "09:00")}</span>
                  <span class="cat-dot" style="background:${c}"></span>
                  <span class="timeline-title">${escapeHTML(t.title)}</span>
                </div>
              `;
            })
            .join("")
        : `<div class="empty-box"><p class="empty-box-sub">Seçili günde saatlik plan bulunmuyor.</p></div>`;

    area.innerHTML = `
      <div class="daily-strip">${stripBtns.join("")}</div>
      <div class="daily-timeline-box">${timelineHTML}</div>
    `;
    return;
  }

  // 3) HAFTALIK 7 GÜNLÜK AKIŞ
  if (state.calendarMode === "weekly") {
    const rows = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(mondayObj);
      d.setDate(mondayObj.getDate() + i);
      const iso = toISODateString(d);
      const isSel = iso === state.selectedDateISO;
      const dayTasks = state.tasks.filter((t) => doesTaskOccurOnDate(t, iso));

      const fullDayName = new Intl.DateTimeFormat("tr-TR", {
        weekday: "long",
        day: "numeric",
        month: "short"
      }).format(d);

      const preview =
        dayTasks.length > 0
          ? dayTasks.map((t) => t.title).slice(0, 2).join(" • ")
          : "Planlanmış görev yok";

      const dots = dayTasks
        .slice(0, 4)
        .map((t) => {
          const c = (CATEGORY_META[t.category] || CATEGORY_META["İş/Ders"]).color;
          return `<span class="cal-task-dot" style="background:${c}"></span>`;
        })
        .join("");

      rows.push(`
        <button type="button" class="week-row-card ${isSel ? "is-selected" : ""}" data-select-date="${iso}">
          <div class="week-row-left">
            <div class="week-day-badge">
              <span>${WEEKDAY_MONDAY_FIRST[i]}</span>
              <span>${d.getDate()}</span>
            </div>
            <div class="week-row-info">
              <span class="week-row-title">${escapeHTML(fullDayName)}</span>
              <span class="week-row-sub">${escapeHTML(preview)}</span>
            </div>
          </div>
          <div class="cal-dots-row">${dots}</div>
        </button>
      `);
    }

    area.innerHTML = `<div class="weekly-flow-list">${rows.join("")}</div>`;
  }
}

/**
 * Sağ Sütundaki Görev ve Rutin Listesini Filtrelere Göre Çizer
 */
function renderTasksList() {
  syncAutomaticRoutineReset();
  updateSummaryCounters();

  const container = document.getElementById("tasks-list-container");
  const heading = document.getElementById("tasks-list-heading");
  const subheading = document.getElementById("tasks-list-subheading");
  if (!container) return;

  const todayISO = getRelativeDateISO(0);
  const activeReferenceDateISO =
    state.summaryFilter === "today" ? state.selectedDateISO : todayISO;

  const selectedDateFormatted = new Intl.DateTimeFormat("tr-TR", {
    day: "numeric",
    month: "long",
    weekday: "long"
  }).format(new Date(state.selectedDateISO + "T00:00:00"));

  let filtered = [...state.tasks];

  // Özet Kartı Filtresi
  if (state.summaryFilter === "today") {
    heading.textContent = selectedDateFormatted;
    subheading.textContent = "Seçili gündeki görevler ve o güne ait aktif rutinler";
    filtered = filtered.filter((t) => doesTaskOccurOnDate(t, state.selectedDateISO));
  } else if (state.summaryFilter === "scheduled") {
    heading.textContent = "Zamanlanmış Tüm Planlar";
    subheading.textContent = "Bugün tamamlanmamış aktif görevler ve rutinler";
    filtered = filtered.filter((t) => !isTaskCompletedOnDate(t, todayISO));
  } else if (state.summaryFilter === "routines") {
    heading.textContent = "Kalıcı Periyodik Rutinler";
    subheading.textContent = "Siz silene kadar her gün veya seçili günlerde otomatik sıfırlanan rutinler";
    filtered = filtered.filter((t) => t.repeat && t.repeat !== "once");
  } else if (state.summaryFilter === "completed") {
    heading.textContent = "Bugün Tamamlananlar";
    subheading.textContent = "Bugün işaretlenen rutinler ve tamamlanmış tek seferlik görevler";
    filtered = filtered.filter((t) => isTaskCompletedOnDate(t, todayISO));
  }

  // Kategori Filtresi
  if (state.categoryFilter !== "Tümü") {
    filtered = filtered.filter((t) => t.category === state.categoryFilter);
  }

  // Sıralama: Seçili günde aktif (tamamlanmamış) olanlar üstte, saat sırasına göre
  filtered.sort((a, b) => {
    const aDone = isTaskCompletedOnDate(a, activeReferenceDateISO);
    const bDone = isTaskCompletedOnDate(b, activeReferenceDateISO);
    if (aDone !== bDone) return aDone ? 1 : -1;
    return (a.time || "00:00").localeCompare(b.time || "00:00");
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-box">
        <i data-lucide="sparkles"></i>
        <p class="empty-box-title">Bu görünümde kayıtlı görev yok</p>
        <p class="empty-box-sub">Yeni bir görev/rutin ekleyebilir veya takvimden başka bir gün seçebilirsiniz.</p>
      </div>
    `;
    refreshIcons();
    return;
  }

  container.innerHTML = filtered
    .map((task) => {
      const catStyle = CATEGORY_META[task.category] || CATEGORY_META["İş/Ders"];
      const repeatLabel = formatRepeatLabel(task);
      const isForever = isForeverRoutine(task);
      const isCompletedOnView = isTaskCompletedOnDate(task, activeReferenceDateISO);

      return `
        <article class="task-item-card ${isCompletedOnView ? "is-completed" : ""}" data-task-id="${escapeHTML(task.id)}">
          <div class="task-left">
            <button
              type="button"
              class="ios-check-circle"
              style="--check-color: ${catStyle.color}"
              data-action="toggle-task"
              data-id="${escapeHTML(task.id)}"
              aria-label="Görevi tamamla"
            >
              <i data-lucide="check"></i>
            </button>
            <div class="task-body">
              <p class="task-title">${escapeHTML(task.title)}</p>
              ${task.notes ? `<p class="task-notes">${escapeHTML(task.notes)}</p>` : ""}
              <div class="task-badges-row">
                <span class="cat-badge" style="--badge-bg: ${catStyle.bg}; --badge-fg: ${catStyle.color}">
                  ${escapeHTML(task.category)}
                </span>
                <span class="meta-pill">
                  <i data-lucide="clock-3"></i>
                  ${escapeHTML(task.time || "09:00")}
                </span>
                ${
                  isForever
                    ? `<span class="meta-pill meta-pill-forever" title="Siz silene kadar sürekli tekrarlanır">
                        <span class="infinity-symbol">∞</span>
                        <span>Kalıcı • ${escapeHTML(repeatLabel)}</span>
                      </span>`
                    : `<span class="meta-pill">
                        <i data-lucide="repeat"></i>
                        <span>${escapeHTML(repeatLabel)}</span>
                      </span>`
                }
              </div>
            </div>
          </div>

          <div class="task-actions">
            <button
              type="button"
              class="btn-ics-mini"
              data-action="export-task-ics"
              data-id="${escapeHTML(task.id)}"
              title="Apple veya Windows Takvim'e Ekle (.ics)"
            >
              <i data-lucide="calendar-plus"></i>
              <span>.ics</span>
            </button>
            <button
              type="button"
              class="btn-delete-task"
              data-action="delete-task"
              data-id="${escapeHTML(task.id)}"
              title="Görevi Sil"
              aria-label="Görevi Sil"
            >
              <i data-lucide="trash-2"></i>
            </button>
          </div>
        </article>
      `;
    })
    .join("");

  refreshIcons();
}

/**
 * Standart RFC 5545 (.ics) Takvim Dosyası Üretici ve İndirici
 * Apple Takvim (iOS/macOS) ve Windows Takvim / Outlook ile doğrudan uyumludur.
 */
function downloadICSFile({ title, description, location, dateISO, timeStr = "09:00", rrule = "" }) {
  const [year, month, day] = (dateISO || getRelativeDateISO(0)).split("-").map(Number);
  const [hour, minute] = (timeStr || "09:00").split(":").map(Number);

  const startDate = new Date(year, month - 1, day, hour || 9, minute || 0, 0);
  const endDate = new Date(startDate.getTime() + 60 * 60 * 1000); // 1 saatlik etkinlik

  const pad = (n) => String(n).padStart(2, "0");
  const formatICSDate = (d) =>
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;

  const cleanText = (txt = "") =>
    String(txt)
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r?\n/g, "\\n");

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Kisisel Ajan PWA//TR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:ajan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@kisiselajan.local`,
    `DTSTAMP:${formatICSDate(new Date())}`,
    `DTSTART:${formatICSDate(startDate)}`,
    `DTEND:${formatICSDate(endDate)}`,
    `SUMMARY:${cleanText(title)}`,
    `DESCRIPTION:${cleanText(description)}`,
    location ? `LOCATION:${cleanText(location)}` : "",
    rrule ? `RRULE:${rrule}` : "",
    "END:VEVENT",
    "END:VCALENDAR"
  ].filter(Boolean);

  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const slug = String(title)
    .toLowerCase()
    .replace(/[^a-z0-9ğüşıöç]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 36);

  a.href = url;
  a.download = `${slug || "etkinlik"}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Planlayıcı Görevini .ics Olarak İndirir (Tekrar kuralı RRULE dahil)
 */
function exportTaskToICS(taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;

  let rrule = "";
  if (task.repeat === "daily") {
    rrule = "FREQ=DAILY";
  } else if (task.repeat === "monthly") {
    rrule = "FREQ=MONTHLY";
  } else if (task.repeat === "weekly") {
    const icsDays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
    if (Array.isArray(task.weekdays) && task.weekdays.length > 0) {
      const byDay = task.weekdays.map((d) => icsDays[d]).join(",");
      rrule = `FREQ=WEEKLY;BYDAY=${byDay}`;
    } else {
      rrule = "FREQ=WEEKLY";
    }
  }

  downloadICSFile({
    title: `[${task.category}] ${task.title}`,
    description: task.notes || `Kişisel Ajan Planlayıcı Görevi (${formatRepeatLabel(task)})`,
    location: "Kişisel Ajan Planlayıcı",
    dateISO: task.date || state.selectedDateISO,
    timeStr: task.time || "09:00",
    rrule
  });
}

/**
 * Fırsat Kartını .ics Olarak İndirir
 */
function exportOpportunityToICS(oppId) {
  const oppList = activeFeedData.opportunities || mockData.opportunities;
  const opp = oppList.find((o, idx) => (o.id || `opp-${idx}`) === oppId);
  if (!opp) return;

  const eventType = opp.type || opp.eventType || "Fırsat";
  const agentNote = opp.agent_note || opp.agentNote || "";
  const rawIso = opp.deadline_iso || "";
  const rawDate = opp.deadline || opp.eventDate || "";
  const dateISO = /^\d{4}-\d{2}-\d{2}$/.test(rawIso)
    ? rawIso
    : /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? rawDate
    : getRelativeDateISO(1);

  downloadICSFile({
    title: `[${eventType}] ${opp.title}`,
    description: `${opp.summary || ""}\n\nAI Ajan Notu: ${agentNote}\nBağlantı: ${opp.url || ""}`,
    location: opp.location || "Online",
    dateISO,
    timeStr: opp.eventTime || "10:00"
  });
}

/**
 * `data.json` dosyasını önbellek atlatarak (`?t=` + Date.now()) çeker.
 * Eğer `data.json` henüz oluşturulmadıysa hata vermez ve `mockData` yedek verisini kullanır.
 */
async function loadLiveAgentData() {
  try {
    const response = await fetch("data.json?t=" + Date.now(), { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const json = await response.json();
    if (json && typeof json === "object") {
      activeFeedData = {
        last_updated: json.last_updated || mockData.last_updated,
        daily_briefing: json.daily_briefing || mockData.daily_briefing,
        tech_ai:
          Array.isArray(json.tech_ai) && json.tech_ai.length > 0
            ? json.tech_ai
            : mockData.tech_ai,
        turkey:
          Array.isArray(json.turkey) && json.turkey.length > 0
            ? json.turkey
            : mockData.turkey,
        opportunities:
          Array.isArray(json.opportunities) && json.opportunities.length > 0
            ? json.opportunities
            : mockData.opportunities
      };
    }
  } catch (_err) {
    // data.json henüz oluşturulmadıysa sessizce mockData yedek verisini kullan
    activeFeedData = { ...mockData };
  }

  renderBriefingAndHeaderMeta();
  renderFeedTabs();
  updateSummaryCounters();
}

/**
 * Üst bardaki `last_updated` rozetini ve `daily_briefing` sabah brifingi kartını günceller
 */
function renderBriefingAndHeaderMeta() {
  const lastUpdatedText = document.getElementById("last-updated-text");
  const briefingUpdatedTime = document.getElementById("briefing-updated-time");
  const dailyBriefingText = document.getElementById("daily-briefing-text");

  const updatedVal = activeFeedData.last_updated || mockData.last_updated;
  const briefingVal = activeFeedData.daily_briefing || mockData.daily_briefing;

  if (lastUpdatedText) {
    lastUpdatedText.textContent = `Son Güncelleme: ${updatedVal}`;
  }
  if (briefingUpdatedTime) {
    briefingUpdatedTime.textContent = `Güncelleme: ${updatedVal}`;
  }
  if (dailyBriefingText) {
    dailyBriefingText.textContent = briefingVal;
  }
}

/**
 * Sekme 2 (Tech & AI), Sekme 3 (Türkiye) ve Sekme 4 (Fırsatlar) Bento Gridlerini Çizer
 */
function renderFeedTabs() {
  const techList = activeFeedData.tech_ai || activeFeedData.techAi || mockData.tech_ai;
  const turkeyList = activeFeedData.turkey || mockData.turkey;
  const oppList = activeFeedData.opportunities || mockData.opportunities;

  // Sekme 2: Tech & AI
  const techGrid = document.getElementById("tech-grid");
  if (techGrid) {
    techGrid.innerHTML = techList
      .map((item) => {
        const tag = item.tag || item.category || "Tech & AI";
        const dateStr = item.date || item.publishedAt || "Güncel";
        const whyMatters = item.why_it_matters || "";
        const url = item.url || "";

        return `
        <article class="fluent-feed-card">
          <div class="card-badges-bar">
            <span class="event-type-badge">
              <i data-lucide="cpu"></i>
              ${escapeHTML(tag)}
            </span>
            <span class="feed-source-text">${escapeHTML(dateStr)}</span>
          </div>
          <h3 class="feed-card-heading">${escapeHTML(item.title)}</h3>
          <p class="feed-card-desc">${escapeHTML(item.summary)}</p>
          ${
            whyMatters
              ? `<div class="why-matters-box">
                  <span class="why-matters-label">
                    <i data-lucide="sparkles"></i>
                    Neden Önemli?
                  </span>
                  <p class="why-matters-text">${escapeHTML(whyMatters)}</p>
                </div>`
              : ""
          }
          <div class="feed-card-footer">
            <span class="feed-source-text">${escapeHTML(item.source || "Global Kaynak")}</span>
            <div class="feed-footer-actions">
              ${
                url
                  ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer" class="btn-source-link">
                      <span>Kaynağa Git</span>
                      <i data-lucide="external-link"></i>
                    </a>`
                  : ""
              }
            </div>
          </div>
        </article>
      `;
      })
      .join("");
  }

  // Sekme 3: Türkiye Gündemi
  const turkeyGrid = document.getElementById("turkey-grid");
  if (turkeyGrid) {
    turkeyGrid.innerHTML = turkeyList
      .map((item) => {
        const tag = item.tag || item.category || "Türkiye";
        const dateStr = item.date || item.publishedAt || "Güncel";
        const url = item.url || "";

        return `
        <article class="fluent-feed-card">
          <div class="card-badges-bar">
            <span class="event-type-badge badge-turkey">
              <i data-lucide="compass"></i>
              ${escapeHTML(tag)}
            </span>
            <span class="feed-source-text">${escapeHTML(dateStr)}</span>
          </div>
          <h3 class="feed-card-heading">${escapeHTML(item.title)}</h3>
          <p class="feed-card-desc">${escapeHTML(item.summary)}</p>
          ${
            Array.isArray(item.bullets) && item.bullets.length > 0
              ? `<ul class="feed-bullet-list">
                  ${item.bullets.map((b) => `<li>${escapeHTML(b)}</li>`).join("")}
                </ul>`
              : ""
          }
          <div class="feed-card-footer">
            <span class="feed-source-text">${escapeHTML(item.source || "Gündem Kaynağı")}</span>
            <div class="feed-footer-actions">
              ${
                url
                  ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer" class="btn-source-link">
                      <span>Kaynağa Git</span>
                      <i data-lucide="external-link"></i>
                    </a>`
                  : `<span class="meta-pill">Türkiye Radarı</span>`
              }
            </div>
          </div>
        </article>
      `;
      })
      .join("");
  }

  // Sekme 4: Fırsatlar (Etkinlik Türü, Son Başvuru Aciliyet Rozeti, Konum, AI Ajan Notu, İncele Linki ve .ics Butonu)
  const oppGrid = document.getElementById("opportunities-grid");
  if (oppGrid) {
    oppGrid.innerHTML = oppList
      .map((item, idx) => {
        const itemId = item.id || `opp-${idx}`;
        const eventType = item.type || item.eventType || "Fırsat";
        const urgency = item.urgency || item.urgencyBadge || "Başvurular Açık";
        const deadline = item.deadline || item.eventDate || "Açık";
        const location = item.location || "Online";
        const agentNote = item.agent_note || item.agentNote || "";
        const url = item.url || "";

        return `
        <article class="fluent-feed-card">
          <div class="card-badges-bar">
            <span class="event-type-badge badge-opp">
              <i data-lucide="award"></i>
              ${escapeHTML(eventType)}
            </span>
            <span class="urgency-badge">
              <i data-lucide="flame"></i>
              ${escapeHTML(urgency)}
            </span>
          </div>

          <h3 class="feed-card-heading">${escapeHTML(item.title)}</h3>

          <div class="feed-location-row">
            <span class="feed-location-item">
              <i data-lucide="map-pin"></i>
              ${escapeHTML(location)}
            </span>
            <span class="feed-location-item">
              <i data-lucide="calendar"></i>
              Son Tarih: ${escapeHTML(deadline)}
            </span>
          </div>

          ${item.summary ? `<p class="feed-card-desc">${escapeHTML(item.summary)}</p>` : ""}

          ${
            agentNote
              ? `<div class="ai-agent-note">
                  <div class="ai-agent-note-header">
                    <i data-lucide="bot"></i>
                    <span>AI Ajan Notu</span>
                  </div>
                  <p class="ai-agent-note-body">${escapeHTML(agentNote)}</p>
                </div>`
              : ""
          }

          <div class="feed-card-footer">
            <button
              type="button"
              class="btn-ics-export"
              data-action="export-opp-ics"
              data-id="${escapeHTML(itemId)}"
            >
              <i data-lucide="calendar-plus"></i>
              <span>Takvime Ekle (.ics)</span>
            </button>
            <div class="feed-footer-actions">
              ${
                url
                  ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer" class="btn-source-link">
                      <span>İncele / Başvur</span>
                      <i data-lucide="external-link"></i>
                    </a>`
                  : ""
              }
            </div>
          </div>
        </article>
      `;
      })
      .join("");
  }

  refreshIcons();
}

/**
 * Sekmeler Arası Geçiş (Hem Mobil Floating Dock hem Windows 11 Sol Menü Senkronize)
 */
function switchTab(tabName) {
  state.activeTab = tabName;

  const titles = {
    planner: "Planlayıcı",
    assistant: "🤖 AI Komut Asistanı",
    tech: "Tech & AI",
    turkey: "Türkiye Gündemi",
    opportunities: "Fırsat Radarı (İstanbul & Online)",
    notes: "Notlarım",
    taste: "Film & Yemek Listem (/100)",
    wishlist: "Alınacaklar Listesi"
  };

  const titleEl = document.getElementById("active-page-title");
  if (titleEl) titleEl.textContent = titles[tabName] || "Kişisel Ajan";

  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });

  const panels = {
    planner: document.getElementById("view-planner"),
    assistant: document.getElementById("view-assistant"),
    tech: document.getElementById("view-tech"),
    turkey: document.getElementById("view-turkey"),
    opportunities: document.getElementById("view-opportunities"),
    notes: document.getElementById("view-notes"),
    taste: document.getElementById("view-taste"),
    wishlist: document.getElementById("view-wishlist")
  };

  Object.entries(panels).forEach(([key, panel]) => {
    if (!panel) return;
    const isMatch = key === tabName;
    panel.hidden = !isMatch;
    panel.classList.toggle("active", isMatch);
  });

  if (tabName === "assistant") {
    scrollAssistantChatToBottom();
    setTimeout(() => {
      document.getElementById("full-assistant-input")?.focus();
    }, 60);
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

/**
 * ============================================================
 * SEKME 5: NOTLARIM (localStorage, Pin, Arama, Filtre, Düzenle/Sil)
 * ============================================================
 */
function getDefaultNoteTitleForToday() {
  return new Intl.DateTimeFormat("tr-TR", {
    day: "numeric",
    month: "long",
    year: "numeric"
  }).format(new Date());
}

function formatNoteTimestamp(ts) {
  const d = ts ? new Date(ts) : new Date();
  return new Intl.DateTimeFormat("tr-TR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(d);
}

function getInitialSampleNotes() {
  const now = Date.now();
  return [
    {
      id: "note-seed-1",
      title: "Kişisel Ajan Mimari & RAG Notları",
      category: "Fikir",
      content:
        "1. Fırsat Radarı için İstanbul fiziksel ve TR/Global online filtreleri eklendi.\n2. İleride yerel PDF veya ders notlarını vektör belleğe bağlayıp soru-cevap modülü eklenebilir.",
      pinned: true,
      createdAt: now - 3600000,
      updatedAt: now - 1800000
    },
    {
      id: "note-seed-2",
      title: getDefaultNoteTitleForToday(),
      category: "Günlük",
      content:
        "Bugünkü hackathon başvurularını incele, uygun olanları .ics ile takvime aktar ve haftalık antrenman rutinini aksatma.",
      pinned: false,
      createdAt: now - 7200000,
      updatedAt: now - 7200000
    }
  ];
}

function loadNotesFromStorage() {
  try {
    const raw = localStorage.getItem(NOTES_STORAGE_KEY);
    if (!raw) {
      state.notes = getInitialSampleNotes();
      saveNotesToStorage();
    } else {
      const parsed = JSON.parse(raw);
      state.notes = Array.isArray(parsed) ? parsed : getInitialSampleNotes();
    }
  } catch (err) {
    console.warn("Notlar yüklenirken hata oluştu:", err);
    state.notes = getInitialSampleNotes();
  }
}

function saveNotesToStorage() {
  try {
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(state.notes));
  } catch (err) {
    console.warn("Notlar kaydedilemedi:", err);
  }
  scheduleCloudSync();
}

function updateNotesCounter() {
  const badge = document.getElementById("nav-count-notes");
  if (badge) {
    badge.textContent = state.notes.length;
  }
}

function resetNoteFormState() {
  state.editingNoteId = null;
  const form = document.getElementById("note-form");
  form?.reset();
  const editIdInput = document.getElementById("note-edit-id");
  if (editIdInput) editIdInput.value = "";

  const heading = document.getElementById("note-form-heading");
  if (heading) heading.textContent = "Hızlı Not Ekle";

  const submitLabel = document.getElementById("note-submit-label");
  if (submitLabel) submitLabel.textContent = "Notu Kaydet";

  const cancelBtn = document.getElementById("note-cancel-edit-btn");
  if (cancelBtn) cancelBtn.hidden = true;

  const editBadge = document.getElementById("note-edit-indicator");
  if (editBadge) editBadge.hidden = true;
}

function startEditingNote(noteId) {
  const target = state.notes.find((n) => n.id === noteId);
  if (!target) return;

  state.editingNoteId = target.id;
  document.getElementById("note-edit-id").value = target.id;
  document.getElementById("note-title-input").value = target.title || "";
  document.getElementById("note-category-select").value = target.category || "Genel";
  document.getElementById("note-content-input").value = target.content || "";

  const heading = document.getElementById("note-form-heading");
  if (heading) heading.textContent = "Notu Düzenle";

  const submitLabel = document.getElementById("note-submit-label");
  if (submitLabel) submitLabel.textContent = "Değişiklikleri Kaydet";

  const cancelBtn = document.getElementById("note-cancel-edit-btn");
  if (cancelBtn) cancelBtn.hidden = false;

  const editBadge = document.getElementById("note-edit-indicator");
  if (editBadge) editBadge.hidden = false;

  document.getElementById("note-content-input")?.focus();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderNotesList() {
  updateNotesCounter();
  const grid = document.getElementById("notes-grid");
  if (!grid) return;

  const query = (state.noteSearchQuery || "").trim().toLocaleLowerCase("tr-TR");
  const catFilter = state.noteCategoryFilter || "Tümü";

  let filtered = state.notes.filter((note) => {
    if (catFilter !== "Tümü" && note.category !== catFilter) {
      return false;
    }
    if (query) {
      const haystack = `${note.title || ""} ${note.content || ""} ${note.category || ""}`.toLocaleLowerCase("tr-TR");
      return haystack.includes(query);
    }
    return true;
  });

  // Sabitlenen (pinned) notlar her zaman en üstte, ardından en son güncellenenler
  filtered.sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1;
    }
    return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
  });

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="empty-box" style="grid-column: 1 / -1">
        <i data-lucide="file-text"></i>
        <p class="empty-box-title">Eşleşen not bulunamadı</p>
        <p class="empty-box-sub">Yukarıdaki hızlı not alanından yeni bir not ekleyebilir veya arama filtresini temizleyebilirsiniz.</p>
      </div>
    `;
    refreshIcons();
    return;
  }

  grid.innerHTML = filtered
    .map((note) => {
      const catMeta = NOTE_CATEGORY_META[note.category] || NOTE_CATEGORY_META["Genel"];
      const isUpdated = note.updatedAt && note.createdAt && note.updatedAt > note.createdAt + 1000;
      const timeLabel = `${isUpdated ? "Güncellendi:" : "Oluşturuldu:"} ${formatNoteTimestamp(
        note.updatedAt || note.createdAt
      )}`;

      return `
        <article class="note-card ${note.pinned ? "is-pinned" : ""}" data-note-id="${escapeHTML(note.id)}">
          <div class="note-card-top">
            <div class="note-card-badges">
              <span class="cat-badge" style="--badge-bg: ${catMeta.bg}; --badge-fg: ${catMeta.color}">
                ${escapeHTML(note.category || "Genel")}
              </span>
              ${
                note.pinned
                  ? `<span class="note-pin-badge">
                      <i data-lucide="pin"></i>
                      <span>Sabitli</span>
                    </span>`
                  : ""
              }
            </div>

            <div class="note-card-actions">
              <button
                type="button"
                class="btn-note-action ${note.pinned ? "pin-active" : ""}"
                data-note-action="pin"
                data-id="${escapeHTML(note.id)}"
                title="${note.pinned ? "Sabitlemeyi Kaldır" : "En Üste Sabitle"}"
                aria-label="Notu Sabitle"
              >
                <i data-lucide="pin"></i>
              </button>
              <button
                type="button"
                class="btn-note-action"
                data-note-action="edit"
                data-id="${escapeHTML(note.id)}"
                title="Notu Düzenle"
                aria-label="Notu Düzenle"
              >
                <i data-lucide="pencil"></i>
              </button>
              <button
                type="button"
                class="btn-note-action btn-note-delete"
                data-note-action="delete"
                data-id="${escapeHTML(note.id)}"
                title="Notu Sil"
                aria-label="Notu Sil"
              >
                <i data-lucide="trash-2"></i>
              </button>
            </div>
          </div>

          <h3 class="note-card-title">${escapeHTML(note.title || getDefaultNoteTitleForToday())}</h3>
          <div class="note-card-content">${escapeHTML(note.content)}</div>

          <div class="note-card-footer">
            <span class="note-timestamp">
              <i data-lucide="clock-3"></i>
              <span>${escapeHTML(timeLabel)}</span>
            </span>
          </div>
        </article>
      `;
    })
    .join("");

  refreshIcons();
}

/**
 * ============================================================
 * SEKME 6: FİLM & YEMEK (Slotlu & Sabit / 100 Puanlamalı)
 * ============================================================
 */
function getInitialSampleTasteItems() {
  const now = Date.now();
  return [
    {
      id: "taste-food-1",
      listType: "food",
      name: "Ranchero",
      score: 92,
      note: "Taco ve fajita çok iyiydi, sosları mutlaka tekrar dene.",
      createdAt: now - 3600000
    },
    {
      id: "taste-food-2",
      listType: "food",
      name: "Basta! Street Food",
      score: 88,
      note: "Kuzu dürüm ve humus harika.",
      createdAt: now - 7200000
    },
    {
      id: "taste-media-1",
      listType: "media",
      name: "Interstellar",
      score: 96,
      note: "IMAX'te izlendi, Hans Zimmer müzikleri eşsiz.",
      createdAt: now - 1800000
    },
    {
      id: "taste-media-2",
      listType: "media",
      name: "Severance",
      score: 91,
      note: "Bilim-kurgu / gerilim atmosferi çok başarılı.",
      createdAt: now - 5400000
    }
  ];
}

function loadTasteFromStorage() {
  try {
    const raw = localStorage.getItem(TASTE_STORAGE_KEY);
    if (!raw) {
      state.tasteItems = getInitialSampleTasteItems();
      saveTasteToStorage();
    } else {
      const parsed = JSON.parse(raw);
      state.tasteItems = Array.isArray(parsed) ? parsed : getInitialSampleTasteItems();
    }
  } catch (err) {
    console.warn("Film & Yemek verileri yüklenemedi:", err);
    state.tasteItems = getInitialSampleTasteItems();
  }
}

function saveTasteToStorage() {
  try {
    localStorage.setItem(TASTE_STORAGE_KEY, JSON.stringify(state.tasteItems));
  } catch (err) {
    console.warn("Film & Yemek verileri kaydedilemedi:", err);
  }
  scheduleCloudSync();
}

function getScoreTierClass(score) {
  const num = Number(score);
  if (Number.isNaN(num) || score === "" || score === null) return "";
  if (num >= 85) return "score-tier-high";
  if (num >= 60) return "score-tier-mid";
  return "score-tier-low";
}

function clampScore100(val) {
  if (val === "" || val === null || val === undefined) return "";
  const n = Math.round(Number(val));
  if (Number.isNaN(n)) return "";
  return Math.max(0, Math.min(100, n));
}

function updateTasteCountersAndStats() {
  const navBadge = document.getElementById("nav-count-taste");
  if (navBadge) {
    navBadge.textContent = state.tasteItems.length;
  }

  ["food", "media"].forEach((type) => {
    const items = state.tasteItems.filter((i) => i.listType === type);
    const scored = items.filter((i) => i.score !== "" && i.score !== null && !Number.isNaN(Number(i.score)));
    const avg =
      scored.length > 0
        ? Math.round(scored.reduce((acc, cur) => acc + Number(cur.score), 0) / scored.length)
        : null;

    const statEl = document.getElementById(
      type === "food" ? "taste-food-stats" : "taste-media-stats"
    );
    if (statEl) {
      statEl.textContent = `${items.length} slot • Ortalama: ${avg !== null ? `${avg} / 100` : "— / 100"}`;
    }
  });
}

function renderTasteColumnSlots(listType) {
  const container = document.getElementById(
    listType === "food" ? "taste-food-slots" : "taste-media-slots"
  );
  if (!container) return;

  const query = (state.tasteSearchQuery || "").trim().toLocaleLowerCase("tr-TR");
  const sortBy = state.tasteSortBy || "score_desc";

  let items = state.tasteItems.filter((item) => item.listType === listType);

  if (query) {
    items = items.filter((item) => {
      const hay = `${item.name || ""} ${item.note || ""} ${item.score ?? ""}`.toLocaleLowerCase("tr-TR");
      return hay.includes(query);
    });
  }

  items.sort((a, b) => {
    // Boş yeni eklenmiş slot her zaman en üstte dursun ki kullanıcı hemen yazabilsin
    if (!a.name && b.name) return -1;
    if (a.name && !b.name) return 1;

    if (sortBy === "score_desc") {
      const sa = a.score === "" || a.score === null ? -1 : Number(a.score);
      const sb = b.score === "" || b.score === null ? -1 : Number(b.score);
      if (sb !== sa) return sb - sa;
    }
    return (b.createdAt || 0) - (a.createdAt || 0);
  });

  if (items.length === 0) {
    container.innerHTML = `
      <div class="empty-box">
        <p class="empty-box-sub">Henüz slot yok. "+ Yeni Slot Ekle" butonuna basabilir veya üstteki kutuya yazıp Enter'a basabilirsiniz.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = items
    .map((item, idx) => {
      const tierClass = getScoreTierClass(item.score);
      const scoreVal = item.score === "" || item.score === null || item.score === undefined ? "" : item.score;
      const namePlaceholder =
        listType === "food" ? "Mekan veya yemek adı (Örn: Ranchero)" : "Film veya dizi adı (Örn: Interstellar)";
      const notePlaceholder =
        listType === "food" ? "Kısa not (Örn: Taco çok iyiydi)" : "Kısa not (Örn: IMAX'te izlendi)";

      return `
        <div class="slot-row taste-slot-row" data-taste-id="${escapeHTML(item.id)}">
          <span class="slot-index-badge">#${idx + 1}</span>
          <input
            type="text"
            class="slot-inline-input"
            data-taste-field="name"
            data-id="${escapeHTML(item.id)}"
            value="${escapeHTML(item.name || "")}"
            placeholder="${namePlaceholder}"
            aria-label="İsim"
          />
          <div class="score-100-box ${tierClass}" data-score-box="${escapeHTML(item.id)}">
            <input
              type="number"
              min="0"
              max="100"
              class="slot-score-input"
              data-taste-field="score"
              data-id="${escapeHTML(item.id)}"
              value="${escapeHTML(String(scoreVal))}"
              placeholder="—"
              aria-label="100 üzerinden puan"
            />
            <span class="score-100-suffix">/ 100</span>
          </div>
          <input
            type="text"
            class="slot-inline-input slot-note-input"
            data-taste-field="note"
            data-id="${escapeHTML(item.id)}"
            value="${escapeHTML(item.note || "")}"
            placeholder="${notePlaceholder}"
            aria-label="Kısa not"
          />
          <button
            type="button"
            class="btn-delete-task"
            data-taste-action="delete"
            data-id="${escapeHTML(item.id)}"
            title="Slotu Sil"
            aria-label="Slotu Sil"
          >
            <i data-lucide="trash-2"></i>
          </button>
        </div>
      `;
    })
    .join("");
}

function renderTasteSection() {
  updateTasteCountersAndStats();

  const grid = document.getElementById("taste-columns-grid");
  const foodCol = document.getElementById("taste-col-food");
  const mediaCol = document.getElementById("taste-col-media");

  if (grid && foodCol && mediaCol) {
    const mode = state.tasteSubView || "both";
    grid.classList.toggle("two-col-mode", mode === "both");
    foodCol.hidden = mode === "media";
    mediaCol.hidden = mode === "food";
  }

  renderTasteColumnSlots("food");
  renderTasteColumnSlots("media");
  refreshIcons();
}

/**
 * ============================================================
 * SEKME 7: ALINACAKLAR (Ev, Teknoloji, Hobi, Keyfi Kategorili Slotlar)
 * ============================================================
 */
function getInitialSampleWishlistItems() {
  const now = Date.now();
  return [
    {
      id: "wish-seed-1",
      category: "Ev",
      name: "Espresso Kahve Değirmeni",
      price: 2450,
      note: "Paslanmaz çelik burr dişli",
      bought: false,
      createdAt: now - 3600000
    },
    {
      id: "wish-seed-2",
      category: "Teknoloji",
      name: "Taşınabilir NVMe SSD 1TB",
      price: 3400,
      note: "Yedekleme ve yerel LLM modelleri için",
      bought: false,
      createdAt: now - 5200000
    },
    {
      id: "wish-seed-3",
      category: "Hobi",
      name: "Akustik Masaüstü Saat Kiti",
      price: 850,
      note: "Hafta sonu DIY projesi",
      bought: false,
      createdAt: now - 7000000
    },
    {
      id: "wish-seed-4",
      category: "Keyfi",
      name: "Özel Seri Bilim-Kurgu Artbook",
      price: 680,
      note: "Koleksiyon rafı için",
      bought: true,
      createdAt: now - 9000000
    }
  ];
}

function loadWishlistFromStorage() {
  try {
    const raw = localStorage.getItem(WISHLIST_STORAGE_KEY);
    if (!raw) {
      state.wishlistItems = getInitialSampleWishlistItems();
      saveWishlistToStorage();
    } else {
      const parsed = JSON.parse(raw);
      state.wishlistItems = Array.isArray(parsed) ? parsed : getInitialSampleWishlistItems();
    }
  } catch (err) {
    console.warn("Alınacaklar listesi yüklenemedi:", err);
    state.wishlistItems = getInitialSampleWishlistItems();
  }
}

function saveWishlistToStorage() {
  try {
    localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(state.wishlistItems));
  } catch (err) {
    console.warn("Alınacaklar listesi kaydedilemedi:", err);
  }
  scheduleCloudSync();
}

function formatTRY(amount) {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat("tr-TR", {
    maximumFractionDigits: 0
  }).format(num);
}

function getShoppingCategories() {
  return Array.isArray(state.shoppingCategories) && state.shoppingCategories.length > 0
    ? state.shoppingCategories
    : DEFAULT_SHOPPING_CATEGORIES.map((c) => ({ ...c }));
}

function saveShoppingCategoriesToStorage() {
  try {
    localStorage.setItem(
      SHOPPING_CATEGORIES_STORAGE_KEY,
      JSON.stringify(getShoppingCategories())
    );
  } catch (err) {
    console.warn("Alınacaklar kategorileri kaydedilemedi:", err);
  }
  scheduleCloudSync();
}

function loadShoppingCategoriesFromStorage() {
  try {
    const raw = localStorage.getItem(SHOPPING_CATEGORIES_STORAGE_KEY);
    if (!raw) {
      state.shoppingCategories = DEFAULT_SHOPPING_CATEGORIES.map((c) => ({ ...c }));
      saveShoppingCategoriesToStorage();
      return;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      state.shoppingCategories = DEFAULT_SHOPPING_CATEGORIES.map((c) => ({ ...c }));
      saveShoppingCategoriesToStorage();
      return;
    }
    // Varsayılan 4 kategorinin her zaman korunduğundan emin ol
    const normalized = parsed
      .filter((c) => c && (c.key || c.label))
      .map((c, idx) => {
        const key = String(c.key || c.label).trim();
        const def = DEFAULT_SHOPPING_CATEGORIES.find(
          (d) => d.key.toLocaleLowerCase("tr-TR") === key.toLocaleLowerCase("tr-TR")
        );
        if (def) {
          return { ...def, emoji: c.emoji || def.emoji, isDefault: true };
        }
        const palette = CUSTOM_SHOPPING_CATEGORY_PALETTE[idx % CUSTOM_SHOPPING_CATEGORY_PALETTE.length];
        return {
          key,
          label: String(c.label || key).trim(),
          emoji: String(c.emoji || "🏷️").trim() || "🏷️",
          icon: c.icon || "",
          color: c.color || palette.color,
          bg: c.bg || palette.bg,
          isDefault: false
        };
      });

    DEFAULT_SHOPPING_CATEGORIES.forEach((def) => {
      const exists = normalized.some(
        (c) => c.key.toLocaleLowerCase("tr-TR") === def.key.toLocaleLowerCase("tr-TR")
      );
      if (!exists) {
        normalized.unshift({ ...def });
      }
    });

    state.shoppingCategories = normalized;
    saveShoppingCategoriesToStorage();
  } catch (err) {
    console.warn("Alınacaklar kategorileri yüklenemedi:", err);
    state.shoppingCategories = DEFAULT_SHOPPING_CATEGORIES.map((c) => ({ ...c }));
  }
}

function findShoppingCategoryByName(rawName) {
  const clean = String(rawName || "").trim();
  if (!clean) return null;
  const low = clean.toLocaleLowerCase("tr-TR");
  return (
    getShoppingCategories().find(
      (c) =>
        c.key.toLocaleLowerCase("tr-TR") === low ||
        c.label.toLocaleLowerCase("tr-TR") === low
    ) || null
  );
}

function formatCategoryTitleCase(rawName) {
  const clean = String(rawName || "").trim().replace(/\s+/g, " ");
  if (!clean) return "";
  return clean.charAt(0).toLocaleUpperCase("tr-TR") + clean.slice(1);
}

function addShoppingCategory(rawName, rawEmoji = "") {
  const formattedName = formatCategoryTitleCase(rawName);
  if (!formattedName) return { category: null, created: false };

  const existing = findShoppingCategoryByName(formattedName);
  if (existing) {
    return { category: existing, created: false };
  }

  const customCount = getShoppingCategories().filter((c) => !c.isDefault).length;
  const palette = CUSTOM_SHOPPING_CATEGORY_PALETTE[customCount % CUSTOM_SHOPPING_CATEGORY_PALETTE.length];
  const emoji = String(rawEmoji || "").trim() || "🏷️";

  const newCat = {
    key: formattedName,
    label: formattedName,
    emoji,
    icon: "",
    color: palette.color,
    bg: palette.bg,
    isDefault: false
  };

  state.shoppingCategories = [...getShoppingCategories(), newCat];
  saveShoppingCategoriesToStorage();
  return { category: newCat, created: true };
}

function deleteShoppingCategory(catKey) {
  const target = getShoppingCategories().find((c) => c.key === catKey);
  if (!target || target.isDefault) return false;

  const fallbackCat =
    getShoppingCategories().find((c) => c.isDefault && c.key !== catKey)?.key || "Ev";

  // Silinen kategorideki ürünleri kaybetme, varsayılan kategoriye taşı
  let itemsMoved = false;
  state.wishlistItems = state.wishlistItems.map((item) => {
    if (item.category === catKey) {
      itemsMoved = true;
      return { ...item, category: fallbackCat };
    }
    return item;
  });

  state.shoppingCategories = getShoppingCategories().filter((c) => c.key !== catKey);
  saveShoppingCategoriesToStorage();
  if (itemsMoved) {
    saveWishlistToStorage();
  }

  if (state.wishlistCategoryFilter === catKey) {
    state.wishlistCategoryFilter = "Tümü";
  }

  renderWishlistSection();
  return true;
}

function renderWishlistCategoryIconHTML(cat) {
  if (!cat.isDefault && cat.emoji) {
    return `<span class="wish-cat-emoji" aria-hidden="true">${escapeHTML(cat.emoji)}</span>`;
  }
  if (cat.icon) {
    return `<i data-lucide="${escapeHTML(cat.icon)}"></i>`;
  }
  return `<span class="wish-cat-emoji" aria-hidden="true">${escapeHTML(cat.emoji || "🏷️")}</span>`;
}

function renderWishlistCategoryTabs() {
  const tabsEl = document.getElementById("wishlist-category-tabs");
  if (!tabsEl) return;

  const categories = getShoppingCategories();
  const activeFilter = state.wishlistCategoryFilter || "Tümü";

  const allPillHTML = `
    <button type="button" class="ios-cat-pill ${activeFilter === "Tümü" ? "active" : ""}" data-wish-cat="Tümü">
      <i data-lucide="layout-grid"></i>
      <span>Tüm Kategoriler</span>
    </button>
  `;

  const catPillsHTML = categories
    .map((cat) => {
      const isActive = activeFilter === cat.key;
      const iconHTML = renderWishlistCategoryIconHTML(cat);

      if (cat.isDefault) {
        return `
          <button type="button" class="ios-cat-pill ${isActive ? "active" : ""}" data-wish-cat="${escapeHTML(cat.key)}">
            ${iconHTML}
            <span>${escapeHTML(cat.label)}</span>
          </button>
        `;
      }

      return `
        <span class="wish-cat-pill-group ${isActive ? "active" : ""}">
          <button type="button" class="ios-cat-pill ${isActive ? "active" : ""}" data-wish-cat="${escapeHTML(cat.key)}">
            ${iconHTML}
            <span>${escapeHTML(cat.label)}</span>
          </button>
          <button
            type="button"
            class="btn-wish-cat-remove"
            data-wish-delete-cat="${escapeHTML(cat.key)}"
            title="${escapeHTML(cat.label)} kategorisini sil (ürünler Ev kategorisine taşınır)"
            aria-label="${escapeHTML(cat.label)} kategorisini sil"
          >×</button>
        </span>
      `;
    })
    .join("");

  tabsEl.innerHTML = allPillHTML + catPillsHTML;
}

function renderWishlistCategoryDropdown() {
  const select = document.getElementById("wishlist-new-item-category");
  if (!select) return;

  const categories = getShoppingCategories();
  const prevValue = select.value;

  select.innerHTML = categories
    .map((cat) => {
      const prefix = cat.emoji ? `${cat.emoji} ` : "";
      return `<option value="${escapeHTML(cat.key)}">${escapeHTML(prefix + cat.label)}</option>`;
    })
    .join("");

  if (prevValue && categories.some((c) => c.key === prevValue)) {
    select.value = prevValue;
  } else if (
    state.wishlistCategoryFilter &&
    state.wishlistCategoryFilter !== "Tümü" &&
    categories.some((c) => c.key === state.wishlistCategoryFilter)
  ) {
    select.value = state.wishlistCategoryFilter;
  }
}

function renderWishlistSummaryBand() {
  const band = document.getElementById("wishlist-summary-band");
  const navBadge = document.getElementById("nav-count-wishlist");
  const grandTotalEl = document.getElementById("wishlist-grand-total");

  const remainingAll = state.wishlistItems.filter((i) => !i.bought);
  if (navBadge) {
    navBadge.textContent = remainingAll.length;
  }

  const grandTotal = remainingAll.reduce((acc, item) => acc + (Number(item.price) || 0), 0);
  if (grandTotalEl) {
    grandTotalEl.textContent = `Kalan Toplam Tahmini: ${formatTRY(grandTotal)} ₺`;
  }

  if (!band) return;

  const categories = getShoppingCategories();
  band.innerHTML = categories
    .map((cat) => {
      const remainingCat = state.wishlistItems.filter(
        (i) => i.category === cat.key && !i.bought
      );
      const totalCatPrice = remainingCat.reduce((acc, i) => acc + (Number(i.price) || 0), 0);

      return `
        <div class="wish-summary-card">
          <div class="wish-sum-left">
            <div class="wish-sum-icon" style="background: ${cat.bg}; color: ${cat.color}; border: 1px solid ${cat.color}55">
              ${renderWishlistCategoryIconHTML(cat)}
            </div>
            <div class="wish-sum-info">
              <span class="wish-sum-cat">${escapeHTML(cat.label)}</span>
              <span class="wish-sum-count">${remainingCat.length} kalan ürün</span>
            </div>
          </div>
          <span class="wish-sum-price">${totalCatPrice > 0 ? `${formatTRY(totalCatPrice)} ₺` : "—"}</span>
        </div>
      `;
    })
    .join("");
}

function renderWishlistSection() {
  renderWishlistCategoryTabs();
  renderWishlistCategoryDropdown();
  renderWishlistSummaryBand();

  const grid = document.getElementById("wishlist-categories-grid");
  if (!grid) return;

  const categories = getShoppingCategories();
  const filterCat = state.wishlistCategoryFilter || "Tümü";
  const visibleCategories =
    filterCat === "Tümü"
      ? categories
      : categories.filter((c) => c.key === filterCat);

  grid.classList.toggle("multi-col", visibleCategories.length > 1);

  grid.innerHTML = visibleCategories
    .map((cat) => {
      const catItems = state.wishlistItems
        .filter((i) => i.category === cat.key)
        .sort((a, b) => {
          // Boş yeni slot en üstte, alınanlar (bought: true) en altta
          if (!a.name && b.name) return -1;
          if (a.name && !b.name) return 1;
          if (Boolean(a.bought) !== Boolean(b.bought)) return a.bought ? 1 : -1;
          return (b.createdAt || 0) - (a.createdAt || 0);
        });

      const remainingCount = catItems.filter((i) => !i.bought).length;
      const catSum = catItems
        .filter((i) => !i.bought)
        .reduce((acc, i) => acc + (Number(i.price) || 0), 0);

      const slotsHTML =
        catItems.length > 0
          ? catItems
              .map((item) => {
                const priceVal =
                  item.price === "" || item.price === null || item.price === undefined
                    ? ""
                    : item.price;

                return `
                  <div class="slot-row wish-slot-row ${item.bought ? "is-bought" : ""}" data-wish-id="${escapeHTML(item.id)}">
                    <button
                      type="button"
                      class="ios-check-circle"
                      style="--check-color: ${cat.color}; width: 22px; height: 22px; ${
                        item.bought
                          ? `background: ${cat.color}; border-color: ${cat.color}; color: #0f0f11`
                          : ""
                      }"
                      data-wish-action="toggle"
                      data-id="${escapeHTML(item.id)}"
                      title="${item.bought ? "Alınmadı olarak işaretle" : "Alındı olarak işaretle"}"
                    >
                      <i data-lucide="check"></i>
                    </button>

                    <input
                      type="text"
                      class="slot-inline-input slot-name-input"
                      data-wish-field="name"
                      data-id="${escapeHTML(item.id)}"
                      value="${escapeHTML(item.name || "")}"
                      placeholder="Ürün veya ihtiyaç adı..."
                      aria-label="Ürün adı"
                    />

                    <div class="wish-price-box">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        class="wish-price-input"
                        data-wish-field="price"
                        data-id="${escapeHTML(item.id)}"
                        value="${escapeHTML(String(priceVal))}"
                        placeholder="Fiyat"
                        aria-label="Tahmini fiyat"
                      />
                      <span class="wish-currency">₺</span>
                    </div>

                    <input
                      type="text"
                      class="slot-inline-input slot-note-input"
                      data-wish-field="note"
                      data-id="${escapeHTML(item.id)}"
                      value="${escapeHTML(item.note || "")}"
                      placeholder="Not veya link..."
                      aria-label="Not veya link"
                    />

                    <button
                      type="button"
                      class="btn-delete-task"
                      data-wish-action="delete"
                      data-id="${escapeHTML(item.id)}"
                      title="Ürünü Sil"
                      aria-label="Ürünü Sil"
                    >
                      <i data-lucide="trash-2"></i>
                    </button>
                  </div>
                `;
              })
              .join("")
          : `<div class="empty-box"><p class="empty-box-sub">Bu kategoride ürün yok. "+ Yeni Ekle" veya aşağıdaki kutudan hemen ekleyebilirsiniz.</p></div>`;

      return `
        <div class="wish-category-card glass-panel" data-wish-cat-box="${escapeHTML(cat.key)}">
          <div class="taste-col-header">
            <div class="taste-col-title-group">
              <div class="taste-col-icon" style="background: ${cat.bg}; color: ${cat.color}; border: 1px solid ${cat.color}55">
                ${renderWishlistCategoryIconHTML(cat)}
              </div>
              <div>
                <h2 class="taste-col-title">${escapeHTML(cat.label)}</h2>
                <p class="taste-col-sub">${remainingCount} kalan • Tahmini: ${formatTRY(catSum)} ₺</p>
              </div>
            </div>
            <button type="button" class="btn-add-slot" data-wish-add-slot="${escapeHTML(cat.key)}">
              <i data-lucide="plus"></i>
              <span>Yeni Ekle</span>
            </button>
          </div>

          <!-- Hızlı Yeni Ürün Slot Girişi (Enter ile ekler) -->
          <form class="quick-slot-form" data-wish-quick-form="${escapeHTML(cat.key)}" autocomplete="off">
            <input
              type="text"
              name="name"
              class="slot-inline-input"
              placeholder="${escapeHTML(cat.label)} kategorisine yeni ürün yazıp Enter'a basın..."
              required
            />
            <div class="wish-price-box">
              <input
                type="number"
                name="price"
                min="0"
                class="wish-price-input"
                placeholder="Fiyat"
              />
              <span class="wish-currency">₺</span>
            </div>
            <input
              type="text"
              name="note"
              class="slot-inline-input slot-note-input"
              placeholder="Not veya link (isteğe bağlı)"
            />
            <button type="submit" class="btn-slot-quick-submit" title="Slota Ekle">
              <i data-lucide="corner-down-left"></i>
            </button>
          </form>

          <div class="slots-stack">${slotsHTML}</div>
        </div>
      `;
    })
    .join("");

  refreshIcons();
}

/**
 * Kategori Filtresini Günceller (Hem PC Sol Menü hem Mobil Kategori Şeridi)
 */
function setCategoryFilter(category) {
  state.categoryFilter = category;

  document.querySelectorAll("[data-category]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.category === category);
  });

  if (state.activeTab !== "planner") {
    switchTab("planner");
  }

  renderTasksList();
}

/**
 * Modal (iOS Bottom Sheet / Windows 11 ContentDialog) Açma & Kapatma
 */
function openTaskModal() {
  const backdrop = document.getElementById("task-modal-backdrop");
  const dateInput = document.getElementById("input-date");
  if (dateInput) dateInput.value = state.selectedDateISO;
  backdrop.hidden = false;
  setTimeout(() => {
    document.getElementById("input-title")?.focus();
  }, 60);
}

function closeTaskModal() {
  const backdrop = document.getElementById("task-modal-backdrop");
  backdrop.hidden = true;
}

/**
 * Tüm Olay Dinleyicilerini Bağlar
 */
function bindEvents() {
  // Sekme Geçişleri (PC Sol Menü + Mobil Floating Dock)
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // 4 Özet Kartı Filtresi
  document.querySelectorAll("[data-summary-filter]").forEach((card) => {
    card.addEventListener("click", () => {
      state.summaryFilter = card.dataset.summaryFilter;
      document
        .querySelectorAll("[data-summary-filter]")
        .forEach((c) => c.classList.toggle("active", c === card));
      renderTasksList();
    });
  });

  // Kategori Filtreleri (PC + Mobil)
  document.querySelectorAll("[data-category]").forEach((btn) => {
    btn.addEventListener("click", () => setCategoryFilter(btn.dataset.category));
  });

  document.getElementById("reset-category-pc")?.addEventListener("click", () => {
    setCategoryFilter("Tümü");
  });

  // Takvim Görünüm Seçici (Günlük / Haftalık / Aylık)
  document.querySelectorAll("[data-cal-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.calendarMode = btn.dataset.calMode;
      document
        .querySelectorAll("[data-cal-mode]")
        .forEach((b) => b.classList.toggle("active", b === btn));
      renderCalendar();
    });
  });

  // Takvim İleri / Geri Okları
  document.getElementById("cal-prev-btn")?.addEventListener("click", () => {
    if (state.calendarMode === "monthly") {
      state.viewMonthDate = new Date(
        state.viewMonthDate.getFullYear(),
        state.viewMonthDate.getMonth() - 1,
        1
      );
    } else {
      const d = new Date(state.selectedDateISO + "T00:00:00");
      d.setDate(d.getDate() - 7);
      state.selectedDateISO = toISODateString(d);
      state.viewMonthDate = new Date(d.getFullYear(), d.getMonth(), 1);
    }
    renderCalendar();
    renderTasksList();
  });

  document.getElementById("cal-next-btn")?.addEventListener("click", () => {
    if (state.calendarMode === "monthly") {
      state.viewMonthDate = new Date(
        state.viewMonthDate.getFullYear(),
        state.viewMonthDate.getMonth() + 1,
        1
      );
    } else {
      const d = new Date(state.selectedDateISO + "T00:00:00");
      d.setDate(d.getDate() + 7);
      state.selectedDateISO = toISODateString(d);
      state.viewMonthDate = new Date(d.getFullYear(), d.getMonth(), 1);
    }
    renderCalendar();
    renderTasksList();
  });

  // Bugüne Git Butonu
  document.getElementById("today-jump-btn")?.addEventListener("click", () => {
    const todayISO = getRelativeDateISO(0);
    state.selectedDateISO = todayISO;
    state.viewMonthDate = new Date();
    state.summaryFilter = "today";
    document
      .querySelectorAll("[data-summary-filter]")
      .forEach((c) => c.classList.toggle("active", c.dataset.summaryFilter === "today"));
    switchTab("planner");
    renderCalendar();
    renderTasksList();
  });

  // Takvim Gün Seçimi
  document.getElementById("calendar-render-area")?.addEventListener("click", (e) => {
    const cell = e.target.closest("[data-select-date]");
    if (!cell) return;
    state.selectedDateISO = cell.dataset.selectDate;
    const d = new Date(state.selectedDateISO + "T00:00:00");
    state.viewMonthDate = new Date(d.getFullYear(), d.getMonth(), 1);

    // Takvimden güne tıklanınca "Bugün/Seçili Gün" görünümüne odaklan
    state.summaryFilter = "today";
    document
      .querySelectorAll("[data-summary-filter]")
      .forEach((c) => c.classList.toggle("active", c.dataset.summaryFilter === "today"));

    renderCalendar();
    renderTasksList();
  });

  // Görev Tamamlama (`lastCompletedDate: "YYYY-MM-DD"`), Silme ve .ics İndirme
  document.getElementById("tasks-list-container")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const { action, id } = btn.dataset;

    if (action === "toggle-task") {
      const todayISO = getRelativeDateISO(0);
      const targetDateISO =
        state.summaryFilter === "today" ? state.selectedDateISO : todayISO;

      state.tasks = state.tasks.map((t) => {
        if (t.id !== id) return t;
        const currentlyDone = isTaskCompletedOnDate(t, targetDateISO);
        const nextLastCompletedDate = currentlyDone ? null : targetDateISO;
        return {
          ...t,
          lastCompletedDate: nextLastCompletedDate,
          completed: Boolean(nextLastCompletedDate)
        };
      });
      saveTasksToStorage();
      renderCalendar();
      renderTasksList();
    } else if (action === "delete-task") {
      state.tasks = state.tasks.filter((t) => t.id !== id);
      saveTasksToStorage();
      renderCalendar();
      renderTasksList();
    } else if (action === "export-task-ics") {
      exportTaskToICS(id);
    }
  });

  // Tamamlanan Tek Seferlik Görevleri Toplu Sil (Kalıcı rutinleri korur)
  document.getElementById("clear-completed-btn")?.addEventListener("click", () => {
    const todayISO = getRelativeDateISO(0);
    state.tasks = state.tasks.filter(
      (t) => (t.repeat && t.repeat !== "once") || !isTaskCompletedOnDate(t, todayISO)
    );
    saveTasksToStorage();
    renderCalendar();
    renderTasksList();
  });

  // Fırsatlar Sekmesi .ics İndirme
  document.getElementById("opportunities-grid")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action='export-opp-ics']");
    if (!btn) return;
    exportOpportunityToICS(btn.dataset.id);
  });

  // Modal Aç/Kapat
  document.getElementById("open-modal-pc-btn")?.addEventListener("click", openTaskModal);
  document.getElementById("open-modal-mobile-btn")?.addEventListener("click", openTaskModal);
  document.getElementById("close-modal-btn")?.addEventListener("click", closeTaskModal);
  document.getElementById("cancel-modal-btn")?.addEventListener("click", closeTaskModal);

  document.getElementById("task-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "task-modal-backdrop") closeTaskModal();
  });

  // Tekrar Sıklığı ve 2'li Kalıcılık Seçimi (`persistent: true / false`)
  const repeatSelect = document.getElementById("input-repeat");
  const weekdaysGroup = document.getElementById("weekdays-picker-group");
  const repeatDurationGroup = document.getElementById("repeat-duration-group");
  const dateLabelEl = document.getElementById("label-input-date");

  function getSelectedPersistentValue() {
    const activeRow = document.querySelector(
      "#repeat-duration-options .persistent-check-row.active"
    );
    return activeRow ? activeRow.dataset.persistent === "true" : true;
  }

  function setSelectedPersistentValue(isPersistent) {
    document
      .querySelectorAll("#repeat-duration-options .persistent-check-row")
      .forEach((row) => {
        const match = (row.dataset.persistent === "true") === Boolean(isPersistent);
        row.classList.toggle("active", match);
        const input = row.querySelector("input[type='radio']");
        if (input) input.checked = match;
      });
  }

  function syncModalRepeatUI() {
    const val = repeatSelect?.value || "once";
    const isRecurring = val === "daily" || val === "weekly";

    if (weekdaysGroup) {
      weekdaysGroup.hidden = val !== "weekly";
    }
    if (repeatDurationGroup) {
      repeatDurationGroup.hidden = !isRecurring;
    }

    const isPersistent = getSelectedPersistentValue();
    if (dateLabelEl) {
      dateLabelEl.textContent =
        isRecurring && isPersistent ? "Başlangıç Tarihi" : "Tarih";
    }
  }

  repeatSelect?.addEventListener("change", syncModalRepeatUI);

  // 2'li Kalıcılık Seçim Kutusu Tıklaması ("Ben silene kadar..." vs "Sadece bu hafta için...")
  document.getElementById("repeat-duration-options")?.addEventListener("click", (e) => {
    const row = e.target.closest(".persistent-check-row");
    if (!row) return;
    setSelectedPersistentValue(row.dataset.persistent === "true");
    syncModalRepeatUI();
  });

  // Haftanın Günleri Çip Seçimi (Çoklu gün seçimi)
  document.getElementById("weekday-chips")?.addEventListener("click", (e) => {
    const chip = e.target.closest(".day-chip");
    if (!chip) return;
    const isNowActive = chip.classList.toggle("active");
    chip.setAttribute("aria-pressed", String(isNowActive));
  });

  // Yeni Görev / Rutin Kaydetme Formu
  document.getElementById("task-form")?.addEventListener("submit", (e) => {
    e.preventDefault();

    const title = document.getElementById("input-title").value.trim();
    const category = document.getElementById("input-category").value;
    const repeat = document.getElementById("input-repeat").value;
    const date = document.getElementById("input-date").value || state.selectedDateISO;
    const time = document.getElementById("input-time").value || "09:00";
    const notes = document.getElementById("input-notes").value.trim();

    if (!title) return;

    const persistent = repeat === "once" ? false : getSelectedPersistentValue();

    let weekdays = [];
    if (repeat === "weekly") {
      weekdays = Array.from(
        document.querySelectorAll("#weekday-chips .day-chip.active")
      ).map((btn) => Number(btn.dataset.day));

      if (weekdays.length === 0) {
        const d = new Date(date + "T00:00:00");
        weekdays = [d.getDay()];
      }
    }

    const newTask = {
      id: "task-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      title,
      category,
      date,
      time,
      repeat,
      persistent,
      weekdays,
      notes,
      completed: false,
      lastCompletedDate: null
    };

    state.tasks.unshift(newTask);
    saveTasksToStorage();

    state.selectedDateISO = date;
    const dObj = new Date(date + "T00:00:00");
    state.viewMonthDate = new Date(dObj.getFullYear(), dObj.getMonth(), 1);

    e.target.reset();
    document.getElementById("input-time").value = "09:00";
    setSelectedPersistentValue(true);
    syncModalRepeatUI();

    closeTaskModal();
    switchTab("planner");
    renderCalendar();
    renderTasksList();
  });

  // --- NOTLARIM SEKMESİ OLAY DİNLEYİCİLERİ ---
  document.getElementById("note-form")?.addEventListener("submit", (e) => {
    e.preventDefault();

    const rawTitle = document.getElementById("note-title-input").value.trim();
    const category = document.getElementById("note-category-select").value || "Genel";
    const content = document.getElementById("note-content-input").value.trim();

    if (!content) return;

    // Başlık boş bırakılırsa otomatik bugünün tarihi başlık olsun
    const finalTitle = rawTitle || getDefaultNoteTitleForToday();
    const now = Date.now();

    if (state.editingNoteId) {
      state.notes = state.notes.map((n) =>
        n.id === state.editingNoteId
          ? {
              ...n,
              title: finalTitle,
              category,
              content,
              updatedAt: now
            }
          : n
      );
    } else {
      const newNote = {
        id: "note-" + now + "-" + Math.random().toString(36).slice(2, 6),
        title: finalTitle,
        category,
        content,
        pinned: false,
        createdAt: now,
        updatedAt: now
      };
      state.notes.unshift(newNote);
    }

    saveNotesToStorage();
    resetNoteFormState();
    renderNotesList();
  });

  document.getElementById("note-cancel-edit-btn")?.addEventListener("click", () => {
    resetNoteFormState();
  });

  // Notlarda Anlık Arama
  document.getElementById("note-search-input")?.addEventListener("input", (e) => {
    state.noteSearchQuery = e.target.value || "";
    renderNotesList();
  });

  // Not Kategori Filtresi
  document.getElementById("note-category-filters")?.addEventListener("click", (e) => {
    const pill = e.target.closest("[data-note-cat]");
    if (!pill) return;
    state.noteCategoryFilter = pill.dataset.noteCat;
    document
      .querySelectorAll("#note-category-filters [data-note-cat]")
      .forEach((btn) => btn.classList.toggle("active", btn === pill));
    renderNotesList();
  });

  // Not Kartı Aksiyonları: Sabitle (Pin), Düzenle, Sil
  document.getElementById("notes-grid")?.addEventListener("click", (e) => {
    const actionBtn = e.target.closest("[data-note-action]");
    if (!actionBtn) return;

    const { noteAction, id } = actionBtn.dataset;

    if (noteAction === "pin") {
      state.notes = state.notes.map((n) =>
        n.id === id ? { ...n, pinned: !n.pinned } : n
      );
      saveNotesToStorage();
      renderNotesList();
    } else if (noteAction === "edit") {
      startEditingNote(id);
    } else if (noteAction === "delete") {
      if (state.editingNoteId === id) {
        resetNoteFormState();
      }
      state.notes = state.notes.filter((n) => n.id !== id);
      saveNotesToStorage();
      renderNotesList();
    }
  });

  // --- SEKME 6: FİLM & YEMEK OLAY DİNLEYİCİLERİ ---
  // Alt Sekme (İki Sütun / Sadece Yemek / Sadece Film)
  document.getElementById("taste-subtab-switcher")?.addEventListener("click", (e) => {
    const pill = e.target.closest("[data-taste-view]");
    if (!pill) return;
    state.tasteSubView = pill.dataset.tasteView;
    document
      .querySelectorAll("#taste-subtab-switcher [data-taste-view]")
      .forEach((btn) => btn.classList.toggle("active", btn === pill));
    renderTasteSection();
  });

  // Arama Kutusu
  document.getElementById("taste-search-input")?.addEventListener("input", (e) => {
    state.tasteSearchQuery = e.target.value || "";
    renderTasteSection();
  });

  // Sıralama Seçici (En Yüksek Puan / En Yeni)
  document.getElementById("taste-sort-select")?.addEventListener("change", (e) => {
    state.tasteSortBy = e.target.value || "score_desc";
    renderTasteSection();
  });

  // "+ Yeni Slot Ekle" Butonu (Boş düzenlenebilir satır açar ve odaklanır)
  document.getElementById("view-taste")?.addEventListener("click", (e) => {
    const addBtn = e.target.closest("[data-taste-add-slot]");
    if (addBtn) {
      const listType = addBtn.dataset.tasteAddSlot;
      const newSlot = {
        id: "taste-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
        listType,
        name: "",
        score: "",
        note: "",
        createdAt: Date.now()
      };
      state.tasteItems.unshift(newSlot);
      saveTasteToStorage();
      renderTasteSection();
      setTimeout(() => {
        const input = document.querySelector(
          `[data-taste-field="name"][data-id="${newSlot.id}"]`
        );
        input?.focus();
      }, 30);
      return;
    }

    const delBtn = e.target.closest("[data-taste-action='delete']");
    if (delBtn) {
      const id = delBtn.dataset.id;
      state.tasteItems = state.tasteItems.filter((item) => item.id !== id);
      saveTasteToStorage();
      renderTasteSection();
    }
  });

  // Hızlı Slot Ekleme Formu (Enter ile kaydetme)
  document.getElementById("view-taste")?.addEventListener("submit", (e) => {
    const form = e.target.closest("[data-taste-quick-form]");
    if (!form) return;
    e.preventDefault();

    const listType = form.dataset.tasteQuickForm;
    const name = form.elements.name.value.trim();
    const rawScore = form.elements.score.value;
    const note = form.elements.note.value.trim();

    if (!name) return;

    const newSlot = {
      id: "taste-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      listType,
      name,
      score: clampScore100(rawScore),
      note,
      createdAt: Date.now()
    };

    state.tasteItems.unshift(newSlot);
    saveTasteToStorage();
    form.reset();
    renderTasteSection();
  });

  // Inline Düzenleme (İsim, Puan / 100 ve Not yazıldıkça anında localStorage'a kaydeder)
  document.getElementById("view-taste")?.addEventListener("input", (e) => {
    const input = e.target.closest("[data-taste-field]");
    if (!input) return;

    const { tasteField, id } = input.dataset;
    let val = input.value;

    if (tasteField === "score") {
      if (val !== "") {
        val = clampScore100(val);
        if (String(val) !== input.value) {
          input.value = val;
        }
      }
      // Puan kutusunun rengini anında güncelle (85+ yeşil/altın, 60-84 mavi, <60 turuncu)
      const scoreBox = document.querySelector(`[data-score-box="${id}"]`);
      if (scoreBox) {
        scoreBox.classList.remove("score-tier-high", "score-tier-mid", "score-tier-low");
        const tier = getScoreTierClass(val);
        if (tier) scoreBox.classList.add(tier);
      }
    }

    state.tasteItems = state.tasteItems.map((item) =>
      item.id === id ? { ...item, [tasteField]: val } : item
    );
    saveTasteToStorage();
    updateTasteCountersAndStats();
  });

  // --- SEKME 7: ALINACAKLAR OLAY DİNLEYİCİLERİ ---
  // Kategori Sekmesi Filtreleme ve Özel Kategori Silme (×)
  document.getElementById("wishlist-category-tabs")?.addEventListener("click", (e) => {
    const deleteBtn = e.target.closest("[data-wish-delete-cat]");
    if (deleteBtn) {
      e.stopPropagation();
      const catKey = deleteBtn.dataset.wishDeleteCat;
      if (catKey) {
        deleteShoppingCategory(catKey);
      }
      return;
    }

    const pill = e.target.closest("[data-wish-cat]");
    if (!pill) return;
    state.wishlistCategoryFilter = pill.dataset.wishCat;
    renderWishlistSection();
  });

  // "+ Kategori Ekle" Panelini Aç / Kapat
  const toggleAddCatBtn = document.getElementById("toggle-add-wish-cat-btn");
  const addCatPanel = document.getElementById("add-wish-cat-panel");
  const cancelAddCatBtn = document.getElementById("cancel-add-wish-cat-btn");

  function setAddCategoryPanelOpen(isOpen) {
    if (!addCatPanel || !toggleAddCatBtn) return;
    addCatPanel.hidden = !isOpen;
    toggleAddCatBtn.setAttribute("aria-expanded", String(isOpen));
    if (isOpen) {
      setTimeout(() => document.getElementById("new-wish-cat-name")?.focus(), 40);
    } else {
      addCatPanel.reset();
    }
  }

  toggleAddCatBtn?.addEventListener("click", () => {
    setAddCategoryPanelOpen(Boolean(addCatPanel?.hidden));
  });

  cancelAddCatBtn?.addEventListener("click", () => {
    setAddCategoryPanelOpen(false);
  });

  addCatPanel?.addEventListener("submit", (e) => {
    e.preventDefault();
    const nameInput = document.getElementById("new-wish-cat-name");
    const emojiInput = document.getElementById("new-wish-cat-emoji");
    const nameVal = (nameInput?.value || "").trim();
    const emojiVal = (emojiInput?.value || "").trim();
    if (!nameVal) return;

    const { category } = addShoppingCategory(nameVal, emojiVal);
    setAddCategoryPanelOpen(false);
    renderWishlistSection();

    if (category) {
      const catSelect = document.getElementById("wishlist-new-item-category");
      if (catSelect) catSelect.value = category.key;
    }
  });

  // Üstteki "Yeni Ürün Ekle" Formu (Dinamik Kategori Dropdown'lı)
  document.getElementById("wishlist-add-item-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const nameInput = document.getElementById("wishlist-new-item-name");
    const catSelect = document.getElementById("wishlist-new-item-category");
    const priceInput = document.getElementById("wishlist-new-item-price");
    const noteInput = document.getElementById("wishlist-new-item-note");

    const name = (nameInput?.value || "").trim();
    if (!name) return;

    const category = catSelect?.value || getShoppingCategories()[0]?.key || "Ev";
    const rawPrice = priceInput?.value ?? "";
    const note = (noteInput?.value || "").trim();

    const newItem = {
      id: "wish-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      category,
      name,
      price: rawPrice === "" ? "" : Math.max(0, Number(rawPrice) || 0),
      note,
      bought: false,
      createdAt: Date.now()
    };

    state.wishlistItems.unshift(newItem);
    saveWishlistToStorage();
    e.target.reset();
    if (catSelect) catSelect.value = category;
    renderWishlistSection();
  });

  // "+ Yeni Ekle", Checkbox (Alındı) ve Sil Butonları
  document.getElementById("view-wishlist")?.addEventListener("click", (e) => {
    const addBtn = e.target.closest("[data-wish-add-slot]");
    if (addBtn) {
      const category = addBtn.dataset.wishAddSlot;
      const newSlot = {
        id: "wish-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
        category,
        name: "",
        price: "",
        note: "",
        bought: false,
        createdAt: Date.now()
      };
      state.wishlistItems.unshift(newSlot);
      saveWishlistToStorage();
      renderWishlistSection();
      setTimeout(() => {
        const input = document.querySelector(
          `[data-wish-field="name"][data-id="${newSlot.id}"]`
        );
        input?.focus();
      }, 30);
      return;
    }

    const actionBtn = e.target.closest("[data-wish-action]");
    if (!actionBtn) return;
    const { wishAction, id } = actionBtn.dataset;

    if (wishAction === "toggle") {
      state.wishlistItems = state.wishlistItems.map((item) =>
        item.id === id ? { ...item, bought: !item.bought } : item
      );
      saveWishlistToStorage();
      renderWishlistSection();
    } else if (wishAction === "delete") {
      state.wishlistItems = state.wishlistItems.filter((item) => item.id !== id);
      saveWishlistToStorage();
      renderWishlistSection();
    }
  });

  // Hızlı Alınacak Ürün Ekleme Formu (Enter ile kaydetme)
  document.getElementById("view-wishlist")?.addEventListener("submit", (e) => {
    const form = e.target.closest("[data-wish-quick-form]");
    if (!form) return;
    e.preventDefault();

    const category = form.dataset.wishQuickForm;
    const name = form.elements.name.value.trim();
    const rawPrice = form.elements.price.value;
    const note = form.elements.note.value.trim();

    if (!name) return;

    const newItem = {
      id: "wish-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      category,
      name,
      price: rawPrice === "" ? "" : Math.max(0, Number(rawPrice) || 0),
      note,
      bought: false,
      createdAt: Date.now()
    };

    state.wishlistItems.unshift(newItem);
    saveWishlistToStorage();
    form.reset();
    renderWishlistSection();
  });

  // Inline Düzenleme (Ürün Adı, Tahmini Fiyat ₺ ve Not/Link yazıldıkça anında localStorage'a kaydeder)
  document.getElementById("view-wishlist")?.addEventListener("input", (e) => {
    const input = e.target.closest("[data-wish-field]");
    if (!input) return;

    const { wishField, id } = input.dataset;
    let val = input.value;

    if (wishField === "price" && val !== "") {
      val = Math.max(0, Number(val) || 0);
    }

    state.wishlistItems = state.wishlistItems.map((item) =>
      item.id === id ? { ...item, [wishField]: val } : item
    );
    saveWishlistToStorage();
    renderWishlistSummaryBand();
  });

  // --- SEKME 8 & HIZLI KUTU: 🤖 AI KOMUT ASİSTANI OLAY DİNLEYİCİLERİ ---
  // "Tam Sohbete Git" Butonu
  document.getElementById("goto-full-chat-btn")?.addEventListener("click", () => {
    switchTab("assistant");
  });

  // "⚙️ API Anahtarı" Modal Açma Butonları (Hem hızlı kutuda hem sohbet sekmesinde)
  document.querySelectorAll("[data-open-api-modal]").forEach((btn) => {
    btn.addEventListener("click", openApiKeyModal);
  });

  document.getElementById("close-api-modal-btn")?.addEventListener("click", closeApiKeyModal);
  document.getElementById("cancel-api-modal-btn")?.addEventListener("click", closeApiKeyModal);
  document.getElementById("api-key-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "api-key-modal-backdrop") closeApiKeyModal();
  });

  // API Anahtarı Göster / Gizle (Groq & Tavily)
  document.getElementById("toggle-api-key-visibility")?.addEventListener("click", () => {
    const input = document.getElementById("gemini-api-key-input");
    if (!input) return;
    input.type = input.type === "password" ? "text" : "password";
  });

  document.getElementById("toggle-tavily-key-visibility")?.addEventListener("click", () => {
    const input = document.getElementById("tavily-api-key-input");
    if (!input) return;
    input.type = input.type === "password" ? "text" : "password";
  });

  // 🌐 Web'de Ara Aç/Kapa Toggle Butonları (Hızlı kutu + Tam sohbet senkronize)
  document.querySelectorAll("[data-web-search-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.assistantWebSearchEnabled = !state.assistantWebSearchEnabled;
      syncWebSearchToggleUI();
    });
  });

  // API Anahtarlarını Kaydetme (Groq + opsiyonel Tavily)
  document.getElementById("api-key-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const groqInput = document.getElementById("gemini-api-key-input");
    const tavilyInput = document.getElementById("tavily-api-key-input");
    const groqVal = (groqInput?.value || "").trim();
    const tavilyVal = (tavilyInput?.value || "").trim();

    if (!groqVal && !tavilyVal) {
      showApiModalBanner("Lütfen geçerli bir Groq API anahtarı (gsk_...) girin.", true);
      return;
    }

    if (groqVal) {
      setUserGeminiApiKey(groqVal);
    }
    if (tavilyVal) {
      setUserTavilyApiKey(tavilyVal);
    } else {
      clearUserTavilyApiKey();
    }

    showApiModalBanner("API anahtarlarınız tarayıcınıza güvenli şekilde kaydedildi.", false);
    setTimeout(() => {
      closeApiKeyModal();
    }, 650);
  });

  // Kayıtlı API Anahtarlarını Silme
  document.getElementById("remove-api-key-btn")?.addEventListener("click", () => {
    clearUserGeminiApiKey();
    clearUserTavilyApiKey();
    const groqInput = document.getElementById("gemini-api-key-input");
    const tavilyInput = document.getElementById("tavily-api-key-input");
    if (groqInput) groqInput.value = "";
    if (tavilyInput) tavilyInput.value = "";
    showApiModalBanner("Kayıtlı Groq ve Tavily API anahtarları tarayıcıdan silindi.", true);
  });

  // Hızlı Komut Kartındaki Örnek Çipler
  document.querySelectorAll("[data-example-prompt]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const input = document.getElementById("quick-assistant-input");
      if (!input) return;
      input.value = chip.dataset.examplePrompt || "";
      input.focus();
    });
  });

  // Tam Sohbet Sekmesindeki Örnek Çipler
  document.querySelectorAll("[data-chat-prompt]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const textarea = document.getElementById("full-assistant-input");
      if (!textarea) return;
      textarea.value = chip.dataset.chatPrompt || "";
      textarea.focus();
    });
  });

  // Planlayıcı Hızlı Komut Formu Gönderimi
  document.getElementById("quick-assistant-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("quick-assistant-input");
    if (!input) return;
    handleAssistantCommandSubmit(input.value, "quick");
  });

  // Tam Sohbet Formu Gönderimi (+ Enter ile gönderme, Shift+Enter ile yeni satır)
  document.getElementById("full-assistant-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const textarea = document.getElementById("full-assistant-input");
    if (!textarea) return;
    handleAssistantCommandSubmit(textarea.value, "full");
  });

  document.getElementById("full-assistant-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      document.getElementById("full-assistant-form")?.requestSubmit();
    }
  });

  // Sohbet Geçmişini Temizle
  document.getElementById("clear-assistant-chat-btn")?.addEventListener("click", () => {
    state.assistantMessages = getInitialAssistantMessages();
    saveAssistantChatToStorage();
    renderAssistantChat();
    const fb = document.getElementById("quick-assistant-feedback");
    if (fb) fb.hidden = true;
  });

  // Hızlı geri bildirim kutusunu kapatma
  document.getElementById("quick-assistant-feedback")?.addEventListener("click", (e) => {
    if (e.target.closest("[data-close-quick-fb]")) {
      e.currentTarget.hidden = true;
    }
  });

  // --- 🔐 GOOGLE İLE GİRİŞ / ÇIKIŞ OLAYLARI ---
  document.querySelectorAll("[data-google-signin]").forEach((btn) => {
    btn.addEventListener("click", signInWithGoogle);
  });

  document.querySelectorAll("[data-google-signout]").forEach((btn) => {
    btn.addEventListener("click", signOutFromGoogle);
  });
}

/**
 * ============================================================
 * SEKME 8: 🤖 AI KOMUT ASİSTANI (GEMINI REST API & OTOMATİK EYLEM SİSTEMİ)
 * ============================================================
 */
function getUserGeminiApiKey() {
  try {
    return (localStorage.getItem(GEMINI_USER_API_KEY_STORAGE) || "").trim();
  } catch (_e) {
    return "";
  }
}

function setUserGeminiApiKey(key) {
  try {
    localStorage.setItem(GEMINI_USER_API_KEY_STORAGE, String(key || "").trim());
  } catch (err) {
    console.warn("API anahtarı kaydedilemedi:", err);
  }
  updateApiKeyIndicators();
  scheduleCloudSync();
}

function clearUserGeminiApiKey() {
  try {
    localStorage.removeItem(GEMINI_USER_API_KEY_STORAGE);
  } catch (err) {
    console.warn("API anahtarı silinemedi:", err);
  }
  updateApiKeyIndicators();
  scheduleCloudSync();
}

function getEffectiveGroqApiKey() {
  return getUserGeminiApiKey() || sharedCloudApiKeys.groqApiKey || "";
}

function getEffectiveTavilyApiKey() {
  return getUserTavilyApiKey() || sharedCloudApiKeys.tavilyApiKey || "";
}

function updateApiKeyIndicators() {
  const hasKey = Boolean(getEffectiveGroqApiKey());
  document.querySelectorAll("[data-api-key-dot]").forEach((dot) => {
    dot.classList.toggle("is-ready", hasKey);
  });
}

function showApiModalBanner(message, isWarn = false) {
  const banner = document.getElementById("api-key-status-banner");
  if (!banner) return;
  banner.textContent = message;
  banner.classList.toggle("is-warn", Boolean(isWarn));
  banner.hidden = false;
}

function getUserTavilyApiKey() {
  try {
    return (localStorage.getItem(TAVILY_USER_API_KEY_STORAGE) || "").trim();
  } catch (_e) {
    return "";
  }
}

function setUserTavilyApiKey(key) {
  try {
    localStorage.setItem(TAVILY_USER_API_KEY_STORAGE, String(key || "").trim());
  } catch (err) {
    console.warn("Tavily API anahtarı kaydedilemedi:", err);
  }
  scheduleCloudSync();
}

function clearUserTavilyApiKey() {
  try {
    localStorage.removeItem(TAVILY_USER_API_KEY_STORAGE);
  } catch (err) {
    console.warn("Tavily API anahtarı silinemedi:", err);
  }
  scheduleCloudSync();
}

function syncWebSearchToggleUI() {
  const isOn = Boolean(state.assistantWebSearchEnabled);
  document.querySelectorAll("[data-web-search-toggle]").forEach((btn) => {
    btn.classList.toggle("is-active", isOn);
    btn.setAttribute("aria-pressed", String(isOn));
  });
}

function openApiKeyModal() {
  const backdrop = document.getElementById("api-key-modal-backdrop");
  const input = document.getElementById("gemini-api-key-input");
  const tavilyInput = document.getElementById("tavily-api-key-input");
  const banner = document.getElementById("api-key-status-banner");
  if (!backdrop) return;

  const existing = getUserGeminiApiKey();
  const existingTavily = getUserTavilyApiKey();
  const hasSharedGroq = Boolean(sharedCloudApiKeys.groqApiKey);
  const hasSharedTavily = Boolean(sharedCloudApiKeys.tavilyApiKey);

  // Güvenlik: input kutularına sadece kullanıcının kendi anahtarları yazılır, ortak anahtarlar asla açık gösterilmez
  if (input) {
    input.type = "password";
    input.value = existing;
  }
  if (tavilyInput) {
    tavilyInput.type = "password";
    tavilyInput.value = existingTavily;
  }
  if (banner) {
    if (existing && existingTavily) {
      showApiModalBanner("Kişisel Groq ve Tavily Web Arama anahtarlarınız aktif durumda.", false);
    } else if (existing) {
      showApiModalBanner(
        hasSharedTavily
          ? "Kişisel Groq anahtarınız ve ortak Tavily Web Arama anahtarı aktif durumda."
          : "Kişisel Groq API anahtarınız aktif. Web araması için opsiyonel Tavily anahtarı ekleyebilirsiniz.",
        false
      );
    } else if (hasSharedGroq) {
      showApiModalBanner(
        hasSharedTavily
          ? "Ortak bulut Groq & Tavily API anahtarları aktif (hazır). İsterseniz kendi özel anahtarınızı girip öncelik verebilirsiniz."
          : "Ortak bulut Groq API anahtarı aktif (hazır). İsterseniz kendi özel anahtarınızı girip öncelik verebilirsiniz.",
        false
      );
    } else {
      showApiModalBanner("Henüz Groq API anahtarı girilmedi. Groq Console anahtarınızı (gsk_...) yapıştırıp kaydedin.", true);
    }
  }

  backdrop.hidden = false;
  setTimeout(() => (existing && !existingTavily && tavilyInput ? tavilyInput.focus() : input?.focus()), 60);
}

function closeApiKeyModal() {
  const backdrop = document.getElementById("api-key-modal-backdrop");
  if (backdrop) backdrop.hidden = true;
}

function getInitialAssistantMessages() {
  return [
    {
      id: "msg-welcome",
      role: "assistant",
      text:
        "Merhaba! Ben Kişisel Ajan Komut Asistanınım. Doğal dille tek veya birden fazla talimat verebilirsin:\n" +
        "• \"Yarın 09:00'a Omega-3 ekle, her gün tekrarlasın\"\n" +
        "• \"Alınacaklar teknoloji kısmına Type-C kablo ekle 450 TL\"\n" +
        "• \"Notlarıma sunum provası yapılacak yaz\"\n" +
        "• \"Yemek listesine Ranchero 92 puan ekle\"",
      appliedBadges: [],
      isError: false,
      createdAt: Date.now()
    }
  ];
}

function loadAssistantChatFromStorage() {
  try {
    const raw = localStorage.getItem(ASSISTANT_CHAT_STORAGE_KEY);
    if (!raw) {
      state.assistantMessages = getInitialAssistantMessages();
      saveAssistantChatToStorage();
    } else {
      const parsed = JSON.parse(raw);
      state.assistantMessages =
        Array.isArray(parsed) && parsed.length > 0 ? parsed : getInitialAssistantMessages();
    }
  } catch (_err) {
    state.assistantMessages = getInitialAssistantMessages();
  }
}

function saveAssistantChatToStorage() {
  try {
    // Son 60 mesajı tutarak localStorage şişmesini önle
    const trimmed = state.assistantMessages.slice(-60);
    localStorage.setItem(ASSISTANT_CHAT_STORAGE_KEY, JSON.stringify(trimmed));
  } catch (err) {
    console.warn("Sohbet geçmişi kaydedilemedi:", err);
  }
  scheduleCloudSync();
}

function scrollAssistantChatToBottom() {
  const container = document.getElementById("assistant-chat-messages");
  if (!container) return;
  setTimeout(() => {
    container.scrollTop = container.scrollHeight;
  }, 20);
}

function renderAssistantChat() {
  const container = document.getElementById("assistant-chat-messages");
  if (!container) return;

  container.innerHTML = state.assistantMessages
    .map((msg) => {
      const roleClass = msg.role === "user" ? "role-user" : "role-assistant";
      const errClass = msg.isError ? "is-error" : "";
      const timeStr = new Intl.DateTimeFormat("tr-TR", {
        hour: "2-digit",
        minute: "2-digit"
      }).format(new Date(msg.createdAt || Date.now()));

      const badgesHTML =
        Array.isArray(msg.appliedBadges) && msg.appliedBadges.length > 0
          ? `<div class="applied-actions-list">
              ${msg.appliedBadges
                .map(
                  (b) => `
                  <span class="applied-action-pill">
                    <i data-lucide="check-circle-2"></i>
                    <span>${escapeHTML(b)}</span>
                  </span>`
                )
                .join("")}
             </div>`
          : "";

      return `
        <div class="chat-msg-row ${roleClass} ${errClass}">
          <div class="chat-bubble">${escapeHTML(msg.text || "")}</div>
          ${badgesHTML}
          <span class="chat-msg-meta">${msg.role === "user" ? "Sen" : "AI Asistan"} • ${escapeHTML(timeStr)}</span>
        </div>
      `;
    })
    .join("");

  refreshIcons();
  scrollAssistantChatToBottom();
}

function showQuickAssistantFeedback({ text, badges = [], isError = false, isLoading = false }) {
  const box = document.getElementById("quick-assistant-feedback");
  if (!box) return;

  box.hidden = false;
  box.classList.toggle("is-error", Boolean(isError));
  box.classList.toggle("is-loading", Boolean(isLoading));

  const badgesHTML =
    Array.isArray(badges) && badges.length > 0
      ? `<div class="applied-actions-list">
          ${badges
            .map(
              (b) => `
              <span class="applied-action-pill">
                <i data-lucide="check-circle-2"></i>
                <span>${escapeHTML(b)}</span>
              </span>`
            )
            .join("")}
         </div>`
      : "";

  box.innerHTML = `
    <div class="feedback-top-line">
      <span>${escapeHTML(text)}</span>
      ${
        !isLoading
          ? `<button type="button" class="feedback-close-mini" data-close-quick-fb="true" aria-label="Kapat">✕</button>`
          : ""
      }
    </div>
    ${badgesHTML}
  `;

  refreshIcons();
}

/**
 * Gemini'nin doğal dil tarih ifadelerini ("yarın", "pazartesi", "haftaya cuma")
 * %100 doğru YYYY-MM-DD tarihine çevirebilmesi için 14 günlük takvim referansı üretir.
 */
function buildAssistantDataContext() {
  const todayISO = getRelativeDateISO(0);

  const tasksList = (state.tasks || []).slice(0, 40).map((t) => {
    const done = isTaskCompletedOnDate(t, todayISO) ? "tamamlandı" : "aktif";
    const rep = t.repeat && t.repeat !== "once" ? `, ${t.repeat}` : "";
    return `[${t.id}] ${t.title} (${t.date || ""} ${t.time || ""}, ${t.category || ""}${rep}, ${done})`;
  });

  const notesList = (state.notes || []).slice(0, 40).map((n) => {
    const preview = String(n.content || "").replace(/\s+/g, " ").trim().slice(0, 45);
    return `[${n.id}] ${n.title || "Başlıksız"} (${n.category || "Genel"}${preview ? ` — ${preview}` : ""})`;
  });

  const tasteList = (state.tasteItems || []).slice(0, 40).map((item) => {
    const kind = item.listType === "media" ? "film/dizi" : "yemek/mekan";
    const sc = item.score !== "" && item.score !== null && item.score !== undefined ? `, ${item.score}/100` : "";
    return `[${item.id}] ${item.name || "İsimsiz"} (${kind}${sc})`;
  });

  const shoppingList = (state.wishlistItems || []).slice(0, 40).map((item) => {
    const st = item.bought ? "alındı" : "bekliyor";
    return `[${item.id}] ${item.name || "İsimsiz"} (${item.category || "Ev"}, ${st})`;
  });

  return `MEVCUT KAYITLAR (Silme işlemlerinde buradaki id ve isimleri kullan):
- Görevler/Rutinler: ${tasksList.length ? tasksList.join("; ") : "Yok"}
- Notlarım: ${notesList.length ? notesList.join("; ") : "Yok"}
- Film & Yemek: ${tasteList.length ? tasteList.join("; ") : "Yok"}
- Alınacaklar: ${shoppingList.length ? shoppingList.join("; ") : "Yok"}`;
}

function buildAssistantSystemPrompt() {
  const now = new Date();
  const todayISO = toISODateString(now);
  const timeNow = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const weekdayToday = new Intl.DateTimeFormat("tr-TR", { weekday: "long" }).format(now);

  const days = [];
  for (let i = 0; i < 8; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() + i);
    const w = new Intl.DateTimeFormat("tr-TR", { weekday: "short" }).format(d);
    days.push(`${toISODateString(d)}(${w})`);
  }

  const currentShoppingCats = getShoppingCategories()
    .map((c) => c.key)
    .join(" | ");

  const dataContext = buildAssistantDataContext();

  return `Kişisel Ajan komut asistanısın. Bugün: ${todayISO} ${weekdayToday}, Saat: ${timeNow}.
Takvim: ${days.join(", ")}.
Önceki sohbet bağlamını hatırla. Yanıtını SADECE geçerli bir JSON objesi olarak döndür:
{"reply":"Kısa ve net Türkçe yanıt/onay","actions":[{"type":"...","data":{...}}]}

${dataContext}

KURALLAR:
- Sitedeki 4 ana modülün TAMAMINA (Planlayıcı, Notlarım, Film & Yemek, Alınacaklar) kayıt EKLEYEBİLİR ve mevcut kayıtlardan SİLEBİLİRSİN.
- Tek mesajda birden fazla ekleme veya silme talimatı varsa (ör. "tamamlanan görevleri sil" veya "şu iki ürünü çıkar") HEPSİNİ sırayla "actions" dizisine ayrı aksiyonlar halinde ekle.
- Silme komutlarında yukarıdaki MEVCUT KAYITLAR listesinden eşleşen kaydın tam "id" değerini ve başlık/isim bilgisini ("query") gönder. Eşleşen kayıt listede yoksa yine de "query" ile silme aksiyonu gönder veya kullanıcıya bulunamadığını belirt.
- Sadece sohbet veya güncel bilgi sorusuysa "actions": [] döndür.
- Alınacaklar için mevcut kategoriler: [${currentShoppingCats}]. Kullanıcı bu listede OLMAYAN bir kategori söylerse (ör. Giyim, Saat, Mutfak), ÖNCE "add_shopping_category" aksiyonuyla o kategoriyi uygun bir emojiyle oluştur, ARDINDAN "add_shopping" ile ürünü o kategoriye ekle.

AKSİYON ŞEMALARI (EKLEME):
1) Planlayıcı / Takvim ("add_task"):
   {"title":"","category":"İş/Ders|Ödev/Sunum|İlaç|Spor|Kişisel","date":"YYYY-MM-DD","time":"HH:MM","repeat":"once|daily|weekly|monthly","persistent":true,"weekdays":[1,3,5],"notes":""} (0=Paz,1=Pzt,2=Sal,3=Çar,4=Per,5=Cum,6=Cmt)
2) Notlarım ("add_note"):
   {"title":"","category":"Günlük|Fikir|Ders / İş|Genel","content":"","pinned":false} (Kullanıcı sabitli/pinli derse "pinned":true yap)
3) Film & Yemek ("add_rating"):
   {"listType":"food|media","name":"","score":0,"note":""} (Yemek/mekan için "food", film/dizi için "media", puan 0-100 arası)
4) Alınacaklar Yeni Kategori ("add_shopping_category"):
   {"name":"Kategori Adı","emoji":"🏷️"}
5) Alınacaklar Ürün Ekle ("add_shopping"):
   {"category":"Mevcut veya yeni kategori adı","name":"","price":0,"note":""}

AKSİYON ŞEMALARI (SİLME):
6) Görev / Rutin Sil ("delete_task"):
   {"id":"kayıt-id","query":"görev başlığı"}
7) Not Sil ("delete_note"):
   {"id":"kayıt-id","query":"not başlığı veya içeriği"}
8) Film / Yemek Puanı Sil ("delete_rating"):
   {"id":"kayıt-id","query":"film/dizi veya mekan adı","listType":"food|media"}
9) Alınacak Ürün Sil ("delete_shopping"):
   {"id":"kayıt-id","query":"ürün adı"}`;
}

/**
 * OpenAI uyumlu Groq API için `messages` dizisini oluşturur:
 * [system] + [son 6 sohbet mesajı] + [gerekirse son kullanıcı mesajı]
 */
function buildGroqMessagesHistory(systemPrompt, latestUserCommand) {
  const messages = [{ role: "system", content: systemPrompt }];

  const validHistory = (state.assistantMessages || [])
    .filter((m) => m && !m.isError && m.id !== "msg-welcome" && String(m.text || "").trim())
    .slice(-6);

  for (const msg of validHistory) {
    const role = msg.role === "user" ? "user" : "assistant";
    messages.push({
      role,
      content: String(msg.text).trim()
    });
  }

  const lastMsg = messages[messages.length - 1];
  if (!lastMsg || lastMsg.role !== "user" || lastMsg.content !== latestUserCommand) {
    messages.push({
      role: "user",
      content: latestUserCommand
    });
  }

  return messages;
}

function extractAssistantJSON(rawText) {
  if (!rawText || !String(rawText).trim()) {
    throw new Error("AI modelinden boş yanıt döndü.");
  }
  const original = String(rawText).trim();
  let cleaned = original;

  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) {
    cleaned = fenced[1].trim();
  } else {
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");
    if (first !== -1 && last !== -1 && last > first) {
      cleaned = cleaned.slice(first, last + 1);
    }
  }

  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object") {
      return {
        reply: typeof parsed.reply === "string" ? parsed.reply : original,
        actions: Array.isArray(parsed.actions) ? parsed.actions : []
      };
    }
  } catch (_parseErr) {
    return {
      reply: original.replace(/^```(?:json)?|```$/gi, "").trim(),
      actions: []
    };
  }

  return { reply: original, actions: [] };
}

/**
 * Tavily API ile canlı web araması yapar ve sonuçları Groq için özet metne dönüştürür.
 */
async function searchWebWithTavily(query, tavilyKey) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  let response;
  try {
    response = await fetch(TAVILY_API_ENDPOINT, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        api_key: tavilyKey,
        query,
        search_depth: "basic",
        max_results: 4
      })
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new Error("Tavily web araması zaman aşımına uğradı (12 sn).");
    }
    throw new Error(`Tavily web araması bağlantı hatası: ${err?.message || "Ağ hatası"}`);
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    let errText = `HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      errText = errJson?.detail?.error || errJson?.detail || errJson?.message || errText;
    } catch (_e) {
      // ignore
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error(
        `Geçersiz Tavily API anahtarı (${errText}). Lütfen '⚙️ API Anahtarı' kısmından tvly-... anahtarınızı kontrol edin.`
      );
    }
    throw new Error(`Tavily arama hatası: ${errText}`);
  }

  const data = await response.json();
  const results = Array.isArray(data?.results) ? data.results : [];
  if (results.length === 0) {
    return "GÜNCEL İNTERNET ARAMA SONUÇLARI:\n(İlgili güncel web sonucu bulunamadı.)";
  }

  const lines = results.slice(0, 4).map((r, i) => {
    const title = String(r.title || "Başlık yok").trim();
    const content = String(r.content || "").replace(/\s+/g, " ").trim().slice(0, 360);
    return `${i + 1}. ${title}: ${content}`;
  });

  return `GÜNCEL İNTERNET ARAMA SONUÇLARI:\n${lines.join("\n")}`;
}

async function callGeminiAssistantAPI(userCommand, apiKey, webSearchContext = "") {
  let systemPrompt = buildAssistantSystemPrompt();
  if (webSearchContext) {
    systemPrompt += `\n\n${webSearchContext}\n\nYukarıdaki GÜNCEL İNTERNET ARAMA SONUÇLARI bilgilerine dayanarak kullanıcının sorusunu doğru, güncel ve net şekilde Türkçe yanıtla (yine aynı JSON formatında {"reply":"...","actions":[...]} döndür).`;
  }
  const messagesPayload = buildGroqMessagesHistory(systemPrompt, userCommand);
  const REQUEST_TIMEOUT_MS = 15000;
  let lastErrorMsg = "Bilinmeyen hata";

  for (const modelName of ASSISTANT_GROQ_MODELS) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let response;
    try {
      response = await fetch(GROQ_API_ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Authorization": "Bearer " + apiKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: modelName,
          messages: messagesPayload,
          response_format: { type: "json_object" },
          temperature: 0.1,
          max_tokens: 1024
        })
      });
    } catch (fetchErr) {
      if (fetchErr && fetchErr.name === "AbortError") {
        lastErrorMsg = `${modelName} 15 saniye içinde yanıt vermedi (zaman aşımı).`;
      } else {
        lastErrorMsg = `${modelName} bağlantı hatası: ${fetchErr?.message || "Ağ hatası"}`;
      }
      continue;
    } finally {
      clearTimeout(timeoutId);
    }

    if (response.ok) {
      try {
        const json = await response.json();
        const rawText = json?.choices?.[0]?.message?.content || "";
        return extractAssistantJSON(rawText);
      } catch (parseErr) {
        lastErrorMsg = `${modelName} yanıtı ayrıştırılamadı: ${parseErr?.message || "Geçersiz JSON"}`;
        continue;
      }
    }

    let errBody = {};
    try {
      errBody = await response.json();
    } catch (_e) {
      errBody = {};
    }
    const apiErrMessage = errBody?.error?.message || `HTTP ${response.status}`;
    lastErrorMsg = `${modelName}: ${apiErrMessage}`;

    if (response.status === 401) {
      throw new Error(
        `Geçersiz Groq API anahtarı (${apiErrMessage}). Lütfen '⚙️ API Anahtarı' ayarından gsk_... anahtarınızı kontrol edin.`
      );
    }

    // İlk model hata verirse sırayla listedeki bir sonraki modele geç
    continue;
  }

  throw new Error(`Groq API isteği başarısız oldu: ${lastErrorMsg}`);
}

function normalizeTaskCategory(rawCat) {
  const c = String(rawCat || "").trim();
  if (CATEGORY_META[c]) return c;
  const low = c.toLocaleLowerCase("tr-TR");
  if (low.includes("ilaç") || low.includes("sağlık") || low.includes("vitamin")) return "İlaç";
  if (low.includes("spor") || low.includes("antrenman") || low.includes("koşu")) return "Spor";
  if (low.includes("ödev") || low.includes("sunum") || low.includes("sınav")) return "Ödev/Sunum";
  if (low.includes("iş") || low.includes("ders") || low.includes("toplantı")) return "İş/Ders";
  return "Kişisel";
}

function normalizeNoteCategory(rawCat) {
  const c = String(rawCat || "").trim();
  if (NOTE_CATEGORY_META[c]) return c;
  const low = c.toLocaleLowerCase("tr-TR");
  if (low.includes("fikir")) return "Fikir";
  if (low.includes("ders") || low.includes("iş")) return "Ders / İş";
  if (low.includes("günlük")) return "Günlük";
  return "Genel";
}

function normalizeWishlistCategory(rawCat) {
  const clean = String(rawCat || "").trim();
  if (!clean) return "Ev";

  // Önce mevcut (varsayılan + kullanıcı tanımlı) kategorilerde birebir eşleşme ara
  const exact = findShoppingCategoryByName(clean);
  if (exact) return exact.key;

  // Varsayılan kategori anahtar kelimeleri
  const low = clean.toLocaleLowerCase("tr-TR");
  if (low === "ev" || low.includes("ev eşya") || low.includes("ev içi")) return "Ev";
  if (low.includes("tekno") || low.includes("elektronik") || low.includes("bilgisayar")) {
    return "Teknoloji";
  }
  if (low.includes("hobi")) return "Hobi";
  if (low.includes("keyfi") || low.includes("keyif")) return "Keyfi";

  // Mevcut olmayan yeni bir kategori adı verilmişse otomatik oluştur
  const { category } = addShoppingCategory(clean);
  return category ? category.key : "Ev";
}

function findItemIndexForDeletion(list, id, query, primaryFields = ["title", "name"], secondaryFields = []) {
  if (!Array.isArray(list) || list.length === 0) return -1;

  const cleanId = String(id || "").trim();
  if (cleanId) {
    const exactIdx = list.findIndex((item) => item && String(item.id || "").trim() === cleanId);
    if (exactIdx !== -1) return exactIdx;
  }

  const cleanQuery = String(query || "").trim().toLocaleLowerCase("tr-TR");
  if (!cleanQuery) return -1;

  const primaryIdx = list.findIndex((item) => {
    if (!item) return false;
    return primaryFields.some((field) =>
      String(item[field] || "").toLocaleLowerCase("tr-TR").includes(cleanQuery)
    );
  });
  if (primaryIdx !== -1) return primaryIdx;

  if (secondaryFields.length > 0) {
    return list.findIndex((item) => {
      if (!item) return false;
      return secondaryFields.some((field) =>
        String(item[field] || "").toLocaleLowerCase("tr-TR").includes(cleanQuery)
      );
    });
  }

  return -1;
}

function resolveDeleteActionType(rawType, data) {
  if (
    rawType === "delete_task" ||
    rawType === "delete_note" ||
    rawType === "delete_rating" ||
    rawType === "delete_shopping"
  ) {
    return rawType;
  }
  if (rawType !== "delete") return rawType;

  const cat = String(data.category || data.module || data.target || "").toLocaleLowerCase("tr-TR");
  if (cat.includes("task") || cat.includes("görev") || cat.includes("rutin") || cat.includes("takvim") || cat.includes("plan")) {
    return "delete_task";
  }
  if (cat.includes("note") || cat.includes("not")) {
    return "delete_note";
  }
  if (cat.includes("rating") || cat.includes("taste") || cat.includes("film") || cat.includes("dizi") || cat.includes("yemek") || cat.includes("mekan")) {
    return "delete_rating";
  }
  if (cat.includes("shop") || cat.includes("wish") || cat.includes("alın") || cat.includes("ürün")) {
    return "delete_shopping";
  }
  return rawType;
}

/**
 * Groq'tan dönen `actions` dizisindeki tüm ekleme/silme işlemlerini sırayla uygular,
 * ilgili localStorage anahtarlarına + Firestore'a kaydeder ve tüm arayüzü anında günceller.
 */
function executeAssistantActions(actions) {
  if (!Array.isArray(actions) || actions.length === 0) {
    return { appliedBadges: [], deletedConfirmations: [], deleteNotFoundCount: 0, totalDeleteActions: 0 };
  }

  const appliedBadges = [];
  const deletedConfirmations = [];
  let deleteNotFoundCount = 0;
  let totalDeleteActions = 0;
  let tasksChanged = false;
  let notesChanged = false;
  let tasteChanged = false;
  let wishlistChanged = false;
  let lastAddedTaskDate = null;

  actions.forEach((actionObj) => {
    if (!actionObj || typeof actionObj !== "object") return;
    const rawType = String(actionObj.type || "").trim();
    const data = actionObj.data && typeof actionObj.data === "object" ? actionObj.data : actionObj;
    const type = resolveDeleteActionType(rawType, data);
    const now = Date.now();

    if (type === "add_task") {
      const title = String(data.title || "").trim();
      if (!title) return;

      const category = normalizeTaskCategory(data.category);
      const rawDate = String(data.date || "").trim();
      const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : getRelativeDateISO(0);
      const rawTime = String(data.time || "").trim();
      const time = /^\d{2}:\d{2}$/.test(rawTime) ? rawTime : "09:00";

      const validRepeats = ["once", "daily", "weekly", "monthly"];
      const repeat = validRepeats.includes(data.repeat) ? data.repeat : "once";
      const persistent =
        repeat === "once"
          ? false
          : typeof data.persistent === "boolean"
          ? data.persistent
          : true;

      let weekdays = [];
      if (repeat === "weekly") {
        if (Array.isArray(data.weekdays) && data.weekdays.length > 0) {
          weekdays = data.weekdays
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
        }
        if (weekdays.length === 0) {
          const dObj = new Date(date + "T00:00:00");
          weekdays = [dObj.getDay()];
        }
      }

      const newTask = {
        id: "task-" + now + "-" + Math.random().toString(36).slice(2, 6),
        title,
        category,
        date,
        time,
        repeat,
        persistent,
        weekdays,
        notes: String(data.notes || "").trim(),
        completed: false,
        lastCompletedDate: null
      };

      state.tasks.unshift(newTask);
      tasksChanged = true;
      lastAddedTaskDate = date;
      appliedBadges.push(`Planlayıcı: ${title} (${time})`);
    } else if (type === "add_note") {
      const content = String(data.content || data.text || data.title || "").trim();
      if (!content) return;

      const rawTitle = String(data.title || "").trim();
      const finalTitle = rawTitle || getDefaultNoteTitleForToday();
      const category = normalizeNoteCategory(data.category);
      const pinned = Boolean(data.pinned ?? data.pin);

      const newNote = {
        id: "note-" + now + "-" + Math.random().toString(36).slice(2, 6),
        title: finalTitle,
        category,
        content,
        pinned,
        createdAt: now,
        updatedAt: now
      };

      state.notes.unshift(newNote);
      notesChanged = true;
      appliedBadges.push(`Not (${category}${pinned ? " 📌" : ""}): ${finalTitle}`);
    } else if (type === "add_rating") {
      const name = String(data.name || data.title || "").trim();
      if (!name) return;

      const rawListType = String(
        data.listType || data.type || data.category || ""
      ).toLocaleLowerCase("tr-TR");
      const listType =
        rawListType.includes("media") ||
        rawListType.includes("film") ||
        rawListType.includes("dizi") ||
        rawListType.includes("movie") ||
        rawListType.includes("series")
          ? "media"
          : "food";

      const score =
        data.score === "" || data.score === null || data.score === undefined
          ? ""
          : clampScore100(data.score);

      const newSlot = {
        id: "taste-" + now + "-" + Math.random().toString(36).slice(2, 6),
        listType,
        name,
        score,
        note: String(data.note || data.comment || "").trim(),
        createdAt: now
      };

      state.tasteItems.unshift(newSlot);
      tasteChanged = true;
      const typeTR = listType === "food" ? "Yemek/Mekan" : "Film/Dizi";
      appliedBadges.push(
        `${typeTR}: ${name}${score !== "" ? ` (${score}/100)` : ""}`
      );
    } else if (type === "add_shopping_category") {
      const rawCatName = String(data.name || data.category || "").trim();
      if (!rawCatName) return;

      const { category, created } = addShoppingCategory(rawCatName, data.emoji || "");
      if (category && created) {
        wishlistChanged = true;
        appliedBadges.push(`Yeni Kategori: ${category.emoji} ${category.label}`);
      }
    } else if (type === "add_shopping") {
      const name = String(data.name || data.title || "").trim();
      if (!name) return;

      const rawCat = String(data.category || "").trim();
      const existedBefore = Boolean(findShoppingCategoryByName(rawCat));
      const category = normalizeWishlistCategory(rawCat);
      if (rawCat && !existedBefore) {
        const createdCat = findShoppingCategoryByName(category);
        if (createdCat && !createdCat.isDefault) {
          appliedBadges.push(`Yeni Kategori: ${createdCat.emoji} ${createdCat.label}`);
        }
      }

      const rawPrice = data.price;
      const price =
        rawPrice === "" || rawPrice === null || rawPrice === undefined || Number.isNaN(Number(rawPrice))
          ? ""
          : Math.max(0, Math.round(Number(rawPrice)));

      const newItem = {
        id: "wish-" + now + "-" + Math.random().toString(36).slice(2, 6),
        category,
        name,
        price,
        note: String(data.note || "").trim(),
        bought: false,
        createdAt: now
      };

      state.wishlistItems.unshift(newItem);
      wishlistChanged = true;
      appliedBadges.push(
        `Alınacak (${category}): ${name}${price !== "" ? ` (${formatTRY(price)} ₺)` : ""}`
      );
    } else if (type === "delete_task") {
      totalDeleteActions += 1;
      const query = data.query || data.title || data.name || "";
      const idx = findItemIndexForDeletion(state.tasks, data.id, query, ["title"], ["notes"]);
      if (idx !== -1) {
        const [removed] = state.tasks.splice(idx, 1);
        tasksChanged = true;
        const label = removed.title || "Görev";
        appliedBadges.push(`Silindi (Görev): ${label}`);
        deletedConfirmations.push(`✅ '${label}' görevi silindi.`);
      } else {
        deleteNotFoundCount += 1;
      }
    } else if (type === "delete_note") {
      totalDeleteActions += 1;
      const query = data.query || data.title || data.name || "";
      const idx = findItemIndexForDeletion(state.notes, data.id, query, ["title"], ["content"]);
      if (idx !== -1) {
        const [removed] = state.notes.splice(idx, 1);
        if (state.editingNoteId === removed.id) {
          resetNoteFormState();
        }
        notesChanged = true;
        const label = removed.title || "Not";
        appliedBadges.push(`Silindi (Not): ${label}`);
        deletedConfirmations.push(`✅ '${label}' notu silindi.`);
      } else {
        deleteNotFoundCount += 1;
      }
    } else if (type === "delete_rating") {
      totalDeleteActions += 1;
      const query = data.query || data.name || data.title || "";
      const rawListType = String(data.listType || "").toLocaleLowerCase("tr-TR");
      let idx = -1;
      if (data.id) {
        idx = findItemIndexForDeletion(state.tasteItems, data.id, "", ["name"], ["note"]);
      }
      if (idx === -1 && (rawListType === "food" || rawListType === "media")) {
        const cleanQuery = String(query || "").trim().toLocaleLowerCase("tr-TR");
        if (cleanQuery) {
          idx = state.tasteItems.findIndex(
            (item) =>
              item &&
              item.listType === rawListType &&
              String(item.name || "").toLocaleLowerCase("tr-TR").includes(cleanQuery)
          );
        }
      }
      if (idx === -1) {
        idx = findItemIndexForDeletion(state.tasteItems, "", query, ["name"], ["note"]);
      }
      if (idx !== -1) {
        const [removed] = state.tasteItems.splice(idx, 1);
        tasteChanged = true;
        const typeTR = removed.listType === "food" ? "Yemek/Mekan" : "Film/Dizi";
        const label = removed.name || "Kayıt";
        appliedBadges.push(`Silindi (${typeTR}): ${label}`);
        deletedConfirmations.push(`✅ '${label}' (${typeTR}) kaydı silindi.`);
      } else {
        deleteNotFoundCount += 1;
      }
    } else if (type === "delete_shopping") {
      totalDeleteActions += 1;
      const query = data.query || data.name || data.title || "";
      const idx = findItemIndexForDeletion(state.wishlistItems, data.id, query, ["name"], ["note"]);
      if (idx !== -1) {
        const [removed] = state.wishlistItems.splice(idx, 1);
        wishlistChanged = true;
        const label = removed.name || "Ürün";
        appliedBadges.push(`Silindi (Alınacak): ${label}`);
        deletedConfirmations.push(`✅ '${label}' alınacaklar listesinden silindi.`);
      } else {
        deleteNotFoundCount += 1;
      }
    }
  });

  if (tasksChanged) {
    saveTasksToStorage();
    if (lastAddedTaskDate) {
      state.selectedDateISO = lastAddedTaskDate;
      const dObj = new Date(lastAddedTaskDate + "T00:00:00");
      state.viewMonthDate = new Date(dObj.getFullYear(), dObj.getMonth(), 1);
    }
    renderCalendar();
    renderTasksList();
  }

  if (notesChanged) {
    saveNotesToStorage();
    renderNotesList();
  }

  if (tasteChanged) {
    saveTasteToStorage();
    renderTasteSection();
  }

  if (wishlistChanged) {
    saveShoppingCategoriesToStorage();
    saveWishlistToStorage();
    renderWishlistSection();
  }

  updateSummaryCounters();
  return { appliedBadges, deletedConfirmations, deleteNotFoundCount, totalDeleteActions };
}

function setAssistantBusyState(isBusy) {
  state.assistantBusy = isBusy;
  const quickBtn = document.getElementById("quick-assistant-submit-btn");
  const fullBtn = document.getElementById("full-assistant-submit-btn");
  if (quickBtn) quickBtn.disabled = isBusy;
  if (fullBtn) fullBtn.disabled = isBusy;
}

async function handleAssistantCommandSubmit(rawText, source = "quick") {
  const command = String(rawText || "").trim();
  if (!command || state.assistantBusy) return;

  const apiKey = getEffectiveGroqApiKey();
  if (!apiKey) {
    const warnMsg =
      "Komut çalıştırabilmek için önce Groq API anahtarınızı (gsk_...) kaydetmelisiniz. Sağ üstteki '⚙️ API Anahtarı' penceresinden anahtarınızı girebilirsiniz.";
    showQuickAssistantFeedback({ text: warnMsg, isError: true });
    openApiKeyModal();
    return;
  }

  const useWebSearch = Boolean(state.assistantWebSearchEnabled);
  const tavilyKey = getEffectiveTavilyApiKey();
  if (useWebSearch && !tavilyKey) {
    const warnMsg =
      "Web araması için ⚙️ API Anahtarı kısmından Tavily anahtarınızı ekleyin.";
    showQuickAssistantFeedback({ text: warnMsg, isError: true });
    openApiKeyModal();
    return;
  }

  // Giriş kutusunu temizle ve ortak sohbet geçmişine kullanıcı mesajını ekle
  if (source === "quick") {
    const qInput = document.getElementById("quick-assistant-input");
    if (qInput) qInput.value = "";
  } else {
    const fInput = document.getElementById("full-assistant-input");
    if (fInput) fInput.value = "";
  }

  state.assistantMessages.push({
    id: "msg-u-" + Date.now(),
    role: "user",
    text: command,
    appliedBadges: [],
    isError: false,
    createdAt: Date.now()
  });
  saveAssistantChatToStorage();
  renderAssistantChat();

  setAssistantBusyState(true);
  showQuickAssistantFeedback({
    text: useWebSearch
      ? "🌐 Tavily ile web'de aranıyor ve asistan yanıt hazırlıyor..."
      : "AI Asistan talimatınızı işliyor...",
    isLoading: true
  });

  let feedbackResolved = false;

  try {
    let webSearchContext = "";
    if (useWebSearch) {
      webSearchContext = await searchWebWithTavily(command, tavilyKey);
    }

    const result = await callGeminiAssistantAPI(command, apiKey, webSearchContext);
    const actions = Array.isArray(result?.actions) ? result.actions : [];
    const execResult = executeAssistantActions(actions);
    const appliedBadges = execResult.appliedBadges;
    if (useWebSearch && webSearchContext) {
      appliedBadges.unshift("🌐 Web'de Arandı (Tavily)");
    }

    let replyText = String(result?.reply || "").trim();
    if (execResult.totalDeleteActions > 0 && execResult.deletedConfirmations.length === 0) {
      // Silme komutu verildi ama hiçbir kayıt eşleşmedi
      replyText = "Silinecek eşleşen bir kayıt bulunamadı.";
    } else if (execResult.deletedConfirmations.length > 0) {
      const confirmBlock = execResult.deletedConfirmations.join("\n");
      const hasOtherActions = appliedBadges.length > execResult.deletedConfirmations.length;
      replyText = hasOtherActions && replyText ? `${replyText}\n${confirmBlock}` : confirmBlock;
    } else if (!replyText) {
      replyText =
        appliedBadges.length > 0
          ? "Talimatınız başarıyla uygulandı."
          : "Mesajınız alındı.";
    }

    state.assistantMessages.push({
      id: "msg-a-" + Date.now(),
      role: "assistant",
      text: replyText,
      appliedBadges,
      isError: false,
      createdAt: Date.now()
    });
    saveAssistantChatToStorage();
    renderAssistantChat();

    showQuickAssistantFeedback({
      text: replyText,
      badges: appliedBadges,
      isError: false
    });
    feedbackResolved = true;
  } catch (err) {
    const errText = err?.message || String(err) || "Komut işlenirken beklenmeyen bir hata oluştu.";
    state.assistantMessages.push({
      id: "msg-err-" + Date.now(),
      role: "assistant",
      text: errText,
      appliedBadges: [],
      isError: true,
      createdAt: Date.now()
    });
    saveAssistantChatToStorage();
    renderAssistantChat();

    showQuickAssistantFeedback({
      text: errText,
      isError: true
    });
    feedbackResolved = true;
  } finally {
    setAssistantBusyState(false);
    const fbBox = document.getElementById("quick-assistant-feedback");
    if (fbBox) {
      fbBox.classList.remove("is-loading");
      if (!feedbackResolved) {
        fbBox.hidden = true;
      }
    }
  }
}

/**
 * ============================================================
 * 🔐 FIREBASE AUTH (GOOGLE İLE GİRİŞ) & KİŞİYE ÖZEL BULUT SENKRONİZASYONU (users/{uid})
 * ============================================================
 */
function updateCloudSyncStatus(status) {
  // status: "online" | "syncing" | "offline"
  document.querySelectorAll("[data-sync-status-dot]").forEach((dot) => {
    dot.classList.remove("is-online", "is-syncing", "is-offline");
    dot.classList.add(
      status === "online" ? "is-online" : status === "syncing" ? "is-syncing" : "is-offline"
    );
  });

  document.querySelectorAll("[data-sync-status-label]").forEach((el) => {
    if (status === "online") el.textContent = "Bulut Senkronize";
    else if (status === "syncing") el.textContent = "Eşitleniyor...";
    else el.textContent = "Çevrimdışı Mod";
  });
}

function updateAuthUI(user) {
  const isSignedIn = Boolean(user);

  document.querySelectorAll("[data-google-signin]").forEach((btn) => {
    btn.hidden = isSignedIn;
    btn.disabled = false;
  });

  document.querySelectorAll("[data-auth-signed-in]").forEach((el) => {
    el.hidden = !isSignedIn;
  });

  if (isSignedIn) {
    const displayName = (user.displayName || user.email || "Kullanıcı").trim();
    const initial = displayName.charAt(0).toLocaleUpperCase("tr-TR") || "K";
    const photoURL = user.photoURL || "";

    document.querySelectorAll("[data-auth-name]").forEach((el) => {
      el.textContent = displayName;
    });

    document.querySelectorAll("[data-auth-initial]").forEach((el) => {
      el.textContent = initial;
      el.hidden = Boolean(photoURL);
    });

    document.querySelectorAll("[data-auth-avatar]").forEach((img) => {
      if (photoURL) {
        img.src = photoURL;
        img.hidden = false;
        img.onerror = () => {
          img.hidden = true;
          const fallback = img.parentElement?.querySelector("[data-auth-initial]");
          if (fallback) fallback.hidden = false;
        };
      } else {
        img.hidden = true;
      }
    });
  }

  refreshIcons();
}

async function signInWithGoogle() {
  if (!auth || typeof firebase === "undefined" || !firebase.auth) {
    alert("Google ile giriş için internet bağlantısı gereklidir. Şu an çevrimdışı moddasınız.");
    return;
  }

  const btns = document.querySelectorAll("[data-google-signin]");
  btns.forEach((b) => (b.disabled = true));

  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await auth.signInWithPopup(provider);
  } catch (err) {
    if (
      err &&
      (err.code === "auth/popup-blocked" ||
        err.code === "auth/operation-not-supported-in-this-environment")
    ) {
      try {
        const provider = new firebase.auth.GoogleAuthProvider();
        await auth.signInWithRedirect(provider);
        return;
      } catch (redirErr) {
        console.warn("Google redirect girişi başarısız:", redirErr);
      }
    } else if (err && err.code !== "auth/popup-closed-by-user" && err.code !== "auth/cancelled-popup-request") {
      console.warn("Google ile giriş hatası:", err);
      alert(`Google ile giriş yapılamadı: ${err.message || "Bilinmeyen hata"}`);
    }
    btns.forEach((b) => (b.disabled = false));
  }
}

async function signOutFromGoogle() {
  if (!auth) return;
  try {
    stopCloudSyncListener();
    await auth.signOut();
  } catch (err) {
    console.warn("Çıkış yapılırken hata oluştu:", err);
  }
}

function buildCoreCloudDataObject() {
  return {
    tasks: Array.isArray(state.tasks) ? state.tasks : [],
    notes: Array.isArray(state.notes) ? state.notes : [],
    tasteItems: Array.isArray(state.tasteItems) ? state.tasteItems : [],
    wishlistItems: Array.isArray(state.wishlistItems) ? state.wishlistItems : [],
    shoppingCategories: getShoppingCategories(),
    assistantMessages: Array.isArray(state.assistantMessages)
      ? state.assistantMessages.slice(-60)
      : [],
    groqApiKey: getUserGeminiApiKey(),
    tavilyApiKey: getUserTavilyApiKey()
  };
}

function computeCloudPayloadHash(coreData) {
  try {
    return JSON.stringify(coreData);
  } catch (_e) {
    return "";
  }
}

function pushLocalStateToCloud(uidOverride = null) {
  const uid = uidOverride || currentUser?.uid;
  if (!db || !uid || isApplyingRemoteSnapshot || isInitializingLocalStorage) return;

  const coreData = buildCoreCloudDataObject();
  const currentHash = computeCloudPayloadHash(coreData);

  if (currentHash && currentHash === lastSyncedDataHash) {
    return;
  }

  lastSyncedDataHash = currentHash;
  updateCloudSyncStatus("syncing");

  const payload = {
    ...coreData,
    updatedAt: Date.now(),
    updatedBy: CLOUD_CLIENT_ID
  };

  db.collection("users")
    .doc(uid)
    .set(payload, { merge: true })
    .then(() => {
      updateCloudSyncStatus("online");
    })
    .catch((err) => {
      console.warn("Firestore yazma hatası (çevrimdışı devam ediliyor):", err);
      updateCloudSyncStatus("offline");
    });
}

function scheduleCloudSync() {
  if (!db || !currentUser || !currentUser.uid || isApplyingRemoteSnapshot || isInitializingLocalStorage) {
    return;
  }

  if (cloudSyncDebounceTimer) {
    clearTimeout(cloudSyncDebounceTimer);
  }
  cloudSyncDebounceTimer = setTimeout(() => {
    cloudSyncDebounceTimer = null;
    pushLocalStateToCloud();
  }, 250);
}

function applyRemoteCloudData(remoteDoc) {
  if (!remoteDoc || typeof remoteDoc !== "object") return;

  const normalizedCore = {
    tasks: Array.isArray(remoteDoc.tasks) ? remoteDoc.tasks : state.tasks,
    notes: Array.isArray(remoteDoc.notes) ? remoteDoc.notes : state.notes,
    tasteItems: Array.isArray(remoteDoc.tasteItems) ? remoteDoc.tasteItems : state.tasteItems,
    wishlistItems: Array.isArray(remoteDoc.wishlistItems)
      ? remoteDoc.wishlistItems
      : state.wishlistItems,
    shoppingCategories:
      Array.isArray(remoteDoc.shoppingCategories) && remoteDoc.shoppingCategories.length > 0
        ? remoteDoc.shoppingCategories
        : getShoppingCategories(),
    assistantMessages:
      Array.isArray(remoteDoc.assistantMessages) && remoteDoc.assistantMessages.length > 0
        ? remoteDoc.assistantMessages.slice(-60)
        : state.assistantMessages,
    groqApiKey:
      typeof remoteDoc.groqApiKey === "string"
        ? remoteDoc.groqApiKey.trim()
        : getUserGeminiApiKey(),
    tavilyApiKey:
      typeof remoteDoc.tavilyApiKey === "string"
        ? remoteDoc.tavilyApiKey.trim()
        : getUserTavilyApiKey()
  };

  const remoteHash = computeCloudPayloadHash(normalizedCore);
  if (remoteHash && remoteHash === lastSyncedDataHash) {
    return;
  }

  isApplyingRemoteSnapshot = true;
  try {
    state.tasks = normalizedCore.tasks;
    state.notes = normalizedCore.notes;
    state.tasteItems = normalizedCore.tasteItems;
    state.wishlistItems = normalizedCore.wishlistItems;
    state.shoppingCategories = normalizedCore.shoppingCategories;
    state.assistantMessages = normalizedCore.assistantMessages;

    // Yerel localStorage'ı güncelle (isApplyingRemoteSnapshot açık olduğu için tekrar yazmaz)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.tasks));
      localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(state.notes));
      localStorage.setItem(TASTE_STORAGE_KEY, JSON.stringify(state.tasteItems));
      localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(state.wishlistItems));
      localStorage.setItem(
        SHOPPING_CATEGORIES_STORAGE_KEY,
        JSON.stringify(state.shoppingCategories)
      );
      localStorage.setItem(
        ASSISTANT_CHAT_STORAGE_KEY,
        JSON.stringify(state.assistantMessages)
      );

      if (normalizedCore.groqApiKey) {
        localStorage.setItem(GEMINI_USER_API_KEY_STORAGE, normalizedCore.groqApiKey);
      } else if (typeof remoteDoc.groqApiKey === "string") {
        localStorage.removeItem(GEMINI_USER_API_KEY_STORAGE);
      }

      if (normalizedCore.tavilyApiKey) {
        localStorage.setItem(TAVILY_USER_API_KEY_STORAGE, normalizedCore.tavilyApiKey);
      } else if (typeof remoteDoc.tavilyApiKey === "string") {
        localStorage.removeItem(TAVILY_USER_API_KEY_STORAGE);
      }
    } catch (storageErr) {
      console.warn("Uzak veri localStorage'a yazılırken hata:", storageErr);
    }

    lastSyncedDataHash = remoteHash;

    // Tüm arayüzü sayfa yenilemeden anında güncelle
    updateApiKeyIndicators();
    renderCalendar();
    renderTasksList();
    renderNotesList();
    renderTasteSection();
    renderWishlistSection();
    renderAssistantChat();
    updateSummaryCounters();
  } finally {
    isApplyingRemoteSnapshot = false;
  }
}

function stopCloudSyncListener() {
  if (cloudSyncDebounceTimer) {
    clearTimeout(cloudSyncDebounceTimer);
    cloudSyncDebounceTimer = null;
  }
  if (typeof cloudUnsubscribe === "function") {
    try {
      cloudUnsubscribe();
    } catch (_e) {
      // ignore
    }
    cloudUnsubscribe = null;
  }
}

function startUserCloudSyncListener(uid) {
  stopCloudSyncListener();
  if (!db || !uid) {
    updateCloudSyncStatus("offline");
    return;
  }

  lastSyncedDataHash = "";
  updateCloudSyncStatus("syncing");

  try {
    cloudUnsubscribe = db
      .collection("users")
      .doc(uid)
      .onSnapshot(
        (doc) => {
          if (!doc.exists) {
            // Bu kullanıcı için Firestore dokümanı henüz yoksa mevcut yerel veriyi ilk kez kaydet
            lastSyncedDataHash = "";
            pushLocalStateToCloud(uid);
            updateCloudSyncStatus("online");
            return;
          }

          const remoteData = doc.data();
          if (
            doc.metadata &&
            doc.metadata.hasPendingWrites &&
            remoteData &&
            remoteData.updatedBy === CLOUD_CLIENT_ID
          ) {
            updateCloudSyncStatus("syncing");
            return;
          }

          applyRemoteCloudData(remoteData);
          updateCloudSyncStatus(
            doc.metadata && doc.metadata.fromCache && navigator.onLine === false
              ? "offline"
              : "online"
          );
        },
        (err) => {
          console.warn("Firestore kullanıcı dinleyicisi hatası (çevrimdışı devam ediliyor):", err);
          updateCloudSyncStatus("offline");
        }
      );
  } catch (err) {
    console.warn("Firestore dinleyicisi başlatılamadı:", err);
    updateCloudSyncStatus("offline");
  }
}

async function loadSharedCloudApiKeys() {
  if (!db) return;
  try {
    const doc = await db.collection("config").doc("api").get();
    if (doc.exists) {
      const data = doc.data() || {};
      sharedCloudApiKeys = {
        groqApiKey: typeof data.groqApiKey === "string" ? data.groqApiKey.trim() : "",
        tavilyApiKey: typeof data.tavilyApiKey === "string" ? data.tavilyApiKey.trim() : ""
      };
    } else {
      sharedCloudApiKeys = { groqApiKey: "", tavilyApiKey: "" };
    }
  } catch (err) {
    console.warn("Ortak bulut API anahtarları okunamadı:", err);
  }
  updateApiKeyIndicators();
}

function initCloudSync() {
  updateAuthUI(null);

  window.addEventListener("online", () => {
    if (currentUser && currentUser.uid) {
      updateCloudSyncStatus("syncing");
      loadSharedCloudApiKeys();
      pushLocalStateToCloud(currentUser.uid);
      startUserCloudSyncListener(currentUser.uid);
    }
  });

  window.addEventListener("offline", () => {
    if (currentUser) {
      updateCloudSyncStatus("offline");
    }
  });

  if (!auth) {
    return;
  }

  auth.onAuthStateChanged((user) => {
    currentUser = user || null;
    updateAuthUI(currentUser);

    if (currentUser && currentUser.uid) {
      loadSharedCloudApiKeys();
      startUserCloudSyncListener(currentUser.uid);
    } else {
      stopCloudSyncListener();
      sharedCloudApiKeys = { groqApiKey: "", tavilyApiKey: "" };
      lastSyncedDataHash = "";
      updateApiKeyIndicators();
    }
  });
}

/**
 * PWA Service Worker Kaydı
 */
function registerPWA() {
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("./sw.js")
        .catch((err) => console.warn("Service Worker kaydı başarısız:", err));
    });
  }
}

// Başlangıç
document.addEventListener("DOMContentLoaded", () => {
  renderCurrentDates();
  isInitializingLocalStorage = true;
  try {
    loadTasksFromStorage();
    loadNotesFromStorage();
    loadTasteFromStorage();
    loadShoppingCategoriesFromStorage();
    loadWishlistFromStorage();
    loadAssistantChatFromStorage();
  } finally {
    isInitializingLocalStorage = false;
  }
  updateApiKeyIndicators();
  renderBriefingAndHeaderMeta();
  renderCalendar();
  renderTasksList();
  renderNotesList();
  renderTasteSection();
  renderWishlistSection();
  renderAssistantChat();
  renderFeedTabs();
  loadLiveAgentData();
  bindEvents();
  initCloudSync();
  refreshIcons();
  registerPWA();
});
