// Shared by the sender page and the reader page: turning a postcard into plain text,
// and packing it into a link so that no database is needed. The postcard travels inside
// the link itself (after the #), which browsers never send to any server.

export function formatBytes(n) {
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
}

export function clock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

// Symbols instead of labels, so the layout works in every language.
export function toPlainText(card, meta = {}) {
  const lines = [];
  const who = [meta.forName && `→ ${meta.forName}`, meta.fromName && `← ${meta.fromName}`].filter(Boolean).join('  ');
  lines.push(`📮 ${who}`.trim());
  lines.push(`${card.title} ${card.mood}`.trim());
  lines.push(card.gist);
  if (card.caution) lines.push(`⚠️ ${card.caution}`);
  lines.push('');
  for (const beat of card.story) lines.push(`${beat.at ? beat.at + ' ' : '• '}${beat.text}`);
  lines.push('');
  if (card.heard) lines.push(`🔊 ${card.heard}`);
  if (card.on_screen_text) lines.push(`🔤 ${card.on_screen_text}`);
  lines.push(`✨ ${card.the_point}`);
  if (meta.note) lines.push(`📝 ${meta.note}`);
  if (card.replies.length) lines.push(`↩️ ${card.replies.map((r, i) => `${i + 1}) ${r}`).join('  ')}`);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- packing a postcard into a link ----------

async function pipe(bytes, stream) {
  const writer = stream.writable.getWriter();
  writer.write(bytes);
  writer.close();
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

function toBase64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

export async function pack(payload) {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  return toBase64Url(await pipe(json, new CompressionStream('deflate-raw')));
}

export async function unpack(hash) {
  const bytes = await pipe(fromBase64Url(hash.replace(/^#/, '')), new DecompressionStream('deflate-raw'));
  return JSON.parse(new TextDecoder().decode(bytes));
}

// ---------- drawing a postcard into the page ----------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function renderCard(card, meta = {}) {
  const root = el('article', 'card');
  const who = [meta.forName && `To ${meta.forName}`, meta.fromName && `from ${meta.fromName}`].filter(Boolean).join(', ');
  const top = el('header', 'card-top');
  top.append(el('span', 'card-who', who || 'A postcard for you'), el('span', 'card-mood', card.mood));
  root.append(top, el('h2', 'card-title', card.title), el('p', 'card-gist', card.gist));
  if (card.caution) root.append(el('p', 'card-caution', `⚠️ ${card.caution}`));

  const list = el('ol', 'card-story');
  for (const beat of card.story) {
    const item = el('li');
    if (beat.at) item.append(el('time', null, beat.at));
    item.append(el('span', null, beat.text));
    list.append(item);
  }
  root.append(list);

  if (card.heard) root.append(row('🔊', 'What you would hear', card.heard));
  if (card.on_screen_text) root.append(row('🔤', 'Text on screen', card.on_screen_text));
  root.append(row('✨', 'The point', card.the_point));
  if (meta.note) root.append(row('📝', `Note${meta.fromName ? ' from ' + meta.fromName : ''}`, meta.note));
  return root;
}

function row(symbol, label, text) {
  const p = el('p', 'card-row');
  const mark = el('span', 'card-symbol', symbol);
  mark.title = label;
  mark.setAttribute('aria-label', label);
  p.append(mark, el('span', null, text));
  return p;
}

// Copies text. The modern clipboard API is blocked in some frames, so there is an older fallback.
// Returns true when the text was copied.
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}
