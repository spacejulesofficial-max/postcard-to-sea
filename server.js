// Postcard to Sea: a small web server with no framework.
// It serves the pages in /public and a handful of JSON endpoints that call the Gemini API.

import './lib/env.js'; // first: reads a local .env file, if there is one
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import * as gemini from './lib/gemini.js';
import { createLimiter } from './lib/limiter.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
// Who may show the app inside a frame. Unset, any page may: Google AI Studio previews and
// serves apps in a frame, and the app has no accounts or private data to protect from framing.
const FRAME_ANCESTORS = (process.env.FRAME_ANCESTORS || '').trim();

const MAX_VIDEO_BYTES = Number(process.env.MAX_VIDEO_MB || 200) * 1024 * 1024;
const CHUNK_LIMIT = 9 * 1024 * 1024; // the browser sends 8 MiB chunks
const FILE_URI = /^https:\/\/generativelanguage\.googleapis\.com\/v1\w*\/files\/[\w-]+$/; // the API answers with /v1/ or /v1beta/
const YOUTUBE = /^https:\/\/(www\.|m\.)?(youtube\.com\/(watch\?v=|shorts\/)|youtu\.be\/)[\w-]{6,}[\w\-?&=.%]*$/;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

// The free tier is shared by everyone who opens the app, so each visitor gets a fair share.
const postcardLimit = createLimiter({ perHour: 8, perDayTotal: Number(process.env.DAILY_POSTCARDS || 200) });
const askLimit = createLimiter({ perHour: 30, perDayTotal: Number(process.env.DAILY_QUESTIONS || 400) });

// Upload sessions in progress. The app runs as a single instance, so memory is enough.
const uploads = new Map();
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, u] of uploads) if (u.startedAt < cutoff) uploads.delete(id);
}, 60 * 1000).unref();

