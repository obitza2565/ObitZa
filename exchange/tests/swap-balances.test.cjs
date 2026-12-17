const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'swap.html'), 'utf8');

function section(start, end) {
  const first = html.indexOf(start);
  const last = html.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return html.slice(first, last);
}

function harness() {
  const elements = {
    fromBal: { textContent: '10' }, toBal: { textContent: '20' },
    amountIn: { value: '' }, amountOut: { value: '' }, flipBtn: {},
  };
  const menus = {};
  const requests = [];
  const state = { from: 'OBZ', to: 'USDT', address: '0xwallet', provider: {} };
  const context = {
    state, $: (id) => elements[id],
    renderTokenBtn() {},
    buildMenu: (menu, button, current, onPick) => { menus[menu] = onPick; },
    onAmountChange() {},
    fmt: (value) => String(value),
    balanceOf: (symbol, address, provider) => new Promise((resolve, reject) => {
      requests.push({ symbol, address, provider, resolve, reject });
    }),
  };
  const code = section('function refreshPairUI()', '// ── Wallet')
    + section('let balanceRequest = 0;', 'async function refreshQuota()')
    + section("$('flipBtn').onclick =", "$('amountIn').addEventListener")
    + '\nrefreshPairUI();';
  vm.runInNewContext(code, context);
  return { elements, menus, requests, state };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

test('flip swaps displayed balances immediately and fetches both tokens again', async () => {
  const env = harness();
  env.elements.flipBtn.onclick();
  assert.equal(env.elements.fromBal.textContent, '20');
  assert.equal(env.elements.toBal.textContent, '10');
  assert.deepEqual(env.requests.map((request) => request.symbol), ['USDT', 'OBZ']);
  env.requests[0].resolve('21');
  env.requests[1].resolve('11');
  await settled();
  assert.equal(env.elements.fromBal.textContent, '21');
  assert.equal(env.elements.toBal.textContent, '11');
});

test('both token menus clear old values and fetch the newly selected pair', async () => {
  const env = harness();
  env.menus.fromMenu('BNB');
  assert.equal(env.elements.fromBal.textContent, '-');
  assert.equal(env.elements.toBal.textContent, '-');
  assert.deepEqual(env.requests.map((request) => request.symbol), ['BNB', 'USDT']);
  env.requests[0].resolve('3');
  env.requests[1].resolve('22');
  await settled();
  assert.equal(env.elements.fromBal.textContent, '3');
  assert.equal(env.elements.toBal.textContent, '22');
  env.menus.toMenu('OBZ');
  assert.deepEqual(env.requests.slice(2).map((request) => request.symbol), ['BNB', 'OBZ']);
  env.requests[2].resolve('4');
  env.requests[3].resolve('12');
  await settled();
  assert.equal(env.elements.fromBal.textContent, '4');
  assert.equal(env.elements.toBal.textContent, '12');
});

test('late responses cannot overwrite a newer pair and failed reads show no stale value', async () => {
  const env = harness();
  env.menus.fromMenu('BNB');
  env.menus.toMenu('OBZ');
  env.requests[2].resolve('4');
  env.requests[3].reject(new Error('RPC unavailable'));
  await settled();
  env.requests[0].resolve('999');
  env.requests[1].resolve('999');
  await settled();
  assert.equal(env.elements.fromBal.textContent, '4');
  assert.equal(env.elements.toBal.textContent, '-');
});