// Тесты движка: node tests/engine.test.mjs (без зависимостей; код выхода 1 при провале).
// Контрольные цифры — BUILD_SPEC.md, раздел 3 (толкование А, без новой ординатуры, countEduOnly = false).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as E from '../js/engine.js';

const here = dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(readFileSync(join(here, '..', 'data', 'graph.json'), 'utf8'));
const ugsList = JSON.parse(readFileSync(join(here, '..', 'data', 'ugs_ordinatura.json'), 'utf8'));
const G = E.prepareGraph(raw, ugsList);

let passed = 0;
const failed = [];
function check(name, ok, actual) {
  if (ok) { passed++; console.log('  ok    ' + name); }
  else { failed.push(name); console.log('  FAIL  ' + name + (actual !== undefined ? ' — фактически: ' + JSON.stringify(actual) : '')); }
}
function section(t) { console.log('\n' + t); }

const LD = 'специалитет: Лечебное дело';
const base = { base: LD, residencies: [], interpretation: 'A', allowNewResidency: false };
const chain = (p) => p.steps.map((s) => s.to);

// ── 1. Граф ──
section('Граф');
// 159: правка разбора 14.12.2026 — удалён узел «специалитет: Нейропсихология» (в I.52 «Нейропсихология» — профиль
// специальности «Клиническая психология», а не специальность; parse_corrections).
check('узлов образования 159', Object.keys(raw.education_nodes).length === 159, Object.keys(raw.education_nodes).length);
// 159 = 155 пунктов + 4 названия без пункта (вместе с «Диабетологией»: текст приказа берётся как есть, I.65 стр. 1).
check('записей специальностей 159', Object.keys(raw.specialties).length === 159, Object.keys(raw.specialties).length);
// 2678: правки разбора 14.12.2026 — удалены 4 ребра: I.47 стр. 3 от «специалитет: Клиническая психология» (профиль
// специальности «Психология»), I.52 стр. 1, 2, 4 от «специалитет: Нейропсихология» (parse_corrections_removed_edges).
check('рёбер 2678', raw.edges.length === 2678, raw.edges.length);
check('целей в приложении 155 (118 + 37)', G.targets.length === 155, G.targets.length);
check('вне приложения не цели: «Лабораторная микология», «Стоматология общей практики», «[СПО] Гистология»',
  !G.targets.includes('Лабораторная микология') && !G.targets.includes('Стоматология общей практики') && !G.targets.includes('[СПО] Гистология'));
check('УГС «Клиническая медицина» не пуста', G.ugsMembers.get(E.UGS_CLIN).size > 0, G.ugsMembers.get(E.UGS_CLIN).size);
check('УГС «Науки о здоровье…» не пуста', G.ugsMembers.get(E.UGS_PREV).size > 0, G.ugsMembers.get(E.UGS_PREV).size);

// ── 2. «Лечебное дело» без ординатуры: распределение по 118 специальностям раздела I ──
section('«Специалитет: Лечебное дело», без ординатуры, раздел I');
const d = E.distribution(G, base, 'I');
// Было 3/7/39/17/13/1, недоступны 38. Правка по подтверждённым находкам (I.4, I.28, I.40, I.43, I.47, I.48, I.49, I.93):
// строки «Высшее образование - бакалавриат, специалитет, магистратура без предъявления требований к квалификации
// и специальности» применяются к любому высшему образованию этих уровней, а не только к узлу «любая специальность».
// Стали достижимы: за 0 ПП — «Аналитическая токсикология», «Кинезиореабилитация», «Медицинская биология»,
// «Медицинская зоология», «Медицинская физика», «Судебная экспертиза»; за 1 ПП — «Медицинская психология».
const exp = { 0: 9, 1: 8, 2: 39, 3: 17, 4: 13, 5: 1 };
check('всего 118', d.total === 118, d.total);
for (const [k, v] of Object.entries(exp)) check(`за ${k} ПП: ${v}`, (d.hist[k] || 0) === v, d.hist[k] || 0);
check('недоступны: 31', d.unreachable === 31, d.unreachable);
check('больше 5 ПП нет', Object.keys(d.hist).every((k) => Number(k) <= 5), d.hist);

// ── 3. Кардиология и СГЛИ ──
section('Кардиология (I.27), санитарно-гигиенические лабораторные исследования (I.82)');
const card = E.solve(G, { ...base, target: 'Кардиология' });
check('кардиология: 4 ПП', card.minPP === 4, card.minPP);
const want = ['Анестезиология-реаниматология', 'Скорая медицинская помощь', 'Гериатрия', 'Кардиология'];
const cardPath = card.paths.find((p) => p.pp === 4 && JSON.stringify(chain(p)) === JSON.stringify(want));
check('есть путь АиР 1296 ч → скорая медицинская помощь → гериатрия → кардиология', !!cardPath, card.paths.slice(0, 3).map(chain));
check('первый шаг этого пути — ПП 1296 ч от специалитета', !!cardPath && cardPath.steps[0].kind === 'pp_1296' && cardPath.steps[0].ppHours === 1296);
check('шаги 2–4 — «стаж более 3 лет», работают только при толковании А',
  !!cardPath && cardPath.steps.slice(1).every((s) => s.kind === 'pp_after_qualification_and_staj' && s.stajRequired === 3 && s.onlyA));
check('суммарный требуемый стаж пути — более 9 лет', !!cardPath && cardPath.stajRequired === 9, cardPath && cardPath.stajRequired);
check('у пути пункт и строка: I.27, стр. 3', !!cardPath && cardPath.steps[3].section === 'I' && cardPath.steps[3].point === 27 && cardPath.steps[3].row === 3);
const sgli = E.solve(G, { ...base, target: 'Санитарно-гигиенические лабораторные исследования' });
check('СГЛИ: 5 ПП', sgli.minPP === 5, sgli.minPP);

// ── 4. Судебно-медицинская экспертиза ──
section('Судебно-медицинская экспертиза (I.94)');
const SME = 'Судебно-медицинская экспертиза';
const sme0 = E.solve(G, { ...base, residencies: [SME], target: SME });
check('с ординатурой по СМЭ: 0 ПП', sme0.minPP === 0, sme0.minPP);
check('с ординатурой по СМЭ: строка 1 «выполнено уже сейчас»', sme0.rows.find((r) => r.row === 1)?.status === 'done');
const row2 = raw.specialties[SME].rows.find((r) => r.row === 2);
const list17 = row2.clauses.find((c) => c.type === 'residency').specialties;
check('в п. 94 стр. 2 названо 17 специальностей', list17.length === 17, list17.length);
const bad17 = list17.filter((s) => E.minPP(G, { ...base, residencies: [s], target: SME }) !== 1);
check('с ординатурой по любой из 17: 1 ПП', bad17.length === 0, bad17);
const smeA = E.solve(G, { ...base, target: SME });
check('без ординатуры при А: 2 ПП', smeA.minPP === 2, smeA.minPP);
check('путь через «Травматология и ортопедия» 1296 ч',
  smeA.paths.some((p) => p.pp === 2 && p.steps[0].to === 'Травматология и ортопедия' && p.steps[0].ppHours === 1296 && p.steps[1].to === SME));
const smeB = E.solve(G, { ...base, target: SME, interpretation: 'B' });
check('без ординатуры при Б: пути нет', smeB.minPP === null && smeB.paths.length === 0, smeB.minPP);

// ── 5. Достижимые пары «старт → цель» ──
section('Достижимые пары «старт → цель» (без новой ординатуры, пары с 0 ПП считаются)');
const pA = E.reachablePairs(G, { interpretation: 'A' });
const pB = E.reachablePairs(G, { interpretation: 'B' });
const pE = E.reachablePairs(G, { interpretation: 'A', countEduOnly: true });
// 375 = 157 узлов образования + 218: удалён узел «специалитет: Нейропсихология» (правка разбора I.52).
check('стартов 375 (157 + 218)', pA.starts === 375, pA.starts);
// Числа пар зависят от состава двух УГС ординатуры. Эталон сводки по графу (15 514 / 4 620 / 15 640) получен
// в приближённой модели автора графа, где состав групп определялся «по смыслу» (по базовому образованию строк).
// Прежний движок с тем же правилом (BUILD_SPEC, правило 5) давал 15 544 / 4 650 / 15 670.
// Теперь состав групп — официальный перечень ординатуры (data/ugs_ordinatura.json, приказ Минобрнауки № 1061,
// приложение № 6), поэтому проверяются фактические числа при этом составе; эталон и прежние числа только печатаются.
// Правки разбора и сопоставления базового образования 14.12.2026 (README, «Достоверность и основания»):
//   15 420 / 4 636 / 15 546 — до правок;
//   −1 / −1 / −1 — удалён старт «специалитет: Нейропсихология» (I.52);
//   +100 / +100 / +100 — уровень образования сверяется по вхождению в перечень уровней строки, а не по совпадению строки уровня;
//   +2 442 / +2 442 / +2 442 — строки «без предъявления требований к квалификации и специальности» применяются к любому ВО;
//   +29 / +14 / +29 — объединённый узел («ВО (бакалавриат/специалитет/магистратура): X») частично совпадает с уровнями строки:
//   путь показывается с пометкой «не хватает данных: уточните уровень образования».
// Было при Б 7 191. Проверка после шестого круга (находка 1): квалификация, которую строка пункта X засчитывает
// по ординатуре по другой специальности (способ eq), получена по высшему образованию — вопрос К1 (переподготовка)
// её не касается, при Б она тоже источник строки «ВО и ДПО … и стаж»: +5 пар (5 стартов → «Гематология» и др.).
const PAIRS = { A: 17990, B: 7196, E: 18116 };
console.log('  эталон автора графа: 15 514 / 4 620 / 15 640; прежний движок (состав по правилу 5): 15 544 / 4 650 / 15 670;'
  + ' до правок 14.12.2026: 15 420 / 4 636 / 15 546; сейчас: ' + [pA.pairs, pB.pairs, pE.pairs].join(' / '));
check('при А: 17 990 пар', pA.pairs === PAIRS.A, pA.pairs);
check('при Б: 7 196 пар', pB.pairs === PAIRS.B, pB.pairs);
check('с countEduOnly при А: 18 116 пар', pE.pairs === PAIRS.E, pE.pairs);
check('countEduOnly добавляет 126 пар', pE.pairs - pA.pairs === 126, pE.pairs - pA.pairs);
check('самая длинная минимальная цепочка — 9 ПП', pA.longest === 9, pA.longest);

// ── 6. Правила модели ──
section('Правила модели');
const ter = E.solve(G, { ...base, residencies: ['Терапия'], target: 'Кардиология' });
check('ординатура «Терапия» → кардиология: 1 ПП', ter.minPP === 1, ter.minPP);
check('этот путь работает при обоих толкованиях', ter.paths[0].pp === 1 && !ter.paths[0].onlyA);
const newRes = E.solve(G, { ...base, target: 'Кардиология', allowNewResidency: true });
check('с новой ординатурой: путь с 0 ПП', newRes.minPP === 0 && newRes.paths[0].newResidency && newRes.paths[0].steps[0].kind === 'ordinatura', newRes.minPP);
check('новая ординатура — только первым шагом',
  newRes.paths.every((p) => p.steps.every((s, i) => !s.newResidency || i === 0)));
// ПП не заменяет ординатуру: квалификация через ПП не открывает pp_after_ordinatura.
const viaPP = E.solve(G, { ...base, pps: ['Терапия'], target: 'Кардиология' });
check('ПП по терапии не открывает строку «ординатура + ПП»: путь только через стаж (стр. 3)',
  viaPP.minPP === 1 && viaPP.paths.filter((p) => p.pp === 1).every((p) => p.steps[0].kind === 'pp_after_qualification_and_staj'), viaPP.paths.slice(0, 3).map((p) => p.steps.map((s) => s.kind)));
const viaPPB = E.solve(G, { ...base, pps: ['Терапия'], target: 'Кардиология', interpretation: 'B' });
check('при Б ПП по терапии как источник не засчитывается', viaPPB.minPP === null || viaPPB.minPP > 1, viaPPB.minPP);
// Стаж: вычитается из трёх лет, если источник — исходная квалификация.
const st0 = viaPP.paths.find((p) => p.pp === 1);
const st5 = E.solve(G, { ...base, pps: ['Терапия'], staj: { 'Терапия': 5 }, target: 'Кардиология' }).paths.find((p) => p.pp === 1);
const st2 = E.solve(G, { ...base, pps: ['Терапия'], staj: { 'Терапия': 2 }, target: 'Кардиология' }).paths.find((p) => p.pp === 1);
check('стаж 0 лет: осталось 3 года', st0.steps[0].stajLeft === 3, st0.steps[0].stajLeft);
check('стаж 2 года: остался 1 год', st2.steps[0].stajLeft === 1, st2.steps[0].stajLeft);
check('стаж 5 лет: осталось 0, требование «более 3 лет» остаётся', st5.steps[0].stajLeft === 0 && st5.steps[0].stajRequired === 3);
// Пути: без повторов специальностей, в пределах minPP..minPP+1, сортировка.
const noRepeat = (p) => { const s = p.steps.map((x) => x.to); return new Set(s).size === s.length && !p.steps.some((x, i) => i > 0 && s.slice(i).includes(x.from)); };
check('пути без повторов специальностей', card.paths.every(noRepeat));
check('число ПП путей — от minPP до minPP + 1', card.paths.every((p) => p.pp >= card.minPP && p.pp <= card.minPP + 1));
// Порядок дополнен основанием (инвентаризация N07, N09): при равном числе ПП пути «по тексту приказа» идут раньше.
const rk = (p) => E.BASIS_RANK[p.basis];
check('сортировка: ПП, затем основание, затем срок, затем число шагов', card.paths.every((p, i, a) => i === 0
  || a[i - 1].pp < p.pp || (a[i - 1].pp === p.pp && (rk(a[i - 1]) < rk(p) || (rk(a[i - 1]) === rk(p)
    && (a[i - 1].months < p.months || (a[i - 1].months === p.months && a[i - 1].steps.length <= p.steps.length)))))));
