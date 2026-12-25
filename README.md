# Captions

Live, speaker-labelled captions from people talking into their phones or laptop. Any device can show captions, or only send sound.

Phones send sound to a small relay on Cloudflare Workers. The relay gets text from Deepgram and sends it to every device that is showing captions. Sound and captions are never saved by this site.

| File | What it does |
|---|---|
| `public/index.html` | Laptop screen: captions, text size, QR code |
| `public/talk.html` | Phone page: sends sound, and can show captions too |
| `public/captions.js`, `public/captions.css` | How captions look, stay and fade, shared by both |
| `public/link.js`, `public/worklet.js` | Connection and microphone code shared by both |
| `src/worker.js` | Relay between phones, Deepgram and the laptop |
| `src/gate.js` | Decides who is speaking. Lower `marginDb` if words show up under the wrong name |
| `setup.bat` | First-time setup on Windows, or changing the key or family code |

## Updating the site

Cloudflare is linked to this repository (Worker > Settings > Builds), so a push to `main` goes live by itself.

The Deepgram key (`DEEPGRAM_API_KEY`) and family code (`FAMILY_CODE`) are stored as secrets in Cloudflare. Never put them in this repository.
