/* Lister · conta e sincronização online (Firebase Auth + Firestore) · Niedson Emanoel
   O app continua funcionando sem login (IndexedDB local). Com login, cada gravação local também vai para
   users/{uid}/... no Firestore, e ao entrar os dados do aparelho e da nuvem são mesclados. */
const FB_VER = '10.12.2';
const SYNC = { on: false, user: null, state: 'off', fb: null, db: null, auth: null, err: '' };
const evKey = e => `${e.ts}_${e.itemId}`;
const simKey = s => `${s.form}_${s.startedAt}`;
const clean = o => JSON.parse(JSON.stringify(o)); // tira undefined/funções antes de mandar ao Firestore

let _readyRes; SYNC.ready = new Promise(r => _readyRes = r);
async function syncInit() {
  const cfg = window.FIREBASE_CONFIG;
  if (!cfg || !cfg.apiKey) { SYNC.err = 'A conta online não está configurada neste site.'; renderAccount(); landFail(); _readyRes(false); return; }
  try {
    const base = `https://www.gstatic.com/firebasejs/${FB_VER}/`;
    const [app, auth, fs] = await Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-firestore.js')]);
    const fapp = app.initializeApp(cfg);
    SYNC.fb = { app, auth, fs };
    SYNC.auth = auth.getAuth(fapp);
    auth.setPersistence(SYNC.auth, auth.browserLocalPersistence).catch(() => {});
    try { SYNC.db = fs.initializeFirestore(fapp, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) }); }
    catch { SYNC.db = fs.getFirestore(fapp); }
    if (window.FIREBASE_EMULATOR) { auth.connectAuthEmulator(SYNC.auth, 'http://127.0.0.1:9099', { disableWarnings: true }); fs.connectFirestoreEmulator(SYNC.db, '127.0.0.1', 8080); } // só em testes locais
    SYNC.on = true;
    auth.onAuthStateChanged(SYNC.auth, async u => {
      SYNC.user = u; renderAccount();
      try { localStorage.setItem('te-auth', u ? '1' : '0'); } catch {}
      if (!u) { showLanding(); return; }
      closeLanding();
      while (typeof BOOTED === 'undefined' || !BOOTED) await new Promise(r => setTimeout(r, 50));
      await ownLocalData(u.uid);
      await syncMerge();
      maybeOnboard();
    });
    _readyRes(true);
  } catch (e) { SYNC.err = 'Não foi possível carregar o login: ' + (e.message || e); renderAccount(); landFail(); _readyRes(false); }
}

