import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getFirestore, doc, collection } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { firebaseConfig, ADMIN_EMAIL } from './firebase-config.js';

export { ADMIN_EMAIL };
export const configured = !String(firebaseConfig.apiKey).startsWith('YOUR_');
export const app = configured ? initializeApp(firebaseConfig) : null;
export const db = app ? getFirestore(app) : null;
export const auth = app ? getAuth(app) : null;

// 場次：網址 ?e=代碼。每一場尾牙的資料都放在 events/{eid}/ 底下，互不干擾
export const eid = (new URLSearchParams(location.search).get('e') || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
export const ev = (...p) => doc(db, 'events', eid, ...p);
export const evc = (...p) => collection(db, 'events', eid, ...p);

// 券號：全形轉半形、大寫，只留英數字（A-012 與 a012 視為同一張），最多 12 碼
export const normTicket = t => String(t || '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
export const normName = n => String(n || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 20);
export const normPhone3 = t => String(t || '').normalize('NFKC').replace(/\D/g, '');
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