check('сумма ПП пути равна сумме по шагам', card.paths.every((p) => p.pp === p.steps.reduce((a, s) => a + s.pp, 0)));
const lim = E.solve(G, { ...base, target: 'Кардиология' }, { limit: 5 });
check('предел числа путей и признак «есть ещё»', lim.paths.length === 5 && lim.hasMore && lim.totalFound > 5, [lim.paths.length, lim.hasMore, lim.totalFound]);
// Учёт pp = 2.
const micro = E.solve(G, { ...base, target: 'Медицинская микробиология' });
const twoPP = raw.edges.find((e) => e.to === 'Медицинская микробиология' && e.from === LD && e.pp === 2);
check('ребро с pp = 2 считается за две ПП', !!twoPP && micro.rows.find((r) => r.row === twoPP.row).minPP === 2, micro.rows.find((r) => r.row === twoPP?.row));
// double_ordinatura: вторая ординатура — отдельным требованием шага (только при флажке новой ординатуры, E7).
const dog = E.solve(G, { ...base, residencies: ['Гематология'], target: 'Детская онкология-гематология', allowNewResidency: true });
const dPath = dog.paths.find((p) => p.steps.some((s) => s.kind === 'double_ordinatura'));
const dStep = dPath && dPath.steps.find((s) => s.kind === 'double_ordinatura');
check('две ординатуры: недостающая «Детская онкология» показана требованием', !!dStep && dStep.missingResidency.flat().includes('Детская онкология'), dStep && dStep.missingResidency);
const dog2 = E.solve(G, { ...base, residencies: ['Гематология', 'Детская онкология'], target: 'Детская онкология-гематология' });
check('при обеих ординатурах цель выполнена уже сейчас', dog2.minPP === 0 && dog2.rows.some((r) => r.status === 'done'));
// Строки пункта.
const rowsCard = card.rows;
check('кардиология: все 3 строки в таблице', rowsCard.length === raw.specialties['Кардиология'].rows.length, rowsCard.length);
check('статусы строк — из трёх значений', rowsCard.every((r) => ['done', 'reachable', 'unavailable'].includes(r.status)));
// Год окончания указан: строки I.36 действуют «для лиц, освоивших образовательную программу после …» (без года — «нужны данные»,
// и по решению R1 строка с таким элементом не «выполнена»).
const ldRow = E.solve(G, { ...base, baseYear: 2020, target: 'Лечебное дело' }).rows;
check('«Лечебное дело» (I.36) от специалитета 2020 г.: строка выполнена', ldRow.some((r) => r.status === 'done'));
const spo = E.solve(G, { ...base, target: '[СПО] Сестринское дело' });
check('цель раздела II при высшем образовании: строки недоступны', spo.minPP === null && spo.rows.every((r) => r.status === 'unavailable'));
check('объяснение недоступности называет раздел', E.explainUnreachable(G, { ...base, target: '[СПО] Сестринское дело' })[0].code === 'section');
const smeBwhy = E.explainUnreachable(G, { ...base, target: SME, interpretation: 'B' });
check('СМЭ при Б: объяснение называет толкование', smeBwhy.some((r) => r.code === 'interp'), smeBwhy.map((r) => r.code));

// ── 7. Исправления по проверке ──
const TER = 'Терапия';
const CARD = 'Кардиология';
const DOG = 'Детская онкология-гематология';
const USD = 'Управление сестринской деятельностью';
const PALL = 'Паллиативная медицинская помощь';
const row = (res, n) => res.rows.find((r) => r.row === n);

section('E1. Второе высшее (магистратура) из also_requires[].base_education');
const usd0 = E.solve(G, { ...base, base: 'бакалавриат: Сестринское дело', target: USD });
check('бакалавриат «Сестринское дело» без магистратуры → УСД: не «выполнено»', usd0.minPP === null && usd0.rows.every((r) => r.status !== 'done'), usd0.minPP);
check('строки 1 и 4 недоступны с причиной «нужна также магистратура»',
  ['second'].includes(row(usd0, 1).reason) && row(usd0, 4).reason === 'second' && /магистратура по направлению «Общественное здравоохранение»/.test(row(usd0, 1).reasonText),
  [row(usd0, 1).reasonText, row(usd0, 4).reasonText]);
check('объяснение недоступности называет магистратуру',
  E.explainUnreachable(G, { ...base, base: 'бакалавриат: Сестринское дело', target: USD }).some((r) => r.code === 'second'));
// Год окончания магистратуры указан: стр. 1 действует «для лиц, освоивших образовательную программу до 1 февраля 2023 г.» (R1).
const usd1 = E.solve(G, { ...base, base: 'бакалавриат: Сестринское дело', secondEducation: ['Общественное здравоохранение'], secondYear: 2020, target: USD });
check('с магистратурой «Общественное здравоохранение»: строка 1 выполнена, 0 ПП', usd1.minPP === 0 && row(usd1, 1).status === 'done' && row(usd1, 4).status === 'unavailable', [usd1.minPP, row(usd1, 1).status, row(usd1, 4).status]);
const usd2 = E.solve(G, { ...base, base: 'специалитет: Сестринское дело', secondEducation: ['Управление сестринской деятельностью'], target: USD });
check('специалитет + магистратура «УСД»: строка 5 выполнена', row(usd2, 5).status === 'done' && row(usd2, 2).reason === 'second', [row(usd2, 5).status, row(usd2, 2).reason]);
const emb = E.solve(G, { ...base, base: 'бакалавриат: Биология', target: 'Медицинская эмбриология' });
check('бакалавриат «Биология» без магистратуры: строки 4 и 6 I.49 недоступны', row(emb, 4).reason === 'second' && row(emb, 6).reason === 'second', [row(emb, 4).reason, row(emb, 6).reason]);
check('в графе 5 программ второго высшего', G.secondPrograms.length === 5, G.secondPrograms);

section('E2. «Выполнено» — только если выполнены все элементы строки');
const e2 = E.solve(G, { ...base, pps: [CARD], target: CARD });
check('ПП по кардиологии без ординатуры: ни одна строка I.27 не выполнена', e2.rows.every((r) => r.status !== 'done'), e2.rows.map((r) => r.status));
check('признак «квалификация через ПП уже есть»', e2.held === 'pp', e2.held);
const e2b = E.solve(G, { ...base, residencies: [TER], pps: [CARD], target: CARD });
check('ординатура «Терапия» + ПП по кардиологии: строка 2 выполнена', row(e2b, 2).status === 'done', row(e2b, 2).status);
check('…а строка 3 без стажа — нет', row(e2b, 3).status !== 'done' && row(e2b, 3).needs.includes('staj'), row(e2b, 3));

section('E3. ordinatura_plus_dpo и other_dpo: нужно повышение квалификации');
const pall = E.solve(G, { ...base, residencies: [TER], target: PALL });
check('ординатура «Терапия» → паллиативная помощь: 0 ПП', pall.minPP === 0, pall.minPP);
check('строка 1 «достижимо», не «выполнено», нужно ПК', row(pall, 1).status === 'reachable' && row(pall, 1).minPP === 0 && row(pall, 1).needs.includes('dpo'), row(pall, 1));
const pStep = pall.paths[0].steps[0];
check('шаг показывает требование ДПО и добавляет 1 месяц', pStep.kind === 'ordinatura_plus_dpo' && pStep.needsDpo && /повышение квалификации/.test(pStep.otherDpo[0]) && pStep.months === 1, [pStep.kind, pStep.otherDpo, pStep.months]);
const kld = E.solve(G, { ...base, target: 'Клиническая лабораторная диагностика' });
check('«Лечебное дело» → КЛД (стр. 3, other_dpo): 0 ПП, но не «выполнено»', kld.minPP === 0 && kld.rows.every((r) => r.status !== 'done'), kld.rows.map((r) => r.status));

section('E4. ПП из pp_in, которые уже есть, засчитываются');
const e4 = E.solve(G, { base: LD, residencies: ['Гематология'], pps: ['Детская онкология'], target: DOG });
check('ординатура «Гематология» + ПП «Детская онкология» → I.21 стр. 5 выполнена, minPP 0', e4.minPP === 0 && row(e4, 5).status === 'done', [e4.minPP, row(e4, 5).status]);
const e4s = e4.paths[0].steps[0];
check('шаг: засчитана ПП «Детская онкология», 0 ПП', e4s.pp === 0 && e4s.ppNominal === 1 && e4s.ppCredited.includes('Детская онкология'), [e4s.pp, e4s.ppCredited]);
const micro2 = E.solve(G, { ...base, pps: ['Бактериология'], target: 'Медицинская микробиология' });
check('I.46 стр. 3 (pp = 2) при ПП по бактериологии: осталась одна ПП', row(micro2, 3).minPP === 1, row(micro2, 3).minPP);
const micro3 = E.solve(G, { ...base, pps: ['Бактериология', 'Вирусология'], target: 'Медицинская микробиология' });
check('две ПП из одной группы «одна из» засчитываются как одна', row(micro3, 3).minPP === 1, row(micro3, 3).minPP);

section('E5. «Стаж более N лет» — строгое неравенство');
const s3 = E.solve(G, { ...base, residencies: [TER], pps: [CARD], staj: { [TER]: 3 }, target: CARD });
check('стаж ровно 3 года: строка 3 I.27 не выполнена', row(s3, 3).status !== 'done' && row(s3, 3).needs.includes('staj'), row(s3, 3).status);
const s3p = E.solve(G, { ...base, pps: [TER], staj: { [TER]: 3 }, target: CARD }).paths.find((p) => p.pp === 1);
// Было: остаток 0. Решение R4: требование не выполнено — в оценке срока не меньше 1 месяца.
check('стаж 3 года: шаг не выполняет требование, остаток — 1 месяц', s3p.steps[0].stajMet === false && Math.abs(s3p.steps[0].stajLeft - 1 / 12) < 1e-9, [s3p.steps[0].stajMet, s3p.steps[0].stajLeft]);
const s35 = E.solve(G, { ...base, pps: [TER, CARD], staj: { [TER]: 3.5 }, target: CARD });
// Было: строка «выполнена». Решение R1: у строки 3 от своей переподготовки есть элементы «требуется консультация»
// (толкование А, год квалификации), поэтому проверяется сам элемент стажа.
const stajEl = (r) => r.checks.flatMap(E.partsOf).find((c) => c.el === 'staj');
check('стаж 3,5 года: требование стажа строки 3 выполнено', stajEl(row(s35, 3))?.state === 'met', stajEl(row(s35, 3)));
check('стаж 5 лет: требование выполнено', st5.steps[0].stajMet === true);

section('E6. Стаж на должностях');
const dogLD = E.solve(G, { ...base, target: DOG });
const posPath = dogLD.paths.find((p) => p.steps.some((s) => s.posStaj.length));
const posStep = posPath && posPath.steps.find((s) => s.posStaj.length);
check('«Лечебное дело» → ДОГ: шаг со стажем 10 лет на должности', !!posStep && posStep.posStaj[0].years === 10 && posStep.posStajMonths === 120, posStep && posStep.posStaj);
// Было: стаж на должности входил в оценку срока (+120 месяцев). Инвентаризация N07: навигатор этот стаж не спрашивает,
// можно ли набрать его сейчас, приказ не говорит — в оценку срока он не входит, шаг помечен «не хватает данных».
check('стаж на должности не входит в оценку срока, шаг — «не хватает данных»', !!posPath && posPath.posStajMonths === 120 && posPath.months < 120
  && posStep.basis !== E.BASIS.LITERAL && posStep.checks.flatMap(E.partsOf).some((c) => c.el === 'posStaj' && c.basis === E.BASIS.DATA), posPath && [posPath.months, posStep.basis]);
check('путь со стажем на должности не подписан как «без стажа» (стаж по специальности 0, на должности 120 мес.)', !!posPath && posPath.stajRequired === 0 && posPath.posStajMonths > 0);
const kldStep = kld.paths.find((p) => p.steps[0].row === 2)?.steps[0];
check('«от 5 до 10 лет» — берётся нижняя граница 5', !!kldStep && kldStep.posStaj[0].years === 5 && kldStep.posStaj[0].yearsTo === 10, kldStep && kldStep.posStaj);
check('текст стажа на должности склоняется', E.posStajText({ years: 10, yearsTo: null }) === '10 лет и более' && E.posStajText({ years: 5, yearsTo: 10 }) === 'от 5 до 10 лет' && E.posStajText({ years: null, monthsMin: 6 }) === 'не менее 6 месяцев');

section('E7. double_ordinatura без второй ординатуры');
const e7off = E.solve(G, { ...base, residencies: ['Гематология'], target: DOG });
check('флажок выключен: шага «две ординатуры» нет', e7off.paths.every((p) => p.steps.every((s) => s.kind !== 'double_ordinatura')), e7off.paths.map((p) => p.steps.map((s) => s.kind)));
check('флажок выключен: minPP 1 (стр. 5), строка 3 недоступна с причиной «вторая ординатура»', e7off.minPP === 1 && row(e7off, 3).reason === 'double', [e7off.minPP, row(e7off, 3).reason]);
check('флажок включён: путь помечен «через новую ординатуру», в сроке 24 месяца', !!dPath && dPath.newResidency && dStep.months === 24, dPath && [dPath.newResidency, dStep.months]);

section('E8. Причина недоступности строки');
const smeBr = E.solve(G, { ...base, target: SME, interpretation: 'B' });
// Было: только «Недоступно при толковании „не засчитывается“». После шестого круга: у строки — вопрос и пункт строки дословно.
check('СМЭ при Б: строка 3 — «недоступно при толковании „не засчитывается“», вопрос К1 и пункт строки дословно',
  row(smeBr, 3).reason === 'interp' && row(smeBr, 3).reasonText.startsWith('Недоступно при толковании «не засчитывается»: по толкованию А строка достижима')
  && /^Высшее и дополнительное профессиональное образование/.test(row(smeBr, 3).cite || ''), row(smeBr, 3));
// Было: строка 2 — «source» («нет интернатуры или ординатуры …»). Шестой круг, находка 11: строка 2 тоже достижима через
// новую ординатуру, поэтому у обеих строк одна причина — «Недоступно без новой ординатуры», невыполненный пункт — дословно.
check('СМЭ: строки 1 и 2 — «Недоступно без новой ординатуры», у каждой — невыполненный пункт строки',
  row(smeBr, 1).reason === 'newres' && row(smeBr, 2).reason === 'newres' && row(smeBr, 1).reasonText === row(smeBr, 2).reasonText && !!row(smeBr, 2).cite,
  [row(smeBr, 1).reason, row(smeBr, 2).reason]);
