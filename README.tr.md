# Xdub – YouTube için Yapay Zekâ Dublajı

**Geliştiren: [Mehti Doğan](https://github.com/mehddogan)** · Sürüm 3.0.0 · [English](README.md)

Xdub, YouTube'daki yabancı dildeki videoları **Türkçe** ya da 13 başka dilde seslendiren ücretsiz bir Chrome eklentisidir. Kadın konuşmacıya kadın, erkek konuşmacıya erkek sesi verir, çeviriyi de videonun üstünde sarı altyazı olarak gösterir.

Senin ücretsiz Google Gemini API anahtarınla çalışır. Hesap, sunucu ya da abonelik yok: Tarayıcın doğrudan Google'la konuşur.

## Özellikler

- Videonun tamamı Gemini ile bağlamı gözetilerek çevrilir, anlık kelime kelime tahmin yapılmaz
- Sakin, akademik anlatıcı tonunda sabit Gemini sesleri: Kore (kadın) ve pencereden dinleyip seçilen bir erkek sesi (Umbriel, Algieba, Achird, Schedar). Hangisinin konuşacağını konuşanın ses perdesi belirler, istersen tek sese sabitlenebilir
- Videoyu oynatmadan önce ilk dakikayı hazırlar, ilerlemeyi pencerede gösterir
- Bütün uygun Gemini modellerini (yedek olarak Gemma'yı da) sırayla dener, meşgul bir model dublajı durdurmaz
- Dublaj konuşurken videonun sesi kısılır, aralarda geri açılır
- Tam ekranda da çalışan sarı altyazı
- Çift altyazı: üstte sarı Türkçe çeviri, altta beyaz orijinal cümle; dil öğrenmek için ideal
- Yalnızca altyazı modu: "Dublaj sesi" işaretini kaldırınca çeviriyi sessiz, sadece altyazı olarak okursun
- İleri ya da geri sarınca, yeni kısım henüz seslendirilmediyse video "hazırlanıyor" uyarısıyla kısa süre durur ve kendiliğinden devam eder
- Dublaj dilleri: Türkçe, İngilizce, Almanca, Fransızca, İspanyolca, İtalyanca, Portekizce, Rusça, Arapça, Farsça, Japonca, Korece, Çince, Hintçe
- Türkçe ve İngilizce arayüz
- Sonraki videoya geçince dublaj kendiliğinden sürer

## Kurulum

1. İndir: **Code → Download ZIP**, sonra zip'e sağ tıklayıp **Tümünü ayıkla** de.
2. Çıkan klasörü kalıcı bir yere taşı (Chrome eklentiyi bu klasörden çalıştırır).
3. `chrome://extensions` adresini aç, **Geliştirici modu**nu aç.
4. **Paketlenmemiş öğe yükle**'ye bas ve içinde `manifest.json` olan klasörü seç.
5. Yapboz simgesinden Xdub'ı sabitle.

Adım adım anlatım [`KURULUM.txt`](KURULUM.txt) dosyasında da var.

## Ücretsiz Gemini API anahtarı

1. [aistudio.google.com/apikey](https://aistudio.google.com/apikey) adresini aç, Google hesabınla gir.
2. **Create API key**'e bas ve anahtarı kopyala (`AIza` ile başlar).
3. Xdub penceresine yapıştır ve **Kaydet**'e bas. Doğrulanınca "API anahtarı kaydedildi" yazar.

Kredi kartı gerekmez. Ücretsiz anahtarın Google tarafından konan sınırları vardır; sınır dolunca dublaj durur, para çekilmez.

## Kullanım

1. YouTube'da yabancı dilde bir video aç.
2. Xdub simgesine tıkla, **Dublajı başlat** de. Video duraklar, ilerleme çubuğu görünür.
3. Pencere **Hazır** deyince kapat ve videoyu oynat. Gerisi sen izlerken hazırlanır.

Başka bilgisayarda da aynı şekilde kur. Chrome senkronizasyonu açıksa ayarların ve anahtarın oraya da geçer.

## Nasıl çalışır

```
YouTube altyazısı ─▶ cümleler ─▶ Gemini metin modeli (bağlamlı çeviri)
                                          │
                     Gemini Live sesleri ◀┘  (sabit kadın + erkek ses)
                              │
  konuşanın perdesi sesi seçer ─▶ videoyla eş zamanlı çalınır, video sesi kısılır
```

## Sınırlar

- Altyazısı olan YouTube videolarında çalışır (YouTube'un otomatik altyazısı yeterlidir).
- Her videonun ilk dakikası oynatmadan önce hazırlanır, bu biraz zaman alır.
- Kadın/erkek ayrımı ses perdesine göre yapıldığı için müzikli sahnelerde ya da çok kalın/ince seslerde yanılabilir. Ayarlardan tek bir sese sabitleyebilirsin.
- Gemini modelleri Google'ın ücretsiz kullanım sınırlarına bağlıdır ve değişebilir.

## Lisans

MIT © 2026 Mehti Doğan