/* --------- grava na nuvem a cada gravação local --------- */
const _put = DB.put.bind(DB);
DB.put = async function (store, v) {
  const r = await _put(store, v);
  if (SYNC.user && SYNC.db && !SYNC.merging) pushOne(store, store === 'events' || store === 'sims' ? Object.assign({}, v, { id: r }) : v).catch(e => syncFail(e));
  return r;
};
function ref(...p) { const { fs } = SYNC.fb; return fs.doc(SYNC.db, 'users', SYNC.user.uid, ...p); }
async function pushOne(store, v) {
  const { fs } = SYNC.fb;
  setState('saving');
  if (store === 'events') { const o = clean(v); delete o.id; await fs.setDoc(ref('events', evKey(v)), o); }
  else if (store === 'marks') await fs.setDoc(ref('marks', v.itemId), clean(Object.assign({ u: Date.now() }, v)));
  else if (store === 'sims') { const o = clean(v); delete o.id; o.u = Date.now(); await fs.setDoc(ref('sims', simKey(v)), o); }
  else if (store === 'meta') {
    if (v.k.startsWith('_')) return setState('ok');
    await fs.setDoc(ref('state', 'meta'), { [v.k]: v.v === undefined ? null : clean({ x: v.v }).x ?? null, _mts: { [v.k]: Date.now() } }, { merge: true });
  }
  setState('ok');
}
const isOffline = e => e && (e.code === 'unavailable' || e.code === 'deadline-exceeded' || /offline|network|Failed to fetch/i.test(e.message || ''));
function syncFail(e) {
  SYNC.err = (e && (e.code ? e.code + ': ' : '') + (e.message || e)) || 'erro desconhecido';
  console.error('[sync]', e);
  setState(isOffline(e) ? 'offline' : 'error');
  if (SYNC.state === 'offline') retrySoon();
}
let retryT = null;
function retrySoon() { clearTimeout(retryT); retryT = setTimeout(() => { if (SYNC.user && SYNC.state !== 'ok') syncMerge(); }, 30000); }
addEventListener('online', () => { if (SYNC.user && SYNC.state !== 'ok') syncMerge(); });
/* dados locais de outra conta não se misturam com a conta que entrou */
async function ownLocalData(uid) {
  const owner = S.meta._owner;
  if (owner && owner !== uid) {
    const keep = {}; for (const k of ['theme', 'cvd', 'fs']) if (k in S.meta) keep[k] = S.meta[k];
    for (const st of ['events', 'marks', 'sims', 'meta']) await DB.clear(st);
    S.events = []; S.marks = {}; S.sims = []; S.meta = {};
    for (const [k, v] of Object.entries(keep)) await _put('meta', { k, v });
    await loadAll();
  }
  S.meta._owner = uid; await _put('meta', { k: '_owner', v: uid });
}
function setState(s) {
  SYNC.state = s;
  document.querySelectorAll('.syncState').forEach(el => { el.textContent = stateTxt(); el.title = s === 'error' || s === 'offline' ? SYNC.err + ' · clique para tentar de novo' : ''; el.classList.toggle('bad', s === 'error'); });
  const d = document.getElementById('syncErr'); if (d) d.textContent = s === 'error' || s === 'offline' ? 'Detalhe: ' + SYNC.err : '';
}
const stateTxt = () => ({ ok: 'Sincronizado', saving: 'Salvando…', merging: 'Sincronizando…', error: 'Erro ao sincronizar · tentar de novo', offline: 'Sem conexão · tentando de novo', off: '' })[SYNC.state] || '';
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('.syncState') && SYNC.user && (SYNC.state === 'error' || SYNC.state === 'offline')) syncMerge(); });

