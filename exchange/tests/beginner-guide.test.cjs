const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { contract, initGuide } = require('../beginner-guide.js');

function fixture({ home = false, clipboard = {} } = {}) {
  const listeners = {};
  const copy = { addEventListener: (event, handler) => { listeners.copy = handler; } };
  const status = { textContent: '' };
  const text = { dataset: { guideEn: 'English', guideTh: 'ภาษาไทย' }, textContent: '' };
  const language = { value: 'en', addEventListener: (event, handler) => { listeners.language = handler; } };
  const guide = {
    querySelector: (selector) => ({ '[data-guide-language]': home ? null : language, '[data-copy-contract]': copy, '[data-copy-status]': status })[selector],
    querySelectorAll: () => [text],
  };
  const document = { querySelector: () => guide, getElementById: () => home ? language : null };
  const storage = { getItem: () => 'th', setItem: () => {} };
  initGuide(document, { clipboard }, storage);
  return { listeners, status, text, language };
}

test('copies the exact OBZ contract and confirms in the selected language', async () => {
  let copied;
  const guide = fixture({ clipboard: { writeText: async (value) => { copied = value; } } });
  assert.equal(guide.text.textContent, 'ภาษาไทย');
  await guide.listeners.copy();
  assert.equal(copied, contract);
  assert.equal(guide.status.textContent, 'คัดลอกเลขสัญญาแล้ว');
  guide.language.value = 'en';
  guide.listeners.language();
  assert.equal(guide.text.textContent, 'English');
  assert.equal(guide.status.textContent, '');
});

test('copy errors provide a manual fallback and homepage language stays in sync', async () => {
  const guide = fixture({ home: true, clipboard: { writeText: async () => { throw new Error('denied'); } } });
  await guide.listeners.copy();
  assert.match(guide.status.textContent, /Select and copy/);
  guide.language.value = 'th';
  guide.listeners.language();
  await guide.listeners.copy();
  assert.match(guide.status.textContent, /โปรดเลือกและคัดลอก/);
});

test('both pages expose the same four steps, address, script and public Nginx route', () => {
  for (const page of ['index.html', 'swap.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', page), 'utf8');
    const guide = html.match(/<section[^>]*data-beginner-guide[\s\S]*?<\/section>/)[0];
    assert.equal((guide.match(/<li>/g) || []).length, 4);
    assert.ok(guide.includes(contract));
    assert.match(guide, /1%/);
    assert.match(guide, /10 USDT/);
    assert.match(html, /src="beginner-guide\.js\?v=1"/);
  }
  const nginx = fs.readFileSync(path.join(__dirname, '..', '..', 'deploy', 'nginx-obz-public-locations.conf'), 'utf8');
  assert.match(nginx, /beginner-guide/);
});