check('СМЭ при А: строка 3 не «недоступна при вашем образовании»', row(smeA, 3).status === 'reachable', row(smeA, 3).status);
check('раздел II при высшем образовании: причина — образование', spo.rows.every((r) => r.reason === 'base'));

section('E9. countEduOnly при толковании Б');
check('sourceMethods(Б, countEduOnly) без «edu»', !E.sourceMethods('pp_after_qualification_and_staj', 'B', true).includes('edu'));
check('sourceMethods(А, countEduOnly) с «edu»', E.sourceMethods('pp_after_qualification_and_staj', 'A', true).includes('edu'));
const pBE = E.reachablePairs(G, { interpretation: 'B', countEduOnly: true });
check('при Б countEduOnly не меняет число пар', pBE.pairs === pB.pairs, [pBE.pairs, pB.pairs]);

section('R1. «Другое базовое образование» — только если пути нет ни при каком варианте');
const codes = (x) => E.explainUnreachable(G, x).map((r) => r.code);
const r1a = codes({ ...base, base: 'специалитет: Стоматология', target: CARD });
check('Стоматология → кардиология (без новой ординатуры): нет причины «base», есть «новая ординатура»', !r1a.includes('base') && r1a.includes('residency'), r1a);
const r1b = codes({ ...base, interpretation: 'B', target: 'Гигиена питания' });
check('Лечебное дело, Б → гигиена питания: нет причины «base», есть «толкование»', !r1b.includes('base') && r1b.includes('interp'), r1b);
const r1c = codes({ ...base, base: 'бакалавриат: Сестринское дело', target: CARD });
check('бакалавриат «Сестринское дело» → кардиология: причина «base» остаётся', r1c.includes('base'), r1c);

section('R2. double_ordinatura без обеих ординатур');
const r2a = row(E.solve(G, { ...base, target: DOG }), 3);
check('без ординатур: «нужны ординатуры по специальностям «Гематология» и «Детская онкология»»',
  r2a.reasonText === 'Недоступно: нужны ординатуры по специальностям «Гематология» и «Детская онкология»', r2a.reasonText);
const r2b = row(E.solve(G, { ...base, residencies: ['Гематология'], target: DOG }), 3);
check('с ординатурой «Гематология»: «нужна также ординатура по специальности «Детская онкология»»',
  r2b.reasonText === 'Недоступно: нужна также ординатура по специальности «Детская онкология»', r2b.reasonText);

section('R3. Разбор введённого стажа');
check('«3,5» → 3,5', E.parseYears('3,5') === 3.5);
check('«3.5» → 3,5', E.parseYears('3.5') === 3.5);
check('«35» → 35', E.parseYears('35') === 35);
check('пусто → не указан (null)', E.parseYears('  ') === null);
check('«61», «-1», «3,5,1», «abc» → ошибка', ['61', '-1', '3,5,1', 'abc', '3,'].every((v) => Number.isNaN(E.parseYears(v))));
check('«0» и «60» допустимы', E.parseYears('0') === 0 && E.parseYears('60') === 60);
const r3 = E.solve(G, { ...base, pps: [TER, CARD], staj: { [TER]: E.parseYears('3,5') }, target: CARD });
check('стаж «3,5» по терапии: требование стажа строки 3 I.27 выполнено (3,5 > 3)', stajEl(row(r3, 3))?.state === 'met', stajEl(row(r3, 3)));

section('R4. Оценка срока при дробном стаже — целые месяцы');
const r4 = E.solve(G, { ...base, pps: [TER], staj: { [TER]: 2.3 }, target: CARD }).paths.find((p) => p.pp === 1);
check('стаж 2,3 года: остаток 0,7 года', r4.steps[0].stajLeft === 0.7, r4.steps[0].stajLeft);
check('месяцы шага и пути — целые, округление вверх (0,7 × 12 + 2 = 10,4 → 11)', r4.steps[0].months === 11 && Number.isInteger(r4.months), [r4.steps[0].months, r4.months]);
check('все пути кардиологии — целые месяцы', card.paths.every((p) => Number.isInteger(p.months) && p.steps.every((x) => Number.isInteger(x.months))));

section('U1. Состав УГС — официальный перечень ординатуры (data/ugs_ordinatura.json)');
for (const [u, g] of Object.entries(ugsList.groups)) {
  const want = g.specialties.filter((s) => s.graph_name).length;
  check(`${u}: членов ${want} (как в перечне, без специальностей без пары в графе)`, G.ugsMembers.get(u).size === want, G.ugsMembers.get(u).size);
  check(`${u}: все graph_name — ключи графа раздела I`, g.specialties.every((s) => !s.graph_name || raw.specialties[s.graph_name]?.section === 'I'));
}
check('в перечне 78 + 15 специальностей', ugsList.groups[E.UGS_CLIN].specialties.length === 78 && ugsList.groups[E.UGS_PREV].specialties.length === 15);
check('группы не пересекаются', [...G.ugsMembers.get(E.UGS_CLIN)].every((s) => !G.ugsMembers.get(E.UGS_PREV).has(s)));
check('без перечня группы пусты', [...E.prepareGraph(JSON.parse(JSON.stringify(raw))).ugsMembers.values()].every((s) => s.size === 0));
const MPD = 'специалитет: Медико-профилактическое дело';
const MM = 'Медицинская микробиология';
check('«Эпидемиология» — в группе «Науки о здоровье…», не в «Клинической медицине»',
  G.ugsMembers.get(E.UGS_PREV).has('Эпидемиология') && !G.ugsMembers.get(E.UGS_CLIN).has('Эпидемиология'));
const u1 = E.solve(G, { ...base, base: MPD, residencies: ['Эпидемиология'], target: MM });
check('МПД + ординатура «Эпидемиология» → I.46 стр. 2 достижима (1 ПП)', row(u1, 2).status === 'reachable' && row(u1, 2).minPP === 1, row(u1, 2));
check('…путь идёт через группу «Науки о здоровье и профилактическая медицина»',
  u1.paths.some((p) => p.steps.length === 1 && p.steps[0].row === 2 && p.steps[0].viaUgs === E.UGS_PREV && p.steps[0].from === 'Эпидемиология'),
  u1.paths.slice(0, 3).map((p) => p.steps.map((s) => [s.row, s.viaUgs])));
const u2 = E.solve(G, { ...base, residencies: ['Терапия'], target: MM });
check('Лечебное дело + ординатура «Терапия» → I.46 стр. 2 через «Клиническую медицину»',
  row(u2, 2).status === 'reachable' && u2.paths.some((p) => p.steps[0].viaUgs === E.UGS_CLIN && p.steps[0].row === 2), row(u2, 2));
check('«Стоматология» и «Детская онкология-гематология» — ни в одной группе',
  ['Стоматология', DOG].every((s) => !G.ugsMembers.get(E.UGS_CLIN).has(s) && !G.ugsMembers.get(E.UGS_PREV).has(s)));
const u3 = E.solve(G, { ...base, residencies: [DOG], target: MM });
// Было: причина «source». Находка 11 шестого круга: строка достижима через новую ординатуру по специальности группы —
// причина «Недоступно без новой ординатуры»; от «Детской онкологии-гематологии» (вне групп) строка по-прежнему не открывается.
check('Лечебное дело + ординатура «Детская онкология-гематология» (вне групп) → I.46 стр. 2 недоступна (без новой ординатуры)',
  row(u3, 2).status === 'unavailable' && row(u3, 2).reason === 'newres', [row(u3, 2).status, row(u3, 2).reason]);
check('…и ни один путь не идёт через группу', u3.paths.every((p) => p.steps.every((s) => !s.viaUgs)));

// ── «Диабетология» как есть (I.65 стр. 1) ──
section('Текст приказа как есть: «Диабетология» в I.65 стр. 1');
const PAL = 'Паллиативная медицинская помощь';
check('«Диабетология» — запись без пункта, не цель', raw.specialties['Диабетология']?.in_appendix === false && !G.targets.includes('Диабетология'));
check('«Диабетология» входит в «Клиническую медицину» (31.08.33)', G.ugsMembers.get(E.UGS_CLIN).has('Диабетология'));
check('ребро I.65 стр. 1 идёт от «Диабетологии», не от «Диетологии»',
  raw.edges.some((e) => e.point === 65 && e.section === 'I' && e.row === 1 && e.from === 'Диабетология')
  && !raw.edges.some((e) => e.point === 65 && e.section === 'I' && e.row === 1 && e.from === 'Диетология'));
const d1 = E.solve(G, { ...base, residencies: ['Диабетология'], target: PAL });
check('ординатура «Диабетология» → I.65 стр. 1 достижима без ПП (нужно ПК)', row(d1, 1).status !== 'unavailable' && row(d1, 1).minPP === 0, row(d1, 1));
const d2 = E.solve(G, { ...base, residencies: ['Диетология'], target: PAL });
check('ординатура «Диетология» строку 1 не открывает', row(d2, 1).status === 'unavailable', row(d2, 1));

// ── Правки разбора 14.12.2026 (data/graph.json, parse_corrections) ──
section('P. Правки разбора: данные совпадают с дословным текстом строк');
const ENERGO = 'ВО (бакалавриат/специалитет/магистратура): Энерго- и ресурсосберегающие процессы в химической технологии, нефтехимии и биотехнологии';
check('узел «Энерго- и …» — как в тексте приказа, «Энерго-и» нигде нет', !!raw.education_nodes[ENERGO] && !JSON.stringify({ ...raw, parse_corrections: [] }).includes('Энерго-и '));
check('parse_corrections записаны (≥ 10), у каждой — where, before, after, verbatim, date',
  raw.parse_corrections.length >= 10 && raw.parse_corrections.every((c) => c.where && c.before && c.after && c.verbatim && c.date === '2026-12-14'), raw.parse_corrections.length);
let nonSub = 0;
for (const s of Object.values(raw.specialties)) for (const r of s.rows) for (const c of r.clauses) if (!r.text.includes(c.text)) nonSub++;
// Было исключение I.72 стр. 3 (« . » в тексте строки). Решение D2: текст строки — как в официальной публикации, без точки.
check('текст каждого пункта строки — дословный фрагмент строки', nonSub === 0, nonSub);
check('I.117 стр. 2: незакрытая кавычка «"Вирусология, » сохранена; прочтение — в name_resolutions',
  raw.name_resolutions.some((r) => r.where === 'I.117 стр.2' && r.used === 'Вирусология') && raw.source_text_fixes.length === 0);
// Было: name_resolutions I.6 стр. 6 « Эпидемиология», I.11 стр. 2 «Детская онкология- гематология» (26 записей).
// Проверка пятого круга: пробел после дефиса и после кавычки — следы переноса строки в справочной системе, на скане их нет;
// тексты приведены к официальной публикации, 23 записи удалены, осталось 3 (I.117, незакрытая кавычка).
check('name_resolutions: только I.117 стр. 2 и 3 (незакрытая кавычка); пробела после дефиса и после « в текстах нет',
  raw.name_resolutions.length === 3 && raw.name_resolutions.every((r) => r.where.startsWith('I.117'))
  && Object.values(raw.specialties).every((s) => s.rows.every((r) => !/\w- \w/.test(r.text.replace('Энерго- и', '')) && !r.text.includes('« '))), raw.name_resolutions.length);
const condEdges = raw.edges.filter((e) => (e.conditions || []).length);
check('у каждого ребра с условием по дате условие привязано к пункту строки (condition_clauses)',
  condEdges.every((e) => e.condition_clauses.length === e.conditions.length && e.condition_clauses.every((c) => c.applies_to && c.clause_text && c.date)), condEdges.length);
const i4 = raw.edges.find((e) => e.point === 4 && e.section === 'I' && e.row === 3);
check('I.4 стр. 3: условие «до 1 сентября 2026 г.» относится к переподготовке по направлению', i4.condition_clauses[0].applies_to === 'pp_direction' && i4.condition_clauses[0].date === '2026-09-01');
check('I.47 стр. 3: ребра от «специалитет: Клиническая психология» нет, у ребра от «Психологии» — профиль',
  !raw.edges.some((e) => e.point === 47 && e.row === 3 && e.from === 'специалитет: Клиническая психология')
  && raw.edges.find((e) => e.point === 47 && e.row === 3 && e.from === 'специалитет: Психология').base_education[0].profile_required === 'Клиническая психология');
check('I.52: рёбер от «специалитет: Нейропсихология» нет; стр. 2 и 4 — profile_excluded',
  !raw.edges.some((e) => e.from === 'специалитет: Нейропсихология')
  && raw.edges.filter((e) => e.point === 52 && e.section === 'I' && (e.row === 2 || e.row === 4) && e.from === 'специалитет: Клиническая психология').every((e) => e.base_education[0].profile_excluded === 'Нейропсихология'));
check('I.49 стр. 4 и 6: в base_education только бакалавриат (магистратура — в also_requires)',
  raw.edges.filter((e) => e.section === 'I' && e.point === 49 && (e.row === 4 || e.row === 6)).every((e) => e.base_education.length === 1 && e.base_education[0].level === 'бакалавриат'));
const ter97 = Object.values(raw.specialties).find((s) => s.section === 'I' && s.point === 97);
check('I.97: «заведующий (начальник, заместитель начальника) …» — одна должность, 17 в строке',
  ter97.rows.every((r) => r.positions.length === 17 && !r.positions.includes('заведующий (начальник,')), ter97.rows.map((r) => r.positions.length));
check('II.15: «Медицинский оптик-оптометрист»', raw.specialties['[СПО] Медицинская оптика'].rows[0].positions.includes('Медицинский оптик-оптометрист'));
// Было 4 записи. Решения D1, D2: типографика и тексты I.72 стр. 3, II.20 стр. 1 приведены к официальной публикации (parse_corrections);
// I.79 стр. 2 «,.» оставлен: по скану не определить, точка это или пятно (на прочтение перечня не влияет).
check('source_text_differences: одна запись — I.79 стр. 2, на прочтение не влияет; II.20 и I.72 — как в официальной публикации',
  raw.source_text_differences.length === 1 && raw.source_text_differences[0].where === 'I.79 стр.2' && raw.source_text_differences[0].affects_reading === false
  && raw.specialties['[СПО] Общая практика'].rows[0].text.startsWith('Среднее')
  && !raw.specialties['Психиатрия-наркология'].rows[2].text.includes(' . '));

