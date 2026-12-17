/* Enamed TRI — banco local, TRI oficial (Rasch/EAP, parâmetros do INEP) e trilha guiada.
   Dados do aluno: IndexedDB do navegador ("enamed-tri"). Nenhum dado sai do computador. */
'use strict';
const D = window.ENAMED;
const M = D.MODEL;
const RV = window.REVALIDA || { EDS: [], ITEMS: [] };
const ITEMS = D.ITEMS.concat(RV.ITEMS); // Revalida entra no banco, mas não na TRI (sem parâmetro b)
const N_EN = D.ITEMS.length;
const BYID = Object.fromEntries(ITEMS.map((it, i) => [it.id, Object.assign(it, { idx: i })]));
const AREAS = D.AREAS;
const TEMAS = D.TEMAS;
const ED_NAME = { e25: 'Enamed 2025', e26: 'Enamed 2026', r26: 'Enamed 2026 (reaplicação)' };
for (const e of RV.EDS) ED_NAME[e.ed] = e.name;
const AREA_SH = { 1: 'CM', 2: 'Ped', 3: 'Cir', 4: 'GO', 5: 'MFC', 6: 'SC', 7: 'SM' };
const ED_SHORT = { e25: '2025', e26: '2026', r26: '2026-R' };
for (const e of RV.EDS) ED_SHORT[e.ed] = 'Rev ' + e.short;
const ED_ORDER = ['e25', 'e26', 'r26', ...RV.EDS.map(e => e.ed)];
const DAY = 864e5;
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (x, d = 1) => (x == null || isNaN(x)) ? '—' : Number(x).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (x, d = 0) => (x == null || isNaN(x)) ? '—' : fmt(100 * x, d) + '%';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const sgn = (x, d = 2) => (x > 0 ? '+' : x < 0 ? '−' : '±') + fmt(Math.abs(x), d);

