// Everything that talks to the Gemini API lives in this file.
// The API key is read from the server environment and never reaches the browser.

import { GoogleGenAI } from '@google/genai';

const API_ROOT = 'https://generativelanguage.googleapis.com';

// Tried in order. If the first model is out of free-tier quota, the next one takes over,
// so the app keeps working while many people test it on the same day.
export const MODELS = (process.env.GEMINI_MODELS || 'gemini-helium,gemini-3.8-flash,gemini-3.5-flash-lite')
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);

// Where the key may live. Google AI Studio keeps GEMINI_API_KEY for its own managed key and
// hands the server a stand-in (such as "MY_GEMINI_API_KEY") that Google rejects, so a key under
// our own name is read first. A stand-in counts as "no key"; otherwise every call would fail
// with an unclear error.
const KEY_NAMES = ['POSTCARD_GEMINI_KEY', 'GEMINI_API_KEY'];

function isStandIn(key) {
  return key.length < 20 || /\s/.test(key) || /^(MY|YOUR)_|PLACEHOLDER|CHANGE_?ME|^x+$/i.test(key);
}

// The name of the setting that holds a usable key, or '' when there is none.
export function keySource() {
  return KEY_NAMES.find((name) => !isStandIn((process.env[name] || '').trim())) || '';
}

function apiKey() {
  const name = keySource();
  return name ? process.env[name].trim() : '';
}

let client;
function ai() {
  if (!apiKey()) {
    const err = new Error('No usable Gemini API key is set on the server.');
    err.status = 503;
    throw err;
  }
  client ??= new GoogleGenAI({ apiKey: apiKey() });
  return client;
}

export function hasKey() {
  return Boolean(apiKey());
}

// ---------- Files API: resumable upload, proxied chunk by chunk ----------

// Opens an upload session with Google and returns its private session URL.
export async function startUpload({ size, mimeType, displayName }) {
  ai(); // fails early with a clear message when the key is missing
  const res = await fetch(`${API_ROOT}/upload/v1beta/files`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey(),
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(size),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: displayName } }),
  });
  const uploadUrl = res.headers.get('x-goog-upload-url');
  if (!res.ok || !uploadUrl) {
    throw await apiError(res, 'Could not start the upload');
  }
  return uploadUrl;
}

// Sends one chunk. On the final chunk Google answers with the file's metadata.
export async function sendChunk(uploadUrl, bytes, offset, isFinal) {
  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Offset': String(offset),
      'X-Goog-Upload-Command': isFinal ? 'upload, finalize' : 'upload',
    },
    body: bytes,
  });
  if (!res.ok) throw await apiError(res, 'Upload failed');
  if (!isFinal) return null;
  const { file } = await res.json();
  return { name: file.name, uri: file.uri, mimeType: file.mimeType || file.mime_type, state: file.state };
}

export async function fileState(name) {
  const file = await ai().files.get({ name });
  return { name: file.name, uri: file.uri, mimeType: file.mimeType, state: file.state };
}

export async function deleteFile(name) {
  try {
    await ai().files.delete({ name });
  } catch {
    // Uploaded files expire on their own after 48 hours, so a failed delete is not fatal.
  }
}

// ---------- The postcard ----------