/* --------- ao entrar: mescla aparelho + nuvem --------- */
async function syncMerge() {
  const { fs } = SYNC.fb; SYNC.merging = true; setState('merging');
  try {
    const [evS, mkS, smS, metaD] = await Promise.all(['events', 'marks', 'sims'].map(c => fs.getDocs(fs.collection(SYNC.db, 'users', SYNC.user.uid, c))).concat([fs.getDoc(ref('state', 'meta'))]));
    const batchOps = [];
    // eventos: união
    const localEv = new Map(S.events.map(e => [evKey(e), e])), remoteEv = new Map(evS.docs.map(d => [d.id, d.data()]));
    for (const [k, e] of remoteEv) if (!localEv.has(k)) await _put('events', e);
    for (const [k, e] of localEv) if (!remoteEv.has(k)) { const o = clean(e); delete o.id; batchOps.push(['events', k, o]); }
    // marcações: a mais recente vence
    const remoteMk = new Map(mkS.docs.map(d => [d.id, d.data()]));
    for (const [id, m] of remoteMk) { const l = S.marks[id]; if (!l || (m.u || 0) > (l.u || 0)) await _put('marks', m); }
    for (const [id, m] of Object.entries(S.marks)) { const r = remoteMk.get(id); if (!r || (m.u || 0) > (r.u || 0)) batchOps.push(['marks', id, clean(Object.assign({ u: Date.now() }, m))]); }
    // simulados: o terminado ou o mais recente vence
    const localSm = new Map(S.sims.map(s => [simKey(s), s])), remoteSm = new Map(smS.docs.map(d => [d.id, d.data()]));
    const score = s => (s.finishedAt ? 1e15 : 0) + (s.u || 0) + Object.keys(s.answers || {}).length;
    for (const [k, r] of remoteSm) { const l = localSm.get(k); if (!l) await _put('sims', r); else if (score(r) > score(l)) await _put('sims', Object.assign({}, r, { id: l.id })); }
    for (const [k, l] of localSm) { const r = remoteSm.get(k); if (!r || score(l) > score(r)) { const o = clean(l); delete o.id; o.u = Date.now(); batchOps.push(['sims', k, o]); } }
    // preferências e plano: por chave, a mais recente vence
    const rm = metaD.exists() ? metaD.data() : {}, rts = rm._mts || {}, lts = S.meta._mts || {};
    const metaOut = {}, mtsOut = {};
    for (const [k, v] of Object.entries(rm)) if (!k.startsWith('_') && (rts[k] || 0) > (lts[k] || 0)) { await _put('meta', { k, v }); lts[k] = rts[k]; }
    for (const [k, v] of Object.entries(S.meta)) if (!k.startsWith('_') && v !== undefined && (!(k in rm) || (lts[k] || 0) > (rts[k] || 0))) { metaOut[k] = clean({ x: v }).x ?? null; mtsOut[k] = lts[k] || Date.now(); }
    await _put('meta', { k: '_mts', v: lts });
    // envia em lotes de 400
    for (let i = 0; i < batchOps.length; i += 400) {
      const b = fs.writeBatch(SYNC.db);
      for (const [c, k, o] of batchOps.slice(i, i + 400)) b.set(ref(c, k), o);
      await b.commit();
    }
    if (Object.keys(metaOut).length) await fs.setDoc(ref('state', 'meta'), Object.assign(metaOut, { _mts: mtsOut }), { merge: true });
    await fs.setDoc(fs.doc(SYNC.db, 'users', SYNC.user.uid), { name: SYNC.user.displayName || '', email: SYNC.user.email || '', lastSync: Date.now() }, { merge: true });
    await loadAll(); applyTheme(); rebuild(); rerenderCurrent();
    setState('ok');
    if (batchOps.length || remoteEv.size) toast('Dados sincronizados com a sua conta');
  } catch (e) { syncFail(e); if (SYNC.state === 'error') toast('Não foi possível sincronizar: ' + SYNC.err); }
  SYNC.merging = false;
}
// registra quando cada preferência mudou, para a mescla saber qual é a mais nova
const _setMeta = setMeta;
setMeta = async function (k, v) {
  if (k !== '_mts') { S.meta._mts = Object.assign({}, S.meta._mts, { [k]: Date.now() }); await _put('meta', { k: '_mts', v: S.meta._mts }); }
  return _setMeta(k, v);
};
async function wipeCloud() {
  if (!SYNC.user) return;
  const { fs } = SYNC.fb;
  for (const c of ['events', 'marks', 'sims']) {
    const snap = await fs.getDocs(fs.collection(SYNC.db, 'users', SYNC.user.uid, c));
    for (let i = 0; i < snap.docs.length; i += 400) { const b = fs.writeBatch(SYNC.db); snap.docs.slice(i, i + 400).forEach(d => b.delete(d.ref)); await b.commit(); }
  }
}

