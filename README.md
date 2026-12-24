# Captions

Live, speaker-labelled captions on one laptop, from people talking into their phones.

Phones send sound to a small relay on Cloudflare Workers. The relay gets text from Deepgram and sends it to the laptop screen. Sound and captions are never saved by this site.

| File | What it does |
|---|---|
| `public/index.html` | Laptop screen: captions, text size, QR code |
| `public/talk.html` | Phone page: sends sound only |
| `public/link.js`, `public/worklet.js` | Connection and microphone code shared by both |
| `src/worker.js` | Relay between phones, Deepgram and the laptop |
| `src/gate.js` | Decides who is speaking. Lower `marginDb` if words show up under the wrong name |
| `setup.bat` | First-time setup on Windows, or changing the key or family code |

## Updating the site

Cloudflare is meant to be linked to this repository (Worker > Settings > Builds), so a push to `main` goes live by itself.

The Deepgram key (`DEEPGRAM_API_KEY`) and family code (`FAMILY_CODE`) are stored as secrets in Cloudflare. Never put them in this repository.