const POSTCARD_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'A short, human title for the video. At most 60 characters.' },
    gist: { type: 'string', description: 'One sentence that says what this video is. At most 110 characters.' },
    story: {
      type: 'array',
      description: 'The video retold in 3 to 5 short beats, in order.',
      items: {
        type: 'object',
        properties: {
          at: { type: 'string', description: 'When the beat starts, as MM:SS.' },
          text: { type: 'string', description: 'What is seen, in one short sentence of at most 90 characters. Spoken lines belong in "heard", not here.' },
        },
        required: ['at', 'text'],
      },
    },
    heard: {
      type: 'string',
      description: 'What you can hear, in at most 200 characters: only the key spoken lines (quoted, translated if needed), then music or sounds. Empty string if silent.',
    },
    on_screen_text: { type: 'string', description: 'Important text shown in the video, such as captions, in at most 120 characters. Empty string if none.' },
    the_point: {
      type: 'string',
      description: 'What makes this video funny, moving, beautiful or useful, said straight to the reader in at most 160 characters. Do not mention the sender or guess at their motives.',
    },
    mood: { type: 'string', description: 'Exactly three emoji that capture the feeling.' },
    duration_seconds: { type: 'integer', description: 'Length of the video in whole seconds.' },
    key_moments: {
      type: 'array',
      description: 'The three moments (MM:SS) whose single frames would best show the video to someone who cannot play it.',
      items: { type: 'string' },
    },
    replies: {
      type: 'array',
      description: 'Three short, natural replies the reader could send back, in the reader\'s language.',
      items: { type: 'string' },
    },
    caution: {
      type: 'string',
      description: 'A brief heads-up if the video contains distressing or sensitive content, otherwise an empty string.',
    },
  },
  required: ['title', 'gist', 'story', 'heard', 'on_screen_text', 'the_point', 'mood', 'duration_seconds', 'key_moments', 'replies', 'caution'],
};

const SYSTEM_INSTRUCTION = `You write "postcards" for people who cannot play video: seafarers, offshore crews, people in remote places and anyone on a slow or expensive connection. Someone on land wanted to share a video with them, and your text is the only version of it they will get.

Watch and listen to the whole video. Then retell it so the reader gets what the sender wanted them to get: what happens, what is said or heard, and above all the point, meaning why it is funny, moving, beautiful or worth sharing. Explain the joke if there is one.

Rules:
- Write like a warm friend telling it over a bad phone line: plain, vivid, short. Not a report.
- Be faithful. Never invent details. If something is unclear or cannot be heard, say so briefly.
- Do not guess who a real person is from how they look. Describe them instead, unless a name is spoken or shown in the video.
- Every byte costs the reader. Keep each field within the length its description gives, and do not repeat the same detail in two fields. The whole postcard should come to about 600 characters.
- Write every text field in the reader's language. Timestamps stay as MM:SS.
- Give no medical, legal or financial advice, even if the video does.`;

function videoPart(source) {
  if (source.youtubeUrl) return { type: 'video', uri: source.youtubeUrl };
  return { type: 'video', uri: source.fileUri, mime_type: source.mimeType };
}

function brief({ language, forName, fromName, note }) {
  const lines = [`Write the postcard in this language: ${language}.`];
  if (fromName) lines.push(`The sender is called ${fromName}.`);
  if (forName) lines.push(`The reader is called ${forName}.`);
  if (note) lines.push(`The sender added this note about why they are sharing it: "${note}". Let it guide what you focus on.`);
  return lines.join('\n');
}

// Starts the work in the background and returns at once; the browser polls for the result.
// If a model is overloaded or out of quota right now, the next one in the list is tried.
export async function startPostcard(source, details, attempt = 0) {
  let lastError;
  for (let i = Math.min(attempt, MODELS.length - 1); i < MODELS.length; i++) {
    try {
      const interaction = await ai().interactions.create({
        model: MODELS[i],
        system_instruction: SYSTEM_INSTRUCTION,
        // The text prompt goes after the video, as the video guide recommends.
        input: [videoPart(source), { type: 'text', text: brief(details) }],
        response_format: { type: 'text', mime_type: 'application/json', schema: POSTCARD_SCHEMA },
        // Retelling a clip needs careful watching, not long deliberation: low thinking keeps the wait short.
        generation_config: { thinking_level: 'low' },
        background: true,
      });
      return { id: interaction.id, model: MODELS[i], attempt: i };
    } catch (err) {
      lastError = err;
      if (!isTemporary(err)) break;
    }
  }
  const err = new Error(lastError?.message || 'Gemini did not accept the request.');
  err.upstreamStatus = Number(lastError?.status) || undefined;
  err.status = isTemporary(lastError) ? 429 : 502;
  throw err;
}

// Overload, rate limits and quota are worth retrying on another model; a bad request is not.
function isTemporary(err) {
  const status = Number(err?.status);
  return status === 429 || status === 500 || status === 503 || /RESOURCE_EXHAUSTED|UNAVAILABLE|high demand|overloaded/i.test(String(err?.message));
}

