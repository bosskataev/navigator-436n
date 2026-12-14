// Навигатор квалификаций · движок поиска траекторий по графу приказа Минздрава России № 436н.
// Чистый модуль без DOM: один и тот же файл импортируется в браузере и в node.
//
// Модель (BUILD_SPEC.md, раздел 2; допущения и правила достоверности — README.md):
// - квалификация = специальность + способ получения:
//     ord — ординатура по этой специальности (своя или новая — пройденная на шаге пути);
//     int — своя интернатура по этой специальности (только как имеющаяся квалификация): выполняет строки
//           «в интернатуре или ординатуре», но не строки «подготовка в ординатуре»;
//     eq  — засчитана по ординатуре по другой специальности (рёбра ordinatura_alias, ordinatura_plus_dpo,
//           double_ordinatura): ординатуры именно по этой специальности у человека нет, но строка пункта X засчитывает
//           его ординатуру — квалификация получена по высшему образованию, без переподготовки;
//     pp  — профессиональная переподготовка (ПП);
//     edu — только базовое образование;
// - цепочка линейна: первый шаг — от базового образования или от имеющейся квалификации,
//   каждый следующий — от специальности, полученной на предыдущем шаге;
// - стоимость шага — число ПП на ребре (0, 1 или 2) минус ПП из pp_in, которые у человека уже есть;
//   минимум ищется Дейкстрой, пути перебираются от цели назад с отсечением по нижней оценке;
// - базовое образование сопоставляется по уровню и программе: уровень пользователя должен входить
//   в перечень уровней строки, программа — в перечень программ (или строка «без предъявления требований»);
// - у каждого элемента строки, шага, строки пункта и пути есть основание (BASIS): по тексту приказа,
//   не хватает данных, зависит от толкования. Основание пути — самое слабое из оснований шагов.

export const METHOD = Object.freeze({ ORD: 'ord', INT: 'int', EQ: 'eq', PP: 'pp', EDU: 'edu' });
const ALL_METHODS = [METHOD.ORD, METHOD.INT, METHOD.EQ, METHOD.PP, METHOD.EDU];

// ── Основания ────────────────────────────────────────────────────────────

export const BASIS = Object.freeze({ LITERAL: 'literal', DATA: 'data', INTERP: 'interpretation' });
export const BASIS_RANK = Object.freeze({ literal: 0, data: 1, interpretation: 2 });
export const BASIS_LABEL = Object.freeze({
  literal: 'По тексту приказа',
  data: 'Не хватает данных',
  interpretation: 'Зависит от толкования — требуется консультация',
});
export const ESTIMATE_LABEL = 'оценка навигатора, не норма приказа';
const weakest = (list) => list.reduce((a, b) => (BASIS_RANK[b] > BASIS_RANK[a] ? b : a), BASIS.LITERAL);

// Допущения оценки срока (не приказ). Выводятся на экран рядом с цифрой.
export const ESTIMATE = Object.freeze({
  residencyMonths: 24,
  pp1296Months: 9,
  pp576Months: 4,
  ppOtherMonths: 2,
  pkMonths: 1,
  text: 'Оценка срока — оценка навигатора, не норма приказа: ординатура — 2 года; переподготовка 1296 ч — около 9 месяцев, 576 ч — около 4 месяцев, переподготовка, объём которой строка не называет, — около 2 месяцев; повышение квалификации или иное дополнительное профессиональное образование, которого требует строка, — около 1 месяца; стаж «более N лет» по специальности — не меньше N лет, а если введено ровно N лет — не меньше 1 месяца (периоды стажа шагов в оценке сложены подряд). Стаж на должностях в оценку не входит: навигатор его не спрашивает. Аккредитация специалиста в срок не входит.',
});

const EDU_KINDS = new Set(['education_only', 'specialitet_only']);
const ORD_SOURCE_KINDS = new Set([
  'pp_after_ordinatura', 'pp_after_ordinatura_and_position_staj', 'pp_after_ordinatura_ugs',
  'ordinatura_alias', 'ordinatura_plus_dpo', 'double_ordinatura',
]);
const EQ_RESULT_KINDS = new Set(['ordinatura_alias', 'ordinatura_plus_dpo', 'double_ordinatura']);

export const KIND_LABEL = Object.freeze({
  ordinatura: 'Ординатура',
  ordinatura_alias: 'Ординатура засчитывается',
  ordinatura_plus_dpo: 'Ординатура и ДПО',
  double_ordinatura: 'Две ординатуры',
  education_only: 'Только образование',
  specialitet_only: 'Только образование',
  pp_after_base: 'Переподготовка',
  pp_1296: 'Переподготовка 1296 ч',
  pp_after_base_and_position_staj: 'Переподготовка',
  pp_after_ordinatura: 'Переподготовка',
  pp_after_ordinatura_and_position_staj: 'Переподготовка',
  pp_after_ordinatura_ugs: 'Переподготовка',
  pp_after_qualification_and_staj: 'Переподготовка',
});

export const METHOD_LABEL = Object.freeze({
  ord: 'ординатура',
  int: 'интернатура',
  eq: 'засчитана по другой ординатуре',
  pp: 'переподготовка',
  edu: 'только образование',
});

export function resultMethod(kind) {
  if (kind === 'ordinatura') return METHOD.ORD;
  if (EQ_RESULT_KINDS.has(kind)) return METHOD.EQ;
  if (EDU_KINDS.has(kind)) return METHOD.EDU;
  return METHOD.PP;
}

// Какие способы получения источника допускает ребро от специальности (без своей интернатуры — см. srcMethodsOf).
// Толкование Б — «квалификация, полученная через переподготовку, не засчитывается»: источник — ординатура (интернатура)
// или квалификация, которую строка пункта X засчитывает по ординатуре по другой специальности (eq): она получена
// по высшему образованию, без переподготовки, и вопрос К1 её не касается (проверка после шестого круга).
export function sourceMethods(kind, interpretation, countEduOnly) {
  if (ORD_SOURCE_KINDS.has(kind)) return [METHOD.ORD];
  if (kind === 'pp_after_qualification_and_staj') {
    const m = interpretation === 'B' ? [METHOD.ORD, METHOD.EQ] : [METHOD.ORD, METHOD.EQ, METHOD.PP];
    if (countEduOnly && interpretation !== 'B') m.push(METHOD.EDU);
    return m;
  }
  return [];
}

export function programOf(nodeKey) {
  const i = nodeKey.indexOf(': ');
  return i < 0 ? nodeKey : nodeKey.slice(i + 2);
}

export function isUgs(key) { return key.startsWith('УГС: '); }

// ── Подготовка графа ─────────────────────────────────────────────────────

export const UGS_CLIN = 'УГС: Клиническая медицина';
export const UGS_PREV = 'УГС: Науки о здоровье и профилактическая медицина';
export const ANY_NODE = 'ВО: любая специальность (бакалавриат/специалитет/магистратура)';
export const LEVELS = Object.freeze(['бакалавриат', 'специалитет', 'магистратура', 'среднее профессиональное']);
export const levelSet = (s) => new Set(LEVELS.filter((l) => String(s || '').includes(l)));

