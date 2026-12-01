// Christmas card address list: a static page on GitHub Pages.
// Addresses live in Firestore behind Google sign-in; nothing personal is stored in this repo.
import { firebaseConfig, claudeModel } from './config.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.3.0/';
const JSPDF = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const T = new Date();
const CUR = String(T.getMonth() === 0 ? T.getFullYear() - 1 : T.getFullYear()); // January still counts as last season
const ADDR = ['street1', 'street2', 'city', 'state', 'zip', 'country'];

let FA = null, S = null, auth = null, store = null, me = null, myName = '', unsub = [];
let contacts = [], settings = { returnLines: [] };
let loaded = false, canWrite = true, season = CUR, filter = 'all', tagF = '', q = '', sortBy = 'last';
let onClose = null, scanQ = [], scanRecv = true;

const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem('xmas.' + k); if (v === null) localStorage.removeItem('xmas.' + k); else localStorage.setItem('xmas.' + k, v); } catch (e) { return null; } };
sortBy = pref('sort') || 'last'; filter = pref('filter') || 'all'; $('#sort').value = sortBy;

/* ---------- helpers ---------- */
const yr = (c, y) => (c.years && c.years[y]) || {};
const derive = (n) => { const w = String(n || '').replace(/^the\s+/i, '').replace(/\s+family$/i, '').trim().split(/\s+/); return w[w.length - 1] || ''; };
const lastKey = (c) => String(c.sortName || derive(c.name)).toLowerCase();
const byName = (a, b) => lastKey(a).localeCompare(lastKey(b)) || String(a.name).localeCompare(String(b.name));
const nameKey = (n) => { let w = derive(String(n || '').toLowerCase().replace(/[^a-z\s]/g, '')); if (w.length > 4) w = w.replace(/s$/, ''); return w; };
const isUS = (c) => !c.country || /^(us|usa|u\.s\.a?\.?|united states.*)$/i.test(String(c.country).trim());
const lines = (c) => { const us = isUS(c); const st = [c.state, c.zip].filter(Boolean).join(us ? ' ' : '  '); const l = [c.street1, c.street2, [c.city, st].filter(Boolean).join(us ? ', ' : ' ')]; if (!us) l.push(String(c.country).toUpperCase()); return l.filter(Boolean); };
const seasons = () => [...new Set([CUR, season, ...contacts.flatMap((c) => Object.keys(c.years || {}))])].sort().reverse();
const zip5 = (z) => String(z || '').replace(/\s/g, '').slice(0, 5).toUpperCase();
const num = (s) => (String(s || '').match(/^\s*(\d+)/) || [])[1] || '';
const nowIso = () => new Date().toISOString();