section('C. Условия по дате освоения образовательной программы');
const MPD2 = 'специалитет: Медико-профилактическое дело';
check('yearDecides: до 2026 — 2020 выполнено, 2027 не выполнено, 2026 — нужна дата, пусто — нужны данные',
  E.yearDecides('до', '2026-09-01', 2020) === 'met' && E.yearDecides('до', '2026-09-01', 2027) === 'unmet'
  && E.yearDecides('до', '2026-09-01', 2026) === 'same' && E.yearDecides('до', '2026-09-01', null) === 'data');
check('parseYear: 4 цифры от 1950 до 2040', E.parseYear('2020') === 2020 && E.parseYear('') === null && ['20', '1949', '2041', '20a0', '2020.5'].every((v) => Number.isNaN(E.parseYear(v))));
const SPOLD = 'СПО: Лечебное дело';
const sl = (y) => E.solve(G, { base: SPOLD, baseYear: y, target: '[СПО] Лечебное дело' });
const y2020 = sl(2020); const y2027 = sl(2027); const yNone = sl(null); const y2026 = sl(2026);
check('II.12, год 2020 (прошлое): стр. 1 («до 1 сентября 2026 г.») выполнена по тексту, стр. 2 («после») недоступна',
  row(y2020, 1).status === 'done' && row(y2020, 1).basis === E.BASIS.LITERAL && row(y2020, 2).status === 'unavailable' && row(y2020, 2).reason === 'cond',
  [row(y2020, 1).status, row(y2020, 1).basis, row(y2020, 2).reason]);
// Было: год 2027 — стр. 2 «выполнена». Решение D6: год окончания позже текущего (2026) — образование ещё не получено.
// После шестого круга: основание — по тексту приказа (год введён, текст строки отвечает), не «не хватает данных».
check('II.12, год 2027: стр. 2 не «выполнена», «будет выполнено после окончания», основание по тексту; стр. 1 недоступна',
  row(y2027, 2).status === 'reachable' && row(y2027, 2).pending === 'notYet' && row(y2027, 2).basis === E.BASIS.LITERAL
  && row(y2027, 2).checks.some((c) => c.notYet && /образование ещё не получено — строка будет выполнена после окончания/.test(c.note))
  && row(y2027, 1).reason === 'cond', [row(y2027, 2).status, row(y2027, 2).basis]);
// Было: без года обе строки «выполнено» с основанием «не хватает данных». Решение R1: строки взаимоисключающие по дате —
// ни одна не «выполнена», обе «достижимы» с основанием «не хватает данных: укажите год окончания».
check('R1. II.12, год не указан: ни стр. 1, ни стр. 2 не «выполнены»; основание «не хватает данных: укажите год окончания»',
  [1, 2].every((n) => row(yNone, n).status !== 'done' && row(yNone, n).basis === E.BASIS.DATA && row(yNone, n).reasons.some((r) => /укажите год окончания/.test(r.text))),
  [1, 2].map((n) => row(yNone, n).status));
// Было: «уточните дату окончания … — требуется консультация». Проверка пятого круга: правило дано текстом строки
// («до 1 сентября 2026 г.» — стр. 1, «после» — стр. 2), дату пользователь знает по диплому — консультация не нужна.
check('II.12, год 2026 (тот же год): «нужна точная дата окончания», правило по тексту (стр. 1 / стр. 2), без консультации',
  [1, 2].every((n) => row(y2026, n).basis === E.BASIS.DATA && row(y2026, n).reasons.some((r) => /Нужна точная дата окончания/.test(r.text) && /стр\. 1/.test(r.text) && /стр\. 2/.test(r.text) && !/консультац/.test(r.text))));
const y26items = E.consultationItems(G, y2026);
check('…в сводке — одна строка на обе строки пункта', y26items.filter((x) => /точная дата окончания/.test(x.text)).length === 1
  && y26items.find((x) => /точная дата окончания/.test(x.text)).where.length === 2, y26items.map((x) => [x.text.slice(0, 40), x.where]));
const hist = E.solve(G, { base: 'СПО: Лабораторная диагностика', target: '[СПО] Гистологическая техника' });
check('II.6 стр. 1: будущая ПП с условием «до 1 сентября 2026 г.» недоступна (срок прошёл), стр. 2 («после») — достижима',
  row(hist, 1).status === 'unavailable' && row(hist, 1).reason === 'cond' && row(hist, 2).status === 'reachable' && hist.paths.every((p) => p.steps.every((s) => s.row !== 1)),
  [row(hist, 1).reason, row(hist, 2).status]);
const histHeld = E.solve(G, { base: 'СПО: Лабораторная диагностика', pps: ['[СПО] Гистология'], ppInfo: { '[СПО] Гистология': { year: 2019 } }, target: '[СПО] Гистологическая техника' });
check('II.6 стр. 1: ПП «Гистология» 2019 г. — строка выполнена по тексту', row(histHeld, 1).status === 'done' && row(histHeld, 1).basis === E.BASIS.LITERAL, [row(histHeld, 1).status, row(histHeld, 1).basis]);
const dog28 = E.solve(G, { base: LD, residencies: ['Гематология'], target: DOG });
const dogStep = dog28.paths.flatMap((p) => p.steps).find((s) => s.row === 5 && s.point === 21);
check('I.21 стр. 5: будущая ПП «Детская онкология» «до 1 сентября 2028 г.» — срок проверяется по оценке пути',
  !!dogStep && dogStep.checks.flatMap(E.partsOf).some((c) => c.el === 'cond' && ['todo', 'data'].includes(c.state) && /2028/.test(c.note)), dogStep && dogStep.checks.flatMap(E.partsOf).map((c) => [c.el, c.state]));
const pal = E.solve(G, { ...base, residencies: [TER], target: PALL });
check('I.65 стр. 1: условие при повышении квалификации — «требуется консультация», не «по тексту приказа»',
  row(pal, 1).basis === E.BASIS.INTERP && pal.paths[0].basis === E.BASIS.INTERP);
const fv = E.solve(G, { base: 'специалитет: Фармация', residencies: ['Клиническая лабораторная диагностика'], target: 'Клиническая лабораторная диагностика' });
// Было: «выполнено» с основанием «не хватает данных». Решение R1: не «выполнено».
check('I.29 стр. 1 (специалитет «Фармация» «до 31 декабря 2010 г.»): без года — не «выполнено», не хватает данных', row(fv, 1).status === 'reachable' && row(fv, 1).basis === E.BASIS.DATA, [row(fv, 1).status, row(fv, 1).basis]);
const fv2 = E.solve(G, { base: 'специалитет: Фармация', baseYear: 2015, residencies: ['Клиническая лабораторная диагностика'], target: 'Клиническая лабораторная диагностика' });
check('…с годом 2015 строка 1 недоступна: условие не выполнено', row(fv2, 1).status === 'unavailable' && row(fv2, 1).reason === 'cond');

const tx = (y) => E.solve(G, { ...base, baseYear: y, target: 'Аналитическая токсикология' });
check('I.4 стр. 1 (ПК «до 1 сентября 2026 г.»), год не указан: «требуется консультация», не «по тексту приказа»',
  row(tx(null), 1).status === 'reachable' && row(tx(null), 1).basis === E.BASIS.INTERP);
check('I.4 стр. 1, год 2020: условие может относиться к базовому образованию — «требуется консультация»', row(tx(2020), 1).basis === E.BASIS.INTERP && row(tx(2020), 1).status !== 'unavailable');
check('I.4 стр. 1, год 2027: условие не выполнено ни при каком прочтении — строка недоступна', row(tx(2027), 1).status === 'unavailable' && row(tx(2027), 1).reason === 'cond', row(tx(2027), 1).reason);

section('B. Основания: по тексту приказа / не хватает данных / зависит от толкования');
// Год ординатуры 2020 (было 2027: по решению D6 год позже текущего — ординатура ещё не окончена, основание «не хватает данных»).
const ter1 = E.solve(G, { ...base, residencies: [TER], residencyInfo: { [TER]: { year: 2020 } }, target: CARD });
check('ординатура «Терапия» → кардиология стр. 2: путь «по тексту приказа»', ter1.paths[0].basis === E.BASIS.LITERAL && ter1.paths[0].steps[0].row === 2, ter1.paths[0].basis);
check('шаг через толкование А — «зависит от толкования»', cardPath.steps.slice(1).every((s) => s.basis === E.BASIS.INTERP && s.checks.flatMap(E.partsOf).some((c) => c.el === 'interpA')));
check('основание пути — самое слабое из оснований шагов', card.paths.every((p) => p.basis === p.steps.reduce((a, s) => (E.BASIS_RANK[s.basis] > E.BASIS_RANK[a] ? s.basis : a), E.BASIS.LITERAL)));
check('первый шаг пути АиР 1296 ч — «по тексту приказа», путь — «зависит от толкования»', cardPath.steps[0].basis === E.BASIS.LITERAL && cardPath.basis === E.BASIS.INTERP);
const ugsStep = u2.paths.find((p) => p.steps[0].viaUgs).steps[0];
// Было: шаг через УГС от своей ординатуры — «зависит от толкования». Проверка пятого круга: своя ординатура, которая есть
// в перечне № 1061, в группу входит — по перечню, без консультации; консультация — для интернатуры и будущей ординатуры.
check('шаг через УГС от своей ординатуры из перечня — элемент «выполнено», не консультация', ugsStep.checks.flatMap(E.partsOf).some((c) => c.el === 'ugs' && c.state === 'met' && c.basis === E.BASIS.LITERAL), ugsStep.checks.flatMap(E.partsOf).map((c) => [c.el, c.state]));
const u2int = E.solve(G, { ...base, residencies: ['Терапия'], residencyInfo: { 'Терапия': { kind: 'int' } }, target: MM });
const ugsInt = (u2int.paths.find((p) => p.steps[0].viaUgs) || { steps: [{ checks: [] }] }).steps[0];
// Было: от интернатуры — «зависит от толкования». Шестой круг (F2): строка I.46 стр. 2 требует «подготовка в интернатуре
// или ординатуре по одной из специальностей укрупненных групп …» — интернатура названа в строке, состав группы — перечень № 1061.
check('…от интернатуры — тоже «выполнено» по тексту строки («в интернатуре или ординатуре»)', ugsInt.checks.flatMap(E.partsOf).some((c) => c.el === 'ugs' && c.state === 'met' && c.basis === E.BASIS.LITERAL), ugsInt.checks.flatMap(E.partsOf).map((c) => [c.el, c.state]));
const psy = E.solve(G, { ...base, base: 'специалитет: Психология', target: 'Медицинская психология' });
check('I.47 стр. 3 от «специалитет: Психология»: профиль не подтверждён — «не хватает данных»', row(psy, 3).basis === E.BASIS.DATA && row(psy, 3).reasons.some((r) => r.el === 'profile'), [row(psy, 3).status, row(psy, 3).basis]);
const stRow = E.solve(G, { ...base, residencies: [TER], target: 'Клиническая лабораторная диагностика' });
check('стаж на должностях — «не хватает данных», строка не «выполнена»', stRow.rows.filter((r) => (r.needs || []).includes('posStaj')).every((r) => r.status !== 'done' && r.basis !== E.BASIS.LITERAL));
// Было: ЛД + ПП «Терапия» без ординатуры — «укажите год», при 2020 г. — консультация К3. После шестого круга: строки п. I.97
// с ПП «Терапия» требуют ординатуру или квалификацию со стажем, которых пользователь не указал, — это решают его данные:
// «не хватает данных» (qualRow) с тем, чего не хватает по строкам, без К3. К3 — только если ни одна строка своего пункта
// не выполнима ни при каких сведениях (ниже: базовое образование «Фармация»).
const qy = E.solve(G, { ...base, pps: [TER], staj: { [TER]: 5 }, target: CARD });
const qyEl = (res) => res.paths[0].steps[0].checks.flatMap(E.partsOf);
check('строка «ВО и ДПО … и стаж» от своей ПП «Терапия» без ординатуры — «не хватает данных»: по строкам п. I.97 нужна ординатура, без К3',
  qyEl(qy).some((c) => c.el === 'qualRow' && c.basis === E.BASIS.DATA && c.enterable && /п\. I\.97/.test(c.note) && /интернатура или ординатура, названная в строке/.test(c.note) && c.refRows.length > 0)
  && !qyEl(qy).some((c) => c.el === 'qualYear'), qyEl(qy).map((c) => [c.el, c.state]));
const qy2 = E.solve(G, { ...base, pps: [TER], ppInfo: { [TER]: { year: 2020 } }, staj: { [TER]: 5 }, target: CARD });
check('…то же при годе 2020: «не хватает данных», не консультация', qyEl(qy2).some((c) => c.el === 'qualRow') && !qyEl(qy2).some((c) => c.basis === E.BASIS.INTERP && c.el === 'qualYear'));
const cons = E.consultationItems(G, card);
check('сводка «требуется консультация» собирает причины шагов и строк, у каждой — где', cons.length > 0 && cons.every((c) => c.where.length && c.text) && cons.some((c) => c.el === 'interpA'), cons.length);
check('путь без оговорок не даёт пунктов в сводке', E.consultationItems(G, { ...ter1, paths: [ter1.paths[0]], rows: [] }).length === 0);

section('E. Сопоставление образования, интернатура, стаж по перечню, ПП по направлению');
const psyLD = E.solve(G, { ...base, target: 'Медицинская психология' });
check('«Лечебное дело» → медицинская психология: стр. 1 («без предъявления требований») применима', row(psyLD, 1).status !== 'unavailable' && row(psyLD, 1).reason !== 'base', row(psyLD, 1));
const chem = E.solve(G, { ...base, base: 'ВО (специалитет/магистратура): Химия', target: 'Аналитическая токсикология' });
check('«ВО (специалитет/магистратура): Химия» → I.4 стр. 3 применима (уровень входит в перечень строки)', row(chem, 3).status === 'reachable' && row(chem, 3).basis !== E.BASIS.LITERAL /* условие при ПП по направлению */, row(chem, 3));
const fk = E.solve(G, { ...base, base: 'ВО (бакалавриат/специалитет/магистратура): Физическая культура', target: 'Кинезиореабилитация' });
check('объединённый узел «б/с/м» и строка «бакалавриат, специалитет»: «уточните уровень»',
  fk.rows.some((r) => r.reasons.some((x) => x.el === 'base' && /Уточните уровень/.test(x.text))), fk.rows.map((r) => [r.row, r.status]));
