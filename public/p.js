// The reader's page. It is kept as light as possible: the postcard is unpacked from the link
// itself, so nothing has to be fetched except this page.

import { unpack, renderCard, formatBytes } from './postcard.js';

const $ = (id) => document.getElementById(id);

function note(text, className = 'panel') {
  const p = document.createElement('p');
  p.className = className;
  p.textContent = text;
  return p;
}

async function open() {
  let data;
  try {
    data = await unpack(location.hash);
    if (!data?.c?.title) throw new Error('empty');
  } catch {
    $('cardSlot').replaceChildren(note('This link is incomplete, so the postcard cannot be opened. Ask the sender to copy the link again, or to send the postcard as text.'));
    return;
  }

  const card = data.c;
  const meta = data.m || {};
  document.title = card.title;
  $('cardSlot').replaceChildren(renderCard(card, meta));

  if (card.replies?.length) {
    for (const reply of card.replies) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiet';
      button.textContent = reply;
      button.onclick = async () => {
        try {
          await navigator.clipboard.writeText(reply);
          button.textContent = `✓ ${reply}`;
        } catch {
          /* clipboard blocked: the text is still readable on the button */
        }
      };
      $('replyButtons').append(button);
    }
    $('replies').hidden = false;
  }

  if (data.i) {
    $('askBox').hidden = false;
    $('askForm').addEventListener('submit', (event) => ask(event, data));
  }

  const pageBytes = performance.getEntriesByType('resource').reduce((sum, r) => sum + (r.transferSize || 0), 0);
  const total = pageBytes + (performance.getEntriesByType('navigation')[0]?.transferSize || 0) + location.href.length;
  if (total > 0) $('weight').textContent = `This page and your postcard weighed ${formatBytes(total)} in total. No video was loaded.`;
}

async function ask(event, data) {
  event.preventDefault();
  const question = $('question').value.trim();
  if (!question) return;
  $('askGo').disabled = true;
  const q = note(question, 'ask-q');
  const a = note('…', 'ask-a');
  $('answers').prepend(q, a);
  try {
    const res = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ interactionId: data.i, question, language: data.l || 'English' }),
    });
    const body = await res.json().catch(() => ({}));
    a.textContent = res.ok ? body.answer : body.error || 'The answer did not come through. Please try again.';
    if (res.ok) $('question').value = '';
  } catch {
    a.textContent = 'No connection right now. Your question was not sent.';
  }
  $('askGo').disabled = false;
}

open();