function setState(s) { document.body.dataset.s = s; }
function gate(title, text, o = {}) {
  $('#gt').textContent = title; $('#gp').textContent = text || '';
  $('#signin').hidden = !o.signin; $('#signout2').hidden = !o.other;
  const e = $('#gerr'); e.hidden = !o.err; e.textContent = o.err || '';
}
function setStatus(t, btns) {
  const s = $('#status'); s.textContent = t;
  (btns || []).forEach(([label, fn, cls]) => { const b = document.createElement('button'); b.className = cls || 'pri'; b.style.margin = '10px 0 0 10px'; b.textContent = label; b.onclick = fn; s.append(' ', b); });
}
function toast(msg, act, fn) {
  const t = $('#toast'); t.innerHTML = '<span></span>'; t.firstChild.textContent = msg;
  if (act) { const b = document.createElement('button'); b.textContent = act; b.onclick = () => { t.hidden = true; fn(); }; t.append(b); }
  t.hidden = false; clearTimeout(toast.k); toast.k = setTimeout(() => { t.hidden = true; }, act ? 8000 : 4000);
}
function sheet(html, close) { $('#sh').innerHTML = html; $('#ov').hidden = false; onClose = close || null; const f = $('#sh input:not([type=checkbox]):not([type=hidden]),#sh button'); if (f) f.focus({ preventScroll: true }); }
function closeSheet() { $('#ov').hidden = true; $('#sh').innerHTML = ''; const f = onClose; onClose = null; if (f) f(); }
$('#ov').addEventListener('click', (e) => { if (e.target.id === 'ov' || e.target.closest('[data-close]')) closeSheet(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#ov').hidden) closeSheet(); });
function needEdit() { toast('This account can see the list but not change it.'); }
function pickFile(accept, multiple) {
  return new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = !!multiple; i.hidden = true; i.onchange = () => { res([...i.files]); i.remove(); }; document.body.append(i); i.click(); });
}
function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

/* ---------- sign-in and data ---------- */
const AUTH_MSG = {
  'auth/unauthorized-domain': () => `This web address isn't allowed to sign in yet. In Firebase, open Authentication, then Settings, then Authorized domains, and add ${location.hostname}.`,
  'auth/operation-not-allowed': () => 'Google sign-in is turned off. In Firebase, open Authentication, then Sign-in method, and enable Google.',
  'auth/network-request-failed': () => 'No connection. Check your internet and try again.',
  'auth/too-many-requests': () => 'Too many tries. Wait a minute and try again.',
};
function authErr(e) { const c = e && e.code; if (!c || c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return; gate('Sign in to open the list', 'The addresses are private.', { signin: true, err: (AUTH_MSG[c] || (() => `Sign-in didn't work (${c}). Try again.`))() }); }

async function signIn() {
  const p = new FA.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
  try { await FA.signInWithPopup(auth, p); }
  catch (e) { if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) { try { await FA.signInWithRedirect(auth, p); } catch (e2) { authErr(e2); } } else authErr(e); }
}
async function signOut() {
  stop();
  try { await FA.signOut(auth); } catch (e) { /* already out */ }
  try { await S.terminate(store); await S.clearIndexedDbPersistence(store); } catch (e) { /* cache stays until the browser clears it */ }
  location.reload();
}
$('#signin').onclick = signIn;
$('#signout2').onclick = signOut;

function stop() { unsub.forEach((f) => { try { f(); } catch (e) { /* ignore */ } }); unsub = []; }
function listen() {
  const t = setTimeout(() => { if (!loaded) gate('Still loading', 'The list has not loaded yet. Check your connection; it will appear as soon as it can.'); }, 10000);
  unsub.push(S.onSnapshot(S.collection(store, 'contacts'), (snap) => {
    clearTimeout(t); contacts = snap.docs.map((d) => ({ ...d.data(), id: d.id })); loaded = true; setState('ready'); render();
  }, (err) => {
    clearTimeout(t); loaded = false; contacts = [];
    if (err && err.code === 'permission-denied') { setState('denied'); gate("This account isn't on the list", `${me ? me.email : 'This account'} can't open these addresses. Sign in with an account that's listed in firestore.rules, or ask for yours to be added.`, { other: true }); }
    else { setState('error'); gate('Could not load the list', `Something went wrong (${(err && err.code) || 'error'}). Reload the page to try again.`, { other: true }); }
  }));
  unsub.push(S.onSnapshot(S.doc(store, 'settings', 'main'), (s) => {
    if (s.exists()) { const d = s.data(); if (Array.isArray(d.returnLines)) settings.returnLines = d.returnLines; }
    $('#sub').textContent = settings.returnLines[0] || 'Our address list';
  }, () => {}));
}

const cref = (id) => S.doc(store, 'contacts', id);
const newId = () => S.doc(S.collection(store, 'contacts')).id;
function write(id, op, data) {
  if (!canWrite) { needEdit(); return Promise.reject({ code: 'read-only' }); }
  const r = cref(id), stamp = { updatedAt: nowIso(), updatedBy: myName };
  const p = op === 'del' ? S.deleteDoc(r) : op === 'set' ? S.setDoc(r, { ...data, ...stamp }) : S.updateDoc(r, { ...data, ...stamp });
  return p.catch(fail);
}
function fail(e) {
  const c = e && e.code;
  if (c === 'permission-denied') { canWrite = false; render(); needEdit(); }
  else if (c === 'resource-exhausted') toast("Firebase's free daily limit is used up. Try again tomorrow.");
  else if (c !== 'read-only') toast('That change did not save. Check your connection and try again.');
  throw e;
}
const quiet = (p) => p.catch(() => {});

/* ---------- list ---------- */
function visible() {
  const qq = q.trim().toLowerCase();
  const L = contacts.filter((c) => {
    const y = yr(c, season);
    if (filter === 'archived') { if (c.active !== false) return false; } else if (c.active === false) return false;
    if (filter === 'tosend' && y.sent) return false; if (filter === 'sent' && !y.sent) return false;
    if (filter === 'recv' && !y.recv) return false; if (filter === 'review' && !c.needsReview) return false;
    if (tagF && !(c.tags || []).includes(tagF)) return false;
    if (qq && ![c.name, c.sortName, ...ADDR.map((k) => c[k]), c.notes, (c.tags || []).join(' '), c.email, c.phone].join(' ').toLowerCase().includes(qq)) return false;
    return true;
  });
  const place = (c) => String((c.country || '') + (c.state || '') + (c.city || ''));
  return L.sort(sortBy === 'city' ? (a, b) => place(a).localeCompare(place(b)) || byName(a, b) : sortBy === 'recent' ? (a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) : byName);
}

function card(c) {
  const y = yr(c, season), id = esc(c.id);
  return `<article class="env${y.sent ? ' sent' : ''}${c.active === false ? ' arch' : ''}" data-id="${id}" tabindex="0" aria-label="${esc(c.name)}">
  <div class="stamp" aria-hidden="true">${y.sent ? `<b>Sent</b><span>${esc(season)}</span>` : `<span>${esc(season)}</span>`}</div>
  <div class="addr"><div class="nm">${esc(c.name)}</div>${lines(c).map((l) => `<div>${esc(l)}</div>`).join('')}</div>
  ${c.needsReview ? `<p class="rev">Check: ${esc(c.reviewNote || 'confirm this address')}</p>` : ''}
  <div class="foot"><div class="tags">${(c.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}${y.recv ? '<span class="tag got">Got their card</span>' : ''}</div>
  <div class="acts"><button class="tg${y.sent ? ' on' : ''}" data-t="sent" aria-pressed="${!!y.sent}">Sent</button><button class="tg${y.recv ? ' on' : ''}" data-t="recv" aria-pressed="${!!y.recv}">Got theirs</button></div></div></article>`;
}

function render() {
  const act = contacts.filter((c) => c.active !== false), Y = (c) => yr(c, season);
  const sent = act.filter((c) => Y(c).sent).length, recv = act.filter((c) => Y(c).recv).length, rev = act.filter((c) => c.needsReview).length, arch = contacts.length - act.length;
  $('#sentN').textContent = sent; $('#totN').textContent = act.length; $('#barI').style.width = (act.length ? (sent / act.length) * 100 : 0) + '%';
  $('#progNote').textContent = [`${recv} card${recv === 1 ? '' : 's'} received`, rev ? `${rev} address${rev === 1 ? '' : 'es'} to double-check` : ''].filter(Boolean).join(' · ');
  const ys = seasons(), sel = $('#season'); if (sel.dataset.k !== ys.join()) { sel.innerHTML = ys.map((y) => `<option>${esc(y)}</option>`).join(''); sel.dataset.k = ys.join(); } sel.value = season;
  const tags = [...new Set(contacts.flatMap((c) => c.tags || []))].sort(); if (tagF && !tags.includes(tagF)) tagF = '';
  const F = [['all', 'Everyone', act.length], ['tosend', 'Still to send', act.length - sent], ['sent', 'Sent', sent], ['recv', 'Got theirs', recv], ['review', 'Needs a check', rev]]; if (arch) F.push(['archived', 'Archived', arch]);
  $('#chips').innerHTML = F.map(([k, l, n]) => `<button class="chip${filter === k ? ' on' : ''}" data-f="${k}" aria-pressed="${filter === k}">${l} <span>${n}</span></button>`).join('')
    + (tags.length ? '<span class="div"></span>' + tags.map((t) => `<button class="chip tagc${tagF === t ? ' on' : ''}" data-tag="${esc(t)}" aria-pressed="${tagF === t}">${esc(t)}</button>`).join('') : '');
  const L = visible(); $('#list').innerHTML = L.map(card).join('');
  document.body.classList.toggle('ro', !canWrite);
  if (!contacts.length) setStatus('No addresses yet.', canWrite ? [['Restore from a backup file', restorePick], ['Add one', () => openEdit(), 'gh']] : []);
  else if (!L.length) setStatus('Nothing matches. Try another filter or search.');
  else setStatus('');
}

function toggle(id, key) {
  if (!canWrite) return needEdit();
  const c = contacts.find((x) => x.id === id); if (!c) return;
  const years = JSON.parse(JSON.stringify(c.years || {})); const y = years[season] || {}; y[key] = !y[key]; years[season] = y;
  quiet(write(id, 'update', { years }));
}
$('#list').addEventListener('click', (e) => { const a = e.target.closest('.env'); if (!a) return; const t = e.target.closest('[data-t]'); if (t) toggle(a.dataset.id, t.dataset.t); else openEdit(a.dataset.id); });
$('#list').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.classList.contains('env')) openEdit(e.target.dataset.id); });
$('#chips').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.f) { filter = b.dataset.f; pref('filter', filter); } else tagF = tagF === b.dataset.tag ? '' : b.dataset.tag; render(); });
$('#q').addEventListener('input', (e) => { q = e.target.value; render(); });
$('#sort').addEventListener('change', (e) => { sortBy = e.target.value; pref('sort', sortBy); render(); });
$('#season').addEventListener('change', (e) => { season = e.target.value; render(); });