// Оговорка в названии специальности: «(сохраняется до 1 сентября 2028 г.)», «(с 1 сентября 2027 г.)».
const MONTHS = { января: 1, февраля: 2, марта: 3, апреля: 4, мая: 5, июня: 6, июля: 7, августа: 8, сентября: 9, октября: 10, ноября: 11, декабря: 12 };
export function parseRuDate(t) {
  const m = String(t).match(/(\d{1,2})\s+([а-я]+)\s+(\d{4})\s*г\./);
  if (!m || !MONTHS[m[2]]) return null;
  return `${m[3]}-${String(MONTHS[m[2]]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
}
function specNotes(s) {
  const out = [];
  const full = s.name_full || '';
  const m = full.match(/\(([^()]*(?:«[^»]*»[^()]*)*)\)\s*$/);
  if (!m || full === s.name) return out;
  const text = m[1];
  const date = parseRuDate(text);
  if (/^сохраняется до/.test(text)) out.push({ kind: 'valid_until', text, date });
  else if (/^с \d/.test(text)) out.push({ kind: 'valid_from', text, date });
  else out.push({ kind: 'other', text, date });
  return out;
}
// Должность с оговоркой «(прием на данную должность не осуществляется с …)».
export function closedPosition(p, today) {
  const m = String(p).match(/\(прием на данную должность не осуществляется с ([^()]*?)\)/i);
  if (!m) return null;
  const date = parseRuDate(m[1]);
  return { text: m[0], date, closed: date ? date <= today : null };
}

export function prepareGraph(raw, ugsList = null) {
  const specs = raw.specialties;
  const edu = raw.education_nodes;
  const inEdges = new Map();
  const outEdges = new Map();
  const eduEdges = [];
  raw.edges.forEach((e, i) => {
    e.id = i;
    if (!inEdges.has(e.to)) inEdges.set(e.to, []);
    inEdges.get(e.to).push(e);
    if (!outEdges.has(e.from)) outEdges.set(e.from, []);
    outEdges.get(e.from).push(e);
    if (edu[e.from] && !isUgs(e.from)) eduEdges.push(e);
  });

  // Состав УГС — официальный перечень специальностей ординатуры (data/ugs_ordinatura.json:
  // приказ Минобрнауки России от 12.09.2013 № 1061, приложение № 6). Членом группы считается специальность графа,
  // указанная в graph_name; специальности перечня без пары в графе (graph_name = null) пропускаются.
  // Без файла перечня группы пусты: строки «ординатура по специальности укрупнённой группы …» не открываются.
  const ugsMembers = new Map([[UGS_CLIN, new Set()], [UGS_PREV, new Set()]]);
  for (const [u, g] of Object.entries((ugsList && ugsList.groups) || {})) {
    if (!ugsMembers.has(u)) ugsMembers.set(u, new Set());
    for (const s of g.specialties || []) if (s.graph_name && specs[s.graph_name]) ugsMembers.get(u).add(s.graph_name);
  }
  const ugsOf = new Map();
  for (const [u, set] of ugsMembers) {
    for (const s of set) {
      if (!ugsOf.has(s)) ugsOf.set(s, []);
      ugsOf.get(s).push(u);
    }
  }

  // Группы ПП на ребре: каждая группа — «ПП по одной из специальностей …», одна ПП на группу.
  // Берутся из пунктов строки (clauses типа pp), если их число совпадает с pp ребра; иначе — pp_in одной группой.
  // «ПП по направлению профессиональной деятельности» специальности не называет: групп нет, засчитать нечего.
  const ppGroups = new Map();
  for (const e of raw.edges) {
    if (!e.pp) continue;
    const row = specs[e.to] && specs[e.to].rows.find((r) => r.row === e.row);
    const pref = e.section === 'II' ? '[СПО] ' : '';
    const cl = row ? row.clauses.filter((c) => c.type === 'pp' && (c.specialties || []).length) : [];
    let groups;
    if (e.pp_by_professional_direction && !cl.length) groups = [];
    else if (cl.length === e.pp) groups = cl.map((c) => c.specialties.map((s) => (pref && specs[pref + s] ? pref + s : s)));
    else if (e.pp === 1) groups = [e.pp_in && e.pp_in.length ? e.pp_in : [e.to]];
    else groups = [];
    ppGroups.set(e.id, groups);
  }

  // Программы магистратуры, которые встречаются как второе высшее образование (also_requires[].base_education).
  const secondPrograms = [...new Set(raw.edges.flatMap((e) => (e.also_requires || []).flatMap((a) => a.base_education || [])))]
    .sort((a, b) => a.localeCompare(b, 'ru'));

  // Оговорки к названиям специальностей и сопоставления названий «как написано → специальность графа».
  const notes = new Map(Object.entries(specs).map(([k, s]) => [k, specNotes(s)]));
  const resolutions = new Map();
  for (const r of raw.name_resolutions || []) {
    if (!resolutions.has(r.where)) resolutions.set(r.where, []);
    resolutions.get(r.where).push(r);
  }

  const targets = Object.keys(specs).filter((k) => specs[k].in_appendix);
  const baseNodes = Object.keys(edu).filter((k) => !isUgs(k));
  const today = (raw.order && raw.order.read_on) || '2026-12-14';
  return { raw, specs, edu, inEdges, outEdges, eduEdges, ugsMembers, ugsOf, ppGroups, secondPrograms, targets, baseNodes, notes, resolutions, today };
}

export const rowRef = (e) => `${e.section}.${e.point} стр.${e.row}`;
export function rowOf(G, spec, n) {
  const s = G.specs[spec];
  return s ? s.rows.find((r) => r.row === n) || null : null;
}

// ── Вход ─────────────────────────────────────────────────────────────────

// Год окончания: четыре цифры, от 1950 до 2040. Пусто — null; неверно — NaN.
export const YEAR_MIN = 1950;
export const YEAR_MAX = 2040;
export function parseYear(text) {
  const v = String(text ?? '').trim();
  if (v === '') return null;
  if (!/^\d{4}$/.test(v)) return NaN;
  const n = Number(v);
  return n >= YEAR_MIN && n <= YEAR_MAX ? n : NaN;
}
// Объём ПП в часах: целое от 1 до 5000. Пусто — null; неверно — NaN.
export const HOURS_MAX = 5000;
export function parseHours(text) {
  const v = String(text ?? '').trim();
  if (v === '') return null;
  if (!/^\d{1,4}$/.test(v)) return NaN;
  const n = Number(v);
  return n >= 1 && n <= HOURS_MAX ? n : NaN;
}

const goodYear = (y) => (Number.isInteger(y) && y >= YEAR_MIN && y <= YEAR_MAX ? y : null);

export function normInput(input, G = null) {
  const residencies = [...new Set(input.residencies || [])];
  const resInfo = {};
  for (const r of residencies) {
    const i = (input.residencyInfo || {})[r] || {};
    resInfo[r] = { kind: i.kind === 'int' ? 'int' : 'ord', year: goodYear(i.year) };
  }
  const pps = [...new Set(input.pps || [])].filter((p) => !residencies.includes(p));
  const ppInfo = {};
  for (const p of pps) {
    const i = (input.ppInfo || {})[p] || {};
    ppInfo[p] = { year: goodYear(i.year), hours: Number.isInteger(i.hours) && i.hours > 0 ? i.hours : null };
  }
  return {
    base: input.base,
    baseLevel: input.baseLevel && LEVELS.includes(input.baseLevel) ? input.baseLevel : null,
    baseYear: goodYear(input.baseYear),
    residencies,
    residencyInfo: resInfo,
    pps,
    ppInfo,
    secondEducation: [...new Set(input.secondEducation || [])],
    secondYear: goodYear(input.secondYear),
    staj: input.staj || {},
    target: input.target,
    interpretation: input.interpretation === 'B' ? 'B' : 'A',
    allowNewResidency: !!input.allowNewResidency,
    countEduOnly: !!input.countEduOnly,
    today: input.today || (G && G.today) || '2026-12-14',
    _norm: true,
  };
}
const norm = (G, input) => (input._norm ? input : normInput(input, G));

const START = '#start';
const key = (spec, m) => spec + '|' + m;
const specOf = (state) => state.slice(0, state.lastIndexOf('|'));
const methodOf = (state) => state.slice(state.lastIndexOf('|') + 1);

function initialStates(inp) {
  const s = new Set();
  // Интернатура — отдельное состояние: новая ординатура по той же специальности (флажок) даёт состояние ord.
  for (const r of inp.residencies) s.add(key(r, inp.residencyInfo[r].kind === 'int' ? METHOD.INT : METHOD.ORD));
  for (const p of inp.pps) s.add(key(p, METHOD.PP));
  return s;
}

// ── Базовое образование: уровень и программа ────────────────────────────

function userEdu(G, inp) {
  if (inp._edu !== undefined) return inp._edu;
  const node = G.edu[inp.base];
  let u = null;
  if (node && !isUgs(inp.base)) {
    let levels = levelSet(node.level);
    const nodeLevels = levels;
    if (inp.baseLevel && levels.has(inp.baseLevel)) levels = new Set([inp.baseLevel]);
    u = { levels, nodeLevels, program: programOf(inp.base), any: inp.base === ANY_NODE, level: node.level };
  }
  Object.defineProperty(inp, '_edu', { value: u, enumerable: false });
  return u;
}

function levelRel(U, L) {
  let all = true;
  let some = false;
  for (const l of U) { if (L.has(l)) some = true; else all = false; }
  return all && some ? 'full' : some ? 'partial' : 'none';
}

// Совпадает ли базовое образование пользователя с base_education ребра.
// Ребро от узла образования: программа узла = программа пользователя (узел «любая специальность» — любая программа),
// уровень пользователя входит в перечень уровней строки. Ребро от специальности или УГС — то же по base_education.
// Возвращает null (не подходит) или {rel: 'full' | 'partial', entry} (partial — выбранный вариант объединяет уровни,
// и не все из них названы в строке: нужно уточнить уровень).
export function eduMatch(G, inp, e) {
  const u = userEdu(G, inp);
  if (!u) return null;
  const fromEdu = !!(G.edu[e.from] && !isUgs(e.from));
  let entries = e.base_education || [];
  if (fromEdu) {
    if (e.from === ANY_NODE) entries = entries.filter((b) => b.any_program);
    else {
      if (u.any) return null;
      const p = programOf(e.from);
      if (p !== u.program) return null;
      entries = entries.filter((b) => b.any_program || (b.programs || []).includes(p));
    }
    if (!entries.length) return null;
  } else {
    if (!entries.length) return { rel: 'full', entry: null };
    entries = entries.filter((b) => b.any_program || (!u.any && (b.programs || []).includes(u.program)));
    if (!entries.length) return null;
  }
  let best = null;
  for (const b of entries) {
    const rel = levelRel(u.levels, levelSet(b.level));
    if (rel === 'none') continue;
    if (!best || (rel === 'full' && best.rel !== 'full')) best = { rel, entry: b };
  }
  return best;
}

// Совместимость: применимо ли ребро к базовому образованию (input — ключ узла или вход).
export function baseMatches(G, edge, input) {
  const inp = typeof input === 'string' ? normInput({ base: input }, G) : norm(G, input);
  return !!eduMatch(G, inp, edge);
}

// ── Условия «для лиц, освоивших образовательную программу до/после …» ────

const yearOf = (iso) => Number(String(iso).slice(0, 4));

// Решает ли год окончания условие: 'met' | 'unmet' | 'same' (год совпадает — нужна дата) | 'data' (года нет).
// Год совпадает с годом даты условия. Окончание в году Y — не раньше 01.01.Y и не позже 31.12.Y: «до 1 января Y» и
// «после 31 декабря Y» не выполнены при любой дате окончания — год решает. «После 1 января Y» и «до 31 декабря Y»
// не выполнены при окончании ровно 1 января (31 декабря) — год не решает, нужна точная дата (проверка после шестого
// круга: без оговорки «если только не ровно …» при «выполнено»).
export function yearDecides(relation, dateIso, year) {
  if (year === null || year === undefined) return 'data';
  const Y = yearOf(dateIso);
  if (year === Y) {
    const md = String(dateIso).slice(5);
    if (md === '01-01' && relation === 'до') return 'unmet';
    if (md === '12-31' && relation === 'после') return 'unmet';
    return 'same';
  }
  if (relation === 'до') return year < Y ? 'met' : 'unmet';
  return year > Y ? 'met' : 'unmet';
}

const PROGRAM_WORD = {
  base: 'базового образования',
  second_education: 'магистратуры',
  residency: 'ординатуры',
  pp: 'профессиональной переподготовки',
};

// Строки пункта с тем же условием по дате (тот же вид программы, та же дата) — по отношению «до» / «после».
// Только строки, которые подходят пользователю: базовое образование, магистратура (если условие о ней), тот же источник.
function dateRowsOf(G, inp, e, c) {
  const rows = { до: new Set(), после: new Set() };
  for (const x of G.inEdges.get(e.to) || []) {
    if (!eduMatch(G, inp, x)) continue;
    if (c.applies_to === 'second_education' && missingSecondEducation(inp, x).length) continue;
    if ((c.applies_to === 'residency' || c.applies_to === 'pp') && x.from !== e.from) continue;
    for (const cc of x.condition_clauses || []) if (cc.applies_to === c.applies_to && cc.date === c.date && rows[cc.relation]) rows[cc.relation].add(x.row);
  }
  const fmt = (s) => [...s].sort((a, b) => a - b).join(', ');
  return { before: fmt(rows['до']), after: fmt(rows['после']) };
}
const endDotE = (s) => (/[.)]$/.test(s) ? s : s + '.');
const lowerFirst = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);
// Цитата в тексте навигатора: внешние кавычки «…», вложенные — „…“ (вложенные «» текста приказа заменяются только здесь,
// в пояснении; дословный текст строки выводится как есть).
export const quoteRu = (s) => '«' + String(s).replace(/«/g, '„').replace(/»/g, '“') + '»';

// Проверка условий ребра по введённым данным. Каждое условие привязано к пункту строки (condition_clauses).
// state: met | unmet | data | consult | deadline (обучение ещё предстоит; освоить нужно до даты — проверяется по пути).
function condChecks(G, inp, e) {
  const out = [];
  for (const c of e.condition_clauses || []) {
    const ch = { el: 'cond', text: '(' + c.text + ')', clause: c.clause_text, appliesTo: c.applies_to, relation: c.relation, date: c.date, dateText: c.date_text };
    let year = null;
    let future = false;
    let whose = '';
    if (c.applies_to === 'base') { year = inp.baseYear; whose = 'базового образования'; }
    else if (c.applies_to === 'second_education') {
      year = inp.secondYear; whose = 'магистратуры';
    } else if (c.applies_to === 'residency') {
      if (inp.residencies.includes(e.from)) { year = inp.residencyInfo[e.from].year; whose = 'ординатуры «' + e.from + '»'; } else future = true;
    } else if (c.applies_to === 'pp') {
      const cl = rowOf(G, e.to, e.row).clauses[c.clause_index];
      const pref = e.section === 'II' ? '[СПО] ' : '';
      const names = (cl.specialties || []).map((s) => (pref && G.specs[pref + s] ? pref + s : s));
      const held = names.find((s) => inp.pps.includes(s));
      if (held) { year = inp.ppInfo[held].year; whose = 'переподготовки «' + held.replace(/^\[СПО\] /, '') + '»'; } else future = true;
    } else {
      // dpo_other, pp_direction: к какой образовательной программе относится условие, приказ не уточняет.
      // Возможные программы: само это обучение (оно ещё предстоит), базовое образование, ординатура строки.
      // Если условие не выполняется ни для одной из них — строка недоступна; иначе — требуется консультация.
      const row = rowOf(G, e.to, e.row);
      const future = c.relation === 'до' ? (c.date <= inp.today ? 'unmet' : 'deadline') : (c.date <= inp.today ? 'met' : 'deadline');
      const cands = [future];
      const parts = [];
      if (row.clauses.some((x) => x.type === 'base')) {
        const d = yearDecides(c.relation, c.date, inp.baseYear);
        cands.push(d);
        if (d === 'met' || d === 'unmet') parts.push('если к базовому образованию — по указанному году окончания (' + inp.baseYear + ') условие ' + (d === 'met' ? 'выполнено' : 'не выполнено'));
      }
      if (row.clauses.some((x) => x.type === 'residency' || x.type === 'qual')) {
        const held = inp.residencies.includes(e.from) ? inp.residencyInfo[e.from].year : inp.pps.includes(e.from) ? inp.ppInfo[e.from].year : undefined;
        const d = held === undefined ? future : yearDecides(c.relation, c.date, held);
        cands.push(d);
        if (held !== undefined && (d === 'met' || d === 'unmet')) parts.push('если к ординатуре (квалификации) «' + e.from + '» — по указанному году окончания (' + held + ') условие ' + (d === 'met' ? 'выполнено' : 'не выполнено'));
      }
      const what = c.applies_to === 'pp_direction' ? 'переподготовке по направлению профессиональной деятельности' : 'этому дополнительному профессиональному образованию';
      const self = 'если к ' + what + ' — ' + (future === 'unmet' ? 'пройти это обучение теперь по этой строке нельзя: срок уже прошёл' : 'его нужно освоить ' + c.relation + ' ' + c.date_text);
      // Такое обучение может у пользователя уже быть: навигатор его не спрашивает (вид и специальность в строке не названы).
      const heldText = c.relation === 'до'
        ? 'если у вас уже есть такое обучение, оконченное до ' + c.date_text + ', — по этому прочтению условие выполнено (навигатор это не спрашивает: не хватает данных)'
        : null;
      if (cands.every((x) => x === 'unmet')) {
        ch.state = 'unmet';
        ch.basis = BASIS.LITERAL;
        ch.heldUnknown = !!heldText;
        ch.note = 'Строка действует ' + quoteRu(c.text) + '. Для обучения, которое ещё предстоит, условие не выполнено ни при одном прочтении: ' + [self, ...parts].join('; ') + '.'
          + (heldText ? ' Если такое обучение у вас уже есть и окончено ' + c.relation + ' ' + c.date_text + ', строка может быть выполнена: навигатор это не спрашивает (не хватает данных).' : '');
      } else {
        ch.state = 'consult';
        ch.basis = BASIS.INTERP;
        ch.note = 'Строка действует ' + quoteRu(c.text) + '. Условие стоит в конце строки, после пункта о дополнительном профессиональном образовании, и не называет программу; к какой образовательной программе оно относится, текст строки не указывает: ' + [self, ...parts, ...(heldText ? [heldText] : [])].join('; ') + '.';
        // Год окончания базового образования не указан: при одном из прочтений его решает год — это поле формы
        // (отдельная часть элемента «не хватает данных», чтобы сводка позвала в форму).
        ch.baseYearMissing = inp.baseYear === null && row.clauses.some((x) => x.type === 'base');
      }
      out.push(ch);
      continue;
    }
    if (future) {
      if (c.relation === 'до' && c.date <= inp.today) {
        ch.state = 'unmet';
        ch.basis = BASIS.LITERAL;
        ch.note = 'Строка действует ' + quoteRu(c.text) + ', а обучение по этому пункту ещё предстоит: освоить его до этой даты уже нельзя.';
      } else if (c.relation === 'до') {
        ch.state = 'deadline';
        ch.basis = BASIS.LITERAL;
        ch.note = 'Обучение по этому пункту нужно завершить до ' + c.date_text;
      } else {
        ch.state = c.date <= inp.today ? 'met' : 'deadline_after';
        ch.basis = BASIS.LITERAL;
        ch.note = c.date <= inp.today ? 'Обучение, которое предстоит пройти, будет освоено после этой даты — условие выполняется.' : 'Обучение нужно завершить после ' + c.date_text;
      }
      out.push(ch);
      continue;
    }
    const d = yearDecides(c.relation, c.date, year);
    ch.whose = whose;
    if (d === 'data' && c.date > inp.today) {
      // Год не указан, но обучение у пользователя уже есть, то есть освоено до сегодняшнего дня — раньше даты условия.
      // Введённые данные решают условие: «до» — выполнено, «после» — не выполнено.
      ch.state = c.relation === 'до' ? 'met' : 'unmet'; ch.basis = BASIS.LITERAL;
      ch.note = 'Год окончания ' + whose + ' не указан, но обучение уже пройдено, то есть раньше ' + c.date_text + ' — условие ' + (c.relation === 'до' ? 'выполнено.' : 'не выполнено.');
      out.push(ch);
      continue;
    }
    // Год совпадает с годом даты 1 января («до») или 31 декабря («после») — год решает условие; пояснение, почему.
    const why = year === yearOf(c.date) && d === 'unmet'
      ? (c.date.endsWith('-01-01') ? ': окончание в ' + year + ' г. — не раньше 1 января ' + year + ' г.' : ': окончание в ' + year + ' г. — не позже 31 декабря ' + year + ' г.')
      : '';
    if (d === 'met') { ch.state = 'met'; ch.basis = BASIS.LITERAL; ch.note = endDotE('По указанному году окончания ' + whose + ' (' + year + ') условие выполнено' + why); }
    else if (d === 'unmet') { ch.state = 'unmet'; ch.basis = BASIS.LITERAL; ch.note = endDotE('По указанному году окончания ' + whose + ' (' + year + ') условие не выполнено' + why); }
    else if (d === 'same') {
      // Год совпадает с годом из условия: решает точная дата окончания, которую пользователь знает по диплому.
      // Правило дано текстом строки — консультация не нужна, нужны данные (решение по проверке пятого круга).
      // Обе ветки называются; строки — только те, что подходят пользователю (проверка шестого круга, находка 9).
      const alt = dateRowsOf(G, inp, e, c);
      const branch = (rel, rows) => 'если окончили ' + rel + ' ' + c.date_text + ' — '
        + (rows ? 'условие по дате выполнено в стр. ' + rows
          : 'условие стр. ' + e.row + ' не выполнено, а строки пункта, которая при вашем образовании действует для освоивших программу ' + rel + ' этой даты, нет');
      const edge = c.date.endsWith('-01-01') || c.date.endsWith('-12-31');
      // Дата условия — 1 января или 31 декабря: окончание ровно в этот день не выполняет ни «до», ни «после».
      const rule = edge
        ? branch(c.relation, c.relation === 'до' ? alt.before : alt.after) + '; если окончили ровно ' + c.date_text + ' — условие «' + c.relation + ' ' + c.date_text + '» не выполнено'
        : branch('до', alt.before) + '; ' + branch('после', alt.after);
      ch.state = 'data'; ch.basis = BASIS.DATA; ch.enterable = false; ch.need = 'точная дата окончания';
      ch.note = 'Нужна точная дата окончания ' + whose + ': год ' + year + ' совпадает с годом из условия, а навигатор принимает только год. По тексту п. ' + e.section + '.' + e.point + ': ' + rule + '.';
    } else {
      ch.state = 'data'; ch.basis = BASIS.DATA; ch.enterable = true; ch.need = 'год окончания';
      ch.note = 'Строка действует только для лиц, освоивших образовательную программу ' + c.relation + ' ' + c.date_text + ': укажите год окончания ' + whose + '.';
    }
    out.push(ch);
  }
  return out;
}

// Вид подготовки, которого требует строка от специальности-источника: «ординатура» или «интернатура или ординатура».
function trainingRequired(e) {
  if (e.kind === 'ordinatura') return e.training || 'интернатура или ординатура';
  const r = e.requires || '';
  if (/^интернатура или ординатура/.test(r)) return 'интернатура или ординатура';
  if (/^ординатура/.test(r)) return 'ординатура';
  return null;
}
// Интернатура пользователя там, где строка называет только ординатуру: по букве строки не выполнено.
function internBlocked(inp, e, spec) {
  const t = trainingRequired(e);
  return t === 'ординатура' && inp.residencies.includes(spec) && inp.residencyInfo[spec].kind === 'int';
}
// Способы получения источника для ребра: своя интернатура (int) подходит там, где строка называет
// «интернатура или ординатура», и в строках «ВО и ДПО … и стаж» (как ординатура); строка «подготовка в ординатуре» —
// только ординатура (своя или новая).
function srcMethodsOf(e, inp) {
  const m = sourceMethods(e.kind, inp.interpretation, inp.countEduOnly);
  if (ORD_SOURCE_KINDS.has(e.kind)) return trainingRequired(e) === 'ординатура' ? m : [...m, METHOD.INT];
  if (e.kind === 'pp_after_qualification_and_staj') return [...m, METHOD.INT];
  return m;
}

// ── Элементы строки: второе образование, вторая ординатура, ПП, которые уже есть ──

// Требования магистратуры (also_requires[].base_education), которых у пользователя нет: [[программы], …].
function missingSecondEducation(inp, e) {
  const out = [];
  for (const a of e.also_requires || []) {
    const list = a.base_education || [];
    if (list.length && !list.some((p) => inp.secondEducation.includes(p))) out.push(list);
  }
  return out;
}

// Вторая ординатура (also_requires[].residency_in), которой у пользователя нет: [[специальности], …].
function missingResidencies(inp, e) {
  const out = [];
  for (const a of e.also_requires || []) {
    const list = a.residency_in || [];
    if (list.length && !list.some((r) => inp.residencies.includes(r))) out.push(list);
  }
  return out;
}

// Применимо ли ребро при этих входных данных (кроме базового образования и способа получения источника).
function edgeUsable(G, inp, e) {
  if (e.kind === 'ordinatura' && !inp.allowNewResidency) return false;
  if (missingSecondEducation(inp, e).length) return false;
  if (missingResidencies(inp, e).length) {
    // Недостающая вторая ординатура — новая ординатура: только при флажке и только от собственной ординатуры.
    if (!inp.allowNewResidency || !inp.residencies.includes(e.from)) return false;
  }
  if ((e.condition_clauses || []).length && condChecks(G, inp, e).some((c) => c.state === 'unmet')) return false;
  return true;
}

// ПП из pp_in, которые у пользователя уже есть и засчитываются на этом шаге (по одной на группу).
// Если строка требует объём «не менее N часов» и пользователь указал меньший объём, ПП не засчитывается.
function creditedPP(G, inp, e) {
  if (!e.pp || !inp.pps.length) return [];
  const out = [];
  for (const g of G.ppGroups.get(e.id) || []) {
    const hit = g.find((s) => inp.pps.includes(s) && !(e.pp_hours_min && inp.ppInfo[s].hours !== null && inp.ppInfo[s].hours < e.pp_hours_min));
    if (hit) out.push(hit);
    if (out.length >= e.pp) break;
  }
  return out;
}

export function edgeCost(G, inp, e) {
  if (!e.pp) return 0;
  return Math.max(0, e.pp - creditedPP(G, inp, e).length);
}

// Переходы вперёд из состояния: [{edge, to, method, cost}].
function expand(G, inp, state) {
  const out = [];
  if (state === START) {
    for (const e of G.eduEdges) {
      if (!eduMatch(G, inp, e)) continue;
      if (!edgeUsable(G, inp, e)) continue;
      out.push({ edge: e, to: e.to, method: resultMethod(e.kind), cost: edgeCost(G, inp, e) });
    }
    return out;
  }
  const spec = specOf(state);
  const m = methodOf(state);
  const cand = [...(G.outEdges.get(spec) || [])];
  if (m === METHOD.ORD || m === METHOD.INT) for (const u of G.ugsOf.get(spec) || []) cand.push(...(G.outEdges.get(u) || []));
  for (const e of cand) {
    if (!srcMethodsOf(e, inp).includes(m)) continue;
    if (!eduMatch(G, inp, e)) continue;
    if (!edgeUsable(G, inp, e)) continue;
    out.push({ edge: e, to: e.to, method: resultMethod(e.kind), cost: edgeCost(G, inp, e) });
  }
  return out;
}

// Возможные состояния-источники ребра (без проверки достижимости).
function sourceStates(G, inp, e) {
  if (G.edu[e.from] && !isUgs(e.from)) return [START];
  const ms = srcMethodsOf(e, inp);
  if (isUgs(e.from)) return [...(G.ugsMembers.get(e.from) || [])].flatMap((s) => ms.filter((m) => m === METHOD.ORD || m === METHOD.INT).map((m) => key(s, m)));
  return ms.map((sm) => key(e.from, sm));
}

// Предшественники состояния (обход назад): [{edge, fromState}].
function predecessors(G, inp, state) {
  const spec = specOf(state);
  const m = methodOf(state);
  const res = [];
  for (const e of G.inEdges.get(spec) || []) {
    if (resultMethod(e.kind) !== m) continue;
    if (!eduMatch(G, inp, e)) continue;
    if (!edgeUsable(G, inp, e)) continue;
    for (const fs of sourceStates(G, inp, e)) res.push({ edge: e, fromState: fs });
  }
  return res;
}

// Дейкстра по числу ПП от старта (базовое образование + имеющиеся квалификации).
// Стоимости рёбер 0, 1, 2 — используется корзинная очередь.
export function distances(G, input) {
  const inp = norm(G, input);
  const dist = new Map([[START, 0]]);
  for (const k of initialStates(inp)) dist.set(k, 0);
  const buckets = [[...dist.keys()]];
  for (let c = 0; c < buckets.length; c++) {
    const b = buckets[c];
    if (!b) continue;
    for (let i = 0; i < b.length; i++) {
      const s = b[i];
      if (dist.get(s) !== c) continue;
      for (const t of expand(G, inp, s)) {
        const k = key(t.to, t.method);
        const nd = c + t.cost;
        if (!dist.has(k) || nd < dist.get(k)) {
          dist.set(k, nd);
          (buckets[nd] ||= []).push(k);
        }
      }
    }
  }
  return dist;
}

export function minPPFromDist(dist, target) {
  let best = null;
  for (const m of ALL_METHODS) {
    const d = dist.get(key(target, m));
    if (d !== undefined && (best === null || d < best)) best = d;
  }
  return best;
}

export function minPP(G, input) {
  const inp = normInput(input, G);
  return minPPFromDist(distances(G, inp), inp.target);
}
// Наименьшее число ПП по путям, которые можно пройти: без путей, срок которых («освоить до …», «сохраняется до …»)
// по тексту строки и введённому стажу не соблюсти. Для сравнений в интерфейсе (другое толкование, без новой ординатуры).
export function feasibleMinPP(G, input) {
  const m = minPP(G, input);
  if (m === null) return null;
  return solve(G, input, { rows: false }).minPP;
}

// ── Шаги, оценка срока ───────────────────────────────────────────────────

function ppMonthsOne(edge) {
  if (edge.pp_hours_min === 1296) return ESTIMATE.pp1296Months;
  if (edge.pp_hours_min === 576) return ESTIMATE.pp576Months;
  return ESTIMATE.ppOtherMonths;
}

// Стаж на должностях (staj_positions): годы «N лет и более», «от N до M лет» (берётся N) или месяцы.
function positionStaj(edge) {
  return (edge.staj_positions || []).map((s) => {
    const years = s.years_min ?? s.years_from ?? null;
    const months = years !== null ? years * 12 : (s.months_min ?? 0);
    return {
      text: s.text,
      positions: s.positions || '',
      years,
      yearsTo: s.years_to ?? null,
      monthsMin: years === null ? (s.months_min ?? null) : null,
      months,
      noBreakYears: s.no_break_years ?? null,
      continuous: !!s.continuous,
    };
  });
}

// Склонение после числа: 1 год, 2 года, 5 лет; дробное — «года».
export function pluralRu(n, forms) {
  if (!Number.isInteger(n)) return forms[1];
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b === 1) return forms[0];
  if (b >= 2 && b <= 4) return forms[1];
  return forms[2];
}
// Родительный падеж после «более», «около», «не менее»: 1 года, 2 лет, 1,5 года.
export function genRu(n, one, many) {
  if (!Number.isInteger(n)) return one;
  return n % 10 === 1 && n % 100 !== 11 ? one : many;
}

// «10 лет и более», «от 5 до 10 лет», «не менее 6 месяцев».
export function posStajText(ps) {
  if (ps.years === null) return 'не менее ' + ps.monthsMin + ' ' + genRu(ps.monthsMin, 'месяца', 'месяцев');
  if (ps.yearsTo) return 'от ' + ps.years + ' до ' + ps.yearsTo + ' ' + genRu(ps.yearsTo, 'года', 'лет');
  return ps.years + ' ' + pluralRu(ps.years, ['год', 'года', 'лет']) + ' и более';
}

// Стаж на должностях с условием о перерыве или непрерывности — словами строки: «стаж работы 10 лет и более
// (при отсутствии перерыва в стаже 5 лет и более)», «стаж непрерывной работы 5 лет и более».
export function posStajFull(ps) {
  if (ps.continuous) return 'стаж непрерывной работы ' + posStajText(ps);
  return 'стаж работы ' + posStajText(ps) + (ps.noBreakYears ? ' (при отсутствии перерыва в стаже ' + ps.noBreakYears + ' ' + pluralRu(ps.noBreakYears, ['год', 'года', 'лет']) + ' и более)' : '');
}

// Стаж, введённый пользователем: «3,5» и «3.5» — 3,5 года; допустимо от 0 до 60.
// Пустая строка — null (стаж не указан); неверный ввод — NaN.
export const STAJ_MAX = 60;
export function parseYears(text) {
  const v = String(text ?? '').trim().replace(/\s+/g, '');
  if (v === '') return null;
  if (!/^\d+([.,]\d+)?$/.test(v)) return NaN;
  const n = Number(v.replace(',', '.'));
  return n >= 0 && n <= STAJ_MAX ? n : NaN;
}

function dpoText(t) { return String(t).replace(/^и\s+/, ''); }
const clauseText = (row, pred) => { const c = row && row.clauses.find(pred); return c ? c.text : null; };
const baseClause = (row) => clauseText(row, (c) => c.type === 'base');
const sourceClause = (row) => clauseText(row, (c) => c.type === 'residency' || c.type === 'qual');
const QUAL_YEAR = 2026; // квалификационные требования приказа № 436н действуют с 01.09.2026
const fmtYears = (n) => String(n).replace('.', ',');

// Год окончания позже текущего года: обучение ещё не окончено, «выполнено» не бывает (решение D6).
function notYet(inp, year, what) {
  const cur = yearOf(inp.today);
  if (year === null || year === undefined || year <= cur) return null;
  // Приказ № 436н действует до 1 сентября 2032 г. (п. 3) — это сказано, если окончание позже.
  return 'Год окончания ' + what + ' (' + year + ') позже текущего (' + cur + '): образование ещё не получено — строка будет выполнена после окончания'
    + (year >= 2032 ? '; приказ № 436н действует до 1 сентября 2032 г. (п. 3 приказа)' : '') + '.';
}

// Стаж пользователя для требования «стаж работы более N лет по одной из специальностей: …»:
// наибольший введённый стаж по специальностям из staj_in (и по специальности-источнику).
function userStajFor(inp, e, fromSpec) {
  const list = new Set([...(e.staj_in || []), ...(fromSpec ? [fromSpec] : [])]);
  let best = 0;
  let by = null;
  // known — стаж решён введёнными данными: он введён хотя бы по одной специальности перечня (в том числе 0) или ни одной
  // специальности перечня у пользователя нет (поле стажа в форме есть только у своих ординатур и переподготовок; стаж
  // по специальности, квалификации по которой нет, — это стаж, который ещё предстоит набрать).
  let known = true;
  let entered = false;
  let held = false;
  for (const s of list) {
    const v = Number(inp.staj[s]);
    if (inp.staj[s] !== undefined && inp.staj[s] !== null && Number.isFinite(v)) entered = true;
    if (inp.residencies.includes(s) || inp.pps.includes(s)) held = true;
    if (Number.isFinite(v) && v > 0 && (by === null || v > best)) { best = v; by = s; }
  }
  known = entered || !held;
  return { years: best, by, known };
}

// Проверка элементов строки для ребра: базовое образование, источник, стаж, ПП, ДПО, стаж на должностях,
// условия по дате, профиль. src: { start, spec, method, initial, viaUgs }.
// Каждый элемент: {el, text (дословный пункт строки, где он есть), state, basis, note, enterable}.
// state: met — выполнено по введённым данным; todo — нужно сделать; unmet — не выполнено;
//        data — нужны данные; consult — требуется консультация; deadline — освоить до даты.
function assessEdge(G, inp, e, src) {
  const row = rowOf(G, e.to, e.row);
  const checks = [];
  const push = (c) => { checks.push({ basis: BASIS.LITERAL, ...c }); };

  // Базовое образование.
  const m = eduMatch(G, inp, e);
  const bText = baseClause(row);
  if (m && m.entry && bText) {
    const ny = notYet(inp, inp.baseYear, 'базового образования');
    if (m.rel === 'partial') {
      const u = userEdu(G, inp);
      push({ el: 'base', text: bText, state: 'data', basis: BASIS.DATA, enterable: true, need: 'уровень образования',
        note: 'Уточните уровень образования: строка называет «' + m.entry.level + '», а выбранный вариант объединяет уровни «' + u.level + '».' });
    }
    if (ny) push({ el: 'base', text: bText, state: 'data', basis: BASIS.LITERAL, enterable: false, notYet: true, note: ny });
    if (m.rel !== 'partial' && !ny) push({ el: 'base', text: bText, state: 'met' });
    if (m.entry.profile_required) {
      push({ el: 'profile', text: bText, state: 'data', basis: BASIS.DATA, enterable: false, need: 'профиль программы',
        note: 'Строка требует образовательную программу (профиль, направление, специализацию) ' + quoteRu(m.entry.profile_required) + '. Навигатор профиль не спрашивает: проверьте его по диплому.' });
    }
    if (m.entry.profile_excluded) {
      push({ el: 'profile', text: bText, state: 'data', basis: BASIS.DATA, enterable: false, need: 'профиль программы',
        note: 'Строка не применяется к образовательной программе (профилю, направлению, специализации) ' + quoteRu(m.entry.profile_excluded) + '. Навигатор профиль не спрашивает: проверьте его по диплому.' });
    }
  }

  // Новая ординатура / ординатура-источник / квалификация-источник.
  const sText = sourceClause(row);
  if (e.kind === 'ordinatura') {
    const ownInt = e.training === 'ординатура' && inp.residencies.includes(e.to) && inp.residencyInfo[e.to].kind === 'int';
    push({ el: 'residency', text: sText, state: 'todo', note: 'Новая ординатура. Строка требует «' + (e.training === 'ординатура' ? 'подготовка в ординатуре' : 'подготовка в интернатуре или ординатуре') + '».'
      + (ownInt ? ' У вас интернатура по этой специальности: строка называет только ординатуру, поэтому по тексту строки интернатура этот пункт не выполняет.' : '') });
  } else if (!src.start) {
    const fromName = src.spec;
    // Квалификация-источник: своя (initial) или полученная на предыдущем шаге пути.
    const srcYear = src.initial ? (src.method === METHOD.PP ? inp.ppInfo[fromName]?.year : inp.residencyInfo[fromName]?.year) : null;
    const srcNY = src.initial
      ? notYet(inp, srcYear, (src.method === METHOD.PP ? 'переподготовки' : 'ординатуры') + ' «' + fromName.replace(/^\[СПО\] /, '') + '»')
      : null;
    const pushSource = () => (srcNY
      ? push({ el: 'source', text: sText, state: 'data', basis: BASIS.LITERAL, enterable: false, notYet: true, note: srcNY })
      : push({ el: 'source', text: sText, state: 'met', note: src.initial ? null : 'Получена на предыдущем шаге.' }));
    if (src.viaUgs) {
      const grp = src.viaUgs.replace('УГС: ', '');
      const LIST = 'перечню специальностей ординатуры (приказ Минобрнауки России от 12.09.2013 № 1061, приложение № 6, ред. от 13.12.2021)';
      pushSource();
      // Состав группы — по перечню № 1061 (data/ugs_ordinatura.json). Строка требует «подготовка в интернатуре или ординатуре
      // по одной из специальностей укрупненной группы …»: вид подготовки назван в строке, поэтому своя интернатура
      // по специальности из перечня тоже выполняет пункт (проверка шестого круга: по тексту, без консультации).
      if (src.initial) {
        push({ el: 'ugs', text: sText, state: 'met',
          note: quoteRu(fromName) + ' входит в укрупнённую группу ' + quoteRu(grp) + ' по ' + LIST + '.' });
      } else {
        // Источник получен на предыдущем шаге пути (новая ординатура): специальность группы не называется —
        // в группе их десятки, и навигатор не выдаёт одну из них за выбранную пользователем.
        push({ el: 'ugs', text: sText, state: 'met',
          note: 'По ' + LIST + ' нужна ординатура по одной из специальностей группы ' + quoteRu(grp) + ': на предыдущем шаге пути — ординатура по специальности этой группы.' });
      }
    } else if (e.kind === 'pp_after_qualification_and_staj') {
      pushSource();
      // Вопрос К1 — только о квалификации, полученной через переподготовку. Квалификация, которую строка пункта X
      // засчитывает по ординатуре по другой специальности (eq), получена по высшему образованию: строка выполнена по тексту.
      if (src.method === METHOD.PP) {
        push({ el: 'interpA', text: sText, state: 'consult', basis: BASIS.INTERP,
          note: 'Засчитывается ли квалификация ' + quoteRu(fromName.replace(/^\[СПО\] /, '')) + ', полученная через переподготовку, для строки «Высшее и дополнительное профессиональное образование, соответствующее квалификационным требованиям …, по одной из специальностей: …», приказ прямо не говорит. Шаг построен по толкованию А.' });
      } else if (src.method === METHOD.EDU) {
        push({ el: 'eduOnly', text: sText, state: 'consult', basis: BASIS.INTERP,
          note: 'Подходит ли квалификация ' + quoteRu(fromName) + ', полученная только по базовому образованию, под «Высшее и дополнительное профессиональное образование, соответствующее квалификационным требованиям …, по одной из специальностей: …», приказ прямо не говорит.' });
      }
      // Своя квалификация, которая по введённым данным выполняет строку пункта этой специальности в приказе № 436н:
      // «образование, соответствующее квалификационным требованиям» выполнено по тексту приказа, год не важен.
      const own = src.initial ? heldQualRow(G, inp, fromName, src.method) : null;
      const short = fromName.replace(/^\[СПО\] /, '');
      if (own && own.row) {
        const s0 = checks.find((c) => c.el === 'source');
        if (s0 && s0.state === 'met') {
          s0.note = 'Ваша квалификация «' + short + '» по введённым данным выполняет п. ' + own.section + '.' + own.point + ', стр. ' + own.row + ' приказа № 436н.';
          s0.refRows = [rowRef436(G, fromName, own.row)];
        }
      } else if (own && own.pending.length) {
        // Ни одна строка своего пункта не выполнена, но это решают сведения, которые пользователь может указать
        // или проверить по документам: не консультация К3, а «не хватает данных» с тем, чего не хватает по строкам.
        const groups = new Map();
        for (const p of own.pending) for (const n of p.needs) { if (!groups.has(n)) groups.set(n, []); groups.get(n).push(p.row); }
        const list = [...groups].map(([n, rows]) => 'стр. ' + rows.join(', ') + ' — ' + n).join('; ');
        push({ el: 'qualRow', text: sText, state: 'data', basis: BASIS.DATA, enterable: own.pending.some((p) => p.enterable), need: 'сведения о вашей квалификации',
          refRows: own.pending.map((p) => rowRef436(G, fromName, p.row)),
          note: 'Ваша квалификация ' + quoteRu(short) + ' по введённым данным не выполняет ни одной строки п. ' + own.section + '.' + own.point + ' приказа № 436н; по тексту строк это решают сведения, которых вы не указали: ' + list + '. Если они у вас есть, укажите их в форме (то, чего в форме нет, проверьте по своим документам).' });
      } else if (src.initial) {
        const y = src.method === METHOD.PP ? inp.ppInfo[fromName]?.year : inp.residencyInfo[fromName]?.year;
        if (y === null || y === undefined) {
          push({ el: 'qualYear', text: sText, state: 'data', basis: BASIS.DATA, enterable: true, need: 'год окончания',
            note: 'Укажите год окончания: если квалификация ' + quoteRu(fromName.replace(/^\[СПО\] /, '')) + ' получена до 01.09.2026, по каким квалификационным требованиям она оценивается (приказ № 206н или № 436н), приказ не говорит.' });
        } else if (y < QUAL_YEAR) {
          push({ el: 'qualYear', text: sText, state: 'consult', basis: BASIS.INTERP,
            note: 'Квалификация ' + quoteRu(fromName.replace(/^\[СПО\] /, '')) + ' получена в ' + y + ' г., до вступления приказа № 436н в силу (01.09.2026): по каким квалификационным требованиям она оценивается (приказ № 206н или № 436н), приказ не говорит.' });
        } else if (y === QUAL_YEAR) {
          push({ el: 'qualYear', text: sText, state: 'data', basis: BASIS.DATA, enterable: false, need: 'точная дата окончания',
            note: 'Год окончания 2026 совпадает с годом вступления приказа № 436н в силу (01.09.2026): нужна точная дата окончания. Если квалификация получена 01.09.2026 или позже, к ней применяется приказ № 436н; если раньше — по каким требованиям она оценивается (приказ № 206н или № 436н), приказ не говорит.' });
        }
      }
    } else {
      // Ординатура-источник (pp_after_ordinatura*, ordinatura_alias, ordinatura_plus_dpo, double_ordinatura).
      const t = trainingRequired(e);
      pushSource();
      if (t === 'ординатура' && src.initial && inp.residencyInfo[fromName]?.kind === 'int') {
        push({ el: 'training', text: sText, state: 'unmet', note: 'Строка требует «подготовка в ординатуре», а у вас интернатура: по тексту строки пункт не выполнен.' });
      }
    }
  }

  // Магистратура (второе высшее).
  for (const a of e.also_requires || []) {
    const list = a.base_education || [];
    if (!list.length) continue;
    const t = clauseText(row, (c) => c.type === 'base' && c.level === 'магистратура');
    const ny = notYet(inp, inp.secondYear, 'магистратуры');
    if (list.some((p) => inp.secondEducation.includes(p))) {
      if (ny) push({ el: 'second', text: t, state: 'data', basis: BASIS.LITERAL, enterable: false, notYet: true, note: ny });
      else push({ el: 'second', text: t, state: 'met' });
    } else push({ el: 'second', text: t, state: 'unmet', note: 'Нужна магистратура по направлению ' + list.map((p) => '«' + p + '»').join(' или ') + '.' });
  }

  // Стаж по специальности. «Более N лет» — строго больше: ровно N лет требование не выполняют.
  const need = e.staj_years_more_than || 0;
  let stajUser = 0; let stajBy = null; let stajMet = true; let stajLeft = 0; let stajKnown = false;
  if (need) {
    const st = userStajFor(inp, e, src.start ? null : src.spec);
    stajUser = st.years; stajBy = st.by; stajKnown = st.known;
    stajMet = stajUser > need;
    // Не выполнено — в оценке срока не меньше 1 месяца, даже если введено ровно N лет (решение R4).
    stajLeft = stajMet ? 0 : Math.max(Math.round((need - stajUser) * 100) / 100, 1 / 12);
    const sj = clauseText(row, (c) => c.type === 'staj_spec');
    const N = need + ' ' + genRu(need, 'года', 'лет');
    let note;
    // Стаж больше N — выполнено, по тексту строки; оговорок о подсчёте нет (решение владельца, шестой круг):
    // условие о перерывах есть только там, где его называет сама строка (стаж на должностях, ниже).
    if (stajMet) note = 'По введённым вами данным стаж по специальности ' + quoteRu(stajBy.replace(/^\[СПО\] /, '')) + ' — ' + fmtYears(stajUser) + ' ' + pluralRu(stajUser, ['год', 'года', 'лет']) + ', больше ' + N + '.';
    else if (stajUser >= need) note = 'Стаж должен быть больше ' + N + ' — по оценке навигатора ещё не меньше 1 месяца.';
    else note = 'Стаж нужно набрать: больше ' + N + ' по одной из специальностей строки' + (stajUser > 0 ? ' (по введённым вами данным — ' + fmtYears(stajUser) + ' ' + pluralRu(stajUser, ['год', 'года', 'лет']) + ')' : '') + '.';
    push({ el: 'staj', text: sj, state: stajMet ? 'met' : 'todo', stajBy, note });
  }

  // ПП.
  const conds0 = condChecks(G, inp, e);
  const credited = creditedPP(G, inp, e);
  const cost = edgeCost(G, inp, e);
  if (e.pp) {
    const ppTexts = row ? row.clauses.filter((c) => c.type === 'pp').map((c) => c.text) : [];
    const dirText = clauseText(row, (c) => c.type === 'pp_direction');
    const dirCond = conds0.find((x) => x.appliesTo === 'pp_direction');
    if (e.pp_by_professional_direction && dirText && dirCond && dirCond.state === 'unmet') push({ el: 'ppDirection', text: dirText, state: 'unmet', note: dirCond.note });
    else if (e.pp_by_professional_direction && dirText) {
      // Пройти такую переподготовку — по тексту строки. Вопрос без ответа в приказе — только засчитывается ли
      // переподготовка, которая у пользователя уже есть: направление в строке не названо (README, «Где навигатор
      // направляет на консультацию»). Условие по дате — отдельным элементом (ниже, в цикле условий).
      push({ el: 'ppDirection', text: dirText, state: 'todo',
        note: 'Нужно пройти профессиональную переподготовку по направлению профессиональной деятельности: специальность переподготовки строка не называет.' });
      if (inp.pps.length) {
        push({ el: 'ppDirHeld', text: dirText, state: 'consult', basis: BASIS.INTERP,
          note: 'Засчитывается ли ваша переподготовка ' + inp.pps.map((x) => quoteRu(x.replace(/^\[СПО\] /, ''))).join(', ') + ' как «профессиональная переподготовка по направлению профессиональной деятельности», приказ не определяет: направление в строке не названо.' });
      }
    }
    for (const s of credited) {
      const info = inp.ppInfo[s];
      const short = s.replace(/^\[СПО\] /, '');
      const ppText = ppTexts.find((t) => t.includes('«' + short + '»')) || ppTexts[0] || null;
      const ny = notYet(inp, info.year, 'переподготовки «' + short + '»');
      if (ny) push({ el: 'pp', text: ppText, state: 'data', basis: BASIS.LITERAL, enterable: false, notYet: true, note: ny });
      else push({ el: 'pp', text: ppText, state: 'met', note: 'Засчитана ваша переподготовка «' + short + '».' });
      if (e.pp_hours_min && info.hours === null) {
        push({ el: 'ppHours', text: ppTexts[0] || null, state: 'data', basis: BASIS.DATA, enterable: true, need: 'объём переподготовки',
          note: 'Засчитывается, если объём вашей переподготовки «' + s.replace(/^\[СПО\] /, '') + '» не менее ' + e.pp_hours_min + ' ч: укажите объём.' });
      }
    }
    if (cost > 0 && !(e.pp_by_professional_direction && !ppTexts.length)) {
      const rest = ppTexts.filter((t) => !credited.some((s) => t.includes('«' + s.replace(/^\[СПО\] /, '') + '»')));
      push({ el: 'pp', text: (rest.length ? rest : ppTexts).join(' и ') || null, state: 'todo', note: cost === 1 ? 'Нужно пройти переподготовку.' : 'Нужно пройти ' + cost + ' переподготовки.' });
    }
  }

  // Повышение квалификации или иное ДПО.
  const conds = conds0;
  for (const d of e.other_dpo || []) {
    const t = dpoText(d);
    // Что строка не называет: у «повышение квалификации по направлению …» — объём и программу; у «дополнительное
    // профессиональное образование по направлению …» — вид и объём (проверка после шестого круга).
    const byDir = /по направлению профессиональной деятельности/.test(t);
    const unnamed = /^повышение квалификации/.test(t) ? 'объём и программу такого повышения квалификации' : 'вид и объём такого образования';
    const c = conds.find((x) => x.appliesTo === 'dpo_other');
    if (c && c.state === 'unmet') push({ el: 'dpo', text: t, state: 'unmet', note: c.note });
    else {
      // Есть ли у пользователя это обучение, навигатор не спрашивает — не хватает данных, путь не «без оговорок» (R13).
      // Условие по дате при нём (I.4 стр. 1 и др.) — отдельный элемент в цикле условий; одинаковый пункт строки сливается.
      push({ el: 'dpo', text: t, state: 'data', basis: BASIS.DATA, enterable: false, need: 'есть ли у вас это обучение',
        note: 'Есть ли у вас ' + quoteRu(t.replace(/\s*\(для лиц, освоивших[^()]*\)\s*$/, '')) + ', навигатор не спрашивает. Если нет — его нужно пройти (в оценке срока — около 1 месяца'
          + (byDir ? '; ' + unnamed + ' строка не называет' : '') + ').' });
    }
  }

  // Стаж на должностях: навигатор его не спрашивает.
  for (const ps of positionStaj(e)) {
    push({ el: 'posStaj', text: ps.text, state: 'data', basis: BASIS.DATA, enterable: false, blocksDone: true, need: 'стаж на должностях',
      note: 'Навигатор стаж на должностях не спрашивает: проверьте по трудовой книжке, есть ли у вас ' + posStajFull(ps) + ' на должностях строки.' });
  }

  // Вторая ординатура (double_ordinatura).
  const missingResidency = missingResidencies(inp, e);
  for (const list of missingResidency) {
    push({ el: 'residency2', text: sText, state: 'todo', note: 'Нужна также ординатура по специальности ' + list.map((x) => '«' + x + '»').join(' или ') + ': это новая ординатура.' });
  }

  // Условия по дате, привязанные к базовому образованию, магистратуре, ординатуре, ПП. Условие при ДПО и переподготовке
  // по направлению — элемент «condDpo» (вопрос, к какой программе оно относится); невыполненное — уже в элементе ДПО.
  for (const c of conds) {
    if (c.appliesTo === 'dpo_other' || c.appliesTo === 'pp_direction') {
      if (c.state === 'consult') {
        push({ el: 'condDpo', text: c.clause, state: 'consult', basis: BASIS.INTERP, note: c.note });
        if (c.baseYearMissing) {
          push({ el: 'condDpoYear', text: c.clause, state: 'data', basis: BASIS.DATA, enterable: true, need: 'год окончания',
            note: 'Укажите год окончания базового образования: при прочтении, что условие ' + quoteRu(c.text.replace(/^\(|\)$/g, '')) + ' относится к базовому образованию, его решает год окончания.' });
        }
      }
      continue;
    }
    push({ el: 'cond', text: c.clause, state: c.state, basis: c.basis, note: c.note, enterable: c.enterable, need: c.need, cond: c });
  }

  // Закрытые для приёма должности — дословно у шага и в карточке цели (app.js: positionsInfo, targetCard); это текст приказа,
  // а не элемент строки и не вопрос для консультации (шестой круг).

  // Оговорка «(с 1 сентября 2027 г.)» к названию специальности-цели шага — не элемент строки: это название специальности
  // в приказе, оно выводится у шага как факт (describeStep: specNameNote), без сравнения с оценкой срока — правила
  // «обучение должно закончиться после даты введения» нет ни в приказе, ни в другом акте (проверка после шестого круга).

  const merged = mergeChecks(checks);
  const basis = weakest(merged.map((c) => c.basis));
  return { checks: merged, basis, cost, credited, need, stajUser, stajBy, stajMet, stajLeft, stajKnown, missingResidency, conds };
}

// Один пункт строки — один элемент с честным состоянием (находка 3 шестого круга): элементы с тем же дословным
// пунктом строки сливаются; состояние — худшее, основание — самое слабое, пояснения — по порядку. Исходные элементы
// остаются в parts: по ним собирается сводка (basisReasons). Элементы «освоить до/после даты» не сливаются —
// их состояние решается по оценке срока пути (pathDeadlines).
const STATE_RANK = { met: 0, todo: 1, data: 2, consult: 3, unmet: 4 };
function mergeChecks(checks) {
  const out = [];
  const byText = new Map();
  for (const c of checks) {
    const mergeable = c.text && STATE_RANK[c.state] !== undefined;
    const prev = mergeable ? byText.get(c.text) : null;
    if (!prev) {
      const x = { ...c, parts: [c] };
      out.push(x);
      if (mergeable) byText.set(c.text, x);
      continue;
    }
    prev.parts.push(c);
    if (STATE_RANK[c.state] > STATE_RANK[prev.state]) prev.state = c.state;
    prev.basis = weakest([prev.basis, c.basis]);
    if (c.note) prev.note = prev.note ? endDotE(prev.note) + ' ' + c.note : c.note;
    const open = prev.parts.filter((p) => p.state !== 'met');
    prev.notYet = open.length > 0 && open.every((p) => p.notYet);
    prev.enterable = prev.parts.some((p) => p.enterable);
    prev.need = (open.find((p) => p.need) || {}).need || prev.need;
    if (c.cond && !prev.cond) prev.cond = c.cond;
  }
  return out;
}

function describeStep(G, inp, edge, fromState, initialSet) {
  const fromIsInitial = fromState !== START && initialSet.has(fromState);
  const fromSpec = fromState === START ? null : specOf(fromState);
  const fromMethod = fromState === START ? null : methodOf(fromState);
  const a = assessEdge(G, inp, edge, { start: fromState === START, spec: fromSpec, method: fromMethod, initial: fromIsInitial, viaUgs: isUgs(edge.from) ? edge.from : null });
  const posStaj = positionStaj(edge);
  const posStajMonths = posStaj.reduce((s, x) => s + x.months, 0);
  const otherDpo = (edge.other_dpo || []).map(dpoText);
  // Месяцы оценки срока — целые, дробный остаток округляется вверх. Стаж на должностях в оценку не входит.
  const months = Math.ceil((edge.kind === 'ordinatura' ? ESTIMATE.residencyMonths : 0)
    + a.missingResidency.length * ESTIMATE.residencyMonths
    + (a.cost ? ppMonthsOne(edge) * a.cost : 0)
    + a.stajLeft * 12
    + (otherDpo.length ? ESTIMATE.pkMonths : 0) - 1e-9);
  const row = rowOf(G, edge.to, edge.row);
  return {
    edgeId: edge.id,
    kind: edge.kind,
    label: KIND_LABEL[edge.kind] || edge.kind,
    from: fromState === START ? inp.base : fromSpec,
    fromIsBase: fromState === START,
    viaUgs: isUgs(edge.from) ? edge.from : null,
    fromMethod,
    fromIsInitial,
    to: edge.to,
    toMethod: resultMethod(edge.kind),
    section: edge.section,
    point: edge.point,
    row: edge.row,
    rowText: row ? row.text : '',
    officialPages: (row && row.official_pdf_pages) || [],
    pp: a.cost,
    ppNominal: edge.pp,
    ppCredited: a.credited,
    ppHours: a.cost && edge.pp_hours_min ? edge.pp_hours_min : null,
    ppHoursExact: !!edge.pp_hours_min,
    ppHoursMin: edge.pp_hours_min || null,
    ppIn: edge.pp_in || [],
    ppGroups: G.ppGroups.get(edge.id) || [],
    ppTargetDiffers: !!edge.pp_target_differs,
    ppByDirection: !!edge.pp_by_professional_direction,
    stajRequired: a.need,
    stajIn: edge.staj_in || [],
    stajUser: a.stajUser,
    stajBy: a.stajBy,
    stajMet: a.stajMet,
    stajLeft: a.stajLeft,
    stajKnown: a.stajKnown,
    posStaj,
    posStajMonths,
    conditions: edge.conditions || [],
    conditionClauses: edge.condition_clauses || [],
    stajPositions: edge.staj_positions || [],
    otherDpo,
    needsDpo: otherDpo.length > 0,
    alsoRequires: edge.also_requires || [],
    secondEducation: (edge.also_requires || []).filter((x) => (x.base_education || []).length)
      .map((x) => ({ programs: x.base_education, held: x.base_education.filter((p) => inp.secondEducation.includes(p)) })),
    missingResidency: a.missingResidency,
    positionsLimitedTo: edge.positions_limited_to || [],
    specNameNote: (G.notes.get(edge.to) || []).some((n) => n.kind === 'valid_from' && n.date && n.date > inp.today) ? G.specs[edge.to].name_full : null,
    note: edge.note || null,
    newResidency: edge.kind === 'ordinatura',
    secondResidency: a.missingResidency.length > 0,
    training: trainingRequired(edge),
    onlyA: edge.kind === 'pp_after_qualification_and_staj' && (fromMethod === METHOD.PP || fromMethod === METHOD.EDU),
    months,
    checks: a.checks,
    basis: a.basis,
  };
}

// Срок по оценке: дата через n месяцев после today (ISO).
function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, d));
  return t.toISOString().slice(0, 10);
}
const ruDate = (iso) => { const [y, m, d] = iso.split('-'); return `${d}.${m}.${y}`; };

// Проверка сроков по пути: «освоить до …» у предстоящего обучения и «сохраняется до …» у специальности.
// Две даты окончания шага:
// - нижняя граница по тексту (low): шаг не может закончиться раньше, чем будет набран стаж «более N лет» этого шага
//   и всех предыдущих (каждый шаг идёт от квалификации предыдущего): today + max(N − введённый стаж) по шагам до этого,
//   строго позже. Если она уже не раньше даты — срок не соблюсти по тексту строки и введённым данным: элемент
//   «не выполнено», основание «по тексту приказа», путь не выводится (проверка после шестого круга);
// - оценка навигатора (end, без стажа на должностях — как оценка срока пути): если по ней срок не соблюдён, а по нижней
//   границе соблюдать можно, — «не хватает данных: успеете ли, зависит от фактического срока вашего обучения».
const LATE_NOTE = ' Успеете ли, зависит от фактического срока вашего обучения: навигатор знает только свою оценку.';
function pathDeadlines(G, inp, steps) {
  let cum = 0;
  // Две нижние границы по стажу: по шагам, где стаж по специальностям строки введён (решает введённые данные), и по всем
  // шагам (стаж не введён — считается как отсутствующий, но пользователь может его указать).
  const bound = { known: { m: 0, by: null }, all: { m: 0, by: null } };
  steps.forEach((s, i) => {
    // Стаж на должностях в оценку срока не входит (README, оценка срока): дата шага — по месяцам оценки пути.
    cum += s.months;
    const end = addMonths(inp.today, cum);
    if (s.stajRequired) {
      const need = Math.max(0, s.stajRequired - (s.stajUser || 0));
      const m = Math.floor(need * 12 + 1e-9);
      const by = { step: i + 1, need: s.stajRequired, user: s.stajUser || 0, known: !!s.stajKnown, ref: 'п. ' + s.section + '.' + s.point + ', стр. ' + s.row };
      if (m > bound.all.m) bound.all = { m, by };
      if (s.stajKnown && m > bound.known.m) bound.known = { m, by };
    }
    const lowK = addMonths(inp.today, bound.known.m);
    const lowA = addMonths(inp.today, bound.all.m);
    const nYears = (n) => n + ' ' + genRu(n, 'года', 'лет');
    const lowText = (b, low) => ' По тексту ' + b.by.ref + ' нужен «стаж работы более ' + nYears(b.by.need) + '»'
      + (b.by.user > 0 ? ', по введённым вами данным — ' + fmtYears(b.by.user) + ' ' + pluralRu(b.by.user, ['год', 'года', 'лет']) : ', по введённым вами данным стажа по специальностям строки нет (его ещё предстоит набрать)')
      + ': стаж будет больше ' + nYears(b.by.need) + ' не раньше ' + ruDate(low) + (b.by.step - 1 !== i ? ' (шаг ' + b.by.step + ' пути)' : '') + ', раньше шаг не закончить.';
    const unknownText = (low) => ' По тексту ' + bound.all.by.ref + ' нужен «стаж работы более ' + nYears(bound.all.by.need) + '»; стаж по специальностям этой строки вы не указали: если его нет, стаж будет больше '
      + nYears(bound.all.by.need) + ' не раньше ' + ruDate(low) + (bound.all.by.step - 1 !== i ? ' (шаг ' + bound.all.by.step + ' пути)' : '') + ' и к этой дате шаг не закончить. Укажите стаж в форме.';
    // Итог по дате: 'text' — не соблюсти по тексту и введённым данным; 'staj' — не соблюсти, если стажа нет (не введён);
    // 'est' — не соблюсти по оценке навигатора; null — соблюдается.
    const verdict = (date) => (bound.known.by && lowK >= date ? 'text' : bound.all.by && lowA >= date ? 'staj' : end > date ? 'est' : null);
    for (const c of s.checks) {
      if (c.state === 'deadline' && c.cond) {
        c.deadline = { date: c.cond.date, dateText: c.cond.dateText, relation: 'до', end };
        const v = verdict(c.cond.date);
        if (v === 'text') {
          c.state = 'unmet'; c.basis = BASIS.LITERAL; c.deadline.late = true; c.deadline.byText = true; c.deadline.low = lowK; s.blocked = true;
          c.note += ': к этой дате обучение не закончить.' + lowText(bound.known, lowK);
        } else if (v === 'staj') {
          c.state = 'data'; c.basis = BASIS.DATA; c.need = 'стаж по специальности'; c.enterable = true; c.deadline.late = true;
          c.note += '.' + unknownText(lowA);
        } else if (v === 'est') {
          c.state = 'data'; c.basis = BASIS.DATA; c.need = 'срок окончания обучения'; c.deadline.late = true;
          c.note += ': по оценке навигатора (не норма приказа) обучение на этом шаге закончится около ' + ruDate(end) + ' — позже срока.' + LATE_NOTE;
        } else {
          c.state = 'todo';
          c.note += '; по оценке навигатора (не норма приказа) обучение на этом шаге закончится около ' + ruDate(end) + '.';
        }
      } else if (c.state === 'deadline_after') {
        c.deadline = { date: c.cond.date, dateText: c.cond.dateText, relation: 'после', end };
        if (end > c.cond.date) { c.state = 'todo'; } else {
          c.state = 'data'; c.basis = BASIS.DATA; c.need = 'срок окончания обучения'; c.deadline.late = true;
          c.note += ': по оценке навигатора (не норма приказа) обучение закончится около ' + ruDate(end) + ' — раньше этой даты.' + LATE_NOTE;
        }
      }
    }
    for (const n of G.notes.get(s.to) || []) {
      if (n.kind !== 'valid_until' || !n.date || cum <= 0) continue;
      const name = quoteRu(G.specs[s.to].name_full);
      const v = verdict(n.date);
      const dl = { date: n.date, dateText: n.text, relation: 'сохраняется до', end, late: true, spec: s.to };
      if (v === 'text') {
        s.blocked = true;
        s.checks.push({ el: 'specUntil', text: G.specs[s.to].name_full, state: 'unmet', basis: BASIS.LITERAL, deadline: { ...dl, low: lowK, byText: true },
          note: 'В приказе специальность названа ' + name + '; к этой дате шаг не закончить.' + lowText(bound.known, lowK) });
      } else if (v === 'staj') {
        s.checks.push({ el: 'specUntil', text: G.specs[s.to].name_full, state: 'data', basis: BASIS.DATA, need: 'стаж по специальности', enterable: true, deadline: dl,
          note: 'В приказе специальность названа ' + name + '.' + unknownText(lowA) });
      } else if (v === 'est') {
        s.checks.push({ el: 'specUntil', text: G.specs[s.to].name_full, state: 'data', basis: BASIS.DATA, need: 'срок окончания обучения', deadline: dl,
          note: 'В приказе специальность названа ' + name + ', а по оценке навигатора (не норма приказа) этот шаг закончится около ' + ruDate(end) + ' — позже этой даты.' + LATE_NOTE });
      }
    }
    s.basis = weakest(s.checks.map((c) => c.basis));
    s.endEstimate = end;
  });
}

// Причины, по которым у шага или строки основание не «по тексту приказа».
// Слитый элемент (mergeChecks) даёт причины своих частей; часть, состояние которой изменил срок пути, берётся
// из самого элемента.
export function basisReasons(checks) {
  const out = [];
  for (const c of checks) {
    const parts = c.parts && c.parts.length > 1 ? c.parts : [c];
    for (const x of parts) {
      if (x.basis === BASIS.LITERAL) continue;
      out.push({ basis: x.basis, el: x.el, text: x.note, enterable: !!x.enterable, notYet: !!x.notYet, need: x.need || null, clause: x.text || null });
    }
  }
  return out;
}
// Все элементы с частями слитых — для проверок и тестов.
export const partsOf = (c) => (c.parts && c.parts.length > 1 ? c.parts : [c]);
export const flatChecks = (checks) => checks.flatMap(partsOf);

// Сводка: «Требуется консультация» — только вопросы, которые приказ оставляет открытыми (основание interpretation),
// у каждого — основание, почему вопрос открыт (basisRef: акт, место, дословный текст); «Не хватает данных» — сведения,
// которые пользователь вносит в форму (fix: 'form') или проверяет по своим документам (fix: 'documents').
// Причины одного вида объединяются общей формулировкой; места (п., стр.) перечисляются.
const ROW_A = '«Высшее и дополнительное профессиональное образование, соответствующее квалификационным требованиям к медицинским и фармацевтическим работникам, по одной из специальностей: …»';
// Основание каждого открытого вопроса — акт, место и дословный текст (без ссылок на файлы навигатора). Место
// (п., стр., страница официальной публикации, текст строки) — ссылкой у каждого места пункта сводки (app.js).
const K1 = 'Приказ № 436н, строки вида ' + ROW_A + ' и стаж работы более 3 лет … и профессиональная переподготовка по специальности …» (текст строки — по ссылке у места): способ получения квалификации по специальности из перечня строка не называет. Нормы, которая прямо засчитывала бы или исключала квалификацию, полученную через профессиональную переподготовку, нет ни в приказе № 436н (п. 1–3 и приложение), ни в Федеральном законе от 29.12.2012 № 273-ФЗ (ст. 76: переподготовка направлена на «приобретение новой квалификации»); официальных разъяснений на дату проверки (14.12.2026) не найдено.';
export const CONSULT_BASIS = Object.freeze({
  interpA: K1,
  interpRow: K1,
  interpDiff: K1,
  eduOnly: 'Приказ № 436н, строки вида ' + ROW_A + ' (текст строки — по ссылке у места): строка называет «высшее и дополнительное профессиональное образование», а квалификация, которую строка пункта этой специальности даёт по одному базовому образованию («Высшее образование – …» без ординатуры и без дополнительного профессионального образования), получена без дополнительного профессионального образования. Подходит ли она под эту строку, приказ не говорит; другой нормы об этом нет.',
  eduOnlyMin: 'Приказ № 436н, строки вида ' + ROW_A + ': строка называет «высшее и дополнительное профессиональное образование», а квалификация только по базовому образованию получена без дополнительного профессионального образования. Подходит ли она под эту строку, приказ не говорит; другой нормы об этом нет.',
  qualYear: 'Строка требует образование, «соответствующее квалификационным требованиям к медицинским и фармацевтическим работникам». Приказ № 436н, п. 3: «Настоящий приказ вступает в силу с 1 сентября 2026 г. и действует до 1 сентября 2032 г.»; п. 2 признаёт утратившим силу приказ Минздрава России от 2 мая 2023 г. № 206н. Положений о квалификации, полученной до 1 сентября 2026 г., в приказе (п. 1–3 и приложение) нет.',
  condDpo: 'Приказ № 436н, текст строки (по ссылке у места): условие «(для лиц, освоивших образовательную программу до 1 сентября 2026 г.)» стоит в конце строки, после пункта о дополнительном профессиональном образовании, и не называет программу, а в строке названы и базовое образование, и дополнительное профессиональное образование.',
  ppDirHeld: 'Приказ № 436н, текст строки (по ссылке у места): строка требует «профессиональная переподготовка по направлению профессиональной деятельности» и не называет ни специальность, ни направление; приказ № 436н это понятие не определяет.',
});
// Ссылки основания на страницы официальной публикации (кроме мест — они ссылками у каждого места).
export const CONSULT_REFS = Object.freeze({
  qualYear: { label: 'приказ № 436н, п. 2 и 3', pages: [1, 2] },
});
const GROUP_TEXT = {
  'interpA|interpretation': 'Засчитывается ли квалификация, полученная через переподготовку, для строк ' + ROW_A + ', приказ прямо не говорит. Эти шаги построены по толкованию А.',
  'interpRow|interpretation': 'Строка недоступна только при толковании Б («не засчитывается»): при толковании А она достижима. Засчитывается ли для неё квалификация, полученная через переподготовку, приказ прямо не говорит.',
  'qualYear|interpretation': 'Ваша квалификация получена до 01.09.2026 и по введённым данным не выполняет ни одной строки своего пункта приказа № 436н ни при каких сведениях, которые можно добавить: по каким квалификационным требованиям она оценивается (приказ № 206н или № 436н), приказ не говорит.',
  'eduOnly|interpretation': 'Подходит ли квалификация, полученная только по базовому образованию, под ' + ROW_A + ', приказ прямо не говорит.',
  'condDpo|interpretation': 'К какой образовательной программе относится условие «для лиц, освоивших образовательную программу до 1 сентября 2026 г.» в конце строки — к дополнительному профессиональному образованию, к базовому образованию или к ординатуре, — текст строки не указывает.',
  'ppDirHeld|interpretation': 'Засчитывается ли ваша переподготовка как «профессиональная переподготовка по направлению профессиональной деятельности», приказ не определяет: направление в строке не названо.',
  // Стаж на должностях — пункт сводки на каждый дословный пункт строки (условие о перерыве или «стаж непрерывной работы»
  // показывается только там, где его называет строка — в самом пункте).
  'posStaj|data': 'Стаж работы на должностях строки навигатор не спрашивает: проверьте по трудовой книжке, есть ли он у вас. Пункт строки:',
  'dpo|data': 'Есть ли у вас повышение квалификации или иное дополнительное профессиональное образование, которого требует строка, навигатор не спрашивает; если нет — его нужно пройти.',
  'qualYear|data': 'Укажите год окончания: по каким квалификационным требованиям оценивается квалификация, полученная до 01.09.2026 (приказ № 206н или № 436н), приказ не говорит.',
  'qualYear|data|точная дата окончания': 'Нужна точная дата окончания квалификации: год 2026 совпадает с годом вступления приказа № 436н в силу (01.09.2026, п. 3). Если квалификация получена 01.09.2026 или позже, к ней применяется приказ № 436н; если раньше — по каким требованиям она оценивается (приказ № 206н или № 436н), приказ не говорит.',
  'condDpoYear|data': 'Укажите год окончания базового образования: при прочтении, что условие «для лиц, освоивших образовательную программу до 1 сентября 2026 г.» относится к базовому образованию, его решает год окончания.',
  'profile|data': 'Профиль (направленность) образовательной программы, который называет строка, навигатор не спрашивает: проверьте его по диплому.',
  'heldDpo|data': 'Строка недоступна для обучения, которое ещё предстоит: условие «для лиц, освоивших образовательную программу до …» к нему уже не выполняется. Если такое обучение (повышение квалификации, дополнительное профессиональное образование или переподготовка по направлению профессиональной деятельности) у вас уже есть и окончено до этой даты, строка может быть выполнена; навигатор это не спрашивает.',
};
// extra — другие результаты solve, пути которых тоже показаны (блок «Без новой ординатуры»): их места объединяются.
// paths — сколько путей основного результата показано; extraPaths — сколько путей каждого extra (по умолчанию paths).
// rows: false — строки пункта не учитываются; skipDoneRows — только строки, которые не «выполнены».
// items — готовые пункты от интерфейса (разница толкований, квалификация только по образованию): {basis, el, text, where, origin}.
// У каждого места — откуда оно (origins[место]): {kind: 'paths' | 'extra' | 'row' | 'other', row, path}.
export function consultationItems(G, res, { paths = 5, extra = [], extraPaths = null, rows = true, skipDoneRows = false, items: given = [] } = {}) {
  const sp = G.specs[res.target];
  const items = new Map();
  const addOrigin = (o, where, origin) => {
    const list = (o[where] ||= []);
    if (!list.some((x) => x.kind === origin.kind && x.row === origin.row && x.path === origin.path)) list.push(origin);
  };
  const add = (where, r, origin) => {
    // «Образование ещё не получено» — не вопрос для консультации и не недостающие данные: сказано в статусе строки.
    if (r.notYet) return;
    // Группа — вид элемента и основание; где одна формулировка не годится для всех случаев — ещё и то, чего не хватает
    // (need), или дословный пункт строки (стаж на должностях).
    const g0 = r.el + '|' + r.basis;
    const gk = r.need && GROUP_TEXT[g0 + '|' + r.need] ? g0 + '|' + r.need : g0;
    const quote = r.el === 'posStaj' && r.clause ? r.clause : null;
    const k = GROUP_TEXT[gk] ? gk + (quote ? '|' + quote : '') : r.basis + '|' + r.text;
    if (!items.has(k)) {
      items.set(k, {
        basis: r.basis, text: GROUP_TEXT[gk] || r.text, quote, enterable: !!r.enterable, el: r.el, where: [], origins: {},
        basisRef: r.basis === BASIS.INTERP ? CONSULT_BASIS[r.el] || r.basisRef || '' : '',
        fix: r.basis === BASIS.DATA ? (r.enterable ? 'form' : 'documents') : null,
      });
    }
    const it = items.get(k);
    if (r.enterable) { it.enterable = true; it.fix = 'form'; }
    if (!it.where.includes(where)) it.where.push(where);
    addOrigin(it.origins, where, origin);
  };
  [res, ...extra].forEach((r0, i) => {
    const n = i === 0 ? paths : (Array.isArray(extraPaths) ? extraPaths[i - 1] : extraPaths) ?? paths;
    (r0.paths || []).slice(0, n).forEach((p, j) => {
      const origin = { kind: i === 0 ? 'paths' : 'extra', row: null, path: j + 1 };
      for (const s of p.steps) {
        const where = `п. ${s.section}.${s.point}, стр. ${s.row}`;
        for (const r of basisReasons(s.checks)) add(where, r, origin);
      }
    });
  });
  if (sp && rows) {
    for (const row of res.rows) {
      const where = `п. ${sp.section}.${sp.point}, стр. ${row.row}`;
      const origin = { kind: 'row', row: row.row, path: null };
      if (skipDoneRows && row.status === 'done') continue;
      if (row.status !== 'unavailable') {
        for (const r of row.reasons) add(r.where || where, r, origin);
      } else if (row.reason === 'interp') add(where, { basis: BASIS.INTERP, el: 'interpRow', text: GROUP_TEXT['interpRow|interpretation'] }, origin);
      else if (row.heldUnknown) add(where, { basis: BASIS.DATA, el: 'heldDpo', text: GROUP_TEXT['heldDpo|data'] }, origin);
    }
  }
  for (const g of given) for (const w of g.where) add(w, g, g.origin || { kind: 'other', row: null, path: null });
  return [...items.values()].sort((a, b) => BASIS_RANK[b.basis] - BASIS_RANK[a.basis]);
}

// ── Решение для цели ─────────────────────────────────────────────────────

export function solve(G, input, opts = {}) {
  const inp = normInput(input, G);
  const limit = opts.limit ?? 50;
  const hardCap = opts.hardCap ?? 5000;
  const target = inp.target;
  const dist = distances(G, inp);
  const best = minPPFromDist(dist, target);
  const initialSet = initialStates(inp);
  const withRows = opts.rows !== false;
  // Строки при другом толковании и с флажком новой ординатуры — с проверкой путей (сроки по тексту приказа решают,
  // достижима ли строка).
  let rowsA = null;
  if (withRows && inp.interpretation === 'B') {
    const inpA = { ...inp, interpretation: 'A' };
    rowsA = rowStatuses(G, inpA, distances(G, inpA), initialSet, null, true);
  }
  // Флажок новой ординатуры выключен: строки, которые достижимы с ним, — «Недоступно без новой ординатуры» (находка 11).
  let rowsN = null;
  if (withRows && !inp.allowNewResidency) {
    const inpN = { ...inp, allowNewResidency: true };
    rowsN = rowStatuses(G, inpN, distances(G, inpN), initialSet, null, true);
  }
  const held = initialSet.has(key(target, METHOD.ORD)) || initialSet.has(key(target, METHOD.INT)) ? 'ord' : initialSet.has(key(target, METHOD.PP)) ? 'pp' : null;
  const result = {
    target, minPP: best, paths: [], hasMore: false, totalFound: 0, truncated: false, held,
    rows: withRows ? rowStatuses(G, inp, dist, initialSet, rowsA, true, rowsN) : [], input: inp,
    targetNotes: G.notes.get(target) || [],
  };
  if (best === null) return result;
  const bound = best + 1;

  const found = [];
  let truncated = false;
  const visited = new Set([target]);
  const stack = [];
  const push = () => {
    found.push(stack.slice().reverse());
    if (found.length >= hardCap) truncated = true;
  };

  function dfs(state, acc) {
    if (truncated) return;
    if (initialSet.has(state)) { push(); return; } // квалификация уже есть — путь начинается с неё
    for (const p of predecessors(G, inp, state)) {
      if (truncated) return;
      const cost = acc + edgeCost(G, inp, p.edge);
      if (p.fromState === START) {
        if (cost > bound) continue;
        stack.push({ edge: p.edge, fromState: START });
        push();
        stack.pop();
        continue;
      }
      const d = dist.get(p.fromState);
      if (d === undefined || cost + d > bound) continue;
      const fs = specOf(p.fromState);
      if (visited.has(fs)) continue;
      visited.add(fs);
      stack.push({ edge: p.edge, fromState: p.fromState });
      dfs(p.fromState, cost);
      stack.pop();
      visited.delete(fs);
    }
  }
  for (const m of ALL_METHODS) {
    const k = key(target, m);
    if (dist.has(k) && dist.get(k) <= bound) dfs(k, 0);
  }

  const seen = new Set();
  const paths = [];
  const blockedPaths = [];
  for (const raw of found) {
    const sig = raw.map((s) => s.edge.id + '@' + s.fromState).join('>') || 'held';
    if (seen.has(sig)) continue;
    seen.add(sig);
    const steps = raw.map((s) => describeStep(G, inp, s.edge, s.fromState, initialSet));
    pathDeadlines(G, inp, steps);
    const pp = steps.reduce((a, s) => a + s.pp, 0);
    const basis = weakest(steps.map((s) => s.basis));
    // Срок «освоить до …» / «сохраняется до …» по тексту строки и введённому стажу не соблюсти — путь не выводится.
    if (steps.some((s) => s.blocked)) { blockedPaths.push({ pp, steps }); continue; }
    paths.push({
      pp,
      steps,
      basis,
      stajRequired: steps.reduce((a, s) => a + s.stajRequired, 0),
      stajLeft: steps.reduce((a, s) => a + s.stajLeft, 0),
      posStaj: steps.flatMap((s) => s.posStaj),
      posStajMonths: steps.reduce((a, s) => a + s.posStajMonths, 0),
      needsDpo: steps.some((s) => s.needsDpo),
      months: steps.reduce((a, s) => a + s.months, 0),
      newResidency: steps.some((s) => s.newResidency || s.secondResidency),
      onlyA: steps.some((s) => s.onlyA),
      alreadyHeld: raw.length === 0,
    });
  }
  // Порядок: число ПП, затем основание (по тексту приказа — раньше), затем оценка срока, затем число шагов.
  paths.sort((a, b) => a.pp - b.pp || BASIS_RANK[a.basis] - BASIS_RANK[b.basis] || a.months - b.months || a.steps.length - b.steps.length);
  result.truncated = truncated;
  result.blockedCount = blockedPaths.length;
  if (blockedPaths.length) {
    // Наименьшее число ПП — по путям, которые можно пройти; если таких нет среди перебранных, пути не выводятся,
    // а причина — срок по тексту приказа (blockedNote).
    result.minPP = paths.length ? Math.min(...paths.map((p) => p.pp)) : null;
    if (!paths.length) {
      // Пример — путь с наименьшим числом ПП, срок которого не соблюсти по самой цели, если такой есть.
      const sorted = blockedPaths.slice().sort((a, b) => a.pp - b.pp);
      const bp = sorted.find((x) => x.steps.at(-1).blocked) || sorted[0];
      const c = bp.steps.flatMap((s) => s.checks).find((x) => x.deadline && x.deadline.byText);
      const chain = bp.steps.map((s) => quoteRu(s.to.replace(/^\[СПО\] /, '')) + ' (п. ' + s.section + '.' + s.point + ', стр. ' + s.row + ')').join(' → ');
      result.blockedNote = c ? 'например, на пути ' + chain + ': ' + lowerFirst(c.note) : null;
    }
  }
  result.totalFound = paths.length;
  result.hasMore = truncated || paths.length > limit;
  const lit = paths.filter((p) => p.basis === BASIS.LITERAL);
  result.literalFound = lit.length;
  result.literalMinPP = lit.length ? Math.min(...lit.map((p) => p.pp)) : null;
  result.paths = paths.slice(0, limit);
  return result;
}

// ── Строки целевого пункта ───────────────────────────────────────────────

const quoted = (s) => '«' + String(s).replace(/^\[СПО\] /, '') + '»';
const orList = (list) => list.map(quoted).join(' или ');

export const ROW_REASON = Object.freeze({
  base: 'Недоступно при вашем образовании',
  second: 'Недоступно: нужна также магистратура',
  double: 'Недоступно: нужна также вторая ординатура',
  newres: 'Недоступно без новой ординатуры',
  source: 'Недоступно: нет квалификации, которую требует строка',
  interp: 'Недоступно при толковании «не засчитывается»',
  cond: 'Недоступно: не выполнено условие строки по дате освоения образовательной программы',
  // Строка называет только ординатуру — интернатура пункт не выполняет (по тексту строки; акта, который приравнивает
  // интернатуру к ординатуре для этих строк, не найдено; строки «в интернатуре или ординатуре» интернатурой выполняются).
  training: 'Недоступно: строка требует подготовки в ординатуре, у вас интернатура',
  // Срок «освоить до …» или «сохраняется до …» по тексту строки и введённому стажу не соблюсти ни на одном пути.
  deadline: 'Недоступно: срок по тексту приказа не соблюсти',
});

// Условие по дате у магистратуры строки: « (только если освоена до 1 февраля 2023 г.)» или ''.
function secondCondText(e) {
  const c = (e.condition_clauses || []).find((x) => x.applies_to === 'second_education');
  return c ? ' (только если освоена ' + c.relation + ' ' + c.date_text + ' — п. ' + e.section + '.' + e.point + ', стр. ' + e.row + ')' : '';
}

// Оценка одного ребра строки: что выполнено, что достижимо, что мешает.
function evalEdge(G, inp, e, dist, initialSet) {
  const r = { edge: e, block: null, blockText: null, cite: null, total: null, done: false, missing: [], needs: [], checks: [], basis: BASIS.LITERAL };
  const row = rowOf(G, e.to, e.row);
  if (!eduMatch(G, inp, e)) { r.block = 'base'; r.cite = baseClause(row); return r; }
  const sec = missingSecondEducation(inp, e);
  if (sec.length) {
    r.block = 'second';
    r.blockText = 'Недоступно: нужна также магистратура по направлению ' + sec.map(orList).join(' и ') + secondCondText(e);
    r.cite = clauseText(row, (c) => c.type === 'base' && c.level === 'магистратура');
    return r;
  }
  const miss = missingResidencies(inp, e);
  if (miss.length && !(inp.allowNewResidency && inp.residencies.includes(e.from))) {
    r.block = 'double';
    r.blockText = inp.residencies.includes(e.from)
      ? 'Недоступно: нужна также ординатура по специальности ' + miss.map(orList).join(' и ')
      : 'Недоступно: нужны ординатуры по специальностям ' + [quoted(e.from), ...miss.map(orList)].join(' и ');
    r.cite = sourceClause(row);
    return r;
  }
  const conds = condChecks(G, inp, e);
  const bad = conds.find((c) => c.state === 'unmet');
  if (bad) {
    r.block = 'cond';
    r.blockText = ROW_REASON.cond + ': ' + lowerFirst(bad.note);
    r.cite = bad.clause;
    r.heldUnknown = !!bad.heldUnknown;
    return r;
  }
  if (e.kind === 'ordinatura') {
    if (inp.residencies.includes(e.to)) {
      if (e.training === 'ординатура' && inp.residencyInfo[e.to].kind === 'int') {
        if (!inp.allowNewResidency) { r.block = 'training'; r.cite = sourceClause(row); return r; }
      } else {
        const a = assessEdge(G, inp, e, { start: true });
        r.checks = a.checks.filter((c) => c.el !== 'residency');
        const ny = notYet(inp, inp.residencyInfo[e.to].year, 'ординатуры «' + e.to + '»');
        r.checks.unshift(ny
          ? { el: 'residency', text: sourceClause(row), state: 'data', basis: BASIS.LITERAL, notYet: true, note: ny }
          : { el: 'residency', text: sourceClause(row), state: 'met', basis: BASIS.LITERAL });
        r.basis = weakest(r.checks.map((c) => c.basis));
        r.heldSource = true; r.ownResidency = true;
        // «Выполнено» — только если выполнены все элементы строки (решение R1).
        r.done = r.checks.every((c) => c.state === 'met'); r.total = 0; return r;
      }
    }
    if (!inp.allowNewResidency) { r.block = 'newres'; r.cite = sourceClause(row); return r; }
  }
  // Интернатура там, где строка требует ординатуру: недоступно по тексту строки, если ординатуры по этой специальности
  // нет и в пути (новая ординатура при флажке даёт состояние ord — тогда строка оценивается по пути через неё).
  if (ORD_SOURCE_KINDS.has(e.kind) && !isUgs(e.from) && internBlocked(inp, e, e.from) && dist.get(key(e.from, METHOD.ORD)) === undefined) {
    r.block = 'training'; r.cite = sourceClause(row); return r;
  }
  const c = edgeCost(G, inp, e);
  let bestD = null;
  let held = null;
  let bestS = null;
  for (const s of sourceStates(G, inp, e)) {
    const d = dist.get(s);
    if (d === undefined) continue;
    if (s === START || initialSet.has(s)) held = held || s;
    if (bestD === null || d < bestD) { bestD = d; bestS = s; }
  }
  if (bestD === null) {
    r.block = 'source';
    r.blockText = ORD_SOURCE_KINDS.has(e.kind) ? 'Недоступно: нет ' + (trainingRequired(e) === 'ординатура' ? 'ординатуры' : 'интернатуры или ординатуры') + ', которую требует строка' : ROW_REASON.source;
    r.cite = sourceClause(row);
    return r;
  }
  r.total = bestD + c;
  const srcState = held || bestS;
  const a = assessEdge(G, inp, e, srcState === START
    ? { start: true }
    : { start: false, spec: specOf(srcState), method: methodOf(srcState), initial: initialSet.has(srcState), viaUgs: isUgs(e.from) ? e.from : null });
  r.checks = a.checks;
  r.basis = a.basis;
  const add = (code, text) => { r.needs.push(code); r.missing.push(text); };
  if (e.kind === 'ordinatura') add('residency', 'ординатура по этой специальности');
  if (!held) {
    if (isUgs(e.from)) add('source', 'интернатура или ординатура по специальности группы ' + quoted(e.from.replace('УГС: ', '')));
    else if (ORD_SOURCE_KINDS.has(e.kind)) add('source', (trainingRequired(e) === 'ординатура' ? 'ординатура' : 'интернатура или ординатура') + ' по специальности ' + quoted(e.from));
    else add('source', 'квалификация по специальности ' + quoted(e.from));
    // Источник будет получен на предыдущих шагах: проверки «вашей» квалификации к нему не относятся.
  }
  if (a.need && !a.stajMet) add('staj', 'стаж работы более ' + a.need + ' ' + genRu(a.need, 'года', 'лет') + ' по одной из специальностей строки');
  if (c > 0) add('pp', e.pp_by_professional_direction && !(G.ppGroups.get(e.id) || []).length ? 'профессиональная переподготовка по направлению профессиональной деятельности' : c === 1 ? 'переподготовка' : c + ' переподготовки');
  for (const ps of positionStaj(e)) add('posStaj', 'стаж на должностях ' + posStajText(ps));
  if ((e.other_dpo || []).length) {
    const pk = e.other_dpo.some((t) => /повышение квалификации/.test(t));
    add('dpo', pk ? 'повышение квалификации' : 'дополнительное профессиональное образование');
  }
  for (const list of miss) add('residency2', 'ординатура по специальности ' + orList(list));
  r.heldSource = !!held;
  // «Выполнено по введённым вами данным» — только если каждый элемент строки выполнен: элемент «нужны данные»,
  // «требуется консультация», «нужно сделать» или «не выполнено» строку выполненной не делает (решение R1).
  r.done = r.missing.length === 0 && c === 0 && !!held && a.checks.every((x) => x.state === 'met');
  return r;
}

// Строка пункта специальности spec, которую имеющаяся у пользователя квалификация (способ method: ord / int — своя
// ординатура или интернатура, pp — своя переподготовка) выполняет по введённым данным.
// Возвращает {section, point, row} (строка выполнена), {section, point, row: null, pending: [...]} (ни одна строка
// не выполнена, но это решают сведения, которые пользователь не указал: ординатура, магистратура, год, уровень, стаж,
// профиль и т. п.) или null (по введённым данным ни одна строка своего пункта не выполнима: базовое образование,
// условие по дате, вид подготовки решают это по тексту). Проверяются рёбра, источник которых у пользователя уже есть.
const NEED_TEXT = {
  'год окончания': 'год окончания',
  'точная дата окончания': 'точная дата окончания',
  'уровень образования': 'уровень образования',
  'профиль программы': 'профиль образовательной программы (по диплому)',
  'стаж на должностях': 'стаж на должностях строки (по трудовой книжке)',
  'есть ли у вас это обучение': 'дополнительное профессиональное образование, названное в строке',
  'объём переподготовки': 'объём переподготовки в часах',
};
const ENTERABLE_NEEDS = new Set(['год окончания', 'уровень образования', 'объём переподготовки']);
function heldQualRow(G, inp, spec, method) {
  if (!inp._qualRows) Object.defineProperty(inp, '_qualRows', { value: new Map(), enumerable: false });
  const k = spec + '|' + method;
  if (inp._qualRows.has(k)) return inp._qualRows.get(k);
  inp._qualRows.set(k, null); // защита от цикла: пока проверка идёт, квалификация не считается подтверждённой
  const initialSet = initialStates(inp);
  const dist0 = new Map([[START, 0], ...[...initialSet].map((s) => [s, 0])]);
  const want = method === METHOD.INT ? METHOD.ORD : method;
  const sp = G.specs[spec];
  let found = null;
  const pending = [];
  for (const e of G.inEdges.get(spec) || []) {
    if (resultMethod(e.kind) !== want) continue;
    const r = evalEdge(G, inp, e, dist0, initialSet);
    if (r.done) { found = { section: e.section, point: e.point, row: e.row }; break; }
    // Что решает строку: только сведения, которые пользователь не указал (или не может указать в форме).
    const needs = [];
    let enterable = false;
    if (r.block === 'source') {
      needs.push(isUgs(e.from) ? 'интернатура или ординатура по специальности укрупнённой группы, названной в строке'
        : ORD_SOURCE_KINDS.has(e.kind) ? (trainingRequired(e) === 'ординатура' ? 'ординатура, названная в строке' : 'интернатура или ординатура, названная в строке')
          : 'квалификация и стаж, названные в строке');
      enterable = true;
    } else if (r.block === 'second') { needs.push('магистратура, названная в строке'); enterable = true; }
    else if (r.block === 'double') { needs.push('вторая ординатура, названная в строке'); enterable = true; }
    else if (r.block) continue; // базовое образование, условие по дате, вид подготовки — решено по тексту
    else {
      if (edgeCost(G, inp, e) > 0) continue; // своя переподготовка в строке не засчитана (объём, специальность)
      if (r.checks.some((c) => c.state === 'unmet' || c.state === 'consult')) continue;
      for (const c of r.checks.flatMap(partsOf)) {
        if (c.state === 'met' || c.notYet) continue;
        if (c.el === 'staj' && c.state === 'todo') { needs.push('стаж работы, названный в строке'); enterable = true; continue; }
        if (c.state === 'todo' || c.state === 'deadline' || c.state === 'deadline_after') { needs.length = 0; break; }
        const n = (c.el === 'cond' && c.cond && c.cond.whose && /^(год|точная дата) окончания$/.test(c.need || '') ? c.need + ' ' + c.cond.whose : null)
          || NEED_TEXT[c.need] || c.need || 'данные';
        if (!needs.includes(n)) needs.push(n);
        if (ENTERABLE_NEEDS.has(c.need)) enterable = true;
      }
      if (!needs.length) continue;
    }
    pending.push({ row: e.row, needs: [...new Set(needs)], enterable });
  }
  if (!found && pending.length) {
    const byRow = new Map();
    for (const p of pending) {
      const x = byRow.get(p.row);
      if (!x) byRow.set(p.row, { ...p });
      else { x.needs = [...new Set([...x.needs, ...p.needs])]; x.enterable = x.enterable || p.enterable; }
    }
    found = { section: sp.section, point: sp.point, row: null, pending: [...byRow.values()].sort((a, b) => a.row - b.row) };
  }
  inp._qualRows.set(k, found);
  return found;
}

// Ссылка на строку приказа для пояснения навигатора: п., стр., страницы официальной публикации, текст строки.
function rowRef436(G, spec, n) {
  const sp = G.specs[spec];
  const r = rowOf(G, spec, n);
  return { section: sp.section, point: sp.point, row: n, pages: (r && r.official_pdf_pages) || [], text: r ? r.text : '' };
}

const BLOCK_ORDER = ['cond', 'training', 'second', 'double', 'newres', 'source', 'base'];

function rowStatuses(G, inp, dist, initialSet, rowsA, withPaths = true, rowsN = null) {
  const sp = G.specs[inp.target];
  if (!sp) return [];
  const node = G.edu[inp.base];
  const sectionMismatch = !node || ((sp.section === 'II') !== (node.level === 'среднее профессиональное'));
  const edges = G.inEdges.get(inp.target) || [];
  return sp.rows.map((row) => {
    const re = edges.filter((e) => e.row === row.row);
    const evals = sectionMismatch ? [] : re.map((e) => evalEdge(G, inp, e, dist, initialSet));
    // Среди выполненных — с самым сильным основанием.
    const dones = evals.filter((x) => x.done).sort((a, b) => BASIS_RANK[a.basis] - BASIS_RANK[b.basis]);
    const done = dones[0];
    let best = null;
    for (const x of evals) {
      if (x.total === null) continue;
      if (!best || x.total < best.total
        || (x.total === best.total && (BASIS_RANK[x.basis] < BASIS_RANK[best.basis]
          || (x.basis === best.basis && x.missing.length < best.missing.length)))) best = x;
    }
    const status = done ? 'done' : best ? 'reachable' : 'unavailable';
    let reason = null;
    let reasonText = null;
    let cite = null;
    if (status === 'unavailable') {
      const rowA = rowsA && rowsA.find((x) => x.row === row.row);
      const rowN = rowsN && rowsN.find((x) => x.row === row.row);
      const blocks0 = evals.filter((x) => x.block);
      const pick0 = BLOCK_ORDER.map((b) => blocks0.find((x) => x.block === b)).find(Boolean);
      if (rowA && rowA.status !== 'unavailable') {
        // Пункт строки, о котором вопрос К1, — дословно (находка проверки после шестого круга).
        reason = 'interp';
        reasonText = ROW_REASON.interp + ': по толкованию А строка достижима; засчитывается ли для неё квалификация, полученная через переподготовку, приказ прямо не говорит';
        const qe = re.find((e) => e.kind === 'pp_after_qualification_and_staj');
        cite = qe ? sourceClause(row) : null;
      } else if (rowN && rowN.status !== 'unavailable' && pick0 && (pick0.block === 'source' || pick0.block === 'newres')) {
        // Одна формулировка для всех строк, которые открывает новая ординатура; невыполненный пункт — дословно (cite).
        reason = 'newres';
        reasonText = ROW_REASON.newres;
        cite = pick0.cite;
      } else {
        const blocks = evals.filter((x) => x.block);
        const pick = BLOCK_ORDER.map((b) => blocks.find((x) => x.block === b)).find(Boolean);
        reason = pick ? pick.block : 'base';
        reasonText = (pick && pick.blockText) || ROW_REASON[reason];
        cite = pick ? pick.cite : baseClause(row);
        if (sectionMismatch) cite = baseClause(row);
      }
    }
    const pickEval = done || best;
    let missing = status === 'reachable' ? best.missing.slice() : [];
    // Если источников в строке несколько, не называть один случайный.
    if (status === 'reachable' && best.needs.includes('source') && new Set(re.map((e) => e.from)).size > 1) {
      const i = best.needs.indexOf('source');
      missing[i] = ORD_SOURCE_KINDS.has(best.edge.kind)
        ? (trainingRequired(best.edge) === 'ординатура' ? 'ординатура' : 'интернатура или ординатура') + ' по одной из специальностей строки'
        : 'квалификация по одной из специальностей строки';
    }
    let checks = pickEval ? pickEval.checks : [];
    // Недоступна только при Б — вопрос толкования; недоступна по условию «до …» при ДПО, которое у пользователя может уже
    // быть, — не хватает данных (находка 16); остальное — по тексту строки (в том числе интернатура вместо ординатуры).
    const heldUnknown = status === 'unavailable' && reason === 'cond' && !!(evals.find((x) => x.block === 'cond') || {}).heldUnknown;
    let basis = status === 'unavailable' ? (reason === 'interp' ? BASIS.INTERP : heldUnknown ? BASIS.DATA : BASIS.LITERAL) : pickEval.basis;
    const where = `п. ${sp.section}.${sp.point}, стр. ${row.row}`;
    let reasons = basisReasons(checks).map((x) => ({ ...x, where }));
    let bestPath = null;
    // Основание строки — основание лучшего пути, который кончается этой строкой при её наименьшем числе ПП (решение D5):
    // так в строку попадают недостающие данные предыдущих шагов, сроки «освоить до …» и «сохраняется до …», толкование.
    let minPP = done ? 0 : best ? best.total : null;
    let deadlineBlocked = null;
    if (status === 'reachable' && withPaths) {
      const bp = bestPathForRow(G, inp, dist, initialSet, evals.filter((x) => x.total !== null), best.total);
      bestPath = bp.path;
      // Ни один путь к строке не соблюдает срок «освоить до …» / «сохраняется до …» по тексту строки и введённому стажу.
      if (!bestPath && bp.blocked) deadlineBlocked = bp.blocked;
      // Простого пути с числом ПП строки нет (кратчайший путь к источнику проходит через саму цель): число ПП строки —
      // по найденному простому пути (решение по проверке пятого круга).
      if (bestPath && bestPath.pp > minPP) minPP = bestPath.pp;
      if (bestPath) {
        const last = bestPath.steps[bestPath.steps.length - 1];
        checks = last.checks;
        basis = bestPath.basis;
        reasons = bestPath.steps.flatMap((s, i) => basisReasons(s.checks).map((x) => ({
          ...x, where: `п. ${s.section}.${s.point}, стр. ${s.row}`, step: i + 1, prior: i < bestPath.steps.length - 1,
        })));
      }
    }
    let status2 = status;
    if (deadlineBlocked) {
      const c = deadlineBlocked.steps.flatMap((x) => x.checks).find((x) => x.deadline && x.deadline.byText);
      status2 = 'unavailable';
      reason = 'deadline';
      reasonText = ROW_REASON.deadline + ': ' + lowerFirst(c.note);
      cite = c.text;
      basis = BASIS.LITERAL;
      checks = []; reasons = []; minPP = null; missing = [];
    }
    // Состояние «освоить до/после даты» без проверки по пути не остаётся «по тексту приказа»: срок обучения — данные.
    const DL = new Set(['deadline', 'deadline_after']);
    if (checks.some((c) => DL.has(c.state))) {
      checks = checks.map((c) => (DL.has(c.state)
        ? { ...c, state: 'data', basis: BASIS.DATA, need: 'срок окончания обучения', parts: undefined, note: endDotE(c.note) + ' Успеете ли к этой дате, навигатор не проверил: пути к строке нет.' } : c));
      basis = weakest([basis, BASIS.DATA]);
      reasons = basisReasons(checks).map((x) => ({ ...x, where }));
    }
    const deadlines = (bestPath ? bestPath.steps.flatMap((s) => s.checks) : checks).filter((c) => c.deadline).map((c) => ({
      el: c.el, relation: c.deadline.relation, dateText: c.deadline.dateText, date: c.deadline.date, late: !!c.deadline.late, end: c.deadline.end, spec: c.deadline.spec || null,
    }));
    // Достижимо без переподготовки, а все элементы — «выполнено» или «нужны данные»: делать ничего не нужно, нужны данные
    // (или окончание обучения, если год окончания позже текущего). Статус строки говорит именно это.
    let pending = null;
    let pendingNeeds = [];
    if (status2 === 'reachable' && minPP === 0 && (!bestPath || bestPath.steps.length === 1)
      && checks.length && checks.every((c) => c.state === 'met' || c.state === 'data') && checks.some((c) => c.state === 'data')) {
      const data = checks.filter((c) => c.state === 'data');
      pending = data.every((c) => c.notYet) ? 'notYet' : 'data';
      pendingNeeds = [...new Set(data.filter((c) => !c.notYet).map((c) => c.need || 'данные'))];
    }
    return {
      row: row.row, text: row.text, status: status2, minPP,
      pending, pendingNeeds,
      heldUnknown,
      reason, reasonText, cite,
      baseOk: reason !== 'base',
      blockedPath: deadlineBlocked ? { steps: deadlineBlocked.steps.map((s) => ({ section: s.section, point: s.point, row: s.row, from: s.from, to: s.to })) } : null,
      needs: status2 === 'reachable' ? best.needs : [],
      missing,
      edgeKind: pickEval ? pickEval.edge.kind : null,
      kinds: row.edge_kinds, clauses: row.clauses, positions: row.positions,
      officialPages: row.official_pdf_pages || [],
      checks, basis, reasons, deadlines,
      path: bestPath ? { steps: bestPath.steps.map((s) => ({ section: s.section, point: s.point, row: s.row, from: s.from, to: s.to, fromIsBase: s.fromIsBase, newResidency: s.newResidency || s.secondResidency })), months: bestPath.months, basis: bestPath.basis } : null,
      done: status2 === 'done',
      note: (pickEval && pickEval.edge.note) || (re.find((e) => e.note) || {}).note || null,
    };
  });
}

// Простые пути к состоянию state с числом ПП не больше bound (по умолчанию dist[state]): массивы шагов {edge, fromState}
// в прямом порядке. Пути, которые проходят через специальности из avoid, отсекаются.
function cheapestPathsTo(G, inp, dist, initialSet, state, avoid, cap, bound0) {
  const bound = bound0 ?? dist.get(state);
  if (bound === undefined || dist.get(state) === undefined) return [];
  if (state === START || initialSet.has(state)) return [[]];
  const out = [];
  const visited = new Set([...avoid, specOf(state)]);
  const stack = [];
  function dfs(st, acc) {
    if (out.length >= cap) return;
    if (initialSet.has(st)) { out.push(stack.slice().reverse()); return; }
    for (const p of predecessors(G, inp, st)) {
      if (out.length >= cap) return;
      const cost = acc + edgeCost(G, inp, p.edge);
      if (p.fromState === START) {
        if (cost > bound) continue;
        stack.push({ edge: p.edge, fromState: START });
        out.push(stack.slice().reverse());
        stack.pop();
        continue;
      }
      const d = dist.get(p.fromState);
      if (d === undefined || cost + d > bound) continue;
      // Своя квалификация пользователя — начало пути, даже если это сама цель (своя ординатура по цели → источник строки
      // → цель): путь к строке есть, и он показывается (находка 15).
      if (initialSet.has(p.fromState)) {
        stack.push({ edge: p.edge, fromState: p.fromState });
        out.push(stack.slice().reverse());
        stack.pop();
        continue;
      }
      const fs = specOf(p.fromState);
      if (visited.has(fs)) continue;
      visited.add(fs);
      stack.push({ edge: p.edge, fromState: p.fromState });
      dfs(p.fromState, cost);
      stack.pop();
      visited.delete(fs);
    }
  }
  dfs(state, 0);
  return out;
}

// Лучший путь, который кончается строкой (одним из её рёбер evals) при наименьшем числе ПП строки:
// по основанию, затем по оценке срока, затем по числу шагов — как пути в solve.
// total — число ПП строки; если простого пути с таким числом нет (кратчайший путь к источнику проходит через саму
// цель — так бывает при countEduOnly), ищется путь с числом ПП на 1, 2, 3 больше; p.pp — его число ПП.
// Пути, срок которых по тексту строки и введённому стажу не соблюсти (pathDeadlines: blocked), не выбираются; если других
// нет — {path: null, blocked: такой путь}.
function bestPathForRow(G, inp, dist, initialSet, evals, total, cap = 300) {
  let blocked = null;
  for (let slack = 0; slack <= 3; slack++) {
    let best = null;
    const consider = (raw) => {
      const steps = raw.map((s) => describeStep(G, inp, s.edge, s.fromState, initialSet));
      pathDeadlines(G, inp, steps);
      const p = { steps, pp: steps.reduce((a, s) => a + s.pp, 0), basis: weakest(steps.map((s) => s.basis)), months: steps.reduce((a, s) => a + s.months, 0) };
      if (steps.some((s) => s.blocked)) { if (!blocked) blocked = p; return; }
      if (!best || p.pp < best.pp || (p.pp === best.pp && (BASIS_RANK[p.basis] < BASIS_RANK[best.basis]
        || (p.basis === best.basis && (p.months < best.months || (p.months === best.months && steps.length < best.steps.length)))))) best = p;
    };
    for (const x of evals) {
      const e = x.edge;
      if (x.ownResidency || x.total === null || x.total > total + slack) continue; // своя ординатура по цели — строка оценена в evalEdge
      const c = edgeCost(G, inp, e);
      for (const s of sourceStates(G, inp, e)) {
        const d = dist.get(s);
        if (d === undefined || d + c > total + slack) continue;
        // Все источники строки, а не только «свой»: основание строки — основание лучшего пути при её числе ПП (находка 13).
        for (const prefix of cheapestPathsTo(G, inp, dist, initialSet, s, [e.to], cap, total + slack - c)) {
          consider([...prefix, { edge: e, fromState: s }]);
        }
      }
    }
    if (best) return { path: best, blocked: null };
    if (evals.every((x) => x.ownResidency || x.heldSource) && !blocked) return { path: null, blocked: null };
  }
  return { path: null, blocked };
}

// ── Почему нет пути ──────────────────────────────────────────────────────

export function explainUnreachable(G, input) {
  const inp = normInput(input, G);
  const sp = G.specs[inp.target];
  const node = G.edu[inp.base];
  const reasons = [];
  if (!sp || !node) return reasons;
  const isSpo = node.level === 'среднее профессиональное';
  if ((sp.section === 'II') !== isSpo) {
    reasons.push({
      code: 'section',
      text: sp.section === 'II'
        ? 'Специальность из раздела II приказа: для неё нужно среднее профессиональное медицинское или фармацевтическое образование.'
        : 'Специальность из раздела I приказа: для неё нужно высшее образование.',
    });
    return reasons;
  }
  const bases = new Set();
  let anyProgram = false;
  for (const row of sp.rows) {
    for (const cl of row.clauses) {
      if (cl.type !== 'base') continue;
      if (cl.any_program) anyProgram = true;
      for (const p of cl.programs || []) bases.add(p);
    }
  }
  const prog = programOf(inp.base);
  // «Другое базовое образование» — только если цель недостижима от этого образования ни при каком варианте:
  // толкование А, новая ординатура, любая магистратура.
  const anyVariant = minPP(G, { ...inp, _norm: false, interpretation: 'A', allowNewResidency: true, secondEducation: G.secondPrograms });
  // Пути есть, но срок по тексту приказа на них не соблюсти (pathDeadlines) — это и есть причина.
  const m0 = minPP(G, inp);
  if (m0 !== null) {
    const r = solve(G, inp, { rows: false });
    if (r.minPP === null && r.blockedNote) reasons.push({ code: 'deadline', text: 'Срок по тексту приказа не соблюсти ни на одном из перебранных путей (с числом переподготовок не больше ' + (m0 + 1) + '): ' + r.blockedNote });
  }
  if (bases.size && !bases.has(prog) && !anyProgram && anyVariant === null) {
    reasons.push({
      code: 'base',
      text: 'Специальность требует другого базового образования: ' + [...bases].map((b) => '«' + b + '»').join(', ') + '.',
    });
  }
  const secondNeeded = G.secondPrograms.filter((p) => !inp.secondEducation.includes(p));
  if (secondNeeded.length && feasibleMinPP(G, { ...inp, _norm: false, secondEducation: G.secondPrograms }) !== null) {
    // У каждой программы — строки пункта и условие по дате, если оно есть: магистратура с условием «до» прошедшей даты
    // подходит, только если уже освоена до этой даты, — как «что нужно сделать» она не предлагается.
    const progs = new Map();
    for (const e of G.inEdges.get(inp.target) || []) {
      if (!eduMatch(G, inp, e)) continue;
      const c = (e.condition_clauses || []).find((x) => x.applies_to === 'second_education');
      for (const p of missingSecondEducation(inp, e).flat()) {
        if (!progs.has(p)) progs.set(p, new Map());
        const k = c ? c.relation + ' ' + c.date_text : '';
        if (!progs.get(p).has(k)) progs.get(p).set(k, { c, rows: new Set() });
        progs.get(p).get(k).rows.add(e.row);
      }
    }
    const where = (rows) => 'п. ' + sp.section + '.' + sp.point + ', стр. ' + [...rows].sort((a, b) => a - b).join(', ');
    const parts = [...progs].map(([p, m]) => [...m.values()].map(({ c, rows }) => '«' + p + '» (' + where(rows)
      + (c ? ': только если освоена ' + c.relation + ' ' + c.date_text + (c.relation === 'до' && c.date <= inp.today ? '; получить её теперь для этой строки нельзя' : '') : '')
      + ')').join(' или ')).join(' или ');
    reasons.push({
      code: 'second',
      text: 'Нужна также магистратура (второе высшее образование) по направлению ' + parts + '. Если она у вас есть, укажите её в поле «Магистратура (второе высшее)».',
    });
  }
  // Указанная магистратура есть, но строка с ней недоступна по условию по дате — сказать, почему она не засчитана (находка 9).
  const heldSecond = [];
  for (const e of G.inEdges.get(inp.target) || []) {
    if (!eduMatch(G, inp, e) || missingSecondEducation(inp, e).length) continue;
    const progs = (e.also_requires || []).flatMap((a) => a.base_education || []).filter((p) => inp.secondEducation.includes(p));
    if (!progs.length) continue;
    const bad = condChecks(G, inp, e).find((c) => c.appliesTo === 'second_education' && c.state === 'unmet');
    if (bad) heldSecond.push('«' + progs[0] + '» не засчитана в п. ' + sp.section + '.' + sp.point + ', стр. ' + e.row + ': строка действует ' + quoteRu(bad.text.replace(/^\(|\)$/g, '')) + ', а ' + lowerFirst(bad.note.replace(/\.$/, '')));
  }
  if (heldSecond.length) reasons.push({ code: 'secondCond', text: 'Указанная вами магистратура ' + heldSecond.join('; ') + '.' });
  if (inp.interpretation === 'B' && feasibleMinPP(G, { ...inp, _norm: false, interpretation: 'A' }) !== null) {
    reasons.push({ code: 'interp', text: 'Путь есть только при толковании, по которому квалификация, полученная через переподготовку, засчитывается для следующей переподготовки.' });
  }
  if (!inp.allowNewResidency && feasibleMinPP(G, { ...inp, _norm: false, allowNewResidency: true }) !== null) {
    reasons.push({ code: 'residency', text: 'Путь есть через новую ординатуру: отметьте «Показывать пути через новую ординатуру».' });
  }
  if (!reasons.length) {
    reasons.push({ code: 'none', text: 'Ни одна строка пункта не выполняется от вашего образования и имеющихся квалификаций, в том числе цепочкой переподготовок.' });
  }
  return reasons;
}

// ── Сводные расчёты (тесты, сводка по графу) ─────────────────────────────

// Распределение минимального числа ПП по целям раздела.
export function distribution(G, input, section = 'I') {
  const dist = distances(G, normInput(input, G));
  const hist = {};
  let unreachable = 0;
  let total = 0;
  for (const t of G.targets) {
    if (G.specs[t].section !== section) continue;
    total++;
    const m = minPPFromDist(dist, t);
    if (m === null) unreachable++;
    else hist[m] = (hist[m] || 0) + 1;
  }
  return { total, hist, unreachable };
}

// Старты: узлы образования без УГС + пары «образование + ординатура» по рёбрам ordinatura.
export function starts(G) {
  const out = G.baseNodes.map((b) => ({ base: b, residencies: [] }));
  for (const e of G.raw.edges) if (e.kind === 'ordinatura') out.push({ base: e.from, residencies: [e.to] });
  return out;
}

// Достижимые пары «старт → цель» (без новой ординатуры, без второго высшего). Пары с 0 ПП считаются.
export function reachablePairs(G, { interpretation = 'A', countEduOnly = false } = {}) {
  let pairs = 0;
  let longest = 0;
  const st = starts(G);
  for (const s of st) {
    const dist = distances(G, normInput({ ...s, interpretation, countEduOnly, allowNewResidency: false }, G));
    for (const t of G.targets) {
      const m = minPPFromDist(dist, t);
      if (m === null) continue;
      pairs++;
      if (m > longest) longest = m;
    }
  }
  return { starts: st.length, pairs, longest };
}
