const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { TextEncoder } = require('node:util');

function page(name) {
  return fs.readFileSync(path.join(__dirname, '..', name + '.html'), 'utf8');
}

function section(source, start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, 'wallet code exists');
  return source.slice(first, last);
}

function wallet(address) {
  const calls = [];
  const listeners = {};
  return {
    calls,
    listeners,
    async connect() { calls.push('connect'); },
    async request({ method }) {
      calls.push(method);
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [address];
      if (method === 'eth_chainId') return '0x38';
      if (method === 'personal_sign') return 'signature';
      throw new Error('Unexpected request: ' + method);
    },
    on(event, listener) { listeners[event] = listener; },
  };
}

function elements(choice) {
  const items = {};
  return (id) => {
    if (!items[id]) {
      items[id] = {
        value: id === 'mineApiBase' ? 'https://api.example.com' : '',
        textContent: '', style: {}, classList: { add() {}, remove() {} },
        addEventListener(event, callback) { this.close = callback; },
        showModal() { queueMicrotask(() => { this.returnValue = choice.value; this.close(); }); },
      };
    }
    return items[id];
  };
}

test('Trust choice tries the mobile scheme and falls back only while the page remains visible', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'wallet-choice.js'), 'utf8');
  const listeners = {};
  const redirects = [];
  const timers = new Map();
  let nextTimer = 0;
  const browser = { isBraveWallet: true };
  const context = {
    navigator: { userAgent: 'Mozilla/5.0 (Android) Brave' },
    window: { ethereum: browser, addEventListener: (name, callback) => { listeners[name] = callback; }, location: { href: 'https://obzexchange.com/trade.html?pair=TWT-USDT&x=1', assign: (url) => redirects.push(url) } },
    document: { hidden: false, addEventListener: (name, callback) => { listeners[name] = callback; }, getElementById: () => null },
    setTimeout: (callback, delay) => { assert.equal(delay, 1500); timers.set(++nextTimer, callback); return nextTimer; },
    clearTimeout: (id) => timers.delete(id),
  };
  vm.runInNewContext(source, context);
  let prevented = false;
  const event = { target: { closest: () => ({}) }, preventDefault: () => { prevented = true; } };
  listeners.click(event);
  assert.equal(prevented, true);
  const query = 'open_url?coin_id=20000714&url=' + encodeURIComponent(context.window.location.href);
  assert.equal(redirects[0], 'trust://' + query);
  timers.get(nextTimer)();
  assert.equal(redirects[1], 'https://link.trustwallet.com/' + query);
  listeners.click(event);
  context.document.hidden = true;
  listeners.visibilitychange();
  assert.equal(timers.has(nextTimer), false);
  context.document.hidden = false;
  listeners.click(event);
  listeners.pagehide();
  assert.equal(timers.has(nextTimer), false);
  const trust = { isTrust: true };
  context.window.ethereum = { providers: [browser, trust] };
  prevented = false;
  listeners.click(event);
  assert.equal(prevented, false);
  assert.equal(context.window.OBZWalletChoice.trustProvider(), trust);
  context.navigator.userAgent = 'Mozilla/5.0 (Windows NT)';
  assert.equal(context.window.OBZWalletChoice.trustProvider(), null);
  listeners.click(event);
  assert.equal(redirects.at(-1), 'https://link.trustwallet.com/' + query);
});

test('homepage connects the selected provider only after the modal closes', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'wallet-choice.js'), 'utf8');
  const browser = wallet('0x1234567890123456789012345678901234567890');
  const button = { textContent: '', addEventListener(name, callback) { this[name] = callback; } };
  const dialog = { returnValue: '', showModal() { this.opened = true; }, addEventListener(name, callback) { this[name] = callback; } };
  const status = { textContent: '' };
  const nodes = { homeWalletBtn: button, walletSelection: dialog, homeWalletStatus: status };
  const context = {
    navigator: { userAgent: 'Mozilla/5.0 (Windows NT)' },
    window: { ethereum: browser, addEventListener() {} },
    document: { addEventListener() {}, getElementById: (id) => nodes[id] },
  };
  vm.runInNewContext(source, context);
  button.click();
  assert.equal(dialog.opened, true);
  assert.deepEqual(browser.calls, []);
  dialog.returnValue = 'browser';
  await dialog.close();
  assert.deepEqual(browser.calls, ['eth_requestAccounts']);
  assert.equal(button.textContent, '0x1234...7890');
  browser.listeners.disconnect();
  assert.equal(button.textContent, 'Connect Wallet');
});

function miningHarness() {
  const html = page('mining');
  const browser = wallet('0xbrowser');
  const mobile = wallet('0xmobile');
  const choice = { value: '' };
  const state = { apiBase: 'https://api.example.com', sessionToken: '', wallet: '', walletProvider: null };
  let challengeAddress = '';
  const context = {
    URL, TextEncoder, window: { ethereum: browser, OBZWalletChoice: { trustProvider: () => mobile } }, miningState: state,
    byId: elements(choice), getWalletConnectProvider: async () => mobile, clearMiningView() {},
    apiFetch: async (route, options) => {
      if (route.endsWith('/challenge')) {
        challengeAddress = JSON.parse(options.body).walletAddress;
        return { message: 'authenticate', challengeId: 'challenge' };
      }
      return { token: 'token', walletAddress: challengeAddress };
    },
  };
  const code = section(html, '  async function ensureBscMainnet(', '  function fmtDate(')
    + section(html, '  async function connectWallet(){', "  byId('connectWalletBtn')")
    + '\nconnectWallet';
  return { connect: vm.runInNewContext(code, context), browser, mobile, choice, state };
}