/* ---------- edit ---------- */
function blank(x) { return { name: '', sortName: '', street1: '', street2: '', city: '', state: '', zip: '', country: 'US', tags: [], notes: '', email: '', phone: '', active: true, years: {}, needsReview: false, reviewNote: '', prev: [], ...(x || {}) }; }
function openEdit(id, prefill, after) {
  const c = id ? contacts.find((x) => x.id === id) : blank(prefill); if (!c) return;
  const ro = canWrite ? '' : ' disabled', v = (k) => esc(c[k]), ys = seasons(), tl = [...new Set(contacts.flatMap((x) => x.tags || []))];
  const meta = [c.updatedBy && c.updatedAt ? `Last changed by ${c.updatedBy} on ${new Date(c.updatedAt).toLocaleDateString()}` : '', c.source || ''].filter(Boolean).join(' · ');
  sheet(`<h2>${id ? 'Edit address' : 'New address'}</h2><form class="f" id="ef" novalidate>
  <label>Name on the envelope<input name="name" value="${v('name')}" placeholder="The Smiths" required${ro}></label>
  <label>Street<input name="street1" value="${v('street1')}" autocomplete="off"${ro}></label>
  <label>Apt, suite or unit<input name="street2" value="${v('street2')}"${ro}></label>
  <div class="r3"><label>City<input name="city" value="${v('city')}"${ro}></label><label>State<input name="state" value="${v('state')}"${ro}></label><label>ZIP / postal<input name="zip" value="${v('zip')}"${ro}></label></div>
  <label>Country<input name="country" value="${v('country')}" list="cl"${ro}></label><datalist id="cl"><option>US</option><option>Canada</option><option>Mexico</option><option>United Kingdom</option></datalist>
  <label>Tags <input name="tags" value="${esc((c.tags || []).join(', '))}" placeholder="Family, Work, Neighbors"${ro}></label>
  ${tl.length ? `<div class="meta">In use: ${tl.map(esc).join(', ')}</div>` : ''}
  <fieldset class="hist"><legend>Cards by season</legend>${ys.map((y) => { const r = yr(c, y); return `<div class="hrow"><b>${esc(y)}</b><label class="ck"><input type="checkbox" name="s_${esc(y)}"${r.sent ? ' checked' : ''}${ro}> We sent</label><label class="ck"><input type="checkbox" name="r_${esc(y)}"${r.recv ? ' checked' : ''}${ro}> They sent</label></div>`; }).join('')}</fieldset>
  <label class="ck"><input type="checkbox" name="needsReview"${c.needsReview ? ' checked' : ''}${ro}> Needs a check</label>
  <label>What to check<input name="reviewNote" value="${v('reviewNote')}" placeholder="e.g. did they move?"${ro}></label>
  <details${c.notes || c.phone || c.email ? ' open' : ''}><summary>Notes and contact info</summary><div class="f">
  <label>Notes<textarea name="notes" placeholder="Kids' names, how we know them"${ro}>${v('notes')}</textarea></label>
  <label>Phone<input name="phone" type="tel" value="${v('phone')}"${ro}></label><label>Email<input name="email" type="email" value="${v('email')}"${ro}></label>
  <label>Sort as<input name="sortName" value="${v('sortName')}" placeholder="${esc(derive(c.name))}"${ro}></label></div></details>
  <label class="ck"><input type="checkbox" name="active"${c.active !== false ? ' checked' : ''}${ro}> On our card list (untick to archive)</label>
  ${(c.prev || []).length ? `<div><div class="meta">Earlier addresses</div><ul class="prev">${c.prev.map((p) => `<li>${esc(lines(p).join(', '))}${p.until ? ` (until ${esc(p.until)})` : ''}</li>`).join('')}</ul></div>` : ''}
  <div class="meta">${esc(meta)}</div><div id="dup"></div>
  <div class="btns">${id && canWrite ? '<button type="button" class="gh dg" id="del">Delete</button>' : ''}<span class="sp"></span><button type="button" class="gh" data-close>${canWrite ? 'Cancel' : 'Close'}</button>${canWrite ? '<button class="pri">Save</button>' : ''}</div></form>`, after);
  const f = $('#ef');
  f.onsubmit = (e) => {
    e.preventDefault(); const F = new FormData(f), g = (k) => String(F.get(k) || '').trim();
    const d = {}; ['name', 'sortName', 'street1', 'street2', 'city', 'state', 'zip', 'country', 'reviewNote', 'notes', 'phone', 'email'].forEach((k) => { d[k] = g(k); });
    if (!d.name) { f.querySelector('[name=name]').focus(); $('#dup').innerHTML = '<p class="warn">Add the name that goes on the envelope.</p>'; return; }
    if (isUS(d) && d.state.length === 2) d.state = d.state.toUpperCase();
    d.tags = [...new Set(g('tags').split(',').map((s) => s.trim()).filter(Boolean))]; d.active = !!F.get('active'); d.needsReview = !!F.get('needsReview');
    if (!d.street1 || !d.city) { d.needsReview = true; d.reviewNote = d.reviewNote || 'Address is incomplete'; }
    if (!d.needsReview) d.reviewNote = '';
    const years = {}; ys.forEach((y) => { const s = !!F.get('s_' + y), r = !!F.get('r_' + y); if (s || r || (c.years && c.years[y])) years[y] = { sent: s, recv: r }; });
    if (!id) {
      const dup = contacts.find((x) => (d.zip && num(d.street1) && zip5(x.zip) === zip5(d.zip) && num(x.street1) === num(d.street1)) || (nameKey(d.name) && nameKey(x.name) === nameKey(d.name)));
      if (dup && !f.dataset.ok) { f.dataset.ok = 1; $('#dup').innerHTML = `<p class="warn">You already have ${esc(dup.name)} in ${esc(dup.city || 'the list')}. Tap Save again to add this one anyway.</p>`; return; }
    }
    let prev = c.prev || [];
    if (id && c.street1 && ADDR.some((k) => String(c[k] || '') !== d[k])) { const o = {}; ADDR.forEach((k) => { o[k] = c[k] || ''; }); o.until = nowIso().slice(0, 10); prev = [o, ...prev].slice(0, 8); }
    const base = id ? { ...c } : { createdAt: nowIso(), createdBy: myName, source: c.source || 'Added by hand' }; delete base.id;
    quiet(write(id || newId(), 'set', { ...base, ...d, years, prev }));
    closeSheet(); toast(id ? 'Saved' : 'Added ' + d.name);
  };
  const del = $('#del');
  if (del) del.onclick = () => {
    if (!del.dataset.ok) { del.dataset.ok = 1; del.textContent = 'Tap again to delete'; return; }
    const keep = { ...c }; delete keep.id; closeSheet();
    write(id, 'del').then(() => toast('Deleted ' + c.name, 'Undo', () => quiet(write(id, 'set', keep)))).catch(() => {});
  };
}

