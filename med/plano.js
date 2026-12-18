/* Lister · piloto automático, calendário e nota de corte (Niedson Emanoel) */

/* ---------------- plano de estudo ---------------- */
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WD_LONG = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const pad2 = n => String(n).padStart(2, '0');
const dkey = d => { d = new Date(d); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const kdate = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const dayStart = d => { d = new Date(d); d.setHours(0, 0, 0, 0); return d; };
function plan() {
  const p = Object.assign({ perDay: 20, days: [1, 2, 3, 4, 5, 6], exam: '' }, S.meta.plan || {});
  p.perDay = clamp(+p.perDay || 20, 5, 120);
  return p;
}
async function savePlan(patch) { await setMeta('plan', Object.assign(plan(), patch)); }
const isStudyDay = (d, p = plan()) => p.days.includes(new Date(d).getDay());
const startKey = () => S.events.length ? dkey(S.events[0].ts) : dkey(Date.now()); // dias antes do primeiro uso não contam como falta
function doneByDay() {
  const m = {};
  for (const e of S.events) { const k = dkey(e.ts); (m[k] = m[k] || { n: 0, ok: 0 }); m[k].n++; m[k].ok += e.correct ? 1 : 0; }
  return m;
}
function dueByDay() {
  // revisões que o FSRS agenda para cada dia (as já vencidas caem em hoje)
  const out = {}, today = dkey(Date.now());
  for (const [id, s] of Object.entries(MODEL.st)) {
    if (!BYID[id] || !BYID[id].gab || !s.due) continue;
    const k = s.isDue ? today : dkey(s.due);
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}
function streak(done = doneByDay(), p = plan()) {
  // dias de estudo seguidos com a meta do dia cumprida (hoje conta se já foi cumprido)
  let n = 0; const d = dayStart(Date.now());
  const todayOk = (done[dkey(d)]?.n || 0) >= p.perDay;
  if (!todayOk) d.setDate(d.getDate() - 1);
  for (let guard = 0; guard < 400; guard++) {
    if (dkey(d) < startKey()) break;
    if (isStudyDay(d, p)) { if ((done[dkey(d)]?.n || 0) >= p.perDay) n++; else break; }
    d.setDate(d.getDate() - 1);
  }
  return n;
}
const unseenCount = () => ITEMS.filter(i => i.gab && !MODEL.st[i.id]).length;
function studyDaysUntil(examKey, p = plan()) {
  if (!examKey) return null;
  const end = kdate(examKey), d = dayStart(Date.now()); let n = 0;
  while (d < end) { if (isStudyDay(d, p)) n++; d.setDate(d.getDate() + 1); }
  return n;
}
function todayStatus() {
  const p = plan(), k = dkey(Date.now()), done = doneByDay()[k]?.n || 0;
  const study = isStudyDay(Date.now(), p);
  const quota = study ? p.perDay : 0;
  return { p, k, done, quota, left: Math.max(0, quota - done), study };
}
function todayQueue(n) {
  if (!Object.keys(MODEL.st).length) return null; // 1º dia: nivelamento
  // o piloto prioriza o Enamed (tem TRI oficial); o Revalida entra quando as questões novas do Enamed acabam
  const enNew = ITEMS.filter(i => !i.rv && i.gab && !MODEL.st[i.id]).length;
  const pool = enNew >= Math.ceil(n * (1 - REV_MAX)) ? ITEMS.filter(i => !i.rv || MODEL.st[i.id]) : ITEMS;
  return buildQueue(pool, n);
}
function startToday(extra) {
  const t = todayStatus();
  const n = extra || t.left || 10;
  if (!Object.keys(MODEL.st).length) { startDiagnostic(); return; }
  const q = todayQueue(n);
  if (!q || !q.length) { toast('Nada pendente agora: você viu todas as questões e as revisões estão em dia.'); return; }
  openPractice(q, q[0]);
}

/* ---------------- HOJE (piloto automático) ---------------- */
function ringSVG(frac, size = 132) {
  const r = size / 2 - 9, c = 2 * Math.PI * r, f = clamp(frac, 0, 1);
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="10"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--brand-500)" stroke-width="10" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - f)}" transform="rotate(-90 ${size / 2} ${size / 2})" style="transition:stroke-dashoffset .8s var(--ease-out)"/></svg>`;
}
function weekStrip(done, p) {
  const d0 = dayStart(Date.now()); d0.setDate(d0.getDate() - ((d0.getDay() + 6) % 7)); // segunda
  const today = dkey(Date.now());
  let h = '';
  for (let i = 0; i < 7; i++) {
    const d = new Date(d0); d.setDate(d0.getDate() + i); const k = dkey(d), n = done[k]?.n || 0, st = isStudyDay(d, p);
    const cls = k > today ? (st ? 'fut' : 'off') : k < startKey() && !n ? 'pre' : (!st ? (n ? 'ok' : 'off') : n >= p.perDay ? 'ok' : n ? 'part' : (k === today ? 'now' : 'miss'));
    h += `<div class="wk ${cls}${k === today ? ' today' : ''}" title="${WD_LONG[d.getDay()]}, ${d.getDate()}/${d.getMonth() + 1}: ${n} feitas${st ? ` de ${p.perDay}` : ' (folga)'}"><span>${WD[d.getDay()]}</span><i>${k > today ? (st ? p.perDay : '–') : n || (st ? '0' : '–')}</i></div>`;
  }
  return `<div class="week">${h}</div>`;
}
function alvo() {
  const a = S.meta.alvo; if (!a || !window.CORTES) return null;
  const r = CORTES.rows[a.idx]; if (!r) return null;
  return progRow(r, a.idx);
}
function goalCard() {
  const g = alvo(), m = MODEL, bonus = !!S.meta.bonus;
  if (!g) return `<div class="card"><div class="lab">Sua meta</div><h2 style="margin:4px 0 6px">Qual residência você quer?</h2><p class="muted small" style="margin:0 0 12px">Escolha e veja quanto falta para o corte do Enare.</p><button class="btn primary" data-go2="meta">Escolher especialidade e lugar</button></div>`;
  const need = enamedNeed(g.ca, bonus), you = m.nScored ? nota(m.theta) : null;
  const ch = you == null ? null : 1 - Phi((thetaOfNota(Math.min(need, 100)) - m.theta) / m.se);
  const gap = you == null ? null : need - you;
  return `<div class="card goal"><div class="row"><div class="lab">Sua meta</div><span class="spacer"></span><button class="btn ghost sm" data-go2="meta">Trocar</button></div>
    <h2 style="margin:2px 0 2px">${esc(cap(g.e))}</h2><div class="small muted">${esc(g.hosp)} · ${esc(g.cid)}${g.uf ? '-' + g.uf : ''}</div>
    <div class="goalnums"><div><span class="tiny faint">Nota de corte (Enamed)</span><b>${need > 100 ? '100+' : fmt(need)}</b></div><div><span class="tiny faint">Sua nota hoje</span><b>${you == null ? '—' : fmt(you)}</b></div><div><span class="tiny faint">${gap == null ? 'Chance hoje' : gap > 0 ? 'Faltam' : 'Folga'}</span><b>${gap == null ? '—' : fmt(Math.abs(gap))}</b></div></div>
    ${you == null ? '' : `<div class="gbar"><i style="width:${clamp(you, 0, 100)}%"></i><b style="left:${clamp(need, 0, 100)}%"></b></div><div class="tiny faint">Chance de passar do corte hoje: <b>${pct(ch)}</b>${g.r.length ? ` · se a lista de espera andar ${g.r.length === 4 ? '10' : g.r.length} posições, o corte cai para ${fmt(enamedNeed(g.r[g.r.length - 1], bonus))}` : ''}</div>`}
  </div>`;
}
VIEWS.hoje = () => {
  const t = todayStatus(), p = t.p, done = doneByDay(), m = MODEL;
  const first = !Object.keys(m.st).length;
  const dueToday = Object.values(m.st).filter(s => s.isDue).length;
  const unseen = unseenCount();
  const nRev = Math.min(dueToday, Math.ceil(t.left * REV_MAX)), nNew = Math.max(0, t.left - nRev);
  const now = new Date(); const sd = streak(done, p);
  const daysLeft = studyDaysUntil(p.exam, p);
  const rec = daysLeft ? Math.max(10, Math.ceil(unseen * 1.35 / daysLeft)) : null;
  let hero;
  if (first) hero = `<div class="hero-t"><div class="lab">Primeiro dia</div><h2>20 questões para o app conhecer você</h2><p class="muted">Questões de todas as áreas, da mais fácil à mais difícil. Depois, é só voltar todo dia e clicar em começar.</p><button class="btn primary big" id="go">Começar agora</button></div>${ringSVG(0)}`;
  else if (!t.study && !t.done) hero = `<div class="hero-t"><div class="lab">Hoje é folga</div><h2>Descanse. Amanhã tem ${p.perDay} questões.</h2><p class="muted">Quer adiantar? Faça uma sessão curta.</p><button class="btn big" id="extra">Fazer 10 questões mesmo assim</button></div>${ringSVG(0)}`;
  else if (t.left > 0) hero = `<div class="hero-t"><div class="lab">${t.done ? 'Continue de onde parou' : 'Questões de hoje'}</div><h2>${t.done ? `Faltam ${t.left} de ${t.quota}` : `${t.quota} questões, cerca de ${Math.round(t.quota * 3)} minutos`}</h2>
      <p class="muted">${nRev ? `${nRev} revis${nRev > 1 ? 'ões' : 'ão'} que vence${nRev > 1 ? 'm' : ''} hoje e ` : ''}${nNew} quest${nNew === 1 ? 'ão' : 'ões'} nova${nNew === 1 ? '' : 's'}, escolhida${nNew === 1 ? '' : 's'} para subir sua nota.</p>
      <button class="btn primary big" id="go">${t.done ? 'Continuar' : 'Começar'}</button></div>${ringSVG(t.done / t.quota)}<div class="ringlab"><b>${t.done}</b><span>de ${t.quota}</span></div>`;
  else hero = `<div class="hero-t"><div class="lab done">Meta de hoje cumprida</div><h2>Pronto por hoje. Volte amanhã.</h2><p class="muted">${t.done} questões hoje. As revisões já estão agendadas.</p><button class="btn big" id="extra">Fazer mais 10</button></div>${ringSVG(1)}<div class="ringlab"><b>${t.done}</b><span>feitas</span></div>`;
  V().innerHTML = `<div class="aurora" aria-hidden="true"><i></i><i></i><i></i></div>
  <h1>Hoje</h1>
  <p class="sub">${WD_LONG[now.getDay()].replace(/^./, c => c.toUpperCase())}, ${now.getDate()} de ${MES[now.getMonth()]}. Clique em começar; o resto o app decide.</p>
  <div class="card hero">${hero}</div>
  <div class="grid g2 hgrid" style="margin-top:14px">
    <div class="card"><div class="row"><div class="lab">Esta semana</div><span class="spacer"></span><button class="btn ghost sm" data-go2="calendario">Ver calendário</button></div>${weekStrip(done, p)}
      <div class="row small" style="margin-top:10px;gap:14px"><span>Sequência: <b>${sd} dia${sd === 1 ? '' : 's'}</b></span><span>Meta diária: <b>${p.perDay}</b></span>${m.nScored ? `<span>Sua nota hoje: <b>${fmt(nota(m.theta))}</b></span>` : ''}</div>
      <div class="tiny faint" style="margin-top:6px">${p.exam ? `${daysLeft} dias de estudo até a prova. ${unseen} questões que você ainda não viu${rec && rec > p.perDay ? `: para ver todas a tempo, suba a meta para ${rec} por dia.` : '.'}` : `<a href="#" data-go2="calendario">Informe a data da sua prova</a> para o app calcular o ritmo.`}</div></div>
    ${goalCard()}
  </div>
  <div class="grid g2 hgrid" style="margin-top:14px">
    ${evoCard()}
    ${nextCard(topTemas(1)[0])}
  </div>
  <p class="tiny faint" style="margin-top:14px">Prefere escolher? Use o <a href="#" data-go2="banco">banco</a>, os <a href="#" data-go2="simulado">simulados</a> ou o <a href="#" data-go2="estudar">estudo livre</a>. Mais números em <a href="#" data-go2="painel">Desempenho</a>.</p>`;
  const go_ = $('#go'); if (go_) go_.onclick = () => startToday();
  const ex = $('#extra'); if (ex) ex.onclick = () => startToday(10);
  drawEvo();
  V().querySelectorAll('[data-tema]').forEach(b => b.onclick = () => studyTema(b.dataset.tema));
  bindGo2();
};
function bindGo2(root = V()) { root.querySelectorAll('[data-go2]').forEach(b => b.onclick = e => { e.preventDefault(); go(b.dataset.go2); }); }

/* ---------------- CALENDÁRIO ---------------- */
let CALM = null;
VIEWS.calendario = () => {
  const p = plan(), done = doneByDay(), due = dueByDay(), today = dkey(Date.now());
  if (!CALM) { const d = new Date(); CALM = { y: d.getFullYear(), m: d.getMonth(), sel: today }; }
  const first = new Date(CALM.y, CALM.m, 1), off = (first.getDay() + 6) % 7, nd = new Date(CALM.y, CALM.m + 1, 0).getDate();
  let cells = '';
  for (let i = 0; i < off; i++) cells += '<div class="cd empty"></div>';
  for (let d = 1; d <= nd; d++) {
    const dt = new Date(CALM.y, CALM.m, d), k = dkey(dt), st = isStudyDay(dt, p), n = done[k]?.n || 0, r = due[k] || 0;
    const past = k < today, isT = k === today, exam = p.exam === k;
    let cls = st ? 'study' : 'off', main = '', subl = '';
    if (exam) { cls = 'exam'; main = 'Prova'; }
    else if (past || isT) {
      if (k < startKey() && !n) { cls = 'pre'; main = ''; }
      else if (st) { cls = n >= p.perDay ? 'ok' : n ? 'part' : isT ? 'now' : 'miss'; main = `${n}/${p.perDay}`; }
      else { cls = n ? 'ok' : 'off'; main = n ? `${n}` : 'folga'; }
      if (isT && r) subl = `${r} rev.`;
    } else { main = st ? `${p.perDay}` : 'folga'; if (st && r) subl = `${Math.min(r, p.perDay)} rev.`; }
    cells += `<button class="cd ${cls}${isT ? ' today' : ''}${CALM.sel === k ? ' sel' : ''}" data-k="${k}"><span class="dn">${d}</span><b>${main}</b>${subl ? `<i>${subl}</i>` : ''}</button>`;
  }
  const sk = CALM.sel, sdt = kdate(sk), sst = isStudyDay(sdt, p), sn = done[sk] || { n: 0, ok: 0 }, sr = due[sk] || 0;
  let det;
  if (p.exam === sk) det = `Dia da prova. Boa sorte!`;
  else if (sk < today) det = sn.n ? `Você fez <b>${sn.n}</b> questões${sst ? ` de ${p.perDay} planejadas` : ' (era folga)'} e acertou <b>${pct(sn.ok / sn.n)}</b>.` : sk < startKey() ? 'Antes de você começar a usar o app.' : sst ? `Dia de estudo sem questões feitas.` : 'Folga.';
  else if (!sst) det = `Folga. ${sr ? `${sr} revis${sr > 1 ? 'ões vencem' : 'ão vence'} nesse dia e passa${sr > 1 ? 'm' : ''} para o próximo dia de estudo.` : ''}`;
  else det = `Planejado: <b>${p.perDay}</b> questões. ${sr ? `${Math.min(sr, p.perDay)} delas são revisões que o algoritmo de repetição espaçada (FSRS) agendou para esse dia; o resto são questões novas.` : 'Nenhuma revisão agendada ainda: são questões novas.'}${sk === today && sn.n ? ` Você já fez ${sn.n}.` : ''}`;
  const daysLeft = studyDaysUntil(p.exam, p), unseen = unseenCount();
  V().innerHTML = `<h1>Calendário</h1><p class="sub">Quantas questões o piloto automático programou para cada dia. As revisões vêm do algoritmo de repetição espaçada; o resto são questões novas.</p>
  <div class="grid calgrid">
    <div class="card"><div class="row"><button class="btn ghost sm" id="pm" aria-label="Mês anterior">‹</button><h2 style="margin:0;flex:1;text-align:center">${MES[CALM.m].replace(/^./, c => c.toUpperCase())} de ${CALM.y}</h2><button class="btn ghost sm" id="nm" aria-label="Próximo mês">›</button></div>
      <div class="calhead">${['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(x => `<span>${x}</span>`).join('')}</div>
      <div class="cal">${cells}</div>
      <div class="legend" style="margin-top:10px"><span><i class="lg ok"></i>Meta cumprida</span><span><i class="lg part"></i>Parcial</span><span><i class="lg miss"></i>Não estudou</span><span><i class="lg study"></i>Planejado</span><span><i class="lg exam"></i>Prova</span></div>
      <div class="notice info" style="margin-top:12px"><b>${sdt.getDate()} de ${MES[sdt.getMonth()]}</b> · ${det}</div>
    </div>
    <div class="card"><h2>Seu plano</h2>
      <label class="fld">Questões por dia <input type="number" id="pd" min="5" max="120" step="5" value="${p.perDay}"></label>
      <div class="fld">Dias de estudo<div class="wdpick">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button class="${p.days.includes(d) ? 'on' : ''}" data-wd="${d}" aria-pressed="${p.days.includes(d)}">${WD[d]}</button>`).join('')}</div></div>
      <label class="fld">Data da prova <input type="date" id="ex" value="${p.exam}"></label>
      <p class="tiny faint" style="margin:8px 0 0">${p.exam ? `Faltam ${daysLeft} dias de estudo. Você ainda não viu ${unseen} questões; ${daysLeft ? `no ritmo de ${p.perDay} por dia, com cerca de um terço de revisões, ${Math.ceil(unseen / Math.max(1, p.perDay * (1 - REV_MAX))) <= daysLeft ? 'dá tempo de ver todas.' : `não dá tempo de ver todas: suba para ${Math.ceil(unseen / (daysLeft * (1 - REV_MAX)))} por dia.`}` : ''}` : 'Com a data da prova o app calcula se o seu ritmo dá conta do banco inteiro.'}</p>
    </div>
  </div>`;
  $('#pm').onclick = () => { CALM.m--; if (CALM.m < 0) { CALM.m = 11; CALM.y--; } VIEWS.calendario(); };
  $('#nm').onclick = () => { CALM.m++; if (CALM.m > 11) { CALM.m = 0; CALM.y++; } VIEWS.calendario(); };
  V().querySelectorAll('.cd[data-k]').forEach(b => b.onclick = () => { CALM.sel = b.dataset.k; VIEWS.calendario(); });
  $('#pd').onchange = async e => { await savePlan({ perDay: clamp(+e.target.value || 20, 5, 120) }); VIEWS.calendario(); };
  $('#ex').onchange = async e => { await savePlan({ exam: e.target.value }); VIEWS.calendario(); };
  V().querySelectorAll('[data-wd]').forEach(b => b.onclick = async () => {
    const d = +b.dataset.wd, cur = plan().days; const nx = cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d];
    if (!nx.length) { toast('Deixe pelo menos um dia de estudo'); return; }
    await savePlan({ days: nx }); VIEWS.calendario();
  });
};

/* ---------------- NOTA DE CORTE (Enare 2025/2026) ---------------- */
const cap = s => (s || '').toLowerCase().replace(/(^|\s|\/|-)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(E|De|Da|Do|Das|Dos|Por)\b/g, w => w.toLowerCase());
const enamedNeed = (nf, bonus) => nf == null ? null : Math.round(nf / 10 / (bonus ? 1.1 : 1) * 10) / 10;
function progRow(r, idx) {
  const [ii, cen, ei, uf, cid, va, vt, dur, ca, cp, cd, na, res, nr] = r;
  const inst = CORTES.ins[ii];
  return { idx, inst, hosp: cen || inst, cen, e: CORTES.esp[ei], ei, uf, cid, va, vt, dur, ca, cp, cd, na, r: res, nr };
}
let MF = null;
VIEWS.meta = () => {
  if (!window.CORTES) { V().innerHTML = '<div class="notice">Os dados de nota de corte não carregaram (arquivo cortes.js).</div>'; return; }
  const a = alvo();
  if (!MF) MF = { e: a ? a.ei : CORTES.esp.indexOf('CLÍNICA MÉDICA'), uf: a ? a.uf : '', q: '', mod: S.meta.mod || 'ca', sort: 'corte' };
  const bonus = !!S.meta.bonus, m = MODEL, you = m.nScored ? nota(m.theta) : null;
  const all = CORTES.rows.map(progRow);
  const ufs = [...new Set(all.map(r => r.uf).filter(Boolean))].sort();
  let rows = all.filter(r => r.ei === MF.e && (!MF.uf || r.uf === MF.uf));
  if (MF.q) { const q = MF.q.toLowerCase(); rows = rows.filter(r => (r.hosp + ' ' + r.inst + ' ' + r.cid).toLowerCase().includes(q)); }
  const cut = r => r[MF.mod] ?? (MF.mod !== 'ca' ? null : null);
  rows.sort((x, y) => MF.sort === 'cidade' ? (x.uf + x.cid).localeCompare(y.uf + y.cid) : (cut(y) ?? -1) - (cut(x) ?? -1));
  const vals = all.filter(r => r.ei === MF.e && r.ca != null).map(r => r.ca).sort((x, y) => x - y);
  const med = vals.length ? vals[Math.floor(vals.length / 2)] : null;
  const chance = need => you == null || need == null ? null : 1 - Phi((thetaOfNota(Math.min(need, 100)) - m.theta) / m.se);
  const modName = { ca: 'ampla concorrência', cp: 'cota PNP (pretos e pardos)', cd: 'cota PCD' }[MF.mod];
  V().innerHTML = `<h1>Nota de corte</h1>
  <p class="sub">Escolha a especialidade e o lugar. A nota de corte é a nota do último aprovado em cada programa no Enare 2025/2026, depois das três oportunidades de escolha. A nota do Enare é a do Enamed × 10 (com 10% a mais para quem tem bônus PROVAB/PRMGFC), então aqui ela aparece convertida para a mesma escala da sua nota.</p>
  ${a ? `<div class="notice info" style="margin-bottom:14px">Sua meta atual: <b>${esc(cap(a.e))}</b> · ${esc(a.hosp)} (${esc(a.cid)}-${a.uf}) · corte ${fmt(enamedNeed(a.ca, bonus))}</div>` : ''}
  <div class="card"><div class="filters">
    <label>Especialidade <select id="fe">${CORTES.esp.map((e, i) => `<option value="${i}" ${i === MF.e ? 'selected' : ''}>${esc(cap(e))}</option>`).join('')}</select></label>
    <label>Estado <select id="fu"><option value="">Todo o Brasil</option>${ufs.map(u => `<option ${u === MF.uf ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
    <label>Cidade ou hospital <input type="text" id="fq" value="${esc(MF.q)}" placeholder="ex.: Petrolina, UNIVASF"></label>
    <label>Vaga <select id="fm"><option value="ca" ${MF.mod === 'ca' ? 'selected' : ''}>Ampla concorrência</option><option value="cp" ${MF.mod === 'cp' ? 'selected' : ''}>Cota PNP</option><option value="cd" ${MF.mod === 'cd' ? 'selected' : ''}>Cota PCD</option></select></label>
    <label class="chk"><input type="checkbox" id="fb" ${bonus ? 'checked' : ''}> Tenho bônus de 10% (PROVAB/PRMGFC)</label>
  </div>
  <div class="row small muted" style="margin:8px 0 12px;gap:16px"><span>${rows.length} programa${rows.length === 1 ? '' : 's'}</span>${vals.length ? `<span>No Brasil, ${esc(cap(CORTES.esp[MF.e]))} teve corte de ${fmt(enamedNeed(vals[0], bonus))} a ${fmt(enamedNeed(vals[vals.length - 1], bonus))} (mediana ${fmt(enamedNeed(med, bonus))}) na ampla concorrência</span>` : ''}${you != null ? `<span>Sua nota hoje: <b>${fmt(you)}</b></span>` : ''}</div>
  <div class="tablewrap"><table class="resp cortes"><thead><tr><th>Programa</th><th class="hide-sm">Cidade</th><th class="num hide-sm">Vagas</th><th class="num">Corte</th><th class="num hide-sm">Lista de espera</th><th class="num">${you != null ? 'Sua chance' : ''}</th><th></th></tr></thead><tbody>
  ${rows.map(r => { const c = cut(r), need = enamedNeed(c, bonus), ch = chance(need), mine = a && a.idx === r.idx;
    return `<tr class="${mine ? 'mine' : ''}"><td><b>${esc(r.hosp)}</b>${r.cen && r.cen !== r.inst ? `<div class="tiny faint">${esc(r.inst)}</div>` : ''}<div class="tiny faint show-sm">${esc(r.cid)}-${r.uf}</div></td>
    <td class="hide-sm">${esc(r.cid)}-${r.uf}</td><td class="num hide-sm">${r.va ?? '—'}${r.vt && r.vt !== r.va ? `<span class="tiny faint"> de ${r.vt}</span>` : ''}</td>
    <td class="num">${need == null ? '<span class="faint" title="Ninguém ocupou vaga nessa modalidade">—</span>' : `<b>${need > 100 ? '100+' : fmt(need)}</b><div class="tiny faint">${fmt(c, 0)} no Enare</div>`}</td>
    <td class="num hide-sm">${MF.mod === 'ca' && r.r.length ? `<span title="Nota do 1º, 3º, 5º e 10º da lista de espera: até onde o corte desce se essas pessoas forem chamadas">${r.r.map(x => fmt(enamedNeed(x, bonus))).join(' · ')}</span><div class="tiny faint">${r.nr} na espera</div>` : '<span class="faint">—</span>'}</td>
    <td class="num">${ch == null ? '' : `<span class="chip ${ch >= 0.5 ? 'good' : ch >= 0.15 ? 'warn' : 'bad'}">${pct(ch)}</span>`}</td>
    <td>${mine ? '<span class="chip acc">Sua meta</span>' : r.ca != null ? `<button class="btn sm" data-alvo="${r.idx}">Minha meta</button>` : ''}</td></tr>`; }).join('') || `<tr><td colspan="7" class="muted">Nenhum programa com esse filtro.</td></tr>`}
  </tbody></table></div>
  <p class="tiny faint" style="margin:10px 0 0">Lista de espera: nota do 1º, 3º, 5º e 10º colocado na reserva do programa. Se houver desistências e essas pessoas forem chamadas, o corte desce até esses valores. Quantas pessoas cada hospital chamou depois da 3ª oportunidade não é publicado em um arquivo único; por isso a coluna mostra até onde o corte <i>pode</i> descer.</p>
  </div>
  <p class="tiny faint" style="margin-top:12px">Fonte: ${esc(CORTES.fonte)} A sua chance usa a nota estimada pela TRI e a margem de erro dela; quanto mais questões você faz, mais precisa fica. Cortes mudam de um ano para o outro.</p>`;
  const upd = () => VIEWS.meta();
  $('#fe').onchange = e => { MF.e = +e.target.value; upd(); };
  $('#fu').onchange = e => { MF.uf = e.target.value; upd(); };
  $('#fm').onchange = async e => { MF.mod = e.target.value; await setMeta('mod', MF.mod); upd(); };
  $('#fb').onchange = async e => { await setMeta('bonus', e.target.checked); syncGoal(); upd(); };
  let qt; $('#fq').oninput = e => { clearTimeout(qt); qt = setTimeout(() => { MF.q = e.target.value.trim(); upd(); const f = $('#fq'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }, 250); };
  V().querySelectorAll('[data-alvo]').forEach(b => b.onclick = async () => {
    const r = progRow(CORTES.rows[+b.dataset.alvo], +b.dataset.alvo);
    await setMeta('alvo', { idx: r.idx, e: r.e, hosp: r.hosp, uf: r.uf });
    await syncGoal(); toast(`Meta definida: ${cap(r.e)} · ${r.hosp}`); upd();
  });
};
async function syncGoal() {
  // a meta de nota do app passa a ser o corte do programa escolhido
  const g = alvo(); if (!g || g.ca == null) return;
  await setMeta('goal', Math.min(100, enamedNeed(g.ca, !!S.meta.bonus)));
}

/* ---------------- PRIMEIRO ACESSO: que residência você quer? ---------------- */
function maybeOnboard() {
  if (!window.CORTES || alvo() || S.meta.onb || document.querySelector('.modal.onb')) return;
  openOnboard();
}
function openOnboard() {
  const all = CORTES.rows.map(progRow).filter(r => r.ca != null);
  const ufs = [...new Set(all.map(r => r.uf).filter(Boolean))].sort();
  const espIdx = [...new Set(all.map(r => r.ei))].sort((x, y) => CORTES.esp[x].localeCompare(CORTES.esp[y], 'pt'));
  const st = { e: '', uf: '' };
  const d = document.createElement('div'); d.className = 'modal onb';
  d.innerHTML = `<div class="mbox" role="dialog" aria-modal="true" aria-labelledby="ot" style="width:min(500px,100%)">
    <h2 id="ot">Que residência você quer?</h2>
    <p class="small muted" style="margin:0 0 6px">A nota de corte do programa que você escolher vira sua meta, e o site mostra quanto falta para chegar nela. Dá para trocar depois em Nota de corte.</p>
    <div class="row" style="gap:10px;flex-wrap:wrap">
      <label class="fld" style="flex:2 1 220px">Especialidade <select id="oe"><option value="">Escolha a especialidade</option>${espIdx.map(i => `<option value="${i}">${esc(cap(CORTES.esp[i]))}</option>`).join('')}</select></label>
      <label class="fld" style="flex:1 1 140px">Estado <select id="ou"><option value="">Todo o Brasil</option>${ufs.map(u => `<option>${u}</option>`).join('')}</select></label>
    </div>
    <div id="olist" class="olist"></div>
    <button class="onlater" id="olater">Ainda não sei, escolho depois</button></div>`;
  document.body.appendChild(d);
  const close = () => d.remove();
  const done = async () => { await setMeta('onb', true); close(); };
  const list = () => {
    const box = d.querySelector('#olist');
    if (st.e === '') { box.innerHTML = ''; return; }
    const rows = all.filter(r => r.ei === +st.e && (!st.uf || r.uf === st.uf)).sort((x, y) => y.ca - x.ca);
    box.innerHTML = rows.length ? `<div class="tiny faint" style="margin:2px 0 6px">${rows.length} programa${rows.length === 1 ? '' : 's'} · toque no que você quer</div>` + rows.map(r => `<button class="oprog" data-i="${r.idx}"><span><b>${esc(r.hosp)}</b><span class="tiny faint">${esc(r.cid)}-${r.uf}</span></span><span class="oc"><b>${fmt(enamedNeed(r.ca, false))}</b><span class="tiny faint">corte</span></span></button>`).join('')
      : '<div class="small muted" style="padding:8px 0">Nenhum programa dessa especialidade nesse estado. Tente outro estado.</div>';
    box.querySelectorAll('[data-i]').forEach(b => b.onclick = async () => {
      const r = progRow(CORTES.rows[+b.dataset.i], +b.dataset.i);
      await setMeta('alvo', { idx: r.idx, e: r.e, hosp: r.hosp, uf: r.uf });
      await syncGoal(); await done();
      MF = null; toast(`Meta definida: ${cap(r.e)} · ${r.hosp}`); rerenderCurrent();
    });
  };
  d.querySelector('#oe').onchange = e => { st.e = e.target.value; list(); };
  d.querySelector('#ou').onchange = e => { st.uf = e.target.value; list(); };
  d.querySelector('#olater').onclick = done;
  d.querySelector('#oe').focus();
}