/* ---------------- IndexedDB ---------------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('enamed-tri', 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore('events', { keyPath: 'id', autoIncrement: true });
        db.createObjectStore('marks', { keyPath: 'itemId' });
        db.createObjectStore('sims', { keyPath: 'id', autoIncrement: true });
        db.createObjectStore('meta', { keyPath: 'k' });
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  all(store) { return new Promise((res, rej) => { const q = this.db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  put(store, v) { return new Promise((res, rej) => { const q = this.db.transaction(store, 'readwrite').objectStore(store).put(v); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  del(store, k) { return new Promise((res, rej) => { const q = this.db.transaction(store, 'readwrite').objectStore(store).delete(k); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); },
  clear(store) { return new Promise((res, rej) => { const q = this.db.transaction(store, 'readwrite').objectStore(store).clear(); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); },
};
const S = { events: [], marks: {}, sims: [], meta: { goal: 75, examDate: '', countRetries: false, ref: 'e26' } };
async function loadAll() {
  S.events = (await DB.all('events')).sort((a, b) => a.ts - b.ts);
  S.marks = Object.fromEntries((await DB.all('marks')).map(m => [m.itemId, m]));
  S.sims = await DB.all('sims');
  for (const m of await DB.all('meta')) S.meta[m.k] = m.v;
}
async function setMeta(k, v) { S.meta[k] = v; await DB.put('meta', { k, v }); }

/* ---------------- TRI (Rasch, parâmetros oficiais) ---------------- */
// Grade de quadratura e prior N(0, σ²). P(acerto) = 1/(1+exp(-a(θ − (b+δ)))), calibrado para reproduzir a tabela oficial INEP.
const QN = 301, QLO = -6, QSTEP = 12 / (QN - 1);
const Q = Float64Array.from({ length: QN }, (_, i) => QLO + i * QSTEP);
const PRIOR = Float64Array.from(Q, t => -0.5 * (t / M.sd) ** 2);
const LP1 = {}, LP0 = {};
for (const it of ITEMS) if (it.b != null) {
  const a = new Float64Array(QN), z = new Float64Array(QN);
  for (let i = 0; i < QN; i++) { const p = pr(Q[i], it.b); a[i] = Math.log(p); z[i] = Math.log(1 - p); }
  LP1[it.id] = a; LP0[it.id] = z;
}
function pr(th, b) { return 1 / (1 + Math.exp(-M.a * (th - (b + M.shift)))); }
function eap(ll, prior = PRIOR) {
  let mx = -Infinity; const v = new Float64Array(QN);
  for (let i = 0; i < QN; i++) { v[i] = ll[i] + prior[i]; if (v[i] > mx) mx = v[i]; }
  let s = 0, m = 0, m2 = 0;
  for (let i = 0; i < QN; i++) { const w = Math.exp(v[i] - mx); s += w; m += w * Q[i]; m2 += w * Q[i] * Q[i]; }
  m /= s; return { th: m, se: Math.sqrt(Math.max(0, m2 / s - m * m)) };
}
function normPrior(mu, sd) { return Float64Array.from(Q, t => -0.5 * ((t - mu) / sd) ** 2); }
const nota = th => clamp(Math.round((th * M.DA + M.MA) * 10) / 10, 0, 100);
const thetaOfNota = n => (n - M.MA) / M.DA;
function Phi(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = 0.3989423 * Math.exp(-z * z / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
function percentileOfNota(n, ed = S.meta.ref || 'e26') {
  const arr = D.FORMS[ed].nt_pct; // 201 quantis
  if (n <= arr[0]) return 0; if (n >= arr[200]) return 100;
  let i = 0; while (i < 200 && arr[i + 1] < n) i++;
  const f = (n - arr[i]) / Math.max(1e-9, arr[i + 1] - arr[i]);
  return clamp((i + f) / 2, 0, 100);
}
const NT_TOP10 = ed => D.FORMS[ed].nt_pct[180];

/* ---------------- Modelo do aluno ---------------- */
// Retenção pelo FSRS-4.5 (Free Spaced Repetition Scheduler), com os 17 parâmetros padrão publicados.
// R(t,S) = (1 + 19/81 · t/S)^−0,5 ; S = estabilidade (dias até R cair para 90%); D = dificuldade (1–10).
const FSRS_W = [0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755];
const F_DECAY = -0.5, F_FACTOR = 19 / 81, RET_ALVO = 0.9, MIN_GAP_DIAS = 2, REV_MAX = 0.35;
const retr = (S_, days) => Math.pow(1 + F_FACTOR * Math.max(0, days) / S_, F_DECAY);
const fsrsInterval = S_ => S_ / F_FACTOR * (Math.pow(RET_ALVO, 1 / F_DECAY) - 1); // = S para retenção-alvo 90%
const fsrsD0 = G => clamp(FSRS_W[4] - (G - 3) * FSRS_W[5], 1, 10);
// nota FSRS a partir da resposta: erro → 1 (Again); acerto no chute → 1; acerto com dúvida → 2 (Hard); acerto com certeza → 3 (Good), ou 4 (Easy) se rápido
function fsrsGrade(e) {
  const conf = e.conf || 'certeza';
  if (!e.correct || conf === 'chute') return 1;
  if (conf === 'duvida') return 2;
  return (e.mode === 'pratica' && e.timeMs > 5000 && e.timeMs < 45000) ? 4 : 3;
}
function fsrsReview(s, G, days) {
  const w = FSRS_W;
  if (!s.S) { s.S = w[G - 1]; s.D = fsrsD0(G); return; }
  const R = retr(s.S, days), D_ = s.D;
  if (G === 1) s.S = Math.min(s.S, w[11] * Math.pow(D_, -w[12]) * (Math.pow(s.S + 1, w[13]) - 1) * Math.exp(w[14] * (1 - R)));
  else s.S = s.S * (Math.exp(w[8]) * (11 - D_) * Math.pow(s.S, -w[9]) * (Math.exp(w[10] * (1 - R)) - 1) * (G === 2 ? w[15] : 1) * (G === 4 ? w[16] : 1) + 1);
  s.S = Math.max(0.1, s.S);
  s.D = clamp(w[7] * fsrsD0(3) + (1 - w[7]) * (D_ - w[6] * (G - 3)), 1, 10);
}
let MODEL = null;
function rebuild() {
  const now = Date.now();
  const st = {};               // estado por item
  const ll = new Float64Array(QN);
  const hist = [];             // evolução do θ (1ª tentativa de cada item pontuado)
  let nScored = 0;
  for (const e of S.events) {
    const it = BYID[e.itemId]; if (!it) continue;
    let s = st[e.itemId];
    if (!s) s = st[e.itemId] = { n: 0, first: null, last: null, S: 0, D: 0, lastTs: 0, choices: [], correctN: 0 };
    const days = s.lastTs ? (e.ts - s.lastTs) / DAY : 0;
    const conf = e.conf || 'certeza';
    fsrsReview(s, fsrsGrade(e), days);
    s.n++; s.correctN += e.correct ? 1 : 0; s.lastTs = e.ts; s.last = e; s.lastConf = conf; s.choices.push(e.choice);
    const counts = (s.n === 1 || S.meta.countRetries) && it.b != null;
    if (s.n === 1) s.first = e;
    if (counts) {
      const L = e.correct ? LP1[it.id] : LP0[it.id];
      if (S.meta.countRetries && s.n > 1) { // substitui a resposta anterior (último estado do item)
        const prev = s.prevCorrect ? LP1[it.id] : LP0[it.id];
        for (let i = 0; i < QN; i++) ll[i] -= prev[i];
      } else nScored++;
      for (let i = 0; i < QN; i++) ll[i] += L[i];
      s.prevCorrect = e.correct;
      const r = eap(ll); hist.push({ ts: e.ts, th: r.th, se: r.se, n: nScored, id: it.id, correct: e.correct });
    }
  }
  const g = eap(ll);
  const theta = nScored ? g.th : 0, se = nScored ? g.se : M.sd;
  // por item
  for (const [id, s] of Object.entries(st)) {
    s.R = retr(s.S, (now - s.lastTs) / DAY);
    s.lastCorrect = !!s.last.correct;
    s.due = s.lastTs + Math.max(MIN_GAP_DIAS, fsrsInterval(s.S)) * DAY; // quando R cai para 90% (mínimo de 2 dias para não decorar o gabarito)
    s.isDue = now >= s.due;
  }
  // por tema
  const temas = {};
  const totalScored = ITEMS.filter(i => i.b != null).length;
  for (const [code, name] of Object.entries(TEMAS)) {
    const its = ITEMS.filter(i => i.tcode === code);
    const scored = its.filter(i => i.b != null);
    const tll = new Float64Array(QN); let n = 0, nEff = 0, correct = 0, att = 0, recentC = 0, recentN = 0;
    const lastCorrectR = []; let trapN = 0;
    for (const it of its) {
      const s = st[it.id]; if (!s) continue;
      att += s.n; correct += s.correctN;
      nEff += s.n * Math.exp(-(now - s.lastTs) / (60 * DAY));
      if (it.b != null) { const L = s.lastCorrect ? LP1[it.id] : LP0[it.id]; for (let i = 0; i < QN; i++) tll[i] += L[i]; n++; }
      if (s.lastCorrect) lastCorrectR.push(s.R);
      if (it.distrator && s.choices.includes(it.distrator)) trapN++;
    }
    // acerto recente (últimas 6 respostas do tema)
    const evs = S.events.filter(e => BYID[e.itemId]?.tcode === code).slice(-6);
    recentN = evs.length; recentC = evs.filter(e => e.correct).length;
    const tp = eap(tll, normPrior(theta, 0.55));
    const mastery = scored.length ? scored.reduce((a, it) => a + pr(tp.th, it.b), 0) / scored.length : null;
    const Rbar = lastCorrectR.length ? lastCorrectR.reduce((a, b) => a + b, 0) / lastCorrectR.length : 1;
    const retention = mastery == null ? null : mastery * Rbar;
    const top10 = avg(scored.map(i => i.p_top10)), all = avg(scored.map(i => i.p_all));
    const confidence = 1 - Math.exp(-nEff / 4);
    const weight = its.filter(i => !i.rv).length / N_EN; // peso do tema na prova: só Enamed
    const seen = its.filter(i => st[i.id]).length;
    temas[code] = { code, name, items: its, n: its.length, scoredN: scored.length, seen, att, correct, nObs: n, th: tp.th, mastery, retention, Rbar,
      top10, all, confidence, weight, recentC, recentN, trapN,
      areas: [...new Set(its.map(i => i.area))] };
  }
  // ganho esperado (4 fatores, pesos fixos e explícitos)
  const W = { gap: 0.35, forget: 0.25, weight: 0.25, zone: 0.15 };
  for (const t of Object.values(temas)) {
    if (t.mastery == null) { t.gain = 0; t.f = {}; continue; }
    const f = {
      gap: clamp((t.top10 - t.mastery) / 0.35, 0, 1),
      forget: clamp((t.mastery - t.retention) / 0.25, 0, 1),
      weight: clamp(t.weight / 0.05, 0, 1),
      zone: clamp(1 - Math.abs(t.mastery - 0.55) / 0.45, 0, 1),
    };
    const avail = t.items.filter(i => i.gab && (!st[i.id] || st[i.id].isDue)).length;
    t.f = f; t.avail = avail;
    t.gain = (W.gap * f.gap + W.forget * f.forget + W.weight * f.weight + W.zone * f.zone) * (avail ? 1 : 0.2);
  }
  // por área
  const areas = {};
  for (const [a, name] of Object.entries(AREAS)) {
    const its = ITEMS.filter(i => i.area == a && i.b != null);
    const tll = new Float64Array(QN); let n = 0;
    for (const it of its) { const s = st[it.id]; if (!s) continue; const L = s.lastCorrect ? LP1[it.id] : LP0[it.id]; for (let i = 0; i < QN; i++) tll[i] += L[i]; n++; }
    const tp = eap(tll, normPrior(theta, 0.45));
    areas[a] = { a, name, n, nItems: its.length, th: tp.th, you: avg(its.map(i => pr(tp.th, i.b))), top10: avg(its.map(i => i.p_top10)), all: avg(its.map(i => i.p_all)) };
  }
  MODEL = { st, theta, se, nScored, hist, temas, areas, W, now };
  updateSide();
  return MODEL;
}
function avg(a) { a = a.filter(x => x != null); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }

/* ---------------- Recomendação: frases acionadas por números ---------------- */
function reasonsFor(t) {
  const R = [];
  if (t.confidence < 0.35) R.push({ k: 'info', ic: '?', t: 'Poucos dados ainda', d: t.att ? `Você tem ${t.att} ${t.att === 1 ? 'resposta' : 'respostas'} neste tema. Responda mais algumas para a estimativa ficar confiável.` : 'Você ainda não respondeu questões deste tema. A estimativa usa sua nota geral até as primeiras respostas.' });
  if (t.top10 != null && t.mastery != null && t.top10 - t.mastery >= 0.12) R.push({ k: 'bad', ic: '↑', t: 'Distância para o top 10%', d: `Os 10% melhores do Enamed acertam ${pct(t.top10)} das questões deste tema. Você está em ${pct(t.mastery)}.` });
  if (t.mastery != null && t.mastery - t.retention >= 0.12) R.push({ k: 'warn', ic: '↓', t: 'Hora de revisar', d: `Você chegou a ${pct(t.mastery)} de domínio, mas o tempo sem revisão derrubou a retenção para ${pct(t.retention)}.` });
  if (t.recentN >= 5 && t.recentC / t.recentN < 0.6) R.push({ k: 'bad', ic: '!', t: 'Erros seguidos', d: `Você acertou ${t.recentC} das últimas ${t.recentN} questões do tema.` });
  if (t.mastery != null && t.mastery >= 0.3 && t.mastery <= 0.7) R.push({ k: 'acc', ic: '◎', t: 'Melhor custo-benefício', d: `Você já tem base (${pct(t.mastery)}) e ainda há muito a subir. É onde uma hora de estudo vira mais pontos.` });
  if (t.weight >= 0.035) R.push({ k: 'acc', ic: '%', t: 'Cai muito na prova', d: `${t.items.filter(i => !i.rv).length} das ${N_EN} questões das três provas do Enamed são deste tema (${pct(t.weight, 1)}).` });
  if (t.trapN >= 2) R.push({ k: 'warn', ic: '⚑', t: 'Pegadinha recorrente', d: `Em ${t.trapN} questões deste tema você marcou a alternativa errada mais marcada no Brasil.` });
  const key = t.items.filter(i => isKey(i) && MODEL.st[i.id] && !MODEL.st[i.id].lastCorrect).length;
  if (key) R.push({ k: 'bad', ic: '★', t: 'Questões essenciais erradas', d: `${key} questão(ões) deste tema que 90% ou mais do top 10% acerta estão erradas no seu histórico.` });
  if (!R.length) R.push({ k: 'info', ic: '·', t: 'Sem alerta específico', d: 'O tema entra na fila pela pontuação de prioridade.' });
  return R;
}
const isKey = i => i.p_top10 != null && i.p_top10 >= 0.9 && (i.p_top10 - i.p_all) >= 0.2;

/* Escolha da próxima questão: revisões vencidas > itens-chave errados > desafio produtivo (b ≈ θ+0,4) priorizando o que o top 10% domina */
function itemPriority(it, th = MODEL.theta) {
  if (!it.gab) return -1;
  const s = MODEL.st[it.id];
  const tg = MODEL.temas[it.tcode];
  const tgain = tg ? tg.gain : 0;
  const explore = tg ? (1 - tg.confidence) * Math.min(1, tg.weight / 0.03) : 0;
  if (s) {
    if (!s.isDue) return 0.02; // revisão ainda não venceu: respeita o espaçamento do FSRS
    const over = Math.min(1, (MODEL.now - s.due) / (3 * DAY));
    if (!s.lastCorrect) return 1.6 + 0.3 * over + (isKey(it) ? 0.3 : 0) + 0.3 * tgain;
    return 1.2 + 0.4 * (RET_ALVO - Math.min(RET_ALVO, s.R)) + 0.3 * tgain + (s.lastConf && s.lastConf !== 'certeza' ? 0.2 : 0);
  }
  const b = it.b ?? th;
  const prox = Math.exp(-((b - (th + 0.4)) ** 2) / 0.8); // desafio na medida: um pouco acima do θ
  return 0.3 * prox + 0.2 * (it.p_top10 ?? 0.6) + 0.35 * tgain + 0.25 * explore + (isKey(it) ? 0.15 : 0);
}
function buildQueue(pool, n, cap = true) {
  // revisões vencidas ocupam no máximo 35% da sessão; o resto são questões novas, com até 25% por tema
  const ranked = pool.filter(i => i.gab).map(i => [i, itemPriority(i)]).filter(x => x[1] > 0.05).sort((a, b) => b[1] - a[1]);
  const revs = ranked.filter(([i]) => MODEL.st[i.id]).map(([i]) => i), news = ranked.filter(([i]) => !MODEL.st[i.id]).map(([i]) => i);
  const nRev = Math.min(revs.length, news.length ? Math.ceil(n * REV_MAX) : n);
  const lim = cap ? Math.max(2, Math.ceil(n * 0.25)) : Infinity, per = {}, out = [], rest = [];
  for (const i of news) { if (out.length >= n - nRev) break; const g = i.tcode || 'area' + i.area; if ((per[g] || 0) < lim) { out.push(i.id); per[g] = (per[g] || 0) + 1; } else rest.push(i.id); }
  for (const id of rest) { if (out.length >= n - nRev) break; out.push(id); }
  const rv = revs.slice(0, n - out.length).map(i => i.id);
  return interleave([rv, out]).slice(0, n);
}
function topTemas(k = 3) { return Object.values(MODEL.temas).filter(t => t.mastery != null).sort((a, b) => b.gain - a.gain).slice(0, k); }

/* ---------------- Listas inteligentes (consultas resolvidas na hora) ---------------- */
const LISTS = [
  { k: 'proxima', t: 'Sessão recomendada', d: 'Revisões pendentes, questões essenciais e questões novas no seu nível.', q: () => buildQueue(ITEMS, 30).map(id => BYID[id]) },
  { k: 'erradas', t: 'Questões que você errou', d: 'Considera a última tentativa. Quando você acertar, a questão sai da lista.', q: () => ITEMS.filter(i => MODEL.st[i.id] && !MODEL.st[i.id].lastCorrect) },
  { k: 'chave', t: 'Questões essenciais', d: 'Questões que 90% ou mais do top 10% acerta, bem acima da média nacional. Aqui ficam as que você ainda não acertou.', q: () => ITEMS.filter(i => isKey(i) && !(MODEL.st[i.id]?.lastCorrect)).sort((a, b) => b.p_top10 - a.p_top10) },
  { k: 'semcerteza', t: 'Acertos sem certeza', d: 'Você acertou, mas marcou dúvida ou chute. Revise antes que vire erro.', q: () => ITEMS.filter(i => MODEL.st[i.id]?.lastCorrect && MODEL.st[i.id].lastConf && MODEL.st[i.id].lastConf !== 'certeza') },
  { k: 'certezaerrada', t: 'Erros com certeza', d: 'Você tinha certeza e errou. Costuma ser conceito aprendido errado.', q: () => ITEMS.filter(i => MODEL.st[i.id] && !MODEL.st[i.id].lastCorrect && (MODEL.st[i.id].lastConf || 'certeza') === 'certeza') },
  { k: 'esquecer', t: 'Hora de revisar', d: 'Você acertou, mas já faz tempo: pelo FSRS, a chance de lembrar caiu abaixo de 90%.', q: () => ITEMS.filter(i => MODEL.st[i.id]?.lastCorrect && MODEL.st[i.id].isDue).sort((a, b) => MODEL.st[a.id].R - MODEL.st[b.id].R) },
  { k: 'impacto', t: 'Mais pontos em menos tempo', d: 'Questões novas e revisões dos 3 temas de maior prioridade.', q: () => { const ts = new Set(topTemas(3).map(t => t.code)); return buildQueue(ITEMS.filter(i => ts.has(i.tcode)), 40, false).map(id => BYID[id]); } },
  { k: 'zona', t: 'Desafio na medida', d: 'Questões novas em que sua chance de acerto fica entre 45% e 70%.', q: () => ITEMS.filter(i => i.b != null && !MODEL.st[i.id] && between(pr(MODEL.theta, i.b), 0.45, 0.7)).sort((a, b) => a.b - b.b) },
  { k: 'armadilhas', t: 'Pegadinhas em que você caiu', d: 'Você marcou a alternativa errada mais marcada no Brasil.', q: () => ITEMS.filter(i => MODEL.st[i.id] && i.distrator && MODEL.st[i.id].choices.includes(i.distrator)) },
  { k: 'semelhantes', t: 'Reforço dos seus erros', d: 'Questões novas dos temas em que você errou.', q: () => { const ts = new Set(ITEMS.filter(i => MODEL.st[i.id] && !MODEL.st[i.id].lastCorrect).map(i => i.tcode)); return ITEMS.filter(i => ts.has(i.tcode) && !MODEL.st[i.id] && i.gab); } },
  { k: 'destaques', t: 'Com marca-texto ou anotação', d: 'Questões em que você destacou trechos ou escreveu notas.', q: () => ITEMS.filter(i => hasHl(i.id) || (S.marks[i.id]?.note || '').trim()) },
  { k: 'revisao', t: 'Marcadas por você', d: 'As questões em que você clicou em Marcar.', q: () => ITEMS.filter(i => S.marks[i.id]?.flag) },
  { k: 'dificeis', t: 'Para ir além', d: 'Questões novas em que sua chance de acerto está abaixo de 40%.', q: () => ITEMS.filter(i => i.b != null && !MODEL.st[i.id] && pr(MODEL.theta, i.b) < 0.4).sort((a, b) => a.b - b.b) },
  { k: 'naofeitas', t: 'Ainda não respondidas', d: 'O restante do banco, na ordem do caderno.', q: () => ITEMS.filter(i => !MODEL.st[i.id] && i.gab) },
];
const between = (x, a, b) => x >= a && x <= b;

/* ---------------- Gráficos SVG (sem dependências) ---------------- */
const tip = $('#tip');
function showTip(html, ev) { tip.innerHTML = html; tip.style.display = 'block'; const x = Math.min(ev.clientX + 14, innerWidth - 290); tip.style.left = x + 'px'; tip.style.top = (ev.clientY + 14) + 'px'; }
function hideTip() { tip.style.display = 'none'; }
function lineChart(el, pts, opts) {
  const W = Math.max(280, el.clientWidth || 700), H = opts.h || (W < 520 ? 190 : 220), P = { l: 34, r: W < 520 ? 62 : 70, t: 12, b: 26 };
  if (!pts.length) { el.innerHTML = `<div class="empty-chart">${opts.empty || 'Sem dados ainda.'}</div>`; return; }
  const xs = pts.map(p => p.x), ys = pts.flatMap(p => [p.y, p.lo, p.hi]).concat(opts.refs.map(r => r.y));
  const x0 = Math.min(...xs), x1 = Math.max(...xs, x0 + 1);
  let y0 = Math.floor(Math.min(...ys) / 10) * 10, y1 = Math.ceil(Math.max(...ys) / 10) * 10; y0 = Math.max(0, y0); y1 = Math.min(100, Math.max(y1, y0 + 20));
  const X = v => P.l + (v - x0) / (x1 - x0) * (W - P.l - P.r), Y = v => P.t + (1 - (v - y0) / (y1 - y0)) * (H - P.t - P.b);
  let g = `<svg class="svgchart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><g class="grid">`;
  for (let v = y0; v <= y1; v += 10) g += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
  g += `</g>`;
  const band = pts.map(p => `${X(p.x)},${Y(p.hi)}`).join(' ') + ' ' + pts.slice().reverse().map(p => `${X(p.x)},${Y(p.lo)}`).join(' ');
  g += `<polygon class="fade" points="${band}" fill="var(--s1)" opacity=".12"/>`;
  for (const r of opts.refs) g += `<line class="ref" x1="${P.l}" x2="${W - P.r}" y1="${Y(r.y)}" y2="${Y(r.y)}" stroke="${r.c}"/><text x="${W - P.r + 6}" y="${Y(r.y) + 4}" style="fill:var(--text-2)">${r.label}</text>`;
  g += `<polyline class="line-draw" pathLength="1" points="${pts.map(p => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round"/>`;
  const last = pts[pts.length - 1];
  g += `<circle class="fade" style="animation-delay:900ms" cx="${X(last.x)}" cy="${Y(last.y)}" r="4.5" fill="var(--s1)" stroke="var(--surface)" stroke-width="2"/>`;
  g += `<text x="${P.l}" y="${H - 6}">${opts.xlab0 || ''}</text><text x="${W - P.r}" y="${H - 6}" text-anchor="end">${opts.xlab1 || ''}</text>`;
  g += `<line id="cross" x1="0" x2="0" y1="${P.t}" y2="${H - P.b}" stroke="var(--line-2)" style="display:none"/><circle id="dot" r="4" fill="var(--s1)" style="display:none"/>`;
  g += `<rect x="${P.l}" y="0" width="${W - P.l - P.r}" height="${H}" fill="transparent" id="hit"/></svg>`;
  el.innerHTML = g;
  const svg = el.querySelector('svg'), hit = svg.querySelector('#hit'), cross = svg.querySelector('#cross'), dot = svg.querySelector('#dot');
  hit.addEventListener('mousemove', ev => {
    const r = svg.getBoundingClientRect(); const mx = ev.clientX - r.left;
    let best = pts[0]; for (const p of pts) if (Math.abs(X(p.x) - mx) < Math.abs(X(best.x) - mx)) best = p;
    cross.setAttribute('x1', X(best.x)); cross.setAttribute('x2', X(best.x)); cross.style.display = '';
    dot.setAttribute('cx', X(best.x)); dot.setAttribute('cy', Y(best.y)); dot.style.display = '';
    showTip(opts.tip(best), ev);
  });
  hit.addEventListener('mouseleave', () => { cross.style.display = 'none'; dot.style.display = 'none'; hideTip(); });
}
function groupedBars(el, rows, series) {
  // rows: [{label, values:[v1,v2,v3], extra}] valores 0..1
  const W = Math.max(280, el.clientWidth || 700), rowH = 18 * series.length + 18, L = W < 560 ? Math.round(W * 0.36) : 250, R = W < 560 ? 40 : 56, H = rows.length * rowH + 24, maxCh = Math.max(10, Math.floor((L - 14) / 6.6));
  let g = `<svg class="svgchart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><g class="grid">`;
  const X = v => L + v * (W - L - R);
  for (let v = 0; v <= 1.0001; v += 0.25) g += `<line x1="${X(v)}" x2="${X(v)}" y1="0" y2="${H - 20}"/><text x="${X(v)}" y="${H - 6}" text-anchor="middle">${Math.round(v * 100)}%</text>`;
  g += '</g>';
  rows.forEach((r, ri) => {
    const y = ri * rowH + 6;
    g += `<text x="${L - 10}" y="${y + rowH / 2}" text-anchor="end" style="fill:var(--text);font-size:12.5px">${esc(r.label.length > maxCh ? r.label.slice(0, maxCh - 1) + '…' : r.label)}</text>`;
    series.forEach((s, si) => {
      const v = r.values[si]; if (v == null) return;
      const yy = y + si * 18 + 2;
      g += `<rect class="grow" style="animation-delay:${Math.min(ri, 14) * 40 + si * 60}ms" x="${L}" y="${yy}" width="${Math.max(2, X(v) - L)}" height="14" rx="4" fill="${s.c}" data-r="${ri}" data-s="${si}"/>`;
      if (si === 0) g += `<text class="fade" style="animation-delay:${Math.min(ri, 14) * 40 + 500}ms" x="${X(v) + 6}" y="${yy + 11}" style="fill:var(--text);font-weight:600">${Math.round(v * 100)}%</text>`;
    });
  });
  g += '</svg>';
  el.innerHTML = g;
  el.querySelectorAll('rect[data-r]').forEach(rc => {
    rc.addEventListener('mousemove', ev => { const r = rows[+rc.dataset.r]; showTip(`<b>${esc(r.label)}</b><br>` + series.map((s, i) => `<span style="color:${s.c}">■</span> ${s.n}: <b>${r.values[i] == null ? '—' : Math.round(r.values[i] * 100) + '%'}</b>`).join('<br>') + (r.extra ? `<br><span class="faint">${r.extra}</span>` : ''), ev); });
    rc.addEventListener('mouseleave', hideTip);
  });
}

/* ---------------- Roteamento ---------------- */
const VIEWS = {};
let CUR = 'hoje';
function go(v, arg) {
  const run = () => { CUR = v; document.querySelectorAll('.navbtn').forEach(b => b.classList.toggle('on', b.dataset.go === v)); hideTip(); hlbar.style.display = 'none'; window.scrollTo(0, 0); VIEWS[v](arg); moveNavInd(); };
  transitionView(run);
}
function transitionView(run) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const view = V();
  const mark = () => { view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter'); clearTimeout(view._t); view._t = setTimeout(() => view.classList.remove('enter'), 1100); };
  if (!reduce && document.startViewTransition && BOOTED) document.startViewTransition(() => { run(); mark(); });
  else { run(); if (!reduce) mark(); }
}
document.querySelectorAll('.navbtn').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
function updateSide() {
  const m = MODEL; if (!m) return;
  $('#sideMini').innerHTML = m.nScored ? `Sua nota hoje <b data-count="${nota(m.theta)}" data-dec="1" data-key="side">${fmt(nota(m.theta))}</b><br>${m.nScored} questões · θ ${fmt(m.theta, 2)}` : 'Responda questões para ver sua nota.';
}
const V = () => $('#view');

/* ---------------- Nível da questão na escala da nota (só exibição) ---------------- */
// Nível = b na escala oficial da nota: 17,544 × b + 67,018. É a nota em que a chance de acertar a questão é de 50%.
const nivelQ = b => b * M.DA + M.MA;
const nivelTxt = b => { const v = nivelQ(b); return v > 100 ? '100+' : v < 0 ? '0' : fmt(v, 0); };
function nivelTag(b) {
  if (b == null) return '';
  if (!MODEL || !MODEL.nScored) return '';
  const d = nivelQ(b) - nota(MODEL.theta);
  return d < -10 ? '<span class="chip good">abaixo do seu nível</span>' : d > 10 ? '<span class="chip bad">acima do seu nível</span>' : '<span class="chip warn">no seu nível</span>';
}
function nivelBar(b) {
  // régua 0–100 com a questão e você
  const q = clamp(nivelQ(b), 0, 100), me = MODEL && MODEL.nScored ? nota(MODEL.theta) : null;
  return `<div class="nivbar" title="Nível da questão ${nivelTxt(b)}${me != null ? ' · sua nota ' + fmt(me) : ''}"><i style="left:${q}%"></i>${me != null ? `<b style="left:${me}%"></b>` : ''}</div>
  <div class="nivleg"><span><i class="q"></i>questão</span>${me != null ? '<span><i class="me"></i>você</span>' : ''}<span class="faint">0</span><span class="spacer"></span><span class="faint">100</span></div>`;
}

/* ---------------- Camada de interface: microinterações ---------------- */
let BOOTED = false;
function toast(msg) {
  const box = $('#toasts'); if (!box) return;
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; box.appendChild(t);
  setTimeout(() => { t.classList.add('out'); t.addEventListener('animationend', () => t.remove(), { once: true }); setTimeout(() => t.remove(), 400); }, 2200);
}
const LASTV = {};
function runCounts(root) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.querySelectorAll('[data-count]').forEach(el => {
    if (el._done) return; el._done = true;
    const to = +el.dataset.count, dec = +(el.dataset.dec || 0), key = el.dataset.key, suf = el.dataset.suf || '';
    const from = key && LASTV[key] != null ? LASTV[key] : (el.dataset.from != null ? +el.dataset.from : (key ? to : 0));
    if (key) LASTV[key] = to;
    if (reduce || from === to || isNaN(to)) { el.textContent = fmt(to, dec) + suf; return; }
    const t0 = performance.now(), dur = Math.min(1100, 450 + Math.abs(to - from) * 12);
    const step = now => { const k = Math.min(1, (now - t0) / dur); const e = 1 - Math.pow(1 - k, 4); el.textContent = fmt(from + (to - from) * e, dec) + suf; if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}
const PILLPOS = {};
function slidePills(root) {
  root.querySelectorAll('.pill-toggle').forEach((pt, idx) => {
    const on = pt.querySelector('button.on'); if (!on) return;
    const key = pt.id || pt.className + idx;
    let ind = pt.querySelector('.pind'); if (!ind) { ind = document.createElement('span'); ind.className = 'pind'; pt.prepend(ind); }
    pt.classList.add('slid');
    const conf = [...on.classList].find(c => c.startsWith('c-')); ind.className = 'pind ' + (conf || '');
    const x = on.offsetLeft, w = on.offsetWidth, prev = PILLPOS[key];
    if (prev && (prev.x !== x || prev.w !== w)) { ind.style.transition = 'none'; ind.style.transform = `translateX(${prev.x}px)`; ind.style.width = prev.w + 'px'; void ind.offsetWidth; ind.style.transition = ''; }
    requestAnimationFrame(() => { ind.style.transform = `translateX(${x}px)`; ind.style.width = w + 'px'; });
    PILLPOS[key] = { x, w };
  });
}
function splitTitle(root) {
  root.querySelectorAll('h1').forEach(h => {
    if (h._split || h.children.length) return; h._split = true;
    const words = h.textContent.split(/(\s+)/);
    h.innerHTML = words.map((w, i) => /\s+/.test(w) ? w : `<span class="w" style="--wi:${i / 2}">${esc(w)}</span>`).join('');
  });
  let i = 0; root.querySelectorAll(':scope > .card, :scope > .grid > .card, .smart > button').forEach(c => c.style.setProperty('--i', i++));
}
function spark(el, n = 10) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !el) return;
  const r = el.getBoundingClientRect(); const sp = document.createElement('div'); sp.className = 'spark';
  sp.style.left = (r.left + 27) + 'px'; sp.style.top = (r.top + r.height / 2) + 'px';
  sp.innerHTML = Array.from({ length: n }, (_, k) => `<i style="--r:${k * 360 / n}deg"></i>`).join('');
  document.body.appendChild(sp); setTimeout(() => sp.remove(), 700);
}
function moveNavInd() {
  const nav = $('#nav'); let ind = nav.querySelector('.navind');
  const on = nav.querySelector('.navbtn.on');
  if (!ind) { ind = document.createElement('div'); ind.className = 'navind'; nav.appendChild(ind); }
  if (!on) { ind.style.opacity = '0'; nav.classList.remove('slid'); return; }
  nav.classList.add('slid'); ind.style.opacity = '1'; ind.style.height = on.offsetHeight + 'px'; ind.style.top = '0px';
  ind.style.transform = `translateY(${on.offsetTop}px)`;
}
document.addEventListener('pointermove', e => {
  const c = e.target.closest && e.target.closest('.card, .smart button'); if (!c) return;
  const r = c.getBoundingClientRect(); c.style.setProperty('--mx', (e.clientX - r.left) + 'px'); c.style.setProperty('--my', (e.clientY - r.top) + 'px');
}, { passive: true });
new MutationObserver(() => { const v = V(); splitTitle(v); runCounts(v); slidePills(v); runCounts($('#sideMini')); }).observe(document.getElementById('view'), { childList: true, subtree: false });
new MutationObserver(() => runCounts($('#sideMini'))).observe(document.getElementById('sideMini'), { childList: true });

/* ---------------- PAINEL ---------------- */
VIEWS.painel = () => {
  const m = MODEL, ref = S.meta.ref || 'e26';
  const n = nota(m.theta), lo = nota(m.theta - 1.96 * m.se), hi = nota(m.theta + 1.96 * m.se);
  const pProf = 1 - Phi((thetaOfNota(M.cut) - m.theta) / m.se);
  const topNt = NT_TOP10(ref), pTop = 1 - Phi((thetaOfNota(topNt) - m.theta) / m.se);
  const goal = +S.meta.goal || 75, pGoal = 1 - Phi((thetaOfNota(goal) - m.theta) / m.se);
  const cover = Object.values(m.temas).reduce((a, t) => a + t.weight * Math.min(1, t.seen / 3), 0);
  const best = topTemas(1)[0];
  const answered = Object.keys(m.st).length;
  V().innerHTML = `<div class="aurora" aria-hidden="true"><i></i><i></i><i></i></div>
  <h1>Desempenho</h1>
  <p class="sub">Sua nota estimada pela TRI oficial do Enamed, recalculada a cada questão que você responde.</p>
  ${!m.nScored ? `<div class="card" style="margin-bottom:14px"><h2>Comece por aqui</h2><p class="muted small" style="margin:0 0 10px">O banco tem as 300 questões das três aplicações do Enamed (2025, 2026 e reaplicação de 2026). Comece pelo teste de nivelamento: 20 questões das 7 áreas, das mais fáceis às mais difíceis. Com ele o app já calcula sua nota e monta a primeira recomendação.</p><button class="btn primary" id="diag">Fazer teste de nivelamento (20 questões)</button> <button class="btn" id="goSim">Ou fazer um simulado completo</button></div>` : ''}
  <div class="grid g4">
    <div class="card tile"><div class="lab">Sua nota hoje</div><div class="val">${m.nScored ? `<span data-count="${n}" data-dec="1" data-key="nota" data-from="0">${fmt(n)}</span>` : '—'}<small>/100</small></div><div class="foot">${m.nScored ? `faixa provável ${fmt(lo)} a ${fmt(hi)}` : 'responda questões para calcular'}</div></div>
    <div class="card tile"><div class="lab">Percentil (${ED_SHORT[ref]})</div><div class="val">${m.nScored ? `<span data-count="${Math.round(percentileOfNota(n, ref))}" data-key="pctl" data-from="0">${fmt(percentileOfNota(n, ref), 0)}</span>` : '—'}<small>º</small></div><div class="foot">top 10% começa em ${fmt(topNt)} pontos</div></div>
    <div class="card tile"><div class="lab">Chance de passar de 60</div><div class="val">${m.nScored ? `<span data-count="${Math.round(pProf * 100)}" data-suf="%" data-key="pprof" data-from="0">${pct(pProf)}</span>` : '—'}</div><div class="foot">chance de top 10%: ${m.nScored ? pct(pTop) : '—'}</div></div>
    <div class="card tile"><div class="lab">Meta ${fmt(goal, 0)} pontos</div><div class="val">${m.nScored ? `<span data-count="${Math.round(pGoal * 100)}" data-suf="%" data-key="pgoal" data-from="0">${pct(pGoal)}</span>` : '—'}</div><div class="foot">conteúdo já avaliado: ${pct(cover)}</div></div>
  </div>
  <div class="grid g2 top-al" style="margin-top:14px;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr)">
    <div class="card"><div class="row"><h2 style="margin:0">Sua evolução</h2><span class="spacer"></span><span class="legend"><span><i style="background:var(--s1)"></i>Sua nota (faixa provável)</span></span></div>
      <div id="evo" style="margin-top:8px"></div>
      <p class="tiny faint" style="margin:6px 0 0">Cada ponto é sua nota depois de uma questão nova. ${S.meta.countRetries ? 'Quando você refaz uma questão, a resposta nova substitui a anterior.' : 'Só a primeira tentativa de cada questão conta para a nota, como numa prova. Refazer melhora domínio e retenção.'}</p></div>
    <div class="card"><div class="row" style="margin-bottom:4px"><h2 style="margin:0">Seu próximo passo</h2><span class="spacer"></span><span class="pulse">Recalculado agora</span></div>
      ${best ? `<div class="row" style="align-items:baseline"><div style="font-size:18px;font-weight:650">${esc(best.name)}</div><span class="spacer"></span><span class="chip acc">prioridade ${fmt(best.gain * 100, 0)}</span></div>
      <div class="small muted" style="margin:2px 0 10px">${best.avail} questões disponíveis · domínio ${pct(best.mastery)} · retenção ${pct(best.retention)} · top 10% ${pct(best.top10)}</div>
      <div>${reasonsFor(best).slice(0, 3).map(r => reasonHTML(r)).join('')}</div>
      <div class="row" style="margin-top:10px"><button class="btn primary shine" data-tema="${best.code}">Estudar este tema</button><button class="btn ghost" id="toPlan">Montar sessão por tempo</button></div>`
      : `<div class="empty">Responda algumas questões para receber a primeira recomendação. O teste de nivelamento é o caminho mais rápido.</div>`}
    </div>
  </div>
  <div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">Você, o top 10% e a média nacional, por área</h2><span class="spacer"></span>
    <span class="legend"><span><i style="background:var(--s1)"></i>Você</span><span><i style="background:var(--s2)"></i>Top 10%</span><span><i style="background:var(--s3)"></i>Média nacional</span></span></div>
    <p class="tiny faint" style="margin:4px 0 8px">Percentual de acerto nas questões de cada área. O seu é projetado pela TRI com base nas suas respostas; com poucas respostas na área, fica perto da sua nota geral.</p>
    <div id="areaBars"></div></div>
  <div class="grid g3" style="margin-top:14px;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.25fr)">
    <div class="card"><h2>Sua segurança</h2><p class="tiny faint" style="margin:-4px 0 8px">Quanto você acerta quando marca certeza, dúvida ou chute.</p><div id="calib"></div></div>
    <div class="card"><h2>Precisa de revisão</h2><p class="tiny faint" style="margin:-4px 0 8px">Temas que você dominava e começou a esquecer.</p><div id="leak"></div></div>
    <div class="card"><h2>Questões essenciais que você errou</h2><div id="keymiss"></div></div>
  </div>`;
  if ($('#diag')) $('#diag').onclick = () => startDiagnostic();
  if ($('#goSim')) $('#goSim').onclick = () => go('simulado');
  if ($('#toPlan')) $('#toPlan').onclick = () => go('estudar');
  V().querySelectorAll('[data-tema]').forEach(b => b.onclick = () => studyTema(b.dataset.tema));
  const pts = m.hist.map((h, i) => ({ x: i + 1, y: nota(h.th), lo: nota(h.th - 1.96 * h.se), hi: nota(h.th + 1.96 * h.se), h }));
  lineChart($('#evo'), pts, {
    refs: [{ y: 60, label: 'proficiente', c: 'var(--text-3)' }, { y: topNt, label: 'top 10%', c: 'var(--s2)' }],
    xlab0: '1ª questão', xlab1: `${pts.length}ª`, empty: 'O gráfico aparece depois das primeiras questões.',
    tip: p => `<b>${fmt(p.y)}</b> pontos<br>depois de ${p.x} questão(ões)<br><span class="faint">${esc(p.h.id)} · ${p.h.correct ? 'acertou' : 'errou'}</span>`
  });
  groupedBars($('#areaBars'), Object.values(m.areas).map(a => ({ label: a.name, values: [m.nScored ? a.you : null, a.top10, a.all], extra: `${a.n} de ${a.nItems} questões da área feitas` })),
    [{ n: 'Você', c: 'var(--s1)' }, { n: 'Top 10%', c: 'var(--s2)' }, { n: 'Média nacional', c: 'var(--s3)' }]);
  const leak = Object.values(m.temas).filter(t => t.mastery != null && t.seen && t.mastery - t.retention >= 0.1 && t.mastery >= 0.5).sort((a, b) => (b.mastery - b.retention) - (a.mastery - a.retention)).slice(0, 6);
  $('#leak').innerHTML = leak.length ? leak.map(t => `<div class="list-item" data-tema="${t.code}"><span class="t">${esc(t.name)}</span><span class="chip">domínio ${pct(t.mastery)}</span><span class="chip warn">retenção ${pct(t.retention)}</span></div>`).join('') : `<div class="empty">Nenhum tema pede revisão agora. O aviso aparece quando a retenção cai 10 pontos ou mais.</div>`;
  const km = ITEMS.filter(i => isKey(i) && m.st[i.id] && !m.st[i.id].lastCorrect).slice(0, 8);
  $('#keymiss').innerHTML = km.length ? km.map(i => itemRow(i)).join('') : `<div class="empty">${answered ? 'Nenhuma no momento.' : 'Aparecem aqui as questões que 90% ou mais do top 10% acerta e que você errou.'} O banco tem ${ITEMS.filter(isKey).length} questões essenciais.</div>`;
  V().querySelectorAll('.list-item[data-tema]').forEach(b => b.onclick = () => studyTema(b.dataset.tema));
  bindItemRows(km.map(i => i.id));
  const cal = Object.keys(CONF).map(k => { const ev = S.events.filter(e => (e.conf || 'certeza') === k && e.mode === 'pratica'); return { k, n: ev.length, ok: ev.filter(e => e.correct).length }; });
  const cc = cal[0];
  $('#calib').innerHTML = cal.some(c => c.n) ? cal.map(c => `<div class="kv"><span>${CONF[c.k]}</span><span>${c.n ? `${pct(c.ok / c.n)} <span class="faint" style="font-weight:400">de ${c.n}</span>` : '—'}</span></div>`).join('') +
    (cc.n >= 10 && cc.ok / cc.n < 0.8 ? `<div class="notice" style="margin-top:8px">Com certeza você acerta ${pct(cc.ok / cc.n)}. Abaixo de 80%, a certeza está alta demais: vale usar mais a opção dúvida.</div>` : '') +
    (cal[2].n >= 5 && cal[2].ok / cal[2].n > 0.4 ? `<div class="notice info" style="margin-top:8px">Seus chutes acertam ${pct(cal[2].ok / cal[2].n)}, acima dos 25% do acaso: você sabe mais do que acha.</div>` : '')
    : `<div class="empty">Ao responder, escolha entre certeza, dúvida e chute. Aqui aparece quanto você acerta em cada caso.</div>`;
};
function reasonHTML(r) {
  const col = { bad: ['var(--bad-soft)', 'var(--bad)'], warn: ['var(--warn-soft)', 'var(--warn)'], acc: ['var(--accent-soft)', 'var(--accent-ink)'], info: ['var(--surface-2)', 'var(--text-2)'] }[r.k];
  return `<div class="reason"><div class="ic" style="background:${col[0]};color:${col[1]}">${r.ic}</div><div><div style="font-weight:600;font-size:13.5px">${r.t}</div><div class="small muted">${r.d}</div></div></div>`;
}
function itemRow(i) {
  const s = MODEL.st[i.id];
  return `<div class="list-item" data-item="${i.id}"><span class="chip">${ED_SHORT[i.ed]} · Q${i.pos}</span><span class="t">${esc(i.tema)} — ${esc(firstText(i).slice(0, 90))}</span>${i.p_top10 != null ? `<span class="chip">top10 ${pct(i.p_top10)}</span>` : ''}${s ? `<span class="chip ${s.lastCorrect ? 'good' : 'bad'}">${s.lastCorrect ? '✓' : '✗'}</span>` : ''}</div>`;
}
function bindItemRows(queue) { V().querySelectorAll('[data-item]').forEach(el => el.onclick = () => openPractice(queue.length ? queue : [el.dataset.item], el.dataset.item)); }
const firstText = i => (i.stem.find(p => !p.startsWith('[[FIG')) || '');

/* ---------------- ESTUDAR (plano por tempo + temas) ---------------- */
VIEWS.estudar = () => {
  const m = MODEL;
  const list = Object.values(m.temas).filter(t => t.mastery != null).sort((a, b) => b.gain - a.gain);
  V().innerHTML = `<h1>Estudar agora</h1><p class="sub">Diga quanto tempo você tem e o app monta a sessão com o que mais rende agora. A conta é de 3 minutos por questão, o ritmo da prova.</p>
  <div class="card"><div class="row"><label>Tenho <input type="number" id="mins" value="${S.meta.mins || 45}" min="6" max="300" step="3" style="width:80px"> minutos</label>
    <button class="btn primary" id="go">Montar sessão</button><span class="spacer"></span><span class="small muted">${m.nScored ? `Sua nota hoje: ${fmt(nota(m.theta))}` : ''}</span></div>
    <div id="plan" style="margin-top:10px"></div></div>
  <div class="card" style="margin-top:14px"><h2>Temas por prioridade</h2>
    <p class="tiny faint" style="margin:-4px 0 10px">A prioridade soma quatro fatores: distância para o top 10% (35%), tempo sem revisão (25%), peso do tema na prova (25%) e potencial de evolução (15%, maior perto de 55% de domínio).</p>
    <div class="tablewrap"><table class="resp"><thead><tr><th>Tema</th><th class="num">Prioridade</th><th class="hide-sm">Você e o top 10%</th><th class="num">Domínio</th><th class="num hide-sm">Retenção</th><th class="num hide-sm">Confiabilidade</th><th class="num hide-sm">Questões</th><th></th></tr></thead>
    <tbody>${list.map(t => `<tr><td>${esc(t.name)}<div class="tiny faint">${t.areas.map(a => AREAS[a]).join(' · ')}</div></td><td class="num"><b>${fmt(t.gain * 100, 0)}</b></td>
      <td style="width:150px" class="hide-sm"><div class="bar"><i style="width:${(t.mastery || 0) * 100}%"></i><b style="left:${(t.top10 || 0) * 100}%"></b></div></td>
      <td class="num">${t.confidence < 0.35 ? '<span class="faint">poucos dados</span>' : pct(t.mastery)}</td><td class="num hide-sm">${t.confidence < 0.35 ? '—' : pct(t.retention)}</td><td class="num hide-sm">${pct(t.confidence)}</td><td class="num hide-sm">${t.avail}</td>
      <td><button class="btn" data-tema="${t.code}">Estudar</button></td></tr>`).join('')}</tbody></table>
    </div><div class="legend" style="margin-top:8px"><span><i style="background:var(--s1)"></i>Seu domínio</span><span><i style="background:var(--s2);width:3px"></i>Acerto do top 10% no tema</span></div>
  </div>`;
  const mk = () => {
    const mins = clamp(+$('#mins').value || 45, 6, 300); setMeta('mins', mins);
    const n = Math.max(2, Math.round(mins / 3));
    const tops = topTemas(4).map(t => t.code);
    const due = buildQueue(ITEMS.filter(i => MODEL.st[i.id] && MODEL.st[i.id].isDue), Math.round(n * 0.3), false);
    const pri = buildQueue(ITEMS.filter(i => tops.includes(i.tcode) && !due.includes(i.id)), Math.round(n * 0.5), false);
    const rest = buildQueue(ITEMS.filter(i => !due.includes(i.id) && !pri.includes(i.id)), n - due.length - pri.length);
    const q = interleave([pri, due, rest]).slice(0, n);
    $('#plan').innerHTML = `<div class="row small" style="margin-bottom:6px"><span class="chip">${q.length} questões</span><span class="chip warn">${due.length} revisões</span><span class="chip acc">${pri.length} dos temas prioritários</span><span class="chip">${rest.length} novas no seu nível</span><span class="spacer"></span><button class="btn primary" id="start">Começar</button></div>` +
      q.slice(0, 8).map(id => itemRow(BYID[id])).join('') + (q.length > 8 ? `<div class="tiny faint" style="padding-top:6px">+ ${q.length - 8} questões</div>` : '');
    $('#start').onclick = () => openPractice(q, q[0]);
    bindItemRows(q);
  };
  $('#go').onclick = mk;
  V().querySelectorAll('[data-tema]').forEach(b => b.onclick = () => studyTema(b.dataset.tema));
};
function interleave(arrs) { const out = []; let k = 0; while (arrs.some(a => a.length > k)) { for (const a of arrs) if (a[k] && !out.includes(a[k])) out.push(a[k]); k++; } return out; }
function studyTema(code) { const q = buildQueue(ITEMS.filter(i => i.tcode === code), 20, false); if (!q.length) { alert('Este tema está em dia: não há questão nova nem revisão pendente.'); return; } openPractice(q, q[0]); }
function startDiagnostic() {
  // 20 itens: estratificado por área, dificuldades espalhadas, preferindo itens discriminativos (bisserial alta)
  const pick = [];
  const per = { 1: 3, 2: 3, 3: 3, 4: 3, 5: 3, 6: 3, 7: 2 };
  for (const [a, k] of Object.entries(per)) {
    const pool = ITEMS.filter(i => i.area == a && i.b != null && !MODEL.st[i.id]).sort((x, y) => x.b - y.b);
    if (!pool.length) continue;
    for (let j = 0; j < k; j++) {
      const seg = pool.slice(Math.floor(j * pool.length / k), Math.floor((j + 1) * pool.length / k));
      const best = seg.sort((x, y) => (y.bis || 0) - (x.bis || 0))[0]; if (best) pick.push(best.id);
    }
  }
  pick.sort(() => Math.random() - 0.5);
  openPractice(pick, pick[0]);
}

/* ---------------- Ferramentas da questão: marca-texto, cortar alternativas, segurança, tamanho da letra ---------------- */
const HL_STD = { y: 'Amarelo', g: 'Verde', p: 'Rosa', b: 'Azul' }, HL_CVD = { y: 'Amarelo', g: 'Laranja (sublinhado)', p: 'Lilás (pontilhado)', b: 'Azul (duplo)' };
const hlNames = () => (S.meta && S.meta.cvd ? HL_CVD : HL_STD);
const CONF = { certeza: 'Tenho certeza', duvida: 'Fiquei em dúvida', chute: 'Chutei' };
const CONF_SH = { certeza: 'certeza', duvida: 'dúvida', chute: 'chute' };
const getMark = id => S.marks[id] || { itemId: id };
async function saveMark(id, patch) { const mk = Object.assign({ itemId: id }, S.marks[id], patch); S.marks[id] = mk; await DB.put('marks', mk); return mk; }
const hasHl = id => Object.values(S.marks[id]?.hl || {}).some(a => a && a.length);
const cleanAlt = t => (t || '').replace(/\s*\[\[FIG:[^\]]+\]\]/g, '');
const textOf = (it, w) => w[0] === 'p' ? it.stem[+w.slice(1)] : cleanAlt(it.alts[w.slice(1)]);
function hlRender(text, segs) {
  if (!segs || !segs.length) return esc(text);
  let out = '', pos = 0;
  for (const g of segs.slice().sort((a, b) => a.s - b.s)) {
    if (g.s > pos) out += esc(text.slice(pos, g.s));
    const s = Math.max(g.s, pos); if (g.e > s) out += `<mark class="hl hl-${g.c}">${esc(text.slice(s, g.e))}</mark>`;
    pos = Math.max(pos, g.e);
  }
  return out + esc(text.slice(pos));
}
function hlApply(segs, len, s, e, c) {
  const arr = new Array(len).fill(null);
  for (const g of segs || []) for (let i = g.s; i < Math.min(g.e, len); i++) arr[i] = g.c;
  for (let i = s; i < Math.min(e, len); i++) arr[i] = c || null;
  const out = []; let i = 0;
  while (i < len) { if (!arr[i]) { i++; continue; } const c0 = arr[i]; let j = i; while (j < len && arr[j] === c0) j++; out.push({ s: i, e: j, c: c0 }); i = j; }
  return out;
}
function stemHTML(it, hl = {}) {
  return it.stem.map((p, i) => { const f = p.match(/^\[\[FIG:(.+)\]\]$/); return f ? `<img src="img/${f[1]}" alt="Figura da questão" loading="lazy">` : `<p class="hlz" data-w="p${i}">${hlRender(p, hl['p' + i])}</p>`; }).join('');
}
function altsHTML(it, o) {
  return 'ABCD'.split('').map(L => {
    const t = cleanAlt(it.alts[L]);
    const cut = (o.cut || []).includes(L);
    let cls = cut ? 'cut' : '';
    if (o.ans) { if (L === it.gab) cls += ' right'; else if (L === o.sel) cls += ' wrong'; } else if (L === o.sel) cls += ' sel';
    const pctH = o.ans && it.dist ? `<span class="pct"><span>${pct(it.dist[L])} no Brasil</span><span>${pct(it.dist_top10[L])} do top 10%</span></span>` : '';
    const scis = !o.ans && !o.locked ? `<button class="scis" data-cut="${L}" title="${cut ? 'Desfazer corte' : 'Cortar alternativa'} (Shift + ${L})">${cut ? '↺' : '✂'}</button>` : '';
    return `<div class="alt ${cls}" data-l="${L}" role="button" tabindex="0"><span class="L">${L}</span><span class="at hlz" data-w="a${L}">${t ? hlRender(t, (o.hl || {})['a' + L]) : '<span class="faint">(ver no caderno original)</span>'}</span>${pctH}${scis}</div>`;
  }).join('');
}
function toolsBarHTML(orig) {
  return `<div class="qtools"><div class="hlpick" role="group" aria-label="Cores do marca-texto" title="${orig ? 'No modo Caderno original, o marca-texto funciona nas alternativas' : 'Selecione um trecho e clique na cor'}">${Object.entries(hlNames()).map(([c, n]) => `<button class="sw hl-${c}" data-hlc="${c}" title="${n}" aria-label="Marcar em ${n.toLowerCase()}"></button>`).join('')}<button class="sw er" data-hlc="" title="Apagar destaque" aria-label="Apagar destaque">⌫</button></div><span class="spacer"></span>
    <button class="btn ghost sm" id="fsMinus" title="Diminuir a letra">A−</button><button class="btn ghost sm" id="fsPlus" title="Aumentar a letra">A+</button>
    <button class="btn ghost sm" id="hlClear" title="Apagar todos os destaques desta questão">Limpar destaques</button></div>`;
}
function bindQuestionTools(id, rerender, cutApi, locked) {
  const root = V();
  root.style.setProperty('--qfs', (S.meta.fs || 17) + 'px');
  const fsSet = async d => { await setMeta('fs', clamp((S.meta.fs || 17) + d, 13, 24)); root.style.setProperty('--qfs', S.meta.fs + 'px'); };
  if ($('#fsMinus')) $('#fsMinus').onclick = () => fsSet(-1);
  if ($('#fsPlus')) $('#fsPlus').onclick = () => fsSet(1);
  if ($('#hlClear')) $('#hlClear').onclick = async () => { await saveMark(id, { hl: {} }); rerender(); };
  root.querySelectorAll('[data-cut]').forEach(b => b.onclick = async ev => { ev.stopPropagation(); await cutApi.toggle(b.dataset.cut); rerender(); });
  if (!locked) root.querySelectorAll('.alt').forEach(a => a.addEventListener('contextmenu', async ev => { ev.preventDefault(); await cutApi.toggle(a.dataset.l); rerender(); }));
  HLCTX = { id, rerender };
}
// barra flutuante do marca-texto
let HLCTX = null;
const hlbar = document.createElement('div'); hlbar.className = 'hlbar';
const buildHlbar = () => { hlbar.innerHTML = Object.entries(hlNames()).map(([c, n]) => `<button data-c="${c}" title="${n}" class="sw hl-${c}"></button>`).join('') + `<button data-c="" title="Apagar destaque" class="sw er">⌫</button>`; };
buildHlbar();
document.body.appendChild(hlbar);
function offsetIn(container, node, off) { const rr = document.createRange(); rr.setStart(container, 0); rr.setEnd(node, off); return rr.toString().length; }
function selContainers(r) { return [...V().querySelectorAll('.hlz')].filter(c => r.intersectsNode(c)); }
document.addEventListener('mouseup', ev => {
  if (hlbar.contains(ev.target)) return;
  setTimeout(() => {
    const sel = getSelection();
    if (!HLCTX || !['pratica', 'sim'].includes(CUR) || !sel.rangeCount || sel.isCollapsed) { hlbar.style.display = 'none'; return; }
    const r = sel.getRangeAt(0); if (!selContainers(r).length) { hlbar.style.display = 'none'; return; }
    const rect = r.getBoundingClientRect();
    hlbar.style.display = 'flex';
    hlbar.style.left = clamp(rect.left + rect.width / 2 - 85, 8, innerWidth - 190) + 'px';
    hlbar.style.top = (rect.top > 60 ? rect.top - 46 : rect.bottom + 8) + 'px';
  }, 0);
});
hlbar.addEventListener('mousedown', e => e.preventDefault());
document.addEventListener('mousedown', e => { if (e.target.closest && e.target.closest('[data-hlc]')) e.preventDefault(); });
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-hlc]'); if (!b) return;
  const sel = getSelection();
  if (!HLCTX || !sel.rangeCount || sel.isCollapsed || !selContainers(sel.getRangeAt(0)).length) { toast('Selecione um trecho do texto e depois clique na cor'); return; }
  hlbar.querySelector(`[data-c="${b.dataset.hlc}"]`).click();
});
let selT = null;
document.addEventListener('selectionchange', () => { if (!matchMedia('(pointer:coarse)').matches) return; clearTimeout(selT); selT = setTimeout(() => document.dispatchEvent(new MouseEvent('mouseup')), 350); });
hlbar.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b || !HLCTX) return;
  const sel = getSelection(); if (!sel.rangeCount) return; const r = sel.getRangeAt(0);
  const id = HLCTX.id, it = BYID[id]; const hl = Object.assign({}, getMark(id).hl || {});
  for (const c of selContainers(r)) {
    const w = c.dataset.w; const txt = textOf(it, w); if (!txt) continue;
    const s = c.contains(r.startContainer) ? offsetIn(c, r.startContainer, r.startOffset) : 0;
    const e2 = c.contains(r.endContainer) ? offsetIn(c, r.endContainer, r.endOffset) : txt.length;
    if (e2 > s) hl[w] = hlApply(hl[w], txt.length, s, e2, b.dataset.c);
  }
  await saveMark(id, { hl });
  sel.removeAllRanges(); hlbar.style.display = 'none'; HLCTX.rerender(); toast(b.dataset.c ? 'Destaque salvo' : 'Destaque apagado');
});
const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
setInterval(() => { const el = $('#qtime'); if (el && CUR === 'pratica' && PQ && !PQ.done) el.textContent = mmss(Date.now() - PQ.startedAt); }, 1000);

