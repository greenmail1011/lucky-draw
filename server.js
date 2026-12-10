'use strict';
// 尾牙線上摸彩系統 — 無外部框架，僅依賴 qrcode（產生報到 QR）
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'state.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

let ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
  ADMIN_PASSWORD = crypto.randomBytes(3).toString('hex');
  console.log(`[提醒] 未設定 ADMIN_PASSWORD，本次啟動的主持人密碼是：${ADMIN_PASSWORD}`);
}

// ---------- 資料 ----------
const uid = () => crypto.randomBytes(6).toString('hex');
let S = {
  settings: { open: true, allowRepeat: false },
  prizes: [],        // {id,name,quota}
  participants: [],  // {id,name,ts,excluded}
  draws: [],         // {id,prizeId,ts,revealed,winners:[{pid,voided}]}
};
try {
  const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  S = Object.assign(S, raw);
} catch (_) { /* 第一次啟動 */ }

function save() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(S));
  fs.renameSync(tmp, DATA_FILE);
}

const personOf = pid => S.participants.find(p => p.id === pid) || {};
const nameOf = pid => personOf(pid).name || '(已移除)';
const ticketOf = pid => personOf(pid).ticket || '';
// 券號：全形轉半形、去空白、轉大寫，避免 A012 / ａ０１２ / a 012 被當成不同券
// 手機末三碼：只留數字，必須剛好 3 碼（只當核對用，不對外公開）
const normPhone3 = t => String(t || '').normalize('NFKC').replace(/\D/g, '');
// 裝置 ID：瀏覽器自己產生的隨機字串（不是手機序號）。格式不對就當作沒有
const normDevice = t => (/^[A-Za-z0-9-]{8,48}$/.test(String(t || '')) ? String(t) : '');
const normTicket = t => String(t || '').normalize('NFKC').replace(/\s+/g, '').toUpperCase().slice(0, 12);
const normName = n => String(n || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 20);
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();
const activeWinners = d => d.winners.filter(w => !w.voided);
const drawnOf = (prizeId, revealedOnly) =>
  S.draws.filter(d => d.prizeId === prizeId && (!revealedOnly || d.revealed))
    .reduce((n, d) => n + activeWinners(d).length, 0);

function eligible() {
  const won = new Set();
  if (!S.settings.allowRepeat) {
    for (const d of S.draws) for (const w of activeWinners(d)) won.add(w.pid);
  }
  return S.participants.filter(p => !p.excluded && !won.has(p.id));
}

