(function () {
  function isMobile() {
    return /Android|iPhone|iPad|iPod|Trust/i.test(navigator.userAgent || '') || !!(navigator.userAgentData && navigator.userAgentData.mobile);
  }

  function isBscMainnet(chainId) {
    return ['56', '0x38'].includes(String(chainId ?? '').toLowerCase());
  }

  function trustProvider() {
    if (!isMobile() || !window.ethereum) return null;
    return [window.ethereum, ...(window.ethereum.providers || [])].find((provider) => provider && provider.isTrust === true) || null;
  }

  function injectedProvider() {
    const root = window.ethereum;
    if (!root) return null;
    const trust = trustProvider();
    if (trust && typeof trust.request === 'function') return trust;
    return [root, ...(root.providers || [])].find((provider) => provider && typeof provider.request === 'function') || null;
  }

  async function getWalletConnectProvider() {
    const config = window.OBZ_CONFIG || {};
    if (!config.walletConnectProjectId) throw new Error('WalletConnect project ID is not configured');
    const { EthereumProvider } = await import('https://esm.sh/@walletconnect/ethereum-provider@2.17.0?bundle');
    return EthereumProvider.init({
      projectId: config.walletConnectProjectId,
      chains: [56],
      showQrModal: true,
      methods: ['eth_sendTransaction', 'personal_sign'],
      metadata: {
        name: 'OBZ Exchange', description: 'OBZ Exchange', url: 'https://obzexchange.com',
        icons: ['https://raw.githubusercontent.com/obitza2565/ObitZa/main/exchange/obz-token.png'],
      },
    });
  }

  let fallbackTimer = null;
  function cancelFallback() {
    if (fallbackTimer !== null) clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelFallback(); });
  window.addEventListener('pagehide', cancelFallback);
  const walletDialog = document.getElementById('walletSelection');
  if (walletDialog) walletDialog.addEventListener('close', cancelFallback);
  const copyButton = document.getElementById('trustCopy');
  if (copyButton) copyButton.addEventListener('click', async () => {
    cancelFallback();
    try {
      await navigator.clipboard.writeText(window.location.href);
      copyButton.textContent = 'คัดลอกแล้ว';
    } catch (_) {
      const input = document.getElementById('trustCopyUrl');
      input.value = window.location.href;
      input.hidden = false;
      input.focus();
      input.select();
    }
  });

  document.addEventListener('click', (event) => {
    const button = event.target.closest && event.target.closest('button[value="trust"]');
    if (!button) return;
    event.preventDefault();
    cancelFallback();
    const query = 'open_url?coin_id=20000714&url=' + encodeURIComponent(window.location.href);
    const fallbackUrl = 'https://link.trustwallet.com/' + query;
    fallbackTimer = setTimeout(() => {
      fallbackTimer = null;
      if (!document.hidden) window.location.assign(fallbackUrl);
    }, 1500);
    try { window.location.assign('trust://' + query); } catch (_) {}
  });

  window.OBZWalletChoice = { trustProvider, injectedProvider, getWalletConnectProvider, isBscMainnet };

  const homeButton = document.getElementById('homeWalletBtn');
  if (!homeButton) return;
  const dialog = document.getElementById('walletSelection');
  const status = document.getElementById('homeWalletStatus');
  let homeProvider = null;
  let homeGeneration = 0;
  homeButton.addEventListener('click', () => {
    dialog.returnValue = '';
    dialog.showModal();
  });
  dialog.addEventListener('close', async () => {
    const selection = dialog.returnValue;
    if (!selection) return;
    const generation = ++homeGeneration;
    try {
      let provider;
      let accounts;
      if (selection === 'walletconnect') {
        provider = await window.OBZWalletChoice.getWalletConnectProvider();
        await provider.connect();
        accounts = await provider.request({ method: 'eth_accounts' });
        if (!isBscMainnet(await provider.request({ method: 'eth_chainId' }))) throw new Error('WalletConnect must use BNB Smart Chain');
      } else if (selection === 'browser') {
        provider = window.ethereum;
        if (!provider) throw new Error('Wallet provider not found');
        accounts = await provider.request({ method: 'eth_requestAccounts' });
        await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x38' }] });
      } else return;
      if (generation !== homeGeneration) return;
      if (!accounts || !accounts[0]) throw new Error('No wallet account was authorized');
      const address = accounts[0];
      homeProvider = provider;
      homeButton.textContent = address.slice(0, 6) + '...' + address.slice(-4);
      status.textContent = '';
      if (provider.on) {
        const clear = () => {
          if (homeProvider !== provider) return;
          homeProvider = null;
          homeButton.textContent = 'Connect Wallet';
        };
        provider.on('accountsChanged', clear);
        provider.on('chainChanged', clear);
        provider.on('disconnect', clear);
      }
    } catch (error) {
      if (generation !== homeGeneration) return;
      status.textContent = error.message || 'Wallet connection failed';
    }
  });
})();