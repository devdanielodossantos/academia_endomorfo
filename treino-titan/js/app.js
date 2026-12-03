import {
  state, onChange, save, allExercises, getExercise, addCustomExercise, deleteCustomExercise,
  activePlan, setActivePlan, addPlan, deletePlan, resetDefaultPlan, replaceAll, snapshot,
  logSet, lastLog, todayKey, cycleInfo, rotatePlan, setDone, weekDoneDays,
} from './store.js';
import { GROUPS, GROUP_ORDER, GROUP_TO_DB, DAY_KEYS, DAY_LABELS, DAY_FULL } from './data/exercises.js';
import { clonePlan, blankPlan } from './data/plan.js';
import { loadImageIndex, imageFor, secondImageFor, searchDb } from './images.js';
import { renderProgress } from './progress.js';
import { canInstall, promptInstall, isStandalone, isIOS, onInstallChange } from './pwa.js';
import { initFirebase, onStatus, getStatus, signIn, signOutUser } from './firebase.js';

const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');
const modal = $('#modal');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const dBR = (d) => String(d).split('-').reverse().join('/');
const jsDayToKey = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
const todayDayKey = () => jsDayToKey[new Date().getDay()];

const ui = {
  tab: 'semana',
  day: todayDayKey() === 'dom' ? 'seg' : todayDayKey(),
  libGroup: 'todos',
  libQuery: '',
};

// ---------- util ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
}

function openSheet(html, { onMount, wide, full } = {}) {
  modal.innerHTML = `<div class="sheet${full ? ' full' : ''}"${wide ? ' style="max-width:900px"' : ''}>${html}</div>`;
  modal.classList.remove('hidden');
  modal.onclick = (e) => { if (e.target === modal) closeSheet(); };
  const closeBtn = modal.querySelector('[data-close]');
  if (closeBtn) closeBtn.onclick = closeSheet;
  if (onMount) onMount(modal.querySelector('.sheet'));
}
function closeSheet() {
  modal.classList.add('hidden');
  modal.innerHTML = '';
  modal.onclick = null;
}

function thumb(ex, cls = 'img') {
  const src = imageFor(ex);
  const icon = GROUPS[ex.group]?.icon || '🏋️';
  return src
    ? `<div class="${cls}"><img loading="lazy" src="${esc(src)}" alt="" onerror="this.parentNode.textContent='${icon}'"></div>`
    : `<div class="${cls}">${icon}</div>`;
}

// ---------- navegação ----------
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  ui.tab = b.dataset.tab;
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  render();
  window.scrollTo({ top: 0 });
});

function render() {
  $('#plan-name').textContent = activePlan().name;
  view.onclick = null;
  ({ semana: renderWeek, progresso: () => renderProgress(view, toast), biblioteca: renderLibrary, cronogramas: renderPlans, conta: renderAccount }[ui.tab])();
}

onChange(() => { if (modal.classList.contains('hidden') || ui.tab !== 'semana') render(); });

// =====================================================
// SEMANA
// =====================================================
function renderWeek() {
  const plan = activePlan();
  const day = plan.days[ui.day];
  const today = todayDayKey();
  const wk = weekDoneDays();
  const ci = cycleInfo(plan);
  const goal = state.weeklyGoal;
  const dayDone = wk.days.has(ui.day);

  const pills = DAY_KEYS.map((k) => `
    <button class="day ${k === ui.day ? 'on' : ''} ${k === today ? 'today' : ''} ${wk.days.has(k) ? 'done' : ''}" data-day="${k}">
      <b>${DAY_LABELS[k]}</b><small>${esc((plan.days[k].title || '').split(/[+(]/)[0].trim().slice(0, 9))}</small>
    </button>`).join('');

  const chips = day.groups.map((g) => `<span class="chip">${GROUPS[g]?.icon || ''} ${esc(GROUPS[g]?.label || g)}</span>`).join('');

  const cards = day.items.map((it, i) => {
    const ex = getExercise(it.exId);
    if (!ex) return '';
    const last = lastLog(it.exId);
    return `
    <div class="card ex" data-i="${i}">
      ${thumb(ex)}
      <div class="body">
        <div class="name">${esc(ex.name)}</div>
        <div><span class="badge hot">${it.sets} × ${esc(it.reps)}</span>${it.pin ? '<span class="badge pin">📌 fixo</span>' : ''}${it.rest ? `<span class="badge">⏱ ${it.rest}s</span>` : ''}</div>
        <div class="meta">${esc(ex.foco || ex.equip || '')}${last ? ` • última: ${esc(last.kg)}kg×${esc(last.reps)}` : ''}</div>
        <div class="actions">
          <button class="btn" data-act="info">Ver</button>
          <button class="btn" data-act="swap">Trocar</button>
          <button class="btn" data-act="edit">Editar</button>
          <button class="btn" data-act="pin" title="Fixar: não muda ao gerar novo ciclo">${it.pin ? '📌' : '📍'}</button>
          <button class="btn danger" data-act="del">✕</button>
        </div>
      </div>
    </div>`;
  }).join('');

  view.innerHTML = `
    <div class="card ${ci.expired ? 'banner' : ''}">
      <div class="row"><b>Semana: ${wk.count}/${goal} treinos</b><span class="grow"></span><button class="btn" id="cycle-btn">⚙ Ciclo</button></div>
      <div class="progress" style="margin:8px 0 6px"><i style="width:${Math.min(100, Math.round((wk.count / goal) * 100))}%"></i></div>
      <div class="muted small">${ci.expired
        ? `⏰ Ciclo de ${ci.months} meses concluído. Hora de renovar os exercícios!`
        : `Ciclo: mês ${ci.month} de ${ci.months} • faltam ${ci.remaining} dias (até ${dBR(ci.end)})`}</div>
      ${ci.expired ? '<button class="btn primary big" id="new-cycle" style="margin-top:8px">🔄 Gerar novo ciclo</button>' : ''}
    </div>
    <div class="days" id="days">${pills}</div>
    <div class="day-head">
      <div>
        <div class="title">${esc(day.title)}</div>
        <div class="muted small">${DAY_FULL[ui.day]} • ${day.items.length} exercícios</div>
      </div>
      <div class="row">
        <button class="btn ${dayDone ? 'primary' : ''}" id="done-day">${dayDone ? '✓ Feito' : 'Concluir'}</button>
        <button class="btn" id="edit-day">✎</button>
      </div>
    </div>
    <div class="chips">${chips}</div>
    ${day.items.length ? '' : '<div class="empty card">Nenhum exercício neste dia.<br>Toque em “+ Adicionar exercício”.</div>'}
    ${cards}
    <div class="row" style="margin-top:6px">
      <button class="btn grow" id="add-ex">+ Adicionar exercício</button>
    </div>
    ${day.items.length ? '<div style="margin-top:12px"><button class="btn primary big" id="start">▶ Iniciar treino</button></div>' : ''}
    ${plan.notes ? `<p class="muted small" style="margin-top:16px">📝 ${esc(plan.notes)}</p>` : ''}
  `;

  $('#days').onclick = (e) => {
    const b = e.target.closest('[data-day]');
    if (b) { ui.day = b.dataset.day; renderWeek(); }
  };
  $('#edit-day').onclick = () => editDaySheet();
  $('#done-day').onclick = () => setDone(ui.day, !dayDone);
  $('#cycle-btn').onclick = () => cycleSheet();
  const nc = $('#new-cycle');
  if (nc) nc.onclick = () => newCycle();
  $('#add-ex').onclick = () => pickExercise({ dayGroups: day.groups }, (exId) => {
    day.items.push({ exId, sets: 3, reps: '10-12', rest: 60 });
    save();
  });
  const startBtn = $('#start');
  if (startBtn) startBtn.onclick = () => startWorkout();

  view.querySelectorAll('.ex').forEach((card) => {
    card.onclick = (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const i = Number(card.dataset.i);
      const it = day.items[i];
      const act = b.dataset.act;
      if (act === 'info') detailSheet(it.exId);
      if (act === 'swap') pickExercise({ dayGroups: day.groups, current: it.exId }, (exId) => { it.exId = exId; save(); toast('Exercício trocado'); });
      if (act === 'edit') editItemSheet(it);
      if (act === 'pin') { it.pin = !it.pin; if (!it.pin) delete it.pin; save(); toast(it.pin ? 'Fixo: não muda na rotação' : 'Pode mudar na rotação'); }
      if (act === 'del') { day.items.splice(i, 1); save(); }
    };
  });
}

