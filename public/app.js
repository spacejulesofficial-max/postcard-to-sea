// The sender's page: upload a video (or give a YouTube link), let Gemini watch it,
// then show the postcard with ways to send it.

import { formatBytes, formatDuration, byteLength, toPlainText, pack, renderCard, copyText } from './postcard.js';

const $ = (id) => document.getElementById(id);
const SHIP_BITS_PER_SECOND = 64_000; // a shared satellite link on a bad day

const state = { file: null, uploaded: null, models: 1 };

// ---------- small helpers ----------

async function api(method, url, body, raw = false) {
  const res = await fetch(url, {
    method,
    headers: raw || body == null ? undefined : { 'Content-Type': 'application/json' },
    body: body == null ? undefined : raw ? body : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
  return data;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function progress(text, fraction) {
  $('progress').hidden = false;
  $('progressText').textContent = text;
  const fill = $('barFill');
  fill.classList.toggle('busy', fraction == null);
  fill.style.width = fraction == null ? '100%' : `${Math.round(fraction * 100)}%`;
}

function showError(message) {
  $('progress').hidden = true;
  $('error').hidden = false;
  $('error').textContent = message;
  $('go').disabled = false;
}

function toast(message) {
  $('toast').textContent = message;
}

// ---------- choosing the video ----------

function chooseFile(file) {
  if (!file) return;
  if (!file.type.startsWith('video/')) return showError('Please choose a video file.');
  $('error').hidden = true;
  state.file = file;
  $('youtube').value = '';
  $('dropTitle').textContent = file.name;
  $('dropHint').textContent = formatBytes(file.size);
  $('drop').classList.add('chosen');
}

$('file').addEventListener('change', (e) => chooseFile(e.target.files[0]));
$('drop').addEventListener('dragover', (e) => {
  e.preventDefault();
  $('drop').classList.add('over');
});
$('drop').addEventListener('dragleave', () => $('drop').classList.remove('over'));
$('drop').addEventListener('drop', (e) => {
  e.preventDefault();
  $('drop').classList.remove('over');
  chooseFile(e.dataTransfer.files[0]);
});
$('youtube').addEventListener('input', () => {
  if (!$('youtube').value.trim()) return;
  state.file = null;
  $('file').value = '';
  $('dropTitle').textContent = 'Choose a video or drop it here';
  $('dropHint').textContent = 'or keep the YouTube link below';
  $('drop').classList.remove('chosen');
});
$('language').addEventListener('change', () => {
  $('otherWrap').hidden = $('language').value !== 'other';
});

// ---------- the work ----------

async function uploadFile(file) {
  const { uploadId, chunkBytes } = await api('POST', '/api/upload', { size: file.size, mimeType: file.type, name: file.name });
  let offset = 0;
  let uploaded = null;
  while (offset < file.size) {
    const chunk = file.slice(offset, offset + chunkBytes);
    const data = await api('PUT', `/api/upload?id=${uploadId}&offset=${offset}`, chunk, true);
    offset += chunk.size;
    progress(`Uploading the video… ${formatBytes(offset)} of ${formatBytes(file.size)}`, offset / file.size);
    if (data.file) uploaded = data.file;
  }
  if (!uploaded) throw new Error('The upload did not finish. Please try again.');

  // Google prepares the video before a model can watch it.
  for (let i = 0; uploaded.state === 'PROCESSING'; i++) {
    if (i > 90) throw new Error('Google is taking too long to prepare this video. Please try a shorter one.');
    progress('Google is preparing the video…');
    await wait(2000);
    uploaded = (await api('GET', `/api/file?name=${encodeURIComponent(uploaded.name)}`)).file;
  }
  if (uploaded.state === 'FAILED') throw new Error('Google could not read this video. Another format, such as MP4, may work.');
  return uploaded;
}

async function writePostcard(source, details) {
  let attempt = 0;
  let outOfQuota = false;
  let detail = '';
  while (attempt < state.models) {
    const started = await api('POST', '/api/postcard', { ...source, ...details, attempt });
    const since = Date.now();
    let result = { status: 'working' };
    while (result.status === 'working' && Date.now() - since < 4 * 60_000) {
      const seconds = Math.round((Date.now() - since) / 1000);
      progress(seconds < 8 ? 'Gemini is watching the video…' : `Gemini is writing the postcard… ${seconds} s (this can take a minute)`);
      await wait(2000);
      result = await api('GET', `/api/postcard?id=${encodeURIComponent(started.id)}`);
    }
    if (result.status === 'done') return { id: started.id, postcard: result.postcard };
    // Failed or too slow: move on to the next model in the server's list, if there is one.
    outOfQuota = Boolean(result.outOfQuota);
    detail = result.detail || detail;
    attempt = started.attempt + 1;
  }
  throw new Error(
    outOfQuota
      ? 'Today\'s free Gemini quota is used up. Please try again tomorrow.'
      : `Gemini could not write a postcard for this video right now. Please try again, or try another video.${detail ? ` (${detail})` : ''}`
  );
}

// Grabs the frames Gemini pointed at, in the browser, and joins them into one small picture.
async function grabFrames(file, stamps) {
  const seconds = stamps
    .map((s) => s.split(':').map(Number))
    .map(([m, s]) => m * 60 + s)
    .filter((n) => Number.isFinite(n));
  if (!seconds.length) return null;

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(file);
  const once = (event, ms) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), ms);
      video.addEventListener(event, () => (clearTimeout(timer), resolve()), { once: true });
      video.addEventListener('error', () => (clearTimeout(timer), reject(new Error('cannot decode'))), { once: true });
    });

  try {
    video.src = url;
    await once('loadeddata', 10_000);
    if (!video.videoWidth) return null;
    const height = 120;
    const width = Math.round((height * video.videoWidth) / video.videoHeight);
    const gap = 4;
    const canvas = document.createElement('canvas');
    canvas.width = width * seconds.length + gap * (seconds.length - 1);
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b1d2e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < seconds.length; i++) {
      video.currentTime = Math.min(seconds[i], Math.max(0, video.duration - 0.1));
      await once('seeked', 8_000);
      ctx.drawImage(video, i * (width + gap), 0, width, height);
    }
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.55));
  } catch {
    return null; // some phones record in formats this browser cannot decode; the text still works
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------- showing the result ----------

async function showResult({ id, postcard }, details, source) {
  const meta = { forName: details.forName, fromName: details.fromName, note: details.note };
  const text = toPlainText(postcard, meta);
  const size = byteLength(text);

  $('cardSlot').replaceChildren(renderCard(postcard, meta));
  $('plain').value = text;

  if (state.file) {
    const ratio = Math.round(state.file.size / size);
    $('shrink').textContent = `${formatBytes(state.file.size)} of video became ${formatBytes(size)} of text: ${ratio.toLocaleString('en')} times smaller.`;
    $('speed').textContent = `On a ${SHIP_BITS_PER_SECOND / 1000} kbit/s ship connection the video would take about ${formatDuration(
      (state.file.size * 8) / SHIP_BITS_PER_SECOND
    )} to load. The postcard arrives in under a second.`;
  } else {
    $('shrink').textContent = `The whole postcard is ${formatBytes(size)} of text.`;
    $('speed').textContent = 'A minute of ordinary video is several megabytes. This arrives in under a second on any connection.';
  }

  const link = `${location.origin}/p#${await pack({ v: 1, c: postcard, i: id, l: details.language, m: meta })}`;
  $('copyText').onclick = () => copy($('plain').value, 'Copied. Paste it into any chat or email.');
  $('copyLink').onclick = () => copy(link, `Link copied (${formatBytes(link.length)}).`);

  $('framesBox').hidden = true;
  if (state.file && postcard.key_moments.length) {
    grabFrames(state.file, postcard.key_moments).then((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      $('framesImg').src = url;
      $('framesLink').href = url;
      $('framesSize').textContent = formatBytes(blob.size);
      $('framesBox').hidden = false;
    });
  }

  $('forget').hidden = !source.fileName;
  $('forget').onclick = async () => {
    await api('POST', '/api/forget', { name: source.fileName });
    $('forget').hidden = true;
    toast('The video has been deleted from Google. The postcard still works, but questions about the video no longer will.');
  };

  $('progress').hidden = true;
  $('result').hidden = false;
  $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function copy(text, message) {
  if (await copyText(text)) {
    toast(message);
  } else {
    $('plain').focus();
    $('plain').select();
    toast('Select the text and copy it by hand.');
  }
}

$('again').addEventListener('click', () => location.reload());

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('error').hidden = true;
  $('result').hidden = true;
  const youtubeUrl = $('youtube').value.trim();
  if (!state.file && !youtubeUrl) return showError('Choose a video or paste a YouTube link first.');

  const language = $('language').value === 'other' ? $('otherLanguage').value.trim() || 'English' : $('language').value;
  const details = { language, forName: $('forName').value.trim(), fromName: $('fromName').value.trim(), note: $('note').value.trim() };

  $('go').disabled = true;
  try {
    let source;
    if (state.file) {
      progress('Starting the upload…', 0);
      const uploaded = await uploadFile(state.file);
      source = { fileUri: uploaded.uri, mimeType: uploaded.mimeType, fileName: uploaded.name };
    } else {
      source = { youtubeUrl };
    }
    progress('Gemini is watching the video…');
    await showResult(await writePostcard(source, details), details, source);
    $('go').disabled = false;
  } catch (err) {
    showError(err.message);
  }
});

// ---------- start-up ----------

api('GET', '/api/health')
  .then((health) => {
    state.models = health.models.length;
    $('maxMb').textContent = health.maxVideoMb;
    if (!health.ready) showError('This copy of the app has no Gemini API key yet, so it cannot write postcards.');
  })
  .catch(() => {});
