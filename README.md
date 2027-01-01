# 📮 Postcard to Sea

**They can't play your video out there. Send the story instead.**

**Try it live: [postcard-to-sea.ai.studio](https://postcard-to-sea.ai.studio/)**

Postcard to Sea turns any video into a "postcard" of a few hundred bytes that gets through on the worst connection. You drop in a video or a YouTube link, Gemini watches and listens to it, and you get a short, warm retelling to paste into any chat: what happens, what is said, and why it is worth sharing.

Built for *Build the future with the Gemini API* (New Year Virtual Hackathon, 31 December 2026 to 10 January 2027). Focus area: communities and daily life.

## Why

I work at sea for weeks at a time. The ship has internet, but a single reel will not play, so when friends and family send me videos I cannot watch them, and I end up explaining why I never reacted. Around 1.9 million seafarers (ICS and BIMCO, Seafarer Workforce Report 2021) share that problem, along with offshore crews, people in remote places and anyone on a slow or expensive connection.

A 40 MB video takes well over an hour on a 64 kbit/s link. The same moment, retold in 600 bytes of text, arrives in under a second.

## What it does

1. **The sender** chooses a video (up to 200 MB) or pastes a public YouTube link, picks the language the reader knows best, and can add a note about why they are sending it.
2. **Gemini** watches the whole video with sound and writes the postcard as structured data: a title, the story in timestamped beats, what you would hear, any text on screen, the point of it, three quick replies, and the three moments whose frames show the most.
3. **The sender** copies the postcard as plain text into any chat, or copies a link to a reader page that weighs a few kilobytes.
4. **The reader** can answer with one tap, and can ask follow-up questions about the video ("what song was playing?"). Gemini answers from what it saw and heard.

The app also shows how much was saved, for example "38.2 MB of video became 610 bytes of text".

## How it uses the Gemini API

All Gemini calls are made at runtime from the server, in [`lib/gemini.js`](lib/gemini.js), with the official Google GenAI SDK (`@google/genai`):

- **Video understanding.** Uploaded videos go to the Files API through a resumable upload that the server proxies in 8 MiB chunks, so the API key never reaches the browser. YouTube links are passed to the model directly.
- **Interactions API with structured output.** The postcard is requested with a JSON schema (`response_format`), so every field has a fixed meaning and length. Work runs as a background interaction that the browser polls, which keeps long videos from timing out.
- **Timestamps as a tool for the browser.** Gemini chooses the three most telling moments; the sender's browser then cuts those frames from the local file and joins them into one small picture. No image is generated.
- **Stateful follow-up questions.** The reader's questions continue the same interaction (`previous_interaction_id`), so answers come from the video itself.
- **Model fallback.** Models are tried in order (`gemini-helium`, `gemini-3.8-flash`, `gemini-3.5-flash-lite`). If one runs out of free-tier quota, the next takes over.

## Design choices

- **No database.** The postcard is compressed and carried inside the link itself, after the `#`, which browsers never send to a server. Nothing about your postcards is stored by this app.
- **Light by design.** No framework, no fonts, no images. The reader page and its postcard are a few kilobytes in total, and the page tells the reader how much it weighed.
- **Privacy.** An uploaded video is kept by Google for at most 48 hours (so the reader can ask questions) and the sender can delete it at once with one button. Names and notes are sent to the Gemini API to write the postcard. On the free tier Google may use prompts to improve its products, so the page asks people to leave out anything private.
- **Fair use of a shared quota.** A small in-memory rate limiter gives each visitor a share of the day's free quota.
- **Honest output.** The model is told never to invent details, never to guess who a real person is from their looks, and to give no medical, legal or financial advice.

## Run it yourself

You need Node.js 20 or newer and a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).

```bash
npm install
cp .env.example .env      # then paste your key into .env
npm run dev               # http://localhost:3000
npm test
```

In production, set `GEMINI_API_KEY` as a server-side secret and run `npm start`. The server listens on `PORT` (default 3000).

### Publish on Google AI Studio

The app is an ordinary Node.js server, so it can be imported into [Google AI Studio](https://aistudio.google.com/apps) Build mode and published from there:

1. In Build mode, open the **+** menu in the prompt box and choose **Import from GitHub**, then paste this repository's address.
2. Open **Settings > Secrets**, add a secret named `POSTCARD_GEMINI_KEY` and give it your Gemini API key. AI Studio keeps `GEMINI_API_KEY` for its own managed key and hands the server a stand-in that the API rejects, so the app reads the key under this name first.
3. Click **Publish** to get a public `.ai.studio` address.

`AGENTS.md` tells coding agents how the project is put together, and `metadata.json` gives the app its name there.

| Setting | Default | Meaning |
| --- | --- | --- |
| `GEMINI_API_KEY` | none | Your key. Server side only. |
| `POSTCARD_GEMINI_KEY` | none | Read before `GEMINI_API_KEY`. For hosts that reserve that name, such as Google AI Studio. |
| `GEMINI_MODELS` | `gemini-helium,gemini-3.8-flash,gemini-3.5-flash-lite` | Models to try, in order. |
| `MAX_VIDEO_MB` | `200` | Largest upload accepted. |
| `DAILY_POSTCARDS` | `200` | Total postcards per day across all visitors. |
| `DAILY_QUESTIONS` | `400` | Total follow-up questions per day. |
| `FRAME_ANCESTORS` | unset | Sites allowed to show the app in a frame, as a CSP source list. Unset, any site may. |

## Project layout

```
server.js            web server and JSON endpoints (no framework)
lib/gemini.js        every call to the Gemini API
lib/env.js           loads a local .env file when there is one
lib/limiter.js       in-memory rate limiter
public/index.html    the sender's page
public/app.js        upload, progress, result, frame grabbing
public/p.html, p.js  the reader's page
public/postcard.js   shared: plain text, link packing, rendering
test/                tests for the shared logic
```

## Disclosures

- **Built new** during the hackathon window. No earlier project or code was reused.
- **Third-party code:** one dependency, the official [`@google/genai`](https://www.npmjs.com/package/@google/genai) SDK (Apache 2.0). Everything else is the Node.js and browser standard library.
- **Third-party APIs:** the Gemini API only.
- **No starter template** was used.
- **AI assistance:** the code was written with the help of an AI coding assistant (Claude Code). The idea, the decisions and the testing are the author's.
- The demo video used for testing was generated by the author.

## Limits

- Follow-up questions about an uploaded video stop working once the video is deleted or after 48 hours.
- The small picture of three frames needs a video format the sender's browser can decode. Where it cannot, the text postcard still works.
- A postcard is a retelling by an AI model. It can miss or misread details, and it is no substitute for the video where accuracy matters.

## License

MIT. See [LICENSE](LICENSE).
