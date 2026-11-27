// Xdub – ortak ayarlar ve iki dilli metinler (TR / EN)
// Geliştiren: Mehti Doğan · https://github.com/mehddogan/Xdub

var XDUB_DEFAULTS = {
  apiKey: '',
  targetLanguage: 'tr',
  voiceMode: 'auto',        // auto | male | female
  maleVoice: 'Charon',
  femaleVoice: 'Kore',
  duckVolume: 20,           // dublaj konuşurken video sesi (%)
  dubVolume: 100,           // dublaj sesi (%)
  subtitles: true,
  subtitleColor: '#FFD400',
  subtitleSize: 28,
  uiLang: 'auto'            // auto | tr | en
};

var XDUB_VOICES = {
  male: ['Charon', 'Orus', 'Fenrir', 'Puck', 'Iapetus', 'Algieba', 'Achird', 'Schedar'],
  female: ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Sulafat', 'Despina', 'Callirrhoe', 'Vindemiatrix']
};

var XDUB_LANGS = {
  tr: { tr: 'Türkçe', en: 'Turkish' },
  en: { tr: 'İngilizce', en: 'English' },
  de: { tr: 'Almanca', en: 'German' },
  fr: { tr: 'Fransızca', en: 'French' },
  es: { tr: 'İspanyolca', en: 'Spanish' },
  it: { tr: 'İtalyanca', en: 'Italian' },
  pt: { tr: 'Portekizce', en: 'Portuguese' },
  ru: { tr: 'Rusça', en: 'Russian' },
  ar: { tr: 'Arapça', en: 'Arabic' },
  fa: { tr: 'Farsça', en: 'Persian' },
  ja: { tr: 'Japonca', en: 'Japanese' },
  ko: { tr: 'Korece', en: 'Korean' },
  zh: { tr: 'Çince', en: 'Chinese' },
  hi: { tr: 'Hintçe', en: 'Hindi' }
};

var XDUB_TEXT = {
  tr: {
    subtitle: 'Yapay zekâ ile Türkçe dublaj',
    ready: 'Hazır',
    start: 'Dublajı başlat',
    stop: 'Dublajı durdur',
    apiKey: 'Gemini API anahtarı',
    getKey: 'Ücretsiz anahtar nasıl alınır?',
    targetLanguage: 'Dublaj dili',
    voiceMode: 'Seslendirme',
    voiceAuto: 'Otomatik (kadın / erkek)',
    voiceMale: 'Hep erkek sesi',
    voiceFemale: 'Hep kadın sesi',
    maleVoice: 'Erkek sesi',
    femaleVoice: 'Kadın sesi',
    duckVolume: 'Dublaj konuşurken video sesi',
    dubVolume: 'Dublaj sesi',
    subtitles: 'Altyazı göster',
    subtitleColor: 'Altyazı rengi',
    subtitleSize: 'Altyazı boyutu',
    uiLang: 'Arayüz dili',
    reset: 'Varsayılanlara dön',
    developer: 'Geliştiren',
    errNoKey: 'Önce Gemini API anahtarını gir.',
    errNotYoutube: 'Bir YouTube video sayfasında başlat.',
    errNoTab: 'Sayfaya ulaşılamadı. YouTube sekmesini yenileyip tekrar dene.',
    stLoadingCaptions: 'Videonun altyazısı alınıyor…',
    errNoCaptions: 'Bu videoda altyazı yok, bu yüzden dublaj yapılamıyor.',
    errCaptionFetch: 'Altyazı indirilemedi. Videoyu bir kez oynatıp tekrar dene.',
    errSameLang: 'Video zaten seçilen dublaj dilinde.',
    stTranslating: 'Çevriliyor…',
    stRunning: 'Dublaj açık · çeviri {0}/{1} · hazır ses {2}',
    stStopped: 'Durdu',
    errKey: 'API anahtarı geçersiz. Anahtarı kontrol et.',
    errQuota: 'Gemini ücretsiz kotası doldu. Bir süre sonra tekrar dene.',
    errNoModel: 'Anahtarınla kullanılabilen uygun bir Gemini modeli bulunamadı.',
    errGeneric: 'Hata: {0}'
  },
  en: {
    subtitle: 'AI dubbing for YouTube',
    ready: 'Ready',
    start: 'Start dubbing',
    stop: 'Stop dubbing',
    apiKey: 'Gemini API key',
    getKey: 'How to get a free key?',
    targetLanguage: 'Dub language',
    voiceMode: 'Voices',
    voiceAuto: 'Automatic (female / male)',
    voiceMale: 'Always male voice',
    voiceFemale: 'Always female voice',
    maleVoice: 'Male voice',
    femaleVoice: 'Female voice',
    duckVolume: 'Video volume while dub speaks',
    dubVolume: 'Dub volume',
    subtitles: 'Show subtitles',
    subtitleColor: 'Subtitle colour',
    subtitleSize: 'Subtitle size',
    uiLang: 'Interface language',
    reset: 'Reset to defaults',
    developer: 'Developed by',
    errNoKey: 'Enter your Gemini API key first.',
    errNotYoutube: 'Start it on a YouTube video page.',
    errNoTab: 'Could not reach the page. Reload the YouTube tab and try again.',
    stLoadingCaptions: 'Fetching the video captions…',
    errNoCaptions: 'This video has no captions, so it cannot be dubbed.',
    errCaptionFetch: 'Could not download the captions. Play the video once and try again.',
    errSameLang: 'The video is already in the selected dub language.',
    stTranslating: 'Translating…',
    stRunning: 'Dubbing on · translated {0}/{1} · voiced {2}',
    stStopped: 'Stopped',
    errKey: 'Invalid API key. Please check it.',
    errQuota: 'Gemini free quota reached. Try again later.',
    errNoModel: 'No suitable Gemini model is available for your key.',
    errGeneric: 'Error: {0}'
  }
};

function xdubUiLang(settings) {
  const pref = settings && settings.uiLang;
  if (pref === 'tr' || pref === 'en') return pref;
  const nav = (typeof navigator !== 'undefined' && navigator.language) || 'en';
  return nav.toLowerCase().startsWith('tr') ? 'tr' : 'en';
}

function xdubT(key, lang, ...args) {
  const table = XDUB_TEXT[lang] || XDUB_TEXT.en;
  let s = table[key] || XDUB_TEXT.en[key] || key;
  args.forEach((a, i) => { s = s.replace(`{${i}}`, a); });
  return s;
}
