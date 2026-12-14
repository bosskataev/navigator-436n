// Навигатор квалификаций · интерфейс. Расчёт — js/engine.js, данные — data/graph.json.
import * as E from './engine.js';

const $ = (sel) => document.querySelector(sel);

// ── Мелкие помощники ─────────────────────────────────────────────────────

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// Число рядом со словом.
// plural — именительный/винительный: 1 год, 2 года, 5 лет, 21 год; дробное — «года».
// gen — родительный после «более», «около», «не меньше»: 1 года, 2 лет, 21 года; дробное — «года».
const plural = E.pluralRu;
const gen = E.genRu;
const fmtNum = (n) => String(n).replace('.', ',');
const ppWord = (n) => n + ' ' + plural(n, ['переподготовка', 'переподготовки', 'переподготовок']);
const yearsNom = (n) => fmtNum(n) + ' ' + plural(n, ['год', 'года', 'лет']);
const yearsGen = (n) => fmtNum(n) + ' ' + gen(n, 'года', 'лет');

function durationText(months) {
  if (!months) return 'без дополнительного срока';
  const y = Math.floor(months / 12);
  const m = months % 12;
  const parts = [];
  if (y) parts.push(y + ' ' + gen(y, 'года', 'лет'));
  if (m) parts.push(m + ' ' + gen(m, 'месяца', 'месяцев'));
  return 'около ' + parts.join(' ');
}
function dateRu(iso) {
  const [y, m, d] = String(iso).split('-');
  return d && m && y ? `${d}.${m}.${y}` : iso;
}
const norm = (s) => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const quoted = (s) => '«' + s + '»';
const endDot = (s) => (/[.!?:»)]$/.test(s) ? s : s + '.');
// После тире или двоеточия внутри фразы — строчная буква (кроме аббревиатур: «ПП», «СПО»).
const lowerMid = (s) => (s && /^[А-ЯЁA-Z][а-яёa-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
// Дословный фрагмент текста приказа. Если в нём есть свои кавычки «», внешние кавычки <q> не добавляются
// (иначе «…«Педиатрия»» — две закрывающие подряд), а текст внутри не меняется: фрагмент выделен фоном (.verb--frag),
// в версии для слабовидящих — рамкой слева и подписью «текст приказа» (.verb__cap).
function orderQ(t) {
  return /[«»]/.test(String(t))
    ? h('span', { class: 'verb verb--frag' }, h('span', { class: 'verb__cap' }, 'текст приказа: '), t)
    : h('q', null, t);
}
function baseLabel(key) {
  if (key === E.ANY_NODE) return 'Высшее образование по иной специальности (бакалавриат, специалитет, магистратура)';
  return cap(key);
}
const specShort = (name) => name.replace(/^\[СПО\] /, '');
const pointOf = (name) => { const s = G.specs[name]; return s.section + '.' + s.point; };

// ── Состояние ────────────────────────────────────────────────────────────

let G = null;
const state = {
  level: 'vo',
  base: null,
  baseLevel: '',
  baseYearText: '',
  residencies: [],
  pps: [],
  secondEducation: [],
  secondYearText: '',
  staj: {},
  stajText: {},
  resKind: {},
  yearText: {},
  hoursText: {},
  target: null,
  interpretation: 'A',
  allowNewResidency: true,
  newResTouched: false,
};

// ── Версия для слабовидящих ──────────────────────────────────────────────
// Подпись кнопки постоянная, состояние передаёт aria-pressed.

function initA11y() {
  const btn = $('#a11y-toggle');
  const sync = () => btn.setAttribute('aria-pressed', document.documentElement.classList.contains('a11y') ? 'true' : 'false');
  btn.addEventListener('click', () => {
    const on = document.documentElement.classList.toggle('a11y');
    try { window.localStorage.setItem('nav436-a11y', on ? '1' : '0'); } catch (e) { /* без сохранения */ }
    sync();
  });
  sync();
}

// ── Поле выбора с подсказками (комбобокс) ────────────────────────────────

// Название без «— п. I.27» / «— нет пункта в приказе».
const stripHint = (s) => s.replace(/\s*[—–-]\s*(п\.\s*[IV]+\.\d+|нет пункта в приказе)\s*$/i, '');

function createPick(container, cfg) {
  const listId = cfg.id + '-list';
  const input = h('input', {
    id: cfg.id, type: 'text', role: 'combobox', autocomplete: 'off', spellcheck: 'false',
    'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': listId,
    'aria-describedby': cfg.helpId || null, placeholder: cfg.placeholder || '',
  });
  const list = h('ul', { id: listId, class: 'pick__list', role: 'listbox', 'aria-labelledby': cfg.labelId, hidden: true });
  container.append(input, list);
  let items = [];
  let active = -1;

  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }
  function setActive(i) {
    const lis = list.querySelectorAll('[role=option]');
    lis.forEach((li, j) => li.setAttribute('aria-selected', j === i ? 'true' : 'false'));
    active = i;
    if (i >= 0 && lis[i]) {
      input.setAttribute('aria-activedescendant', lis[i].id);
      lis[i].scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  function open() {
    const q = norm(stripHint(input.value));
    const all = cfg.options();
    // Порядок: точное совпадение, начало названия, начало слова, вхождение в любом месте.
    const rank = (o) => {
      const l = norm(o.label);
      if (l === q) return 0;
      if (l.startsWith(q)) return 1;
      if (l.includes(' ' + q) || l.includes('(' + q) || l.includes('-' + q)) return 2;
      return 3;
    };
    items = q
      ? all.filter((o) => norm(o.label).includes(q) || (o.hint && norm(o.hint).includes(q)))
        .map((o, i) => [rank(o), i, o]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2])
      : all;
    items = items.slice(0, 60);
    list.replaceChildren();
    if (!items.length) {
      list.append(h('li', { class: 'pick__none', 'aria-disabled': 'true' }, 'Ничего не найдено'));
    } else {
      items.forEach((o, i) => {
        const li = h('li', { id: listId + '-' + i, role: 'option', 'aria-selected': 'false' },
          o.label, o.hint ? h('span', { class: 'pick__point' }, '— ' + o.hint) : null);
        li.addEventListener('mousedown', (ev) => ev.preventDefault());
        li.addEventListener('click', () => choose(i));
        list.append(li);
      });
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    setActive(-1);
  }
  function choose(i) {
    const o = items[i];
    if (!o) return;
    close();
    // В поле остаётся только название; пункт приказа выводится под полем (cfg.onSelect).
    input.value = cfg.keepValue ? o.label : '';
    cfg.onSelect(o.value);
  }
  // Текст поля точно совпадает с названием ровно одного варианта — выбрать его (cfg.autoExact).
  function exactMatch() {
    if (!cfg.autoExact) return;
    const q = norm(stripHint(input.value));
    if (!q) return;
    const m = cfg.options().filter((o) => norm(o.label) === q);
    if (m.length === 1 && cfg.current() !== m[0].value) cfg.onSelect(m[0].value);
  }
  input.addEventListener('input', () => {
    if (cfg.onType) cfg.onType(input.value);
    exactMatch();
    open();
  });
  input.addEventListener('focus', () => { if (cfg.openOnFocus && !input.value) open(); });
  input.addEventListener('blur', () => { exactMatch(); close(); });
  input.addEventListener('keydown', (ev) => {
    const n = items.length;
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (list.hidden) open();
      if (n) setActive(active < n - 1 ? active + 1 : 0);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (list.hidden) open();
      if (n) setActive(active > 0 ? active - 1 : n - 1);
    } else if (ev.key === 'Enter') {
      if (!list.hidden) {
        ev.preventDefault();
        if (active >= 0) choose(active);
        // Без активного варианта: точное совпадение первой подсказки, иначе единственная подсказка.
        else if (n && norm(items[0].label) === norm(stripHint(input.value))) choose(0);
        else if (n === 1) choose(0);
      }
    } else if (ev.key === 'Escape') {
      if (!list.hidden) { ev.preventDefault(); close(); }
      else if (input.value && !cfg.keepValue) input.value = '';
    }
  });
  return {
    input,
    set(text) { input.value = text; },
    disable(on) { input.disabled = on; },
  };
}

// ── Данные для полей ─────────────────────────────────────────────────────

const FIRST_BASES = ['Лечебное дело', 'Педиатрия', 'Стоматология', 'Медико-профилактическое дело', 'Фармация'];

function sectionOfLevel() { return state.level === 'spo' ? 'II' : 'I'; }

function baseOptions() {
  const spo = state.level === 'spo';
  const keys = G.baseNodes.filter((k) => (G.edu[k].level === 'среднее профессиональное') === spo);
  const first = spo ? [] : FIRST_BASES.map((p) => 'специалитет: ' + p).filter((k) => keys.includes(k));
  const rest = keys.filter((k) => !first.includes(k) && k !== E.ANY_NODE).sort((a, b) => baseLabel(a).localeCompare(baseLabel(b), 'ru'));
  return [...first, ...rest, ...(keys.includes(E.ANY_NODE) ? [E.ANY_NODE] : [])];
}

// Где в строках приказа названа специальность без своего пункта.
function mentionsOf(name) {
  const refs = new Set();
  for (const e of G.raw.edges) {
    if (e.from === name || (e.pp_in || []).includes(name) || (e.staj_in || []).includes(name)) refs.add(`п. ${e.section}.${e.point}, стр. ${e.row}`);
  }
  return [...refs];
}

function specOption(name) {
  const s = G.specs[name];
  return { value: name, label: specShort(name), hint: s.in_appendix ? 'п. ' + s.section + '.' + s.point : 'нет пункта в приказе' };
}
function specOptionsFor(section, { appendixOnly, exclude = [] }) {
  return Object.keys(G.specs)
    .filter((k) => G.specs[k].section === section && (!appendixOnly || G.specs[k].in_appendix) && !exclude.includes(k))
    .sort((a, b) => specShort(a).localeCompare(specShort(b), 'ru'))
    .map(specOption);
}

// ── Форма ────────────────────────────────────────────────────────────────

let picks = {};

// Поле с разбором и текстом ошибки: стаж, год, часы. Неверное значение в расчёт не берётся.
function textField({ id, label, value, parse, errText, onChange, width }) {
  const errId = id + '-err';
  const inp = h('input', { id, type: 'text', inputmode: 'numeric', autocomplete: 'off', spellcheck: 'false', value: value || '', class: width ? 'w-' + width : null });
  const err = h('p', { id: errId, class: 'field-error', hidden: true }, errText);
  const apply = () => {
    const n = parse(inp.value);
    const bad = Number.isNaN(n);
    inp.setAttribute('aria-invalid', bad ? 'true' : 'false');
    if (bad) inp.setAttribute('aria-describedby', errId); else inp.removeAttribute('aria-describedby');
    err.hidden = !bad;
    return n;
  };
  apply();
  inp.addEventListener('input', () => { apply(); onChange(inp.value); update(); });
  return { wrap: h('span', { class: 'chosen__staj' }, h('label', { for: id }, label), inp), err };
}

const YEAR_ERR = 'Ошибка: год окончания — четыре цифры, от ' + E.YEAR_MIN + ' до ' + E.YEAR_MAX;
const STAJ_ERR = 'Ошибка: стаж — число от 0 до ' + E.STAJ_MAX + ' лет';
const HOURS_ERR = 'Ошибка: объём — целое число часов от 1 до ' + E.HOURS_MAX;

function renderChosen(listEl, values, kind) {
  listEl.replaceChildren(...values.map((name, i) => {
    const pre = `${kind}-${i}`;
    const staj = textField({
      id: pre + '-staj', label: 'Стаж, лет (можно 3,5)', parse: E.parseYears, errText: STAJ_ERR,
      value: state.stajText[name] ?? (state.staj[name] !== undefined ? fmtNum(state.staj[name]) : ''),
      onChange: (v) => { state.stajText[name] = v; const n = E.parseYears(v); if (n === null || Number.isNaN(n)) delete state.staj[name]; else state.staj[name] = n; },
    });
    const year = textField({
      id: pre + '-year', label: 'Год окончания', parse: E.parseYear, errText: YEAR_ERR, value: state.yearText[name] || '',
      onChange: (v) => { state.yearText[name] = v; },
    });
    const parts = [h('span', { class: 'chosen__name' }, specShort(name))];
    if (kind === 'res') {
      const sid = pre + '-kind';
      const sel = h('select', { id: sid },
        h('option', { value: 'ord' }, 'ординатура'),
        h('option', { value: 'int' }, 'интернатура'));
      sel.value = state.resKind[name] || 'ord';
      sel.addEventListener('change', () => { state.resKind[name] = sel.value; update(); });
      parts.push(h('span', { class: 'chosen__staj' }, h('label', { for: sid }, 'Вид подготовки'), sel));
    }
    parts.push(year.wrap, staj.wrap);
    let hours = null;
    if (kind === 'pp') {
      hours = textField({
        id: pre + '-hours', label: 'Объём, часов', parse: E.parseHours, errText: HOURS_ERR, value: state.hoursText[name] || '',
        onChange: (v) => { state.hoursText[name] = v; },
      });
      parts.push(hours.wrap);
    }
    const rm = h('button', { type: 'button', class: 'btn btn--ghost btn--small', 'aria-label': 'Убрать: ' + specShort(name) }, 'Убрать');
    rm.addEventListener('click', () => {
      const arr = kind === 'res' ? state.residencies : state.pps;
      arr.splice(arr.indexOf(name), 1);
      if (!state.residencies.includes(name) && !state.pps.includes(name)) {
        for (const o of [state.staj, state.stajText, state.yearText, state.hoursText, state.resKind]) delete o[name];
      }
      syncNewRes();
      renderLists();
      update();
      picks[kind].input.focus();
    });
    parts.push(rm, year.err, staj.err);
    if (hours) parts.push(hours.err);
    if (!G.specs[name].in_appendix) {
      const refs = mentionsOf(name);
      parts.push(h('p', { class: 'chosen__note small' }, 'Квалификационных требований к этой специальности в приложении к приказу № 436н нет. Она учитывается только там, где названа в строках: ' + (refs.length ? refs.join('; ') : 'нигде') + '.'));
    }
    return h('li', null, parts);
  }));
}

function renderLists() {
  renderChosen($('#res-chosen'), state.residencies, 'res');
  renderChosen($('#pp-chosen'), state.pps, 'pp');
}

function syncNewRes() {
  if (!state.newResTouched) state.allowNewResidency = state.residencies.length === 0;
  $('#new-res').checked = state.allowNewResidency;
}

function setTargetPoint() {
  const p = $('#target-point');
  if (state.target) {
    p.textContent = 'Пункт ' + pointOf(state.target) + ' приказа';
    p.hidden = false;
  } else {
    p.textContent = '';
    p.hidden = true;
  }
}

// Уточнение уровня для вариантов, которые объединяют несколько уровней («ВО (бакалавриат/специалитет/магистратура): …»).
function syncBaseLevel() {
  const block = $('#base-level-block');
  const sel = $('#base-level');
  const levels = state.base && G.edu[state.base] ? [...E.levelSet(G.edu[state.base].level)] : [];
  if (levels.length < 2) { block.hidden = true; state.baseLevel = ''; return; }
  sel.replaceChildren(h('option', { value: '' }, 'Не уточнён'), ...levels.map((l) => h('option', { value: l }, l)));
  if (!levels.includes(state.baseLevel)) state.baseLevel = '';
  sel.value = state.baseLevel;
  block.hidden = false;
}

function setLevel(level) {
  state.level = level;
  const sec = sectionOfLevel();
  state.residencies = sec === 'I' ? state.residencies : [];
  state.pps = state.pps.filter((p) => G.specs[p].section === sec);
  // Стаж, год, вид подготовки — только по специальностям, которые остались в списках.
  for (const o of [state.staj, state.stajText, state.yearText, state.hoursText, state.resKind]) {
    for (const k of Object.keys(o)) if (!state.residencies.includes(k) && !state.pps.includes(k)) delete o[k];
  }
  if (sec === 'II') state.secondEducation = [];
  if (state.target && G.specs[state.target].section !== sec) {
    state.target = null;
    picks.target.set('');
    setTargetPoint();
  }
  // Ординатура, новая ординатура и второе высшее есть только у раздела I.
  $('#res-block').hidden = sec === 'II';
  $('#second-block').hidden = sec === 'II';
  $('#new-res-block').hidden = sec === 'II';
  fillBase();
  fillSecond();
  syncBaseLevel();
  syncNewRes();
  renderLists();
}

function fillBase() {
  const sel = $('#base');
  const opts = baseOptions();
  sel.replaceChildren(...opts.map((k) => h('option', { value: k }, baseLabel(k))));
  if (!opts.includes(state.base)) state.base = opts[0];
  sel.value = state.base;
  sel.disabled = false;
}

function fillSecond() {
  const sel = $('#second');
  sel.replaceChildren(h('option', { value: '' }, 'Нет'), ...G.secondPrograms.map((p) => h('option', { value: p }, p)));
  sel.value = state.secondEducation[0] || '';
  sel.disabled = false;
}

// Поле года в форме (базовое образование, магистратура).
function bindYear(id, errId, stateKey) {
  const inp = $(id);
  const err = $(errId);
  err.textContent = YEAR_ERR;
  const apply = () => {
    const bad = Number.isNaN(E.parseYear(inp.value));
    inp.setAttribute('aria-invalid', bad ? 'true' : 'false');
    if (bad) inp.setAttribute('aria-describedby', inp.dataset.help + ' ' + err.id); else inp.setAttribute('aria-describedby', inp.dataset.help);
    err.hidden = !bad;
  };
  inp.addEventListener('input', () => { state[stateKey] = inp.value; apply(); update(); });
  apply();
}

function initForm() {
  picks.res = createPick(document.querySelector('[data-pick=res]'), {
    id: 'res-input', labelId: 'res-label', helpId: 'res-help', placeholder: 'Например, терапия',
    options: () => specOptionsFor('I', { appendixOnly: false, exclude: state.residencies }),
    onSelect: (v) => {
      if (!state.residencies.includes(v)) state.residencies.push(v);
      state.pps = state.pps.filter((p) => p !== v);
      syncNewRes(); renderLists(); update();
    },
  });
  picks.pp = createPick(document.querySelector('[data-pick=pp]'), {
    id: 'pp-input', labelId: 'pp-label', helpId: 'pp-help', placeholder: 'Например, кардиология',
    options: () => specOptionsFor(sectionOfLevel(), { appendixOnly: false, exclude: [...state.pps, ...state.residencies] }),
    onSelect: (v) => {
      if (!state.pps.includes(v)) state.pps.push(v);
      renderLists(); update();
    },
  });
  picks.target = createPick(document.querySelector('[data-pick=target]'), {
    id: 'target-input', labelId: 'target-label', helpId: 'target-help target-point', placeholder: 'Например, кардиология', keepValue: true,
    autoExact: true, current: () => state.target,
    options: () => specOptionsFor(sectionOfLevel(), { appendixOnly: true }),
    onSelect: (v) => { state.target = v; setTargetPoint(); update(); },
    // Любое изменение текста, которое расходится с выбранной целью, сбрасывает её.
    onType: (text) => {
      if (state.target && norm(stripHint(text)) !== norm(specShort(state.target))) {
        state.target = null;
        setTargetPoint();
        update();
      }
    },
  });

  for (const r of document.querySelectorAll('input[name=level]')) {
    r.addEventListener('change', () => { setLevel(r.value); update(); });
  }
  $('#base').addEventListener('change', (ev) => { state.base = ev.target.value; syncBaseLevel(); update(); });
  $('#base-level').addEventListener('change', (ev) => { state.baseLevel = ev.target.value; update(); });
  $('#second').addEventListener('change', (ev) => { state.secondEducation = ev.target.value ? [ev.target.value] : []; update(); });
  bindYear('#base-year', '#base-year-err', 'baseYearText');
  bindYear('#second-year', '#second-year-err', 'secondYearText');
  for (const r of document.querySelectorAll('input[name=interp]')) {
    r.addEventListener('change', () => { state.interpretation = r.value; update(); });
  }
  $('#new-res').addEventListener('change', (ev) => {
    state.allowNewResidency = ev.target.checked;
    state.newResTouched = true;
    update();
  });
  $('#form').addEventListener('submit', (ev) => ev.preventDefault());
}

const UNVERIFIED = 'сводка предложений к проекту на regulation.gov.ru, ст. 72 Федерального закона № 323-ФЗ, Порядок ДПО (приказ Минобрнауки России № 266) целиком, редакция приказа № 206н после приказа № 515н';

function initInterpretation() {
  const it = G.raw.interpretations;
  const points = new Set(G.raw.edges.filter((e) => e.kind === 'pp_after_qualification_and_staj').map((e) => e.section + '.' + e.point));
  $('#interp-text').textContent = `В ${points.size} пунктах приказа есть строки: «Высшее и дополнительное профессиональное образование, соответствующее квалификационным требованиям …, по одной из специальностей: … и стаж работы более 3 лет по одной из специальностей: … и профессиональная переподготовка по специальности …». Прямо не сказано, подходит ли сюда специальность, которую вы сами получили через переподготовку. Официальных разъяснений Минздрава России на дату проверки (14.12.2026) не найдено. Шаги, которые работают только при толковании А, помечены «требуется консультация».`;
  // Заголовки h3: блок идёт сразу после h2 «Условия расчёта» (порядок заголовков); пустые части не выводятся.
  const block = (title, part, extra) => [
    h('h3', { class: 'basis__h' }, title),
    h('p', { class: 'small' }, cap(part.rule) + '.'),
    h('ul', null, part.basis.map((b) => h('li', null, b))),
    extra || null,
    part.strength ? h('p', { class: 'small muted' }, 'Оценка оснований (оценка автора разбора, не норма и не официальное разъяснение): ' + part.strength + '.') : null,
  ].filter(Boolean);
  $('#basis-body').replaceChildren(
    ...block('Засчитывается (толкование А)', it.A),
    ...block('Не засчитывается (толкование Б)', it.B,
      h('p', { class: 'small' }, 'Письмо Минздрава России от 03.09.2026 № 16-7/4944 прочитано на агрегаторе (rulaws.ru), с официальной публикацией не сверено.')),

    h('h3', { class: 'basis__h' }, 'Не урегулировано'),
    h('ul', null, it.unresolved.map((u) => h('li', null, u)), h('li', null, 'Не проверено при разборе: ' + UNVERIFIED + '.')),
  );
}

function initFooter() {
  const o = G.raw.order;
  const op = o.official_publication;
  $('#foot').replaceChildren(
    // «Минюст России 29.05.2026, № 86713» → «зарегистрирован в Минюсте России 29.05.2026, регистрационный № 86713».
    h('p', null, o.title, ', зарегистрирован ', String(o.registered).replace(/^Минюст России /, 'в Минюсте России ').replace(/, № /, ', регистрационный № '),
      '. Действует с ', dateRu(o.in_force), ' до ', dateRu(o.valid_until), ' (п. 3 приказа).'),
    h('p', null, 'Официальная публикация (скан, ' + op.pdf_pages + ' стр.):'),
    h('p', { class: 'foot__link' }, h('a', { href: op.url, rel: 'noopener' }, op.url)),
    h('p', null, 'Текст строк прочитан ', dateRu(o.read_on), ' в справочной системе, сверен со сканом официальной публикации и приведён к её тексту и типографике; правки и прочтения записаны в данных навигатора и показаны у строк. Справочный текст:'),
    h('p', { class: 'foot__link' }, h('a', { href: o.text_source, rel: 'noopener' }, o.text_source)),
    h('p', null, 'Источники модели: приложение к приказу № 436н; состав укрупнённых групп специальностей — перечень специальностей ординатуры (приказ Минобрнауки России от 12.09.2013 № 1061, приложение № 6, ред. от 13.12.2021), в приказе № 436н состав групп не указан; сроки обучения — оценка навигатора, не норма приказа. Номер строки («стр. 3») — номер строки в пункте по порядку, нумерация навигатора.'),
    h('p', null, 'Навигатор не спрашивает и не проверяет: аккредитацию специалиста (Федеральный закон от 21.11.2011 № 323-ФЗ, ст. 69, ч. 1 — медицинская деятельность, ч. 2 — фармацевтическая); стаж на должностях; есть ли у вас повышение квалификации или иное дополнительное профессиональное образование, которого требует строка; профиль образовательной программы; требование пункта о повышении квалификации по специальности (столбец «Повышение квалификации по специальности»: «… не реже одного раза в 5 лет в течение всей трудовой деятельности»); несколько документов об образовании одновременно. Вопросы, которые приказ оставляет открытыми, и основание каждого — в блоке «Требуется консультация» результата.'),
  );
}

// ── Результат ────────────────────────────────────────────────────────────

function currentInput(extra = {}) {
  const residencyInfo = {};
  for (const r of state.residencies) residencyInfo[r] = { kind: state.resKind[r] || 'ord', year: E.parseYear(state.yearText[r]) };
  const ppInfo = {};
  for (const p of state.pps) ppInfo[p] = { year: E.parseYear(state.yearText[p]), hours: E.parseHours(state.hoursText[p]) };
  const num = (v) => (Number.isNaN(v) ? null : v);
  for (const r of Object.values(residencyInfo)) r.year = num(r.year);
  for (const p of Object.values(ppInfo)) { p.year = num(p.year); p.hours = num(p.hours); }
  return {
    base: state.base, baseLevel: state.baseLevel || null, baseYear: num(E.parseYear(state.baseYearText)),
    residencies: state.residencies, residencyInfo, pps: state.pps, ppInfo, staj: state.staj,
    secondEducation: state.secondEducation, secondYear: num(E.parseYear(state.secondYearText)),
    target: state.target, interpretation: state.interpretation,
    allowNewResidency: state.allowNewResidency, ...extra,
  };
}

const BASIS_CLASS = { literal: 'badge badge--ok', data: 'badge badge--warn', interpretation: 'badge badge--bad' };
const BASIS_SHORT = { literal: 'По тексту приказа', data: 'Не хватает данных', interpretation: 'Требуется консультация' };
const basisBadge = (b) => h('span', { class: BASIS_CLASS[b] }, BASIS_SHORT[b]);

const STATE_LABEL = {
  met: 'выполнено', todo: 'нужно сделать', unmet: 'не выполнено', data: 'нужны данные', consult: 'требуется консультация',
  deadline: 'освоить до даты', deadline_after: 'освоить после даты',
};
const STATE_CLASS = {
  met: 'mark mark--ok', todo: 'mark mark--todo', unmet: 'mark mark--bad', data: 'mark mark--warn', consult: 'mark mark--bad',
  deadline: 'mark mark--todo', deadline_after: 'mark mark--todo',
};
const EL_LABEL = {
  condDpo: 'Условие по дате освоения программы', ppDirHeld: 'Ваша переподготовка',
  base: 'Базовое образование', profile: 'Профиль образовательной программы', residency: 'Ординатура', source: 'Квалификация, от которой идёт шаг',
  ugs: 'Состав укрупнённой группы', interpA: 'Толкование строки', eduOnly: 'Квалификация только по образованию',
  qualYear: 'Год получения квалификации', training: 'Вид подготовки', second: 'Магистратура', staj: 'Стаж по специальности',
  pp: 'Профессиональная переподготовка', ppDirection: 'Переподготовка по направлению профессиональной деятельности', ppHours: 'Объём переподготовки',
  dpo: 'Дополнительное профессиональное образование', posStaj: 'Стаж на должностях', residency2: 'Вторая ординатура',
  cond: 'Условие по дате освоения программы', positions: 'Должности строки', specUntil: 'Срок сохранения специальности',
  qualRow: 'Ваша квалификация по строкам её пункта', condDpoYear: 'Год окончания базового образования',
};

// «Требуется консультация» уже сказано меткой или заголовком — из текста причины убирается, чтобы не повторять.
function noConsult(t) {
  return String(t)
    .replace(/\s*(?:—|–|:|,)\s*требуется консультация(?=[.;)]|$)/g, '')
    .replace(/\s*Требуется консультация\.?/g, '')
    .replace(/\s+\./g, '.').replace(/\.\./g, '.').trim();
}

// Ссылки на строки приказа, которые называет пояснение элемента (своя квалификация выполняет п. X, стр. N; строки
// своего пункта, которые решают недостающие сведения): страница официальной публикации и текст строки.
function rowRefLinks(refs) {
  if (!refs || !refs.length) return null;
  const op = G.raw.order.official_publication;
  return h('span', { class: 'check__refs' },
    refs.map((r, i) => [i ? '; ' : ' ', h('a', { href: r.pages.length ? op.pdf + '#page=' + r.pages[0] : op.url, rel: 'noopener', title: 'Официальная публикация приказа' },
      'п. ' + r.section + '.' + r.point + ', стр. ' + r.row), r.pages.length ? h('span', { class: 'muted' }, ' (стр. PDF ' + r.pages.join(', ') + ')') : null]),
    h('details', null, h('summary', null, h('span', null, refs.length === 1 ? 'Текст строки' : 'Текст строк')),
      refs.map((r) => h('blockquote', { class: 'quote' }, refs.length > 1 ? 'Стр. ' + r.row + ': ' : '', r.text))));
}

function checkItem(c) {
  const label = EL_LABEL[c.el] || c.el;
  const text = c.text && c.el !== 'specUntil' ? c.text : null;
  const long = text && text.length > 260;
  const note = c.note ? (c.state === 'consult' ? noConsult(c.note) : c.note) : null;
  const refs = E.partsOf(c).flatMap((x) => x.refRows || []);
  return h('li', { class: 'check' },
    h('span', { class: c.notYet ? 'mark mark--todo' : STATE_CLASS[c.state] || 'mark' }, c.notYet ? 'после окончания' : STATE_LABEL[c.state] || c.state),
    ' ', h('strong', null, label),
    text && !long ? [': ', orderQ(text)] : null,
    note ? h('span', { class: 'check__note' }, ' — ' + lowerMid(note)) : null,
    refs.length ? rowRefLinks(refs) : null,
    long ? h('details', null, h('summary', null, h('span', null, 'Дословно')), h('p', { class: 'quote' }, text)) : null);
}

// Ссылка «Основание»: строка пункта, страница официальной публикации, если она сопоставлена.
function basisLink(section, point, row, pages) {
  const op = G.raw.order.official_publication;
  const ref = `приказ № 436н, п. ${section}.${point}, стр. ${row}`;
  const href = pages && pages.length ? op.pdf + '#page=' + pages[0] : op.url;
  return h('p', { class: 'step__ref' },
    'Основание: ', h('a', { href, rel: 'noopener', title: 'Официальная публикация приказа' }, ref),
    pages && pages.length ? h('span', { class: 'muted' }, ' (официальная публикация, стр. PDF ' + pages.join(', ') + ')') : h('span', { class: 'muted' }, ' (страница официальной публикации не сопоставлена — ссылка на документ целиком)'));
}

// Прочтения текста (parse_notes) по местам: places — [{sec, point, rows?, positions?}] (README N30).
// pred выбирает место: строки пункта, должности пункта или сам пункт (повышение квалификации, название).
function notesAt(sec, point, pred) {
  return (G.raw.parse_notes || []).filter((n) => (n.places || []).some((p) => p.sec === sec && p.point === point && pred(p)));
}
const positionNotes = (sec, point) => notesAt(sec, point, (p) => p.positions)
  .map((n) => h('p', { class: 'small' }, 'Прочтение текста должностей: ', n.reading, '.'));

// Пометки к строке: расхождение с официальной публикацией, сопоставления названий, прочтения, склейка строк.
function rowNotes(sec, point, rowNo, edgeNote) {
  const spec = Object.keys(G.specs).find((k) => G.specs[k].section === sec && G.specs[k].point === point);
  const where = `${sec}.${point} стр.${rowNo}`;
  const out = [];
  for (const d of G.raw.source_text_differences || []) {
    if (d.spec === spec && d.row === rowNo) {
      // Расхождение, которое не меняет прочтения строки, консультацией не помечается.
      out.push(h('p', { class: 'small' }, 'Знак в тексте строки: в справочной системе ', h('span', { class: 'verb' }, d.in_graph),
        '; в официальной публикации — ', d.official, '. ', d.note));
    }
  }
  for (const r of G.resolutions.get(where) || []) {
    out.push(h('p', { class: 'small' }, 'В тексте строки написано ', h('span', { class: 'verb' }, '«' + r.source_name + (r.source_name.endsWith(', ') ? '' : '»')),
      '; навигатор сопоставил со специальностью ', quoted(r.used), ': ', r.why, '.'));
  }
  for (const n of notesAt(sec, point, (p) => (p.rows || []).includes(rowNo))) out.push(h('p', { class: 'small' }, 'Прочтение текста: ', n.reading, '.'));
  const s = G.specs[spec];
  if (s) {
    const nums = s.rows.map((r) => r.row);
    const gaps = [];
    for (let i = 1; i < Math.max(...nums); i++) if (!nums.includes(i)) gaps.push(i);
    if (gaps.length && rowNo > gaps[0]) out.push(h('p', { class: 'small' }, 'В пункте нет строки ' + gaps.join(', ') + ': требование разбито справочной системой на две строки таблицы, строки склеены; номера остальных строк сохранены.'));
  }
  if (edgeNote) out.push(h('p', { class: 'small' }, 'Пометка разбора: ' + edgeNote + '.'));
  return out;
}

// Должности строки: закрытые для приёма — дословно; должности с условием об образовании.
function positionsInfo(s, prevRestricted) {
  const out = [];
  const closed = s.positionsLimitedTo.map((p) => [p, E.closedPosition(p, G.today)]).filter((x) => x[1]);
  if (closed.length) {
    out.push(h('li', null, 'В приказе: ', closed.map(([p, c], i) => [i ? '; ' : '', orderQ(p)]),
      closed.some(([, c]) => c.closed) ? ' — приём на эту должность уже не осуществляется.' : '.'));
  }
  const node = G.edu[state.base];
  for (const p of s.positionsLimitedTo) {
    const m = p.match(/\(для лиц, имеющих среднее профессиональное образование по специальности «([^»]+)» с присвоением квалификации «([^»]+)»\)/);
    if (!m) continue;
    const own = node && E.programOf(state.base) === m[1];
    out.push(h('li', null, 'Должность ', orderQ(p), own
      ? ' — нужна присвоенная в дипломе квалификация ' + quoted(m[2]) + ': навигатор это не спрашивает, проверьте по диплому.'
      : ' — при вашем образовании (' + quoted(E.programOf(state.base)) + ') эта должность недоступна.'));
  }
  // Сокращённый перечень должностей строки (например, «Переподготовка 1296 ч»).
  const sp = G.specs[s.to];
  const union = new Set(sp.rows.flatMap((r) => r.positions));
  const rowPos = (sp.rows.find((r) => r.row === s.row) || {}).positions || [];
  if (rowPos.length && rowPos.length < union.size) {
    out.push(h('li', null, 'По этой строке приказа квалификация даёт право только на должности: ', rowPos.map((p, i) => [i ? '; ' : '', orderQ(p)]), '.'));
  }
  if (prevRestricted && s.stajRequired) {
    out.push(h('li', null, 'Стаж по специальности ' + quoted(specShort(prevRestricted.to)) + ' по строке предыдущего шага можно набрать только на должностях: ', prevRestricted.positions.map((p, i) => [i ? '; ' : '', orderQ(p)]), '.'));
  }
  return out;
}

function stepStamps(s) {
  const out = [basisBadge(s.basis)];
  if (s.kind === 'ordinatura') out.push(h('span', { class: 'badge' }, 'Ординатура'));
  else if ((s.kind === 'education_only' || s.kind === 'specialitet_only') && s.posStaj.length) out.push(h('span', { class: 'badge badge--plain' }, 'Образование и стаж на должностях'));
  else if (s.kind === 'education_only' || s.kind === 'specialitet_only') out.push(h('span', { class: 'badge badge--plain' }, 'Только образование'));
  else if (s.kind === 'ordinatura_alias') out.push(h('span', { class: 'badge' }, 'Ординатура засчитывается'));
  else if (s.kind === 'ordinatura_plus_dpo') out.push(h('span', { class: 'badge' }, 'Ординатура и ДПО'));
  else if (s.kind === 'double_ordinatura') out.push(h('span', { class: 'badge' }, 'Две ординатуры'));
  if (s.secondResidency) out.push(h('span', { class: 'badge' }, 'Новая ординатура'));
  if (s.pp) {
    const hours = s.ppHours ? ' ' + s.ppHours + ' ч' : '';
    out.push(h('span', { class: 'badge badge--info' }, (s.pp === 2 ? 'Две переподготовки' : 'Переподготовка') + hours));
  }
  if (s.ppCredited.length) out.push(h('span', { class: 'badge badge--plain' }, s.ppCredited.length === 1 ? 'Переподготовка уже есть' : 'Переподготовки уже есть'));
  if (s.stajRequired) out.push(h('span', { class: 'badge badge--plain' }, 'Стаж более ' + yearsGen(s.stajRequired)));
  if (s.needsDpo) out.push(h('span', { class: 'badge badge--plain' }, s.otherDpo.some((t) => /повышение квалификации/.test(t)) ? 'Повышение квалификации' : 'ДПО'));
  if (s.onlyA) out.push(h('span', { class: 'badge badge--warn' }, 'Только при толковании А'));
  return out;
}

function fromLabel(s) {
  if (s.fromIsBase) return baseLabel(s.from);
  let t = specShort(s.from);
  if (s.fromIsInitial) t += s.fromMethod === 'int' ? ' (ваша интернатура)' : s.fromMethod === 'ord' ? ' (ваша ординатура)' : ' (ваша переподготовка)';
  return t;
}

const STEP_BASIS = {
  literal: 'По тексту приказа: все элементы строки выполнены по введённым данным или будут выполнены на этом шаге (или после окончания обучения, которое у вас ещё идёт).',
  data: 'Не хватает данных: часть элементов строки по введённым данным не проверить (см. ниже).',
  interpretation: 'Зависит от толкования: см. элементы строки ниже.',
};

function renderStep(s, prev) {
  const prevRestricted = prev && (() => {
    const sp = G.specs[prev.to];
    const union = new Set(sp.rows.flatMap((r) => r.positions));
    const rp = (sp.rows.find((r) => r.row === prev.row) || {}).positions || [];
    return rp.length && rp.length < union.size ? { to: prev.to, positions: rp } : null;
  })();
  const pos = positionsInfo(s, prevRestricted);
  const extra = [];
  // Оговорка к названию специальности «(с 1 сентября 2027 г.)» — текст приказа, без сравнения со сроком пути.
  if (s.specNameNote) extra.push(h('li', null, 'В приказе специальность названа ', orderQ(s.specNameNote), '.'));
  if (s.kind === 'ordinatura' || s.pp || s.secondResidency || s.needsDpo) extra.push(h('li', null, 'После обучения нужна аккредитация специалиста; навигатор её не проверяет и в срок не включает.'));
  if (s.fromIsBase && s.kind === 'ordinatura') extra.push(h('li', null, 'Новая ординатура: в оценке срока — 2 года (' + E.ESTIMATE_LABEL + ').'));
  return h('li', { class: 'step' },
    h('div', { class: 'step__head' }, stepStamps(s)),
    // Стрелка — в конце строки, вместе с последним словом (неразрывный пробел перед ней); перенос — по словам (находка 6).
    h('p', { class: 'step__route' }, fromLabel(s), '\u00A0', h('span', { class: 'arrow', 'aria-hidden': 'true' }, '→'), h('span', { class: 'sr-only' }, ' — '), ' ', specShort(s.to)),
    basisLink(s.section, s.point, s.row, s.officialPages),
    h('p', { class: 'step__basis small' }, STEP_BASIS[s.basis]),
    h('ul', { class: 'checks', 'aria-label': 'Элементы строки' }, s.checks.map(checkItem)),
    pos.length || extra.length ? h('ul', { class: 'step__facts' }, pos, extra) : null,
    rowNotes(s.section, s.point, s.row, s.note),
    s.rowText ? h('details', null,
      h('summary', null, h('span', null, 'Текст строки приказа')),
      h('blockquote', { class: 'quote' }, s.rowText)) : null,
    s.positionsLimitedTo.length ? h('details', null,
      h('summary', null, h('span', null, 'Должности по этой строке (' + s.positionsLimitedTo.length + ')')),
      h('ul', { class: 'positions' }, s.positionsLimitedTo.map((p) => h('li', null, p))),
      positionNotes(s.section, s.point)) : null,
  );
}

function stajParts(p) {
  const parts = [];
  p.steps.forEach((s, i) => {
    if (s.stajRequired) parts.push('шаг ' + (i + 1) + ' — стаж работы более ' + yearsGen(s.stajRequired) + ' по одной из специальностей строки' + (s.stajMet ? ' (по введённым данным выполнено)' : ''));
    for (const ps of s.posStaj) parts.push('шаг ' + (i + 1) + ' — ' + E.posStajFull(ps) + ' на должностях (навигатор не спрашивает)');
  });
  return parts;
}

function renderPath(p, i) {
  const title = [`Путь ${i + 1}`, p.pp ? ppWord(p.pp) : 'без переподготовки', BASIS_SHORT[p.basis]].join(' · ');
  const meta = ['Шагов: ' + p.steps.length];
  const sp = stajParts(p);
  if (sp.length) meta.push('требования стажа: ' + sp.join('; '));
  // Стаж на должностях в оценку срока не входит — это сказано в самой подписи (решение R9).
  meta.push((p.posStaj.length ? 'оценка срока без стажа на должностях' : 'оценка срока') + ' (' + E.ESTIMATE_LABEL + '): ' + durationText(p.months));
  if (p.newResidency) meta.push('через новую ординатуру');
  if (p.needsDpo) meta.push('нужно также повышение квалификации или иное дополнительное профессиональное образование');
  if (p.onlyA) meta.push('построен по толкованию А');
  const steps = h('ol', { class: 'steps' }, p.steps.map((s, j) => renderStep(s, j ? p.steps[j - 1] : null)));
  return h('article', { class: 'card path' },
    h('h3', null, title),
    h('p', { class: 'path__meta' }, cap(meta.join('; ')) + '.'),
    p.basis !== 'literal' ? h('p', { class: 'path__basis small' }, 'Основание пути — самое слабое из оснований шагов: ' + (p.basis === 'data' ? 'не хватает данных.' : 'зависит от толкования.')) : null,
    // Первый путь развёрнут, у остальных шаги свёрнуты.
    i === 0 ? steps : h('details', { class: 'path__steps' }, h('summary', null, h('span', null, `Шаги пути (${p.steps.length})`)), steps));
}

const FIRST_PATHS = 5;
const MORE_PATHS = 10;

function renderPaths(res, wrap, onShown) {
  let shown = 0;
  const list = h('div', { class: 'paths__list' });
  const info = h('p', { class: 'more' });
  const btn = h('button', { type: 'button', class: 'btn btn--ghost' });
  const syncMore = () => {
    const rest = res.paths.length - shown;
    btn.hidden = rest <= 0;
    btn.textContent = 'Показать ещё ' + Math.min(MORE_PATHS, rest);
    let t = `Показано путей: ${shown} из ${res.totalFound}${res.truncated ? ' и более' : ''}.`;
    if (rest <= 0 && res.hasMore) t += ` Остальные пути не выводятся${res.truncated ? ': перебор остановлен на пределе' : ''}.`;
    info.textContent = t;
    info.hidden = res.totalFound <= FIRST_PATHS && !res.hasMore;
  };
  const add = (n) => {
    const end = Math.min(res.paths.length, shown + n);
    const first = shown;
    for (; shown < end; shown++) list.append(renderPath(res.paths[shown], shown));
    syncMore();
    if (onShown) onShown(shown);
    return list.children[first];
  };
  btn.addEventListener('click', () => {
    const firstNew = add(MORE_PATHS);
    if (firstNew) {
      const hd = firstNew.querySelector('h3');
      hd.setAttribute('tabindex', '-1');
      hd.focus();
    }
  });
  add(FIRST_PATHS);
  wrap.append(list, h('div', { class: 'more-bar' }, info, btn));
}

const STATUS_CLASS = { done: 'badge badge--ok', reachable: 'badge', unavailable: 'badge badge--plain' };

// Срок «освоить до …» и «сохраняется до …» по лучшему пути к строке — в тексте статуса (решение D5).
function deadlineText(d) {
  if (d.el === 'specUntil') return 'специальность ' + quoted(specShort(d.spec)) + ' ' + d.dateText + ', а шаг к ней по оценке навигатора закончится около ' + dateRu(d.end);
  if (d.relation === 'с') return 'специальность ' + quoted(specShort(d.spec)) + ' в приказе — ' + d.dateText + (d.late ? ', а шаг к ней по оценке навигатора закончится раньше (около ' + dateRu(d.end) + ')' : '');
  if (d.relation === 'после') return 'обучение нужно завершить после ' + d.dateText + (d.late ? ' — по оценке навигатора оно закончится раньше' : '');
  return 'обучение нужно завершить до ' + d.dateText + (d.late ? ' — по оценке навигатора не успеть (около ' + dateRu(d.end) + ')' : ' — по оценке навигатора успеть можно (около ' + dateRu(d.end) + ')');
}

function rowLabel(r) {
  if (r.status === 'done') return 'Выполнено по введённым вами данным';
  if (r.status === 'unavailable') return r.reasonText || 'Недоступно';
  // Делать ничего не нужно: строка будет выполнена после окончания обучения или нужны данные (не «Достижимо»).
  if (r.pending === 'notYet') return 'Будет выполнено после окончания обучения';
  if (r.pending === 'data') return 'Нужны данные: ' + r.pendingNeeds.join(', ');
  let t = 'Достижимо: ' + (r.minPP === 0 ? 'без переподготовки' : ppWord(r.minPP));
  if (r.path && r.path.steps.some((x) => x.newResidency)) t += ', через новую ординатуру';
  if (r.needs.includes('dpo')) t += ', нужно повышение квалификации или ДПО';
  for (const d of r.deadlines || []) t += '; ' + deadlineText(d);
  return t;
}

function stepRef(x) { return `п. ${x.section}.${x.point}, стр. ${x.row}`; }

function renderRows(res) {
  const sp = G.specs[res.target];
  const tbody = h('tbody');
  for (const r of res.rows) {
    const lack = r.status === 'reachable'
      ? r.missing.filter((_, i) => !['pp', 'dpo', 'posStaj'].includes(r.needs[i])) : [];
    const reasons = r.status !== 'unavailable' ? r.reasons : [];
    const chain = r.path && r.path.steps.length > 1 ? r.path.steps : null;
    tbody.append(h('tr', { id: 'row-' + r.row },
      h('td', { class: 'num', 'data-label': 'Строка' }, String(r.row)),
      h('td', { 'data-label': 'Требование' }, h('p', { class: 'quote' }, r.text),
        basisLink(sp.section, sp.point, r.row, r.officialPages), rowNotes(sp.section, sp.point, r.row, r.note)),
      h('td', { 'data-label': 'Статус' },
        h('span', { class: STATUS_CLASS[r.status] }, rowLabel(r)), ' ',
        r.status !== 'unavailable' || r.basis !== 'literal' ? basisBadge(r.basis) : null,
        r.status === 'unavailable' && r.cite ? h('p', { class: 'row-lack small' }, r.reason === 'interp' ? 'Пункт строки, о котором вопрос: ' : 'Невыполненный пункт строки: ', orderQ(r.cite)) : null,
        chain ? h('p', { class: 'row-lack small' }, 'Лучший путь к строке: ' + chain.map((x, i) => (i + 1) + ') ' + specShort(x.to) + ' (' + stepRef(x) + (x.newResidency ? ', новая ординатура' : '') + ')').join('; ') + '. Основание строки — основание этого пути.') : null,
        lack.length ? h('p', { class: 'row-lack small muted' }, 'Не хватает: ' + lack.join('; ') + '.') : null,
        reasons.length ? h('ul', { class: 'row-reasons small' }, reasons.map((x) => {
          // Вид причины подписывается, только если причины разные (иначе он уже сказан меткой основания).
          const mixed = reasons.some((y) => y.basis !== reasons[0].basis);
          const head = [mixed ? (x.basis === 'data' ? 'Не хватает данных' : 'Толкование') : null, x.prior ? x.where + ', шаг ' + x.step + ' пути' : null].filter(Boolean).join(', ');
          return h('li', null, head ? cap(head) + ': ' + lowerMid(noConsult(x.text)) : noConsult(x.text));
        })) : null)));
  }
  return [
    h('h3', { class: 'group-title' }, `Все строки пункта ${sp.section}.${sp.point} ${quoted(specShort(res.target))}`),
    h('p', { class: 'small muted' }, 'Номер строки — номер по порядку в пункте (нумерация навигатора; в приказе строки таблицы не пронумерованы). Статус строки — по лучшему пути, который кончается этой строкой.'),
    h('div', { class: 'table-wrap' },
      h('table', { class: 'rows-table' },
        h('thead', null, h('tr', null, h('th', { class: 'num', scope: 'col' }, 'Строка'), h('th', { scope: 'col' }, 'Требование (текст приказа)'), h('th', { scope: 'col' }, 'Статус'))),
        tbody)),
  ];
}

// Карточка цели: оговорки к названию, повышение квалификации, закрытые должности.
function targetCard(res) {
  const sp = G.specs[res.target];
  const items = [];
  for (const n of res.targetNotes) {
    // Оговорка к названию — текст приказа; успевает ли путь к дате, сказано у шага и в статусе строки (по оценке срока).
    items.push(h('li', null, 'В приказе специальность названа ', orderQ(sp.name_full), '.'));
  }
  const all = [...new Set(sp.rows.flatMap((r) => r.positions))];
  const closed = all.filter((p) => E.closedPosition(p, G.today));
  if (closed.length) {
    const allClosed = all.every((p) => { const c = E.closedPosition(p, G.today); return c && c.closed; });
    items.push(h('li', null, 'В приказе: ', closed.map((p, i) => [i ? '; ' : '', orderQ(p)]), '.',
      allClosed ? ' Приём на все должности этой специальности не осуществляется (по тексту приказа у каждой должности).' : ''));
  }
  if (sp.pk) items.push(h('li', null, 'Требование пункта к повышению квалификации: ', orderQ(sp.pk), '.'));
  for (const n of notesAt(sp.section, sp.point, (p) => !p.rows && !p.positions)) items.push(h('li', null, 'Прочтение текста: ', n.reading, '.'));
  for (const n of notesAt(sp.section, sp.point, (p) => p.positions)) items.push(h('li', null, 'Прочтение текста должностей: ', n.reading, '.'));
  return items.length ? h('div', { class: 'card target-card' }, h('h3', null, `П. ${sp.section}.${sp.point} ${quoted(specShort(res.target))}: оговорки приказа`), h('ul', { class: 'small' }, items)) : null;
}

// Без новой ординатуры: число переподготовок, основание путей и разница толкований (проверка пятого круга).
// noNew — решение без новой ординатуры при выбранном толковании, otherMin — наименьшее число без неё при другом.
function noNewText(noNew, otherMin) {
  const cur = state.interpretation;
  const other = cur === 'A' ? 'Б' : 'А';
  const curName = cur === 'A' ? 'А' : 'Б';
  const ppOrNone = (n) => (n === null ? 'пути нет' : n === 0 ? 'без переподготовки' : ppWord(n));
  if (noNew.minPP === null) {
    if (otherMin === null) return 'Без новой ординатуры пути нет ни при толковании А, ни при толковании Б.';
    return `Без новой ординатуры пути нет при толковании ${curName}; при толковании ${other} — ${ppOrNone(otherMin)}. Результат зависит от толкования — требуется консультация.`;
  }
  const minPaths = noNew.paths.filter((p) => p.pp === noNew.minPP);
  const onlyA = cur === 'A' && minPaths.length > 0 && minPaths.every((p) => p.onlyA);
  let t = `Без новой ординатуры наименьшее число переподготовок: ${noNew.minPP}`;
  if (onlyA) t += ' — только при толковании А' + (otherMin === noNew.minPP ? ' (требуется консультация)' : '');
  else if (!noNew.literalFound) t += ' — у всех таких путей есть оговорки (см. их шаги)';
  else if (noNew.literalMinPP !== noNew.minPP) t += `; без оговорок — ${noNew.literalMinPP}`;
  if (otherMin !== noNew.minPP) t += `; при толковании ${other} без новой ординатуры ${otherMin === null ? 'пути нет' : 'наименьшее число переподготовок: ' + otherMin}. Результат зависит от толкования — требуется консультация`;
  return t + '.';
}

function summaryLines(res, noNew, noNewOther) {
  const lines = [];
  const sp = G.specs[res.target];
  if (res.held) {
    const done = res.rows.filter((r) => r.status === 'done');
    const what = res.held === 'pp' ? 'переподготовку' : (state.resKind[res.target] === 'int' ? 'интернатуру' : 'ординатуру');
    let t = `Вы указали ${what} по специальности ${quoted(specShort(res.target))}. По строкам п. ${sp.section}.${sp.point} при вашем базовом образовании `;
    if (done.length) t += (done.length === 1 ? 'выполнена строка ' : 'выполнены строки ') + done.map((r) => r.row).join(', ') + ' (по тексту приказа).';
    else t += 'ни одна строка не выполнена по введённым данным; ниже — чего не хватает по каждой строке.';
    lines.push(t);
    return lines;
  }
  const K = res.minPP;
  // Наименьшее число достигается только через новую ординатуру — сказать и дать число без неё (решение R7).
  const minPaths = res.paths.filter((p) => p.pp === K);
  const viaNew = minPaths.length > 0 && minPaths.every((p) => p.newResidency);
  lines.push(`Наименьшее число переподготовок: ${K}` + (viaNew ? ' — через новую ординатуру (в оценке срока — 2 года, ' + E.ESTIMATE_LABEL + ')' : '')
    + `. Найдено путей с числом переподготовок не больше ${K + 1}: ${res.totalFound}${res.truncated ? ' и более' : ''}; остальные пути навигатор не перебирает.`);
  if (res.literalFound) {
    lines.push(`Из них без оговорок (по тексту приказа): ${res.literalFound}; наименьшее число переподготовок среди них: ${res.literalMinPP}.`);
  } else {
    lines.push('Среди найденных путей нет ни одного без оговорок: у каждого есть пункт, где не хватает данных или требуется консультация.');
  }
  if (res.blockedCount) lines.push(`Не выводятся пути, срок которых («освоить до …», «сохраняется до …») по тексту приказа и введённому стажу не соблюсти: ${res.blockedCount}.`);
  // Вывод о пути 1 — сразу после числа путей; о путях без новой ординатуры — после него.
  lines.push(`Путь 1: ${BASIS_SHORT[res.paths[0].basis].toLowerCase()}; оценка срока (${E.ESTIMATE_LABEL}): ${durationText(res.paths[0].months)}.`);
  if (noNew && viaNew) lines.push(noNewText(noNew, noNewOther) + (noNew.minPP !== null ? ' Пути — ниже, в блоке «Без новой ординатуры».' : ''));
  return lines;
}

// Откуда место в сводке: номера показанных путей, пути без новой ординатуры, строка пункта или путь к ней, другое.
function originText(sp, where, origins) {
  const out = [];
  const nums = (kind) => origins.filter((o) => o.kind === kind && o.path).map((o) => o.path).sort((a, b) => a - b);
  const pn = nums('paths');
  if (pn.length) out.push((pn.length === 1 ? 'путь ' : 'пути ') + pn.join(', '));
  const en = nums('extra');
  if (en.length) out.push('без новой ординатуры: ' + (en.length === 1 ? 'путь ' : 'пути ') + en.join(', '));
  for (const o of origins.filter((x) => x.kind === 'other')) if (!out.includes(o.label)) out.push(o.label);
  const rows = origins.filter((o) => o.kind === 'row').map((o) => o.row).sort((a, b) => a - b);
  const own = rows.filter((n) => where === `п. ${sp.section}.${sp.point}, стр. ${n}`);
  const via = rows.filter((n) => !own.includes(n));
  if (own.length) out.push('строка пункта');
  if (via.length) out.push((via.length === 1 ? 'путь к стр. ' : 'пути к стр. ') + via.join(', ') + ' пункта');
  return out.join('; ');
}

// Сводка (находки 1, 2, 4, 8 шестого круга): два блока.
// «Требуется консультация» — только вопросы, которые приказ оставляет открытыми; у каждого — основание (basisRef).
// «Не хватает данных» — что можно указать в форме и что навигатор не спрашивает (проверить по своим документам).
// given — пункты интерфейса (разница толкований, квалификация только по образованию). literalFirst — путь 1 по тексту
// приказа: блоки стоят под путями и говорят, каких путей касаются.
function consultBlocks(res, noNew, shownMain, shownNoNew, given, literalFirst) {
  const sp = G.specs[res.target];
  const anyDone = res.rows.some((r) => r.status === 'done');
  const items = E.consultationItems(G, res, { paths: shownMain, extra: noNew ? [noNew] : [], extraPaths: [shownNoNew], skipDoneRows: anyDone, items: given });
  if (!items.length) return [];
  // Каждое место — ссылка на страницу официальной публикации; у мест, которых нет в показанных путях и строках
  // (путь при другом толковании или с другой квалификацией, не показан), — ещё и текст строки (правило 4).
  const hiddenPlace = (it, w) => { const o = it.origins[w] || []; return o.length > 0 && o.every((x) => x.kind === 'other'); };
  const places = (it) => it.where.map((w, i) => [i ? '; ' : '', placeRef(w), ' (' + originText(sp, w, it.origins[w] || []) + ')']);
  const texts = (it) => it.where.filter((w) => hiddenPlace(it, w)).map(placeText).filter(Boolean);
  const refLink = (el) => {
    const r = E.CONSULT_REFS[el];
    if (!r) return null;
    const op = G.raw.order.official_publication;
    return [' ', h('a', { href: op.pdf + '#page=' + r.pages[0], rel: 'noopener' }, r.label), h('span', { class: 'muted' }, ' (официальная публикация, стр. PDF ' + r.pages.join(', ') + ')')];
  };
  const li = (it) => h('li', null, h('strong', null, places(it), '.'), texts(it), ' ', endDot(noConsult(it.text)),
    it.quote ? [' ', orderQ(it.quote), '.'] : null,
    it.basisRef ? h('span', { class: 'consult__basis' }, 'Основание: ' + it.basisRef.charAt(0).toLowerCase() + it.basisRef.slice(1), refLink(it.el)) : null);
  const part = (title, list) => (list.length ? [h('p', { class: 'consult__sub' }, title), h('ul', null, list.map(li))] : []);
  const shownP = res.held ? 0 : Math.min(shownMain, res.paths.length);
  const shownN = noNew ? Math.min(shownNoNew, noNew.paths.length) : 0;
  const by = [];
  if (shownP) by.push('показанным путям (' + shownP + ')');
  if (shownN) by.push('путям без новой ординатуры (' + shownN + ')');
  by.push('строкам пункта');
  let scope = 'Места собраны по ' + (by.length > 1 ? by.slice(0, -1).join(', ') + ' и ' + by.at(-1) : by[0]) + '.';
  if (res.paths.length > shownMain || (noNew && noNew.paths.length > shownNoNew)) scope += ' При «Показать ещё» список обновляется.';
  // Каких путей касается: путь 1 — по тексту приказа, поэтому в сводке его нет.
  let lead = null;
  if (literalFirst) {
    const pn = [...new Set(items.flatMap((it) => Object.values(it.origins).flat()).filter((o) => o.kind === 'paths').map((o) => o.path))].sort((a, b) => a - b);
    const other = items.some((it) => Object.values(it.origins).flat().some((o) => o.kind !== 'paths'));
    lead = 'Путь 1 — по тексту приказа. ' + (pn.length
      ? 'Сказанное ниже касается только ' + (pn.length === 1 ? 'пути ' : 'путей ') + pn.join(', ') + (other ? ' и мест, указанных у пунктов' : '') + '.'
      : 'Сказанное ниже не касается показанных путей: места указаны у каждого пункта.');
  }
  const consult = items.filter((it) => it.basis === 'interpretation');
  const data = items.filter((it) => it.basis === 'data');
  const out = [];
  if (consult.length) {
    out.push(h('div', { class: 'note consult', role: 'note' },
      h('p', null, h('strong', null, anyDone && res.held ? 'Требуется консультация по другим строкам пункта' : 'Требуется консультация')),
      lead ? h('p', { class: 'small' }, lead) : null,
      h('p', { class: 'small' }, 'Только вопросы, которые приказ оставляет открытыми; у каждого — основание.'),
      h('ul', null, consult.map(li))));
  }
  if (data.length) {
    out.push(h('div', { class: 'note note--data consult', role: 'note' },
      h('p', null, h('strong', null, anyDone && res.held ? 'Не хватает данных по другим строкам пункта' : 'Не хватает данных')),
      lead && !consult.length ? h('p', { class: 'small' }, lead) : null,
      part('Можно указать в форме', data.filter((it) => it.fix === 'form')),
      part('Навигатор это не спрашивает — проверьте по своим документам', data.filter((it) => it.fix !== 'form'))));
  }
  out.push(h('p', { class: 'small muted consult__scope' }, scope));
  return out;
}

// Место «п. I.27, стр. 3» в сводке: строки приказа по месту и ссылка на страницу официальной публикации.
function placeRows(where) {
  const m = String(where).match(/^п\. (I{1,2})\.(\d+)(?:, стр\. (\d+))?$/);
  const spec = m && Object.keys(G.specs).find((k) => G.specs[k].section === m[1] && G.specs[k].point === Number(m[2]) && G.specs[k].in_appendix);
  if (!spec) return null;
  const rows = m[3] ? G.specs[spec].rows.filter((r) => r.row === Number(m[3])) : G.specs[spec].rows;
  return { rows, one: !!m[3], pages: [...new Set(rows.flatMap((r) => r.official_pdf_pages || []))].sort((a, b) => a - b) };
}
function placeRef(where) {
  const p = placeRows(where);
  if (!p) return cap(where);
  const op = G.raw.order.official_publication;
  return h('span', null,
    h('a', { href: p.pages.length ? op.pdf + '#page=' + p.pages[0] : op.url, rel: 'noopener', title: 'Официальная публикация приказа' }, cap(where)),
    p.pages.length ? h('span', { class: 'muted' }, ' (стр. PDF ' + p.pages.join(', ') + ')') : null);
}
// Текст строки места, которого нет в показанных путях и строках (путь при другом толковании, не показан).
function placeText(where) {
  const p = placeRows(where);
  if (!p || !p.one || !p.rows[0]) return null;
  return h('details', { class: 'place__text' }, h('summary', null, h('span', null, 'Текст строки: ' + where)), h('blockquote', { class: 'quote' }, p.rows[0].text));
}

// Места шагов пути, где сработал вопрос (el) — для пунктов сводки, которые приходят не из показанных путей.
function stepPlaces(path, pred) {
  if (!path) return [];
  return [...new Set(path.steps.filter((s) => s.checks.flatMap(E.partsOf).some(pred)).map((s) => `п. ${s.section}.${s.point}, стр. ${s.row}`))];
}

function update() {
  if (!G) return;
  const summary = $('#summary');
  const out = $('#result');
  const assume = $('#assume');
  out.replaceChildren();
  if (!state.base) {
    summary.replaceChildren(h('p', null, 'Выберите базовое образование.'));
    assume.hidden = true;
    return;
  }
  if (!state.target) {
    summary.replaceChildren(h('p', null, 'Выберите целевую специальность.'));
    assume.hidden = true;
    return;
  }
  const res = E.solve(G, currentInput());
  const otherInterp = state.interpretation === 'A' ? 'B' : 'A';
  // Сравнения — по путям, которые можно пройти (сроки по тексту приказа учтены: E.feasibleMinPP).
  const otherMin = E.feasibleMinPP(G, currentInput({ interpretation: otherInterp }));
  const interpName = { A: 'засчитывается', B: 'не засчитывается' };
  const noNew = !res.held && res.minPP !== null && state.allowNewResidency && res.paths.some((p) => p.newResidency)
    ? E.solve(G, currentInput({ allowNewResidency: false })) : null;
  // Без новой ординатуры при другом толковании: результат блока может зависеть от толкования (проверка пятого круга).
  const noNewOther = noNew ? E.feasibleMinPP(G, currentInput({ allowNewResidency: false, interpretation: otherInterp })) : null;
  const showNoNew = noNew && noNew.minPP !== null && noNew.minPP !== res.minPP;

  out.append(h('p', { class: 'note note--info accred' }, 'Право на осуществление медицинской деятельности (Федеральный закон от 21.11.2011 № 323-ФЗ, ст. 69, ч. 1) и фармацевтической деятельности (там же, ч. 2) имеют лица, прошедшие также аккредитацию специалиста; навигатор её не проверяет.'));
  const tc = targetCard(res);
  if (tc) out.append(tc);

  // Разница толкований: результат зависит от толкования — требуется консультация (при А и при Б, решение R3).
  const interpNote = !res.held && otherMin !== res.minPP && (res.minPP !== null || otherMin !== null)
    ? `При толковании «${interpName[otherInterp]}» ` + (otherMin === null ? 'пути нет' : `наименьшее число переподготовок: ${otherMin}`)
      + '. Результат зависит от толкования: какое верно, приказ прямо не говорит — требуется консультация.'
    : null;

  // Пункты сводки, которых нет в показанных путях (находки 2 и 12): разница толкований при Б (пути при А не показаны)
  // и квалификация только по базовому образованию. У каждого — места по пути 1 соответствующего расчёта.
  const given = [];
  const ppOrNone = (n) => (n === null ? 'пути нет' : n === 0 ? 'без переподготовки' : ppWord(n));
  const fallback = [`п. ${pointOf(state.target)}`];
  const interpDiff = (inpA, curMin, aMin, label, prefix) => {
    const pA = E.solve(G, inpA, { limit: 1 }).paths[0];
    const where = stepPlaces(pA, (c) => c.el === 'interpA');
    given.push({ basis: 'interpretation', el: 'interpDiff', basisRef: E.CONSULT_BASIS.interpDiff, where: where.length ? where : fallback,
      origin: { kind: 'other', label }, text: prefix + 'при толковании Б — ' + ppOrNone(curMin) + ', при толковании А — ' + ppOrNone(aMin) + '. Какое толкование верно, приказ прямо не говорит.' });
  };
  if (state.interpretation === 'B' && !res.held) {
    if (otherMin !== res.minPP && otherMin !== null) interpDiff(currentInput({ interpretation: 'A' }), res.minPP, otherMin, 'путь 1 при толковании А, не показан', 'Наименьшее число переподготовок: ');
    if (noNew && noNewOther !== noNew.minPP && noNewOther !== null) interpDiff(currentInput({ interpretation: 'A', allowNewResidency: false }), noNew.minPP, noNewOther, 'путь 1 при толковании А без новой ординатуры, не показан', 'Без новой ординатуры наименьшее число переподготовок: ');
  }
  if (state.interpretation === 'A' && !res.held) {
    const eduMin = E.feasibleMinPP(G, currentInput({ countEduOnly: true }));
    if (eduMin !== null && eduMin !== res.minPP) {
      const pE = E.solve(G, currentInput({ countEduOnly: true }), { limit: 1 }).paths[0];
      const where = stepPlaces(pE, (c) => c.el === 'eduOnly');
      given.push({ basis: 'interpretation', el: 'eduOnlyMin', basisRef: E.CONSULT_BASIS.eduOnlyMin, where: where.length ? where : fallback,
        origin: { kind: 'other', label: 'путь с такой квалификацией, не показан' },
        text: 'Если квалификация, полученная только по базовому образованию (без ординатуры и переподготовки), подходит под строки «Высшее и дополнительное профессиональное образование … по одной из специальностей …», наименьшее число переподготовок — ' + eduMin + '; в показанных путях такие квалификации не учтены. Подходит ли она, приказ прямо не говорит.' });
    }
  }

  if (res.minPP === null) {
    summary.replaceChildren(h('p', null, 'Путей не найдено.'));
    assume.hidden = true;
    const reasons = E.explainUnreachable(G, currentInput());
    out.append(h('div', { class: 'empty' },
      h('p', null, 'Что мешает:'),
      h('ul', null, reasons.map((r) => h('li', null, r.text + (r.code === 'interp'
        ? (otherMin !== null && state.interpretation === 'B' ? ` При толковании «засчитывается» наименьшее число переподготовок: ${otherMin}.` : '') + ' Результат зависит от толкования: какое верно, приказ прямо не говорит — требуется консультация.' : ''))),
        h('li', null, 'По каждой строке пункта ниже назван невыполненный пункт строки. Стаж на должностях, другие документы об образовании и профиль программы навигатор не спрашивает: если они у вас есть, сверьте их со строками ниже.'))));
  } else {
    summary.replaceChildren(...summaryLines(res, noNew, noNewOther).map((t) => h('p', null, t)));
    assume.textContent = E.ESTIMATE.text;
    assume.hidden = !!res.held;
  }

  // Сводка — по показанным путям; обновляется при «Показать ещё». Путь 1 по тексту приказа — сводка под путями (находка 4).
  const literalFirst = !res.held && res.paths.length > 0 && res.paths[0].basis === 'literal';
  const cbSlot = h('div', { class: 'consult-slot' });
  if (!literalFirst) out.append(cbSlot);
  let shownMain = Math.min(FIRST_PATHS, res.paths.length);
  let shownNoNew = showNoNew ? Math.min(FIRST_PATHS, noNew.paths.length) : 0;
  const refreshConsult = () => cbSlot.replaceChildren(...consultBlocks(res, showNoNew ? noNew : null, shownMain, shownNoNew, given, literalFirst));
  refreshConsult();
  // При пустом результате разница толкований уже сказана в «Что мешает».
  if (interpNote && !(res.minPP === null && E.explainUnreachable(G, currentInput()).some((r) => r.code === 'interp'))) out.append(h('div', { class: 'note' }, h('p', null, interpNote)));

  if (res.minPP !== null && !res.held) {
    const list = h('div', { class: 'paths' });
    renderPaths(res, list, (n) => { if (n !== shownMain) { shownMain = n; refreshConsult(); } });
    out.append(list);
    // С новой ординатурой: показать отдельно пути без неё, если они дают другое число ПП.
    if (showNoNew) {
      out.append(h('h3', { class: 'group-title' }, 'Без новой ординатуры'));
      out.append(h('p', null, noNewText(noNew, noNewOther) + ` Найдено путей с числом переподготовок не больше ${noNew.minPP + 1}: ${noNew.totalFound}${noNew.truncated ? ' и более' : ''}.`));
      const l2 = h('div', { class: 'paths' });
      renderPaths(noNew, l2, (n) => { if (n !== shownNoNew) { shownNoNew = n; refreshConsult(); } });
      out.append(l2);
    } else if (noNew && noNew.minPP === null) {
      out.append(h('p', { class: noNewOther === null ? 'muted' : null }, noNewText(noNew, noNewOther)));
    }
  }
  if (literalFirst) out.append(cbSlot);
  out.append(...renderRows(res));
}

// ── Запуск ───────────────────────────────────────────────────────────────

async function main() {
  initA11y();
  try {
    const [resp, respUgs] = await Promise.all([fetch('data/graph.json'), fetch('data/ugs_ordinatura.json')]);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    if (!respUgs.ok) throw new Error('перечень специальностей ординатуры: HTTP ' + respUgs.status);
    G = E.prepareGraph(await resp.json(), await respUgs.json());
  } catch (e) {
    $('#summary').replaceChildren(h('p', null, 'Граф специальностей не загрузился: ' + e.message + '. Откройте страницу через локальный сервер (python3 -m http.server 8780) и обновите её.'));
    return;
  }
  initForm();
  initInterpretation();
  initFooter();
  setLevel('vo');
  syncNewRes();
  update();
}

main();