const fk2 = E.solve(G, { ...base, base: 'ВО (бакалавриат/специалитет/магистратура): Физическая культура', baseLevel: 'магистратура', target: 'Кинезиореабилитация' });
check('…при уровне «магистратура» строки «бакалавриат, специалитет» недоступны', fk2.rows.filter((r) => /бакалавриат, специалитет по/.test(r.text)).every((r) => r.status === 'unavailable'));
const nef = E.solve(G, { ...base, residencies: ['Нефрология'], residencyInfo: { 'Нефрология': { kind: 'int' } }, target: 'Нефрология' });
check('интернатура «Нефрология», строка «подготовка в ординатуре» (I.55 стр. 1): не «выполнено», причина — интернатура',
  row(nef, 1).status !== 'done' && row(nef, 1).reason === 'training', [row(nef, 1).status, row(nef, 1).reason]);
const nefO = E.solve(G, { ...base, residencies: ['Нефрология'], target: 'Нефрология' });
check('ординатура «Нефрология»: строка 1 выполнена', row(nefO, 1).status === 'done');
const gen = E.solve(G, { ...base, residencies: [CARD], pps: [TER], staj: { [TER]: 5 }, target: 'Генетика', interpretation: 'B' });
check('стаж засчитывается по любой специальности перечня строки (Кардиология + стаж по терапии → Генетика стр. 3)',
  !row(gen, 3).needs.includes('staj'), row(gen, 3));
const se = E.solve(G, { ...base, pps: ['Судебная экспертиза'], target: 'Судебная экспертиза' });
const se2 = row(se, 2);
check('I.93 стр. 2 («ПП по направлению профессиональной деятельности»): ПП по специальности цели не засчитывается',
  se2.status !== 'done' && (se2.needs.includes('pp') || se2.status === 'unavailable'), se2);
check('…и шаг не называет «переподготовку по специальности „Судебная экспертиза“»', G.ppGroups.get(raw.edges.find((e) => e.point === 93 && e.section === 'I' && e.row === 2).id).length === 0);
const hrs = E.solve(G, { ...base, pps: ['Анестезиология-реаниматология'], ppInfo: { 'Анестезиология-реаниматология': { hours: 500 } }, target: 'Скорая медицинская помощь' });
const hrs2 = E.solve(G, { ...base, pps: ['Анестезиология-реаниматология'], target: 'Скорая медицинская помощь' });
check('объём ПП: строка «не менее 1296 часов» — ПП в 500 ч не засчитывается, без объёма — «укажите объём»',
  E.edgeCost(G, E.normInput({ ...base, pps: ['Анестезиология-реаниматология'], ppInfo: { 'Анестезиология-реаниматология': { hours: 500 } } }, G), raw.edges.find((e) => e.kind === 'pp_1296' && e.to === 'Анестезиология-реаниматология')) === 1
  && hrs2.minPP !== null && hrs.minPP !== null);
const sex = E.solve(G, { ...base, target: 'Сексология', allowNewResidency: true });
// Было: «требуется консультация» (закрытые должности и срок специальности). Шестой круг: закрытые должности — текст приказа
// у шага (не элемент и не консультация); срок «сохраняется до …» по оценке навигатора — «не хватает данных» (срок обучения).
check('«Сексология»: срок «сохраняется до 1 марта 2027 г.» по оценке не соблюдён — «не хватает данных», без консультации; закрытые должности — не элемент строки',
  sex.paths[0].basis === E.BASIS.DATA && sex.paths[0].steps.at(-1).checks.some((c) => c.el === 'specUntil' && c.basis === E.BASIS.DATA)
  && !sex.paths[0].steps.at(-1).checks.some((c) => c.el === 'positions') && sex.paths[0].steps.at(-1).positionsLimitedTo.every((p) => E.closedPosition(p, '2026-12-14')), sex.paths[0].basis);
check('закрытая должность распознаётся по тексту', E.closedPosition('Врач-сексолог (прием на данную должность не осуществляется с 1 сентября 2026 г.)', '2026-12-14').closed === true
  && E.closedPosition('врач-бактериолог (прием на данную должность не осуществляется с 1 сентября 2028 г.)', '2026-12-14').closed === false);

// ── Пятый круг, решения D1–D6 и правки по проверке (README, «Что изменилось — пятый круг») ──
section('D1. Типографика официальной публикации: «…» и « – »');
const allRows = Object.values(raw.specialties).flatMap((s) => s.rows.map((r) => ({ s, r })));
const verbatimTexts = allRows.flatMap(({ r }) => [r.text, ...r.positions, ...r.clauses.map((c) => c.text)]);
check('в текстах строк, должностях и пунктах нет прямых кавычек и « - »', verbatimTexts.every((t) => !t.includes('"') && !/(?<=\s)-(?=\s)/.test(t)),
  verbatimTexts.filter((t) => t.includes('"') || /(?<=\s)-(?=\s)/.test(t)).slice(0, 3));
