(function (root) {
  const contract = '0x5e1834c8D1B50F0B9e13712CD9ed1d90892a9Bf7';

  function initGuide(document, navigator, storage) {
    const guide = document.querySelector('[data-beginner-guide]');
    if (!guide) return;
    const homeLanguage = document.getElementById('language');
    const guideLanguage = guide.querySelector('[data-guide-language]');
    const copy = guide.querySelector('[data-copy-contract]');
    const status = guide.querySelector('[data-copy-status]');
    let language = 'en';

    function translate(value) {
      language = value === 'th' ? 'th' : 'en';
      guide.querySelectorAll('[data-guide-en][data-guide-th]').forEach((element) => {
        element.textContent = element.dataset[language === 'th' ? 'guideTh' : 'guideEn'];
      });
      if (guideLanguage) guideLanguage.value = language;
      status.textContent = '';
    }

    if (homeLanguage) {
      translate(homeLanguage.value);
      homeLanguage.addEventListener('change', () => translate(homeLanguage.value));
    } else if (guideLanguage) {
      try { language = storage.getItem('obzHomeLanguage') === 'th' ? 'th' : 'en'; } catch (_) {}
      translate(language);
      guideLanguage.addEventListener('change', () => {
        translate(guideLanguage.value);
        try { storage.setItem('obzHomeLanguage', language); } catch (_) {}
      });
    }

    copy.addEventListener('click', async () => {
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(contract);
        status.textContent = language === 'th' ? 'คัดลอกเลขสัญญาแล้ว' : 'Contract address copied.';
      } catch (_) {
        status.textContent = language === 'th' ? 'คัดลอกไม่ได้ โปรดเลือกและคัดลอกเลขสัญญาด้านบน' : 'Could not copy. Select and copy the address above.';
      }
    });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { contract, initGuide };
  if (root && root.document) {
    let storage;
    try { storage = root.localStorage; } catch (_) {}
    initGuide(root.document, root.navigator, storage);
  }
})(typeof window !== 'undefined' ? window : null);