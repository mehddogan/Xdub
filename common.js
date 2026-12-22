// Xdub – ortak ayarlar ve iki dilli metinler (TR / EN)
// Geliştiren: Mehti Doğan · https://github.com/mehddogan/Xdub

var XDUB_DEFAULTS = {
  apiKey: '',
  claudeKey: '',            // varsa çeviri Claude ile yapılır
  targetLanguage: 'tr',
  voiceMode: 'auto',        // auto | male | female
  maleVoice: 'Umbriel',     // erkek ses (pencereden seçilir)
  duckVolume: 20,           // dublaj konuşurken video sesi (%)
  dubVolume: 100,           // dublaj sesi (%)
  dubVoice: false,         // varsayılan: yalnızca altyazı (açılırsa ses Gemini'den)
  subtitles: true,
  dualSubs: true,           // varsayılan: çift altyazı (Türkçe + İngilizce)
  subtitleColor: '#FFD400',
  subtitleSize: 28,
  uiLang: 'auto'            // auto | tr | en
};

var XDUB_SETTINGS_VERSION = 2;

var XDUB_VOICES = { male: 'Umbriel', female: 'Kore' };
// pencerede seçilebilen erkek sesleri (Gemini hazır sesleri)
var XDUB_MALE_VOICES = ['Umbriel', 'Algieba', 'Achird', 'Schedar'];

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

var XDUB_BCP47 = {
  tr: 'tr-TR', en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', it: 'it-IT', pt: 'pt-BR',
  ru: 'ru-RU', ar: 'ar-XA', fa: 'fa-IR', ja: 'ja-JP', ko: 'ko-KR', zh: 'cmn-CN', hi: 'hi-IN'
};

var XDUB_TEXT = {
  tr: {
    subtitle: 'Yapay zekâ ile Türkçe dublaj',
    ready: 'Hazır',
    start: 'Dublajı başlat',
    stop: 'Dublajı durdur',
    apiKey: 'Gemini API anahtarı (yalnızca dublaj sesi için)',
    claudeKey: 'Claude API anahtarı (çeviri için)',
    claudeSaved: 'Claude anahtarı kaydedildi, çeviri Claude ile yapılıyor',
    getKey: 'Ücretsiz anahtar nasıl alınır?',
    targetLanguage: 'Dublaj dili',
    voiceMode: 'Seslendirme',
    maleVoice: 'Erkek ses',
    listen: 'Dinle',
    listening: 'Hazırlanıyor…',
    previewText: 'Merhaba, ben Xdub. Bu videoyu sizin için Türkçeye çeviriyorum.',
    errPreview: 'Ses dinletilemedi',
    voiceAuto: 'Otomatik (kadına kadın, erkeğe erkek sesi)',
    voiceMale: 'Hep erkek sesi',
    voiceFemale: 'Hep kadın sesi (Kore)',
    saveKey: 'Kaydet',
    keyChecking: 'Anahtar doğrulanıyor…',
    keySaved: 'API anahtarı kaydedildi',
    changeKey: 'Değiştir',
    keyInvalid: 'Bu anahtar çalışmadı. Kontrol edip tekrar dene.',
    stStarting: 'Çeviri başlıyor…',
    stPreparing: 'Dublaj hazırlanıyor… %{0}',
    stPreparingHint: 'İlk bir dakika hazır olunca haber vereceğim. Video bu sırada duraklatıldı.',
    stReady: 'Hazır! Bu pencereyi kapatıp videoyu başlatabilirsin.',
    stRetrying: 'Çeviri alınamadı, yeniden deneniyor…',
    startSubs: 'Altyazıyı başlat',
    stopSubs: 'Altyazıyı durdur',
    ovSubsPreparing: 'Altyazı hazırlanıyor…',
    stSubsRunning: 'Altyazı açık · çeviri {0}/{1}',
    errClaudeKey: 'Claude anahtarı geçersiz. Anahtarı kontrol et.',
    errClaudeCredit: 'Claude kredisi bitmiş. console.anthropic.com üzerinden kredi durumuna bak.',
    ovPreparing: 'Dublaj hazırlanıyor… %{0}',
    ovBuffering: 'Bu kısmın dublajı hazırlanıyor, birkaç saniye… %{0}',
    ovReady: 'Dublaj hazır, videoyu oynatabilirsin',
    stBuffering: 'Sardığın yerin dublajı hazırlanıyor… %{0}',
    duckVolume: 'Dublaj konuşurken video sesi',
    dubVolume: 'Dublaj sesi',
    dubVoice: 'Dublaj sesi (kapatırsan yalnızca altyazı)',
    subtitles: 'Altyazı göster',
    dualSubs: 'Çift altyazı (altta İngilizce)',
    subtitleColor: 'Altyazı rengi',
    subtitleSize: 'Altyazı boyutu',
    uiLang: 'Arayüz dili',
    reset: 'Varsayılanlara dön',
    developer: 'Geliştiren',
    errNoKey: 'Önce Claude API anahtarını gir (çeviri için).',
    errNoGeminiKey: 'Dublaj sesi için Gemini API anahtarı gerekiyor.',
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
    apiKey: 'Gemini API key (only for the dub voice)',
    claudeKey: 'Claude API key (for translation)',
    claudeSaved: 'Claude key saved, translation uses Claude',
    getKey: 'How to get a free key?',
    targetLanguage: 'Dub language',
    voiceMode: 'Voices',
    maleVoice: 'Male voice',
    listen: 'Listen',
    listening: 'Preparing…',
    previewText: 'Merhaba, ben Xdub. Bu videoyu sizin için Türkçeye çeviriyorum.',
    errPreview: 'Could not play the voice',
    voiceAuto: 'Automatic (female voice for women, male for men)',
    voiceMale: 'Always male voice',
    voiceFemale: 'Always female voice (Kore)',
    saveKey: 'Save',
    keyChecking: 'Checking the key…',
    keySaved: 'API key saved',
    changeKey: 'Change',
    keyInvalid: 'This key did not work. Check it and try again.',
    stStarting: 'Starting translation…',
    stPreparing: 'Preparing the dub… {0}%',
    stPreparingHint: 'I will tell you when the first minute is ready. The video is paused meanwhile.',
    stReady: 'Ready! Close this window and play the video.',
    stRetrying: 'Could not translate, retrying…',
    startSubs: 'Start subtitles',
    stopSubs: 'Stop subtitles',
    ovSubsPreparing: 'Preparing subtitles…',
    stSubsRunning: 'Subtitles on · translated {0}/{1}',
    errClaudeKey: 'Invalid Claude key. Please check it.',
    errClaudeCredit: 'Your Claude credit has run out. Check it at console.anthropic.com.',
    ovPreparing: 'Preparing the dub… {0}%',
    ovBuffering: 'Preparing the dub for this part, a few seconds… {0}%',
    ovReady: 'Dub ready, you can play the video',
    stBuffering: 'Preparing the dub where you jumped to… {0}%',
    duckVolume: 'Video volume while dub speaks',
    dubVolume: 'Dub volume',
    dubVoice: 'Dub voice (turn off for subtitles only)',
    subtitles: 'Show subtitles',
    dualSubs: 'Dual subtitles (English below)',
    subtitleColor: 'Subtitle colour',
    subtitleSize: 'Subtitle size',
    uiLang: 'Interface language',
    reset: 'Reset to defaults',
    developer: 'Developed by',
    errNoKey: 'Enter your Claude API key first (for translation).',
    errNoGeminiKey: 'A Gemini API key is needed for the dub voice.',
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