/* ---------------- PRÁTICA (responder) ---------------- */
let PQ = null;
function openPractice(queue, id) {
  PQ = { back: CUR === 'pratica' ? (PQ && PQ.back) || 'hoje' : CUR, queue, i: Math.max(0, queue.indexOf(id)), sel: null, changes: 0, startedAt: Date.now(), done: false, view: null, conf: 'certeza', cut: [] };
  transitionView(() => { CUR = 'pratica'; document.querySelectorAll('.navbtn').forEach(b => b.classList.remove('on')); moveNavInd(); window.scrollTo(0, 0); renderQ(); });
}
function renderQ() {
  const id = PQ.queue[PQ.i]; const it = BYID[id]; const m = MODEL;
  const s = m.st[id];
  if (PQ.view == null) PQ.view = it.visual && innerWidth > 640 ? 'orig' : 'texto';
  const pBefore = it.b != null ? pr(m.theta, it.b) : null;
  const mark = getMark(id);
  const ans = PQ.done;
  V().innerHTML = `
  <div class="row qbar" style="margin-bottom:10px"><button class="btn ghost" id="back">← Voltar</button><span class="faint small">Questão ${PQ.i + 1} de ${PQ.queue.length}</span>
    <span class="chip" title="Tempo nesta questão">⏱ <span id="qtime">${ans ? mmss(PQ.result.timeMs) : '0:00'}</span></span><span class="spacer"></span>
    <div class="pill-toggle"><button data-v="texto" class="${PQ.view === 'texto' ? 'on' : ''}">Texto</button><button data-v="orig" class="${PQ.view === 'orig' ? 'on' : ''}">Caderno original</button></div>
    <button class="btn ghost" id="flag" title="Guardar na lista Marcadas por você">${mark.flag ? '⚑ Marcada para revisar' : '⚐ Marcar para revisar'}</button></div>
  <div class="qwrap"><div class="card" style="padding:18px 26px 22px">
    <div class="qhead"><span class="chip acc">${ED_NAME[it.ed]}</span><span class="chip">${it.rv ? `Questão ${it.pos}` : `Caderno 1 · Q${it.pos} <span class="faint">(caderno 2 · Q${it.pos2})</span>`}</span><span class="chip">${esc(AREAS[it.area])}${it.tema_auto ? ' <span class="faint" title="Área estimada automaticamente pelo texto da questão">(área estimada)</span>' : ''}</span>${it.rv ? '' : `<span class="chip">${esc(it.tema)}</span>`}
      ${it.status === 'anulada' ? '<span class="chip bad">Anulada pelo INEP</span>' : it.status === 'desajuste' ? '<span class="chip warn">Não conta para a nota</span>' : ''}${s ? `<span class="chip">${s.n}× respondida</span>` : ''}</div>
    ${toolsBarHTML(PQ.view === 'orig')}
    ${PQ.view === 'orig' ? `<div class="orig">${it.crops.map(c => `<img src="img/${c}" alt="Recorte do caderno original">`).join('')}</div>` : `<div class="stem">${stemHTML(it, mark.hl)}</div>`}
    ${it.status === 'anulada' ? `<div class="notice" style="margin:8px 0">O INEP anulou esta questão e não há gabarito oficial. Ela fica no banco só para leitura.</div>` : ''}
    <div class="alts${PQ.fx ? ' fxwrap' : ''}">${altsHTML(it, { sel: PQ.sel, cut: PQ.cut, ans, hl: mark.hl, locked: !it.gab })}</div>
    ${(ans || !it.gab) && it.com ? comentHTML(it, PQ.sel) : ''}
    ${!ans && it.gab ? `<div class="confrow"><span class="small muted">Como você está nesta?</span><div class="pill-toggle conf" id="conf">${Object.entries(CONF).map(([k, l], j) => `<button data-c="${k}" class="${PQ.conf === k ? 'on c-' + k : ''}" title="Atalho ${j + 1}">${l}</button>`).join('')}</div></div>` : ''}
    <div class="row" style="margin-top:14px">${!ans ? `<button class="btn primary" id="confirm" ${PQ.sel && it.gab ? '' : 'disabled'}>Confirmar resposta</button><button class="btn ghost" id="skip">Pular</button>` :
      `<button class="btn primary" id="next">${PQ.i + 1 < PQ.queue.length ? 'Próxima questão →' : 'Fim da sessão'}</button>`}</div>
    <div class="tiny faint" style="margin-top:10px">Atalhos: <kbd>A</kbd>–<kbd>D</kbd> escolhe · <kbd>Shift</kbd>+<kbd>A</kbd>–<kbd>D</kbd> ou botão direito corta a alternativa · <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> certeza, dúvida, chute · <kbd>Enter</kbd> confirma e avança</div>
  </div>
  <div class="card panel" id="side"></div></div>
  <div class="card qbar" style="margin-top:14px"><h3 style="margin:0 0 6px">Anotações</h3><textarea id="note" placeholder="Anote o que vale lembrar desta questão">${esc(mark.note || '')}</textarea></div>`;
  $('#back').onclick = () => go(VIEWS[PQ.back] ? PQ.back : 'hoje');
  V().querySelectorAll('.pill-toggle:not(.conf) button').forEach(b => b.onclick = () => { PQ.view = b.dataset.v; renderQ(); });
  V().querySelectorAll('#conf button').forEach(b => b.onclick = () => { PQ.conf = b.dataset.c; renderQ(); });
  $('#flag').onclick = async () => { await saveMark(id, { flag: !mark.flag }); toast(mark.flag ? 'Removida da lista de revisão' : 'Marcada para revisar'); renderQ(); };
  $('#note').onchange = async e => { await saveMark(id, { note: e.target.value }); toast('Anotação salva'); };
  V().querySelectorAll('.alt').forEach(b => b.onclick = ev => {
    if (PQ.done || !it.gab || ev.target.closest('.scis')) return;
    if (!getSelection().isCollapsed) return; // usuário está selecionando texto para o marca-texto
    pickPractice(b.dataset.l);
  });
  bindQuestionTools(id, renderQ, { toggle: L => { if (PQ.done) return; PQ.cut = PQ.cut.includes(L) ? PQ.cut.filter(x => x !== L) : [...PQ.cut, L]; if (PQ.sel === L && PQ.cut.includes(L)) PQ.sel = null; } }, PQ.done || !it.gab);
  if ($('#confirm')) $('#confirm').onclick = confirmAnswer;
  if ($('#skip')) $('#skip').onclick = nextQ;
  if ($('#next')) $('#next').onclick = nextQ;
  renderSide(it, pBefore);
  if (PQ.fx) {
    PQ.fx = false;
    const right = V().querySelector('.alt.right'), wrong = V().querySelector('.alt.wrong');
    if (right) right.classList.add('fx'); if (wrong) wrong.classList.add('fx');
    if (PQ.result.correct) spark(right, 12);
  }
}
function comentHTML(it, sel) {
  const tag = !it.gab ? 'Questão anulada' : sel && sel !== it.gab ? `Gabarito ${it.gab} · você marcou ${sel}` : `Gabarito ${it.gab}`;
  return `<section class="coment" aria-label="Correção comentada"><div class="coment-h"><span class="coment-lab">Correção comentada</span><span class="coment-tag">${tag}</span></div><p>${esc(it.com)}</p></section>`;
}
function pickPractice(L) {
  if (PQ.cut.includes(L)) PQ.cut = PQ.cut.filter(x => x !== L);
  if (PQ.sel && PQ.sel !== L) PQ.changes++;
  PQ.sel = L; renderQ();
}
function renderSide(it, pBefore) {
  const el = $('#side'); const m = MODEL; const s = m.st[it.id];
  if (!PQ.done) {
    el.innerHTML = `<h3>Antes de responder</h3>
      ${it.b != null ? `<div class="kv"><span>Nível da questão</span><span class="nivnum">${nivelTxt(it.b)}</span></div>${nivelBar(it.b)}<div class="row" style="margin:6px 0 4px">${nivelTag(it.b)}</div><div class="kv"><span>Sua chance de acertar</span><span>${pct(pBefore)}</span></div>` : `<div class="small muted">Esta questão não conta para a nota TRI.</div>`}
      <div class="kv"><span>Sua nota agora</span><span>${m.nScored ? fmt(nota(m.theta)) : '—'}</span></div>
      ${s ? `<h3>Seu histórico</h3><div class="small muted">Respondida ${s.n}× · última vez ${s.lastCorrect ? 'certa' : 'errada'}${s.lastConf && s.lastConf !== 'certeza' ? ` (com ${CONF_SH[s.lastConf]})` : ''} · chance de lembrar hoje ${pct(s.R)}</div>` : ''}
      ${it.rv ? `<h3>Revalida</h3><div class="small muted">O INEP não divulga o desempenho por questão do Revalida. O gabarito definitivo aparece depois que você confirmar.</div>` : `<h3>Desempenho nacional</h3><div class="small muted">Os números aparecem depois que você confirmar.</div>`}`;
    return;
  }
  const r = PQ.result;
  const trap = it.distrator && PQ.sel === it.distrator && PQ.sel !== it.gab;
  el.innerHTML = `<h3>Resultado</h3>
    <div style="font-size:20px;font-weight:650;color:${r.correct ? 'var(--good)' : 'var(--bad)'}"><span class="result-big">${r.correct ? 'Acertou' : 'Errou'}</span> <span class="faint" style="font-size:14px;font-weight:500">gabarito ${it.gab}</span></div>
    <div class="small muted" style="margin:2px 0 6px">Você marcou: ${CONF[r.conf]} · ${mmss(r.timeMs)}${PQ.cut.length ? ` · cortou ${PQ.cut.sort().join(', ')}` : ''}</div>
    ${r.counted ? `<div class="kv"><span>θ (proficiência)</span><span>${fmt(r.th0, 2)} → ${fmt(r.th1, 2)} <span class="${r.th1 >= r.th0 ? 'delta-up' : 'delta-down'}">(${sgn(r.th1 - r.th0)})</span></span></div>
      <div class="kv"><span>Sua nota</span><span>${fmt(nota(r.th0))} → ${fmt(nota(r.th1))}</span></div>` : `<div class="small muted">${it.b == null ? 'Esta questão não conta para a nota TRI.' : 'Questão refeita: atualiza domínio e retenção, mas não a nota.'}</div>`}
    ${it.b != null ? `<div class="kv"><span>Nível da questão</span><span>${nivelTxt(it.b)}</span></div>` : ''}
    ${pBefore != null ? `<div class="kv"><span>Sua chance antes</span><span>${pct(pBefore)}</span></div>` : ''}
    ${r.correct && r.conf !== 'certeza' ? `<div class="notice" style="margin-top:10px">Acerto sem certeza. A questão volta para revisão em breve e aparece em Acertos sem certeza.</div>` : ''}
    ${!r.correct && r.conf === 'certeza' ? `<div class="notice" style="margin-top:10px;background:var(--bad-soft);color:var(--bad)">Você tinha certeza e errou. Costuma ser conceito aprendido errado: vale reler o tema. Está na lista Erros com certeza.</div>` : ''}
    ${r.cutRight ? `<div class="notice" style="margin-top:10px">Você cortou a alternativa certa (${it.gab}).</div>` : ''}
    <h3>Desempenho nacional</h3>
    ${it.p_all != null ? `<div class="kv"><span>Acerto nacional</span><span>${pct(it.p_all)}</span></div><div class="kv"><span>Top 10%</span><span>${pct(it.p_top10)}</span></div><div class="kv"><span>Top 1%</span><span>${pct(it.p_top1)}</span></div><div class="kv"><span>Metade com notas mais baixas</span><span>${pct(it.p_bottom50)}</span></div>
    <div class="kv"><span>Errada mais marcada no Brasil</span><span>${it.distrator} (${pct(it.dist[it.distrator])})</span></div>` : `<div class="small muted">${it.rv ? 'O INEP não divulga o desempenho por questão do Revalida. Ela serve para treino e revisão, sem entrar na nota TRI.' : 'Sem dados: questão anulada.'}</div>`}
    ${trap ? `<div class="notice" style="margin-top:10px">Pegadinha: você marcou a alternativa errada mais marcada no Brasil. Releia o que separa ${it.distrator} de ${it.gab}.</div>` : ''}
    ${!r.correct && isKey(it) ? `<div class="notice" style="margin-top:10px;background:var(--bad-soft);color:var(--bad)">Questão essencial: ${pct(it.p_top10)} do top 10% acertou. Ela foi para a lista Questões essenciais.</div>` : ''}
    ${r.correct && it.p_all != null && it.p_all < 0.4 ? `<div class="notice info" style="margin-top:10px">Só ${pct(it.p_all)} dos candidatos acertaram esta. É o tipo de questão que separa as notas altas.</div>` : ''}
    <h3>Dados técnicos da questão</h3>
    <div class="kv"><span>Nível da questão</span><span>${it.b != null ? nivelTxt(it.b) : '—'}</span></div>
    <div class="tiny faint" style="margin:-2px 0 4px">${it.b != null ? 'Nota em que a chance de acertar é de 50%.' : ''}</div>
    <div class="kv"><span>Correlação bisserial</span><span>${it.bis != null ? fmt(it.bis, 3) : '—'}</span></div>
    <div class="kv"><span>Infit / outfit</span><span>${it.infit != null ? fmt(it.infit, 2) + ' / ' + fmt(it.outfit, 2) : '—'}</span></div>
    <div class="kv"><span>Origem da área</span><span class="tiny">${esc(it.area_src)}</span></div>`;
}
async function confirmAnswer() {
  const id = PQ.queue[PQ.i]; const it = BYID[id];
  if (!PQ.sel || !it.gab || PQ.done) return;
  const th0 = MODEL.theta, firstTime = !MODEL.st[id];
  const ev = { itemId: id, choice: PQ.sel, correct: PQ.sel === it.gab, ts: Date.now(), timeMs: Date.now() - PQ.startedAt, changes: PQ.changes, mode: 'pratica', conf: PQ.conf, cut: PQ.cut.slice() };
  ev.id = await DB.put('events', ev); S.events.push(ev);
  rebuild();
  PQ.done = true; PQ.fx = true; PQ.result = { correct: ev.correct, conf: ev.conf, timeMs: ev.timeMs, cutRight: PQ.cut.includes(it.gab), th0, th1: MODEL.theta, counted: it.b != null && (firstTime || S.meta.countRetries) };
  renderQ();
}
function nextQ() {
  if (PQ.i + 1 >= PQ.queue.length) { go(VIEWS[PQ.back] ? PQ.back : 'hoje'); return; }
  transitionView(() => { PQ.i++; PQ.sel = null; PQ.changes = 0; PQ.done = false; PQ.startedAt = Date.now(); PQ.view = null; PQ.conf = 'certeza'; PQ.cut = []; renderQ(); window.scrollTo(0, 0); });
}
document.addEventListener('keydown', e => {
  if (CUR !== 'pratica' || !PQ || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
  const it = BYID[PQ.queue[PQ.i]];
  const k = e.key.toUpperCase();
  if (!PQ.done && it.gab && k.length === 1 && 'ABCD'.includes(k)) {
    if (e.shiftKey) { PQ.cut = PQ.cut.includes(k) ? PQ.cut.filter(x => x !== k) : [...PQ.cut, k]; if (PQ.sel === k && PQ.cut.includes(k)) PQ.sel = null; renderQ(); }
    else pickPractice(k);
  } else if (!PQ.done && ['1', '2', '3'].includes(e.key)) { PQ.conf = Object.keys(CONF)[+e.key - 1]; renderQ(); }
  else if (e.key === 'Enter') { if (!PQ.done && PQ.sel) confirmAnswer(); else if (PQ.done) nextQ(); }
});

/* ---------------- BANCO ---------------- */
let BF = { ed: '', area: '', tema: '', st: '', q: '', sort: 'cad', dir: 1 };
VIEWS.banco = () => {
  V().innerHTML = `<h1>Banco de questões</h1><p class="sub">As 300 questões do Enamed (2025, 2026 e reaplicação de 2026), com gabarito definitivo, parâmetros TRI e estatísticas dos ${(D.FORMS.e25.n + D.FORMS.e26.n + D.FORMS.r26.n).toLocaleString('pt-BR')} participantes${RV.ITEMS.length ? `, e mais ${RV.ITEMS.length} questões do Revalida (${RV.EDS[0].name.replace('Revalida ', '')} a ${RV.EDS[RV.EDS.length - 1].name.replace('Revalida ', '')}) com gabarito definitivo. As do Revalida não têm TRI oficial e não mudam sua nota; área e tema delas foram estimados automaticamente` : ''}.</p>
  <div class="filters">
    <select id="fEd"><option value="">Todas as provas</option><option value="EN">Só Enamed</option><option value="RV">Só Revalida</option>${Object.entries(ED_NAME).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
    <select id="fArea"><option value="">Todas as áreas</option>${Object.entries(AREAS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
    <select id="fTema"><option value="">Todos os temas</option>${Object.entries(TEMAS).sort((a, b) => a[1].localeCompare(b[1])).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
    <select id="fSt"><option value="">Qualquer situação</option><option value="new">Não respondidas</option><option value="wrong">Erradas na última tentativa</option><option value="right">Certas na última tentativa</option><option value="key">Questões essenciais</option><option value="flag">Marcadas para revisar</option><option value="duv">Acertos sem certeza</option><option value="certerr">Erros com certeza</option><option value="hl">Com marca-texto ou anotação</option><option value="anul">Anuladas</option></select>
    <input type="text" id="fQ" placeholder="Buscar no enunciado…" style="flex:1;min-width:180px">
    <select id="fSort"><option value="cad">Ordem: edição e caderno</option><option value="b">Nível da questão</option><option value="fit">Sua chance de acerto</option><option value="top">Acerto do top 10%</option><option value="gap">O que mais separa o top 10%</option><option value="pri">Prioridade para você</option></select>
  </div>
  <div class="row" style="margin-bottom:8px"><span id="cnt" class="small muted"></span><span class="spacer"></span><button class="btn primary" id="pr">Praticar estas questões</button></div>
  <div class="card" style="padding:0;max-height:70vh;overflow:auto"><table><thead><tr><th>Questão</th><th>Tema</th><th class="num hide-sm" title="Nota em que a chance de acertar é de 50%">Nível</th><th class="num hide-sm">Sua chance</th><th class="num" title="Acerto entre todos os candidatos">Nacional</th><th class="num">Top 10%</th><th>Você</th></tr></thead><tbody id="tb"></tbody></table></div>`;
  const set = (id, k) => { const el = $(id); el.value = BF[k]; el.oninput = () => { BF[k] = el.value; draw(); }; };
  set('#fEd', 'ed'); set('#fArea', 'area'); set('#fTema', 'tema'); set('#fSt', 'st'); set('#fQ', 'q'); set('#fSort', 'sort');
  let rows = [];
  function draw() {
    const q = BF.q.trim().toLowerCase();
    rows = ITEMS.filter(i => (!BF.ed || i.ed === BF.ed || (BF.ed === 'EN' && !i.rv) || (BF.ed === 'RV' && i.rv)) && (!BF.area || i.area == BF.area) && (!BF.tema || i.tcode === BF.tema) &&
      (!q || (i.stem.join(' ') + ' ' + Object.values(i.alts).join(' ')).toLowerCase().includes(q)) && stFilter(i));
    const key = { cad: i => ED_ORDER.indexOf(i.ed) * 1000 + i.pos, b: i => i.b ?? 99, fit: i => -(i.b != null ? pr(MODEL.theta, i.b) : -1), top: i => -(i.p_top10 ?? -1), gap: i => -((i.p_top10 ?? 0) - (i.p_all ?? 0)), pri: i => -itemPriority(i) }[BF.sort];
    rows.sort((a, b) => key(a) - key(b));
    $('#cnt').textContent = `${rows.length} questões`;
    $('#tb').innerHTML = rows.map(i => { const s = MODEL.st[i.id]; return `<tr class="click" data-id="${i.id}"><td><b>${ED_SHORT[i.ed]}</b> · Q${i.pos}${i.status !== 'ok' ? ` <span class="chip ${i.status === 'anulada' ? 'bad' : 'warn'}">${i.status}</span>` : ''}${isKey(i) ? ' <span class="chip acc">★</span>' : ''}</td>
      <td>${esc(i.tema)}<div class="tiny faint" style="max-width:420px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(firstText(i))}</div></td>
      <td class="num hide-sm">${i.b != null ? nivelTxt(i.b) : '—'}</td><td class="num hide-sm">${i.b != null ? pct(pr(MODEL.theta, i.b)) : '—'}</td><td class="num">${pct(i.p_all)}</td><td class="num">${pct(i.p_top10)}</td>
      <td style="white-space:nowrap">${s ? `<span class="chip ${s.lastCorrect ? 'good' : 'bad'}">${s.lastCorrect ? '✓' : '✗'} ${s.n}×</span>` : ''}${s && s.lastConf && s.lastConf !== 'certeza' ? ` <span class="chip warn" title="Última resposta com ${CONF_SH[s.lastConf]}">?</span>` : ''}${S.marks[i.id]?.flag ? ' ⚑' : ''}${hasHl(i.id) ? ' <span class="hl hl-y" title="Tem marca-texto">&nbsp;✎&nbsp;</span>' : ''}</td></tr>`; }).join('');
    $('#tb').querySelectorAll('tr').forEach(tr => tr.onclick = () => openPractice(rows.map(r => r.id), tr.dataset.id));
  }
  function stFilter(i) { const s = MODEL.st[i.id]; switch (BF.st) { case 'new': return !s && i.gab; case 'wrong': return s && !s.lastCorrect; case 'right': return s && s.lastCorrect; case 'key': return isKey(i); case 'flag': return !!S.marks[i.id]?.flag; case 'duv': return s && s.lastCorrect && s.lastConf && s.lastConf !== 'certeza'; case 'certerr': return s && !s.lastCorrect && (s.lastConf || 'certeza') === 'certeza'; case 'hl': return hasHl(i.id) || !!(S.marks[i.id]?.note || '').trim(); case 'anul': return i.status === 'anulada'; default: return true; } }
  $('#pr').onclick = () => { const ids = rows.filter(i => i.gab).map(i => i.id); if (ids.length) openPractice(ids, ids[0]); };
  draw();
};

/* ---------------- LISTAS ---------------- */
VIEWS.listas = () => {
  V().innerHTML = `<h1>Listas de estudo</h1><p class="sub">As listas se montam sozinhas a partir das suas respostas e mudam a cada questão. Uma lista zerada quer dizer que não há nada pendente ali.</p><div class="smart">${LISTS.map(L => { const n = L.q().length; return `<button data-k="${L.k}"><div class="n">${n}</div><b>${L.t}</b><div class="small muted" style="margin-top:2px">${L.d}</div></button>`; }).join('')}</div>`;
  V().querySelectorAll('.smart button').forEach(b => b.onclick = () => { const L = LISTS.find(x => x.k === b.dataset.k); const ids = L.q().filter(i => i.gab).map(i => i.id); if (!ids.length) return; openPractice(ids, ids[0]); });
};

/* ---------------- SIMULADO OFICIAL ---------------- */
let SIM = null, simTimer = null;
VIEWS.simulado = () => {
  clearInterval(simTimer);
  const done = S.sims.filter(s => s.finishedAt).sort((a, b) => b.finishedAt - a.finishedAt);
  const open = S.sims.find(s => !s.finishedAt);
  V().innerHTML = `<h1>Simulados</h1><p class="sub">A prova inteira, na ordem do caderno 1, com correção só no final. Sua nota é a mesma que o INEP deu a quem teve o mesmo número de acertos.</p>
  ${open ? `<div class="card" style="margin-bottom:14px"><div class="row"><b>Você tem um simulado em andamento: ${ED_NAME[open.form]}</b><span class="spacer"></span><span class="small muted">${Object.keys(open.answers).length} de 100 respondidas</span><button class="btn primary" id="resume">Continuar</button></div></div>` : ''}
  <div class="grid g3">${Object.entries(D.FORMS).map(([k, F]) => {
    const seen = ITEMS.filter(i => i.ed === k && MODEL.st[i.id]).length;
    return `<div class="card"><h2>${F.name}</h2><div class="small muted">${F.nscored} questões valem nota · ${F.n.toLocaleString('pt-BR')} participantes · top 10% a partir de ${fmt(F.nt_pct[180])}</div>
    ${seen ? `<div class="notice" style="margin:10px 0">Você já respondeu ${seen} destas questões, então a nota pode sair acima do seu nível real.</div>` : '<div style="height:10px"></div>'}
    <label class="small row" style="margin-bottom:10px"><input type="checkbox" data-timer="${k}" checked> Cronômetro de 5 horas</label>
    <button class="btn primary" data-form="${k}" ${open ? 'disabled' : ''}>Iniciar</button></div>`; }).join('')}</div>
  <div class="card" style="margin-top:14px"><h2>Histórico de simulados</h2>${done.length ? `<div class="tablewrap"><table><thead><tr><th>Data</th><th>Prova</th><th class="num">Acertos</th><th class="num">θ</th><th class="num">Nota</th><th class="num">Percentil</th><th></th></tr></thead><tbody>${done.map(s => `<tr class="click" data-sim="${s.id}"><td>${new Date(s.finishedAt).toLocaleString('pt-BR')}</td><td>${ED_NAME[s.form]}</td><td class="num">${s.result.score}/${s.result.nscored}</td><td class="num">${fmt(s.result.theta, 3)}</td><td class="num"><b>${fmt(s.result.nota)}</b></td><td class="num">${fmt(s.result.pctl, 0)}º</td><td>${s.result.nota >= 60 ? '<span class="chip good">Proficiente</span>' : '<span class="chip bad">Não proficiente</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Você ainda não concluiu nenhum simulado.</div>'}</div>`;
  V().querySelectorAll('[data-form]').forEach(b => b.onclick = async () => {
    const k = b.dataset.form; const timed = V().querySelector(`[data-timer="${k}"]`).checked;
    const sim = { form: k, startedAt: Date.now(), timed, answers: {}, finishedAt: null };
    sim.id = await DB.put('sims', sim); S.sims.push(sim); SIM = { sim, i: 0 }; renderSim();
  });
  if ($('#resume')) $('#resume').onclick = () => { SIM = { sim: open, i: 0 }; renderSim(); };
  V().querySelectorAll('[data-sim]').forEach(tr => tr.onclick = () => renderSimResult(S.sims.find(s => s.id == tr.dataset.sim)));
};
function simItems(form) { return ITEMS.filter(i => i.ed === form).sort((a, b) => a.pos - b.pos); }
function renderSim() {
  const { sim } = SIM; const its = simItems(sim.form); const it = its[SIM.i];
  sim.cuts = sim.cuts || {}; sim.doubt = sim.doubt || {};
  CUR = 'sim';
  if (SIM.view == null || SIM.viewFor !== it.id) { SIM.view = it.visual && innerWidth > 640 ? 'orig' : 'texto'; SIM.viewFor = it.id; }
  const mark = getMark(it.id);
  const nDoubt = Object.values(sim.doubt).filter(Boolean).length;
  V().innerHTML = `<div class="row qbar" style="margin-bottom:10px"><b>${ED_NAME[sim.form]}</b><span class="faint small">Questão ${SIM.i + 1} de 100</span><span class="spacer"></span>${sim.timed ? `<span class="timer" id="timer"></span>` : ''}<button class="btn" id="pause">Sair e continuar depois</button><button class="btn primary" id="finish">Entregar prova</button></div>
  <div class="qwrap"><div class="card" style="padding:18px 26px 22px">
    <div class="qhead"><span class="chip">Q${it.pos}</span>${it.status === 'anulada' ? '<span class="chip bad">Anulada</span>' : ''}<span class="spacer"></span>
      <div class="pill-toggle"><button data-v="texto" class="${SIM.view === 'texto' ? 'on' : ''}">Texto</button><button data-v="orig" class="${SIM.view === 'orig' ? 'on' : ''}">Caderno original</button></div>
      <button class="btn ${sim.doubt[it.id] ? 'doubt-on' : 'ghost'}" id="doubt" title="Atalho: M">${sim.doubt[it.id] ? '? Com dúvida' : '? Fiquei em dúvida'}</button></div>
    ${toolsBarHTML(SIM.view === 'orig')}
    ${SIM.view === 'orig' ? `<div class="orig">${it.crops.map(c => `<img src="img/${c}" alt="Recorte do caderno">`).join('')}</div>` : `<div class="stem">${stemHTML(it, mark.hl)}</div>`}
    <div class="alts">${altsHTML(it, { sel: sim.answers[it.id], cut: sim.cuts[it.id] || [], ans: false, hl: mark.hl })}</div>
    <div class="row" style="margin-top:14px"><button class="btn" id="prev" ${SIM.i ? '' : 'disabled'}>← Anterior</button><span class="spacer"></span><button class="btn primary" id="nxt">${SIM.i < 99 ? 'Próxima →' : 'Revisar e entregar'}</button></div>
    <div class="tiny faint" style="margin-top:10px">Atalhos: <kbd>A</kbd>–<kbd>D</kbd> marca · <kbd>Shift</kbd>+<kbd>A</kbd>–<kbd>D</kbd> ou botão direito corta · <kbd>M</kbd> dúvida · <kbd>←</kbd> <kbd>→</kbd> navega</div>
  </div>
  <div class="card panel"><h3>Navegação</h3><div class="navgrid">${its.map((x, j) => `<button data-j="${j}" class="${sim.answers[x.id] ? 'ans' : ''} ${sim.doubt[x.id] ? 'dv' : ''} ${j === SIM.i ? 'cur' : ''} ${x.status === 'anulada' ? 'x' : ''}">${j + 1}</button>`).join('')}</div>
  <div class="legend" style="margin-top:10px"><span><i style="background:var(--accent-soft);border:1px solid var(--accent)"></i>Respondida</span><span><i style="background:var(--warn)"></i>Com dúvida</span></div>
  <div class="small muted" style="margin-top:8px">${Object.keys(sim.answers).length} respondidas · ${nDoubt} com dúvida</div>
  ${nDoubt ? `<button class="btn ghost sm" id="nextDoubt" style="margin-top:6px">Ir para a próxima com dúvida →</button>` : ''}</div></div>`;
  const save = () => DB.put('sims', sim);
  V().querySelectorAll('.qhead .pill-toggle button').forEach(b => b.onclick = () => { SIM.view = b.dataset.v; renderSim(); });
  V().querySelectorAll('.alt').forEach(b => b.onclick = async ev => {
    if (ev.target.closest('.scis') || !getSelection().isCollapsed) return;
    await simPick(it, b.dataset.l);
  });
  bindQuestionTools(it.id, renderSim, { toggle: async L => { const c = new Set(sim.cuts[it.id] || []); c.has(L) ? c.delete(L) : c.add(L); sim.cuts[it.id] = [...c]; if (sim.answers[it.id] === L && c.has(L)) delete sim.answers[it.id]; await save(); } }, false);
  $('#doubt').onclick = async () => { sim.doubt[it.id] = !sim.doubt[it.id]; await save(); renderSim(); };
  if ($('#nextDoubt')) $('#nextDoubt').onclick = () => { for (let k = 1; k <= 100; k++) { const j = (SIM.i + k) % 100; if (sim.doubt[its[j].id]) { SIM.i = j; break; } } renderSim(); };
  $('#prev').onclick = () => { SIM.i--; renderSim(); };
  $('#nxt').onclick = () => { if (SIM.i < 99) { SIM.i++; renderSim(); } else askFinish(); };
  V().querySelectorAll('[data-j]').forEach(b => b.onclick = () => { SIM.i = +b.dataset.j; renderSim(); });
  $('#pause').onclick = () => { clearInterval(simTimer); go('simulado'); toast('Progresso salvo. Continue quando quiser.'); };
  $('#finish').onclick = askFinish;
  clearInterval(simTimer);
  if (sim.timed) { const tick = () => { const left = sim.startedAt + 5 * 3600e3 - Date.now(); const el = $('#timer'); if (!el) return clearInterval(simTimer); if (left <= 0) { clearInterval(simTimer); finishSim(); return; } const h = Math.floor(left / 3600e3), mm = Math.floor(left % 3600e3 / 6e4), ss = Math.floor(left % 6e4 / 1e3); el.textContent = `${h}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`; el.style.color = left < 30 * 6e4 ? 'var(--bad)' : ''; }; tick(); simTimer = setInterval(tick, 1000); }
}
function askFinish() {
  const sim = SIM.sim; const left = 100 - Object.keys(sim.answers).length; const dv = Object.values(sim.doubt || {}).filter(Boolean).length;
  const msg = [left ? `${left} questões sem resposta` : '', dv ? `${dv} marcadas com dúvida` : ''].filter(Boolean).join(' e ');
  if (confirm(msg ? `Você ainda tem ${msg}. Entregar mesmo assim?` : 'Entregar a prova?')) finishSim();
}
async function simPick(it, L) {
  const sim = SIM.sim;
  if ((sim.cuts[it.id] || []).includes(L)) sim.cuts[it.id] = sim.cuts[it.id].filter(x => x !== L);
  sim.answers[it.id] = L; await DB.put('sims', sim); renderSim();
}
document.addEventListener('keydown', async e => {
  if (CUR !== 'sim' || !SIM || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
  const sim = SIM.sim; const k = e.key.toUpperCase(); const it = simItems(sim.form)[SIM.i];
  if (k.length === 1 && 'ABCD'.includes(k)) {
    if (e.shiftKey) { const c = new Set(sim.cuts[it.id] || []); c.has(k) ? c.delete(k) : c.add(k); sim.cuts[it.id] = [...c]; if (sim.answers[it.id] === k && c.has(k)) delete sim.answers[it.id]; await DB.put('sims', sim); renderSim(); }
    else await simPick(it, k);
  } else if (k === 'M') { sim.doubt[it.id] = !sim.doubt[it.id]; await DB.put('sims', sim); renderSim(); }
  else if (e.key === 'ArrowRight' && SIM.i < 99) { SIM.i++; renderSim(); } else if (e.key === 'ArrowLeft' && SIM.i > 0) { SIM.i--; renderSim(); }
});
async function finishSim() {
  clearInterval(simTimer);
  const sim = SIM.sim; const its = simItems(sim.form); const F = D.FORMS[sim.form];
  let score = 0; const byArea = {}; let dvN = 0, dvOk = 0;
  for (const it of its) {
    const ch = sim.answers[it.id]; const dv = !!(sim.doubt || {})[it.id];
    if (it.b != null) { const ok = ch === it.gab; score += ok ? 1 : 0; (byArea[it.area] = byArea[it.area] || { ok: 0, n: 0 }); byArea[it.area].n++; byArea[it.area].ok += ok ? 1 : 0; }
    if (dv && it.gab) { dvN++; dvOk += ch === it.gab ? 1 : 0; }
    if (ch && it.gab) { const ev = { itemId: it.id, choice: ch, correct: ch === it.gab, ts: Date.now(), timeMs: 0, changes: 0, mode: 'simulado', simId: sim.id, conf: dv ? 'duvida' : 'certeza', cut: (sim.cuts || {})[it.id] || [] }; ev.id = await DB.put('events', ev); S.events.push(ev); }
  }
  const [theta, nt, src] = F.table[score];
  sim.finishedAt = Date.now();
  sim.result = { score, nscored: F.nscored, theta, nota: nt, src, pctl: percentileOfNota(nt, sim.form), byArea, dvN, dvOk };
  await DB.put('sims', sim);
  rebuild(); renderSimResult(sim);
}
function renderSimResult(sim) {
  CUR = 'simres';
  const its = simItems(sim.form); const r = sim.result; const F = D.FORMS[sim.form];
  const misses = its.filter(i => i.gab && i.b != null && sim.answers[i.id] !== i.gab);
  const keyMiss = misses.filter(isKey);
  V().innerHTML = `<div class="row"><button class="btn ghost" id="back">← Simulados</button></div><h1>${ED_NAME[sim.form]} — resultado</h1>
  <p class="sub">${new Date(sim.finishedAt).toLocaleString('pt-BR')} · ${r.src === 'inep' ? 'nota oficial do INEP para esse número de acertos' : 'nota calculada pelo modelo (ninguém fez esse número de acertos na prova real)'}</p>
  <div class="grid g4">
    <div class="card tile"><div class="lab">Nota</div><div class="val"><span data-count="${r.nota}" data-dec="1">${fmt(r.nota)}</span></div><div class="foot">${r.nota >= 60 ? 'Proficiente (≥ 60)' : 'Não proficiente (< 60)'}</div></div>
    <div class="card tile"><div class="lab">Acertos (questões que valem nota)</div><div class="val"><span data-count="${r.score}">${r.score}</span><small>/${r.nscored}</small></div><div class="foot">θ = ${fmt(r.theta, 3)}</div></div>
    <div class="card tile"><div class="lab">Percentil nesta prova</div><div class="val"><span data-count="${Math.round(r.pctl)}">${fmt(r.pctl, 0)}</span><small>º</small></div><div class="foot">entre ${F.n.toLocaleString('pt-BR')} participantes</div></div>
    <div class="card tile"><div class="lab">Para o top 10%</div><div class="val">${r.nota >= F.nt_pct[180] ? 'Atingido' : 'faltam ' + fmt(F.nt_pct[180] - r.nota)}</div><div class="foot">corte ${fmt(F.nt_pct[180])} pontos</div></div>
  </div>
  <div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">Acerto por área</h2><span class="spacer"></span><span class="legend"><span><i style="background:var(--s1)"></i>Você</span><span><i style="background:var(--s2)"></i>Top 10%</span><span><i style="background:var(--s3)"></i>Média nacional</span></span></div><div id="simBars" style="margin-top:8px"></div></div>
  <div class="grid g2" style="margin-top:14px"><div class="card"><h2>Questões essenciais que você errou (${keyMiss.length})</h2><div id="km"></div></div>
  <div class="card"><h2>Questões erradas (${misses.length})</h2><div class="row" style="margin-bottom:8px"><button class="btn primary" id="rev" ${misses.length ? '' : 'disabled'}>Revisar as erradas</button></div><div class="small muted">Na revisão, cada questão mostra o gabarito, a correção comentada e o que os candidatos e o top 10% marcaram.</div>${r.dvN ? `<div class="kv" style="margin-top:10px"><span>Questões em que você marcou dúvida</span><span>${r.dvN} (acertou ${r.dvOk})</span></div>` : ''}</div></div>`;
  $('#back').onclick = () => go('simulado');
  groupedBars($('#simBars'), Object.entries(AREAS).map(([a, name]) => { const its2 = its.filter(i => i.area == a && i.b != null); const ba = r.byArea[a]; return { label: name, values: [ba ? ba.ok / ba.n : null, avg(its2.map(i => i.p_top10)), avg(its2.map(i => i.p_all))], extra: ba ? `${ba.ok} de ${ba.n}` : '' }; }).filter(x => x.values[1] != null),
    [{ n: 'Você', c: 'var(--s1)' }, { n: 'Top 10%', c: 'var(--s2)' }, { n: 'Média nacional', c: 'var(--s3)' }]);
  $('#km').innerHTML = keyMiss.length ? keyMiss.map(itemRow).join('') : '<div class="empty">Nenhuma. Você acertou todas as questões essenciais desta prova.</div>';
  bindItemRows(keyMiss.map(i => i.id));
  $('#rev').onclick = () => openPractice(misses.map(i => i.id), misses[0].id);
}

/* ---------------- PERFIL POR TEMA ---------------- */
let GS = { k: 'gain', d: -1 };
VIEWS.temas = () => {
  const m = MODEL;
  const cols = [['name', 'Tema'], ['area', 'Área'], ['mastery', 'Domínio'], ['retention', 'Retenção'], ['confidence', 'Confiabilidade'], ['top10', 'Top 10%'], ['gapv', 'Falta p/ top 10%'], ['next', 'Revisar em'], ['gain', 'Prioridade']];
  const rows = Object.values(m.temas).map(t => {
    const due = t.items.map(i => m.st[i.id]).filter(Boolean).map(s => s.due);
    const next = due.length ? Math.min(...due) : null;
    return Object.assign({}, t, { area: t.areas.map(a => AREA_SH[a]).join(' · '), gapv: t.top10 != null && t.mastery != null ? t.top10 - t.mastery : null, next });
  });
  rows.sort((a, b) => { const x = a[GS.k], y = b[GS.k]; if (x == null) return 1; if (y == null) return -1; return (typeof x === 'string' ? x.localeCompare(y) : x - y) * GS.d; });
  V().innerHTML = `<h1>Desempenho por tema</h1><p class="sub">Três números por tema. <b>Domínio</b> é quanto você acertaria hoje nas questões do tema. <b>Retenção</b> é o domínio descontado o que você esqueceu desde a última revisão. <b>Confiabilidade</b> mostra quanto dá para confiar na estimativa: abaixo de 35%, o tema aparece como "poucos dados" e não como ponto fraco.</p>
  <div class="card" style="padding:0;overflow:auto"><table class="resp"><thead><tr>${cols.map(([k, l]) => `<th data-k="${k}" class="${['name', 'area'].includes(k) ? '' : 'num'}${['area', 'confidence', 'top10', 'next'].includes(k) ? ' hide-sm' : ''}">${l}${GS.k === k ? (GS.d > 0 ? ' ↑' : ' ↓') : ''}</th>`).join('')}<th></th></tr></thead>
  <tbody>${rows.map(t => { const low = t.confidence < 0.35; const dueTxt = t.next == null ? '—' : (t.next <= Date.now() ? '<span class="chip warn">hoje</span>' : `em ${Math.ceil((t.next - Date.now()) / DAY)} d`);
    return `<tr><td>${esc(t.name)}<div class="tiny faint">${t.seen} de ${t.n} questões feitas · ${t.att} respostas</div></td><td class="small hide-sm">${esc(t.area)}</td>
    <td class="num">${low ? '<span class="faint">poucos dados</span>' : pct(t.mastery)}</td><td class="num">${low ? '—' : pct(t.retention)}</td><td class="num hide-sm">${pct(t.confidence)}</td><td class="num hide-sm">${pct(t.top10)}</td>
    <td class="num">${low || t.gapv == null ? '—' : `<span class="${t.gapv > 0.1 ? 'delta-down' : t.gapv < 0 ? 'delta-up' : ''}">${sgn(t.gapv * 100, 0)}</span>`}</td><td class="num hide-sm">${dueTxt}</td><td class="num"><b>${fmt(t.gain * 100, 0)}</b></td>
    <td style="white-space:nowrap"><button class="btn ghost" data-why="${t.code}">Ver detalhes</button> <button class="btn" data-tema="${t.code}">Estudar</button></td></tr>`; }).join('')}</tbody></table></div><p class="tiny faint">Áreas: CM Clínica Médica · Ped Pediatria · Cir Cirurgia Geral · GO Ginecologia e Obstetrícia · MFC Medicina de Família e Comunidade · SC Saúde Coletiva · SM Saúde Mental.</p>
  <div class="accd" id="whyWrap"><div><div class="card" id="why" style="margin-top:14px"></div></div></div>`;
  V().querySelectorAll('th[data-k]').forEach(th => th.onclick = () => { GS = { k: th.dataset.k, d: GS.k === th.dataset.k ? -GS.d : -1 }; VIEWS.temas(); });
  V().querySelectorAll('[data-tema]').forEach(b => b.onclick = () => studyTema(b.dataset.tema));
  V().querySelectorAll('[data-why]').forEach(b => b.onclick = () => {
    const t = m.temas[b.dataset.why]; const el = $('#why'); $('#whyWrap').classList.add('open');
    el.innerHTML = `<h2>${esc(t.name)}: por que esta prioridade</h2><div class="grid g2"><div>${reasonsFor(t).map(reasonHTML).join('')}</div>
    <div><table><tbody>${[['Distância para o top 10%', 'gap', m.W.gap], ['Tempo sem revisão', 'forget', m.W.forget], ['Peso na prova', 'weight', m.W.weight], ['Potencial de evolução', 'zone', m.W.zone]].map(([l, k, w]) => `<tr><td>${l}</td><td class="num">${fmt((t.f[k] || 0) * 100, 0)}</td><td class="num faint">× ${fmt(w * 100, 0)}%</td><td class="num"><b>${fmt((t.f[k] || 0) * w * 100, 1)}</b></td></tr>`).join('')}
    <tr><td><b>Prioridade</b></td><td></td><td></td><td class="num"><b>${fmt(t.gain * 100, 1)}</b></td></tr></tbody></table>
    <p class="tiny faint">Proficiência no tema: θ ${fmt(t.th, 2)} (geral: ${fmt(m.theta, 2)}). ${t.avail} questões disponíveis para estudar.</p></div></div>`;
    setTimeout(() => el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' }), 120);
  });
};

/* ---------------- PADRÃO DOS TOP 10% ---------------- */
VIEWS.top = () => {
  const P = D.PERC; const ref = S.meta.ref || 'e26';
  const temaRows = Object.values(MODEL.temas).filter(t => t.top10 != null).map(t => ({ label: t.name, values: [MODEL.nScored && t.confidence >= 0.35 ? t.mastery : null, t.top10, t.all], gap: t.top10 - t.all, extra: `${t.scoredN} questões pontuadas` })).sort((a, b) => b.gap - a.gap);
  const disc = ITEMS.filter(i => i.p_top10 != null).sort((a, b) => (b.p_top10 - b.p_bottom50) - (a.p_top10 - a.p_bottom50)).slice(0, 12);
  V().innerHTML = `<h1>Os 10% melhores</h1><p class="sub">O que os candidatos com as 10% maiores notas acertam e você ainda não. Dados oficiais de ${P['2025'].n.toLocaleString('pt-BR')} participantes em 2025 e ${P['2026'].n.toLocaleString('pt-BR')} em 2026.</p>
  <div class="grid g4">
    <div class="card tile"><div class="lab">Corte do top 10% (2025)</div><div class="val">${fmt(P['2025'].q90_nt)}</div><div class="foot">mediana ${fmt(P['2025'].median_nt)} · top 1% ${fmt(P['2025'].q99_nt)}</div></div>
    <div class="card tile"><div class="lab">Corte do top 10% (2026)</div><div class="val">${fmt(P['2026'].q90_nt)}</div><div class="foot">mediana ${fmt(P['2026'].median_nt)} · top 1% ${fmt(P['2026'].q99_nt)}</div></div>
    <div class="card tile"><div class="lab">Proficientes (nota ≥ 60)</div><div class="val">${pct(P['2026'].prof_share)}</div><div class="foot">em 2026 (${pct(P['2025'].prof_share)} em 2025)</div></div>
    <div class="card tile"><div class="lab">Quanto falta para o top 10%</div><div class="val">${MODEL.nScored ? sgn(nota(MODEL.theta) - NT_TOP10(ref), 1) : '—'}</div><div class="foot">pontos até o top 10% de ${ED_SHORT[ref]}</div></div>
  </div>
  <div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">Onde o top 10% abre vantagem</h2><span class="spacer"></span><span class="legend"><span><i style="background:var(--s1)"></i>Você</span><span><i style="background:var(--s2)"></i>Top 10%</span><span><i style="background:var(--s3)"></i>Média nacional</span></span></div>
    <p class="tiny faint" style="margin:4px 0 8px">No topo ficam os temas com a maior diferença de acerto entre o top 10% e a média nacional. Subir nesses temas é o que mais melhora sua posição.</p><div id="tb2"></div><button class="btn ghost" id="allT">Ver todos os ${temaRows.length} temas</button></div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h2>Questões que mais separam os melhores</h2><p class="tiny faint" style="margin:-4px 0 8px">Maior diferença de acerto entre o top 10% e a metade com notas mais baixas.</p><div id="disc"></div></div>
    <div class="card"><h2>O que o top 10% respondeu sobre a prova</h2><div id="perc"></div></div>
  </div>`;
  const SER = [{ n: 'Você', c: 'var(--s1)' }, { n: 'Top 10%', c: 'var(--s2)' }, { n: 'Média nacional', c: 'var(--s3)' }];
  groupedBars($('#tb2'), temaRows.slice(0, 15), SER);
  $('#allT').onclick = e => { groupedBars($('#tb2'), temaRows, SER); e.target.remove(); };
  $('#disc').innerHTML = disc.map(i => `<div class="list-item" data-item="${i.id}"><span class="chip">${ED_SHORT[i.ed]} · Q${i.pos}</span><span class="t">${esc(i.tema)}</span><span class="chip acc">top ${pct(i.p_top10)}</span><span class="chip">notas baixas ${pct(i.p_bottom50)}</span></div>`).join('');
  bindItemRows(disc.map(i => i.id));
  const y = '2026'; const qs = ['CO_RS_I7', 'CO_RS_I6', 'CO_RS_I2'];
  $('#perc').innerHTML = qs.map(c => { const q = P[y][c]; return `<h3 style="margin-top:10px">${q.label} <span class="faint" style="font-weight:400">(2026)</span></h3><table><tbody>${Object.entries(q.cats).map(([k, l]) => `<tr><td class="small">${l}</td><td class="num small">${pct(q.top10[k])}</td><td class="num small faint">${pct(q.all[k])}</td></tr>`).join('')}</tbody></table>`; }).join('') + `<p class="tiny faint">Primeira coluna: top 10%. Segunda: todos os participantes. Respostas ao questionário do INEP aplicado junto com a prova.</p>`;
};

/* ---------------- MÉTODO ---------------- */
VIEWS.metodo = () => {
  const F = D.FORMS;
  V().innerHTML = `<div class="method"><h1>Como a nota é calculada</h1><p class="sub">De onde vem cada número que aparece no app.</p>
  <div class="card"><h2>A TRI oficial do Enamed</h2>
  <p>O INEP usa o <b>modelo de Rasch</b> (1 parâmetro) no pacote <code>mirt</code> do R, estima a proficiência de cada participante por <b>EAP</b> (média a posteriori) e converte em nota pela transformação linear <code>nota = 17,544 × θ + 67,018</code>, limitada a 0–100; nota ≥ 60 é "Proficiente" (Nota Técnica INEP nº 42/2025). Em 2026 a escala foi equalizada à de 2025, então as dificuldades (b) das três aplicações estão na mesma régua.</p>
  <p>O app usa os parâmetros b publicados nos microdados (arquivo <code>parametros_itens</code>) para os ${F.e25.nscored + F.e26.nscored + F.r26.nscored} itens mantidos. Itens anulados ou excluídos por desajuste ficam no banco para estudo, mas não entram no θ.</p>
  <p><b>Nível da questão:</b> para ficar na mesma régua da sua nota, o app mostra a dificuldade oficial (b) convertida pela mesma fórmula: <code>nível = 17,544 × b + 67,018</code>. O nível é a nota em que a chance de acertar a questão é de 50%. Quem está acima do nível acerta mais vezes do que erra; quem está abaixo, erra mais. Questões muito fáceis ou muito difíceis aparecem como 0 ou 100+.</p>
  <h3>Duas formas de chegar à nota</h3>
  <ul><li><b>Simulado completo:</b> no Rasch o número de acertos é estatística suficiente, então a nota de um simulado é <i>exatamente</i> a dos participantes reais com o mesmo número de acertos. A tabela acertos → θ → nota foi extraída dos microdados (${F.e25.table.filter(r => r[2] === 'inep').length}, ${F.e26.table.filter(r => r[2] === 'inep').length} e ${F.r26.table.filter(r => r[2] === 'inep').length} pontos observados em 2025, 2026 e na reaplicação; os poucos escores que ninguém fez são completados pelo modelo).</li>
  <li><b>Questões avulsas:</b> qualquer mistura de itens das três provas é pontuada por EAP com os b oficiais, prior normal de média 0 e um ajuste fino (σ = ${M.sd}, inclinação ${M.a}, deslocamento ${M.shift}) calibrado para reproduzir a tabela oficial de 2025 (erro máximo 0,018 em θ, cerca de 0,3 ponto de nota). Por padrão só a 1ª tentativa de cada questão entra no θ, como numa prova.</li></ul></div>
  <div class="card" style="margin-top:14px"><h2>Áreas, temas e estatísticas dos itens</h2>
  <p><b>Área:</b> a área oficial de cada item foi recuperada dos próprios microdados: os acertos por área de cada participante (QT_ACERTO_AREA) são a soma dos acertos dos itens da área, e o sistema linear resolve exatamente (100% dos participantes reproduzidos). Em 2025 a área 5 juntava MFC e Saúde Coletiva; aqui ela foi separada pelo conteúdo. Itens não pontuados recebem área inferida pelo tema.</p>
  <p><b>Tema:</b> classificação manual de cada uma das 300 questões em ${Object.keys(TEMAS).length} temas clínicos.</p>
  <p><b>Top 10%, top 1% e metade com notas mais baixas:</b> grupos definidos pela proficiência oficial em cada aplicação. Para cada questão há o percentual de acerto de cada grupo e quanto cada alternativa foi marcada. <b>Questões essenciais</b> são as que 90% ou mais do top 10% acertou, com pelo menos 20 pontos acima da média nacional (53 questões).</p></div>
  <div class="card" style="margin-top:14px"><h2>Como as recomendações são feitas</h2>
  <ul><li><b>Domínio do tema</b>: θ do tema estimado por EAP com prior centrado no seu θ geral (encolhimento quando há poucas respostas), convertido no acerto esperado nas questões pontuadas do tema.</li>
  <li><b>Retenção (FSRS-4.5)</b>: cada questão tem estabilidade S e dificuldade D atualizadas pelas fórmulas do FSRS-4.5 com os 17 parâmetros padrão. A chance de lembrar é <code>R(t) = (1 + 19/81 · t/S)^−0,5</code>, e a revisão vence quando R cai para 90%. A nota da revisão vem da resposta: erro ou acerto no chute = Again; acerto com dúvida = Hard; acerto com certeza = Good (Easy se for rápido, menos de 45 s). A retenção do tema é o domínio multiplicado pela chance média de lembrar das questões acertadas.</li>
  <li><b>Certeza, dúvida e chute</b>: não mudam a nota TRI (que só vê acerto e erro), mas mudam a nota do FSRS, então questões acertadas com dúvida ou no chute voltam antes.</li>
  <li><b>Confiabilidade</b>: <code>1 − e^(−n/4)</code>, com n = respostas no tema ponderadas pela idade (meia-vida de cerca de 42 dias). Abaixo de 35%, o tema aparece como "poucos dados".</li>
  <li><b>Prioridade</b>: 35% distância para o top 10% + 25% tempo sem revisão + 25% peso do tema nas provas + 15% potencial de evolução (maior perto de 55% de domínio). Cada motivo exibido só aparece quando a condição numérica dele é verdadeira.</li>
  <li><b>Próxima questão</b>: primeiro as revisões que o FSRS já venceu (erradas antes das certas); revisões ainda não vencidas esperam. Depois, questões novas pesando quatro coisas: a prioridade do tema, temas ainda pouco medidos (para achar pontos fracos), dificuldade perto de θ + 0,4 (onde cada acerto sobe mais a nota) e preferência pelas que o top 10% acerta. Revisões ocupam no máximo 35% de cada sessão, e a mesma questão só volta depois de pelo menos 2 dias, para não virar decoreba do gabarito. Uma sessão não põe mais de 25% das questões novas no mesmo tema.</li>
  <li><b>Bayes</b>: a nota geral e o domínio de cada tema são médias a posteriori (EAP). O domínio do tema usa como ponto de partida a sua nota geral e se afasta dela conforme você responde ao tema. É o mesmo papel do Bayesian Knowledge Tracing, só que aproveitando a dificuldade oficial de cada questão, coisa que o BKT ignora.</li>
  <li><b>Sua nota hoje</b>: nota do θ atual, com faixa provável de 95% pelo erro-padrão. As chances de passar de 60, da sua meta e do corte do top 10% vêm da distribuição normal do θ.</li></ul></div>
  <div class="card" style="margin-top:14px"><h2>Autoria</h2><p>Trilha Enamed foi criado por <b>Niedson Emanoel</b>. Este projeto e o visualizador de dados vêm de partes do <b>ENEMASTER</b>.</p></div>
  <div class="card" style="margin-top:14px"><h2>Piloto automático e nota de corte</h2><p class="small">A tela Hoje monta as questões do dia com o mesmo motor do resto do app: revisões que o FSRS agendou para hoje (até 35% da sessão) e questões novas escolhidas pelo ganho esperado de nota. As do Enamed vêm primeiro; as do Revalida entram quando as novas do Enamed acabam. A nota de corte vem do resultado final das três oportunidades de escolha do Enare 2025/2026: é a nota final do último aprovado em cada programa e modalidade, dividida por 10 para ficar na escala do Enamed (e por 1,1 a mais se você marcar que tem bônus). A coluna de lista de espera mostra a nota do 1º, 3º, 5º e 10º da reserva. A chance de passar usa sua nota estimada e o erro-padrão dela.</p></div>
  <div class="card" style="margin-top:14px"><h2>Correção comentada</h2><p class="small">Todas as 300 questões têm um comentário que aparece depois que você confirma a resposta (e também na revisão do simulado). Ele parte do gabarito definitivo do INEP e da alternativa errada que mais candidatos marcaram: diz qual é a pista do caso, por que o gabarito está certo e onde está a armadilha. Nas questões anuladas, o texto explica o conteúdo sem apontar resposta. Nas excluídas por desajuste, segue o gabarito oficial e conta por que a questão dividiu os candidatos. As condutas resumem protocolos nacionais em vigor quando o texto foi escrito; antes de usar na prática, confira a versão atual da diretriz.</p></div>
  <div class="card" style="margin-top:14px"><h2>Fontes</h2><ul class="small"><li>Microdados Enamed 2025 e 2026 (INEP), arquivos de participantes e de parâmetros dos itens.</li><li>Cadernos de prova e gabaritos definitivos publicados pelo INEP (2025 caderno 1; 2026 caderno 1 e reaplicação).</li><li>Nota Técnica nº 42/2025/CEI/CGGI/DAES-INEP — metodologia de cálculo das notas do Enamed.</li></ul></div></div>`;
};

/* ---------------- CONFIG / BACKUP ---------------- */
VIEWS.config = () => {
  V().innerHTML = `<h1>Configurações</h1><p class="sub">Suas respostas ficam salvas neste navegador, neste computador. Faça backup de vez em quando: limpar os dados do navegador apaga o histórico.</p>
  <label class="cvdcard"><input type="checkbox" id="cvd" ${S.meta.cvd ? 'checked' : ''}><span><b>Modo daltônico</b><span class="small muted">Troca verde e vermelho por azul (certo) e laranja (errado), põe ✓ e ✗ nas alternativas, listras na resposta errada e símbolos no marca-texto. Os gráficos passam a usar azul, laranja e cinza.</span></span><span class="cvdsw" aria-hidden="true"><i style="background:#1f5fae"></i><i style="background:#c25a00"></i><i style="background:#8f8f88"></i></span></label>
  <div class="card" style="margin-bottom:12px"><h2>Conta e sincronização</h2><div id="acctCfg"></div></div>
  <div class="grid g2"><div class="card"><h2>Preferências</h2>
    <div class="row" style="margin-bottom:10px"><label>Meta de nota <input type="number" id="goal" min="40" max="100" step="1" value="${S.meta.goal}" style="width:80px"></label></div>
    <div class="row" style="margin-bottom:10px"><label>Comparar com <select id="ref"><option value="e26">Enamed 2026</option><option value="e25">Enamed 2025</option></select></label></div>
    <label class="row small" style="margin-bottom:10px"><input type="checkbox" id="retry" ${S.meta.countRetries ? 'checked' : ''}> Contar questões refeitas na nota (a resposta nova substitui a anterior; deixa a nota mais otimista)</label>
    </div>
  <div class="card"><h2>Backup</h2><p class="small muted">${S.events.length} respostas · ${S.sims.length} simulados · ${Object.keys(S.marks).length} questões marcadas ou anotadas</p>
    <div class="row"><button class="btn primary" id="exp">Baixar backup</button><label class="btn">Restaurar backup<input type="file" id="imp" accept=".json" hidden></label><span class="spacer"></span><button class="btn" id="wipe" style="color:var(--bad)">Apagar tudo</button></div></div></div>`;
  $('#ref').value = S.meta.ref || 'e26';
  $('#goal').onchange = e => { setMeta('goal', clamp(+e.target.value, 40, 100)); toast('Meta atualizada'); };
  $('#ref').onchange = e => setMeta('ref', e.target.value);
  $('#retry').onchange = async e => { await setMeta('countRetries', e.target.checked); rebuild(); };
  $('#cvd').onchange = e => setCvd(e.target.checked);
  if (typeof renderAccount === 'function') renderAccount();
  
  $('#exp').onclick = () => {
    const blob = new Blob([JSON.stringify({ app: 'enamed-tri', v: 1, exportedAt: new Date().toISOString(), events: S.events, marks: Object.values(S.marks), sims: S.sims, meta: S.meta }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `trilha-enamed-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); toast('Backup baixado');
  };
  $('#imp').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text()); if (j.app !== 'enamed-tri') throw new Error('arquivo não é um backup deste app');
      if (!confirm(`Importar ${j.events.length} respostas? Os dados atuais serão substituídos.`)) return;
      for (const s of ['events', 'marks', 'sims', 'meta']) await DB.clear(s);
      for (const ev of j.events) await DB.put('events', ev); for (const m of j.marks) await DB.put('marks', m); for (const s of j.sims) await DB.put('sims', s);
      for (const [k, v] of Object.entries(j.meta || {})) await DB.put('meta', { k, v });
      await loadAll(); rebuild(); applyTheme(); VIEWS.config(); alert('Backup importado.');
    } catch (err) { alert('Não foi possível importar: ' + err.message); }
  };
  $('#wipe').onclick = async () => { const cloud = typeof SYNC !== 'undefined' && SYNC.user; if (!confirm(cloud ? 'Apagar todas as respostas, simulados e marcações deste navegador e da sua conta na nuvem? Não dá para desfazer.' : 'Apagar todas as respostas, simulados e marcações deste navegador?')) return; if (cloud) await wipeCloud(); for (const s of ['events', 'marks', 'sims']) await DB.clear(s); await loadAll(); rebuild(); VIEWS.config(); };
};
const DARKQ = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const on = !!S.meta.cvd, root = document.documentElement, th = S.meta.theme || 'light';
  const dark = th === 'dark' || (th === 'auto' && DARKQ.matches);
  root.setAttribute('data-theme', dark ? 'dark' : 'light'); root.toggleAttribute('data-cvd', on);
  const mt = document.querySelector('meta[name=theme-color]'); if (mt) mt.content = dark ? '#131211' : '#f6f5f2';
  document.querySelectorAll('.themetog [data-th]').forEach(b => { b.classList.toggle('on', b.dataset.th === th); b.setAttribute('aria-pressed', b.dataset.th === th); });
  const t = document.getElementById('cvdTog'); if (t) { t.textContent = `👁 Modo daltônico: ${on ? 'ligado' : 'desligado'}`; t.setAttribute('aria-pressed', on); }
  if (typeof buildHlbar === 'function') buildHlbar();
}
async function setCvd(on) {
  await setMeta('cvd', !!on); applyTheme();
  toast(on ? 'Modo daltônico ligado: azul = certo, laranja = errado, cinza = dúvida' : 'Cores padrão de volta');
  if (CUR === 'pratica') renderQ(); else if (CUR === 'sim') renderSim(); else if (CUR === 'simres' && SIM) renderSimResult(SIM.sim); else if (VIEWS[CUR]) VIEWS[CUR]();
}
document.getElementById('cvdTog').onclick = () => setCvd(!S.meta.cvd);
function rerenderCurrent() { if (CUR === 'pratica') renderQ(); else if (CUR === 'sim') renderSim(); else if (CUR === 'simres' && SIM) renderSimResult(SIM.sim); else if (VIEWS[CUR]) VIEWS[CUR](); }
async function setTheme(t) { await setMeta('theme', t); applyTheme(); rerenderCurrent(); }
document.querySelectorAll('.themetog [data-th]').forEach(b => b.onclick = () => setTheme(b.dataset.th));
DARKQ.addEventListener('change', () => { if ((S.meta.theme || 'light') === 'auto') { applyTheme(); rerenderCurrent(); } });

/* ---------------- boot ---------------- */
(async () => {
  try { await DB.open(); await loadAll(); }
  catch (e) { V().innerHTML = `<div class="notice">Este navegador bloqueou o banco local (IndexedDB): ${esc(e.message || e)}. No Firefox em modo privado isso acontece; use uma janela normal.</div>`; return; }
  applyTheme(); rebuild(); go('hoje'); BOOTED = true;
  let rzT = null, lastW = innerWidth; window.addEventListener('resize', () => { if (Math.abs(innerWidth - lastW) < 40) return; lastW = innerWidth; clearTimeout(rzT); rzT = setTimeout(() => { if (['painel', 'top'].includes(CUR)) VIEWS[CUR](); moveNavInd(); }, 150); });
})();
