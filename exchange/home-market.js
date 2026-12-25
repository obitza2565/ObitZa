(function (root) {
  function buildQuotePaths(pair, tokens, wrappedBnb) {
    const from = pair.base === 'BNB' ? wrappedBnb : tokens[pair.base].address;
    const to = pair.quote === 'BNB' ? wrappedBnb : tokens[pair.quote].address;
    const paths = [[from, to]];
    for (const middle of [wrappedBnb, tokens.USDT.address]) {
      if (middle.toLowerCase() !== from.toLowerCase() && middle.toLowerCase() !== to.toLowerCase()) paths.push([from, middle, to]);
    }
    return paths;
  }

  async function bestQuote(router, amount, paths) {
    const results = await Promise.allSettled(paths.map((path) => router.quoteSwap(amount, path)));
    return results.reduce((best, result) => result.status === 'fulfilled' && result.value.expectedOut > best ? result.value.expectedOut : best, 0n);
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { buildQuotePaths, bestQuote };
  if (!root || !root.document) return;

  const document = root.document;
  const config = root.OBZ_CONFIG;
  const tokens = Object.fromEntries(root.OBZ_SWAP_ASSETS.map((asset) => [asset.symbol, asset]));
  const pairs = root.OBZ_SWAP_ASSETS.filter((asset) => asset.symbol !== 'USDT').map((asset) => ({ base: asset.symbol, quote: 'USDT' }));
  pairs.splice(1, 0, { base: 'OBZ', quote: 'BNB' });
  const rows = new Map();
  const language = document.getElementById('language');
  const marketRows = document.getElementById('marketRows');
  const marketSearch = document.getElementById('marketSearch');
  const quoteStatus = document.getElementById('quoteStatus');
  let quoteState = 'loading';
  let generation = 0;
  let ethersPromise;

  function statusText() {
    const texts = {
      loading: { en: 'Loading on-chain quotes...', th: 'กำลังโหลดราคาเสนอจากเชน...' },
      ready: { en: 'On-chain estimates update every 60 seconds.', th: 'ราคาเสนอจากเชนอัปเดตทุก 60 วินาที' },
      unavailable: { en: 'Quotes unavailable. Please try again later.', th: 'ไม่สามารถโหลดราคาเสนอได้ โปรดลองอีกครั้งภายหลัง' },
    };
    quoteStatus.textContent = texts[quoteState][language.value];
  }

  function applyLanguage() {
    const selected = language.value === 'th' ? 'th' : 'en';
    document.documentElement.lang = selected;
    document.querySelectorAll('[data-en][data-th]').forEach((element) => { element.textContent = element.dataset[selected]; });
    document.querySelectorAll('[data-placeholder-en][data-placeholder-th]').forEach((element) => {
      element.placeholder = selected === 'th' ? element.dataset.placeholderTh : element.dataset.placeholderEn;
      element.setAttribute('aria-label', element.placeholder);
    });
    statusText();
    try { root.localStorage.setItem('obzHomeLanguage', selected); } catch (_) {}
  }

  function createRow(pair) {
    const row = document.createElement('tr');
    row.dataset.market = `${pair.base}/${pair.quote}`;
    const market = document.createElement('td');
    const label = document.createElement('div');
    label.className = 'pair';
    const asset = tokens[pair.base];
    if (asset.icon) {
      const icon = document.createElement('img');
      icon.src = pair.base === 'OBZ' ? 'https://raw.githubusercontent.com/obitza2565/ObitZa/main/exchange/obz-token.png' : asset.icon;
      icon.alt = '';
      label.appendChild(icon);
    } else {
      const icon = document.createElement('span');
      icon.className = 'pair-icon';
      icon.textContent = pair.base.slice(0, 3);
      label.appendChild(icon);
    }
    const name = document.createElement('span');
    name.textContent = `${pair.base} / ${pair.quote}`;
    const sub = document.createElement('small');
    sub.textContent = pair.base === 'BNB' ? 'BNB' : 'BEP-20';
    name.appendChild(sub);
    label.appendChild(name);
    market.appendChild(label);
    const price = document.createElement('td');
    price.className = 'price';
    price.textContent = '—';
    const network = document.createElement('td');
    network.className = 'route-label';
    network.textContent = 'BNB Smart Chain';
    const actions = document.createElement('td');
    const actionWrap = document.createElement('div');
    actionWrap.className = 'market-actions';
    for (const [page, text] of [['trade', 'Trade'], ['swap', 'Swap']]) {
      const link = document.createElement('a');
      link.href = `${page}.html?pair=${encodeURIComponent(pair.quote + '-' + pair.base)}`;
      link.textContent = text;
      link.setAttribute('aria-label', `${text} ${pair.base}/${pair.quote}`);
      actionWrap.appendChild(link);
    }
    actions.appendChild(actionWrap);
    row.append(market, price, network, actions);
    marketRows.appendChild(row);
    rows.set(`${pair.base}/${pair.quote}`, { row, price });
  }

  function filterMarkets() {
    const query = marketSearch.value.trim().toUpperCase().replace(/\s/g, '');
    let visible = 0;
    rows.forEach(({ row }) => {
      row.hidden = !row.dataset.market.includes(query);
      if (!row.hidden) visible += 1;
    });
    document.getElementById('marketEmpty').hidden = visible > 0;
  }

  async function refreshQuotes() {
    const request = ++generation;
    rows.forEach(({ price }) => { price.textContent = '—'; });
    quoteState = 'loading';
    statusText();
    try {
      if (!config || !config.feeRouterV2 || !config.rpcUrl) throw new Error('Router unavailable');
      ethersPromise = ethersPromise || import('https://esm.sh/ethers@6.13.2?bundle');
      const ethers = await ethersPromise;
      const provider = new ethers.JsonRpcProvider(config.rpcUrl);
      const router = new ethers.Contract(config.feeRouterV2, ['function quoteSwap(uint256 amountIn, address[] path) view returns (uint256 feeAmount, uint256 amountInNet, uint256 expectedOut, uint256 usdtValue)'], provider);
      const quotes = await Promise.race([
        Promise.all(pairs.map(async (pair) => {
          const amount = ethers.parseUnits('1', tokens[pair.base].decimals);
          return bestQuote(router, amount, buildQuotePaths(pair, tokens, config.wbnb));
        })),
        new Promise((_, reject) => root.setTimeout(() => reject(new Error('Quote timeout')), 20000)),
      ]);
      if (request !== generation) return;
      let available = 0;
      pairs.forEach((pair, index) => {
        if (quotes[index] <= 0n) return;
        available += 1;
        const value = Number(ethers.formatUnits(quotes[index], tokens[pair.quote].decimals));
        rows.get(`${pair.base}/${pair.quote}`).price.textContent = `${value.toLocaleString('en-US', { maximumFractionDigits: 8 })} ${pair.quote}`;
      });
      quoteState = available ? 'ready' : 'unavailable';
    } catch (_) {
      if (request !== generation) return;
      ethersPromise = null;
      quoteState = 'unavailable';
    }
    statusText();
  }

  pairs.forEach(createRow);
  try { language.value = root.localStorage.getItem('obzHomeLanguage') === 'th' ? 'th' : 'en'; } catch (_) {}
  language.addEventListener('change', applyLanguage);
  marketSearch.addEventListener('input', filterMarkets);
  applyLanguage();
  refreshQuotes();
  root.setInterval(refreshQuotes, 60000);
})(typeof window !== 'undefined' ? window : null);