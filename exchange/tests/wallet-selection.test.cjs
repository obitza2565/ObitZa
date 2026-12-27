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

function walletChoiceHelper() {
  const context = {
    navigator: { userAgent: '' },
    window: { addEventListener() {} },
    document: { addEventListener() {}, getElementById: () => null },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'wallet-choice.js'), 'utf8'), context);
  return context.window.OBZWalletChoice.isBscMainnet;
}

function wallet(address) {
  const calls = [];
  const requests = [];
  const listeners = {};
  return {
    calls,
    requests,
    listeners,
    async connect() { calls.push('connect'); },
    async request({ method, params }) {
      calls.push(method);
      requests.push({ method, params });
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [address];
      if (method === 'eth_chainId') return '0x38';
      if (method === 'wallet_switchEthereumChain') return null;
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
  assert.equal(prevented, true);
  assert.equal(context.window.OBZWalletChoice.trustProvider(), trust);
  trust.request = () => {};
  assert.equal(context.window.OBZWalletChoice.injectedProvider(), trust);
  context.navigator.userAgent = 'Mozilla/5.0 (Windows NT)';
  assert.equal(context.window.OBZWalletChoice.trustProvider(), null);
  listeners.click(event);
  assert.equal(redirects.at(-1), 'trust://' + query);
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
  assert.deepEqual(browser.calls, ['eth_requestAccounts', 'wallet_switchEthereumChain']);
  assert.equal(browser.requests[1].params[0].chainId, '0x38');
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
  let challengeCount = 0;
  const verifiedChallenges = [];
  const delays = [];
  const byId = elements(choice);
  const context = {
    URL, TextEncoder, window: { ethereum: browser, OBZWalletChoice: { trustProvider: () => mobile, injectedProvider: () => browser, getWalletConnectProvider: async () => mobile, isBscMainnet: walletChoiceHelper() } }, miningState: state,
    setTimeout: (callback, delay) => { delays.push(delay); callback(); },
    byId, getWalletConnectProvider: async () => mobile, clearMiningView() {},
    apiFetch: async (route, options) => {
      if (route.endsWith('/challenge')) {
        challengeAddress = JSON.parse(options.body).walletAddress;
        challengeCount++;
        return { message: 'ยืนยัน', challengeId: 'challenge' + challengeCount, expiresAt: Date.now() + 300000 };
      }
      verifiedChallenges.push(JSON.parse(options.body).challengeId);
      return { token: 'token', walletAddress: challengeAddress };
    },
  };
  const code = section(html, '  async function ensureBscMainnet(', '  function fmtDate(')
    + section(html, '  let pendingMiningAuth = null;', "  byId('connectWalletBtn')")
    + '\n({ connectWallet, signMiningAuth, ensureBscMainnet, getPending: () => pendingMiningAuth })';
  const auth = vm.runInNewContext(code, context);
  return { connect: auth.connectWallet, ensureBsc: auth.ensureBscMainnet, retry: () => byId('signVerifyBtn').close(), browser, mobile, choice, state, delays, byId, verifiedChallenges, challengeCount: () => challengeCount };
}

function swapHarness() {
  const engine = path.join(__dirname, '..', 'spot-engine.js');
  const html = fs.existsSync(engine) ? fs.readFileSync(engine, 'utf8') : page('swap');
  const browser = wallet('0xbrowser');
  const mobile = wallet('0xmobile');
  const choice = { value: '' };
  const state = { provider: null, signer: null, address: null, wcProvider: null, rawProvider: null, quote: null };
  const context = {
    window: { ethereum: browser, OBZWalletChoice: { trustProvider: () => mobile, injectedProvider: () => browser, getWalletConnectProvider: async () => mobile, isBscMainnet: walletChoiceHelper() } }, state, CFG: { chainId: 56 }, $: elements(choice),
    getWalletConnectProvider: async () => mobile,
    E: async () => ({ BrowserProvider: class {
      constructor(raw) { this.raw = raw; }
      async getSigner(address) { return { getAddress: async () => address }; }
    } }),
    short: (address) => address, setStatus() {}, updateSwapButtonState() {},
    refreshBalances: async () => {}, refreshQuota: async () => {},
  };
  const code = section(html, 'let walletConnectionGeneration = 0;', '// ── Balances') + '\nconnectWallet';
  return { connect: vm.runInNewContext(code, context), browser, mobile, choice, state };
}

test('Mining requests injected accounts and switches directly to BSC', async () => {
  const env = miningHarness();
  env.choice.value = 'browser';
  assert.equal(await env.connect(), true);
  assert.deepEqual(env.browser.calls, ['eth_requestAccounts', 'wallet_switchEthereumChain', 'eth_chainId', 'eth_accounts']);
  assert.equal(env.browser.requests[1].params[0].chainId, '0x38');
  assert.deepEqual(env.mobile.calls, []);
  assert.equal(env.state.sessionToken, '');
});

test('Mining browser selection signs with the browser and ignores old wallet events', async () => {
  const env = miningHarness();
  env.choice.value = 'browser';
  await env.connect();
  const oldListener = env.browser.listeners.accountsChanged;
  assert.equal(await env.connect(), true);
  assert.equal(await env.retry(), true);
  oldListener();
  assert.equal(env.state.wallet, '0xbrowser');
  assert.equal(env.state.sessionToken, 'token');
  env.browser.listeners.disconnect();
  assert.equal(env.state.sessionToken, '');
});

test('Mining WalletConnect signs with its QR provider only after the user clicks', async () => {
  const env = miningHarness();
  env.choice.value = 'walletconnect';
  assert.equal(await env.connect(), true);
  assert.deepEqual(env.browser.calls, []);
  assert.deepEqual(env.mobile.calls, ['connect', 'eth_accounts', 'eth_chainId', 'eth_accounts']);
  assert.equal(env.state.sessionToken, '');
  assert.equal(await env.retry(), true);
  assert.equal(env.mobile.requests.at(-1).method, 'personal_sign');
  assert.equal(env.mobile.requests.at(-1).params[1], '0xmobile');
  assert.equal(env.state.wallet, '0xmobile');
  env.mobile.listeners.disconnect();
  assert.equal(env.state.sessionToken, '');
});

test('Mining keeps sign-in available when WalletConnect repeats the current account and chain', async () => {
  const env = miningHarness();
  env.choice.value = 'walletconnect';
  assert.equal(await env.connect(), true);
  for (const chain of ['0x38', '0X38', '56', 56]) env.mobile.listeners.chainChanged(chain);
  env.mobile.listeners.accountsChanged(['0xmobile']);
  assert.equal(env.byId('signVerifyBtn').hidden, false);
  assert.equal(await env.retry(), true);
  assert.equal(env.state.wallet, '0xmobile');
});

test('Mining still invalidates changed or removed wallet accounts and networks', async () => {
  for (const [event, value] of [['accountsChanged', ['0xother']], ['accountsChanged', []], ['chainChanged', '0x1']]) {
    const env = miningHarness();
    env.choice.value = 'walletconnect';
    assert.equal(await env.connect(), true);
    env.mobile.listeners[event](value);
    assert.equal(env.byId('signVerifyBtn').hidden, true);
    assert.equal(env.state.sessionToken, '');
    assert.equal(env.retry(), undefined);
  }
});

test('Swap requests injected accounts, switches to BSC, and invalidates a disconnected wallet', async () => {
  const env = swapHarness();
  env.choice.value = 'browser';
  await env.connect();
  assert.equal(env.state.address, '0xbrowser');
  assert.deepEqual(env.browser.calls, ['eth_requestAccounts', 'wallet_switchEthereumChain']);
  assert.equal(env.browser.requests[1].params[0].chainId, '0x38');
  env.browser.listeners.disconnect();
  assert.equal(env.state.address, null);
});

test('Swap WalletConnect uses the QR provider and clears it on disconnect', async () => {
  const env = swapHarness();
  env.choice.value = 'walletconnect';
  await env.connect();
  assert.deepEqual(env.browser.calls, []);
  assert.deepEqual(env.mobile.calls, ['connect', 'eth_accounts', 'eth_chainId']);
  assert.equal(env.state.address, '0xmobile');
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

test('browser selection uses window.ethereum instead of another provider', async () => {
  for (const createHarness of [miningHarness, swapHarness]) {
    const env = createHarness();
    env.choice.value = 'browser';
    await env.connect();
    assert.equal(env.browser.calls[0], 'eth_requestAccounts');
    assert.deepEqual(env.mobile.calls, []);
  }
});

test('all wallet dialogs include copy guidance and load the updated helper', () => {
  for (const name of ['index', 'swap', 'trade', 'mining']) {
    const html = page(name);
    assert.match(html, /wallet-choice\.js\?v=6/);
    assert.match(html, /value="browser">Trust Wallet \/ Browser Wallet \(เชื่อมต่อทันที\)<\/button>\s*<button value="trust">เปิดผ่านแอป Trust Wallet \(สำหรับมือถือ\)/);
    assert.match(html, /value="trust">เปิดผ่านแอป Trust Wallet \(สำหรับมือถือ\)<\/button>\s*<button value="walletconnect">WalletConnect \(QR Code\)/);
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

test('Mining signs UTF-8 hex followed by the wallet address only after a click', async () => {
  const env = miningHarness();
  env.choice.value = 'browser';
  assert.equal(await env.connect(), true);
  assert.equal(await env.retry(), true);
  const sign = env.browser.requests.find((request) => request.method === 'personal_sign');
  assert.deepEqual(Array.from(sign.params), ['0x' + Buffer.from('ยืนยัน', 'utf8').toString('hex'), '0xbrowser']);
});

test('Mining retries a rejected signature using a fresh challenge without reconnecting', async () => {
  const env = miningHarness();
  env.choice.value = 'browser';
  const request = env.browser.request;
  let rejected = false;
  env.browser.request = async (args) => {
    if(args.method === 'personal_sign' && !rejected){ rejected = true; throw new Error('rejected'); }
    return request(args);
  };
  assert.equal(await env.connect(), true);
  assert.equal(await env.retry(), false);
  assert.equal(env.byId('signVerifyBtn').hidden, false);
  assert.equal(env.byId('signVerifyBtn').textContent, 'กดเซ็นชื่อยืนยันอีกครั้ง (Sign to Verify)');
  const retry = env.retry();
  assert.equal(env.browser.calls.at(-1), 'personal_sign');
  assert.equal(await retry, true);
  assert.equal(env.challengeCount(), 3);
  assert.deepEqual(env.verifiedChallenges, ['challenge2']);
  assert.equal(env.browser.calls.filter((method) => method === 'eth_requestAccounts').length, 1);
  assert.equal(env.byId('signVerifyBtn').hidden, true);
});

test('Mining ignores a signature that resolves after wallet disconnection', async () => {
  const env = miningHarness();
  env.choice.value = 'browser';
  const request = env.browser.request;
  let resolveSignature;
  let signingStarted;
  const started = new Promise((resolve) => { signingStarted = resolve; });
  env.browser.request = async (args) => {
    if(args.method === 'personal_sign'){
      signingStarted();
      return new Promise((resolve) => { resolveSignature = resolve; });
    }
    return request(args);
  };
  await env.connect();
  const connecting = env.retry();
  await started;
  env.browser.listeners.disconnect();
  resolveSignature('signature');
  assert.equal(await connecting, false);
  assert.equal(env.state.sessionToken, '');
  assert.equal(env.byId('signVerifyBtn').hidden, true);
});

test('Mining retry supersedes an unresolved signature without allowing it to authenticate', async () => {
  const env = miningHarness();
  env.choice.value = 'browser';
  const request = env.browser.request;
  let resolveFirst;
  let signingStarted;
  let signs = 0;
  const started = new Promise((resolve) => { signingStarted = resolve; });
  env.browser.request = async (args) => {
    if(args.method === 'personal_sign' && ++signs === 1){
      signingStarted();
      return new Promise((resolve) => { resolveFirst = resolve; });
    }
    return request(args);
  };
  await env.connect();
  const connecting = env.retry();
  await started;
  await new Promise(setImmediate);
  assert.equal(await env.retry(), true);
  assert.equal(env.challengeCount(), 3);
  resolveFirst('old-signature');
  assert.equal(await connecting, false);
  assert.equal(env.state.sessionToken, 'token');
  assert.equal(env.byId('signVerifyBtn').hidden, true);
});

test('Mining connection does not request a signature automatically', async () => {
  const env = miningHarness();
  env.choice.value = 'browser';
  assert.equal(await env.connect(), true);
  assert.equal(env.browser.calls.includes('personal_sign'), false);
  assert.equal(env.byId('signVerifyBtn').hidden, false);
  assert.equal(env.state.sessionToken, '');
  const signing = env.retry();
  assert.equal(env.browser.calls.at(-1), 'personal_sign');
  assert.equal(await signing, true);
});

test('homepage WalletConnect connects its QR provider instead of the browser wallet', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'wallet-choice.js'), 'utf8');
  const browser = wallet('0xbrowser');
  const mobile = wallet('0x1234567890123456789012345678901234567890');
  const button = { textContent: '', addEventListener(name, callback) { this[name] = callback; } };
  const dialog = { returnValue: '', showModal() {}, addEventListener(name, callback) { this[name] = callback; } };
  const status = { textContent: '' };
  const nodes = { homeWalletBtn: button, walletSelection: dialog, homeWalletStatus: status };
  const context = {
    navigator: { userAgent: 'desktop' },
    window: { ethereum: browser, addEventListener() {} },
    document: { addEventListener() {}, getElementById: (id) => nodes[id] },
  };
  vm.runInNewContext(source, context);
  context.window.OBZWalletChoice.getWalletConnectProvider = async () => mobile;
  button.click();
  dialog.returnValue = 'walletconnect';
  await dialog.close();
  assert.deepEqual(browser.calls, []);
  assert.deepEqual(mobile.calls, ['connect', 'eth_accounts', 'eth_chainId']);
  assert.equal(button.textContent, '0x1234...7890');
  mobile.listeners.disconnect();
  assert.equal(button.textContent, 'Connect Wallet');
});

test('a late WalletConnect approval cannot replace a newer browser connection', async () => {
  const env = swapHarness();
  let resolveConnect;
  let started;
  const connecting = new Promise((resolve) => { started = resolve; });
  env.mobile.connect = () => { started(); return new Promise((resolve) => { resolveConnect = resolve; }); };
  env.choice.value = 'walletconnect';
  const oldConnection = env.connect();
  await connecting;
  env.choice.value = 'browser';
  await env.connect();
  resolveConnect();
  await oldConnection;
  assert.equal(env.state.address, '0xbrowser');
  assert.equal(env.state.rawProvider, env.browser);
});

test('WalletConnect rejects a non-BSC chain on Swap and Mining', async () => {
  for (const createHarness of [swapHarness, miningHarness]) {
    const env = createHarness();
    const request = env.mobile.request;
    env.mobile.request = (args) => args.method === 'eth_chainId' ? Promise.resolve('0x1') : request(args);
    env.choice.value = 'walletconnect';
    await env.connect();
    assert.ok(!env.state.address && !env.state.wallet);
    assert.equal(env.mobile.calls.includes('personal_sign'), false);
  }
});

test('WalletConnect accepts decimal and hexadecimal BSC chain IDs on Mining and Swap', async () => {
  for (const chain of [56, '56', '0x38', '0X38']) {
    for (const createHarness of [miningHarness, swapHarness]) {
      const env = createHarness();
      const request = env.mobile.request;
      env.mobile.request = (args) => args.method === 'eth_chainId' ? Promise.resolve(chain) : request(args);
      env.choice.value = 'walletconnect';
      await env.connect();
      if (createHarness === miningHarness) {
        assert.equal(env.byId('signVerifyBtn').hidden, false);
        assert.equal(await env.retry(), true);
        assert.equal(env.mobile.requests.at(-1).method, 'personal_sign');
      } else {
        assert.equal(env.state.address, '0xmobile');
      }
    }
  }
  const isBscMainnet = walletChoiceHelper();
  for (const chain of [null, undefined, '', 1, '1', '0x1', '56abc']) assert.equal(isBscMainnet(chain), false);
});

test('Mining network check accepts numeric and decimal BSC chain IDs', async () => {
  for (const chain of [56, '56', '0x38']) {
    const env = miningHarness();
    const methods = [];
    await env.ensureBsc({ request: async ({ method }) => { methods.push(method); return chain; } });
    assert.deepEqual(methods, ['eth_chainId']);
  }
});

test('homepage WalletConnect accepts numeric BSC chain ID', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'wallet-choice.js'), 'utf8');
  const mobile = wallet('0x1234567890123456789012345678901234567890');
  const request = mobile.request;
  mobile.request = (args) => args.method === 'eth_chainId' ? Promise.resolve(56) : request(args);
  const button = { textContent: '', addEventListener(name, callback) { this[name] = callback; } };
  const dialog = { returnValue: '', showModal() {}, addEventListener(name, callback) { this[name] = callback; } };
  const status = { textContent: '' };
  const nodes = { homeWalletBtn: button, walletSelection: dialog, homeWalletStatus: status };
  const context = {
    navigator: { userAgent: 'desktop' },
    window: { addEventListener() {} },
    document: { addEventListener() {}, getElementById: (id) => nodes[id] },
  };
  vm.runInNewContext(source, context);
  context.window.OBZWalletChoice.getWalletConnectProvider = async () => mobile;
  button.click();
  dialog.returnValue = 'walletconnect';
  await dialog.close();
  assert.equal(button.textContent, '0x1234...7890');
  assert.equal(status.textContent, '');
});

test('Mining clears pending authentication when the chain check fails', async () => {
  const env = miningHarness();
  const request = env.mobile.request;
  env.mobile.request = (args) => args.method === 'eth_chainId' ? Promise.reject(new Error('chain unavailable')) : request(args);
  env.choice.value = 'walletconnect';
  assert.equal(await env.connect(), false);
  assert.equal(env.byId('signVerifyBtn').hidden, true);
  assert.equal(env.byId('mineHint').textContent, 'chain unavailable');
  assert.equal(env.retry(), undefined);
});