/* ---------- add and scan ---------- */
$('#fab').onclick = () => {
  if (!canWrite) return needEdit();
  const key = !!pref('apikey');
  sheet(`<h2>Add an address</h2><button class="opt" id="o1">Type it in<small>Name, street, city and so on</small></button>
  <button class="opt" id="o2"${key ? '' : ' aria-disabled="true"'}>Scan envelopes or cards<small>${key ? 'Pick one or more photos. Claude reads the address and you approve each one.' : 'Needs a Claude API key. Tap to add one in Settings.'}</small></button>
  <div class="btns"><span class="sp"></span><button class="gh" data-close>Cancel</button></div>`);
  $('#o1').onclick = () => { closeSheet(); openEdit(); };
  $('#o2').onclick = async () => { if (!pref('apikey')) { settingsSheet(); return; } const fs = await pickFile('image/*', true); if (fs.length) scan(fs); };
};

async function toJpeg(file) {
  let img;
  try { img = await createImageBitmap(file); }
  catch (e) { img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej({ code: 'decode' }); im.src = URL.createObjectURL(file); }); }
  const w = img.width, h = img.height, s = Math.min(1, 1568 / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}
async function claudeRead(files, signal) {
  const imgs = await Promise.all(files.map(toJpeg));
  const ret = (settings.returnLines || []).join(', ') || 'none given';
  const prompt = `You are reading ${files.length} photo(s) of envelopes or holiday cards for a family's Christmas card address book. In each photo find the mailing address of the OTHER household: on a card the family received, that is the sender's return address; on an envelope the family addressed, it is the recipient. Ignore the family's own address (${ret}). Copy names and addresses exactly as written. Reply with only a JSON array, one object per address, in this shape: [{"name":"The Smiths","street1":"123 Main St.","street2":"Apt 4","city":"Springfield","state":"IL","zip":"62701","country":"US","unsure":""}]. Use a two-letter code for a US state or Canadian province, put an apartment or suite in street2, and in "unsure" write a few words about anything hard to read (or leave it empty). Skip a photo with no readable address. Return [] if none.`;
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', 'x-api-key': pref('apikey') || '', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: claudeModel, max_tokens: 2048, messages: [{ role: 'user', content: [...imgs.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })), { type: 'text', text: prompt }] }] }),
    });
  } catch (e) { throw e && e.name === 'AbortError' ? { code: 'cancelled' } : { code: 'network' }; }
  if (!res.ok) throw { code: res.status === 401 || res.status === 403 ? 'badkey' : res.status === 429 || res.status === 529 ? 'rate' : res.status === 404 ? 'model' : 'http' };
  const j = await res.json();
  const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  const a = text.indexOf('['), b = text.lastIndexOf(']');
  try { const r = JSON.parse(a >= 0 && b > a ? text.slice(a, b + 1) : '[]'); return Array.isArray(r) ? r : []; } catch (e) { throw { code: 'parse' }; }
}
async function scan(files) {
  const ctl = new AbortController();
  sheet(`<h2>Reading ${files.length} photo${files.length > 1 ? 's' : ''}&hellip;</h2><p id="sp">Waiting for Claude. This can take up to a minute.</p><div class="btns"><span class="sp"></span><button class="gh" data-close>Cancel</button></div>`, () => ctl.abort());
  const out = [];
  try {
    for (let i = 0; i < files.length; i += 5) {
      const b = files.slice(i, i + 5); const sp = $('#sp'); if (sp && files.length > 5) sp.textContent = `Photos ${i + 1}-${i + b.length} of ${files.length}`;
      (await claudeRead(b, ctl.signal)).forEach((x) => { if (x && typeof x === 'object' && (x.name || x.street1)) out.push(x); });
    }
  } catch (e) {
    if (ctl.signal.aborted || (e && e.code === 'cancelled')) return;
    const m = { badkey: 'Claude rejected the API key. Check it in More, then Settings.', rate: 'Claude is busy or the key hit a limit. Try again in a little while.', decode: "That photo type can't be read here. Try a JPEG or PNG (on iPhone, pick it from Photos).", parse: 'Claude could not read an address in those photos. Try a clearer, closer photo.', network: 'No connection. Check your internet and try again.', model: `The model in config.js (${claudeModel}) was not found. Update claudeModel there.` }[e && e.code] || 'Scanning did not work this time. Please try again.';
    sheet('<h2>Could not scan</h2><p></p><div class="btns"><span class="sp"></span><button class="gh" data-close>Close</button></div>'); $('#sh p').textContent = m; return;
  }
  onClose = null;
  scanQ = out.map((x) => { const o = {}; ['name', ...ADDR, 'unsure'].forEach((k) => { o[k] = String(x[k] ?? '').trim(); }); o.country = o.country || 'US'; return o; });
  if (!scanQ.length) { sheet(`<h2>No addresses found</h2><p>Claude could not find a readable address in ${files.length > 1 ? 'those photos' : 'that photo'}. Try a closer, straight-on photo of the address.</p><div class="btns"><span class="sp"></span><button class="gh" data-close>Close</button></div>`); return; }
  review();
}
function match(r) {
  const z = zip5(r.zip), n = num(r.street1);
  const same = z && n && contacts.find((c) => zip5(c.zip) === z && num(c.street1) === n); if (same) return { c: same, k: 'same' };
  const k = nameKey(r.name); const by = k && contacts.find((c) => nameKey(c.name) === k || String(c.sortName || '').toLowerCase().split(',')[0].trim() === k);
  return by ? { c: by, k: 'moved' } : null;
}
function review() {
  if (!scanQ.length) { closeSheet(); toast('All done'); return; }
  sheet(`<h2>Check what Claude read</h2><label class="ck"><input type="checkbox" id="rc"${scanRecv ? ' checked' : ''}> These are cards we received for ${esc(season)}</label>
  ${scanQ.map((r, i) => { const m = match(r); return `<div class="scan" data-i="${i}"><div class="addr"><div class="nm">${esc(r.name || '(no name)')}</div>${lines(r).map((l) => `<div>${esc(l)}</div>`).join('')}</div>
  ${r.unsure ? `<p class="warn">Hard to read: ${esc(r.unsure)}</p>` : ''}
  <p class="why">${m ? (m.k === 'same' ? `Already on your list as ${esc(m.c.name)}.` : `Looks like ${esc(m.c.name)}, but the address is different (${esc(lines(m.c).join(', '))}).`) : 'Not on your list yet.'}</p>
  ${m ? (m.k === 'same' ? `<button class="mini p" data-a="recv" data-c="${esc(m.c.id)}">Mark card received</button>` : `<button class="mini p" data-a="upd" data-c="${esc(m.c.id)}">Update their address</button><button class="mini" data-a="add">Add as new</button>`) : '<button class="mini p" data-a="add">Add to list</button>'}
  <button class="mini" data-a="edit">Edit first</button><button class="mini" data-a="skip">Skip</button></div>`; }).join('')}
  <div class="btns"><span class="sp"></span><button class="gh" data-close>Done</button></div>`, () => { scanQ = []; });
  $('#rc').onchange = (e) => { scanRecv = e.target.checked; };
  $('#sh').onclick = (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const i = +b.closest('.scan').dataset.i, r = scanQ[i], a = b.dataset.a, now = nowIso();
    const yrs = (c) => { const y = JSON.parse(JSON.stringify((c && c.years) || {})); if (scanRecv) y[season] = { ...(y[season] || {}), recv: true }; return y; };
    const fields = {}; ADDR.forEach((k) => { fields[k] = r[k] || ''; });
    const flag = r.unsure ? { needsReview: true, reviewNote: 'Scanned, hard to read: ' + r.unsure } : { needsReview: false, reviewNote: '' };
    const c = contacts.find((x) => x.id === b.dataset.c);
    if (a === 'recv' && c) quiet(write(c.id, 'update', { years: yrs(c) }));
    else if (a === 'upd' && c) { const o = {}; ADDR.forEach((k) => { o[k] = c[k] || ''; }); o.until = now.slice(0, 10); quiet(write(c.id, 'update', { ...fields, ...flag, years: yrs(c), prev: [o, ...(c.prev || [])].slice(0, 8) })); }
    else if (a === 'add') quiet(write(newId(), 'set', { ...blank(), ...fields, ...flag, name: r.name || 'Unknown', years: yrs(null), createdAt: now, createdBy: myName, source: 'Scanned from a photo' }));
    else if (a === 'edit') { scanQ.splice(i, 1); const rest = scanQ.slice(); onClose = null; openEdit(null, { name: r.name, ...fields, ...flag, years: yrs(null), source: 'Scanned from a photo' }, () => { scanQ = rest; if (rest.length) review(); }); return; }
    scanQ.splice(i, 1); review();
  };
}

