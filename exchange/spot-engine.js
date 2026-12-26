const CFG = window.OBZ_CONFIG;
const SWAP_ROUTER = CFG.feeRouterV2 || '';
const $ = (id) => document.getElementById(id);

let ethers;
async function E() { return ethers || (ethers = await import('https://esm.sh/ethers@6.13.2?bundle')); }

const TOKENS = Object.fromEntries(window.OBZ_SWAP_ASSETS.map((token) => [token.symbol, token]));
const WBNB = CFG.wbnb;

const ERC20_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
];
const ROUTER_ABI = [
  'function legacyRouter() view returns (address)',
  'function paused() view returns (bool)',
  'function quoteSwap(uint256 amountIn, address[] path) view returns (uint256 feeAmount, uint256 amountInNet, uint256 expectedOut, uint256 usdtValue)',
  'function getQuota(address user) view returns (uint256 used, uint256 remaining, uint256 limit, uint256 resetsAt)',
  'function swapExactTokensForTokensWithFee(uint256 amountIn, uint256 amountOutMin, address[] path, uint256 deadline)',
  'function swapExactETHForTokensWithFee(uint256 amountOutMin, address[] path, uint256 deadline) payable',
  'function swapExactTokensForETHWithFee(uint256 amountIn, uint256 amountOutMin, address[] path, uint256 deadline)',
];
const LEGACY_ABI = ['function paused() view returns (bool)'];

const state = {
  provider: null, signer: null, address: null, wcProvider: null, rawProvider: null,
  from: 'BNB', to: 'USDT', quote: null, quotePath: null, timer: null, migrationReady: false,
};

const readProvider = () => new (ethers.providers ?? ethers).JsonRpcProvider(CFG.rpcUrl);

function setStatus(msg, cls) { const el = $('statusText'); el.textContent = msg || ''; el.className = 'status ' + (cls || ''); }
function setTransactionStatus(msg, hash, label, cls) {
  setStatus(msg + ' ', cls);
  const link = document.createElement('a');
  link.href = CFG.explorer + '/tx/' + hash;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = label;
  $('statusText').appendChild(link);
}
function short(a) { return a ? a.slice(0, 6) + '...' + a.slice(-4) : ''; }
function fmt(n, d = 4) { return Number(n).toLocaleString('en-US', { maximumFractionDigits: d }); }

// ── Token dropdowns ─────────────────────────────────────────────────────────
function renderTokenBtn(elId, sym) {
  const t = TOKENS[sym];
  if (document.body.dataset.view === 'trade') { $(elId).textContent = t.symbol; return; }
  $(elId).innerHTML = `${t.icon ? `<img src="${t.icon}" alt=""/>` : ''} ${t.symbol} ▾`;
}
function buildMenu(menuId, btnId, current, onPick) {
  const menu = $(menuId);
  menu.innerHTML = '';
  Object.keys(TOKENS).forEach((sym) => {
    if (sym === current) return;
    const b = document.createElement('button');
    b.innerHTML = `${TOKENS[sym].icon ? `<img src="${TOKENS[sym].icon}" alt=""/>` : ''} ${sym}`;
    b.onclick = () => { menu.classList.remove('open'); onPick(sym); };
    menu.appendChild(b);
  });
  $(btnId).onclick = (e) => { e.stopPropagation(); menu.classList.toggle('open'); };
}
document.addEventListener('click', () => document.querySelectorAll('.menu').forEach((m) => m.classList.remove('open')));

function applyPairFromUrl() {
  const p = new URLSearchParams(location.search).get('pair');
  if (!p) return;
  const [f, t] = p.toUpperCase().split('-');
  if (TOKENS[f] && TOKENS[t] && f !== t) { state.from = f; state.to = t; }
}

function refreshPairUI() {
  renderTokenBtn('fromTokenBtn', state.from);
  renderTokenBtn('toTokenBtn', state.to);
  const twtNotice = $('twtNotice');
  if (twtNotice) twtNotice.hidden = state.from !== 'TWT' && state.to !== 'TWT';
  buildMenu('fromMenu', 'fromTokenBtn', state.from, (s) => { state.from = s; if (state.to === s) state.to = state.from === 'BNB' ? 'USDT' : 'BNB'; refreshPairUI(); clearAndRefreshBalances(); onAmountChange(); });
  buildMenu('toMenu', 'toTokenBtn', state.to, (s) => { state.to = s; if (state.from === s) state.from = state.to === 'BNB' ? 'USDT' : 'BNB'; refreshPairUI(); clearAndRefreshBalances(); onAmountChange(); });
}

