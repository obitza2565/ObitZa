const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { answerFor, contract } = require('../support-chat.js');

test('support answers wallet and contract questions in both languages', () => {
  assert.match(answerFor('How do I connect MetaMask?', 'en'), /MetaMask.*BNB Smart Chain/);
  assert.match(answerFor('เชื่อม Trust Wallet อย่างไร', 'th'), /Trust Wallet.*เปิดผ่านแอป Trust Wallet/);
  assert.ok(answerFor('เลขสัญญาเหรียญ OBZ', 'th').includes(contract));
});

test('fee and quota answers are accurate and handle combined questions', () => {
  const answer = answerFor('ค่าธรรมเนียมและโควตารายวัน', 'th');
  assert.match(answer, /1%/);
  assert.match(answer, /10 USDT/);
  assert.match(answer, /00:00 UTC/);
  assert.match(answer, /เฉพาะการคำนวณโควตา/);
});

test('unsupported questions and secret-related questions receive safe responses', () => {
  assert.match(answerFor('Can you guarantee profits?', 'en'), /listed FAQs/);
  assert.match(answerFor('What is my private key?', 'en'), /Never share/);
});

test('all public trading pages load the widget and the Nginx policy permits it', () => {
  for (const page of ['index.html', 'swap.html', 'trade.html']) {
    assert.match(fs.readFileSync(path.join(__dirname, '..', page), 'utf8'), /src="support-chat\.js\?v=wallet2"/);
  }
  assert.match(fs.readFileSync(path.join(__dirname, '..', '..', 'deploy', 'nginx-obz-public-locations.conf'), 'utf8'), /support-chat/);
});