import test from 'node:test';
import assert from 'node:assert/strict';
import { pack, unpack, toPlainText, byteLength, formatBytes, formatDuration } from '../public/postcard.js';
import { createLimiter } from '../lib/limiter.js';

const card = {
  title: 'Hunden som «hjelper» til med oppvasken',
  gist: 'En labrador stjeler tallerkener rett ut av oppvaskmaskinen.',
  story: [
    { at: '0:02', text: 'Hun åpner oppvaskmaskinen.' },
    { at: '0:09', text: 'Hunden lister seg inn bakfra.' },
    { at: '', text: 'Tallerkenen er borte.' },
  ],
  heard: 'Latter, og «Nei, Balder!»',
  on_screen_text: '',
  the_point: 'Blikket hans når han blir tatt.',
  mood: '🐶😂🍽️',
  duration_seconds: 21,
  key_moments: ['0:09', '0:14', '0:19'],
  replies: ['Haha!', 'Akkurat som vår', 'Send mer'],
  caution: '',
};

test('a postcard survives being packed into a link and unpacked again', async () => {
  const payload = { v: 1, c: card, i: 'abc123_interaction', l: 'Norwegian', m: { forName: 'Ana', fromName: 'Maria', note: 'Se!' } };
  const packed = await pack(payload);
  assert.match(packed, /^[\w-]+$/, 'only URL-safe characters');
  assert.deepEqual(await unpack('#' + packed), payload);
});

test('the plain text version is small and complete', () => {
  const text = toPlainText(card, { forName: 'Ana', fromName: 'Maria', note: 'Se!' });
  for (const part of [card.title, card.gist, '0:09', card.heard, card.the_point, 'Se!', '1) Haha!']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('🔤'), 'empty fields are left out');
  assert.ok(byteLength(text) < 1024, `postcard is ${byteLength(text)} bytes`);
});

test('sizes and durations are readable', () => {
  assert.equal(formatBytes(742), '742 bytes');
  assert.equal(formatBytes(40 * 1024 * 1024), '40.0 MB');
  assert.equal(formatDuration(4779), '1 h 20 min');
});

test('the limiter stops a visitor after the hourly limit and resets an hour later', () => {
  let t = 1_000_000_000_000;
  const limiter = createLimiter({ perHour: 2, perDayTotal: 100, now: () => t });
  limiter.check('a');
  limiter.check('a');
  assert.throws(() => limiter.check('a'), { status: 429 });
  limiter.check('b');
  t += 3600_001;
  limiter.check('a');
});

test('the limiter enforces the total daily cap', () => {
  const limiter = createLimiter({ perHour: 10, perDayTotal: 3, now: () => 5 });
  limiter.check('a'); limiter.check('b'); limiter.check('c');
  assert.throws(() => limiter.check('d'), { status: 429 });
});