// ── Wallet ──────────────────────────────────────────────────────────────────
async function getWalletConnectProvider() {
  if (!CFG.walletConnectProjectId) throw new Error('WalletConnect project ID is not configured');
  const { EthereumProvider } = await import('https://esm.sh/@walletconnect/ethereum-provider@2.17.0?bundle');
  return EthereumProvider.init({
    projectId: CFG.walletConnectProjectId,
    chains: [CFG.chainId],
    showQrModal: true,
    methods: ['eth_sendTransaction', 'personal_sign'],
    metadata: {
      name: 'OBZ Exchange', description: 'OBZ Swap', url: 'https://obzexchange.com',
      icons: ['https://raw.githubusercontent.com/obitza2565/ObitZa/main/exchange/obz-token.png'],
    },
  });
}

async function ensureChain(provider) {
  const hex = '0x' + CFG.chainId.toString(16);
  if ((await provider.request({ method: 'eth_chainId' })).toLowerCase() === hex) return;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
  } catch (e) {
    if (e && e.code === 4902) {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: hex, chainName: CFG.chainName, rpcUrls: [CFG.rpcUrl],
          nativeCurrency: CFG.nativeCurrency, blockExplorerUrls: [CFG.explorer],
        }],
      });
    } else { throw e; }
  }
}

async function connectWallet() {
  try {
    const dialog = $('walletSelection');
    dialog.returnValue = '';
    const selection = await new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
      dialog.showModal();
    });
    if (!selection) return;
    setStatus('Connecting wallet...');
    let raw;
    let accounts;
    if (selection === 'trust') {
      raw = window.OBZWalletChoice.trustProvider();
      if (!raw) throw new Error('Trust Wallet browser provider not available');
      accounts = await raw.request({ method: 'eth_requestAccounts' });
    } else if (selection === 'walletconnect') {
      setStatus('Opening WalletConnect...');
      state.wcProvider = await getWalletConnectProvider();
      await state.wcProvider.connect();
      raw = state.wcProvider;
      accounts = await raw.request({ method: 'eth_accounts' });
    } else {
      raw = window.OBZWalletChoice.injectedProvider();
      if (!raw) throw new Error('Browser Wallet not found; choose Trust Wallet instead');
      accounts = await raw.request({ method: 'eth_requestAccounts' });
    }
    if (!Array.isArray(accounts) || !accounts[0]) throw new Error('No wallet account was authorized');
    await ensureChain(raw);
    const E6 = await E();
    state.provider = new E6.BrowserProvider(raw);
    state.signer = await state.provider.getSigner(accounts[0]);
    state.address = await state.signer.getAddress();
    state.rawProvider = raw;
    if (raw.on) {
      const invalidate = () => {
        if (state.rawProvider !== raw) return;
        state.provider = null; state.signer = null; state.address = null; state.rawProvider = null; state.quote = null; state.quotePath = null;
        state.quoteRequest = (state.quoteRequest || 0) + 1;
        $('walletBtn').textContent = 'Connect Wallet';
        $('walletBtn').classList.remove('connected');
        $('approveBtn').style.display = 'none';
        $('fromBal').textContent = '-'; $('toBal').textContent = '-';
        updateSwapButtonState();
        setStatus('Wallet changed or disconnected. Connect again.');
      };
      raw.on('accountsChanged', invalidate);
      raw.on('chainChanged', invalidate);
      raw.on('disconnect', invalidate);
    }
    $('walletBtn').textContent = '✅ ' + short(state.address);
    $('walletBtn').classList.add('connected');
    setStatus('');
    updateSwapButtonState();
    await refreshBalances();
    await refreshQuota();
  } catch (err) {
    setStatus('Wallet connection failed: ' + (err.message || err), 'err');
  }
}

// ── Balances / quota / quote ────────────────────────────────────────────────
async function balanceOf(sym, address = state.address, provider = state.provider) {
  const E6 = await E();
  if (!address) return null;
  if (sym === 'BNB') return E6.formatEther(await provider.getBalance(address));
  const c = new E6.Contract(TOKENS[sym].address, ERC20_ABI, readProvider());
  return E6.formatUnits(await c.balanceOf(address), TOKENS[sym].decimals);
}