function swapHarness() {
  const engine = path.join(__dirname, '..', 'spot-engine.js');
  const html = fs.existsSync(engine) ? fs.readFileSync(engine, 'utf8') : page('swap');
  const browser = wallet('0xbrowser');
  const mobile = wallet('0xmobile');
  const choice = { value: '' };
  const state = { provider: null, signer: null, address: null, wcProvider: null, rawProvider: null, quote: null };
  const context = {
    window: { ethereum: browser, OBZWalletChoice: { trustProvider: () => mobile } }, state, CFG: { chainId: 56 }, $: elements(choice),
    getWalletConnectProvider: async () => mobile,
    E: async () => ({ BrowserProvider: class {
      constructor(raw) { this.raw = raw; }
      async getSigner(address) { return { getAddress: async () => address }; }
    } }),
    short: (address) => address, setStatus() {}, updateSwapButtonState() {},
    refreshBalances: async () => {}, refreshQuota: async () => {},
  };
  const code = section(html, 'async function ensureChain(', '// ── Balances') + '\nconnectWallet';
  return { connect: vm.runInNewContext(code, context), browser, mobile, choice, state };
}

test('Mining uses the selected WalletConnect provider to sign even when an injected wallet exists', async () => {
  const env = miningHarness();
  env.choice.value = 'walletconnect';
  assert.equal(await env.connect(), true);
  assert.equal(env.state.wallet, '0xmobile');
  assert.deepEqual(env.browser.calls, []);
  assert.deepEqual(env.mobile.calls, ['connect', 'eth_accounts', 'eth_chainId', 'personal_sign']);
});

test('Mining browser selection signs with the browser and ignores old wallet events', async () => {
  const env = miningHarness();
  env.choice.value = 'walletconnect';
  await env.connect();
  env.choice.value = 'browser';
  assert.equal(await env.connect(), true);
  assert.deepEqual(env.browser.calls, ['eth_requestAccounts', 'eth_chainId', 'personal_sign']);
  env.mobile.listeners.accountsChanged();
  assert.equal(env.state.wallet, '0xbrowser');
  assert.equal(env.state.sessionToken, 'token');
  env.browser.listeners.disconnect();
  assert.equal(env.state.sessionToken, '');
});

test('Swap uses the selected WalletConnect provider and invalidates a disconnected wallet', async () => {
  const env = swapHarness();
  env.choice.value = 'walletconnect';
  await env.connect();
  assert.equal(env.state.address, '0xmobile');
  assert.deepEqual(env.browser.calls, []);
  assert.deepEqual(env.mobile.calls, ['connect', 'eth_accounts', 'eth_chainId']);
  env.mobile.listeners.disconnect();
  assert.equal(env.state.address, null);
});

test('Browser wallet and cancel do not open WalletConnect', async () => {
  for (const createHarness of [miningHarness, swapHarness]) {
    const env = createHarness();
    env.choice.value = '';
    await env.connect();
    assert.deepEqual(env.browser.calls, []);
    assert.deepEqual(env.mobile.calls, []);
    env.choice.value = 'browser';
    await env.connect();
    assert.equal(env.browser.calls[0], 'eth_requestAccounts');
    assert.deepEqual(env.mobile.calls, []);
  }
});

test('Trust browser selection uses only the Trust provider for Swap and Mining', async () => {
  for (const createHarness of [miningHarness, swapHarness]) {
    const env = createHarness();
    env.choice.value = 'trust';
    await env.connect();
    assert.deepEqual(env.browser.calls, []);
    assert.equal(env.mobile.calls[0], 'eth_requestAccounts');
    assert.equal(env.state.wallet || env.state.address, '0xmobile');
  }
});

test('all wallet dialogs include copy guidance and load the updated helper', () => {
  for (const name of ['index', 'swap', 'trade', 'mining']) {
    const html = page(name);
    assert.match(html, /wallet-choice\.js\?v=2/);
    assert.match(html, /หากเปิดไม่สำเร็จ กรุณากดคัดลอกลิงก์แล้วนำไปวางในเมนู Browser ของแอป Trust Wallet/);
    assert.match(html, /id="trustCopy" type="button"/);
    assert.match(html, /id="trustCopyUrl"/);
  }
});

test('copy control copies the full URL or exposes it when clipboard access fails', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'wallet-choice.js'), 'utf8');
  const copied = [];
  const button = { addEventListener(name, callback) { this[name] = callback; } };
  const input = { hidden: true, focus() {}, select() { this.selected = true; } };
  const context = {
    navigator: { userAgent: 'Android', clipboard: { writeText: async (value) => copied.push(value) } },
    window: { addEventListener() {}, location: { href: 'https://obzexchange.com/swap.html?pair=TWT-USDT' } },
    document: { addEventListener() {}, getElementById: (id) => ({ trustCopy: button, trustCopyUrl: input })[id] },
  };
  vm.runInNewContext(source, context);
  await button.click();
  assert.deepEqual(copied, [context.window.location.href]);
  assert.equal(button.textContent, 'คัดลอกแล้ว');
  context.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
  await button.click();
  assert.equal(input.hidden, false);
  assert.equal(input.value, context.window.location.href);
  assert.equal(input.selected, true);
});