const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'mining.html'), 'utf8');

test('mining API is resolved from configuration, not a user-editable field', () => {
  assert.doesNotMatch(html, /mineApiBase|obzMiningApiBase/);
  assert.match(html, /miningState\.apiBase = resolveDefaultApiBase\(\)/);
  assert.match(html, /window\.OBZ_CONFIG\.apiBase/);
  assert.match(html, /id="mineWallet"[^>]*readonly/);
});

function dashboard() {
  const ids = new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g), (match) => match[1]));
  const elements = new Map();
  function element(tag = '') {
    return {
      tag, value: '', textContent: '', className: '', style: {}, children: [], disabled: false,
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      addEventListener() {},
    };
  }
  const document = {
    createElement: element,
    getElementById(id) {
      assert.ok(ids.has(id), 'missing dashboard element: ' + id);
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
  };
  const localStorage = { getItem() { return null; }, setItem() {} };
  const context = vm.createContext({ document, localStorage, window: { OBZ_CONFIG: { apiBase: 'https://api.example.com' } }, location: { hostname: 'localhost', origin: 'http://localhost' }, URL, Headers, TextEncoder, setInterval() { return 1; }, clearInterval() {}, setTimeout() {} });
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
  vm.runInContext(script, context);
  return { context, get: document.getElementById };
}

test('only OBZ and verified server metrics appear on the dashboard', () => {
  assert.doesNotMatch(html, /Bitcoin · Merged|Ethereum · Legacy|Rig-00|Hashrate 24 ชั่วโมง|0\.0842|4\.8241/);
  const env = dashboard();
  vm.runInContext(`renderStats(
    {claimableObz: 4.25, totalMinedObz: 7.5, ratePerHour: 0.05, running: true},
    {obzPriceUsdt: 1.2, withdrawalFeeObz: 0.1, remainingObz: 88, activeMiners: 14, withdrawalsEnabled: false}
  )`, env.context);
  assert.equal(env.get('totalReward').textContent, '4.2500 OBZ');
  assert.equal(env.get('obzMined').textContent, '7.5000');
  assert.equal(env.get('totalAllUSD').textContent, '5.10 USDT');
  assert.equal(env.get('k-remaining').textContent, '88.00 OBZ');
  assert.equal(env.get('obzStatus').textContent, 'กำลังขุด');
  assert.equal(env.get('withdrawBtn').disabled, true);
  assert.throws(() => vm.runInContext('renderStats({running:true}, {})', env.context), /incomplete mining data/);
});

test('withdrawal rows show actual response statuses and only valid transaction links', () => {
  const env = dashboard();
  const hash = '0x' + 'a'.repeat(64);
  env.context.events = [
    {createdAt: 1, requestedAmountObz: '2', feeObz: 0.1, payoutAmountObz: '1.9', status: 'PAID', txHash: hash},
    {createdAt: 2, requestedAmountObz: '3', status: 'REVIEW', txHash: 'javascript:alert(1)'},
    {createdAt: 3, requestedAmountObz: '4', status: 'PENDING'},
  ];
  vm.runInContext('renderHistory(events)', env.context);
  const rows = env.get('historyTable').children;
  assert.equal(rows[0].children[4].children[0].textContent, 'จ่ายแล้ว');
  assert.equal(rows[0].children[5].children[0].href, 'https://bscscan.com/tx/' + hash);
  assert.equal(rows[1].children[4].children[0].textContent, 'รอตรวจสอบ ห้ามส่งซ้ำ');
  assert.equal(rows[1].children[5].textContent, '—');
  assert.equal(rows[2].children[4].children[0].textContent, 'รออนุมัติ');
  assert.match(html, /ยังไม่รองรับการเรียกประวัติย้อนหลัง/);
});

test('refreshing balances does not overwrite an open withdrawal amount', () => {
  const env = dashboard();
  env.get('withdrawModal').style.display = 'flex';
  env.get('withdrawAmt').value = '0.5';
  vm.runInContext(`renderStats(
    {claimableObz: 4, totalMinedObz: 4, ratePerHour: 0.05, running: true},
    {obzPriceUsdt: 1, withdrawalFeeObz: 0.1, remainingObz: 90, activeMiners: 1, withdrawalsEnabled: true}
  )`, env.context);
  assert.equal(env.get('withdrawAmt').value, '0.5');
});

test('uncertain withdrawal responses warn users and disable another submission', async () => {
  const env = dashboard();
  env.get('withdrawAmt').value = '2';
  vm.runInContext(`
    miningState.userId = 'miner-test'; miningState.wallet = '0x123'; miningState.sessionToken = 'token';
    withdrawalFeeObz = 0.1;
    requestWithdrawal = async () => { const error = new Error('offline'); error.outcomeUnknown = true; throw error; };
  `, env.context);
  await vm.runInContext('confirmWithdraw()', env.context);
  assert.equal(env.get('withdrawBtn').disabled, true);
  assert.equal(env.get('withdrawSubmitBtn').disabled, true);
  assert.match(env.get('withdrawError').textContent, /ห้ามส่งซ้ำ/);
  assert.match(env.get('historyTable').children[0].children[4].children[0].textContent, /ไม่ทราบสถานะ/);
});

test('wallet changes discard a previous wallet withdrawal response', async () => {
  const env = dashboard();
  env.get('withdrawAmt').value = '2';
  vm.runInContext(`
    miningState.userId = 'miner-test'; miningState.wallet = '0x123'; miningState.sessionToken = 'token';
    withdrawalFeeObz = 0.1;
    requestWithdrawal = async () => { miningState.wallet = '0x456'; return {status:'PAID', amountObz: 1.9}; };
  `, env.context);
  await vm.runInContext('confirmWithdraw()', env.context);
  assert.equal(env.get('historyTable').children[0].children[0].textContent, 'ยังไม่มีคำขอถอนในหน้านี้');
});