function editItemSheet(it) {
  const ex = getExercise(it.exId);
  openSheet(`
    <div class="bar"><h3>${esc(ex?.name || 'Exercício')}</h3><button data-close>✕</button></div>
    <div class="row">
      <div class="grow"><label>Séries</label><input id="f-sets" type="number" min="1" max="12" value="${it.sets}"></div>
      <div class="grow"><label>Repetições</label><input id="f-reps" type="text" value="${esc(it.reps)}" placeholder="ex: 8-12"></div>
      <div class="grow"><label>Descanso (s)</label><input id="f-rest" type="number" min="0" step="5" value="${it.rest}"></div>
    </div>
    <label class="row" style="margin-top:12px;color:var(--text);font-size:14px"><input type="checkbox" id="f-pin" style="width:auto" ${it.pin ? 'checked' : ''}> 📌 Exercício principal (fica fixo ao gerar novo ciclo)</label>
    <div style="margin-top:14px"><button class="btn primary big" id="ok">Salvar</button></div>
  `, {
    onMount: (s) => {
      s.querySelector('#ok').onclick = () => {
        if (s.querySelector('#f-pin').checked) it.pin = true; else delete it.pin;
        it.sets = Math.max(1, Number(s.querySelector('#f-sets').value) || 1);
        it.reps = s.querySelector('#f-reps').value.trim() || '10';
        it.rest = Math.max(0, Number(s.querySelector('#f-rest').value) || 0);
        save(); closeSheet();
      };
    },
  });
}

function editDaySheet() {
  const plan = activePlan();
  const day = plan.days[ui.day];
  const sel = new Set(day.groups);
  openSheet(`
    <div class="bar"><h3>${DAY_FULL[ui.day]}</h3><button data-close>✕</button></div>
    <label>Nome do treino</label>
    <input id="f-title" type="text" value="${esc(day.title)}">
    <label>Grupos musculares do dia (definem a lista de troca)</label>
    <div class="chips" id="g-chips">
      ${GROUP_ORDER.map((g) => `<button class="chip ${sel.has(g) ? 'on' : ''}" data-g="${g}">${GROUPS[g].icon} ${GROUPS[g].label}</button>`).join('')}
    </div>
    <div style="margin-top:14px" class="row">
      <button class="btn grow" id="clear">Limpar exercícios do dia</button>
      <button class="btn primary grow" id="ok">Salvar</button>
    </div>
  `, {
    onMount: (s) => {
      s.querySelector('#g-chips').onclick = (e) => {
        const b = e.target.closest('[data-g]'); if (!b) return;
        const g = b.dataset.g;
        sel.has(g) ? sel.delete(g) : sel.add(g);
        b.classList.toggle('on');
      };
      s.querySelector('#clear').onclick = () => { if (confirm('Remover todos os exercícios deste dia?')) { day.items = []; save(); closeSheet(); } };
      s.querySelector('#ok').onclick = () => {
        day.title = s.querySelector('#f-title').value.trim() || 'Treino';
        day.groups = GROUP_ORDER.filter((g) => sel.has(g));
        save(); closeSheet();
      };
    },
  });
}