/* ---------- more: labels, export, backup, import, settings ---------- */
$('#moreBtn').onclick = () => sheet(`<h2>Print, export and settings</h2>
  <p class="who">Signed in as ${esc(me ? me.email : '')}</p>
  <button class="opt" data-m="labels">Mailing labels (PDF)<small>Avery 5160 / 8160, 30 per sheet</small></button>
  <button class="opt" data-m="ret">Return-address labels (PDF)<small>${settings.returnLines.length ? 'A full sheet of: ' + esc(settings.returnLines.join(', ')) : 'Add your return address in Settings first'}</small></button>
  <button class="opt" data-m="csv">Download a spreadsheet (CSV)<small>For card sites like Minted or Shutterfly</small></button>
  <button class="opt" data-m="backup">Download a backup<small>Everything, including card history. Keep it somewhere private, not in the repo.</small></button>
  <button class="opt" data-m="copy">Copy addresses as text<small>The ${visible().length} shown right now</small></button>
  ${canWrite ? `<button class="opt" data-m="imp">Import from a spreadsheet (CSV)<small>Needs columns like Name, Street, City, State, ZIP</small></button>
  <button class="opt" data-m="restore">Restore from a backup file<small>Adds anything not already on the list</small></button>
  <button class="opt" data-m="set">Settings<small>Return address and photo scanning</small></button>` : ''}
  <div class="btns"><button class="gh" data-m="out">Sign out</button><span class="sp"></span><button class="gh" data-close>Close</button></div>`);