let balanceRequest = 0;
async function refreshBalances() {
  const request = ++balanceRequest;
  const { address, provider, from, to } = state;
  if (!address || !provider) return;
  const balances = await Promise.allSettled([balanceOf(from, address, provider), balanceOf(to, address, provider)]);
  if (request !== balanceRequest || state.address !== address || state.provider !== provider || state.from !== from || state.to !== to) return;
  $('fromBal').textContent = balances[0].status === 'fulfilled' ? fmt(balances[0].value) : '-';
  $('toBal').textContent = balances[1].status === 'fulfilled' ? fmt(balances[1].value) : '-';
}

function clearAndRefreshBalances() {
  $('fromBal').textContent = '-'; $('toBal').textContent = '-';
  refreshBalances();
}

async function refreshQuota() {
  if (!SWAP_ROUTER || !state.address) return;
  try {
    const E6 = await E();
    const router = new E6.Contract(SWAP_ROUTER, ROUTER_ABI, readProvider());
    const q = await router.getQuota(state.address);
    const used = Number(E6.formatEther(q.used));
    const limit = Number(E6.formatEther(q.limit));
    const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
    $('quotaUsed').textContent = used.toFixed(2);
    $('quotaLimit').textContent = fmt(limit, 0);
    $('quotaFill').style.width = pct + '%';
    $('quotaFill').classList.toggle('full', pct >= 100);
    $('quotaLock').classList.toggle('show', q.remaining === 0n);
    const secs = Number(q.resetsAt) - Math.floor(Date.now() / 1000);
    if (secs > 0) {
      const h = String(Math.floor(secs / 3600)).padStart(2, '0');
      const m = String(Math.floor((secs % 3600) / 60)).padStart(2, '0');
      $('quotaReset').textContent = `${h}:${m} hr`;
    }
  } catch (_) { /* quota read fails silently until contract deployed */ }
}

async function refreshMigrationStatus() {
  if (!SWAP_ROUTER) return false;
  const request = state.migrationRequest = (state.migrationRequest || 0) + 1;
  let ready = false;
  try {
    const E6 = await E();
    const provider = readProvider();
    const router = new E6.Contract(SWAP_ROUTER, ROUTER_ABI, provider);
    const [legacyAddress, routerPaused] = await Promise.all([router.legacyRouter(), router.paused()]);
    const legacy = new E6.Contract(legacyAddress, LEGACY_ABI, provider);
    ready = !routerPaused && await legacy.paused();
  } catch (_) { ready = false; }
  if (request !== state.migrationRequest) return state.migrationReady;
  state.migrationReady = ready;
  if (!ready) $('approveBtn').style.display = 'none';
  updateSwapButtonState();
  return ready;
}

function buildPaths(from, to) {
  const a = from === 'BNB' ? WBNB : TOKENS[from].address;
  const b = to === 'BNB' ? WBNB : TOKENS[to].address;
  const paths = [[a, b]];
  for (const middle of [WBNB, TOKENS.USDT.address]) {
    if (middle.toLowerCase() !== a.toLowerCase() && middle.toLowerCase() !== b.toLowerCase()) paths.push([a, middle, b]);
  }
  return paths;
}