// Seletor de exercício: mostra TODOS os exercícios dos grupos do dia (e permite ver todos os grupos)
function pickExercise({ dayGroups = [], current = null }, onPick) {
  let groups = new Set(dayGroups.length ? dayGroups : GROUP_ORDER);
  let q = '';
  const body = () => {
    const list = allExercises().filter((e) => groups.has(e.group) && (!q || (e.name + ' ' + (e.foco || '')).toLowerCase().includes(q)));
    return list.length ? list.map((e) => `
      <button class="pick" data-id="${esc(e.id)}">
        ${thumb(e, 'img')}
        <div><b>${esc(e.name)}${e.id === current ? ' (atual)' : ''}</b><small>${esc(GROUPS[e.group]?.label || '')} • ${esc(e.equip || '')}${e.foco ? ' • ' + esc(e.foco) : ''}</small></div>
      </button>`).join('') : '<div class="empty">Nada encontrado.</div>';
  };
  const chips = () => GROUP_ORDER.map((g) => `<button class="chip ${groups.has(g) ? 'on' : ''}" data-g="${g}">${GROUPS[g].icon} ${GROUPS[g].label}</button>`).join('');

  openSheet(`
    <div class="bar"><h3>Escolher exercício</h3><button data-close>✕</button></div>
    <input id="q" type="search" placeholder="Buscar…">
    <div class="chips" id="chips" style="margin-top:8px">${chips()}</div>
    <div class="row" style="margin:4px 0 10px"><button class="btn ghost small" id="all">Todos os grupos</button><button class="btn ghost small" id="mine">Só os do dia</button></div>
    <div id="list">${body()}</div>
  `, {
    wide: true,
    onMount: (s) => {
      const refresh = () => { s.querySelector('#chips').innerHTML = chips(); s.querySelector('#list').innerHTML = body(); };
      s.querySelector('#q').oninput = (e) => { q = e.target.value.trim().toLowerCase(); s.querySelector('#list').innerHTML = body(); };
      s.querySelector('#chips').onclick = (e) => {
        const b = e.target.closest('[data-g]'); if (!b) return;
        groups.has(b.dataset.g) ? groups.delete(b.dataset.g) : groups.add(b.dataset.g);
        refresh();
      };
      s.querySelector('#all').onclick = () => { groups = new Set(GROUP_ORDER); refresh(); };
      s.querySelector('#mine').onclick = () => { groups = new Set(dayGroups.length ? dayGroups : GROUP_ORDER); refresh(); };
      s.querySelector('#list').onclick = (e) => {
        const b = e.target.closest('[data-id]'); if (!b) return;
        closeSheet(); onPick(b.dataset.id);
      };
    },
  });
}

function detailSheet(exId, { allowAdd = false } = {}) {
  const ex = getExercise(exId);
  if (!ex) return;
  const a = imageFor(ex), b = secondImageFor(ex);
  const last = lastLog(exId);
  const icon = GROUPS[ex.group]?.icon || '🏋️';
  const imgs = a
    ? `<div class="${b ? 'imgs2' : ''}"><div class="detail-img"><img src="${esc(a)}" alt="" onerror="this.parentNode.textContent='${icon}'"></div>${b ? `<div class="detail-img"><img src="${esc(b)}" alt="" onerror="this.parentNode.textContent='${icon}'"></div>` : ''}</div>`
    : `<div class="detail-img">${icon}</div>`;
  openSheet(`
    <div class="bar"><h3>${esc(ex.name)}</h3><button data-close>✕</button></div>
    ${imgs}
    <div class="chips" style="margin-top:10px">
      <span class="chip on">${icon} ${esc(GROUPS[ex.group]?.label || ex.group)}</span>
      <span class="chip">${esc(ex.equip || '')}</span>
    </div>
    ${ex.foco ? `<p><b>Foco:</b> ${esc(ex.foco)}</p>` : ''}
    ${last ? `<p class="muted small">Última carga: ${esc(last.kg)} kg × ${esc(last.reps)} (${esc(last.date)})</p>` : ''}
    <div class="row" style="margin-top:12px">
      ${allowAdd ? '<button class="btn primary grow" id="add">+ Adicionar a um dia</button>' : ''}
      ${ex.custom ? '<button class="btn danger" id="del">Excluir</button>' : ''}
    </div>
  `, {
    onMount: (s) => {
      const add = s.querySelector('#add');
      if (add) add.onclick = () => addToDaySheet(exId);
      const del = s.querySelector('#del');
      if (del) del.onclick = () => { if (confirm('Excluir este exercício personalizado (some de todos os cronogramas)?')) { deleteCustomExercise(exId); closeSheet(); } };
    },
  });
}

function addToDaySheet(exId) {
  const plan = activePlan();
  openSheet(`
    <div class="bar"><h3>Adicionar a qual dia?</h3><button data-close>✕</button></div>
    ${DAY_KEYS.map((k) => `<button class="pick" data-d="${k}"><div><b>${DAY_FULL[k]}</b><small>${esc(plan.days[k].title)}</small></div></button>`).join('')}
  `, {
    onMount: (s) => {
      s.onclick = (e) => {
        const b = e.target.closest('[data-d]'); if (!b) return;
        plan.days[b.dataset.d].items.push({ exId, sets: 3, reps: '10-12', rest: 60 });
        save(); closeSheet(); toast('Adicionado a ' + DAY_FULL[b.dataset.d]);
      };
    },
  });
}

// =====================================================
// BIBLIOTECA
// =====================================================
function renderLibrary() {
  const q = ui.libQuery.toLowerCase();
  const list = allExercises().filter((e) =>
    (ui.libGroup === 'todos' || e.group === ui.libGroup) &&
    (!q || (e.name + ' ' + (e.foco || '') + ' ' + (e.equip || '')).toLowerCase().includes(q)));

  view.innerHTML = `
    <h2>Biblioteca (${allExercises().length} exercícios)</h2>
    <input id="q" type="search" placeholder="Buscar exercício…" value="${esc(ui.libQuery)}">
    <div class="chips" id="chips" style="margin:8px 0">
      <button class="chip ${ui.libGroup === 'todos' ? 'on' : ''}" data-g="todos">Todos</button>
      ${GROUP_ORDER.map((g) => `<button class="chip ${ui.libGroup === g ? 'on' : ''}" data-g="${g}">${GROUPS[g].icon} ${GROUPS[g].label}</button>`).join('')}
    </div>
    <div class="row" style="margin-bottom:10px"><button class="btn grow" id="new">+ Novo exercício</button></div>
    <div class="grid" id="grid">
      ${list.map((e) => `
        <button class="lib" data-id="${esc(e.id)}">
          ${thumb(e, 'img')}
          <div class="info"><b>${esc(e.name)}</b><small>${esc(GROUPS[e.group]?.label || '')} • ${esc(e.equip || '')}</small></div>
        </button>`).join('')}
    </div>
    ${list.length ? '' : '<div class="empty">Nada encontrado.</div>'}
  `;
  const input = $('#q');
  input.oninput = (e) => {
    ui.libQuery = e.target.value.trim();
    const pos = e.target.selectionStart;
    renderLibrary();
    const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos);
  };
  $('#chips').onclick = (e) => { const b = e.target.closest('[data-g]'); if (b) { ui.libGroup = b.dataset.g; renderLibrary(); } };
  $('#grid').onclick = (e) => { const b = e.target.closest('[data-id]'); if (b) detailSheet(b.dataset.id, { allowAdd: true }); };
  $('#new').onclick = newExerciseSheet;
}