const routes = {
  'GET /api/health': async () => ({ ok: true, ready: gemini.hasKey(), keyFrom: gemini.keySource(), models: gemini.MODELS, maxVideoMb: MAX_VIDEO_BYTES / 1024 / 1024 }),

  'POST /api/upload': async (req) => {
    const { size, mimeType, name } = await readJson(req);
    const bytes = Number(size);
    if (!Number.isInteger(bytes) || bytes <= 0) throw fail(400, 'That file looks empty.');
    if (bytes > MAX_VIDEO_BYTES) throw fail(413, `The video is too large. The limit is ${MAX_VIDEO_BYTES / 1024 / 1024} MB.`);
    const type = normaliseMime(mimeType);
    if (!type) throw fail(415, 'Please choose a video file (MP4, MOV, WebM and similar).');
    postcardLimit.check(clientId(req));
    const uploadUrl = await gemini.startUpload({ size: bytes, mimeType: type, displayName: clean(name, 80) || 'video' });
    const id = randomUUID();
    uploads.set(id, { uploadUrl, size: bytes, offset: 0, startedAt: Date.now() });
    return { uploadId: id, chunkBytes: 8 * 1024 * 1024 };
  },

  'PUT /api/upload': async (req, url) => {
    const session = uploads.get(url.searchParams.get('id'));
    if (!session) throw fail(404, 'The upload has expired. Please start again.');
    const offset = Number(url.searchParams.get('offset'));
    if (offset !== session.offset) throw fail(409, 'The upload got out of step. Please start again.');
    const bytes = await readBody(req, CHUNK_LIMIT);
    const isFinal = offset + bytes.length >= session.size;
    const file = await gemini.sendChunk(session.uploadUrl, bytes, offset, isFinal);
    session.offset += bytes.length;
    if (!isFinal) return { received: session.offset };
    uploads.delete(url.searchParams.get('id'));
    return { file };
  },

  'GET /api/file': async (req, url) => {
    const name = url.searchParams.get('name') || '';
    if (!/^files\/[\w-]+$/.test(name)) throw fail(400, 'Unknown file.');
    return { file: await gemini.fileState(name) };
  },

  'POST /api/forget': async (req) => {
    const { name } = await readJson(req);
    if (!/^files\/[\w-]+$/.test(name || '')) throw fail(400, 'Unknown file.');
    await gemini.deleteFile(name);
    return { forgotten: true };
  },

  'POST /api/postcard': async (req) => {
    const body = await readJson(req);
    const source = {};
    if (body.youtubeUrl) {
      if (!YOUTUBE.test(body.youtubeUrl)) throw fail(400, 'That does not look like a public YouTube link.');
      source.youtubeUrl = body.youtubeUrl;
      postcardLimit.check(clientId(req)); // uploads were already counted when they started
    } else {
      if (!FILE_URI.test(String(body.fileUri || ''))) throw fail(400, 'Upload a video or paste a YouTube link first.');
      source.fileUri = body.fileUri;
      source.mimeType = normaliseMime(body.mimeType) || 'video/mp4';
    }
    const attempt = Math.max(0, Math.min(Number(body.attempt) || 0, gemini.MODELS.length - 1));
    const details = {
      language: clean(body.language, 40).replace(/[^\p{L}\s()-]/gu, '') || 'English',
      forName: clean(body.forName, 40),
      fromName: clean(body.fromName, 40),
      note: clean(body.note, 300),
    };
    return gemini.startPostcard(source, details, attempt);
  },

  'GET /api/postcard': async (req, url) => {
    const id = url.searchParams.get('id') || '';
    if (!/^[\w-]{6,200}$/.test(id)) throw fail(400, 'Unknown postcard.');
    return gemini.readPostcard(id);
  },

  'POST /api/ask': async (req) => {
    const { interactionId, question, language } = await readJson(req);
    if (!/^[\w-]{6,200}$/.test(interactionId || '')) throw fail(400, 'This postcard cannot take questions.');
    const q = clean(question, 240);
    if (q.length < 2) throw fail(400, 'Type a question first.');
    askLimit.check(clientId(req));
    try {
      return { answer: await gemini.answerQuestion({ interactionId, question: q, language: clean(language, 40) || 'English' }) };
    } catch (err) {
      // Uploaded videos are removed by Google after 48 hours; after that there is nothing left to ask.
      if (err.status === 503 || err.status === 429) throw err;
      throw fail(410, 'The video is no longer available for questions. Uploaded videos are kept for 48 hours.');
    }
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    const handler = routes[`${req.method} ${url.pathname}`];
    if (handler) return sendJson(res, 200, await handler(req, url));
    if (url.pathname.startsWith('/api/')) throw fail(404, 'No such endpoint.');
    if (req.method !== 'GET' && req.method !== 'HEAD') throw fail(405, 'Method not allowed.');
    await sendStatic(res, url.pathname, req.method === 'HEAD');
  } catch (err) {
    const status = Number(err.status) >= 400 && Number(err.status) < 600 ? Number(err.status) : 500;
    if (!err.expose) console.error(`[${req.method} ${url.pathname}]`, status, err.message);
    sendJson(res, status, { error: publicMessage(err, status) });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Postcard to Sea is listening on port ${PORT} (http://localhost:${PORT})`);
  if (gemini.hasKey()) console.log(`Gemini API key found in ${gemini.keySource()}.`);
  else console.log('No usable Gemini API key (missing, or only a placeholder): pages load, but postcards cannot be written yet.');
});

// ---------- helpers ----------

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  err.expose = true;
  return err;
}

function publicMessage(err, status) {
  if (err.expose) return err.message;
  if (status === 429) return 'Gemini is busy or today\'s free quota is used up. Please try again in a minute.';
  if (status === 503) return 'The server has no Gemini API key yet (or only a placeholder).';
  const detail = gemini.safeDetail(err);
  // Saying what Google answered makes a failure possible to fix; secrets are stripped first.
  return detail
    ? `Something went wrong on the server. Please try again. (${detail})`
    : 'Something went wrong on the server. Please try again.';
}

function clean(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normaliseMime(value) {
  const type = String(value || '').toLowerCase().split(';')[0].trim();
  if (type === 'video/quicktime') return 'video/mov';
  return /^video\/[\w.+-]+$/.test(type) ? type : '';
}

function clientId(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
}

async function readBody(req, limit) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) throw fail(413, 'That request is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  try {
    return JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}');
  } catch (err) {
    if (err.status) throw err;
    throw fail(400, 'The request was not valid JSON.');
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function sendStatic(res, pathname, headOnly) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  if (rel === '/p') rel = '/p.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) throw fail(404, 'Not found.');
  let body;
  try {
    body = await readFile(file);
  } catch {
    throw fail(404, 'Not found.');
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'" +
      (FRAME_ANCESTORS ? `; frame-ancestors ${FRAME_ANCESTORS}` : ''),
  });
  res.end(headOnly ? undefined : body);
}