$('#sh').addEventListener('click', (e) => {
  const b = e.target.closest('[data-m]'); if (!b) return;
  ({ labels: () => labelSheet(false), ret: () => labelSheet(true), csv: exportCSV, backup: exportBackup, copy: copyText, imp: async () => { const [f] = await pickFile('.csv,text/csv'); if (f) importCSV(f); }, restore: restorePick, set: settingsSheet, out: signOut })[b.dataset.m]();
});

function labelSheet(ret) {
  if (ret && !settings.returnLines.length) { settingsSheet(); toast('Add your return address first.'); return; }
  const act = contacts.filter((c) => c.active !== false).sort(byName), todo = act.filter((c) => !yr(c, season).sent), vis = visible();
  sheet(`<h2>${ret ? 'Return-address labels' : 'Mailing labels'}</h2><form class="f" id="lf">
  ${ret ? '' : `<label>Who<select name="who"><option value="todo">Still to send for ${esc(season)} (${todo.length})</option><option value="all">Everyone on the list (${act.length})</option><option value="vis">What is shown now (${vis.length})</option></select></label>`}
  <label>Start at label number<input name="start" type="number" min="1" max="30" value="1"></label><p class="meta">Use this to finish a part-used sheet. Labels fill left to right, top to bottom. Print at 100% (actual size).</p>
  <div class="btns"><span class="sp"></span><button type="button" class="gh" data-close>Cancel</button><button class="pri">Make PDF</button></div></form>`);
  $('#lf').onsubmit = async (e) => {
    e.preventDefault(); const F = new FormData(e.target), start = Math.min(30, Math.max(1, +F.get('start') || 1));
    const set = ret ? Array(31 - start).fill(settings.returnLines) : ({ todo, all: act, vis }[F.get('who')] || todo).map((c) => [c.name, ...lines(c)]);
    if (!set.length) { toast('No one to print for that choice.'); return; }
    const btn = e.target.querySelector('.pri'); btn.disabled = true; btn.textContent = 'Building…';
    try { download(`${ret ? 'return-labels' : 'christmas-labels-' + season}.pdf`, await labelsPDF(set, start)); closeSheet(); }
    catch (err) { btn.disabled = false; btn.textContent = 'Make PDF'; toast('Could not build the PDF. Check your connection and try again.'); }
  };
}
async function labelsPDF(set, start) {
  if (!window.jspdf) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = JSPDF; s.onload = res; s.onerror = rej; document.head.append(s); });
  const doc = new window.jspdf.jsPDF({ unit: 'in', format: 'letter' }); doc.setFont('helvetica', 'normal'); let slot = start - 1;
  set.forEach((L) => {
    if (slot >= 30) { doc.addPage(); slot = 0; }
    const x = 0.1875 + (slot % 3) * 2.75 + 0.16, top = 0.5 + Math.floor(slot / 3), w = 2.3; let fs = 11;
    const fits = () => { doc.setFontSize(fs); return L.every((l) => doc.getTextWidth(String(l)) <= w) && (L.length * fs / 72) * 1.2 <= 0.86; };
    while (fs > 6.5 && !fits()) fs -= 0.5;
    const lh = (fs / 72) * 1.2; let y = top + (1 - lh * L.length) / 2 + lh * 0.78; L.forEach((l) => { doc.text(String(l), x, y); y += lh; }); slot++;
  });
  return doc.output('blob');
}
const cell = (v) => { v = String(v ?? ''); if (/^[=+@]/.test(v)) v = "'" + v; return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
function exportCSV() {
  const ys = seasons().slice().sort(), L = contacts.slice().sort(byName);
  const rows = [['Name', 'Street', 'Street 2', 'City', 'State', 'ZIP', 'Country', 'Tags', 'Phone', 'Email', 'Notes', 'On list', 'Needs check', ...ys.flatMap((y) => ['Sent ' + y, 'Received ' + y])],
    ...L.map((c) => [c.name, c.street1, c.street2, c.city, c.state, c.zip, c.country, (c.tags || []).join('; '), c.phone, c.email, c.notes, c.active === false ? 'no' : 'yes', c.needsReview ? (c.reviewNote || 'yes') : '', ...ys.flatMap((y) => { const r = yr(c, y); return [r.sent ? 'yes' : '', r.recv ? 'yes' : '']; })])];
  download(`christmas-addresses-${CUR}.csv`, rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv'); closeSheet();
}
function exportBackup() {
  const data = { app: 'christmas-card-list', version: 1, exportedAt: nowIso(), settings, contacts: contacts.slice().sort(byName) };
  download(`christmas-addresses-backup-${nowIso().slice(0, 10)}.json`, JSON.stringify(data, null, 1), 'application/json'); closeSheet();
}
async function copyText() {
  const t = visible().map((c) => [c.name, ...lines(c)].join('\n')).join('\n\n');
  try { await navigator.clipboard.writeText(t); toast('Copied ' + visible().length + ' addresses'); closeSheet(); }
  catch (e) { sheet('<h2>Copy addresses</h2><p class="meta">Select all and copy.</p><textarea style="width:100%;min-height:50vh" readonly></textarea><div class="btns"><span class="sp"></span><button class="gh" data-close>Close</button></div>'); $('#sh textarea').value = t; }
}
async function restorePick() { const [f] = await pickFile('.json,application/json'); if (f) restore(f); }
async function restore(file) {
  let j; try { j = JSON.parse(await file.text()); } catch (e) { toast("That file isn't a backup from this app."); return; }
  const list = (Array.isArray(j) ? j : j.contacts || []).filter((c) => c && typeof c === 'object' && c.name);
  if (!list.length) { toast('No addresses found in that file.'); return; }
  const have = new Set(contacts.map((c) => c.id)), fresh = list.filter((c) => !c.id || !have.has(String(c.id)));
  const ret = j.settings && Array.isArray(j.settings.returnLines) && !settings.returnLines.length ? j.settings.returnLines : null;
  sheet(`<h2>Restore ${esc(file.name)}</h2><p>${list.length} addresses in the file: ${fresh.length} to add, ${list.length - fresh.length} already on the list (left as they are).${ret ? ' Your return address will be restored too.' : ''}</p>
  <div class="btns"><span class="sp"></span><button class="gh" data-close>Cancel</button>${fresh.length || ret ? `<button class="pri" id="go">Restore</button>` : ''}</div>`);
  const go = $('#go'); if (!go) return;
  go.onclick = async () => {
    go.disabled = true; go.textContent = 'Restoring…';
    try {
      for (let i = 0; i < fresh.length; i += 400) {
        const batch = S.writeBatch(store);
        fresh.slice(i, i + 400).forEach((c) => { const d = { ...c }; const id = d.id ? String(d.id) : newId(); delete d.id; batch.set(cref(id), { ...blank(), ...d, restoredAt: nowIso() }); });
        await batch.commit();
      }
      if (ret) await S.setDoc(S.doc(store, 'settings', 'main'), { returnLines: ret, updatedAt: nowIso(), updatedBy: myName });
      closeSheet(); toast(`Restored ${fresh.length} address${fresh.length === 1 ? '' : 'es'}`);
    } catch (e) { go.disabled = false; go.textContent = 'Restore'; try { fail(e); } catch (_) { /* toasted */ } }
  };
}
function parseCSV(s) {
  const R = []; let row = [], f = '', Q = false; s = s.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (Q) { if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else Q = false; } else f += ch; }
    else if (ch === '"') Q = true; else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(f); R.push(row); row = []; f = ''; }
    else f += ch;
  }
  if (f || row.length) { row.push(f); R.push(row); }
  return R.filter((r) => r.some((x) => x.trim()));
}
async function importCSV(file) {
  const R = parseCSV(await file.text()); if (R.length < 2) { toast('That file has no rows.'); return; }
  const H = R[0].map((h) => h.trim().toLowerCase()), col = (re) => H.findIndex((h) => re.test(h));
  const ix = { name: col(/^(name|names|full ?name|mailing name|addressee|recipient|household)/), first: col(/first/), last: col(/^(last|surname|family name)/), street1: col(/^(street|address|address ?1|address line ?1|street address)$/), street2: col(/(street ?2|address ?2|address line ?2|apt|suite|unit)/), city: col(/^(city|town)/), state: col(/^(state|province|region|st)$/), zip: col(/(zip|postal|post ?code)/), country: col(/^country/), tags: col(/^(tags?|groups?)$/), notes: col(/^notes?/), phone: col(/phone/), email: col(/e-?mail/), onlist: col(/^on list$/), check: col(/^needs check$/) };
  const yc = H.map((h, i) => { const m = h.match(/^(sent|received) (\d{4})$/); return m ? { i, k: m[1] === 'sent' ? 'sent' : 'recv', y: m[2] } : null; }).filter(Boolean);
  if (ix.name < 0 && ix.last < 0) { toast('Could not find a Name column in that file.'); return; }
  const get = (r, k) => (ix[k] >= 0 ? String(r[ix[k]] || '').trim() : '');
  const yes = (v) => /^(y|yes|true|x|1)$/i.test(String(v || '').trim());
  const items = R.slice(1).map((r) => {
    const o = {}; ['street1', 'street2', 'city', 'state', 'zip', 'country', 'notes', 'phone', 'email'].forEach((k) => { o[k] = get(r, k); });
    o.name = get(r, 'name') || [get(r, 'first'), get(r, 'last')].filter(Boolean).join(' ');
    o.tags = get(r, 'tags').split(/[;,]/).map((s) => s.trim()).filter(Boolean); o.country = o.country || 'US';
    if (ix.onlist >= 0 && /^no$/i.test(get(r, 'onlist'))) o.active = false;
    const chk = get(r, 'check'); if (chk) { o.needsReview = true; o.reviewNote = yes(chk) ? '' : chk; }
    o.years = {}; yc.forEach(({ i, k, y }) => { if (yes(r[i])) { o.years[y] = { ...(o.years[y] || {}), [k]: true }; } });
    return o;
  }).filter((o) => o.name);
  const isDup = (o) => contacts.some((c) => nameKey(c.name) === nameKey(o.name) && zip5(c.zip) === zip5(o.zip)); const fresh = items.filter((o) => !isDup(o));
  sheet(`<h2>Import ${esc(file.name)}</h2><p>Found ${items.length} rows: ${fresh.length} new, ${items.length - fresh.length} already on your list (same name and ZIP, skipped).</p>
  <div class="btns"><span class="sp"></span><button class="gh" data-close>Cancel</button>${fresh.length ? `<button class="pri" id="go">Import ${fresh.length}</button>` : ''}</div>`);
  const go = $('#go'); if (!go) return;
  go.onclick = async () => {
    go.disabled = true;
    try {
      const batch = S.writeBatch(store);
      fresh.slice(0, 450).forEach((o) => { const inc = !o.street1 || !o.city; batch.set(cref(newId()), { ...blank(), ...o, needsReview: inc || !!o.needsReview, reviewNote: inc ? 'Address is incomplete' : (o.reviewNote || ''), createdAt: nowIso(), createdBy: myName, source: 'Imported from ' + file.name, updatedAt: nowIso(), updatedBy: myName }); });
      await batch.commit(); closeSheet(); toast(`Imported ${Math.min(fresh.length, 450)} addresses`);
    } catch (e) { go.disabled = false; try { fail(e); } catch (_) { /* toasted */ } }
  };
}
function settingsSheet() {
  const key = pref('apikey') || '';
  sheet(`<h2>Settings</h2><form class="f" id="sf">
  <label>Our return address <span class="hint">one line per row; used for return labels and ignored when scanning</span><textarea name="r" rows="4">${esc(settings.returnLines.join('\n'))}</textarea></label>
  <label>Claude API key for photo scanning <span class="hint">optional; saved only in this browser, never in the list or the repo</span><input name="k" type="password" autocomplete="off" value="${esc(key)}" placeholder="sk-ant-..."></label>
  ${key ? '<button type="button" class="gh" id="fk">Forget the key on this device</button>' : ''}
  <div class="btns"><span class="sp"></span><button type="button" class="gh" data-close>Cancel</button><button class="pri">Save</button></div></form>`);
  const fk = $('#fk'); if (fk) fk.onclick = () => { pref('apikey', null); closeSheet(); toast('Key removed from this device'); };
  $('#sf').onsubmit = (e) => {
    e.preventDefault(); const F = new FormData(e.target);
    const L = String(F.get('r') || '').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 5);
    const k = String(F.get('k') || '').trim(); pref('apikey', k || null);
    if (L.join('\n') !== settings.returnLines.join('\n')) {
      if (!canWrite) { needEdit(); return; }
      settings.returnLines = L; $('#sub').textContent = L[0] || 'Our address list';
      S.setDoc(S.doc(store, 'settings', 'main'), { returnLines: L, updatedAt: nowIso(), updatedBy: myName }).catch((err) => { try { fail(err); } catch (_) { /* toasted */ } });
    }
    closeSheet(); toast('Settings saved');
  };
}

/* ---------- start ---------- */
async function start() {
  render();
  if (!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.projectId) {
    setState('setup'); gate('Not connected yet', "This copy of the site doesn't have its Firebase settings. Add them to config.js; the README walks through it in about ten minutes."); return;
  }
  let A;
  try { [A, FA, S] = await Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js')]); }
  catch (e) { setState('error'); gate('Could not load', 'The sign-in code did not load. Check your connection, then reload the page.'); return; }
  const app = A.initializeApp(firebaseConfig);
  auth = FA.getAuth(app);
  try { store = S.initializeFirestore(app, { localCache: S.persistentLocalCache({ tabManager: S.persistentMultipleTabManager() }) }); }
  catch (e) { store = S.getFirestore(app); }
  FA.getRedirectResult(auth).catch(authErr);
  FA.onAuthStateChanged(auth, (u) => {
    stop(); me = u; loaded = false; contacts = []; canWrite = true;
    if (!u) { setState('signin'); gate('Sign in to open the list', 'The addresses are private. Only the Google accounts on the list can see them.', { signin: true }); return; }
    myName = String(u.displayName || u.email || '').split(/[\s@]/)[0];
    setState('loading'); gate('Opening the card box…', ''); listen();
  });
}
start();