function newExerciseSheet() {
  let image = '';
  openSheet(`
    <div class="bar"><h3>Novo exercício</h3><button data-close>✕</button></div>
    <label>Nome</label><input id="f-name" type="text" placeholder="ex: Supino com pegada neutra">
    <div class="row">
      <div class="grow"><label>Grupo</label><select id="f-group">${GROUP_ORDER.map((g) => `<option value="${g}">${GROUPS[g].label}</option>`).join('')}</select></div>
      <div class="grow"><label>Equipamento</label><input id="f-equip" type="text" placeholder="Halteres"></div>
    </div>
    <label>Foco / observação</label><input id="f-foco" type="text" placeholder="Porção superior do peitoral…">
    <label>Foto: busque na base pública (nome em inglês) ou cole uma URL</label>
    <div class="row"><input id="f-en" class="grow" type="search" placeholder="ex: incline dumbbell press"><button class="btn" id="find">Buscar</button></div>
    <div id="found" style="margin-top:8px"></div>
    <input id="f-img" type="url" placeholder="https://… (opcional)" style="margin-top:8px">
    <div style="margin-top:14px"><button class="btn primary big" id="ok">Salvar exercício</button></div>
  `, {
    onMount: (s) => {
      const found = s.querySelector('#found');
      s.querySelector('#find').onclick = async () => {
        await loadImageIndex();
        const g = s.querySelector('#f-group').value;
        const res = searchDb(s.querySelector('#f-en').value, null, 12);
        found.innerHTML = res.length ? res.map((r, i) => `
          <button class="pick" data-i="${i}">
            <div class="img">${r.image ? `<img src="${esc(r.image)}" alt="">` : '🏋️'}</div>
            <div><b>${esc(r.en)}</b><small>${esc((r.muscles || []).join(', '))}</small></div>
          </button>`).join('') : '<div class="muted small">Nada encontrado (ou sem internet).</div>';
        found.onclick = (e) => {
          const b = e.target.closest('[data-i]'); if (!b) return;
          const r = res[Number(b.dataset.i)];
          image = r.image || '';
          s.querySelector('#f-img').value = image;
          s.querySelector('#f-en').value = r.en;
          if (!s.querySelector('#f-name').value) s.querySelector('#f-name').value = r.en;
          const guess = Object.entries(GROUP_TO_DB).find(([, ms]) => (r.muscles || []).some((m) => ms.includes(m)));
          if (guess) s.querySelector('#f-group').value = guess[0];
          toast('Foto selecionada');
        };
        void g;
      };
      s.querySelector('#ok').onclick = () => {
        const name = s.querySelector('#f-name').value.trim();
        if (!name) { toast('Dê um nome ao exercício'); return; }
        addCustomExercise({
          name,
          group: s.querySelector('#f-group').value,
          equip: s.querySelector('#f-equip').value.trim() || '—',
          foco: s.querySelector('#f-foco').value.trim(),
          en: s.querySelector('#f-en').value.trim(),
          image: s.querySelector('#f-img').value.trim() || image,
        });
        closeSheet(); toast('Exercício criado');
      };
    },
  });
}

// =====================================================
// CRONOGRAMAS
// =====================================================
function renderPlans() {
  const active = activePlan();
  view.innerHTML = `
    <h2>Cronogramas</h2>
    ${state.plans.map((p) => `
      <div class="card" data-id="${esc(p.id)}">
        <div class="row">
          <div class="grow"><b>${esc(p.name)}</b>${p.id === active.id ? ' <span class="badge hot">ativo</span>' : ''}
            <div class="muted small">${Object.values(p.days).map((d) => esc(d.title)).join(' • ')}</div></div>
        </div>
        <div class="actions" style="margin-top:10px">
          ${p.id === active.id ? '' : '<button class="btn primary" data-act="use">Usar</button>'}
          <button class="btn" data-act="rename">Renomear</button>
          <button class="btn" data-act="dup">Duplicar</button>
          ${state.plans.length > 1 ? '<button class="btn danger" data-act="del">Excluir</button>' : ''}
        </div>
      </div>`).join('')}
    <div class="row">
      <button class="btn primary grow" id="blank">+ Novo em branco</button>
      <button class="btn grow" id="dup-active">+ Copiar do ativo</button>
    </div>
    <div style="margin-top:10px"><button class="btn ghost danger" id="reset">Restaurar cronograma padrão Titan</button></div>
    <p class="muted small">Dica: crie um cronograma novo, escolha os grupos de cada dia e monte tudo pela Biblioteca. Você pode alternar entre cronogramas quando quiser.</p>
  `;
  view.onclick = (e) => {
    const b = e.target.closest('[data-act]');
    const card = e.target.closest('[data-id]');
    if (b && card) {
      const id = card.dataset.id;
      const p = state.plans.find((x) => x.id === id);
      const act = b.dataset.act;
      if (act === 'use') { setActivePlan(id); toast('Cronograma ativo'); }
      if (act === 'rename') { const n = prompt('Novo nome:', p.name); if (n && n.trim()) { p.name = n.trim(); save(); } }
      if (act === 'dup') { addPlan(clonePlan(p, p.name + ' (cópia)')); toast('Duplicado'); }
      if (act === 'del' && confirm('Excluir este cronograma?')) deletePlan(id);
    }
  };
  $('#blank').onclick = () => { const n = prompt('Nome do novo cronograma:', 'Meu cronograma'); if (n) { addPlan(blankPlan(n.trim() || 'Meu cronograma')); ui.tab = 'semana'; syncTabs(); render(); toast('Monte os dias na aba Semana'); } };
  $('#dup-active').onclick = () => { const p = activePlan(); addPlan(clonePlan(p, p.name + ' (cópia)')); toast('Copiado e ativado'); };
  $('#reset').onclick = () => { if (confirm('Recriar o cronograma padrão? (substitui o padrão atual; seus outros cronogramas ficam)')) { resetDefaultPlan(); toast('Padrão restaurado'); } };
}

function syncTabs() {
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === ui.tab));
}