async function onAmountChange() {
  const request = state.quoteRequest = (state.quoteRequest || 0) + 1;
  state.quote = null;
  state.quotePath = null;
  $('amountOut').value = '';
  $('rateText').textContent = '-'; $('feeText').textContent = '-'; $('minText').textContent = '-'; $('routeText').textContent = '-';
  const raw = $('amountIn').value;
  const { from, to } = state;
  const isCurrent = () => state.quoteRequest === request && state.from === from && state.to === to && $('amountIn').value === raw;
  const swapBtn = $('swapBtn');
  swapBtn.disabled = true;
  if (!raw || Number(raw) <= 0 || !SWAP_ROUTER) { updateSwapButtonState(); return; }

  try {
    const E6 = await E();
    const amountIn = E6.parseUnits(raw, TOKENS[from].decimals);
    const router = new E6.Contract(SWAP_ROUTER, ROUTER_ABI, readProvider());
    const paths = buildPaths(from, to);
    const results = await Promise.allSettled(paths.map((path) => router.quoteSwap(amountIn, path)));
    if (!isCurrent()) return;
    const available = results.flatMap((result, index) => result.status === 'fulfilled' && result.value.expectedOut > 0n ? [{ quote: result.value, path: paths[index] }] : []);
    if (!available.length) throw new Error('No available route');
    const best = available.reduce((current, option) => option.quote.expectedOut > current.quote.expectedOut ? option : current);
    const q = best.quote;
    state.quote = q;
    state.quotePath = best.path;

    const outNum = Number(E6.formatUnits(q.expectedOut, TOKENS[to].decimals));
    const inNum = Number(raw);
    $('amountOut').value = outNum.toFixed(6);
    $('rateText').textContent = `1 ${from} ≈ ${fmt(outNum / inNum, 6)} ${to}`;
    $('feeText').textContent = `${fmt(E6.formatUnits(q.feeAmount, TOKENS[from].decimals), 6)} ${from} → platform wallet`;
    $('minText').textContent = `${(outNum * 0.995).toFixed(6)} ${to}`;
    $('routeText').textContent = [from, ...best.path.slice(1, -1).map((token) => token.toLowerCase() === WBNB.toLowerCase() ? 'WBNB' : 'USDT'), to].join(' → ');

    updateSwapButtonState();
    await maybeShowApprove();
  } catch (err) {
    if (!isCurrent()) return;
    setStatus('Unable to get a price quote — oracle data or pool liquidity may be unavailable (' + (err.shortMessage || err.message || err) + ')', 'err');
  }
}

function updateSwapButtonState() {
  const swapBtn = $('swapBtn');
  const locked = $('quotaLock').classList.contains('show');
  if (!SWAP_ROUTER) { swapBtn.disabled = true; swapBtn.textContent = '⏳ Waiting for V2 router'; return; }
  if (!state.migrationReady) { swapBtn.disabled = true; swapBtn.textContent = 'Waiting for router migration'; return; }
  if (!state.address) { swapBtn.disabled = false; swapBtn.textContent = '🔗 Connect wallet to Swap'; return; }
  if (locked) { swapBtn.disabled = true; swapBtn.textContent = '🔒 Daily quota locked'; return; }
  if (!state.quote) { swapBtn.disabled = true; swapBtn.textContent = 'Swap'; return; }
  swapBtn.disabled = false;
  swapBtn.textContent = state.spotSide ? `${state.spotSide === 'buy' ? 'Buy' : 'Sell'} ${state.spotBase}` : `🔁 Swap ${state.from} → ${state.to}`;
}

async function maybeShowApprove() {
  const btn = $('approveBtn');
  btn.style.display = 'none';
  if (!state.migrationReady || !state.address || !state.quote || state.from === 'BNB') return;
  const { address, provider, from, quote } = state;
  const raw = $('amountIn').value;
  const isCurrent = () => state.migrationReady && state.address === address && state.provider === provider && state.from === from && state.quote === quote && $('amountIn').value === raw;
  const E6 = await E();
  if (!isCurrent()) return;
  const token = new E6.Contract(TOKENS[from].address, ERC20_ABI, provider);
  const need = E6.parseUnits(raw || '0', TOKENS[from].decimals);
  const allowance = await token.allowance(address, SWAP_ROUTER);
  if (!isCurrent()) return;
  if (allowance < need) {
    btn.style.display = 'block';
    $('approveToken').textContent = from;
    btn.disabled = false;
  }
}

$('approveBtn').onclick = async () => {
  if (!state.address || !state.signer || !state.quote || state.from === 'BNB') return;
  const { address, signer, from, quote } = state;
  const raw = $('amountIn').value;
  if (!await refreshMigrationStatus()) return;
  if (state.address !== address || state.signer !== signer || state.from !== from || state.quote !== quote || $('amountIn').value !== raw) return;
  try {
    const E6 = await E();
    if (state.address !== address || state.signer !== signer || state.from !== from || state.quote !== quote || $('amountIn').value !== raw) return;
    const token = new E6.Contract(TOKENS[from].address, ERC20_ABI, signer);
    const amount = E6.parseUnits(raw, TOKENS[from].decimals);
    setStatus('Approving ' + from + '...');
    $('approveBtn').disabled = true;
    const tx = await token.approve(SWAP_ROUTER, amount);
    await tx.wait();
    setStatus('✅ Approved', 'ok');
    await maybeShowApprove();
  } catch (err) {
    setStatus('Approve failed: ' + (err.shortMessage || err.message || err), 'err');
    $('approveBtn').disabled = false;
  }
};