/* --------- interface: conta no menu lateral + janela de login --------- */
function renderAccount() {
  for (const id of ['acct', 'acctCfg']) {
    const el = document.getElementById(id); if (!el) continue;
    if (!window.FIREBASE_CONFIG || !window.FIREBASE_CONFIG.apiKey) { el.innerHTML = id === 'acctCfg' ? '<div class="small muted">A sincronização online ainda não foi configurada neste site. Seus dados ficam salvos neste navegador; use o backup para levar a outro aparelho.</div>' : ''; continue; }
    if (SYNC.err && !SYNC.on) { el.innerHTML = `<div class="tiny faint">${esc(SYNC.err)}</div>`; continue; }
    if (!SYNC.user) { el.innerHTML = `<button class="btn primary sm acctbtn" data-login>Entrar e sincronizar</button><div class="tiny faint" style="margin-top:4px">Seu progresso em todos os aparelhos.</div>`; }
    else {
      const u = SYNC.user, nm = u.displayName || u.email || 'Conta';
      el.innerHTML = `<div class="acct"><span class="av">${u.photoURL ? `<img src="${esc(u.photoURL)}" alt="" referrerpolicy="no-referrer">` : esc(nm[0].toUpperCase())}</span><span class="an"><b>${esc(nm)}</b><span class="tiny faint syncState">${stateTxt()}</span></span><button class="btn ghost sm" data-logout title="Sair da conta">Sair</button></div>${id === 'acctCfg' ? `<div class="tiny faint" style="margin-top:8px">${esc(u.email || '')}</div><div id="syncErr" class="tiny" style="color:var(--bad);margin-top:4px;word-break:break-word"></div>` : ''}`;
      setTimeout(() => setState(SYNC.state), 0);
    }
    el.querySelectorAll('[data-login]').forEach(b => b.onclick = () => openLogin('login'));
    el.querySelectorAll('[data-logout]').forEach(b => b.onclick = async () => { await SYNC.fb.auth.signOut(SYNC.auth); toast('Você saiu da conta.'); });
  }
}
const GSVG = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
async function openLogin(mode, preEmail) {
  mode = mode === 'signup' ? 'signup' : 'login';
  document.querySelectorAll('.modal.auth').forEach(m => m.remove());
  if (!SYNC.on) { const ok = await SYNC.ready; if (!ok) { toast(SYNC.err || 'A conta online não está disponível agora. Você pode continuar sem conta.'); return; } }
  const local = location.protocol === 'file:', up = mode === 'signup';
  const d = document.createElement('div'); d.className = 'modal auth'; d.innerHTML = `<div class="mbox" role="dialog" aria-modal="true" aria-labelledby="mt">
    <button class="mx" aria-label="Fechar">×</button>
    <h2 id="mt">${up ? 'Criar conta' : 'Entrar'}</h2>
    <p class="small muted" style="margin:0 0 14px">${up ? 'A conta guarda suas respostas, marcações, simulados e plano na nuvem, para você continuar de qualquer aparelho.' : 'Entre para continuar de onde parou.'}</p>
    ${local ? `<div class="notice" style="margin-bottom:12px">Você abriu o app direto do arquivo. O Google só funciona no site hospedado; com e-mail funciona.</div>` : ''}
    <button class="btn gbtn" id="lgg">${GSVG}${up ? 'Criar conta com Google' : 'Entrar com Google'}</button>
    <div class="or"><span>ou com e-mail</span></div>
    ${up ? `<label class="fld">Nome <input type="text" id="lnm" autocomplete="name" maxlength="60"></label>` : ''}
    <label class="fld">E-mail <input type="email" id="lem" autocomplete="email" value="${esc(preEmail || '')}"></label>
    <label class="fld">Senha${up ? ' <span class="tiny faint">(pelo menos 6 caracteres)</span>' : ''} <input type="password" id="lpw" autocomplete="${up ? 'new-password' : 'current-password'}" minlength="6"></label>
    <div class="row" style="gap:8px;align-items:center"><button class="btn primary" id="lgo">${up ? 'Criar conta' : 'Entrar'}</button><span class="spacer"></span>${up ? '' : '<a href="#" id="lfp" class="small">Esqueci a senha</a>'}</div>
    <div id="lerr" class="small" role="alert" style="color:var(--bad);margin-top:10px"></div>
    <div class="mswitch">${up ? 'Já tem conta? <a href="#" id="lsw">Entrar</a>' : 'Ainda não tem conta? <a href="#" id="lsw">Criar conta</a>'}</div></div>`;
  document.body.appendChild(d);
  const close = () => d.remove();
  d.querySelector('.mx').onclick = close; d.onclick = e => { if (e.target === d) close(); };
  d.addEventListener('keydown', e => { if (e.key === 'Escape') close(); if (e.key === 'Enter' && e.target.tagName === 'INPUT') d.querySelector('#lgo').click(); });
  const A = SYNC.fb.auth, msg = d.querySelector('#lerr');
  const err = e => {
    msg.textContent = authMsg(e);
    if (!up && ['auth/invalid-credential', 'auth/user-not-found', 'auth/wrong-password'].includes(e.code)) {
      msg.insertAdjacentHTML('beforeend', e.code === 'auth/user-not-found' ? ' <a href="#" id="lmk">Criar conta com ele</a>.' : ' Se ainda não tem conta, <a href="#" id="lmk">crie uma agora</a>.');
      d.querySelector('#lmk').onclick = ev => { ev.preventDefault(); openLogin('signup', em()); };
    }
  };
  const busy = on => d.querySelectorAll('button').forEach(b => b.disabled = on);
  d.querySelector('#lsw').onclick = ev => { ev.preventDefault(); openLogin(up ? 'login' : 'signup', em()); };
  d.querySelector('#lgg').onclick = async () => { busy(true); try { await A.signInWithPopup(SYNC.auth, new A.GoogleAuthProvider()); close(); } catch (e) { if (e.code === 'auth/popup-blocked') { await A.signInWithRedirect(SYNC.auth, new A.GoogleAuthProvider()); } else err(e); } busy(false); };
  const em = () => d.querySelector('#lem').value.trim(), pw = () => d.querySelector('#lpw').value;
  d.querySelector('#lgo').onclick = async () => {
    msg.textContent = '';
    if (!em()) return err({ code: 'need-email' });
    if (!pw()) return err({ code: 'need-pw' });
    busy(true);
    try {
      if (up) {
        const nome = d.querySelector('#lnm').value.trim();
        const cred = await A.createUserWithEmailAndPassword(SYNC.auth, em(), pw());
        if (nome) { await A.updateProfile(cred.user, { displayName: nome }); renderAccount(); }
        close(); toast('Conta criada. Seu progresso agora fica salvo na nuvem.');
      } else { await A.signInWithEmailAndPassword(SYNC.auth, em(), pw()); close(); }
    } catch (e) { err(e); }
    busy(false);
  };
  const fp = d.querySelector('#lfp');
  if (fp) fp.onclick = async ev => { ev.preventDefault(); if (!em()) { err({ code: 'need-email' }); return; } try { await A.sendPasswordResetEmail(SYNC.auth, em()); msg.textContent = 'Enviamos um link para redefinir a senha.'; } catch (e) { err(e); } };
  (d.querySelector('#lnm') || (preEmail ? d.querySelector('#lpw') : d.querySelector('#lem'))).focus();
}