export async function readPostcard(id) {
  const interaction = await ai().interactions.get(id);
  if (interaction.status === 'in_progress') return { status: 'working' };
  if (interaction.status !== 'completed') {
    const reason = JSON.stringify(interaction.errors || interaction.status || '');
    const outOfQuota = /RESOURCE_EXHAUSTED|quota|rate_limit|too_many_requests/i.test(reason);
    console.error('[postcard failed]', interaction.model || '', reason.slice(0, 300));
    return { status: 'failed', outOfQuota, detail: safeDetail({ message: reason }) };
  }
  try {
    return { status: 'done', postcard: tidy(JSON.parse(interaction.output_text)), usage: interaction.usage || null };
  } catch {
    return { status: 'failed', outOfQuota: false };
  }
}

// A reader's follow-up question, answered from the same video the postcard was written from.
export async function answerQuestion({ interactionId, question, language }) {
  let lastError;
  for (const model of MODELS) {
    try {
      const interaction = await ai().interactions.create({
        model,
        previous_interaction_id: interactionId,
        system_instruction:
          SYSTEM_INSTRUCTION +
          '\n\nThe reader now asks a follow-up question about the same video. Answer in plain text, in at most 60 words, only from what is in the video. If the video does not show or say it, say that you cannot tell.',
        input: `Answer in ${language}. The question: ${question}`,
        generation_config: { thinking_level: 'low' },
      });
      return String(interaction.output_text || '').trim();
    } catch (err) {
      lastError = err;
      if (!isTemporary(err)) break;
    }
  }
  if (isTemporary(lastError)) lastError.status = 429;
  throw lastError;
}

// Models are asked to be brief, but the limits are enforced here as well.
function tidy(p) {
  const s = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const stamp = (v) => {
    const m = /^(\d{1,3}):(\d{2})$/.exec(String(v ?? '').trim());
    return m ? `${Number(m[1])}:${m[2]}` : ''; // "00:08" becomes "0:08"
  };
  return {
    title: s(p.title, 80),
    gist: s(p.gist, 160),
    story: (Array.isArray(p.story) ? p.story : []).slice(0, 5).map((b) => ({ at: stamp(b?.at), text: s(b?.text, 140) })).filter((b) => b.text),
    heard: s(p.heard, 260),
    on_screen_text: s(p.on_screen_text, 200),
    the_point: s(p.the_point, 220),
    mood: s(p.mood, 16),
    duration_seconds: Math.max(0, Math.round(Number(p.duration_seconds) || 0)),
    key_moments: (Array.isArray(p.key_moments) ? p.key_moments : []).map(stamp).filter(Boolean).slice(0, 3),
    replies: (Array.isArray(p.replies) ? p.replies : []).slice(0, 3).map((r) => s(r, 90)).filter(Boolean),
    caution: s(p.caution, 160),
  };
}

async function apiError(res, what) {
  let detail = '';
  try {
    detail = (await res.json())?.error?.message || '';
  } catch {
    /* no JSON body */
  }
  const err = new Error(detail ? `${what}: ${detail}` : `${what} (HTTP ${res.status}).`);
  err.upstreamStatus = res.status;
  err.status = res.status === 429 ? 429 : 502;
  return err;
}

// A short reason that is safe to show to a visitor: what Google answered, with the API key,
// upload session addresses and anything else secret-looking removed.
export function safeDetail(err) {
  let text = String(err?.message || '');
  try {
    const parsed = JSON.parse(text); // the SDK sometimes puts the whole JSON answer in the message
    text = parsed?.error?.message || parsed?.message || text;
  } catch {
    /* plain text */
  }
  for (const name of KEY_NAMES) {
    const key = (process.env[name] || '').trim();
    if (key) text = text.split(key).join('[key]');
  }
  text = text
    .replace(/https?:\/\/\S+/g, '[address]')
    .replace(/AIza[\w-]{10,}/g, '[key]')
    .replace(/\b[\w-]{40,}\b/g, '[hidden]')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  const status = err?.upstreamStatus || (Number(err?.status) >= 400 ? err.status : '');
  return `${status ? `Google answered ${status}: ` : ''}${text.slice(0, 220)}`;
}