// ── Swap ────────────────────────────────────────────────────────────────────
$('swapBtn').onclick = async () => {
  if (!state.address) { await connectWallet(); return; }
  if (!state.quote || !state.quotePath) return;
  const { address, signer, from, to, quote, quotePath } = state;
  const raw = $('amountIn').value;
  if (!await refreshMigrationStatus()) return;
  if (state.address !== address || state.signer !== signer || state.from !== from || state.to !== to || state.quote !== quote || state.quotePath !== quotePath || $('amountIn').value !== raw) return;
  try {
    const E6 = await E();
    const router = new E6.Contract(SWAP_ROUTER, ROUTER_ABI, state.signer);
    const path = state.quotePath.slice();
    const deadline = Math.floor(Date.now() / 1000) + 1800;
    const minOut = (state.quote.expectedOut * 995n) / 1000n;
    const amountIn = E6.parseUnits($('amountIn').value, TOKENS[state.from].decimals);

    setStatus('Please confirm in your wallet...');
    $('swapBtn').disabled = true;

    let tx;
    if (state.from === 'BNB') {
      tx = await router.swapExactETHForTokensWithFee(minOut, path, deadline, { value: amountIn });
    } else if (state.to === 'BNB') {
      tx = await router.swapExactTokensForETHWithFee(amountIn, minOut, path, deadline);
    } else {
      tx = await router.swapExactTokensForTokensWithFee(amountIn, minOut, path, deadline);
    }
    setTransactionStatus('Confirming on-chain...', tx.hash, 'View TX');
    await tx.wait();
    setTransactionStatus('✅ Swap successful!', tx.hash, short(tx.hash), 'ok');
    $('amountIn').value = '';
    await onAmountChange();
    await refreshBalances();
    await refreshQuota();
  } catch (err) {
    const msg = err.shortMessage || err.message || String(err);
    if (String(msg).includes('daily swap limit')) {
      setStatus('🔒 Daily quota locked: you have reached the 10 USDT limit today', 'err');
    } else {
      setStatus('Swap failed: ' + msg, 'err');
    }
    updateSwapButtonState();
  }
};

$('flipBtn').onclick = () => {
  const f = state.from; state.from = state.to; state.to = f;
  const balance = $('fromBal').textContent; $('fromBal').textContent = $('toBal').textContent; $('toBal').textContent = balance;
  refreshPairUI();
  refreshBalances();
  const v = $('amountIn').value;
  $('amountIn').value = $('amountOut').value || '';
  onAmountChange();
};
$('amountIn').addEventListener('input', () => {
  state.quote = null;
  state.quotePath = null;
  state.quoteRequest = (state.quoteRequest || 0) + 1;
  $('amountOut').value = '';
  $('routeText').textContent = '-';
  $('approveBtn').style.display = 'none';
  updateSwapButtonState();
  clearTimeout(state.timer);
  state.timer = setTimeout(onAmountChange, 350);
});
$('maxBtn').onclick = async () => {
  const bal = await balanceOf(state.from);
  if (bal) { $('amountIn').value = bal; onAmountChange(); }
};
$('walletBtn').onclick = connectWallet;

async function applyBalanceFraction(percent) {
  if (!state.address || !state.provider) { setStatus('Connect your wallet first.', 'err'); return; }
  if (![25, 50, 75, 100].includes(percent)) return;
  const { address, provider, from } = state;
  try {
    const balance = await balanceOf(from, address, provider);
    const E6 = await E();
    if (state.address !== address || state.provider !== provider || state.from !== from) return;
    const units = E6.parseUnits(balance, TOKENS[from].decimals);
    $('amountIn').value = E6.formatUnits(units * BigInt(percent) / 100n, TOKENS[from].decimals);
    $('amountIn').dispatchEvent(new Event('input', { bubbles: true }));
  } catch (error) {
    setStatus('Unable to read wallet balance: ' + (error.shortMessage || error.message || error), 'err');
  }
}

function buildSpotPairs(assets) {
  const pairs = assets.filter((asset) => asset.symbol !== 'USDT').map((asset) => ({ base: asset.symbol, quote: 'USDT' }));
  pairs.splice(1, 0, { base: 'OBZ', quote: 'BNB' });
  if (assets.some((asset) => asset.symbol === 'TWT') && assets.some((asset) => asset.symbol === 'OBZ')) pairs.push({ base: 'TWT', quote: 'OBZ' });
  return pairs;
}

