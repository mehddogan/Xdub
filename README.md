# Xdub – AI Dubbing for YouTube

**Developed by [Mehti Doğan](https://github.com/mehddogan)** · Version 3.0.0 · [Türkçe](README.tr.md)

Xdub is a free Chrome extension that dubs foreign-language YouTube videos into **Turkish** or 13 other languages. Women are voiced by a female voice and men by a male voice, and the translation appears as yellow subtitles over the video.

It runs on your own free Google Gemini API key. There is no account, no server and no subscription: your browser talks directly to Google.

## Features

- Context-aware translation of the whole video with Gemini, not word-by-word live guessing
- Steady Gemini voices: Kore (female) and a male voice you can preview and pick in the popup (Umbriel, Algieba, Achird, Schedar), chosen by the speaker's pitch; you can also force one voice
- Prepares the first minute before you press play, with a progress bar in the popup
- Tries every available Gemini model (and Gemma as a fallback) so a busy model never blocks the dub
- The video's own audio is lowered while the dub speaks and comes back in pauses
- Yellow subtitles that also work in full screen
- Dual subtitles: the translation in yellow with the original line below in white, handy for language learning
- Subtitles-only mode: untick "Dub voice" to read the translation without the voice
- Seeking forward or back is handled: if the new part is not voiced yet, the video pauses briefly with a "preparing" notice and resumes on its own
- Dub languages: Turkish, English, German, French, Spanish, Italian, Portuguese, Russian, Arabic, Persian, Japanese, Korean, Chinese, Hindi
- Interface in English and Turkish
- Continues automatically when you move to the next video

## Install

1. Download: **Code → Download ZIP**, then right-click the zip and choose **Extract All**.
2. Move the extracted folder to a permanent place (Chrome runs the extension from it).
3. Open `chrome://extensions`, turn on **Developer mode**.
4. Click **Load unpacked** and select the folder that contains `manifest.json`.
5. Pin Xdub from the puzzle icon.

Step-by-step instructions are also in [`INSTALL.txt`](INSTALL.txt).

## Get a free Gemini API key

1. Open [aistudio.google.com/apikey](https://aistudio.google.com/apikey) and sign in.
2. Click **Create API key** and copy it (it starts with `AIza`).
3. Paste it into the Xdub popup and click **Save**. Once verified it shows "API key saved".

No credit card is needed. Free keys have limits set by Google; when one is reached, dubbing stops and you are not charged.

## Use

1. Open a foreign-language video on YouTube.
2. Click the Xdub icon and press **Start dubbing**. The video pauses and a progress bar appears.
3. When the popup says **Ready**, close it and play the video. The rest is prepared while you watch.

To use it on another computer, install it the same way. With Chrome Sync on, your settings and key follow you.

## How it works

```
YouTube captions ─▶ sentences ─▶ Gemini text model (translation with context)
                                          │
                     Gemini Live voices ◀─┘  (fixed female + male voice)
                              │
  speaker pitch picks the voice ─▶ played in sync with the video, video volume lowered
```

| File | Role |
|---|---|
| `inject.js` | Runs in the YouTube page; captures the player's caption request and turns captions on |
| `content.js` | Splits captions into sentences, schedules translation and voices, plays them in sync, shows subtitles |
| `background.js` | Talks to Gemini: picks available models, translates, keeps one voice session per voice |
| `popup.*`, `guide.*` | Settings and the API-key guide |
| `common.js` | Defaults and English/Turkish texts |

## Limits

- Works on YouTube videos that have captions (YouTube's automatic captions are enough).
- The first minute of each video is prepared before playback, which takes a short while.
- Gender detection is based on voice pitch, so music-heavy scenes or very deep/high voices can be misjudged. You can also force one voice in the settings.
- Gemini models are subject to Google's free-tier limits and may change.

## License

MIT © 2026 Mehti Doğan