function pick(list, n) {
  const a = list.slice();
  for (let i = 0; i < n; i++) {
    const j = i + crypto.randomInt(a.length - i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

// ---------- 狀態輸出 ----------
function publicState() {
  const winners = [];
  for (const d of S.draws) {
    if (!d.revealed) continue;
    for (const w of activeWinners(d)) winners.push({ pid: w.pid, name: nameOf(w.pid), ticket: ticketOf(w.pid), prizeId: d.prizeId, drawId: d.id });
  }
  const pend = S.draws.find(d => !d.revealed);
  return {
    open: S.settings.open,
    total: S.participants.length,
    prizes: S.prizes.map(p => ({ id: p.id, name: p.name, quota: p.quota, drawn: drawnOf(p.id, true) })),
    winners,
    pending: pend ? { prizeId: pend.prizeId, count: activeWinners(pend).length } : null,
  };
}

function adminState() {
  return {
    settings: S.settings,
    prizes: S.prizes.map(p => ({ ...p, drawn: drawnOf(p.id, false), remaining: p.quota - drawnOf(p.id, false) })),
    participants: S.participants.map(({ deviceId, ...rest }) => ({ ...rest, device: !!deviceId })),
    eligibleCount: eligible().length,
    draws: S.draws.map(d => ({
      id: d.id, prizeId: d.prizeId, ts: d.ts, revealed: d.revealed,
      winners: d.winners.map(w => ({ pid: w.pid, name: nameOf(w.pid), ticket: ticketOf(w.pid), voided: !!w.voided })),
    })),
  };
}

// ---------- SSE ----------
const clients = new Set();
function broadcast() {
  const msg = `data: ${JSON.stringify(publicState())}\n\n`;
  for (const res of clients) { try { res.write(msg); } catch (_) { clients.delete(res); } }
}
setInterval(() => { for (const res of clients) { try { res.write(': hb\n\n'); } catch (_) { clients.delete(res); } } }, 25000);
function commit() { save(); broadcast(); }

// ---------- 管理驗證 ----------
const tokens = new Set();
const fails = new Map(); // ip -> {n, until}
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
function checkPassword(pw) { return crypto.timingSafeEqual(sha(pw), sha(ADMIN_PASSWORD)); }
function isAdmin(req, url) {
  const t = req.headers['x-admin-token'] || url.searchParams.get('token');
  return !!t && tokens.has(t);
}

// ---------- HTTP 工具 ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const fail = (res, code, msg) => send(res, code, { ok: false, error: msg });
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 200000) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// ---------- 路由 ----------
async function handleApi(req, res, url) {
  const p = url.pathname;
  const m = req.method;

  if (p === '/api/events' && m === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 3000\ndata: ${JSON.stringify(publicState())}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (p === '/api/state' && m === 'GET') return send(res, 200, publicState());

  if (p === '/api/qr' && m === 'GET') {
    const text = (url.searchParams.get('text') || '').slice(0, 300);
    if (!text) return fail(res, 400, 'text required');
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1, width: 400 });
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600' });
    return res.end(svg);
  }

  if (p === '/api/me' && m === 'GET') {
    const me = S.participants.find(x => x.id === url.searchParams.get('id'));
    return me ? send(res, 200, { ok: true, participant: { id: me.id, name: me.name, ticket: me.ticket } }) : fail(res, 404, 'not found');
  }

  if (p === '/api/register' && m === 'POST') {
    const b = await readBody(req);
    const byId = b.id && S.participants.find(x => x.id === b.id);
    if (byId) return send(res, 200, { ok: true, participant: { id: byId.id, name: byId.name, ticket: byId.ticket } });
    const name = normName(b.name);
    const ticket = normTicket(b.ticket);
    if (!name) return fail(res, 400, '請輸入姓名');
    if (!ticket) return fail(res, 400, '請輸入摸彩券上的編號');
    const phone3 = normPhone3(b.phone3);
    if (phone3.length !== 3) return fail(res, 400, '請輸入手機末三碼（3 位數字）');
    const exist = S.participants.find(x => x.ticket === ticket);
    if (exist) { // 同券號：姓名與末三碼都一致才視為本人回到畫面，避免冒用
      if (sameName(exist.name, name) && (!exist.phone3 || exist.phone3 === phone3)) return send(res, 200, { ok: true, rejoined: true, participant: { id: exist.id, name: exist.name, ticket: exist.ticket } });
      return fail(res, 409, '此券號已被登記。若是你本人，請確認姓名與手機末三碼和第一次輸入的相同；有問題請洽工作人員');
    }
    if (!S.settings.open) return fail(res, 403, '報到已截止，請洽主辦單位');
    const deviceId = normDevice(b.deviceId);
    if (deviceId && S.participants.some(x => x.deviceId === deviceId)) return fail(res, 409, '這支手機已經報到過了（一支手機只能報到一次）。若填錯或有特殊情況，請洽工作人員');
    if (S.participants.length >= 5000) return fail(res, 400, '人數已達上限');
    const person = { id: uid(), name, ticket, phone3, deviceId, ts: Date.now(), excluded: false };
    S.participants.push(person);
    commit();
    return send(res, 200, { ok: true, participant: { id: person.id, name: person.name, ticket: person.ticket } });
  }

  if (p === '/api/admin/login' && m === 'POST') {
    const ip = req.socket.remoteAddress || '?';
    const f = fails.get(ip);
    if (f && f.until > Date.now()) return fail(res, 429, '嘗試次數過多，請稍後再試');
    const b = await readBody(req);
    if (!checkPassword(b.password || '')) {
      const n = (f ? f.n : 0) + 1;
      fails.set(ip, { n, until: n >= 5 ? Date.now() + 60000 : 0 });
      return fail(res, 401, '密碼錯誤');
    }
    fails.delete(ip);
    const t = crypto.randomBytes(16).toString('hex');
    tokens.add(t);
    return send(res, 200, { ok: true, token: t });
  }

  if (!p.startsWith('/api/admin/')) return fail(res, 404, 'not found');
  if (!isAdmin(req, url)) return fail(res, 401, '請先登入主持人');

  if (p === '/api/admin/state' && m === 'GET') return send(res, 200, { ok: true, ...adminState() });

  if (p === '/api/admin/export' && m === 'GET') {
    const q = s => `"${String(s).replace(/"/g, '""')}"`;
    const rows = [['獎項', '姓名', '券號', '手機末三碼', '抽出時間'].map(q).join(',')];
    for (const d of S.draws) {
      if (!d.revealed) continue;
      const pr = S.prizes.find(x => x.id === d.prizeId);
      for (const w of activeWinners(d)) rows.push([pr ? pr.name : '', nameOf(w.pid), ticketOf(w.pid), personOf(w.pid).phone3 || '', new Date(d.ts).toLocaleString('zh-TW', { hour12: false })].map(q).join(','));
    }
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="winners.csv"' });
    return res.end('﻿' + rows.join('\r\n'));
  }

  if (m !== 'POST') return fail(res, 405, 'method not allowed');
  const b = await readBody(req);

  if (p === '/api/admin/prizes') {
    if (!Array.isArray(b.prizes)) return fail(res, 400, 'prizes required');
    const next = [];
    for (const x of b.prizes) {
      const name = String(x.name || '').trim().slice(0, 40);
      const quota = Math.floor(Number(x.quota));
      if (!name || !(quota >= 1) || quota > 1000) return fail(res, 400, '獎項名稱與名額（1–1000）需填寫正確');
      next.push({ id: x.id && S.prizes.some(o => o.id === x.id) ? x.id : uid(), name, quota });
    }
    for (const old of S.prizes) {
      const kept = next.find(n => n.id === old.id);
      if (!kept && S.draws.some(d => d.prizeId === old.id)) return fail(res, 400, `「${old.name}」已有抽獎紀錄，不能刪除`);
      if (kept && kept.quota < drawnOf(old.id, false)) return fail(res, 400, `「${old.name}」名額不能少於已抽出人數`);
    }
    S.prizes = next;
    commit();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/admin/draw') {
    if (S.draws.some(d => !d.revealed)) return fail(res, 400, '還有一組結果尚未公布');
    const prize = S.prizes.find(x => x.id === b.prizeId);
    if (!prize) return fail(res, 400, '請選擇獎項');
    const count = Math.floor(Number(b.count));
    const remaining = prize.quota - drawnOf(prize.id, false);
    if (!(count >= 1)) return fail(res, 400, '人數需大於 0');
    if (count > remaining) return fail(res, 400, `此獎項只剩 ${remaining} 個名額`);
    const pool = eligible();
    if (count > pool.length) return fail(res, 400, `可抽人數只剩 ${pool.length} 人`);
    const chosen = pick(pool, count);
    const draw = { id: uid(), prizeId: prize.id, ts: Date.now(), revealed: false, winners: chosen.map(c => ({ pid: c.id, voided: false })) };
    S.draws.push(draw);
    commit(); // 手機端會看到「抽獎中」，但還看不到名單
    return send(res, 200, { ok: true, draw: { id: draw.id, prizeId: prize.id, winners: draw.winners.map(w => ({ pid: w.pid, name: nameOf(w.pid), ticket: ticketOf(w.pid) })) } });
  }

  if (p === '/api/admin/reveal') {
    const d = S.draws.find(x => !x.revealed);
    if (!d) return fail(res, 400, '沒有待公布的結果');
    d.revealed = true;
    commit();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/admin/undo-draw') { // 取消待公布，或撤銷整組已公布的抽獎
    const i = S.draws.findIndex(x => x.id === b.drawId);
    if (i < 0) return fail(res, 404, '找不到該次抽獎');
    S.draws.splice(i, 1);
    commit();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/admin/void') { // 得獎者不在場／放棄：作廢，名額釋出，且預設不再參與抽獎
    const d = S.draws.find(x => x.id === b.drawId);
    const w = d && d.winners.find(x => x.pid === b.pid);
    if (!w) return fail(res, 404, '找不到得獎紀錄');
    w.voided = true;
    const person = S.participants.find(x => x.id === b.pid);
    if (person && b.exclude !== false) person.excluded = true;
    commit();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/admin/participant') {
    const act = b.action;
    if (act === 'add') {
      const name = normName(b.name);
      const ticket = normTicket(b.ticket);
      if (!name || !ticket) return fail(res, 400, '請輸入姓名與券號');
      const phone3 = normPhone3(b.phone3);
      if (phone3 && phone3.length !== 3) return fail(res, 400, '手機末三碼需為 3 位數字（可留空）');
      if (S.participants.some(x => x.ticket === ticket)) return fail(res, 400, '此券號已被登記');
      S.participants.push({ id: uid(), name, ticket, phone3, ts: Date.now(), excluded: false });
    } else if (act === 'remove') {
      if (S.draws.some(d => d.winners.some(w => w.pid === b.id && !w.voided))) return fail(res, 400, '此人已有中獎紀錄，請先作廢再移除');
      S.participants = S.participants.filter(x => x.id !== b.id);
    } else if (act === 'unlock') { // 解除裝置限制（家人共用手機等）
      const person = S.participants.find(x => x.id === b.id);
      if (!person) return fail(res, 404, 'not found');
      person.deviceId = '';
    } else if (act === 'exclude') {
      const person = S.participants.find(x => x.id === b.id);
      if (!person) return fail(res, 404, 'not found');
      person.excluded = !!b.excluded;
    } else return fail(res, 400, 'unknown action');
    commit();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/admin/settings') {
    if (typeof b.open === 'boolean') S.settings.open = b.open;
    if (typeof b.allowRepeat === 'boolean') S.settings.allowRepeat = b.allowRepeat;
    commit();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/admin/reset') {
    if (b.scope === 'draws') S.draws = [];
    else if (b.scope === 'all') { S.draws = []; S.participants = []; }
    else return fail(res, 400, 'scope required');
    commit();
    return send(res, 200, { ok: true });
  }

  return fail(res, 404, 'not found');
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    let f = url.pathname === '/' ? '/index.html' : url.pathname === '/admin' ? '/admin.html' : url.pathname;
    const full = path.normalize(path.join(PUBLIC_DIR, f));
    if (!full.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(full, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(buf);
    });
  } catch (e) {
    if (!res.headersSent) fail(res, 400, '請求格式錯誤');
  }
});

server.listen(PORT, () => console.log(`尾牙摸彩系統已啟動：http://localhost:${PORT}  （主持人：/admin）`));