/* --------- landing: o app só abre com conta --------- */
function showLanding() {
  const l = document.getElementById('landing'); if (!l) return;
  l.hidden = false; l.classList.remove('wait'); document.body.classList.add('lopen');
}
function closeLanding() {
  const l = document.getElementById('landing'); if (l) { l.hidden = true; l.classList.remove('wait'); }
  document.body.classList.remove('lopen');
}
function landFail() {
  const l = document.getElementById('landing'); if (!l) return; showLanding();
  const act = l.querySelector('.lact');
  if (act && !l.querySelector('.lerr')) act.insertAdjacentHTML('beforebegin', `<p class="lerr" role="alert">O login não carregou. Verifique a internet e tente de novo.</p>`);
  if (act) act.innerHTML = '<button class="btn primary" onclick="location.reload()">Tentar de novo</button>';
}
document.querySelectorAll('[data-land]').forEach(b => b.onclick = () => openLogin(b.dataset.land));

function authMsg(e) {
  return ({ 'auth/invalid-credential': 'E-mail ou senha incorretos.', 'auth/wrong-password': 'E-mail ou senha incorretos.', 'auth/user-not-found': 'Não há conta com esse e-mail.',
    'auth/email-already-in-use': 'Já existe uma conta com esse e-mail. Use Entrar.', 'auth/weak-password': 'A senha precisa de pelo menos 6 caracteres.', 'auth/invalid-email': 'E-mail inválido.',
    'auth/popup-closed-by-user': 'A janela do Google foi fechada antes de terminar.', 'auth/unauthorized-domain': 'Este endereço não está autorizado no Firebase (Authentication → Configurações → Domínios autorizados).',
    'auth/operation-not-supported-in-this-environment': 'O login do Google não funciona abrindo o arquivo direto. Use o site hospedado.', 'need-email': 'Digite seu e-mail.', 'need-pw': 'Digite a senha.', 'auth/missing-password': 'Digite a senha.', 'auth/too-many-requests': 'Muitas tentativas. Espere alguns minutos e tente de novo.', 'auth/network-request-failed': 'Sem conexão com a internet.' })[e.code] || (e.message || 'Erro ao entrar.');
}
syncInit();