function findSpotSelection(pairs, from, to) {
  const buy = pairs.find((pair) => pair.quote === from && pair.base === to);
  if (buy) return { pair: buy, side: 'buy' };
  const sell = pairs.find((pair) => pair.base === from && pair.quote === to);
  return sell ? { pair: sell, side: 'sell' } : null;
}

async function twtMarketReference(pair, E6, provider) {
  if (pair.base !== 'TWT' || !['USDT', 'OBZ'].includes(pair.quote) || !CFG.pancakeRouter) return null;
  const path = [TOKENS.TWT.address, WBNB, TOKENS.USDT.address];
  if (pair.quote === 'OBZ') path.push(TOKENS.OBZ.address);
  const router = new E6.Contract(CFG.pancakeRouter, ['function getAmountsOut(uint256,address[]) view returns (uint256[])'], provider);
  const amounts = await router.getAmountsOut(E6.parseUnits('1', TOKENS.TWT.decimals), path);
  const output = amounts[amounts.length - 1];
  return output > 0n ? output : null;
}

function initSpotTrade() {
  const pairs = buildSpotPairs(window.OBZ_SWAP_ASSETS);
  const rows = new Map();
  let selected = { base: 'OBZ', quote: 'USDT' };
  let side = 'buy';
  let marketRequest = 0;
  let watchlistRequest = 0;

  function choosePair(pair, nextSide = side) {
    selected = pair;
    side = nextSide;
    state.spotSide = side;
    state.spotBase = pair.base;
    state.from = side === 'buy' ? pair.quote : pair.base;
    state.to = side === 'buy' ? pair.base : pair.quote;
    $('marketPair').textContent = `${pair.base} / ${pair.quote}`;
    $('marketSubtitle').textContent = `${pair.base} / ${pair.quote}`;
    $('spendSymbol').textContent = state.from;
    $('receiveSymbol').textContent = state.to;
    $('buyTab').classList.toggle('active', side === 'buy');
    $('sellTab').classList.toggle('active', side === 'sell');
    $('buyTab').setAttribute('aria-selected', String(side === 'buy'));
    $('sellTab').setAttribute('aria-selected', String(side === 'sell'));
    for (const [key, row] of rows) row.classList.toggle('active', key === `${pair.base}/${pair.quote}`);
    $('amountIn').value = '';
    $('approveBtn').style.display = 'none';
    refreshPairUI();
    clearAndRefreshBalances();
    onAmountChange();
    renderSelectedMarket();
  }

  for (const pair of pairs) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'market-row';
    const name = document.createElement('span');
    name.className = 'market-name';
    const asset = TOKENS[pair.base];
    if (asset.icon) {
      const icon = document.createElement('img');
      icon.src = asset.icon;
      icon.alt = '';
      name.appendChild(icon);
    }
    const label = document.createElement('span');
    label.textContent = `${pair.base}/${pair.quote}`;
    name.appendChild(label);
    const price = document.createElement('span');
    price.className = 'market-estimate';
    price.textContent = '—';
    row.append(name, price);
    row.addEventListener('click', () => choosePair(pair));
    $('marketList').appendChild(row);
    rows.set(`${pair.base}/${pair.quote}`, row);
  }

  async function renderSelectedMarket() {
    const request = ++marketRequest;
    const pair = selected;
    $('marketPrice').textContent = '—';
    $('marketUnit').textContent = 'Estimated output for 1 unit, after platform fee';
    $('marketRoutes').replaceChildren();
    try {
      const E6 = await E();
      const provider = readProvider();
      const router = SWAP_ROUTER ? new E6.Contract(SWAP_ROUTER, ROUTER_ABI, provider) : null;
      const paths = router ? buildPaths(pair.base, pair.quote) : [];
      const amount = E6.parseUnits('1', TOKENS[pair.base].decimals);
      const [results, reference] = await Promise.all([
        Promise.allSettled(paths.map((path) => router.quoteSwap(amount, path))),
        twtMarketReference(pair, E6, provider).catch(() => null),
      ]);
      if (request !== marketRequest) return;
      let best = 0n;
      results.forEach((result, index) => {
        const path = paths[index];
        const row = document.createElement('div');
        row.className = 'route-row';
        const label = document.createElement('span');
        label.textContent = [pair.base, ...path.slice(1, -1).map((token) => token.toLowerCase() === WBNB.toLowerCase() ? 'WBNB' : 'USDT'), pair.quote].join(' → ');
        const value = document.createElement('b');
        if (result.status === 'fulfilled' && result.value.expectedOut > 0n) {
          if (result.value.expectedOut > best) best = result.value.expectedOut;
          value.textContent = `${fmt(E6.formatUnits(result.value.expectedOut, TOKENS[pair.quote].decimals), 8)} ${pair.quote}`;
        } else value.textContent = 'Unavailable';
        row.append(label, value);
        $('marketRoutes').appendChild(row);
      });
      if (best > 0n) {
        const formatted = fmt(E6.formatUnits(best, TOKENS[pair.quote].decimals), 8);
        $('marketPrice').textContent = `${formatted} ${pair.quote}`;
      } else if (reference) {
        $('marketPrice').textContent = `≈ ${fmt(E6.formatUnits(reference, TOKENS[pair.quote].decimals), 8)} ${pair.quote}`;
        const path = pair.quote === 'OBZ' ? 'TWT → WBNB → USDT → OBZ' : 'TWT → WBNB → USDT';
        $('marketUnit').textContent = `PancakeSwap reference (${path}); includes pool fees and price impact, excludes platform fee, and is not executable`;
      } else {
        $('marketUnit').textContent = 'Executable quote unavailable';
      }
    } catch (_) {
      if (request === marketRequest) $('marketPrice').textContent = '—';
    }
  }

  async function refreshSpotWatchlist() {
    const request = ++watchlistRequest;
    try {
      const E6 = await E();
      const provider = readProvider();
      const router = SWAP_ROUTER ? new E6.Contract(SWAP_ROUTER, ROUTER_ABI, provider) : null;
      await Promise.all(pairs.map(async (pair) => {
        let value = null;
        let reference = false;
        try {
          if (pair.base === 'TWT') {
            value = await twtMarketReference(pair, E6, provider);
            reference = true;
          } else if (router) {
            const amount = E6.parseUnits('1', TOKENS[pair.base].decimals);
            const results = await Promise.allSettled(buildPaths(pair.base, pair.quote).map((path) => router.quoteSwap(amount, path)));
            value = results.reduce((best, result) => result.status === 'fulfilled' && result.value.expectedOut > best ? result.value.expectedOut : best, 0n);
          }
        } catch (_) { value = null; }
        if (request !== watchlistRequest) return;
        const price = rows.get(`${pair.base}/${pair.quote}`).querySelector('.market-estimate');
        price.textContent = value > 0n ? (reference ? '≈ ' : '') + fmt(E6.formatUnits(value, TOKENS[pair.quote].decimals), 8) + (reference ? '*' : '') : '—';
      }));
    } catch (_) {
      if (request === watchlistRequest) for (const row of rows.values()) row.querySelector('.market-estimate').textContent = '—';
    }
  }

  $('buyTab').addEventListener('click', () => choosePair(selected, 'buy'));
  $('sellTab').addEventListener('click', () => choosePair(selected, 'sell'));
  document.querySelectorAll('[data-percent]').forEach((button) => {
    button.addEventListener('click', () => applyBalanceFraction(Number(button.dataset.percent)));
  });
  const query = new URLSearchParams(location.search).get('pair');
  if (query && TOKENS[state.from] && TOKENS[state.to]) {
    const match = findSpotSelection(pairs, state.from, state.to);
    if (match) { selected = match.pair; side = match.side; }
  }
  choosePair(selected, side);
  refreshSpotWatchlist();
  setInterval(renderSelectedMarket, 30000);
  setInterval(refreshSpotWatchlist, 60000);
}

// ── Init ────────────────────────────────────────────────────────────────────
applyPairFromUrl();
refreshPairUI();
if (document.body.dataset.view === 'trade') initSpotTrade();
updateSwapButtonState();
if (!SWAP_ROUTER) {
  setStatus('⚠️ V2 router is not configured. Swaps are unavailable.', 'err');
}
refreshMigrationStatus().then((ready) => { if (ready) maybeShowApprove().catch(() => {}); });
setInterval(() => { refreshMigrationStatus().then((ready) => { if (ready) maybeShowApprove().catch(() => {}); }); }, 30000);
setInterval(() => { if (state.address) refreshQuota(); }, 30000);
