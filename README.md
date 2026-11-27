# Xdub – Canlı Türkçe Dublaj

**Geliştiren: Mehti Doğan** · [github.com/mehddogan](https://github.com/mehddogan)

Xdub, Chrome'da izlediğin yabancı dildeki videoları canlı olarak Türkçe seslendiren bir tarayıcı eklentisidir. YouTube başta olmak üzere ses çalan her sekmede çalışır.

Çeviriyi ve seslendirmeyi Google'ın **Gemini 3.5 Live Translate** modeli yapar. Model konuşmacının tonunu, hızını ve ses perdesini koruduğu için kadın konuşmacı kadın sesiyle, erkek konuşmacı erkek sesiyle seslendirilir. Hazır robot seslere (Emel, Ahmet vb.) dayanmaz.

## Özellikler

- Sekme sesini canlı olarak Türkçeye çevirip seslendirir (70'ten fazla dil)
- Dublaj konuşurken orijinal sesi otomatik kısar, susunca geri açar
- Videonun üstünde **sarı Türkçe altyazı** (tam ekranda da çalışır)
- Altyazı rengi, boyutu ve ses düzeyleri ayarlanabilir
- Hesap, sunucu ya da abonelik yok: ses doğrudan senin anahtarınla Google'a gider
- API anahtarı yalnızca senin tarayıcında saklanır

## Kurulum

1. Bu depoyu indir: **Code → Download ZIP**, sonra zip'i bir klasöre aç.
2. Chrome'da `chrome://extensions` adresini aç.
3. Sağ üstten **Geliştirici modu**nu aç.
4. **Paketlenmemiş öğe yükle** düğmesine bas ve açtığın `Xdub` klasörünü seç.
5. Araç çubuğundaki yapboz simgesinden Xdub'ı sabitle.

## Gemini API anahtarı (ücretsiz)

1. [aistudio.google.com/apikey](https://aistudio.google.com/apikey) adresine Google hesabınla gir.
2. **Create API key** ile anahtar oluştur. Kart bilgisi gerekmez.
3. Anahtarı Xdub penceresindeki alana yapıştır.

Ücretsiz anahtarın Google tarafından konan bir kullanım kotası vardır. Kota dolarsa o gün dublaj durur, para çekilmez.

## Kullanım

Yabancı dilde bir video aç, Xdub simgesine tıkla, **Dublajı başlat** de. Durdurmak için aynı düğmeye bas.

## Varsayılan ayarlar

| Ayar | Varsayılan |
|---|---|
| Dublaj dili | Türkçe |
| Konuşurken orijinal ses | %15 |
| Sessiz anlarda orijinal ses | %100 |
| Altyazı | Açık, sarı (`#FFD400`), 28 px |

Arayüz renkleri: `#24292d` · `#2b3137` · `#ffffff` · `#2fbb4f` · `#0d74e7`

## Nasıl çalışır

```
Sekme sesi ─▶ 16 kHz PCM ─▶ Gemini Live Translate (WebSocket)
                                   │
              Türkçe ses (24 kHz) ◀┤──▶ Türkçe metin ─▶ sarı altyazı
                     │
     orijinal ses kısılır, dublaj çalar
```

- `popup.*` – ayarlar ve başlat/durdur
- `background.js` – oturum yönetimi
- `offscreen.*`, `pcm-worklet.js` – ses yakalama, Gemini bağlantısı, çalma
- `content.*` – video üstündeki altyazı

## Bilinen sınırlar

- Gemini Live Translate önizleme aşamasındadır; Google koşulları ve kotayı değiştirebilir.
- Çeviri birkaç saniye geriden gelir.
- Gürültülü müzikli sahnelerde ya da aynı anda konuşan kişilerde ses karışabilir.

## Lisans

MIT © 2026 Mehti Doğan
