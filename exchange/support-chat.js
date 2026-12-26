(function (root) {
  const contract = '0x5e1834c8D1B50F0B9e13712CD9ed1d90892a9Bf7';
  const answers = {
    metamask: {
      en: 'For MetaMask, open Swap or Trade, select Connect Wallet, then choose Trust Wallet / Browser Wallet. Approve the connection and use BNB Smart Chain (chain ID 56). Keep some BNB for network fees.',
      th: 'เปิดหน้า Swap หรือ Trade กด Connect Wallet แล้วเลือก Trust Wallet / Browser Wallet จากนั้นอนุมัติการเชื่อมต่อและใช้ BNB Smart Chain (chain ID 56) โดยเตรียม BNB สำหรับค่าเครือข่าย',
    },
    trust: {
      en: 'In the Trust Wallet browser, select Connect Wallet and choose Trust Wallet / Browser Wallet. To open the app from a mobile browser, choose the Trust Wallet app option first. Use BNB Smart Chain and keep BNB for network fees.',
      th: 'ในเบราว์เซอร์ของ Trust Wallet กด Connect Wallet แล้วเลือก Trust Wallet / Browser Wallet หากใช้เบราว์เซอร์มือถือให้เลือกเปิดผ่านแอป Trust Wallet ก่อน ใช้ BNB Smart Chain และเตรียม BNB สำหรับค่าเครือข่าย',
    },
    contract: {
      en: `The OBZ token contract on BNB Smart Chain is ${contract}. Verify the address on BscScan before adding it to your wallet.`,
      th: `สัญญาโทเคน OBZ บน BNB Smart Chain คือ ${contract} โปรดตรวจสอบที่ BscScan ก่อนเพิ่มลงในวอลเล็ต`,
    },
    fee: {
      en: 'The platform fee is 1% of the input amount. BNB network fees are separate; liquidity and token transfer taxes can also affect the amount received.',
      th: 'ค่าธรรมเนียมแพลตฟอร์มคือ 1% ของจำนวนเหรียญที่จ่าย โดยค่าเครือข่าย BNB แยกต่างหาก สภาพคล่องและภาษีโทเคนอาจส่งผลต่อจำนวนที่ได้รับ',
    },
    quota: {
      en: 'The daily limit is 10 USDT equivalent per wallet, resetting at 00:00 UTC. For quota calculation only, 1 OBZ counts as 1 USDT; its market price can differ.',
      th: 'โควตารายวันคือมูลค่าเทียบเท่า 10 USDT ต่อวอลเล็ต รีเซ็ตเวลา 00:00 UTC โดย 1 OBZ นับเป็น 1 USDT เฉพาะการคำนวณโควตาเท่านั้น ราคาตลาดอาจต่างกัน',
    },
    safety: {
      en: 'Never share your seed phrase, private key, passwords, or recovery words. OBZ support will not ask for them.',
      th: 'ห้ามแชร์ seed phrase, private key, รหัสผ่าน หรือคำกู้คืน ผู้ช่วย OBZ จะไม่ขอข้อมูลเหล่านี้',
    },
    unknown: {
      en: 'I can answer the listed FAQs about wallets, the OBZ contract, fees and the daily limit. Please choose a topic or rephrase your question.',
      th: 'ผู้ช่วยตอบคำถามที่กำหนดไว้เกี่ยวกับวอลเล็ต สัญญา OBZ ค่าธรรมเนียม และโควตารายวัน กรุณาเลือกหัวข้อหรือลองถามใหม่',
    },
  };

  function answerFor(message, language) {
    const text = String(message).toLowerCase();
    const selected = language === 'th' ? 'th' : 'en';
    const topics = [];
    if (/seed|phrase|private\s*key|รหัสผ่าน|คำกู้คืน|คีย์ส่วนตัว/.test(text)) topics.push('safety');
    if (/metamask|เมตาแมส|เมตามาส/.test(text)) topics.push('metamask');
    if (/trust\s*wallet|walletconnect|ทรัสต์|ทรัสวอลเล็ต/.test(text)) topics.push('trust');
    if (/contract|address|สัญญา|ที่อยู่เหรียญ|ที่อยู่โทเคน/.test(text)) topics.push('contract');
    if (/fee|ค่าธรรมเนียม|ค่าฟี|%/.test(text)) topics.push('fee');
    if (/quota|limit|daily|โควตา|จำกัด|ลิมิต|รายวัน/.test(text)) topics.push('quota');
    if (!topics.length && /wallet|กระเป๋า|วอลเล็ต|เชื่อมต่อ/.test(text)) topics.push('metamask', 'trust');
    return (topics.length ? topics : ['unknown']).map((topic) => answers[topic][selected]).join('\n\n');
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { answerFor, contract };
  if (!root || !root.document) return;

  const document = root.document;
  const text = {
    en: {
      title: 'OBZ AI Support', subtitle: 'Automated FAQ · Available anytime', open: 'Open support chat', close: 'Close support chat',
      welcome: 'Hello! Choose a topic or ask about OBZ Exchange.', warning: 'Never share your seed phrase or private key.',
      placeholder: 'Type a question', send: 'Send', language: 'Chat language',
      topics: [['MetaMask', 'MetaMask'], ['Trust Wallet', 'Trust Wallet'], ['OBZ contract', 'contract'], ['Fees & daily limit', 'fee quota']],
    },
    th: {
      title: 'ผู้ช่วย AI ประจำ OBZ Exchange', subtitle: 'ตอบคำถามที่กำหนดไว้ · ใช้งานได้ตลอดเวลา', open: 'เปิดแชทช่วยเหลือ', close: 'ปิดแชทช่วยเหลือ',
      welcome: 'สวัสดีค่ะ เลือกหัวข้อหรือถามเกี่ยวกับ OBZ Exchange ได้เลย', warning: 'ห้ามแชร์ seed phrase หรือ private key',
      placeholder: 'พิมพ์คำถาม', send: 'ส่ง', language: 'ภาษาของแชท',
      topics: [['MetaMask', 'MetaMask'], ['Trust Wallet', 'Trust Wallet'], ['สัญญา OBZ', 'สัญญา'], ['ค่าธรรมเนียมและโควตา', 'ค่าธรรมเนียม โควตา']],
    },
  };

  const style = document.createElement('style');
  style.textContent = `
    .obz-support{position:fixed;right:20px;bottom:20px;z-index:1000;font:14px 'Segoe UI',sans-serif;color:#f2f6f2}
    .obz-support *{box-sizing:border-box;letter-spacing:0}
    .obz-support [hidden]{display:none!important}
    .obz-support button,.obz-support select,.obz-support input{font:inherit}
    .obz-support button,.obz-support select{cursor:pointer}
    .obz-support button:focus-visible,.obz-support input:focus-visible,.obz-support select:focus-visible{outline:2px solid #e8c86b;outline-offset:2px}
    .obz-support-launcher{width:54px;height:54px;border:0;border-radius:50%;background:#57d79c;box-shadow:0 6px 24px #0008;display:grid;place-items:center}
    .obz-support-icon{position:relative;width:24px;height:18px;border:2px solid #092016;border-radius:6px}
    .obz-support-icon:before{content:'';position:absolute;bottom:-5px;left:4px;width:6px;height:6px;border-left:2px solid #092016;transform:skewY(-35deg)}
    .obz-support-icon:after{content:'•••';position:absolute;left:3px;top:-7px;color:#092016;font-size:13px;font-weight:700}
    .obz-support-panel{position:absolute;right:0;bottom:66px;display:flex;flex-direction:column;width:min(370px,calc(100vw - 24px));height:min(520px,calc(100dvh - 100px));min-height:280px;background:#181e1c;border:1px solid #46554c;border-radius:8px;box-shadow:0 12px 40px #000a;overflow:hidden}
    .obz-support-header{display:flex;align-items:flex-start;gap:8px;padding:15px 16px;border-bottom:1px solid #303a35;background:#202724}
    .obz-support-heading{flex:1;min-width:0}.obz-support-title{font-size:14px;font-weight:700;line-height:1.35}.obz-support-subtitle{margin-top:4px;color:#a9b8af;font-size:11px}
    .obz-support-lang{width:66px;max-width:22%;padding:5px 2px;color:#f2f6f2;background:#181e1c;border:1px solid #46554c;border-radius:4px;font-size:12px}
    .obz-support-close{width:30px;height:30px;border:0;background:transparent;color:#f2f6f2;font-size:22px;line-height:1}
    .obz-support-log{flex:1;min-height:0;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px}
    .obz-support-message{max-width:94%;padding:10px 12px;border-radius:6px;background:#28332c;color:#f2f6f2;line-height:1.5;overflow-wrap:anywhere;white-space:pre-wrap;font-size:13px}
    .obz-support-message.user{align-self:flex-end;background:#335a45}
    .obz-support-topics{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 10px}.obz-support-topics button{padding:6px 9px;border:1px solid #557866;border-radius:4px;background:transparent;color:#bcebd2;font-size:11px}
    .obz-support-warning{padding:0 12px 9px;color:#e8c86b;font-size:11px;line-height:1.35}
    .obz-support-form{display:flex;gap:6px;padding:10px 12px 12px;border-top:1px solid #303a35}.obz-support-input{flex:1;min-width:0;padding:9px;border:1px solid #46554c;border-radius:4px;background:#101413;color:#f2f6f2;font-size:13px}.obz-support-send{padding:8px 11px;border:0;border-radius:4px;background:#57d79c;color:#092016;font-weight:700}
    @media(max-width:480px){.obz-support{right:12px;bottom:12px}.obz-support-panel{position:fixed;left:12px;right:12px;bottom:74px;width:auto}}
  `;
  document.head.appendChild(style);

  const widget = document.createElement('div');
  widget.className = 'obz-support';
  widget.innerHTML = '<section class="obz-support-panel" id="obz-support-panel" role="dialog" aria-labelledby="obz-support-title" hidden><header class="obz-support-header"><div class="obz-support-heading"><div class="obz-support-title" id="obz-support-title"></div><div class="obz-support-subtitle"></div></div><select class="obz-support-lang"><option value="th">ไทย</option><option value="en">EN</option></select><button class="obz-support-close" type="button">×</button></header><div class="obz-support-log" role="log" aria-live="polite" aria-relevant="additions"></div><div class="obz-support-topics"></div><div class="obz-support-warning"></div><form class="obz-support-form"><input class="obz-support-input" type="text" maxlength="500" autocomplete="off" required><button class="obz-support-send" type="submit"></button></form></section><button class="obz-support-launcher" type="button" aria-controls="obz-support-panel" aria-expanded="false"><span class="obz-support-icon" aria-hidden="true"></span></button>';
  document.body.appendChild(widget);

  const find = (selector) => widget.querySelector(selector);
  const panel = find('.obz-support-panel');
  const launcher = find('.obz-support-launcher');
  const close = find('.obz-support-close');
  const language = find('.obz-support-lang');
  const log = find('.obz-support-log');
  const topics = find('.obz-support-topics');
  const input = find('.obz-support-input');
  const form = find('.obz-support-form');
  language.value = document.documentElement.lang === 'th' ? 'th' : 'en';

  function addMessage(message, user) {
    const element = document.createElement('div');
    element.className = `obz-support-message${user ? ' user' : ''}`;
    element.textContent = message;
    log.appendChild(element);
    log.scrollTop = log.scrollHeight;
  }

  function ask(message) {
    const question = message.trim();
    if (!question) return;
    addMessage(question, true);
    addMessage(answerFor(question, language.value), false);
  }

  function renderLanguage() {
    const selected = text[language.value];
    find('.obz-support-title').textContent = selected.title;
    find('.obz-support-subtitle').textContent = selected.subtitle;
    find('.obz-support-warning').textContent = selected.warning;
    find('.obz-support-send').textContent = selected.send;
    input.placeholder = selected.placeholder;
    input.setAttribute('aria-label', selected.placeholder);
    language.setAttribute('aria-label', selected.language);
    launcher.setAttribute('aria-label', selected.open);
    launcher.title = selected.open;
    close.setAttribute('aria-label', selected.close);
    close.title = selected.close;
    topics.replaceChildren();
    for (const [label, question] of selected.topics) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', () => ask(question));
      topics.appendChild(button);
    }
  }

  function setOpen(open) {
    panel.hidden = !open;
    launcher.setAttribute('aria-expanded', String(open));
    if (open) input.focus();
    else launcher.focus();
  }

  launcher.addEventListener('click', () => setOpen(panel.hidden));
  close.addEventListener('click', () => setOpen(false));
  language.addEventListener('change', renderLanguage);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const question = input.value;
    input.value = '';
    ask(question);
  });
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false);
  });
  renderLanguage();
  addMessage(text[language.value].welcome, false);
})(typeof window !== 'undefined' ? window : null);