// =====================================================
// CONTA / BACKUP
// =====================================================
function renderAccount() {
  const st = getStatus();
  view.innerHTML = `
    <h2>Conta e nuvem</h2>
    <div class="card" id="fb"></div>
    <div class="card" id="inst"></div>
    <h2>Backup manual</h2>
    <div class="card">
      <div class="row">
        <button class="btn grow" id="exp">⬇ Exportar JSON</button>
        <button class="btn grow" id="imp">⬆ Importar JSON</button>
      </div>
      <p class="muted small">Exporta tudo: cronogramas, exercícios personalizados e histórico de cargas.</p>
    </div>
    <p class="muted small">Fotos: free-exercise-db (domínio público).</p>
  `;
  const paint = (s) => {
    const box = $('#fb'); if (!box) return;
    if (!s.configured) {
      box.innerHTML = `<b>Modo local</b><p class="muted small">${esc(s.message || '')}</p><p class="small">Seus dados ficam salvos neste navegador. Para sincronizar entre aparelhos, siga o README (seção Firebase).</p>`;
    } else if (!s.user) {
      box.innerHTML = `<b>Firebase conectado</b><p class="muted small">${esc(s.message)}</p><button class="btn primary big" id="login">Entrar com Google</button>`;
      $('#login').onclick = signIn;
    } else {
      box.innerHTML = `<div class="row">${s.user.photo ? `<img src="${esc(s.user.photo)}" width="40" height="40" style="border-radius:50%" alt="">` : ''}<div class="grow"><b>${esc(s.user.name || 'Conta')}</b><div class="muted small">${esc(s.user.email || '')}</div></div><button class="btn" id="logout">Sair</button></div><p class="muted small">${esc(s.message)}</p>`;
      $('#logout').onclick = signOutUser;
    }
  };
  paint(st);
  const paintInstall = () => {
    const box = $('#inst'); if (!box) return;
    if (isStandalone()) { box.innerHTML = '<b>📲 App instalado</b><p class="muted small">Você está usando o Titan como aplicativo. Funciona sem internet.</p>'; return; }
    if (canInstall()) { box.innerHTML = '<b>📲 Instalar no celular</b><p class="muted small">Ícone na tela inicial, tela cheia e uso offline.</p><button class="btn primary big" id="do-inst">Instalar app</button>'; $('#do-inst').onclick = promptInstall; return; }
    box.innerHTML = '<b>📲 Instalar no celular</b><p class="muted small">' + (isIOS()
      ? 'No iPhone (Safari): toque em Compartilhar e depois em “Adicionar à Tela de Início”.'
      : 'No Android (Chrome): menu ⋮ → “Instalar app” (ou “Adicionar à tela inicial”).') + '</p>';
  };
  paintInstall();
  const offInst = onInstallChange(() => { if (ui.tab === 'conta') paintInstall(); else offInst(); });
  const off = onStatus((s) => { if (ui.tab === 'conta') paint(s); else off(); });

  $('#exp').onclick = () => {
    const blob = new Blob([JSON.stringify(snapshot(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `treino-titan-${todayKey()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $('#imp').onclick = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'application/json';
    inp.onchange = async () => {
      try {
        const data = JSON.parse(await inp.files[0].text());
        if (!data.plans || !data.plans.length) throw new Error('arquivo inválido');
        if (confirm('Substituir seus dados atuais pelo arquivo?')) { replaceAll(data); toast('Importado'); }
      } catch (e) { toast('Erro: ' + e.message); }
    };
    inp.click();
  };
}

function newCycle() {
  const plan = activePlan();
  const base = plan.name.replace(/ • ciclo \d+$/, '');
  const n = Number(plan.name.match(/ciclo (\d+)$/)?.[1] || 1);
  if (!confirm('Gerar o próximo ciclo? Os exercícios fixos (📌) continuam e os demais são trocados por outros do mesmo grupo. O ciclo atual fica salvo em Planos.')) return;
  closeSheet();
  const np = rotatePlan(plan, `${base} • ciclo ${n + 1}`);
  const changed = np.rotatedCount;
  delete np.rotatedCount;
  addPlan(np);
  ui.tab = 'semana'; syncTabs(); render();
  toast(`Novo ciclo criado: ${changed} exercícios trocados`);
}

function cycleSheet() {
  const plan = activePlan();
  const ci = cycleInfo(plan);
  openSheet(`
    <div class="bar"><h3>Ciclo do cronograma</h3><button data-close>✕</button></div>
    <p class="muted small">Início ${dBR(ci.start)} • termina em ${dBR(ci.end)} (${ci.remaining > 0 ? 'faltam ' + ci.remaining + ' dias' : 'concluído'}).</p>
    <div class="row">
      <div class="grow"><label>Duração (meses)</label><input id="c-m" type="number" min="1" max="12" value="${plan.cycleMonths}"></div>
      <div class="grow"><label>Início</label><input id="c-s" type="date" value="${esc(plan.cycleStart)}"></div>
      <div class="grow"><label>Meta (treinos/semana)</label><input id="c-g" type="number" min="1" max="7" value="${state.weeklyGoal}"></div>
    </div>
    <p class="muted small">Ao gerar um novo ciclo, os exercícios fixos (📌) continuam e os demais são trocados por outros do mesmo grupo (composto por composto, isolador por isolador), sem repetir os do ciclo atual quando houver opção.</p>
    <div class="row" style="margin-top:12px">
      <button class="btn grow" id="rot">🔄 Gerar novo ciclo agora</button>
      <button class="btn primary grow" id="ok">Salvar</button>
    </div>
  `, {
    onMount: (s) => {
      s.querySelector('#ok').onclick = () => {
        plan.cycleMonths = Math.min(12, Math.max(1, Number(s.querySelector('#c-m').value) || 6));
        plan.cycleStart = s.querySelector('#c-s').value || plan.cycleStart;
        state.weeklyGoal = Math.min(7, Math.max(1, Number(s.querySelector('#c-g').value) || 6));
        save(); closeSheet();
      };
      s.querySelector('#rot').onclick = () => newCycle();
    },
  });
}

// =====================================================
// MODO TREINO — grafo: bolinha central (Iniciar/Finalizar) + um nó por exercício, em qualquer ordem
// =====================================================
function beep(freq = 880, ms = 160) {
  try {
    const C = window.AudioContext || window.webkitAudioContext;
    const ctx = new C();
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(0.2, ctx.currentTime);
    o.start(); o.stop(ctx.currentTime + ms / 1000);
    setTimeout(() => ctx.close(), ms + 100);
  } catch (e) { /* sem áudio */ }
}

let run = null; // { dayKey, title, items, done:{i:n}, last:{i:{kg,reps}}, cur:null|i, startedAt, rest:null|{i,endAt,total,extra}, timer }
let wakeLock = null;

const fmtClock = (sec) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const isCardio = (it) => /min/i.test(it.reps);
const setsDone = (i) => run.done[i] || 0;
const exComplete = (i) => setsDone(i) >= run.items[i].sets;

async function startWorkout() {
  const plan = activePlan();
  const day = plan.days[ui.day];
  const items = day.items.filter((it) => getExercise(it.exId));
  if (!items.length) return;
  run = { dayKey: ui.day, title: day.title, items, done: {}, vals: {}, touched: {}, sel: {}, cur: null, startedAt: null, rest: null, lastBeep: null, timer: null };
  run.timer = setInterval(tickRun, 250);
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (e) { /* ignora */ }
  drawRun();
}

function stopRun() {
  if (run?.timer) clearInterval(run.timer);
  run = null;
  try { wakeLock?.release(); } catch (e) { /* ignora */ }
  wakeLock = null;
  closeSheet();
}

function beginIfNeeded() {
  if (!run.startedAt) run.startedAt = Date.now();
}

// Abre a folha em tela cheia; o toque no fundo não fecha o treino por engano
function runSheet(html, onMount) {
  openSheet(html, {
    full: true,
    onMount: (s) => {
      modal.onclick = null;
      s.querySelector('[data-close]').onclick = confirmQuit;
      onMount(s);
      syncRestUI();
    },
  });
}

function drawRun() {
  if (!run) return;
  if (run.cur === null) drawHub(); else drawExercise();
}

const restChipHTML = `<div class="restchip" id="chip" hidden>⏱ Descanso <b id="chip-clock">0:00</b> <button class="btn" id="chip-skip">pular</button></div>`;

function totals() {
  let sets = 0, done = 0, ex = 0;
  run.items.forEach((it, i) => { sets += it.sets; done += Math.min(setsDone(i), it.sets); if (exComplete(i)) ex += 1; });
  return { sets, done, ex, n: run.items.length, pct: sets ? Math.round((done / sets) * 100) : 0 };
}

function drawHub() {
  const n = run.items.length;
  const R = n > 9 ? 37 : 35;
  const size = n > 10 ? 15 : n > 7 ? 17 : 19;
  const lw = n > 9 ? 58 : 82;
  const t = totals();
  const spokes = [];
  const nodes = run.items.map((it, i) => {
    const ex = getExercise(it.exId);
    const ang = -Math.PI / 2 + (2 * Math.PI * i) / n;
    const x = (50 + R * Math.cos(ang)).toFixed(2), y = (50 + R * Math.sin(ang)).toFixed(2);
    const d = setsDone(i);
    const st = d >= it.sets ? 'done' : d > 0 ? 'part' : '';
    spokes.push(`<line x1="50" y1="50" x2="${x}" y2="${y}" class="spoke ${st}"/>`);
    const src = imageFor(ex);
    const icon = GROUPS[ex.group]?.icon || '🏋️';
    const face = src ? `<img src="${esc(src)}" alt="" loading="lazy" onerror="this.parentNode.textContent='${icon}'">` : icon;
    return `<button class="node ${st}" data-i="${i}" style="left:${x}%;top:${y}%;width:${size}%;--p:${Math.round((Math.min(d, it.sets) / it.sets) * 360)}deg" aria-label="${esc(ex.name)}">
      <span class="ni">${face}</span><span class="num">${i + 1}</span>${st === 'done' ? '<span class="ck">✓</span>' : ''}
      <span class="lbl">${esc(ex.name)}</span></button>`;
  }).join('');

  // Pizza central: uma fatia por exercício (alinhada à bolinha dele). Laranja = pendente, verde = concluído.
  const started = !!run.startedAt;
  const step = 360 / n, gap = n > 1 ? 2.5 : 0;
  const stops = run.items.map((_, i) => {
    const a0 = i * step, b0 = (i + 1) * step;
    const col = exComplete(i) ? 'var(--ok)' : 'var(--accent)';
    return n > 1 ? `var(--bg) ${a0}deg ${a0 + gap}deg, ${col} ${a0 + gap}deg ${b0}deg` : `${col} 0deg 360deg`;
  }).join(', ');
  const pie = `conic-gradient(from ${-step / 2}deg, ${stops})`;
  const allDone = t.ex === n;
  const core = `<button class="core ${started ? 'fin' : ''} ${allDone ? 'all' : ''}" id="core" style="background:${pie}" aria-label="${started ? 'Finalizar treino' : 'Iniciar treino'}">
    <span class="core-in">${started
      ? `<span>Finalizar</span><small id="core-clock">${fmtClock(Math.floor((Date.now() - run.startedAt) / 1000))}</small>`
      : `<span>▶ Iniciar</span><small>${n} exercícios</small>`}</span></button>`;

  runSheet(`
    <div class="bar"><h3>${esc(run.title)}</h3><button data-close>✕</button></div>
    <div class="progress"><i style="width:${t.pct}%"></i></div>
    <div class="muted small" style="text-align:center">${t.ex}/${t.n} exercícios • ${t.done}/${t.sets} séries</div>
    ${restChipHTML}
    <div class="hub ${n > 8 ? 'dense' : ''}" style="--lw:${lw}px">
      <svg class="spokes" viewBox="0 0 100 100" preserveAspectRatio="none">${spokes.join('')}</svg>
      ${nodes}
      ${core}
    </div>
    <p class="muted small" style="text-align:center;margin:18px 0 0">Toque em uma bolinha para treinar aquele exercício — a ordem é livre.</p>
  `, (s) => {
    s.querySelector('#core').onclick = () => {
      if (!run.startedAt) { run.startedAt = Date.now(); beep(880, 120); drawRun(); }
      else confirmFinish();
    };
    s.querySelectorAll('.node').forEach((b) => {
      b.onclick = () => { beginIfNeeded(); run.cur = Number(b.dataset.i); drawRun(); };
    });
  });
}

function exImagesHTML(ex) {
  const a = imageFor(ex), b = secondImageFor(ex);
  const icon = GROUPS[ex.group]?.icon || '🏋️';
  if (!a) return `<div class="detail-img">${icon}</div>`;
  const one = (src) => `<div class="detail-img zoomable"><img src="${esc(src)}" alt="" onerror="this.parentNode.textContent='${icon}'"></div>`;
  return `<div class="${b ? 'imgs2' : ''}" id="exImgs">${one(a)}${b ? one(b) : ''}</div>${b ? '<div class="muted small" style="text-align:center;margin-top:4px">Toque numa imagem para ampliar</div>' : ''}`;
}

// Valores (kg/reps) por série; começam com o que já foi registrado hoje para este exercício
function runVals(i) {
  if (!run.vals[i]) {
    const it = run.items[i];
    const today = state.logs[todayKey()]?.sets?.[it.exId] || [];
    run.vals[i] = Array.from({ length: it.sets }, (_, k) => (today[k] ? { kg: String(today[k].kg ?? ''), reps: String(today[k].reps ?? '') } : null));
    run.touched[i] = run.vals[i].map((v) => !!v);
  }
  return run.vals[i];
}

function commitSet(i, k) {
  const it = run.items[i];
  if (isCardio(it)) return;
  const v = runVals(i)[k];
  if (v && (v.kg || v.reps)) logSet(it.exId, k, v.kg || '0', v.reps || '', run.dayKey);
}

function drawExercise() {
  const i = run.cur;
  const it = run.items[i];
  const ex = getExercise(it.exId);
  const n = run.items.length;
  const complete = exComplete(i);
  const cardio = isCardio(it);
  const t = totals();
  const hist = lastLog(it.exId);
  const vals = runVals(i);
  const multi = it.sets > 1;
  const startPage = Math.min(it.sets - 1, run.sel[i] ?? (complete ? it.sets - 1 : setsDone(i)));

  // valor sugerido para cada série: o que foi digitado nela, senão o da série anterior, senão a última carga
  const valueAt = (k) => vals[k] || (k > 0 ? valueAt(k - 1) : null) || (hist ? { kg: hist.kg, reps: hist.reps } : null);

  const pages = Array.from({ length: it.sets }, (_, k) => {
    const v = valueAt(k) || { kg: '', reps: '' };
    const lastPage = k === it.sets - 1;
    const inputs = cardio
      ? `<p class="muted" style="text-align:center">Cardio: faça ${esc(it.reps)} em ritmo leve/moderado.</p>`
      : `<div class="setrow">
          <div><label>Carga (kg)</label><input class="in-kg" type="number" inputmode="decimal" step="0.5" value="${esc(v.kg)}"></div>
          <div><label>Reps</label><input class="in-reps" type="number" inputmode="numeric" value="${esc(v.reps)}"></div>
        </div>`;
    const nav = multi
      ? `<div class="row" style="justify-content:center;margin:6px 0">${k > 0 ? '<button class="btn ghost" data-prevset>‹ Série anterior</button>' : ''}${!lastPage ? '<button class="btn" data-nextset>Próxima série ›</button>' : ''}</div>`
      : '';
    const action = lastPage
      ? (complete
        ? '<button class="btn primary big act-hub">◉ Voltar ao mapa</button>'
        : '<button class="btn primary big act-done">Série feita ✓</button><div class="muted small" style="text-align:center;margin-top:4px">conclui o exercício</div>')
      : '';
    return `<div class="sp" data-k="${k}">
      <div class="target">Série ${k + 1}/${it.sets} • ${esc(it.reps)}</div>
      ${inputs}${nav}${action}
      ${multi && !lastPage ? '<div class="swipehint">‹ deslize para o lado ›</div>' : ''}
    </div>`;
  }).join('');

  const dots = Array.from({ length: it.sets }, (_, k) => `<span class="dot" data-k="${k}"></span>`).join('');

  runSheet(`
    <div class="bar"><h3>${esc(run.title)}</h3><button data-close>✕</button></div>
    <div class="progress"><i style="width:${t.pct}%"></i></div>
    <div class="row nav">
      <button class="btn" id="prev">‹</button>
      <button class="btn grow" id="back">◉ Mapa (${i + 1}/${n})</button>
      <button class="btn" id="next">›</button>
    </div>
    ${restChipHTML}
    <div class="run">
      ${exImagesHTML(ex)}
      <div class="big-name">${esc(ex.name)}</div>
      <div class="muted small">${esc(GROUPS[ex.group]?.label || '')} • ${esc(ex.equip || '')}${ex.foco ? ' • ' + esc(ex.foco) : ''}</div>
      <div class="muted small">${it.sets} × ${esc(it.reps)}${it.rest ? ` • descanso ${it.rest}s` : ''}${hist ? ` • última: ${esc(hist.kg)}kg×${esc(hist.reps)}` : ''}</div>
      ${complete ? '<div class="done-tag">✓ Exercício concluído</div>' : ''}
      <div class="sets-dots" id="dots">${dots}</div>

      <div class="spages" id="spages">${pages}</div>
      ${complete ? '<div class="row" style="justify-content:center;margin-top:8px"><button class="btn ghost" id="reopen">↩ Reabrir exercício</button></div>' : ''}
    </div>
    <div class="restbar" id="restpanel" hidden>
      <span>⏱</span><b id="clock">0:00</b>
      <div class="rbar"><i id="rfill"></i></div>
      <button class="btn" id="plus">+15s</button>
      <button class="btn primary" id="skipRest">Pular</button>
    </div>
  `, (s) => {
    // dentro do exercício, o ✕ volta ao mapa (sair do treino é só pelo ✕ do mapa)
    s.querySelector('[data-close]').onclick = () => { run.cur = null; drawRun(); };
    const go = (k) => { run.cur = ((k % n) + n) % n; drawRun(); };
    s.querySelector('#prev').onclick = () => go(i - 1);
    s.querySelector('#next').onclick = () => go(i + 1);
    s.querySelector('#back').onclick = () => { run.cur = null; drawRun(); };

    const imgs = s.querySelector('#exImgs');
    if (imgs && imgs.classList.contains('imgs2')) {
      imgs.onclick = (e) => {
        const box = e.target.closest('.zoomable'); if (!box) return;
        if (imgs.classList.contains('zoomed')) { imgs.classList.remove('zoomed'); imgs.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); }
        else { imgs.classList.add('zoomed'); box.classList.add('on'); }
      };
    }

    s.querySelector('#plus').onclick = () => { if (run.rest) { run.rest.endAt += 15000; run.rest.extra += 15; } };
    s.querySelector('#skipRest').onclick = () => { run.rest = null; syncRestUI(); };

    // ----- carrossel de séries -----
    const track = s.querySelector('#spages');
    const dotEls = [...s.querySelectorAll('#dots .dot')];
    let curPage = startPage;
    const paintDots = () => dotEls.forEach((d, k) => {
      d.classList.toggle('done', k < setsDone(i));
      d.classList.toggle('cur', k === curPage);
    });
    const goPage = (k) => track.scrollTo({ left: k * track.clientWidth, behavior: 'smooth' });
    paintDots();
    track.scrollLeft = startPage * track.clientWidth;

    // ao passar para uma série seguinte: registra a anterior, sugere os mesmos valores e (se houver) inicia o descanso
    const onPage = (from, to) => {
      if (to > from) {
        for (let j = from; j < to; j++) commitSet(i, j);
        const v = vals[from];
        if (v && !run.touched[i][to]) {
          vals[to] = { ...v };
          const page = track.querySelector(`.sp[data-k="${to}"]`);
          if (page) { const kg = page.querySelector('.in-kg'), rp = page.querySelector('.in-reps'); if (kg) kg.value = v.kg; if (rp) rp.value = v.reps; }
        }
        if (to > setsDone(i)) run.done[i] = to;
        if (!exComplete(i) && it.rest > 0) {
          run.rest = { i, endAt: Date.now() + it.rest * 1000, total: it.rest, extra: 0 };
          run.lastBeep = null;
          syncRestUI();
        }
      }
      run.sel[i] = to;
      curPage = to;
      paintDots();
    };
    let settle = null;
    track.addEventListener('scroll', () => {
      clearTimeout(settle);
      settle = setTimeout(() => {
        const w = track.clientWidth; if (!w) return;
        const k = Math.max(0, Math.min(it.sets - 1, Math.round(track.scrollLeft / w)));
        if (k !== curPage) onPage(curPage, k);
      }, 120);
    }, { passive: true });

    s.querySelector('#dots').onclick = (e) => { const d = e.target.closest('.dot'); if (d) goPage(Number(d.dataset.k)); };

    track.addEventListener('input', (e) => {
      const page = e.target.closest('.sp'); if (!page) return;
      const k = Number(page.dataset.k);
      vals[k] = { kg: page.querySelector('.in-kg')?.value ?? '', reps: page.querySelector('.in-reps')?.value ?? '' };
      run.touched[i][k] = true;
      if (k < setsDone(i) || (complete && k < it.sets)) commitSet(i, k); // corrige uma série já passada
    });

    track.addEventListener('click', (e) => {
      const page = e.target.closest('.sp'); if (!page) return;
      const k = Number(page.dataset.k);
      if (e.target.closest('[data-nextset]')) goPage(k + 1);
      else if (e.target.closest('[data-prevset]')) goPage(k - 1);
      else if (e.target.closest('.act-hub')) { run.cur = null; drawRun(); }
      else if (e.target.closest('.act-done')) {
        for (let j = 0; j < it.sets; j++) commitSet(i, j);
        run.done[i] = it.sets;
        run.sel[i] = it.sets - 1;
        run.rest = null;
        beginIfNeeded();
        beep(1040, 160);
        toast(totals().ex === n ? 'Todos os exercícios concluídos! Toque em Finalizar 🔥' : 'Exercício concluído ✓');
        run.cur = null;
        drawRun();
      }
    });

    const reopen = s.querySelector('#reopen');
    if (reopen) reopen.onclick = () => { run.done[i] = it.sets - 1; run.sel[i] = it.sets - 1; drawRun(); };
  });
}

// Mostra/oculta o descanso (painel grande no exercício atual; faixa pequena nas outras telas)
function syncRestUI() {
  if (!run) return;
  const r = run.rest;
  const panel = $('#restpanel'), chip = $('#chip');
  const here = !!r && run.cur !== null && r.i === run.cur;
  if (panel) panel.hidden = !here;
  if (chip) chip.hidden = !r || here;
  if (r) updateRestClock();
}

function updateRestClock() {
  const r = run.rest; if (!r) return;
  const left = Math.max(0, Math.ceil((r.endAt - Date.now()) / 1000));
  const txt = fmtClock(left);
  const clock = $('#clock'), ring = $('#ring'), cc = $('#chip-clock');
  if (clock) clock.textContent = txt;
  if (cc) cc.textContent = txt;
  if (ring) ring.style.strokeDashoffset = String(540.4 * (1 - left / (r.total + r.extra)));
  const fill = $('#rfill');
  if (fill) fill.style.width = Math.round((left / (r.total + r.extra)) * 100) + '%';
  const skip = $('#chip-skip');
  if (skip && !skip.onclick) skip.onclick = () => { run.rest = null; syncRestUI(); };
}

function tickRun() {
  if (!run) return;
  if (run.startedAt) {
    const el = $('#core-clock');
    if (el) el.textContent = fmtClock(Math.floor((Date.now() - run.startedAt) / 1000));
  }
  const r = run.rest;
  if (!r) return;
  const left = Math.max(0, Math.ceil((r.endAt - Date.now()) / 1000));
  updateRestClock();
  if (left <= 3 && left > 0 && run.lastBeep !== left) { run.lastBeep = left; beep(660, 90); }
  if (left <= 0) {
    beep(1040, 350); navigator.vibrate?.([200, 100, 200]);
    run.rest = null; run.lastBeep = null;
    syncRestUI();
    toast('Descanso terminou — próxima série!');
  }
}

function confirmQuit() {
  if (confirm('Sair do treino agora? O que você registrou fica salvo, mas o dia não será marcado como concluído.')) stopRun();
}

function confirmFinish() {
  const t = totals();
  const pend = t.n - t.ex;
  if (pend > 0 && !confirm(`Faltam ${pend} exercício(s). Finalizar o treino mesmo assim?`)) return;
  finishRun();
}

function finishRun() {
  const title = run.title;
  const dk = run.dayKey;
  const t = totals();
  const secs = run.startedAt ? Math.floor((Date.now() - run.startedAt) / 1000) : 0;
  stopRun();
  setDone(dk, true);
  beep(1040, 200); setTimeout(() => beep(1320, 300), 220);
  openSheet(`
    <div class="bar"><h3>Treino concluído 🔥</h3><button data-close>✕</button></div>
    <div class="empty"><div style="font-size:56px">🏆</div>
    <p><b>${esc(title)}</b><br>${t.ex}/${t.n} exercícios • ${t.done}/${t.sets} séries${secs ? ' • ' + fmtClock(secs) : ''}<br>Cargas salvas. Na próxima vez o app já sugere o último peso.</p>
    <button class="btn primary big" data-close>Fechar</button></div>
  `);
  modal.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeSheet));
}

// =====================================================
// INÍCIO
// =====================================================
render();
loadImageIndex().then(() => { if (!run && modal.classList.contains('hidden')) render(); });
initFirebase();