const unbal = allRows.filter(({ r }) => (r.text.match(/«/g) || []).length !== (r.text.match(/»/g) || []).length).map(({ s, r }) => `${s.section}.${s.point}/${r.row}`);
check('кавычки парные во всех строках, кроме I.117 стр. 2 и 3 (незакрытая «Вирусология, )', JSON.stringify(unbal) === '["I.117/2","I.117/3"]', unbal);
check('I.117 стр. 2: «Вирусология, «Гигиена детей и подростков» — одиночная « сохранена', raw.specialties['Эпидемиология'].rows[1].text.includes('«Бактериология», «Вирусология, «Гигиена детей и подростков»'));
check('тире « – » между словами: «Высшее образование – специалитет»', raw.specialties['Кардиология'].rows[0].text.startsWith('Высшее образование – специалитет по одной из специальностей: «Лечебное дело», «Педиатрия»'));
check('дефис внутри слов не менялся («Медико-профилактическое», «Анестезиология-реаниматология»)', verbatimTexts.some((t) => t.includes('«Медико-профилактическое дело»')) && verbatimTexts.some((t) => t.includes('«Анестезиология-реаниматология»')));
check('ключи специальностей и узлов образования без «», «–»', [...Object.keys(raw.specialties), ...Object.keys(raw.education_nodes)].every((k) => !/[«»–"]/.test(k)));
check('повышение квалификации пункта (pk) — с «»', raw.specialties['Кардиология'].pk.includes('по специальности «Кардиология»'));
check('parse_corrections: запись о типографике со счётом замен; в source_text_differences типографики нет',
  raw.parse_corrections.some((c) => /кавычки «…» и тире « – »/.test(c.after) && /Заменено кавычек: \d+, тире: \d+/.test(c.after))
  && !raw.source_text_differences.some((d) => d.kind === 'typography'));
check('засчитанная ПП находит свой пункт строки по «названию»', e4s.checks.flatMap(E.partsOf).some((c) => c.el === 'pp' && c.state === 'met' && /«Детская онкология»/.test(c.text || '')), e4s.checks.flatMap(E.partsOf).map((c) => [c.el, c.text]));
check('оговорка в названии с «» распознаётся: «Гистологическая техника (… «Гистология»)»', (G.notes.get('[СПО] Гистологическая техника') || []).length === 1);

section('D2. Тексты I.72 стр. 3 и II.20 стр. 1 — как в официальной публикации');
check('I.72 стр. 3: «профессиональное образование» без « . »', raw.specialties['Психиатрия-наркология'].rows[2].text.startsWith('Высшее и дополнительное профессиональное образование, соответствующее'));
check('II.20 стр. 1 и её пункт базового образования начинаются словом «Среднее»',
  raw.specialties['[СПО] Общая практика'].rows[0].text.startsWith('Среднее') && raw.specialties['[СПО] Общая практика'].rows[0].clauses[0].text.startsWith('Среднее'));
check('правки записаны в parse_corrections со страницей PDF',
  ['I.72 стр. 3', 'II.20 стр. 1'].every((w) => raw.parse_corrections.some((c) => c.where.startsWith(w) && /стр\. PDF \d+/.test(c.verbatim))));
check('I.79 стр. 2: неустранимое расхождение без «требуется консультация» (на прочтение не влияет)', raw.source_text_differences[0].affects_reading === false && !/консультац/.test(raw.source_text_differences[0].note));

section('D3. Должности: незакрытые скобки и «дефис-пробел» по скану');
const allPos = allRows.flatMap(({ r }) => r.positions);
check('в должностях нет «X- Y»', allPos.every((p) => !/\w- \w/.test(p)), allPos.filter((p) => /\w- \w/.test(p)).slice(0, 3));
check('перенос строки на скане: «Врач-анестезиолог-реаниматолог», «врач-детский онколог-гематолог», «эксперт-химик», «старший фельдшер-лаборант»',
  allPos.includes('Врач-анестезиолог-реаниматолог') && allPos.includes('Врач-детский онколог-гематолог') && allPos.some((p) => p.includes('эксперт-химик)')) && allPos.some((p) => p.includes('(старший фельдшер-лаборант)')));
check('I.91: «Врач-стоматолог-терапевт» (на скане без пробела и без переноса) — правка разбора',
  raw.specialties['Стоматология терапевтическая'].rows.every((r) => r.positions[0] === 'Врач-стоматолог-терапевт') && raw.parse_corrections.some((c) => c.where.startsWith('I.91')));
check('рёбра: positions_limited_to совпадают с должностями строк', raw.edges.every((e) => (e.positions_limited_to || []).every((p) => allPos.includes(p))));
check('незакрытые скобки сохранены как в официальной публикации (I.104, II.22)',
  allPos.includes('главная медицинская сестра (главный медицинский брат') && allPos.includes('заведующий здравпунктом – фельдшер (медицинская сестра (медицинский брат)'));
check('parse_notes: перенос строки и незакрытые скобки записаны', raw.parse_notes.some((n) => /перенос/.test(n.reading) && /I\.5/.test(n.where)) && raw.parse_notes.some((n) => /незакрытая скобка/.test(n.reading)));

// Было (D4): «выполнено» с оговоркой о подсчёте стажа и условная строка в сводке. Шестой круг, F1: оговорка снята —
// приказ о перерывах и совместительстве в строках «стаж работы более N лет» ничего не говорит; «более N лет» — общая длительность.
section('D4. Стаж «более N лет» больше N — «выполнено» по тексту, без оговорок');
const d4 = E.solve(G, { ...base, residencies: [TER], residencyInfo: { [TER]: { year: 2020 } }, staj: { [TER]: 4 }, target: CARD });
const d4staj = stajEl(row(d4, 3));
check('стаж 4 года: элемент стажа «выполнено», по тексту приказа, пояснение — только введённый стаж и «больше 3 лет»',
  d4staj.state === 'met' && d4staj.basis === E.BASIS.LITERAL && d4staj.note === 'По введённым вами данным стаж по специальности «Терапия» — 4 года, больше 3 лет.', d4staj);
const d4items = E.consultationItems(G, d4);
check('сводка: о стаже по специальности пунктов нет (ни условных, ни консультаций)',
  d4items.every((x) => x.el !== 'staj' && x.el !== 'stajCount' && !/перерыв|совместительств/.test(x.text)), d4items.map((x) => [x.el, x.where]));
check('E.STAJ_COUNT_TEXT и E.STAJ_CONSULT_TEXT удалены', E.STAJ_COUNT_TEXT === undefined && E.STAJ_CONSULT_TEXT === undefined);
const d4b = E.solve(G, { ...base, residencies: [TER], staj: { [TER]: 2 }, target: CARD });
check('стаж 2 года: «нужно сделать», по тексту приказа', stajEl(row(d4b, 3)).state === 'todo' && stajEl(row(d4b, 3)).basis === E.BASIS.LITERAL);

section('R4. Стаж ровно N лет при «более N лет»');
const r4b = E.solve(G, { ...base, residencies: [TER], staj: { [TER]: 3 }, target: CARD });
check('стаж 3 года: не выполнено, «стаж должен быть больше 3 лет — по оценке навигатора ещё не меньше 1 месяца»',
  stajEl(row(r4b, 3)).state === 'todo' && stajEl(row(r4b, 3)).note === 'Стаж должен быть больше 3 лет — по оценке навигатора ещё не меньше 1 месяца.', stajEl(row(r4b, 3)).note);
const r4p = r4b.paths.find((p) => p.steps.length === 1 && p.steps[0].row === 3);
check('…и в оценке срока шага не меньше 1 месяца сверх переподготовки', !!r4p && r4p.steps[0].months === 1 + 2, r4p && r4p.steps[0].months);

section('D5, R11, R12. Основание строки — основание лучшего пути к ней');
const bac = E.solve(G, { ...base, target: 'Бактериология', allowNewResidency: true });
// Было: «требуется консультация». Шестой круг: успеть ли к дате, решает фактический срок обучения — «не хватает данных».
check('Бактериология (сохраняется до 1 сентября 2028 г.), новая ординатура: стр. 1 — «не хватает данных» (срок обучения), срок в статусе',
  row(bac, 1).basis === E.BASIS.DATA && row(bac, 1).checks.flatMap(E.partsOf).some((c) => c.el === 'specUntil') && row(bac, 1).deadlines.some((x) => x.late), [row(bac, 1).basis, row(bac, 1).deadlines]);
const dogN = E.solve(G, { ...base, target: DOG, allowNewResidency: true });
check('ДОГ, новая ординатура: стр. 1 и 5 («освоивших … до 1 сентября 2028 г.») — по оценке не успеть, «не хватает данных» (срок обучения)',
  [1, 5].every((n) => row(dogN, n).basis === E.BASIS.DATA && row(dogN, n).deadlines.some((x) => x.late && x.date === '2028-09-01')), [1, 5].map((n) => [row(dogN, n).basis, row(dogN, n).deadlines]));
check('ни у одной строки нет состояния «освоить до даты» без проверки', [bac, dogN, dog28, hist, E.solve(G, { ...base, target: 'Сексология', allowNewResidency: true })]
  .every((res) => res.rows.every((r) => r.checks.every((c) => c.state !== 'deadline' && c.state !== 'deadline_after'))));
const fgen = E.solve(G, { base: 'специалитет: Фармация', target: 'Лабораторная генетика', allowNewResidency: true });
check('Фармация → КЛД (I.29 стр. 1, нет года) → Лабораторная генетика стр. 4: основание строки «не хватает данных», место — п. I.29, стр. 1',
  row(fgen, 4).basis === E.BASIS.DATA && row(fgen, 4).reasons.some((r) => r.where === 'п. I.29, стр. 1' && r.prior), [row(fgen, 4).basis, row(fgen, 4).reasons.map((r) => r.where)]);
check('основание строки не сильнее основания лучшего пути из solve с тем же числом ПП', card.rows.filter((r) => r.status === 'reachable' && r.minPP === card.minPP)
  .every((r) => E.BASIS_RANK[r.basis] >= Math.min(...card.paths.filter((p) => p.steps.at(-1).row === r.row && p.pp === r.minPP).map((p) => E.BASIS_RANK[p.basis]))));

section('D6. Год окончания позже текущего — образование ещё не получено');
const d6 = E.solve(G, { ...base, residencies: [TER], residencyInfo: { [TER]: { year: 2027 } }, pps: [CARD], target: CARD });
// После шестого круга: основание «по тексту приказа» (год введён), статус «будет выполнено после окончания».
check('ординатура «Терапия» 2027 г. + ПП: стр. 2 не «выполнена», «образование ещё не получено», основание по тексту',
  row(d6, 2).status !== 'done' && row(d6, 2).basis === E.BASIS.LITERAL && row(d6, 2).pending === 'notYet'
  && row(d6, 2).checks.some((c) => c.notYet && /образование ещё не получено — строка будет выполнена после окончания\./.test(c.note)), row(d6, 2));
check('год 2026 при условии «2026» — «нужна точная дата окончания»', row(y2026, 1).reasons.some((r) => /Нужна точная дата окончания/.test(r.text)));
check('ПП без года при условии «до 1 сентября 2028 г.» (дата впереди): ПП уже пройдена, условие выполнено', row(e4, 5).checks.flatMap(E.partsOf).some((c) => c.el === 'cond' && c.state === 'met'), row(e4, 5).checks.flatMap(E.partsOf).map((c) => [c.el, c.state]));

section('R1. «Выполнено» — только если каждый элемент выполнен');
const doneRows = [sme0, nefO, usd1, usd2, e4, dog2, histHeld, y2020].flatMap((x) => x.rows.filter((r) => r.status === 'done'));
check('у каждой «выполненной» строки все элементы «выполнено»', doneRows.length > 5 && doneRows.every((r) => r.checks.every((c) => c.state === 'met') && r.basis === E.BASIS.LITERAL), doneRows.length);

section('R2, R3. Сводка консультаций: блок «Без новой ординатуры», толкование Б');
const cardNew = E.solve(G, { ...base, target: CARD, allowNewResidency: true });
const cardNo = E.solve(G, { ...base, target: CARD });
const merged = E.consultationItems(G, cardNew, { extra: [cardNo] });
check('места путей блока «Без новой ординатуры» входят в сводку', merged.some((x) => x.el === 'interpA' && x.where.includes('п. I.27, стр. 3')), merged.map((x) => [x.el, x.where.slice(0, 3)]));
const smeBi = E.consultationItems(G, smeBr);
check('СМЭ при Б: строка 3, недоступная только при Б, — в сводке с местом п. I.94, стр. 3', smeBi.some((x) => x.el === 'interpRow' && x.where.includes('п. I.94, стр. 3')), smeBi.map((x) => [x.el, x.where]));

section('R8, R13, R14');
check('шаг от квалификации, полученной на предыдущем шаге (ВО и ДПО … и стаж): «Получена на предыдущем шаге»',
  cardPath.steps.slice(1).every((s) => s.checks.flatMap(E.partsOf).some((c) => c.el === 'source' && c.note === 'Получена на предыдущем шаге.')));
const kin = E.solve(G, { ...base, base: 'ВО (бакалавриат/специалитет/магистратура): Физическая культура', baseLevel: 'бакалавриат', target: 'Кинезиореабилитация' });
check('I.28 стр. 8 (повышение квалификации по специальности «Кинезиореабилитация», без условия по дате): «есть ли у вас …» — не хватает данных, не «без оговорок»',
  row(kin, 8).basis === E.BASIS.DATA && row(kin, 8).checks.flatMap(E.partsOf).some((c) => c.el === 'dpo' && c.state === 'data' && /Есть ли у вас/.test(c.note))
  && kin.paths.filter((p) => p.steps.some((s) => s.point === 28 && s.row === 8)).every((p) => p.basis !== E.BASIS.LITERAL), [row(kin, 8).status, row(kin, 8).basis]);
const mmNew = E.solve(G, { ...base, target: MM, allowNewResidency: true });
const ugsNote = row(mmNew, 2).checks.flatMap(E.partsOf).find((c) => c.el === 'ugs');
check('УГС без своей ординатуры: «ординатура по одной из специальностей группы …», ни одна специальность группы не названа',
  !!ugsNote && /нужна ординатура по одной из специальностей группы «Клиническая медицина»/.test(ugsNote.note) && !/» в группу «/.test(ugsNote.note), ugsNote && ugsNote.note);
check('УГС от своей ординатуры — названа она («Терапия» входит в группу)', u2.paths.find((p) => p.steps[0].viaUgs).steps[0].checks.flatMap(E.partsOf).some((c) => c.el === 'ugs' && /«Терапия» входит в укрупнённую группу «Клиническая медицина»/.test(c.note)));

section('R15');
check('parse_corrections: условий по дате — 256 рёбер', raw.parse_corrections.some((c) => /^edges\[\]\.conditions \(256 рёбер/.test(c.where)) && raw.edges.filter((e) => (e.conditions || []).length).length === 256);

section('Пятый круг, третья часть: проверка после исправлений');
// P1. Год совпадает с годом даты 1 января / 31 декабря — год решает условие, консультация не нужна.
// Было: «после 1 января 2016» и «до 31 декабря 2010» при том же годе — «выполнено» с оговоркой «если только не ровно …».
// После шестого круга: год их не решает (окончание ровно 1 января / 31 декабря условие не выполняет) — нужна точная дата.
check('yearDecides: «до 1 января 2016» при 2016 — не выполнено, «после» — нужна дата; «до 31 декабря 2010» при 2010 — нужна дата, «после» — нет; «до 1 сентября 2026» при 2026 — нужна дата',
  E.yearDecides('до', '2016-01-01', 2016) === 'unmet' && E.yearDecides('после', '2016-01-01', 2016) === 'same'
  && E.yearDecides('до', '2010-12-31', 2010) === 'same' && E.yearDecides('после', '2010-12-31', 2010) === 'unmet'
  && E.yearDecides('до', '2026-09-01', 2026) === 'same');
for (const T of ['Фармацевтическая технология', 'Фармацевтическая химия и фармакогнозия']) {
  const r16 = E.solve(G, { base: 'специалитет: Фармация', target: T, baseYear: 2016, interpretation: 'A', allowNewResidency: false });
  // После шестого круга: стр. 4 («после 1 января 2016 г.») при 2016 — нужна точная дата (окончание 1 января её не выполняет).
  check(`${T}: год 2016 — стр. 3 («до 1 января 2016 г.») недоступна по тексту, стр. 4 («после») — нужна точная дата, без оговорки «если только не»`,
    row(r16, 3).status === 'unavailable' && row(r16, 3).reason === 'cond' && row(r16, 4).checks.flatMap(E.partsOf).some((c) => c.el === 'cond' && c.state === 'data' && c.need === 'точная дата окончания' && /ровно 1 января 2016 г\. — условие «после 1 января 2016 г\.» не выполнено/.test(c.note))
    && !E.flatChecks(row(r16, 4).checks).some((c) => /если только не/.test(c.note || '')), [row(r16, 3).status, row(r16, 4).checks.flatMap(E.partsOf).map((c) => [c.el, c.state])]);
}
const ld17 = E.solve(G, { ...base, target: 'Лечебное дело', baseYear: 2017 });
check('I.36 стр. 1 («после 1 января 2017 г.»), год 2017 — нужна точная дата, без оговорки', row(ld17, 1).checks.flatMap(E.partsOf).some((c) => c.el === 'cond' && c.state === 'data' && !/если только не/.test(c.note)), row(ld17, 1).checks.flatMap(E.partsOf).map((c) => [c.el, c.state]));
// P3. УГС — выше (шаг через УГС от своей ординатуры). P8. Своя ординатура, которая выполняет строку пункта 436н.
const ter15 = E.solve(G, { ...base, residencies: [TER], residencyInfo: { [TER]: { year: 2015 } }, target: CARD });
const st273 = ter15.paths.flatMap((p) => p.steps).find((s) => s.point === 27 && s.row === 3 && s.fromIsInitial);
check('Терапия 2015 + ЛД → кардиология стр. 3: шаг по тексту приказа, без «года получения квалификации»; источник выполняет п. I.97, стр. 1',
  !!st273 && st273.basis === E.BASIS.LITERAL && !st273.checks.flatMap(E.partsOf).some((c) => c.el === 'qualYear') && st273.checks.flatMap(E.partsOf).some((c) => c.el === 'source' && /п\. I\.97, стр\. 1/.test(c.note)),
  st273 && st273.checks.flatMap(E.partsOf).map((c) => [c.el, c.state]));
// Было: «год получения квалификации» остаётся. После шестого круга — «не хватает данных» по строкам п. I.97 (qualRow, выше).
check('…переподготовка «Терапия» без ординатуры — не хватает данных по строкам п. I.97, а не год', qyEl(qy).some((c) => c.el === 'qualRow'));
// P5. Строка без простого пути с числом ПП dist(источник) + cost.
const p5 = E.solve(G, { base: 'специалитет: Педиатрия', target: 'Педиатрия', interpretation: 'A', allowNewResidency: false, baseYear: 2028, countEduOnly: true,
  pps: ['Детская эндокринология'], ppInfo: { 'Детская эндокринология': { year: 2027, hours: 1296 } }, staj: { 'Детская эндокринология': 3.01 } });
check('countEduOnly: у достижимой строки I.68 стр. 5 есть путь, число ПП — по простому пути (3)', row(p5, 5).status === 'reachable' && !!row(p5, 5).path && row(p5, 5).minPP === 3, [row(p5, 5).minPP, !!row(p5, 5).path]);
check('у каждой достижимой строки есть путь (кроме своей ординатуры по цели)', [card, sgli, p5, ter15, fgen].every((res) => res.rows.every((r) => r.status !== 'reachable' || r.path || r.minPP === 0)));
// P7. Без новой ординатуры: при А — 4 ПП, только по толкованию А; при Б — пути нет.
const cardNoA = E.solve(G, { ...base, target: CARD, interpretation: 'A' });
check('ЛД → кардиология без новой ординатуры: при А 4 ПП, все пути с 4 ПП — по толкованию А; при Б пути нет',
  cardNoA.minPP === 4 && cardNoA.paths.filter((p) => p.pp === 4).every((p) => p.onlyA) && E.minPP(G, { ...base, target: CARD, interpretation: 'B' }) === null);
// P10. Магистратура с условием по дате — с условием и строкой.
const usdWhy = E.explainUnreachable(G, { ...base, base: 'бакалавриат: Сестринское дело', target: USD }).find((r) => r.code === 'second');
check('УСД: «нужна магистратура» — «Общественное здравоохранение» только если освоена до 1 февраля 2023 г. (п. I.104, стр. 1)',
  !!usdWhy && /«Общественное здравоохранение» \(п\. I\.104, стр\. 1: только если освоена до 1 февраля 2023 г\./.test(usdWhy.text) && /«Управление сестринской деятельностью» \(п\. I\.104, стр\. 4\)/.test(usdWhy.text), usdWhy && usdWhy.text);
check('…и в статусе строки 1', /только если освоена до 1 февраля 2023 г\. — п\. I\.104, стр\. 1/.test(row(usd0, 1).reasonText), row(usd0, 1).reasonText);
// P11. Условие «до 1 сентября 2026 г.» при ДПО / ПП по направлению: такое обучение может уже быть.
const tx27 = tx(2027);
check('I.4 стр. 1, год 2027: недоступна для будущего обучения, но «если такое обучение у вас уже есть … навигатор не спрашивает»; в сводке — «не хватает данных»',
  row(tx27, 1).status === 'unavailable' && row(tx27, 1).heldUnknown && /уже есть и окончено до 1 сентября 2026 г\./.test(row(tx27, 1).reasonText)
  && E.consultationItems(G, tx27).some((x) => x.el === 'heldDpo' && x.basis === E.BASIS.DATA && x.where.includes('п. I.4, стр. 1')));
check('I.28 стр. 1: среди прочтений — «если у вас уже есть такое обучение, оконченное до 1 сентября 2026 г.»',
  row(kin, 1).checks.flatMap(E.partsOf).some((c) => /если у вас уже есть такое обучение, оконченное до 1 сентября 2026 г\./.test(c.note || '')));
// P14. У мест сводки — откуда они.
const mergedO = E.consultationItems(G, cardNew, { extra: [cardNo], extraPaths: [5] });
check('сводка: у мест есть происхождение (пути без новой ординатуры, строки пункта)',
  mergedO.every((x) => x.where.every((w) => (x.origins[w] || []).length)) && mergedO.some((x) => Object.values(x.origins).flat().some((o) => o.kind === 'extra')));
// P16. Делать ничего не нужно — статус «нужны данные» / «будет выполнено после окончания».
check('II.12 без года: обе строки — «нужны данные: год окончания», не «Достижимо»', [1, 2].every((n) => row(yNone, n).pending === 'data' && row(yNone, n).pendingNeeds.includes('год окончания')));
check('II.12, год 2027: стр. 2 — «будет выполнено после окончания»', row(y2027, 2).pending === 'notYet');
check('II.12, год 2026: обе строки — «нужны данные: точная дата окончания»', [1, 2].every((n) => row(y2026, n).pending === 'data' && row(y2026, n).pendingNeeds.includes('точная дата окончания')));
// P19. После двоеточия — строчная буква.
check('причина недоступности по дате: после двоеточия строчная буква', /освоения образовательной программы: по указанному году/.test(row(y2020, 2).reasonText), row(y2020, 2).reasonText);

section('Данные: сверка с официальной публикацией (пятый круг, третья часть)');
check('pk I.28 — «Кинезиореабилитация», как на скане (стр. PDF 38); правка в parse_corrections',
  /«Кинезиореабилитация»/.test(raw.specialties['Кинезиореабилитация'].pk) && raw.parse_corrections.some((c) => c.where === 'I.28: specialties[].pk' && /стр\. PDF 38/.test(c.verbatim)));
check('pk у каждого из 155 пунктов называет специальность пункта (II.6 — «Гистология», «Гистологическая техника»)',
  G.targets.every((k) => raw.specialties[k].pk.includes('«' + k.replace(/^\[СПО\] /, '') + '»')));
check('pk и name_full: без пробела после дефиса и после «', Object.values(raw.specialties).every((x) => !/\w- \w/.test(x.pk || '') && !/« /.test(x.pk || '') && !/\w- \w/.test(x.name_full || '')));
check('тексты строк: «Анестезиология-реаниматология», «Судебно-психиатрическая» без пробела; «Энерго- и» сохранено',
  raw.specialties['Ультразвуковая диагностика'].rows.find((r) => r.row === 4).text.includes('«Анестезиология-реаниматология»')
  && !raw.specialties['Психиатрия-наркология'].rows.find((r) => r.row === 3).text.includes('Судебно- ')
  && raw.specialties['Аналитическая токсикология'].rows.find((r) => r.row === 3).text.includes('«Энерго- и ресурсосберегающие'));
check('у каждой из 413 строк есть страница официальной публикации; I.20 стр. 1 — 29, II.37 стр. 1 — 177, I.29 стр. 1 — 40, 41, стр. 2 — 41',
  Object.values(raw.specialties).every((x) => x.rows.every((r) => (r.official_pdf_pages || []).length))
  && JSON.stringify(row({ rows: raw.specialties['Детская онкология'].rows }, 1).official_pdf_pages) === '[29]'
  && JSON.stringify(row({ rows: raw.specialties['[СПО] Эпидемиология (паразитология)'].rows }, 1).official_pdf_pages) === '[177]'
  && JSON.stringify(row({ rows: raw.specialties['Клиническая лабораторная диагностика'].rows }, 1).official_pdf_pages) === '[40,41]'
  && JSON.stringify(row({ rows: raw.specialties['Клиническая лабораторная диагностика'].rows }, 2).official_pdf_pages) === '[41]');
check('союз «и» между пунктами — на отдельной строке (I.21 стр. 8, I.104 стр. 4, I.109 стр. 3, II.5 стр. 1)',
  raw.specialties[DOG].rows.find((r) => r.row === 8).text.includes('врача-гематолога\nи\nпрофессиональная')
  && raw.specialties[USD].rows.find((r) => r.row === 4).text.includes('«Сестринское дело»\nи\nвысшее')
  && raw.specialties['Физиотерапия'].rows.find((r) => r.row === 3).text.includes('«Рефлексотерапия»,\nи\nпрофессиональная')
  && raw.specialties['[СПО] Гигиеническое воспитание'].rows.find((r) => r.row === 1).text.includes('«Сестринское дело»,\nи\nпрофессиональная'));
check('у каждого прочтения parse_notes — места (places)', raw.parse_notes.every((n) => (n.places || []).length && n.places.every((p) => p.sec && p.point)));
check('parse_corrections: основание «Энерго- и» записано; I.72 стр. 3 — ссылка на правку', /висячий/.test(raw.parse_corrections[0].basis || '') && /I\.72 стр\. 3 исправлена/.test(raw.parse_corrections[5].after));

section('Шестой круг: стаж, интернатура, основания консультаций, находки проверки');
// F1. Стаж «более N лет»: никаких оговорок о перерывах, совместительстве, переходном периоде.
const stajScen = [card, ter, s3, s35, d4, d4b, r4b, gen, E.solve(G, { ...base, pps: [TER], staj: { [TER]: 10 }, target: CARD })];
const stajNotes = stajScen.flatMap((res) => [...res.paths.flatMap((p) => p.steps.flatMap((s) => E.flatChecks(s.checks))), ...res.rows.flatMap((r) => E.flatChecks(r.checks))])
  .filter((c) => c.el === 'staj');
check('ни у одного элемента стажа по специальности нет оговорки (перерывы, совместительство, переходный период, консультация)',
  stajNotes.length > 20 && stajNotes.every((c) => c.basis === E.BASIS.LITERAL && !/перерыв|совместительств|переходн|аккредитац|консультац|особенност/.test(c.note || '')),
  stajNotes.filter((c) => /перерыв|совместительств|консультац/.test(c.note || '')).slice(0, 2));
check('стаж больше N — «выполнено», ровно N и меньше — «нужно сделать», по тексту', stajEl(row(d4, 3)).state === 'met' && stajEl(row(r4b, 3)).state === 'todo' && stajEl(row(d4b, 3)).state === 'todo');
// Условие о перерыве / непрерывности — только у 21 строки, которые его называют (стаж на должностях), дословно.
const ps77 = E.solve(G, { ...base, target: 'Радиология' }).rows.find((r) => r.row === 3);
const brk = E.solve(G, { ...base, target: 'Аналитическая токсикология', baseYear: 2020 });
check('условие о перерыве (I.4 стр. 1) — дословно в пункте и в пояснении «не хватает данных», без консультации',
  E.flatChecks(row(brk, 1).checks).some((c) => c.el === 'posStaj' && c.basis === E.BASIS.DATA && /при отсутствии перерыва в стаже 5 лет и более/.test(c.text) && /при отсутствии перерыва в стаже 5 лет и более/.test(c.note) && !/консультац/.test(c.note)),
  E.flatChecks(row(brk, 1).checks).map((c) => [c.el, c.state]));
check('«стаж непрерывной работы» (I.77 стр. 3) — словами строки', E.posStajFull({ years: 5, yearsTo: null, continuous: true }) === 'стаж непрерывной работы 5 лет и более' && /непрерывной/.test(raw.edges.find((e) => e.section === 'I' && e.point === 77 && e.row === 3 && (e.staj_positions || []).length).staj_positions[0].text) && !!ps77);
// F2. Интернатура и строка, которая называет только ординатуру.
check('интернатура «Нефрология», I.55 стр. 1 («подготовка в ординатуре»): недоступна по тексту строки, основание — по тексту приказа, без консультации',
  row(nef, 1).status === 'unavailable' && row(nef, 1).reason === 'training' && row(nef, 1).basis === E.BASIS.LITERAL && !/консультац/.test(row(nef, 1).reasonText)
  && !E.consultationItems(G, nef).some((x) => x.where.includes('п. I.55, стр. 1')), [row(nef, 1).basis, row(nef, 1).reasonText]);
const nefN = E.solve(G, { ...base, residencies: ['Нефрология'], residencyInfo: { 'Нефрология': { kind: 'int' } }, target: 'Нефрология', allowNewResidency: true });
check('…с флажком новой ординатуры: строка 1 — через новую ординатуру, у элемента сказано, что интернатура пункт не выполняет (находка 14)',
  row(nefN, 1).status === 'reachable' && row(nefN, 1).checks.some((c) => c.el === 'residency' && c.state === 'todo' && /интернатура этот пункт не выполняет/.test(c.note)), row(nefN, 1).checks.map((c) => [c.el, c.state]));
const intTer = E.solve(G, { ...base, residencies: [TER], residencyInfo: { [TER]: { kind: 'int', year: 2010 } }, pps: [CARD], target: CARD });
check('интернатура «Терапия» + ПП «Кардиология»: I.27 стр. 2 («в интернатуре или ординатуре») выполнена по тексту', row(intTer, 2).status === 'done' && row(intTer, 2).basis === E.BASIS.LITERAL);
// F2. Каждый пункт «Требуется консультация» несёт основание.
const consScen = [card, cardNew, smeBr, tx(null), tx(2020), tx27, pal, kin, qy2, u2int, se, chem, fgen, bac, dogN, E.solve(G, { ...base, target: CARD, countEduOnly: true })];
const consItems = consScen.flatMap((res) => E.consultationItems(G, res, { extra: res === cardNew ? [cardNo] : [] }));
check('у каждого пункта «Требуется консультация» есть основание (basisRef), у «Не хватает данных» — куда смотреть (fix)',
  consItems.some((x) => x.basis === E.BASIS.INTERP) && consItems.filter((x) => x.basis === E.BASIS.INTERP).every((x) => x.basisRef && x.basisRef.length > 40)
  && consItems.filter((x) => x.basis === E.BASIS.DATA).every((x) => x.fix === 'form' || x.fix === 'documents'),
  consItems.filter((x) => x.basis === E.BASIS.INTERP && !x.basisRef).map((x) => x.el));
check('консультация только по открытым вопросам: interpA, interpRow, interpDiff, eduOnly, eduOnlyMin, qualYear, condDpo, ppDirHeld',
  consItems.filter((x) => x.basis === E.BASIS.INTERP).every((x) => ['interpA', 'interpRow', 'interpDiff', 'eduOnly', 'eduOnlyMin', 'qualYear', 'condDpo', 'ppDirHeld'].includes(x.el)),
  [...new Set(consItems.filter((x) => x.basis === E.BASIS.INTERP).map((x) => x.el))]);
const allChecks = consScen.flatMap((res) => [...res.paths.flatMap((p) => p.steps.flatMap((s) => E.flatChecks(s.checks))), ...res.rows.flatMap((r) => E.flatChecks(r.checks))]);
check('слова «требуется консультация» — только у элементов с открытым вопросом', allChecks.every((c) => c.basis === E.BASIS.INTERP || !/консультац/.test(c.note || '')),
  allChecks.filter((c) => c.basis !== E.BASIS.INTERP && /консультац/.test(c.note || '')).slice(0, 2).map((c) => [c.el, c.note]));
// Находка 3: один пункт строки — один элемент.
const stepsAll = consScen.flatMap((res) => res.paths.flatMap((p) => p.steps));
check('в шаге нет двух элементов с одним и тем же пунктом строки (кроме сроков «освоить до …»)',
  stepsAll.every((s) => { const t = s.checks.filter((c) => c.text && c.el !== 'cond' && c.el !== 'specUntil' && c.el !== 'specFrom').map((c) => c.text); return new Set(t).size === t.length; }));
check('шаг по толкованию А: источник — один элемент «требуется консультация» (не «выполнено» и рядом «консультация»)',
  cardPath.steps.slice(1).every((s) => s.checks.filter((c) => c.el === 'source').length === 1 && s.checks.find((c) => c.el === 'source').state === 'consult'));
check('УСД, бакалавр + магистратура «Общественное здравоохранение» 2023 г.: правило о точной дате называет стр. 1 и вторую ветку, не называет стр. 2 (находка 9)',
  (() => { const r = row(E.solve(G, { ...base, base: 'бакалавриат: Сестринское дело', secondEducation: ['Общественное здравоохранение'], secondYear: 2023, target: USD }), 1);
    const x = r.reasons.find((y) => /точная дата/.test(y.text)); return !!x && /в стр\. 1;/.test(x.text) && /после 1 февраля 2023 г\. — условие стр\. 1 не выполнено/.test(x.text) && !/стр\. 1, 2/.test(x.text); })());
check('…магистратура 2024 г.: «Что мешает» объясняет, почему она не засчитана', E.explainUnreachable(G, { ...base, base: 'бакалавриат: Сестринское дело', secondEducation: ['Общественное здравоохранение'], secondYear: 2024, target: USD })
  .some((r) => r.code === 'secondCond' && /«Общественное здравоохранение» не засчитана в п\. I\.104, стр\. 1/.test(r.text)));
// Находка 13: основание строки — по лучшему пути по всем источникам (в том числе через новую ординатуру при том же числе ПП).
const f13 = E.solve(G, { ...base, pps: [TER], staj: { [TER]: 5 }, target: CARD, allowNewResidency: true });
const f13r = row(f13, 3);
check('строка со «своим» источником: основание не слабее лучшего пути из solve с тем же числом ПП',
  f13.rows.filter((r) => r.status === 'reachable').every((r) => { const ps = f13.paths.filter((p) => p.steps.at(-1).row === r.row && p.pp === r.minPP && p.steps.at(-1).point === 27);
    return !ps.length || E.BASIS_RANK[r.basis] <= Math.min(...ps.map((p) => E.BASIS_RANK[p.basis])); }), [f13r.basis, f13r.minPP]);
// Находка 15: путь к строке начинается со своей ординатуры по цели.
const f15 = E.solve(G, { base: 'специалитет: Медико-профилактическое дело', residencies: [TER], target: TER, interpretation: 'A', allowNewResidency: false });
check('МПД + ординатура «Терапия» → Терапия стр. 3: «достижимо» с путём от своей ординатуры', row(f15, 3).status === 'reachable' && !!row(f15, 3).path && row(f15, 3).path.steps[0].from === TER, row(f15, 3));
check('ни у одной достижимой строки нет пустого пути при числе ПП > 0 (кардиология, терапия, СМЭ, педиатрия)',
  [card, f15, smeA, p5, E.solve(G, { base: MPD, residencies: ['Педиатрия'], target: 'Педиатрия' })].every((res) => res.rows.every((r) => r.status !== 'reachable' || r.minPP === 0 || r.path)));
// Находка 16: недоступна по «до 1 сентября 2026 г.» при ДПО, которое может уже быть, — «не хватает данных».
check('I.4 стр. 1 при годе 2027: недоступна, основание «не хватает данных»', row(tx27, 1).status === 'unavailable' && row(tx27, 1).basis === E.BASIS.DATA);
// Находка 17: страницы PDF 128, 129, 171 — продолжение столбца «Должность».
const pagesUsed = new Set(Object.values(raw.specialties).flatMap((x) => x.rows.flatMap((r) => r.official_pdf_pages)));
check('страницы PDF 128, 129, 130 — у I.97, 171, 172 — у II.25; без страниц остаются только 1 и 2 (текст приказа до приложения)',
  [128, 129, 171].every((p) => pagesUsed.has(p)) && ter97.rows.every((r) => JSON.stringify(r.official_pdf_pages) === '[127,128,129,130]')
  && raw.specialties['[СПО] Сестринское дело'].rows.every((r) => JSON.stringify(r.official_pdf_pages) === '[170,171,172]')
  && Array.from({ length: 177 }, (_, i) => i + 1).filter((p) => !pagesUsed.has(p)).join() === '1,2');
// F4. Вложенные кавычки в пояснениях навигатора.
check('пояснение к I.28 стр. 8: «повышение квалификации по специальности „Кинезиореабилитация“» (без «…«…»»)',
  row(kin, 8).checks.some((c) => /«повышение квалификации по специальности „Кинезиореабилитация“»/.test(c.note || '')) && !allChecks.concat(E.flatChecks(row(kin, 8).checks)).some((c) => /»»/.test(c.note || '')));
check('в данных: официальных разъяснений «на дату проверки (14.12.2026) не найдено»; стаж — не в «Не урегулировано»',
  raw.interpretations.unresolved.every((u) => !/стаж/.test(u)) && /на дату проверки \(14\.12\.2026\) не найдено/.test(raw.interpretations.unresolved[0]));

section('После шестого круга: проверка и исправления');
const flatAll7 = (res) => [...res.paths.flatMap((p) => p.steps.flatMap((s) => E.flatChecks(s.checks))), ...res.rows.flatMap((r) => E.flatChecks(r.checks))];
// 1. Способ eq (ординатура по другой специальности, которую строка пункта X засчитывает) — не вопрос К1.
const eqB7 = E.solve(G, { base: 'специалитет: Педиатрия', residencies: ['Детская онкология'], staj: { 'Детская онкология': 5 }, target: 'Гематология', interpretation: 'B', allowNewResidency: false });
check('«Детская онкология» (ординатура) → «Детская онкология-гематология» (I.21 стр. 1) → «Гематология» (I.10 стр. 3): при Б путь есть, по тексту приказа, без «толкования»',
  eqB7.minPP === 1 && eqB7.paths[0].basis === E.BASIS.LITERAL && !flatAll7(eqB7).some((c) => c.el === 'interpA'), [eqB7.minPP, eqB7.paths[0] && eqB7.paths[0].basis]);
check('sourceMethods при Б: ординатура и eq, без переподготовки', JSON.stringify(E.sourceMethods('pp_after_qualification_and_staj', 'B', false)) === '["ord","eq"]');
check('у элемента «Толкование строки» — только квалификация через переподготовку', [card, qy, eqB7].every((res) => flatAll7(res).filter((c) => c.el === 'interpA').every((c) => /через переподготовку/.test(c.note) && !/по ординатуре по другой специальности/.test(c.note))));
// 2, 12. Своя квалификация не выполняет строки своего пункта только из-за недостающих сведений — «не хватает данных», не К3.
const fk7 = E.solve(G, { base: 'специалитет: Фармация', residencies: ['Клиническая лабораторная диагностика'], residencyInfo: { 'Клиническая лабораторная диагностика': { kind: 'ord', year: 2015 } }, staj: { 'Клиническая лабораторная диагностика': 5 }, target: 'Бактериология', interpretation: 'A' });
check('Фармация + ординатура КЛД 2015 → Бактериология стр. 6: «укажите год окончания базового образования» (I.29 стр. 1), без К3',
  row(fk7, 6).basis === E.BASIS.DATA && row(fk7, 6).reasons.some((r) => r.el === 'qualRow' && /стр\. 1 — год окончания базового образования/.test(r.text)) && !E.flatChecks(row(fk7, 6).checks).some((c) => c.el === 'qualYear'), row(fk7, 6).reasons);
const k3s = E.solve(G, { base: 'специалитет: Фармация', residencies: [TER], residencyInfo: { [TER]: { year: 2015 } }, staj: { [TER]: 5 }, target: CARD, interpretation: 'A' });
check('К3 остаётся, когда ни одна строка своего пункта не выполнима ни при каких сведениях (Фармация + ординатура «Терапия» 2015)',
  k3s.paths[0].steps[0].checks.flatMap(E.partsOf).some((c) => c.el === 'qualYear' && c.basis === E.BASIS.INTERP));
// 3, 19. Основания консультаций — акты и строки, без файлов навигатора; № 34н нигде не упоминается.
check('CONSULT_BASIS: без «data/legal_basis.md» и без № 34н; К3 — дословно п. 3 приказа', Object.values(E.CONSULT_BASIS).every((t) => !/legal_basis|34н|\.md/.test(t))
  && /«Настоящий приказ вступает в силу с 1 сентября 2026 г\. и действует до 1 сентября 2032 г\.»/.test(E.CONSULT_BASIS.qualYear) && E.CONSULT_REFS.qualYear.pages.includes(2));
// 4, 14. «(с 1 сентября 2027 г.)» — название в приказе, не элемент строки и не сравнение со сроком.
const palA7 = E.solve(G, { ...base, residencies: ['Анестезиология-реаниматология'], residencyInfo: { 'Анестезиология-реаниматология': { kind: 'ord', year: 2015 } }, staj: { 'Анестезиология-реаниматология': 10 }, target: PALL });
check('Паллиативная медицинская помощь: элемента specFrom нет, у шага — название из приказа, в причинах нет «раньше этой даты» и «г..»',
  !flatAll7(palA7).some((c) => c.el === 'specFrom') && palA7.paths[0].steps.at(-1).specNameNote === 'Паллиативная медицинская помощь (с 1 сентября 2027 г.)'
  && !palA7.rows.some((r) => r.reasons.some((x) => /раньше этой даты|г\.\./.test(x.text)) || (r.deadlines || []).some((d) => d.relation === 'с')));
// 5. Год 2026 — отдельный пункт сводки «Нужна точная дата окончания квалификации».
const k26s = E.solve(G, { base: 'специалитет: Фармация', residencies: [TER], residencyInfo: { [TER]: { year: 2026 } }, staj: { [TER]: 5 }, target: CARD, interpretation: 'A' });
const k26si = E.consultationItems(G, k26s).filter((x) => x.el === 'qualYear');
check('год 2026: пункт сводки «Нужна точная дата окончания квалификации», не «Укажите год окончания»', k26si.length === 1 && /^Нужна точная дата окончания квалификации/.test(k26si[0].text), k26si.map((x) => x.text));
// 6. Стаж на должностях в сводке — с дословным пунктом строки, без общей скобки о перерыве.
const posI7 = E.consultationItems(G, E.solve(G, { ...base, target: 'Аналитическая токсикология', baseYear: 2020 })).filter((x) => x.el === 'posStaj');
check('стаж на должностях в сводке: общий текст без «перерыв», условие — только в дословном пункте строки', posI7.length > 0 && posI7.every((x) => !/перерыв|непрерыв/.test(x.text) && x.quote) && posI7.some((x) => /при отсутствии перерыва/.test(x.quote)));
// 9. «Повышение квалификации по направлению …» — «объём и программу», не «вид и объём».
const pkDir7 = flatAll7(tx(2020)).find((c) => c.el === 'dpo' && /^повышение квалификации по направлению/.test(c.text || ''));
check('ДПО «повышение квалификации по направлению профессиональной деятельности»: строка не называет «объём и программу»', !!pkDir7 && /объём и программу такого повышения квалификации/.test(pkDir7.note) && !/вид и объём/.test(pkDir7.note), pkDir7 && pkDir7.note);
// 11. Интернатура и флажок новой ординатуры: строка «подготовка в ординатуре» — через новую ординатуру.
const rtInt7 = (flag) => E.solve(G, { base: LD, residencies: ['Радиология'], residencyInfo: { 'Радиология': { kind: 'int', year: 2010 } }, target: 'Радиотерапия', interpretation: 'A', allowNewResidency: flag });
check('интернатура «Радиология» + флажок: I.77 стр. 3 достижима через новую ординатуру «Радиология»', row(rtInt7(true), 3).status === 'reachable' && row(rtInt7(true), 3).path.steps[0].newResidency && row(rtInt7(true), 3).path.steps[0].to === 'Радиология', row(rtInt7(true), 3).reasonText);
check('…без флажка — «строка требует подготовки в ординатуре, у вас интернатура», по тексту', row(rtInt7(false), 3).reason === 'training' && row(rtInt7(false), 3).basis === E.BASIS.LITERAL);
const intG7 = E.solve(G, { base: 'специалитет: Педиатрия', residencies: ['Детская онкология'], residencyInfo: { 'Детская онкология': { kind: 'int', year: 2010 } }, target: DOG, interpretation: 'A', allowNewResidency: true });
check('интернатура «Детская онкология» + флажок: I.21 стр. 1 не «недоступна: у вас интернатура»', row(intG7, 1).reason !== 'training', [row(intG7, 1).status, row(intG7, 1).reasonText]);
// 13. Срок «сохраняется до …»: стаж «более N лет» по введённым данным уже переходит дату — по тексту приказа, не «не хватает данных».
const vir7 = E.solve(G, { base: LD, residencies: ['Вирусология'], residencyInfo: { 'Вирусология': { kind: 'ord', year: 2015 } }, staj: { 'Вирусология': 1 }, target: 'Бактериология', interpretation: 'A' });
check('Вирусология + стаж 1 год → Бактериология стр. 6: недоступна по тексту (срок «сохраняется до 1 сентября 2028 г.»), стаж назван дословно',
  row(vir7, 6).status === 'unavailable' && row(vir7, 6).reason === 'deadline' && row(vir7, 6).basis === E.BASIS.LITERAL && /«стаж работы более 3 лет»/.test(row(vir7, 6).reasonText) && /14\.12\.2028/.test(row(vir7, 6).reasonText), row(vir7, 6).reasonText);
check('…путь через стр. 6 не выводится, число путей без него, причина — в сводке', vir7.blockedCount > 0 && vir7.paths.every((p) => !p.steps.some((s) => s.blocked)));
const virN7 = E.solve(G, { base: LD, residencies: ['Вирусология'], residencyInfo: { 'Вирусология': { kind: 'ord', year: 2015 } }, target: 'Бактериология', interpretation: 'A' });
check('…стаж не указан (а «Вирусология» у вас есть) — «не хватает данных: укажите стаж», не «по тексту»', row(virN7, 6).basis === E.BASIS.DATA && row(virN7, 6).reasons.some((r) => /Укажите стаж в форме/.test(r.text) && r.enterable), row(virN7, 6).reasons.map((r) => r.text));
const bacLD7 = E.solve(G, { ...base, target: 'Бактериология' });
check('ЛД без ординатуры → Бактериология: стаж по ещё не полученной квалификации переходит 01.09.2028 — путей нет, причина в «Что мешает»',
  bacLD7.minPP === null && /сохраняется до 1 сентября 2028 г\./.test(bacLD7.blockedNote || '') && E.explainUnreachable(G, { ...base, target: 'Бактериология' }).some((r) => r.code === 'deadline'));
check('feasibleMinPP учитывает сроки по тексту (ЛД → Бактериология: null), minPP — нет (2)', E.feasibleMinPP(G, { ...base, target: 'Бактериология' }) === null && E.minPP(G, { ...base, target: 'Бактериология' }) === 2);
// 15. «После 1 января Y» / «до 31 декабря Y» при годе Y — нужна точная дата; нигде нет «если только не».
check('нет оговорки «если только не ровно …» ни в одном пояснении (выборка сценариев)', [ld17, y2020, y2026, fk7, vir7, palA7].every((res) => !flatAll7(res).some((c) => /если только не/.test(c.note || ''))));
// 16. Дата шага в сроках — без стажа на должностях (как оценка срока пути).
const psPath7 = E.solve(G, { ...base, target: 'Сексология', allowNewResidency: true });
check('дата окончания шага = сегодня + оценка срока пути до шага, стаж на должностях не прибавляется',
  [psPath7, dogN, palA7].every((res) => res.paths.every((p) => { let m = 0; return p.steps.every((s) => { m += s.months; const [y, mo, d] = '2026-12-14'.split('-').map(Number); const t = new Date(Date.UTC(y, mo - 1 + m, d)).toISOString().slice(0, 10); return s.endEstimate === t; }); })));
// 17. condDpo без года окончания базового образования — рядом часть «укажите год» (поле формы).
const palI7 = E.consultationItems(G, palA7);
check('condDpo без года: в сводке «Можно указать в форме» — год окончания базового образования', palI7.some((x) => x.el === 'condDpoYear' && x.fix === 'form') && palI7.some((x) => x.el === 'condDpo'));
// «Образование ещё не получено» — по тексту приказа, путь без оговорок.
const spo27s = E.solve(G, { base: SPOLD, baseYear: 2027, target: '[СПО] Лечебное дело' });
check('СПО 2027 → II.12: путь по тексту приказа (без оговорок), стр. 2 — «будет выполнено после окончания»', spo27s.paths[0].basis === E.BASIS.LITERAL && spo27s.literalFound > 0 && row(spo27s, 2).pending === 'notYet');
// 21. Строка, недоступная только при Б, — с пунктом строки дословно.
check('строка, недоступная только при Б, — пункт строки дословно (cite)', [smeBr, E.solve(G, { ...base, target: CARD, interpretation: 'B' })].every((res) => res.rows.filter((r) => r.reason === 'interp').every((r) => r.cite && /^Высшее и дополнительное/.test(r.cite))));
// 22. Ссылка на строку своего пункта у элемента (п. I.97, стр. 1): страницы PDF и текст строки.
check('«выполняет п. I.97, стр. 1» — у элемента ссылка на строку: стр. PDF 127–130 и текст', !!st273 && st273.checks.flatMap(E.partsOf).some((c) => (c.refRows || []).some((r) => r.point === 97 && r.row === 1 && r.pages.includes(127) && /^Высшее образование/.test(r.text))));
// 24. Служебные обозначения разработки в прочтениях не выводятся; прочтение о должностях — со страницами своего пункта.
check('прочтения (parse_notes[].reading) без «parse_corrections»; у I.104 — только стр. PDF 138, 139', raw.parse_notes.every((n) => !/parse_|legal_basis/.test(n.reading))
  && raw.parse_notes.filter((n) => n.places.some((p) => p.sec === 'I' && p.point === 104)).every((n) => !/141|142|168|172/.test(n.reading)));
check('интерпретация Б в данных: источник — квалификация без переподготовки, в том числе eq', /без профессиональной переподготовки/.test(raw.interpretations.B.rule));

console.log(`\nПройдено: ${passed}. Не пройдено: ${failed.length}.`);
if (failed.length) {
  console.log('Не пройдены:\n' + failed.map((f) => '  - ' + f).join('\n'));
  process.exit(1);
}
