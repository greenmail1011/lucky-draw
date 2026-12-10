import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { firebaseConfig, ADMIN_EMAIL } from './firebase-config.js';

export { ADMIN_EMAIL };
export const configured = !String(firebaseConfig.apiKey).startsWith('YOUR_');
export const app = configured ? initializeApp(firebaseConfig) : null;
// 離線快取：網路不穩時仍可讀到上次的資料，寫入會在連線恢復後自動補送
function openDb() {
  try { return initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
  catch (_) { return getFirestore(app); }
}
export const db = app ? openDb() : null;
export const auth = app ? getAuth(app) : null;

// 場次：網址 ?e=代碼。每一場尾牙的資料都放在 events/{eid}/ 底下，互不干擾
export const eid = (new URLSearchParams(location.search).get('e') || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
export const ev = (...p) => doc(db, 'events', eid, ...p);
export const evc = (...p) => collection(db, 'events', eid, ...p);

// 券號：全形轉半形、大寫，只留英數字（A-012 與 a012 視為同一張），最多 12 碼
export const normTicket = t => String(t || '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
export const normName = n => String(n || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 20);
export const normPhone3 = t => String(t || '').normalize('NFKC').replace(/\D/g, '');
// 「忘記序號」查詢用：姓名＋末三碼雜湊成查詢鍵（lookup 文件 ID）。只能用完全正確的姓名與末三碼取得，無法列出名單
export async function lookupKey(name, phone3) {
  const d = new TextEncoder().encode(normName(name).toLowerCase() + '|' + normPhone3(phone3));
  const h = await crypto.subtle.digest('SHA-256', d);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export const label = (name, ticket) => (ticket ? `${name}（${ticket}）` : name);

export function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const k in props) {
    if (k === 'class') e.className = props[k];
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), props[k]);
    else if (k === 'style') e.style.cssText = props[k];
    else e[k] = props[k];
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}

// ---------- 音效（Web Audio 即時合成，不需音檔）：抽獎滾動「答答答」、開獎號角、手機中獎歡呼 ----------
const AC = window.AudioContext || window.webkitAudioContext;
let actx = null, muted = false;
try { muted = localStorage.getItem('ld_mute') === '1'; } catch (_) {}
function ac() { if (!actx && AC) actx = new AC(); if (actx && actx.state === 'suspended') actx.resume().catch(() => {}); return actx; }
function tone(freq, at, dur, type = 'sine', vol = 0.15) {
  const c = ac(); if (!c || muted) return;
  const t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + dur + 0.05);
}
const tick = n => tone(520 + (n % 6) * 70, 0, 0.06, 'square', 0.05);
const fanfare = () => {
  [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.22, 'triangle', 0.16));
  [523, 659, 784, 1047].forEach(f => tone(f, 0.5, 0.9, 'sine', 0.1));
  [1568, 2093, 2637].forEach((f, i) => tone(f, 0.55 + i * 0.12, 0.35, 'sine', 0.05));
};
const roll3 = () => [0, 0.09, 0.18].forEach((t, i) => tone(440 + i * 90, t, 0.07, 'square', 0.05));

window.__sfx = { tick, fanfare };
function initSfx() {
  document.addEventListener('pointerdown', () => ac(), { passive: true });   // 手機/瀏覽器需先有一次點擊才能出聲
  const btn = el('button', { title: '音效開關', style: 'position:fixed;right:12px;bottom:12px;z-index:40;width:46px;height:46px;border-radius:50%;border:1px solid rgba(214,51,108,.55);background:#fff;color:#c2255c;font-size:13px;font-weight:700;cursor:pointer;padding:0;box-shadow:0 2px 10px rgba(255,111,165,.3)' }, muted ? '靜音' : '音效');
  btn.onclick = () => { muted = !muted; try { localStorage.setItem('ld_mute', muted ? '1' : '0'); } catch (_) {} btn.textContent = muted ? '靜音' : '音效'; if (!muted) { ac(); tone(880, 0, 0.12, 'triangle', 0.1); } };
  document.body.append(btn);

  // 後台：滾動的「答」聲由 admin.html 的 animate() 逐次呼叫 window.__sfx.tick；出現得獎者 → 號角
  const st = document.getElementById('stage');
  if (st) {
    new MutationObserver(() => {
      const hasRoll = st.querySelector('.roll'), hasGrid = st.querySelector('.grid');
      if (hasGrid && !st.dataset.f) { st.dataset.f = '1'; fanfare(); }
      if (!hasRoll && !hasGrid) delete st.dataset.f;
    }).observe(st, { childList: true, subtree: true });
  }
  // 手機：看到「正在抽」→ 短滾動聲；自己中獎 → 歡呼
  const app = document.getElementById('app');
  if (app) {
    let wasWin = false, wasDrawing = false;
    new MutationObserver(() => {
      const win = !!app.querySelector('.status.win'), drawing = !!app.querySelector('.drawing');
      if (drawing && !wasDrawing) roll3();
      if (win && !wasWin) fanfare();
      wasWin = win; wasDrawing = drawing;
    }).observe(app, { childList: true, subtree: true });
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initSfx); else initSfx();
